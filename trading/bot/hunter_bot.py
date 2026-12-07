# -*- coding: utf-8 -*-
"""🎯 الصياد (نسخة 2 — الذكي) — «صيد الشمعة» على كل العملات من بوت واحد (ديمو بس).

كل عملة إلها زر بـ KO Bot (ملف hunter.json)، والبوت بيقرا الملف كل ثانية.

الذكاء:
1) كل عملة إلها إعداداتها: كل 6 ساعات بيجرّب 32 تركيبة على آخر 60 يوم
   (ساعة نهاية النطاق، قوة الشمعة، هامش تأكيد الكسر، فلتر الاتجاه، تسكير نص الصفقة).
   بيختار الأحسن على أول 40 يوم، وما بيعتمدها إلا إذا ربحت كمان على آخر 20 يوم ما شافها (ضد الحظ).
2) الهدف = 85% من الحركة المعتادة بعد الكسر لهالعملة (أقل من التوقع بشوي).
3) قفل الربح: بعد 0.8 من مسافة الوقف بيحفظ 70% من أعلى ربح (عند السيرفر). ونص الصفقة ممكن يتسكّر عند نص الهدف.
4) اللوت = 0.5% من رأس المال حسب بُعد الوقف (أقصى خسارة 10$)، وبينزل للنص بعد خسارتين ورا بعض بنفس العملة.
5) ما بيكدّس المخاطرة: أقصى 4 صفقات بنفس الوقت، وأقصى 2 بنفس الاتجاه على نفس العملة (مثلاً الدولار).
6) أخبار من النت (Forex Factory): ما بيفتح قبل خبر قوي بنص ساعة لبعده بنص ساعة.
7) العملة يلي ما نجحت بالاختبارين بتتوقّف لحالها (⏸) لحتى ترجع تنجح.
"""
import os
for _v in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_v, "1")                    # خيط واحد = ذاكرة أقل (كان الجهاز عم يعلق)
import sys
import json
import time
import itertools
import urllib.request
from datetime import datetime, timezone

import numpy as np
import MetaTrader5 as mt5

import kosyms

HERE = os.path.dirname(os.path.abspath(__file__))
ACCT2 = os.environ.get("KO_ACCT") == "2"
BRAIN = r"Z:\opt\kobot\bot" if ACCT2 else HERE        # 🧠 الحساب التاني بيمشي على نفس مخ الصياد (المتعلّم عالأساسي): نفس العملات المسموحة وإعداداتها
CTRL = os.path.join(BRAIN, "hunter.json")
STATE = os.path.join(HERE, "hunter_state.json")
STATS = os.path.join(BRAIN, "hunter_stats.json")      # شو تعلّم لكل عملة (ملف لحال، لحتى التعلّم من الزر والصياد ما يمحوا بعض)
ADD_FLAG = os.path.join(HERE, "add_all_symbols.flag")
STATUS = os.path.join(HERE, "hunter_status.json")
RESET_FLAG = os.path.join(HERE, "hunter_reset.flag")
REPORT = os.path.join(HERE, "hunter_report.txt")
ALL = list(kosyms.CORE)                               # بيتحدّث من Market Watch (كل عملة/معدن/كريبتو بتضيفو)
REG = list(kosyms.CORE)                               # السجل الثابت (للـmagic)
MAGIC0 = 77260                                        # أول 18 رمز: 77260+رقم، والجداد: 76000+رقم
DEMO_ONLY = True

RANGE_FROM, TRADE_TO, EXIT_HOUR = 0, 20, 22           # بتوقيت السيرفر
SL_ADR = (0.12, 0.28)
TARGET_OF_EXPECTED = 0.85
TARGET_MIN_R, TARGET_MAX_R = 0.6, 3.0
LOCK_ARM_R, LOCK_KEEP, BE_ARM_R = 0.8, 0.70, 0.5
# قفل تدريجي: كل ما علي الربح بيقفل نسبة أكبر منو (القديم ما كان يقفل شي حقيقي قبل 0.8R)
LOCK_TIERS = ((1.0, 0.85), (0.7, 0.75), (0.45, 0.55))   # تعديل: القفل بيبلّش من 0.45R (كان 0.15R ويسكّر على سنتات وخسارته 9$)   # القفل بيبلّش من 0.15 من الوقف (بيحفظ 60%)   # (من كم R، كم % من أعلى ربح بيتقفل) — طلب صاحب البوت: 80–90%


def keep_frac(peak, dd):
    for r, k in LOCK_TIERS:
        if peak >= r * dd:
            return k
    return 0.0
HALF_AT = 0.5                                         # تسكير نص الصفقة عند نص الهدف (إذا التركيبة بتقول)
RISK_PCT = 0.5
MAX_LOSS_USD = 10.0


def ML():
    """🧪 أقصى خسارة للصفقة: الأصغر بين 10$ ونسبة من الرصيد الحالي (kolab.cap، size.json)."""
    try:
        import kolab
        return kolab.cap(MAX_LOSS_USD, mt5)
    except Exception:
        return MAX_LOSS_USD
HARD_MAX_LOT = 0.10
MAX_TRADES_DAY = 2
MAX_OPEN = 4
MAX_SAME_CCY = 2
DAILY_STOP_PCT = 0                     # طلب صاحب البوت: ما في حد خسارة يومي (كان 2%) — كل صفقة إلها وقف
SPREAD_OF_SL = 0.10
LEARN_DAYS = 60
LEARN_EVERY = 6 * 3600
MIN_TRAIN, MIN_TEST = 12, 8
NEWS_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
NEWS_EVERY = 3600
NEWS_PAD = 30 * 60
DEVIATION = 20
# التركيبات يلي بيجرّبها لكل عملة
GRID = dict(rto=(5, 7), mom=(1.0, 1.3), buf=(0.0, 0.05), trend=(0, 1), half=(0, 1))
DEFAULT = dict(rto=5, mom=1.2, buf=0.0, trend=0, half=0)    # القواعد القديمة (للمقارنة)


def say(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def jload(p, d):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def jsave(p, d):
    try:
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)
        os.replace(tmp, p)
    except Exception:
        pass


def enabled():
    c = jload(CTRL, {})
    sy = c.get("symbols", {})
    return [s for s in ALL if sy.get(s, c.get("new_default", True) if s not in kosyms.CORE else False)]


_FA = [0.0, False]


def force_all():
    """زر «كل العملات» بالواجهة: بيتجاوز بوابة «ما نجحت بالاختبارين». (السجل الحقيقي بيضل يوقّف يلي بيثبت خسارتو)."""
    if time.time() - _FA[0] > 2:
        _FA[0] = time.time()
        _FA[1] = bool(jload(CTRL, {}).get("force_all"))
    return _FA[1]


def magic(sym):
    i = REG.index(sym) if sym in REG else 999
    return MAGIC0 + i if i < len(kosyms.CORE) else 76000 + i


def is_hunter_magic(m):
    return MAGIC0 <= m < MAGIC0 + len(kosyms.CORE) or 76000 <= m < 77000


def load_stats():
    s = jload(STATS, None)
    if s is None:                                                    # أول مرة: من الملف القديم
        s = {k: v for k, v in jload(STATE, {}).get("stats", {}).items() if "cfg" in v and "mode" in v}
    return {k: v for k, v in s.items() if "cfg" in v and "mode" in v}


def save_stats(mine):
    """بيدمج مع الملف (الأحدث بيربح) وبيحفظ."""
    disk = load_stats()
    for k, v in mine.items():
        if k not in disk or v.get("t", 0) >= disk[k].get("t", 0):
            disk[k] = v
    if not ACCT2:                                                    # التاني بيقرا بس (ما منلمس ملف المتعلّم)
        jsave(STATS, disk)
    return disk


def refresh_symbols():
    """بيضيف أي رمز جديد بـ Market Watch (عملات، معادن، كريبتو)."""
    try:
        act = kosyms.active(mt5)
        REG[:] = kosyms.load()
        new = [s for s in act if s not in ALL]
        ALL[:] = act
        if new:
            say("🌍 رموز جديدة انضافت للصياد: " + ", ".join(new))
    except Exception as e:
        say("⚠️ ما قدرت حدّث قائمة الرموز:", repr(e)[:80])


def usd_per_price(info):
    tv, ts = getattr(info, "trade_tick_value", 0) or 0, getattr(info, "trade_tick_size", 0) or 0
    return tv / ts if tv and ts else (getattr(info, "trade_contract_size", 0) or 100000)


def filling(info):
    fm = getattr(info, "filling_mode", 1)
    return mt5.ORDER_FILLING_FOK if fm & 1 else (mt5.ORDER_FILLING_IOC if fm & 2 else mt5.ORDER_FILLING_RETURN)


def risk_capital(balance):
    try:
        cap = float(jload(os.path.join(HERE, "control.json"), {}).get("capital") or 0)
        if cap > 0:
            return min(cap, balance)
    except Exception:
        pass
    return balance


def cfg_text(c):
    if not c:
        return ""
    p = [f"نطاق لـ{c['rto']}", f"شمعة×{c['mom']}"]
    if c.get("buf"):
        p.append("تأكيد كسر")
    if c.get("trend"):
        p.append("مع الاتجاه")
    if c.get("half"):
        p.append("نص بنص الهدف")
    return "، ".join(p)


# ======================= النطاق والإشارة (مشتركة بين التعلّم والتداول) =======================
def day_range(bars, day, rto):
    t = bars["time"].astype("int64")
    hr = (t // 3600) % 24
    sel = (t // 86400 == day) & (hr >= RANGE_FROM) & (hr < rto)
    if sel.sum() < 100:
        return None
    first = int(sel.argmax())
    last = int(len(sel) - 1 - sel[::-1].argmax())
    seg = bars[max(0, first - 600):last + 1]
    norm = float((seg["high"] - seg["low"]).mean()) or 1e-9
    return float(bars["high"][sel].max()), float(bars["low"][sel].min()), norm


def daily_closes(bars):
    t = bars["time"].astype("int64") // 86400
    days, idx = np.unique(t, return_index=True)
    last_idx = np.r_[idx[1:] - 1, len(t) - 1]
    return dict(zip(days.tolist(), bars["close"][last_idx].tolist()))


def trend_of(dc, day):
    """اتجاه الأيام الخمسة الماضية: +1 طالع، -1 نازل، 0 مش واضح."""
    ks = sorted(k for k in dc if k < day)
    if len(ks) < 6:
        return 0
    a, b = dc[ks[-6]], dc[ks[-1]]
    return 1 if b > a else (-1 if b < a else 0)


# ======================= التعلّم =======================
def sim(side, entry, dd, H, L, close_end, target, half):
    """صفقة بالقواعد: وقف، هدف، تعادل، قفل 70%، ونص الصفقة عند نص الهدف. النتيجة بوحدة R. محافظ: الوقف أول."""
    fav = (H - entry) if side == 1 else (entry - L)
    adv = (entry - L) if side == 1 else (H - entry)
    n = len(fav)
    if n == 0:
        return 0.0
    peak_prev = np.r_[0.0, np.maximum.accumulate(fav)[:-1]]
    lock = np.full(n, -dd)
    for r, k in reversed(LOCK_TIERS):
        lock = np.where(peak_prev >= r * dd, np.maximum(k * peak_prev, 0.05 * dd), lock)

    def first(mask, start=0):
        w = np.nonzero(mask[start:])[0]
        return int(w[0]) + start if len(w) else n

    def resolve(lk, start):
        k_sl = first(-adv <= lk, start)
        k_tp = first(fav >= target * dd, start)
        if k_sl <= k_tp and k_sl < n:
            return float(lk[k_sl]) / dd
        if k_tp < n:
            return target
        return float((close_end - entry) * side) / dd

    if not half:
        return resolve(lock, 0)
    t1 = HALF_AT * target
    k1 = first(fav >= t1 * dd)
    k_sl0 = first(-adv <= lock)
    if k1 >= n or k_sl0 <= k1:
        return resolve(lock, 0)
    lock2 = lock.copy()
    lock2[k1 + 1:] = np.maximum(lock2[k1 + 1:], 0.05 * dd)
    return 0.5 * t1 + 0.5 * resolve(lock2, k1)


def prep(r):
    """تقسيم الشموع على الأيام مرة وحدة (أسرع بـ50 مرة من البحث بكل الشموع لكل يوم)."""
    tt = r["time"].astype("int64")
    dayv = tt // 86400
    days, starts = np.unique(dayv, return_index=True)
    return dict(hr=(tt // 3600) % 24, days=days, starts=starts, ends=np.r_[starts[1:], len(tt)], rng=r["high"] - r["low"])


def build_trades(r, info, c, adr, spread, dc, pre=None):
    """كل صفقات التركيبة c على الأيام (وحدة باليوم): (يوم، اتجاه، دخول، وقف، H، L، سعر آخر اليوم)."""
    pre = pre or prep(r)
    hr, rng = pre["hr"], pre["rng"]
    H, L, C = r["high"], r["low"], r["close"]
    out = []
    slmin, slmax = SL_ADR[0] * adr, SL_ADR[1] * adr
    b = c["buf"] * adr
    for d, a, e in zip(pre["days"][:-1], pre["starts"][:-1], pre["ends"][:-1]):
        h = hr[a:e]
        sel = np.nonzero((h >= RANGE_FROM) & (h < c["rto"]))[0]
        if len(sel) < 100:
            continue
        first, last = a + int(sel[0]), a + int(sel[-1])
        hi, lo = float(H[a + sel].max()), float(L[a + sel].min())
        norm = float(rng[max(0, first - 600):last + 1].mean()) or 1e-9
        idx = a + np.nonzero((h >= c["rto"]) & (h < TRADE_TO))[0]
        if len(idx) == 0:
            continue
        cl = C[idx]
        hit = np.nonzero((rng[idx] >= c["mom"] * norm) & ((cl > hi + b) | (cl < lo - b)))[0]
        if len(hit) == 0:
            continue
        i = int(idx[hit[0]])
        side = 1 if C[i] > hi else -1
        if c["trend"]:
            tr = trend_of(dc, int(d))
            if tr and tr != side:
                continue
        entry = float(C[i]) + side * spread
        dd = min(max(abs(entry - (hi + lo) / 2), slmin), slmax)
        end = np.nonzero(h < EXIT_HOUR)[0]
        j = a + int(end[-1]) if len(end) else i
        if j <= i + 1:
            continue
        out.append((int(d), side, entry, dd, H[i + 1:j + 1], L[i + 1:j + 1], float(C[j])))
    return out


def mfe_of(tr):
    _, side, entry, dd, H, L, _ = tr
    fav = (H - entry) if side == 1 else (entry - L)
    adv = (entry - L) if side == 1 else (H - entry)
    stop = np.nonzero(adv >= dd)[0]
    upto = int(stop[0]) + 1 if len(stop) else len(fav)
    return max(0.0, float(fav[:upto].max())) / dd


def learn(sym):
    """بيجرّب كل التركيبات وبيختار. بيرجّع dict فيه الإعدادات والنتائج، أو None إذا ما في داتا كفاية."""
    info = mt5.symbol_info(sym)
    if info is None:
        return None
    r = mt5.copy_rates_from_pos(sym, mt5.TIMEFRAME_M1, 0, LEARN_DAYS * 1440)
    if r is None or len(r) < 25 * 1440:
        return None
    pre = prep(r)
    days = pre["days"]
    rngs = [float(r["high"][a:e].max() - r["low"][a:e].min()) for a, e in zip(pre["starts"], pre["ends"]) if e - a > 600]
    if len(rngs) < 15:
        return None
    adr = float(np.median(rngs))
    spread = float(np.median(r["spread"][-1440 * 5:])) * info.point if "spread" in (r.dtype.names or ()) else 0.0
    dc = daily_closes(r)
    cut = days[int(len(days) * 2 / 3)]
    cache, results = {}, []
    keys = list(GRID)
    for vals in itertools.product(*[GRID[k] for k in keys]):
        c = dict(zip(keys, vals))
        base = (c["rto"], c["mom"], c["buf"], c["trend"])
        if base not in cache:
            cache[base] = build_trades(r, info, c, adr, spread, dc, pre)
        trades = cache[base]
        train = [x for x in trades if x[0] < cut]
        test = [x for x in trades if x[0] >= cut]
        if len(train) < MIN_TRAIN:
            continue
        expected = float(np.median([mfe_of(x) for x in train]))          # من فترة التدريب بس
        target = min(max(TARGET_OF_EXPECTED * expected, TARGET_MIN_R), TARGET_MAX_R)
        rtr = [sim(x[1], x[2], x[3], x[4], x[5], x[6], target, c["half"]) for x in train]
        rte = [sim(x[1], x[2], x[3], x[4], x[5], x[6], target, c["half"]) for x in test]
        results.append(dict(c=c, expected=expected, target=target, tr=rtr, te=rte))
    if not results:
        return None

    def summary(x):
        allr = x["tr"] + x["te"]
        return dict(n=len(allr), n_tr=len(x["tr"]), n_te=len(x["te"]),
                    wr=round(100 * sum(1 for v in allr if v > 0) / max(1, len(allr))),
                    avg=round(float(np.mean(allr)), 3) if allr else 0.0, tot=round(float(np.sum(allr)), 1),
                    train=round(float(np.sum(x["tr"])), 1), test=round(float(np.sum(x["te"])), 1))

    best = max(results, key=lambda x: np.sum(x["tr"]) / np.sqrt(len(x["tr"])))   # أحسن ربح بالتدريب مع مراعاة العدد
    old = next((x for x in results if x["c"]["rto"] == 5 and x["c"]["buf"] == 0 and not x["c"]["trend"]
                and not x["c"]["half"] and x["c"]["mom"] == 1.3), None)
    share = float(np.mean([np.sum(x["tr"]) > 0 for x in results]))                # قديش من التركيبات ربحت بالتدريب

    def passes(x):
        """شروط صارمة ضد «الربح بالصدفة»: ربح بالتدريب وبالاختبار (يلي ما شافه)، ومعظم التركيبات رابحة."""
        s_ = summary(x)
        return (s_["train"] > 0 and s_["n_te"] >= MIN_TEST and s_["test"] / max(1, s_["n_te"]) >= 0.08
                and s_["train"] / max(1, s_["n_tr"]) >= 0.05 and share >= 0.6)

    # الأبسط أول: إذا القواعد البسيطة نجحت منعتمدها (أقل عرضة للصدفة)، وإلا المحسّنة إذا نجحت
    if old and passes(old):
        pick, mode = old, "بسيط"
    elif passes(best):
        pick, mode = best, "محسّن"
    else:
        pick, mode = best, "—"
    s = summary(pick)
    out = dict(t=time.time(), adr=adr, slmin=SL_ADR[0] * adr, slmax=SL_ADR[1] * adr, cfg=pick["c"],
               expected=round(pick["expected"], 2), target=round(pick["target"], 2), ok=mode != "—", mode=mode,
               tried=len(results), share=round(100 * share), best_test=summary(best)["test"], **s)
    if old:
        out["old"] = summary(old)
    return out


# ======================= الأخبار =======================
class News:
    def __init__(self):
        self.ev, self.t, self.warned = [], 0, False

    def refresh(self):
        if time.time() - self.t < NEWS_EVERY:
            return
        self.t = time.time()
        try:
            import ffcal                                       # رزنامة مشتركة مع بوت الأخبار (ما منطلبها مرتين = ما بينحظر)
            data, err = ffcal.get()
            if not data:
                raise RuntimeError(err or "فاضية")
            ev = []
            for e in data:
                if str(e.get("impact", "")).lower() != "high":
                    continue
                try:
                    ts = datetime.fromisoformat(str(e["date"])).astimezone(timezone.utc).timestamp()
                except Exception:
                    continue
                ev.append((ts, str(e.get("country", "")).upper(), str(e.get("title", ""))))
            if len(ev) != len(self.ev):
                say(f"📰 حدّثت الأخبار من النت: {len(ev)} خبر قوي هالأسبوع")
            self.ev = ev
            self.warned = False
        except Exception as e:
            self.t = time.time() - NEWS_EVERY + 600             # برجع بجرّب بعد 10 دقايق
            if not self.warned:
                say(f"📰 ما قدرت جيب الأخبار من النت ({e}) — بكمّل بلاها وبرجع بجرّب")
                self.warned = True

    @staticmethod
    def ccys(sym):
        c = {sym[:3], sym[3:6]}
        return c | {"USD"} if c & {"XAU", "XAG"} else c

    def block(self, sym):
        now = time.time()
        for ts, c, title in self.ev:
            if c in self.ccys(sym) and ts - NEWS_PAD <= now <= ts + max(NEWS_PAD, 1800):   # 🪤 بعد الخبر القوي نص ساعة: الكسور كتيرها كاذبة
                return f"{c} {title}"
        return None

    def next_for(self, sym):
        now = time.time()
        up = sorted(e for e in self.ev if e[1] in self.ccys(sym) and e[0] > now)
        if not up:
            return ""
        mins = int((up[0][0] - now) / 60)
        return f"خبر قوي ({up[0][1]}) بعد {mins // 60}س {mins % 60}د" if mins < 24 * 60 else ""


# ======================= التداول =======================
POS = {"list": []}                                    # صفقات الصياد (بتنقرا مرة بكل لفّة = أسرع)
BARS, DCS = {}, {}


def refresh_pos():
    POS["list"] = [p for p in (mt5.positions_get() or []) if is_hunter_magic(p.magic)]


def my_positions(sym):
    m = magic(sym)
    return [p for p in POS["list"] if p.magic == m and p.symbol == sym]


def all_hunter_positions():
    return list(POS["list"])


def get_bars(sym):
    """شموع الدقيقة: بتنجاب من جديد بس إذا في شمعة جديدة."""
    r1 = mt5.copy_rates_from_pos(sym, mt5.TIMEFRAME_M1, 0, 1)
    if r1 is None or len(r1) == 0:
        return None
    lt = int(r1[-1]["time"])
    c = BARS.get(sym)
    if c and c[0] == lt:
        return c[1]
    bars = mt5.copy_rates_from_pos(sym, mt5.TIMEFRAME_M1, 0, 2100)
    BARS[sym] = (lt, bars)
    return bars


def get_dc(sym, day):
    c = DCS.get(sym)
    if c and c[0] == day:
        return c[1]
    d1 = mt5.copy_rates_from_pos(sym, mt5.TIMEFRAME_D1, 0, 12)
    dc = {} if d1 is None else {int(x["time"]) // 86400: float(x["close"]) for x in d1}
    DCS[sym] = (day, dc)
    return dc


def exposure_block(sym, side):
    """ما منكدّس: أقصى 4 صفقات، وأقصى 2 بنفس الاتجاه على نفس العملة."""
    ps = all_hunter_positions()
    if len(ps) >= MAX_OPEN:
        return f"في {len(ps)} صفقات مفتوحة (الحد {MAX_OPEN})"
    exp = {}
    for p in ps:
        s = 1 if p.type == mt5.POSITION_TYPE_BUY else -1
        exp[(p.symbol[:3], s)] = exp.get((p.symbol[:3], s), 0) + 1
        exp[(p.symbol[3:6], -s)] = exp.get((p.symbol[3:6], -s), 0) + 1
    for ccy, s in ((sym[:3], side), (sym[3:6], -side)):
        if exp.get((ccy, s), 0) >= MAX_SAME_CCY:
            return f"في {exp[(ccy, s)]} صفقات بنفس الاتجاه على {ccy}"
    return None


def close_pos(sym, p, why, volume=None):
    tick, info = mt5.symbol_info_tick(sym), mt5.symbol_info(sym)
    buy = p.type == mt5.POSITION_TYPE_BUY
    res = mt5.order_send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=sym, volume=volume or p.volume, position=p.ticket,
                              type=mt5.ORDER_TYPE_SELL if buy else mt5.ORDER_TYPE_BUY,
                              price=tick.bid if buy else tick.ask, deviation=DEVIATION, magic=magic(sym),
                              comment="HUNTER " + ("lock" if "قفل" in why else "half" if "نص" in why else "time" if "الساعة" in why
                                                   else "maxloss" if "الخسارة" in why else "close"), type_filling=filling(info)))
    ok = res is not None and res.retcode == mt5.TRADE_RETCODE_DONE
    say(("🏁" if ok else "⚠️ ما قدرت سكّر"), f"{sym}: {why}")
    refresh_pos()
    return ok


def lot_for(info, capital, d_price, mult=1.0):
    per_lot = d_price * usd_per_price(info)
    if per_lot <= 0:
        return info.volume_min or 0.01
    lot = min(capital * RISK_PCT / 100, ML()) * mult / per_lot
    step = getattr(info, "volume_step", 0.01) or 0.01
    lot = max(info.volume_min or 0.01, np.floor(lot / step + 1e-9) * step)    # لتحت، لحتى ما تتعدّى الخسارة الحد
    return round(min(lot, HARD_MAX_LOT), 2)


def deal_pl(ticket):
    return sum(d.profit + getattr(d, "commission", 0.0) + getattr(d, "swap", 0.0)
               for d in (mt5.history_deals_get(position=int(ticket)) or []) if getattr(d, "entry", 1) != 0)


def manage(sym, ss, now_h):
    tick, info = mt5.symbol_info_tick(sym), mt5.symbol_info(sym)
    live = {str(p.ticket): p for p in my_positions(sym)}
    for tk in list(ss["pos"]):
        if tk not in live:
            pl = deal_pl(tk)
            ss["pnl"] += pl
            ss["guard"] = ss.get("guard", 0.0) + pl
            ss["streak"] = ss.get("streak", 0) + 1 if pl < 0 else 0
            ss["last_win"] = pl > 0                                            # 🔁 الرابح بيتكرّر: بعد ربح مسموح صفقة كمان
            pk = ss["pos"][tk].get("peak_usd", 0.0)
            say(f"💵 {sym} سكّرت: {pl:+.2f}$ (أعلى ربح وصلتلو {pk:+.2f}$) | نتيجة {sym} اليوم {ss['pnl']:+.2f}$")
            if pl < 0 and pk < 0.25 * abs(pl):                                # 🪤 ما ربحت ولا شي تقريباً ورجعت للستوب = كسر كاذب
                ss["fakes"] = (ss.get("fakes", []) + [ss.get("day")])[-10:]
                say(f"🪤 {sym}: هاد كان كسر كاذب ({sum(1 for x in ss['fakes'] if x == ss.get('day'))} اليوم) — بعد كسرين كاذبين بوقف عليها لبكرا")
            del ss["pos"][tk]
    for tk, p in live.items():
        buy = p.type == mt5.POSITION_TYPE_BUY
        side = 1 if buy else -1
        m = ss["pos"].get(tk)
        if m is None:
            dd = abs(p.price_open - p.sl) if p.sl else 0.0
            m = ss["pos"][tk] = {"d": dd or 20 * 10 * info.point, "peak": 0.0, "peak_usd": 0.0, "half": 0, "t1": 0.0}
            say(f"🔁 {sym}: لقيت صفقة مفتوحة من قبل ({'شراء' if buy else 'بيع'} {p.volume})، عم كمّل إدارتها")
        px = tick.bid if buy else tick.ask
        move = (px - p.price_open) * side
        m["peak"] = max(m.get("peak", 0.0), move)
        m["peak_usd"] = max(m.get("peak_usd", 0.0), p.profit)
        dd = m["d"]
        if now_h >= EXIT_HOUR:
            close_pos(sym, p, f"الساعة {EXIT_HOUR}:00 خلص اليوم ({p.profit:+.2f}$)")
            continue
        if p.profit <= -ML() * 1.3:
            close_pos(sym, p, f"الخسارة وصلت {ML():.1f}$")
            continue
        if m.get("t1") and not m.get("half") and move >= m["t1"] * dd:              # نص الصفقة عند نص الهدف
            step = getattr(info, "volume_step", 0.01) or 0.01
            vmin = info.volume_min or 0.01
            half = round(round(p.volume / 2 / step) * step, 2)
            if half >= vmin and p.volume - half >= vmin - 1e-9:
                if close_pos(sym, p, f"سكّرت نص الصفقة ({half}) عند نص الهدف — ربح بالجيب ≈{p.profit / 2:+.2f}$", volume=half):
                    m["half"] = 1
                    m["peak_usd"] = m["peak_usd"] / 2
                    continue
            else:
                m["half"] = 1                                                     # اللوت صغير ما بينقسم
        kf = keep_frac(m["peak"], dd)
        risk_usd = dd * usd_per_price(info) * p.volume                # 1R بالدولار
        if risk_usd > 0 and m["peak_usd"] >= 0.6 * risk_usd:          # الربح صار قد نص المخاطرة وأكتر: منحفظ 70%
            kf = max(kf or 0.0, 0.70)
        elif risk_usd > 0 and m["peak_usd"] >= 0.35 * risk_usd:       # ما بترجع خسارة
            kf = max(kf or 0.0, 0.25)
        if kf and m["peak_usd"] > 0 and p.profit < kf * m["peak_usd"]:
            close_pos(sym, p, f"قفل الربح: وصل {m['peak_usd']:+.2f}$ ورجع لـ {p.profit:+.2f}$ — سكّرت قبل ما يرجع أكتر")
            continue
        want = None
        if kf:
            want = p.price_open + side * max(kf * m["peak"], 0.05 * dd)
        elif m.get("half"):
            want = p.price_open + side * 0.05 * dd
        if want is not None:
            new_sl = round(want, info.digits)
            stp = max(info.point * 10, 0.05 * dd)
            better = (p.sl == 0) or ((new_sl - p.sl) * side > stp)
            stops = (getattr(info, "trade_stops_level", 0) or 0) * info.point
            if better and (px - new_sl) * side > stops:
                r = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=sym, position=p.ticket, sl=new_sl, tp=p.tp))
                if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE and time.time() - m.get("said", 0) > 60:
                    m["said"] = time.time()
                    keep = (new_sl - p.price_open) * side * usd_per_price(info) * p.volume
                    say(f"🔒 {sym}: الوقف صار {new_sl} — مضمون تقريباً {keep:+.2f}$ (أعلى ربح {m['peak_usd']:+.2f}$)")


def try_open(sym, ss, stats, bars, dc, now, now_h, capital, news, day_pnl):
    info, tick = mt5.symbol_info(sym), mt5.symbol_info_tick(sym)
    try:                                                       # ساعات الشغل (من السجل: الصياد بيربح بجلسة نيويورك)
        with open(os.path.join(HERE, "allowed_symbols.json"), encoding="utf-8") as f_:
            hrs = json.load(f_).get("hunter_hours")
        import kowin
        al_ = json.load(open(os.path.join(HERE, "allowed_symbols.json"), encoding="utf-8"))
        if sym in (al_.get("hunter_block") or []):
            return "⛔ منشالة: كانت خسرانة"
        if al_.get("hunter_only") and sym not in al_["hunter_only"]:       # بس العملات يلي جرّبناها وربحت
            return "⛔ مو من الرابحين المجرّبين"
        hw_ = al_.get("hunter_windows")                                      # بس الساعات يلي ربح فيها (سيرفر)
        if hw_:
            m_ = (int(now) // 60) % 1440
            if not any(a <= m_ < b for a, b in hw_):
                return "برّا ساعات الربح المجرّبة"
        allday = al_.get("hunter_allday", True)
        if not allday and not kowin.in_window(now):              # طلب صاحب البوت: الصياد طول اليوم لنعرف أنسب وقت إلو
            return f"برّا افتتاح لندن/نيويورك ({kowin.label()} سيرفر)"
    except Exception:
        pass
    if ss["trades"] >= MAX_TRADES_DAY and not (ss.get("last_win") and ss["trades"] < 10):   # 🔁 7/12: آخر صفقة ربحت ← بيكمّل (لحد 10 باليوم)
        return "خلّص صفقات اليوم لهالعملة"
    if my_positions(sym):
        return "في صفقة مفتوحة"
    try:
        import ledger
        if ledger.blocked("hunter", sym):
            return "⛔ موقوفة مؤقتاً: خسّرت بالحقيقي (السجل الحقيقي)، برجع بجرّبها بعد شوي"
        import kolab
        if kolab.blocked("hunter", sym):
            return "⛔ المختبر: هالعملة أو هالساعة بتخسّر للصياد، الحساب A ما بيفوت فيها"
    except Exception:
        pass
    if not stats or "cfg" not in stats:
        return "📚 بالدور عند المتعلّم (بيتعلّم من آخر 60 يوم)..."
    c = stats["cfg"]
    if now_h < c["rto"]:
        return f"عم يعلّم نطاق الصبح (لحد الساعة {c['rto']})"
    if now_h >= TRADE_TO:
        return "خلص وقت الفتح لليوم"
    if DAILY_STOP_PCT and day_pnl <= -capital * DAILY_STOP_PCT / 100:
        return "⛔ وصل حد خسارة اليوم للصياد"
    if not stats.get("ok") and not force_all():
        return f"⏸ موقوفة لحالها: ما نجحت بالاختبارين (تدريب {stats['train']:+.1f}R / اختبار {stats['test']:+.1f}R)"
    nb = news.block(sym)
    if nb:
        return f"📰 ناطر الخبر يخلص: {nb[:40]}"
    day = now // 86400
    if callable(bars):
        bars = bars()
    if callable(dc):
        dc = dc()
    if bars is None or len(bars) < 200:
        return "عم يجيب الشموع..."
    rg = day_range(bars, day, c["rto"])
    if rg is None:
        return "النطاق لسا ما اكتمل"
    hi, lo, norm = rg
    last = bars[-2]
    if int(last["time"]) == ss.get("last_bar"):
        return ss.get("wait", "")
    ss["last_bar"] = int(last["time"])
    b = c["buf"] * stats["adr"]
    dg = info.digits
    tr = trend_of(dc, day) if c["trend"] else 0
    want = {1: f"فوق {hi + b:.{dg}f}", -1: f"تحت {lo - b:.{dg}f}"}
    ss["wait"] = "عم يستنى الكسر: " + (want[tr] + " (مع الاتجاه)" if tr else f"{want[1]} أو {want[-1]}")
    cl = float(last["close"])
    side = 1 if cl > hi + b else (-1 if cl < lo - b else 0)
    prev = bars[-3]
    if side == 0 or max(float(last["high"] - last["low"]), float(prev["high"] - prev["low"])) < c["mom"] * norm:
        return ss["wait"]
    # 🪤 ضد الكسر الكاذب (أساس الصياد):
    rng_ = float(last["high"] - last["low"]) or 1e-9
    if abs(cl - float(last["open"])) < 0.5 * rng_:                       # 1) شمعة الكسر لازم جسمها قوي، مو ذيل
        return ss["wait"] + " — 🪤 شمعة الكسر ذيل (ممكن كاذب)، تركتها"
    pc = float(prev["close"])
    if not ((side == 1 and pc > hi + b) or (side == -1 and pc < lo - b)):  # 2) شمعتين ورا بعض مسكّرين برّا النطاق (تأكيد)
        ss["wait"] = f"🪤 كسر {'لفوق' if side == 1 else 'لتحت'} — ناطر شمعة تأكيد تسكّر برّا كمان"
        return ss["wait"]
    if abs(cl - (hi + b if side == 1 else lo - b)) > 2 * b + 0.5 * norm:  # 3) ما منلحق سعر طار كتير (بيرجع)
        return ss["wait"] + " — 🪤 السعر بعّد كتير عن الكسر، ما لحقتو"
    fk = ss.get("fakes", [])                                                # 4) كسرين كاذبين اليوم على هالعملة ← خلص لليوم
    if sum(1 for x in fk if x == day) >= 2:
        return "🪤 كسرين كاذبين اليوم على هالعملة — بستنى بكرا"
    if tr and tr != side:
        return ss["wait"] + " — كسر عكس الاتجاه، تركتو"
    ex = exposure_block(sym, side)
    if ex:
        return f"🛡️ ما فتحت: {ex}"
    price = tick.ask if side == 1 else tick.bid
    dd = min(max(abs(price - (hi + lo) / 2), stats["slmin"]), stats["slmax"])
    if (tick.ask - tick.bid) > SPREAD_OF_SL * dd:
        return "السبريد عالي هلق، ناطر"
    target = stats["target"]
    sl = round(price - side * dd, dg)
    tp = round(price + side * target * dd, dg)
    mult = 0.5 if ss.get("streak", 0) >= 2 else 1.0
    lot = lot_for(info, capital, dd, mult)
    if dd * usd_per_price(info) * lot > ML() * 1.2:
        return f"الوقف بعيد كتير على أصغر لوت (خسارة ≈{dd * usd_per_price(info) * lot:.0f}$ > {ML():.1f}$)، تركت الكسر"
    res = mt5.order_send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=sym, volume=lot,
                              type=mt5.ORDER_TYPE_BUY if side == 1 else mt5.ORDER_TYPE_SELL, price=price, sl=sl, tp=tp,
                              deviation=DEVIATION, magic=magic(sym), comment="HUNTER", type_filling=filling(info)))
    if res is None or res.retcode != mt5.TRADE_RETCODE_DONE:
        say(f"⚠️ {sym}: ما انفتحت الصفقة:", getattr(res, "retcode", None), getattr(res, "comment", ""))
        return "ما زبط الفتح، رح جرّب الكسر الجاي"
    refresh_pos()
    ps = my_positions(sym)
    tk = str(ps[-1].ticket) if ps else str(getattr(res, "order", 0))
    ss["pos"][tk] = {"d": dd, "peak": 0.0, "peak_usd": 0.0, "half": 0, "t1": HALF_AT * target if c["half"] else 0.0}
    ss["trades"] += 1
    risk = dd * usd_per_price(info) * lot
    say(f"🎯 {sym}: كسر {'لفوق' if side == 1 else 'لتحت'} — فتحت {'شراء' if side == 1 else 'بيع'} {lot} لوت"
        + (" (نص اللوت بعد خسارتين)" if mult < 1 else "")
        + f" | الوقف {sl} (≈-{risk:.2f}$) | الهدف {tp} (≈+{target * risk:.2f}$، {target}R)"
        + (f" | نص الصفقة بيتسكّر عند ≈+{HALF_AT * target * risk:.2f}$" if c["half"] else ""))
    return "فتح صفقة"


def main():
    if not mt5.initialize():
        say("ما قدرت اتصل بـ MT5:", mt5.last_error())
        return
    acc = mt5.account_info()
    if DEMO_ONLY and acc.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
        say("هاد حساب حقيقي، الصياد موقّف. جرّب على ديمو أول شي.")
        return
    try:
        if os.path.exists(ADD_FLAG):
            os.remove(ADD_FLAG)
            say(f"🌍 ضفت {kosyms.add_all(mt5)} عملة ومعدن جديد لـ Market Watch")
        kosyms.dump(mt5)                                          # شو في بـ Market Watch
    except Exception as e:
        say("⚠️ ما قدرت اقرا Market Watch:", repr(e)[:80])
    refresh_symbols()
    last_syms = time.time()
    st = jload(STATE, {})
    if st.get("login", None if ACCT2 else "?") not in (None, acc.login):   # 🔁 حساب جديد ← كلشي من الصفر (التعلّم بيضل: هو عن العملات)
        say(f"🔁 حساب جديد {acc.login}: صفّرت عدّادات الصياد (صفقات ونتيجة اليوم لكل عملة)")
        st = {}
    st["login"] = acc.login
    st.setdefault("syms", {})
    st["stats"] = save_stats(load_stats())
    stats_mt = os.path.getmtime(STATS) if os.path.exists(STATS) else 0
    news = News()
    say(f"🎯 الصياد الذكي شغّال على {acc.login} | رأس المال للمخاطرة {risk_capital(acc.balance):,.0f}$ | "
        f"{RISK_PCT}% للصفقة (أقصى {MAX_LOSS_USD:g}$) | أقصى {MAX_OPEN} صفقات سوا")
    last_on, last_hb, last_status = None, 0, 0
    while True:
        try:
            if time.time() - last_syms > 120:
                last_syms = time.time()
                if os.path.exists(ADD_FLAG):
                    try:
                        os.remove(ADD_FLAG)
                        say(f"🌍 ضفت {kosyms.add_all(mt5)} عملة ومعدن جديد لـ Market Watch")
                    except Exception:
                        pass
                refresh_symbols()
            try:                                                  # تعلّم من زر الواجهة؟ منحمّلو
                m_ = os.path.getmtime(STATS)
                if m_ > stats_mt + 0.5:
                    stats_mt = m_
                    st["stats"] = save_stats(st["stats"])
            except Exception:
                pass
            refresh_pos()
            on = enabled()
            if on != last_on:
                say("🎯 العملات الشغّالة: " + (", ".join(on) if on else "ولا وحدة — شغّل عملة من الأزرار"))
                last_on = on
            news.refresh()
            if os.path.exists(RESET_FLAG):
                try:
                    os.remove(RESET_FLAG)
                except Exception:
                    pass
                for v in st["syms"].values():
                    v.update(trades=0, pnl=0.0, last_bar=None, streak=0)
                jsave(STATE, st)
                say("🔄 صفّرت العداد: صفقات اليوم ونتيجة اليوم لكل العملات (الصفقات المفتوحة ما انلمست، وحد خسارة اليوم بضل محمي)")
            acc_ = mt5.account_info()
            if acc_ is None:                                      # انقطع MT5؟ منرجع نتصل
                if time.time() - getattr(main, "_warn", 0) > 60:
                    main._warn = time.time()
                    say("⚠️ MT5 مش متصل هلق، عم حاول ارجع اتصل...")
                mt5.shutdown()
                time.sleep(5)
                mt5.initialize()
                continue
            cap = risk_capital(acc_.balance)
            active = list(on) + [s for s in ALL if s not in on and st["syms"].get(s, {}).get("pos")]
            status = {}
            try:                                               # 🔄 صاحب البوت صفّر الأرباح ← عدّادات اليوم من الصفر
                import kolab
                ep = kolab.ep_t()
                if ep and st.get("ep") != ep:
                    st["ep"] = ep
                    for v in st["syms"].values():
                        v.update(trades=0, pnl=0.0, guard=0.0)
            except Exception:
                pass
            for sym in active:
                tick = mt5.symbol_info_tick(sym)
                if tick is None:
                    continue
                now = int(tick.time)
                day, now_h = now // 86400, (now // 3600) % 24
                ss = st["syms"].setdefault(sym, {"day": day, "trades": 0, "pnl": 0.0, "guard": 0.0, "pos": {}})
                if ss["day"] != day:
                    ss.update(day=day, trades=0, pnl=0.0, guard=0.0, last_bar=None)
                stats = st["stats"].get(sym)                       # التعلّم صار ببوت لحالو (المتعلّم) = الصياد ما بيوقف
                manage(sym, ss, now_h)
                msg = "مطفية — عم كمّل إدارة الصفقة المفتوحة بس"
                if sym in on:
                    day_pnl = sum(v.get("guard", 0.0) for v in st["syms"].values() if v.get("day") == day)
                    msg = try_open(sym, ss, stats, lambda s=sym: get_bars(s), lambda s=sym, d=day: get_dc(s, d),
                                   now, now_h, cap, news, day_pnl)
                fl = sum(p.profit for p in my_positions(sym))
                status[sym] = {"msg": msg, "pnl": round(ss["pnl"], 2), "float": round(fl, 2), "trades": ss["trades"],
                               "target": (stats or {}).get("target"), "ok": (stats or {}).get("ok"),
                               "cfg": cfg_text((stats or {}).get("cfg")), "news": news.next_for(sym)}
            if time.time() - last_status > 2:
                last_status = time.time()
                jsave(STATUS, {"t": time.strftime("%H:%M:%S"), "syms": status})
                jsave(STATE, st)
            if time.time() - last_hb > 300:
                last_hb = time.time()
                tot = sum(v.get("pnl", 0) + v.get("float", 0) for v in status.values())
                say(f"🎯 عم راقب {len(on)} عملة | نتيجة الصياد اليوم {tot:+.2f}$")
        except KeyboardInterrupt:
            raise
        except Exception as e:
            say("⚠️ خطأ مؤقت:", repr(e))
        time.sleep(1.0)                          # كل ثانية: ربع الثانية كان يتقّل MT5 والمعالج (كل البوتات صارت تتأخر)


def learner():
    """🧠 المتعلّم: بوت لحالو بيتعلّم عملة ورا عملة طول الوقت (الأقدم أول)، فالصياد بيضل سريع."""
    while not mt5.initialize():
        say("ما قدرت اتصل بـ MT5:", mt5.last_error())
        time.sleep(10)
    refresh_symbols()
    say(f"🧠 المتعلّم شغّال: {len(ALL)} رمز، كل رمز بيتعلّم كل 6 ساعات (الشغّالة بالصياد أول)")
    failed, last_syms = {}, time.time()
    while True:
        try:
            if time.time() - last_syms > 120:
                last_syms = time.time()
                refresh_symbols()
            if mt5.terminal_info() is None:
                mt5.shutdown()
                time.sleep(5)
                mt5.initialize()
                continue
            stats, on = load_stats(), set(enabled())
            now = time.time()
            try:                                                  # 🧠 بس العملات يلي الصياد بيتداولها (+الدهب): 125 عملة × 60 يوم دقايق كانت تعبّي رام MT5 (600MB+) وتعلّق كلشي
                with open(os.path.join(HERE, "allowed_symbols.json"), encoding="utf-8") as f_:
                    only = set(json.load(f_).get("hunter_only") or [])
            except Exception:
                only = set()
            pool = [s for s in ALL if not only or s in only or s == "XAUUSD"]
            todo = [s for s in pool if now - stats.get(s, {}).get("t", 0) > LEARN_EVERY and now - failed.get(s, 0) > 3600]
            if not todo:
                time.sleep(30)
                continue
            todo.sort(key=lambda s: (s not in on, stats.get(s, {}).get("t", 0)))
            sym = todo[0]
            mt5.symbol_select(sym, True)
            t0 = time.time()
            s2 = learn(sym)
            if not s2:
                failed[sym] = now
                say(f"📚 {sym}: لسا ما في تاريخ أسعار كفاية (MT5 عم ينزّلو)، برجعلو بعد ساعة")
                continue
            save_stats({sym: s2})
            o = s2.get("old")
            say(f"📊 {sym} ({kosyms.ar_name(sym)}): {s2['tried']} تركيبة — ({s2.get('mode', '')}) {cfg_text(s2['cfg'])}، هدف {s2['target']}R | "
                f"تدريب {s2['train']:+.1f}R، اختبار {s2['test']:+.1f}R، نجاح {s2['wr']}% "
                + ("✅" if s2["ok"] else "⏸") + (f" | البسيط {o['tot']:+.1f}R" if o else "") + f" | {time.time() - t0:.1f}ث | باقي {len(todo) - 1}")
            time.sleep(0.5)
        except KeyboardInterrupt:
            break
        except Exception as e:
            say("⚠️ خطأ بالمتعلّم:", repr(e)[:120])
            time.sleep(5)


def learn_all():
    if not mt5.initialize():
        print("ما قدرت اتصل بـ MT5:", mt5.last_error(), "— تأكد إنو MT5 مفتوح")
        return
    refresh_symbols()
    say(f"📊 رح علّم {len(ALL)} رمز (كل واحد كم ثانية)...")
    rows = []
    for sym in ALL:
        if not mt5.symbol_select(sym, True):
            continue
        say(f"📊 عم علّم {sym}...")
        s = learn(sym)
        if s:
            rows.append((sym, s))
    save_stats({k: v for k, v in rows})
    rows.sort(key=lambda x: (not x[1]["ok"], -x[1]["tot"]))
    good = [s for s, v in rows if v["ok"]]
    old_te = sum(v["old"]["test"] for _, v in rows if v.get("old"))
    opt_te = sum(v.get("best_test", v["test"]) for _, v in rows)
    pick_te = sum(v["test"] for _, v in rows if v["ok"])
    out = [f"🎯 الصياد الذكي — شو تعلّم من آخر {LEARN_DAYS} يوم (كل عملة جرّبت 32 تركيبة، واختبار على آخر 20 يوم ما شافهن)",
           f"النتيجة: ({len(good)} رابحة من {len(rows)}) — " + (("بيصيد: " + ", ".join(good)) if good else "ولا عملة نجحت هلق"),
           "مقارنة عادلة (آخر 20 يوم بس، يلي ما انشافت وقت الاختيار):",
           f"   القواعد البسيطة على كل العملات {old_te:+.1f}R | أحسن تركيبة لكل عملة {opt_te:+.1f}R | "
           f"العملات يلي الصياد عم يصيدها {pick_te:+.1f}R (هاد الرقم متفائل: اخترناهن لأنهن ربحوا فيه)", ""]
    for sym, v in rows:
        o = v.get("old")
        out.append(f"{'✅' if v['ok'] else '⏸'} {sym} ({kosyms.ar_name(sym)}){' [' + v.get('mode', '') + ']' if v['ok'] else ''}: {v['n']} صفقة | "
                   f"نجاح {v['wr']}% | معدل {v['avg']:+.2f}R | تدريب {v['train']:+.1f}R / اختبار {v['test']:+.1f}R | هدف {v['target']}R"
                   + (f" | البسيط: تدريب {o['train']:+.1f} / اختبار {o['test']:+.1f}" if o else ""))
        out.append(f"      الإعدادات: {cfg_text(v['cfg'])}")
    out += ["", "✅ = ربحت بالتدريب وبالاختبار (آخر 20 يوم ما شافها وقت الاختيار)، والصياد بيفتح عليها.",
            "(بسيط) = القواعد البسيطة نجحت فاعتمدناها. (محسّن) = البسيطة ما نجحت بس تركيبة محسّنة نجحت.",
            "⏸ = ما نجحت، الصياد بيستناها ومنعيد الحساب كل 6 ساعات.",
            "R = مسافة الوقف (+1R = ربحت قد ما كنت مخاطر). نجاح الماضي ما بيضمن المستقبل: جرّب ديمو أسابيع.",
            "تنبيه: كل ما جرّبنا تركيبات أكتر بيزيد احتمال نلاقي وحدة ربحت بالصدفة؛ لهيك منشترط الاختبار على آخر 20 يوم."]
    with open(REPORT, "w", encoding="utf-8") as f:
        f.write("\n".join(out) + "\n")
    print("\n".join(out))
    mt5.shutdown()


if __name__ == "__main__":
    if "--learner" in sys.argv:
        learner()
    elif "--learn" in sys.argv:
        learn_all()
    else:
        main()
