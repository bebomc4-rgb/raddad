# -*- coding: utf-8 -*-
"""🕸 الشبكة الذكية — شبكة متحرّكة بتتعلّم من الصياد وبتمشي مع الأخبار.

  • العملات: يلي «المتعلّم» شايفها رابحة هالفترة (hunter_stats.json → ok، الأحسن بالاختبار)، أعلى GRID_SYMS عملات، وبتتجدّد كل 10 د.
  • الاتجاه: مع الترند بس (EMA50 فوق/تحت EMA200 على ربع ساعة، والسعر بنفس الجهة). بلا ترند ← ما في شبكة جديدة.
  • الشبكة: أوامر Buy Stop (بالصعود) أو Sell Stop (بالنزول) على مسافات = max(نص ATR ربع ساعة، 3 × السبريد)،
    لحد GRID_LEVELS مستويات. كل ما السعر بيبعد عن الأوامر بعكس الاتجاه، الأوامر بتلحقو (متحرّكة).
  • الأخبار: من 15 د قبل الخبر القوي لـ 15 د بعدو ← ما في أوامر جديدة وبتنشال المعلّقة.
    من 15 لـ 45 د بعد الخبر ← وضع الكسر: أمر شراء فوق وبيع تحت، وأول واحد بيتفعّل بيحدّد الاتجاه وبيلغي التاني.
  • الحماية لكل شبكة (كل صفقاتها على العملة سوا): خسارة GRID_MAX_LOSS$ ← بتتسكّر كلها.
    قفل الربح: لما ربحها يوصل lock_from$ (متل باقي البوتات) ← ما بترجع تحت keep% من أعلى ربح.
    وكل صفقة إلها ستوب عند الوسيط (ما بتخسر أكتر من حصّتها من الحد) لو البوت وقف.
  • 🧠 بتتعلّم من خسارتها (grid_learn.json، من تاريخ صفقاتها بـ MT5، بلا تسكيراتك اليدوية):
    - كل خسارة على عملة ← دخولها بيصير أبعد (كسر أقوى) ×1.25، وكل ربح بيرجّعها شوي.
    - 3 خسارات ورا بعض على عملة ← بتوقف عليها 2 س، وإذا رجعت خسرت 6 س، بعدين 24 س (وبتاخد العملة الجاية من المتعلّم).
    - وضع «بعد الخبر» إذا خسّر على عملة (آخر 3) ← بيوقف عليها يومين.
    - ساعة باليوم خسرانة (≥4 صفقات، صافي سالب، ربح أقل من 35%) ← ما بتفتح فيها.
    - ما بتراهن نفس الرهان مرتين: إذا في شبكة مفتوحة شارية دولار (مثلاً EURUSD بيع)، ما بتفتح USDDKK شراء.
  • DEMO_ONLY: ما بتشتغل على حساب حقيقي.
  الإعدادات: grid_cfg.json (اللوحة)، وقفل الربح من straddle_cfg.json (lock_from_A / give_pct)."""
import json
import os
import time
from datetime import datetime, timezone

import numpy as np
import MetaTrader5 as mt5

import ffcal

HERE = os.path.dirname(os.path.abspath(__file__))
STATS = r"Z:\opt\kobot\bot\hunter_stats.json"          # المتعلّم بيكتبها عالحساب الأساسي؛ الحسابين بيتعلّموا منها
ACCT2 = os.environ.get("KO_ACCT") == "2"
MAGIC0 = 90000                                          # 90000–90299: الشبكة الذكية (رقم لكل عملة)
DEMO_ONLY = True
LOOP_SEC = 1.0
FILLS = (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_RETURN)


def log(*a):
    print(datetime.now().strftime("%H:%M:%S"), *a, flush=True)


def rj(p, d):
    try:
        with open(p, encoding="utf-8") as h:
            return json.load(h)
    except Exception:
        return d


_C = [0.0, {}]


def cfg():
    if time.time() - _C[0] > 15:
        g = rj(os.path.join(HERE, "grid_cfg.json"), {})
        sc = rj(os.path.join(HERE, "straddle_cfg.json"), {})
        _C[0], _C[1] = time.time(), dict(
            lot=min(0.1, max(0.01, float(g.get("lot", 0.01)))),
            levels=int(min(6, max(1, g.get("levels", 4)))),
            max_loss=float(min(500, max(1, g.get("max_loss", 20.0)))),
            syms=int(min(8, max(1, g.get("syms", 4)))),
            lock_from=float(g.get("lock_from", 3.0)),          # قفل الشبكة لحالها (مو من الكسر: هناك صار «بلا قفل» وكانت الشبكة بلا أخد ربح)
            keep=min(0.9, max(0.3, float(g.get("keep", 0.7)))),
            block=[str(x).upper() for x in g.get("block", ["EURUSD", "EURJPY", "USDJPY", "GBPJPY", "EURCHF", "USDCHF", "USDDKK", "EURHKD"])])   # صاحب البوت: شيل يلي خسّرت
    return _C[1]


# ===== العملات من المتعلّم =====
_S = [0.0, []]


_G = [0.0, []]


def pick_syms(n, skip=()):
    if time.time() - _G[0] > 600 or not _G[1]:
        _G[0] = time.time()
        st = rj(STATS, {})
        good = sorted([(s, v.get("test", 0)) for s, v in st.items() if isinstance(v, dict) and v.get("ok") and v.get("test", 0) > 0],
                      key=lambda t: -t[1])
        try:                                                  # بس عملات الصياد المسموحة (يلي ربحت) + الدهب — بلا الغريبة (USDDKK, EURHKD…)
            with open(os.path.join(HERE, "allowed_symbols.json"), encoding="utf-8") as h_:
                only = set(json.load(h_).get("hunter_only") or [])
        except Exception:
            only = set()
        pool = only | {"XAUUSD"} if only else None
        blk = set(cfg().get("block", []))
        cand = [s for s, _ in good[:40]]
        if "XAUUSD" not in cand and "XAUUSD" not in blk:           # الدهب دايماً بالشبكة (فلاتر الترند/السبريد/التعلّم بتضل شغّالة)
            cand.insert(0, "XAUUSD")
        _G[1] = [s for s in cand if (pool is None or s in pool) and s not in blk and mt5.symbol_select(s, True) and mt5.symbol_info(s)]
    out = [s for s in _G[1] if s not in skip][:n]
    if out != _S[1]:
        log("🧠 من المتعلّم: الشبكة على " + (", ".join(out) or "ولا عملة لسا")
            + (f" (موقوفة لأنها خسّرت: {', '.join(sorted(skip))})" if skip else ""))
    _S[1] = out
    return out


# ===== 🧠 التعلّم من الخسارة =====
LEARN = os.path.join(HERE, "grid_learn.json")
_L = {"t": 0.0}
LEARN_REASONS = (3, 4, 5)                               # البوت (قفل/حد)، الستوب، الهدف — مو تسكيراتك اليدوية


def learn_state():
    if "d" not in _L:
        d = rj(LEARN, {})
        d.setdefault("seen", [])
        d.setdefault("sym", {})
        d.setdefault("hours", {})
        _L["d"] = d
    return _L["d"]


def save_learn():
    d = learn_state()
    d["seen"] = d["seen"][-600:]
    try:
        tmp = LEARN + ".tmp"
        with open(tmp, "w", encoding="utf-8") as h:
            json.dump(d, h, ensure_ascii=False)
        os.replace(tmp, LEARN)
    except Exception:
        pass


def learn():
    """كل دقيقة: الصفقات يلي تسكّرت ← دروس لكل عملة وساعة ووضع"""
    if time.time() - _L["t"] < 60:
        return
    _L["t"] = time.time()
    d = learn_state()
    seen = set(d["seen"])
    now = time.time()
    try:
        ds = mt5.history_deals_get(datetime.fromtimestamp(now - 3 * 86400, timezone.utc), datetime.fromtimestamp(now + 86400, timezone.utc)) or []
    except Exception:
        return
    by = {}
    for x in ds:
        if MAGIC0 <= x.magic < MAGIC0 + 300 and x.type in (0, 1):
            by.setdefault(x.position_id, []).append(x)
    changed = False
    for pid, dl in sorted(by.items(), key=lambda kv: max(x.time_msc for x in kv[1])):
        if pid in seen:
            continue
        op = [x for x in dl if x.entry == 0]
        cl = [x for x in dl if x.entry in (1, 3)]
        if not op or not cl or sum(x.volume for x in cl) + 1e-9 < sum(x.volume for x in op):
            continue                                           # لسا مفتوحة
        seen.add(pid)
        d["seen"].append(pid)
        changed = True
        o, last = op[0], cl[-1]
        if last.reason not in LEARN_REASONS:
            continue                                           # إنت سكّرتها بإيدك: ما منتعلّم منها
        pl = round(sum(x.profit + x.swap + x.commission for x in cl) + o.commission, 2)
        sym, news_mode = o.symbol, "news" in (o.comment or "")
        S = d["sym"].setdefault(sym, dict(wide=1.0, streak=0, pauses=0, until=0, news=[], res=[]))
        S["res"] = (S["res"] + [pl])[-10:]
        if pl < 0:
            S["streak"] += 1
            S["wide"] = round(min(3.0, S["wide"] * 1.25), 3)
            if S["streak"] >= 3:
                hrs = (2, 6, 24)[min(S["pauses"], 2)]
                S["until"], S["pauses"], S["streak"] = now + hrs * 3600, S["pauses"] + 1, 0
                log(f"🧠 {sym}: 3 خسارات ورا بعض — وقّفتها {hrs} س (الدخول صار أبعد ×{S['wide']:.2f})")
            else:
                log(f"🧠 {sym}: خسرت {pl:+.2f}$ — الدخول الجاي أبعد ×{S['wide']:.2f} (خسارة {S['streak']} ورا بعض)")
        else:
            S["streak"] = 0
            S["wide"] = round(max(1.0, S["wide"] * 0.9), 3)
            if sum(S["res"][-5:]) > 0:
                S["pauses"] = max(0, S["pauses"] - 1)          # رجعت تربح: العقوبة الجاية أخف
        if news_mode:
            S["news"] = (S["news"] + [pl])[-3:]
            if len(S["news"]) >= 2 and sum(S["news"]) < 0:
                S["news_off"] = now + 48 * 3600
                log(f"🧠 {sym}: وضع «بعد الخبر» خسّر ({sum(S['news']):+.2f}$) — وقّفتو عليها يومين")
        h = str((o.time // 3600) % 24)                         # ساعة السيرفر
        H = d["hours"].setdefault(h, dict(n=0, w=0, net=0.0))
        H["n"] += 1
        H["w"] += 1 if pl > 0 else 0
        H["net"] = round(H["net"] + pl, 2)
    if changed:
        save_learn()


# ===== 🧠 التعلّم من أخطاء كل البوتات (الحسابين): أيا عملة بأيا ساعة الدخلات بتطلع خضرا فوراً؟ =====
_CL = [0.0, {}]


def clean_table():
    """من سجل كل البوتات: الدخلة «نضيفة» إذا ربحت ونزولها ما تعدّى نص أعلى ربحها (يعني طلعت خضرا بسرعة).
    {(عملة، ساعة UTC): [نضيفة، كل]} و {(عملة، None): ...}. كل 10 د."""
    if time.time() - _CL[0] < 600:
        return _CL[1]
    _CL[0] = time.time()
    T = {}
    for f in (r"Z:\opt\raddad\data\kobot\journal.json", r"Z:\opt\raddad\data\kobot\acct2\journal.json"):
        for j in rj(f, []) or []:
            try:
                mfe, mae = j.get("mfe"), j.get("mae")
                if mfe is None or mae is None:
                    continue
                h = int(j["open_t"][11:13])
                ok = mfe > 0 and abs(mae) <= 0.5 * mfe
                for k in ((j["sym"], h), (j["sym"], None)):
                    r = T.setdefault(k, [0, 0])
                    r[0] += 1 if ok else 0
                    r[1] += 1
            except Exception:
                pass
    _CL[1] = T
    return T


def entry_ok(sym):
    """None = تمام، أو سبب الرفض"""
    T = clean_table()
    h = datetime.now(timezone.utc).hour
    for k, lab, lim in (((sym, h), f"الساعة {h}:00", 0.4), ((sym, None), "كل الأوقات", 0.3)):   # كل الأوقات أخف: دخلات الكسر/الصياد مو متل سحبات الشبكة
        r = T.get(k)
        if r and r[1] >= 6 and r[0] / r[1] < lim:
            return f"من سجل كل البوتات: دخلات {sym} ({lab}) {r[0]}/{r[1]} بس طلعت خضرا فوراً"
    return None


def paused():
    now = time.time()
    return {s for s, v in learn_state()["sym"].items() if v.get("until", 0) > now}


def bad_hour(server_ts):
    H = learn_state()["hours"].get(str((int(server_ts) // 3600) % 24))
    return bool(H and H["n"] >= 4 and H["net"] < 0 and H["w"] / H["n"] < 0.35)


def exposure(pos):
    """كل عملة: +1 شاريها، −1 بايعها (من الشبكات المفتوحة)"""
    ex = {}
    for p in pos:
        d = 1 if p.type == 0 else -1
        b, q = p.symbol[:3], p.symbol[3:6]
        ex[b] = ex.get(b, 0) + d
        ex[q] = ex.get(q, 0) - d
    return ex


# ===== الأخبار =====
_N = [0.0, []]


def news_state(sym):
    """'block' (±15 د من خبر قوي) | 'after' (15–45 د بعدو: وضع الكسر) | None"""
    if time.time() - _N[0] > 300:
        _N[0] = time.time()
        ev = []
        try:
            data, _ = ffcal.get()
        except Exception:
            data = []
        for e in data or []:
            if str(e.get("impact", "")).lower() != "high":
                continue
            try:
                ev.append((datetime.fromisoformat(str(e["date"])).timestamp(), str(e.get("country", "")).upper()))
            except Exception:
                pass
        _N[1] = ev
    c = {sym[:3], sym[3:6]}
    if c & {"XAU", "XAG"}:
        c |= {"USD"}
    now, st = time.time(), None
    for ts, cur in _N[1]:
        if cur not in c:
            continue
        d = now - ts
        if -900 <= d <= 900:
            return "block"
        if 900 < d <= 2700:
            st = "after"
    return st


# ===== مؤشرات =====
def ema(x, n):
    a, out = 2 / (n + 1), np.empty_like(x)
    out[0] = x[0]
    for i in range(1, len(x)):
        out[i] = a * x[i] + (1 - a) * out[i - 1]
    return out


_T = {}


def trend_atr(sym):
    """الترند والـ ATR (ربع ساعة) — بينحسبوا كل 30 ث بس (توفير CPU)"""
    t = _T.get(sym)
    if t and time.time() - t[0] < 30:
        return t[1], t[2]
    tr, atr = _trend_atr(sym)
    _T[sym] = (time.time(), tr, atr)
    return tr, atr


def _trend_atr(sym):
    r = mt5.copy_rates_from_pos(sym, mt5.TIMEFRAME_M15, 0, 260)
    if r is None or len(r) < 220:
        return 0, None
    c, h, lo = r["close"].astype(float), r["high"].astype(float), r["low"].astype(float)
    e50, e200 = ema(c, 50), ema(c, 200)
    tr = np.maximum(h[1:] - lo[1:], np.maximum(abs(h[1:] - c[:-1]), abs(lo[1:] - c[:-1])))
    atr = float(np.mean(tr[-14:]))
    slope = e50[-1] - e50[-11]                            # ميل آخر 10 شمعات (ربع ساعة)
    h = mt5.copy_rates_from_pos(sym, mt5.TIMEFRAME_H1, 0, 80)
    h1 = 0
    if h is not None and len(h) >= 60:
        hc = h["close"].astype(float)
        he = ema(hc, 50)
        h1 = 1 if hc[-1] > he[-1] and he[-1] > he[-4] else (-1 if hc[-1] < he[-1] and he[-1] < he[-4] else 0)
    if e50[-1] > e200[-1] and c[-1] > e50[-1] and slope > 0.3 * atr and h1 == 1:   # ترند قوي بالربع ساعة والساعة سوا
        return 1, atr
    if e50[-1] < e200[-1] and c[-1] < e50[-1] and slope < -0.3 * atr and h1 == -1:
        return -1, atr
    return 0, atr


# ===== تداول =====
def send(req):
    r = None
    for f in FILLS:
        req["type_filling"] = f
        r = mt5.order_send(req)
        if r is not None and r.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_PLACED):
            return True, r
        if r is None or r.retcode != 10030:
            break
    return False, r


def close_all(sym, mg, why):
    tot = 0.0
    for p in mt5.positions_get(symbol=sym) or []:
        if not MAGIC0 <= p.magic < MAGIC0 + 300:
            continue
        tk = mt5.symbol_info_tick(sym)
        if not tk:
            continue
        ok, _ = send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=sym, volume=p.volume, position=p.ticket,
                          type=mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY, price=tk.bid if p.type == 0 else tk.ask,
                          deviation=50, magic=mg, comment="KO grid " + why[:10], type_time=mt5.ORDER_TIME_GTC))
        if ok:
            tot += p.profit + p.swap
    cancel(sym, mg)
    return round(tot, 2)


def cancel(sym, mg, keep=None):
    for o in mt5.orders_get(symbol=sym) or []:
        if MAGIC0 <= o.magic < MAGIC0 + 300 and (keep is None or o.ticket not in keep):
            mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))


_PP = {}


def per_price(sym, lot):
    """قديش بتربح/بتخسر الصفقة (lot) إذا السعر تحرّك 1.0 (مخزّن دقيقة)"""
    k = (sym, lot)
    v = _PP.get(k)
    if v and time.time() - v[0] < 60:
        return v[1]
    tk = mt5.symbol_info_tick(sym)
    if not tk:
        return 0.0
    x = abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, sym, lot, tk.ask, tk.ask + 1.0) or 0.0)
    _PP[k] = (time.time(), x)
    return x


def main():
    while not mt5.initialize():
        time.sleep(5)
    a = mt5.account_info()
    if a is None:
        log("❌ ما في حساب")
        return
    if DEMO_ONLY and a.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
        log("⛔ حساب حقيقي — الشبكة مقفولة (DEMO_ONLY)")
        while True:
            time.sleep(60)
    log(f"🕸 الشبكة الذكية شغّالة على {a.login}{' (الحساب التاني)' if ACCT2 else ''}")
    peak, said, back, wide = {}, {}, {}, {}
    while True:
        t0 = time.time()
        try:
            c = cfg()
            learn()
            stop_syms = paused()
            syms = pick_syms(c["syms"], stop_syms)
            mine_pos = [p for p in mt5.positions_get() or [] if MAGIC0 <= p.magic < MAGIC0 + 300]
            mine_ord = [o for o in mt5.orders_get() or [] if MAGIC0 <= o.magic < MAGIC0 + 300]
            active = set(syms) | {p.symbol for p in mine_pos} | {o.symbol for o in mine_ord}
            for sym in active:
                info, tk = mt5.symbol_info(sym), mt5.symbol_info_tick(sym)
                if not info or not tk:
                    continue
                mg = MAGIC0 + sum(ord(ch) for ch in sym) % 300      # ثابت لكل عملة
                pos = [p for p in mine_pos if p.symbol == sym]
                ords = [o for o in mine_ord if o.symbol == sym]
                pl = round(sum(p.profit + p.swap for p in pos), 2)

                # 1) حماية الشبكة كلها
                if pos:
                    pk = peak[sym] = max(peak.get(sym, -1e9), pl)
                    if pl <= -c["max_loss"]:
                        v = close_all(sym, mg, "maxloss")
                        log(f"🛑 {sym}: الشبكة وصلت حد الخسارة ({pl:+.2f}$) — سكّرتها كلها ({v:+.2f}$)")
                        peak.pop(sym, None)
                        said[sym + "cool"] = time.time()
                        continue
                    if pk >= c["lock_from"] and pl <= pk * c["keep"]:
                        v = close_all(sym, mg, "lock")
                        log(f"🔒 {sym}: الشبكة وصلت {pk:+.2f}$ ورجعت {pl:+.2f}$ — سكّرتها كلها ({v:+.2f}$)")
                        peak.pop(sym, None)
                        continue
                else:
                    peak.pop(sym, None)

                ns = news_state(sym)
                if ns == "block":
                    if ords:
                        cancel(sym, mg)
                    if time.time() - said.get(sym + "n", 0) > 900:
                        said[sym + "n"] = time.time()
                        log(f"📰 {sym}: خبر قوي قريب — وقّفت أوامر الشبكة")
                    continue
                if sym not in syms and not pos:                     # ما عادت من الرابحين: بس منشيل أوامرها
                    if ords:
                        cancel(sym, mg)
                    continue
                if time.time() - said.get(sym + "cool", 0) < 900:   # بعد وقف خسارة: ربع ساعة استراحة
                    continue

                if time.time() < back.get(sym, 0):                 # الوسيط رفض قبل شوي (سوق مسكّر…) ← منستنى
                    continue
                L_ = learn_state()["sym"].get(sym, {})
                if not pos and bad_hour(tk.time):                   # 🧠 ساعة خسرانة من تجربتها
                    if ords:
                        cancel(sym, mg)
                    if time.time() - said.get(sym + "h", 0) > 3600:
                        said[sym + "h"] = time.time()
                        log(f"🧠 {sym}: هالساعة خسرانة من تجربتي — ما بفتح فيها")
                    continue
                tr, atr = trend_atr(sym)
                if not atr:
                    continue
                sp = tk.ask - tk.bid
                if sp > atr * 0.5 / 3:                              # سبريد أكتر من تلت المسافة الطبيعية (متل الكسر): ما منحط أوامر جديدة
                    if ords and not pos:
                        cancel(sym, mg)
                    if time.time() - said.get(sym + "sp", 0) > 1800:
                        said[sym + "sp"] = time.time()
                        log(f"↔️ {sym}: السبريد عالي ({sp:.{info.digits}f}) — ما بحط أوامر هلق")
                    continue
                step = max(atr * 0.5, (info.trade_stops_level + 5) * info.point) * wide.get(sym, 1.0) * L_.get("wide", 1.0)   # 🧠 بعد الخسارة: كسر أقوى
                vs = info.volume_step or 0.01
                lot = round(max(info.volume_min, round(c["lot"] / vs) * vs), 2)
                pp = per_price(sym, lot)
                if pp <= 0:
                    continue
                sl_d = min(step * 3, (c["max_loss"] / max(1, c["levels"])) / pp)   # ستوب كل صفقة عند الوسيط: حصّتها من حد الشبكة
                dg = info.digits

                # 2) وضع الكسر بعد الخبر: أمرين من الجهتين، أول واحد بيتفعّل بيلغي التاني
                if ns == "after" and not pos and L_.get("news_off", 0) > time.time():
                    ns = None                                        # 🧠 وضع بعد الخبر خسّر هون: منكمّل عادي
                if ns == "after" and not pos:
                    ex = exposure([p for p in mine_pos if p.symbol != sym])
                    if ex.get(sym[:3], 0) or ex.get(sym[3:6], 0):         # 🧠 في شبكة مفتوحة على نفس العملة: ما منزيد رهان
                        if ords:
                            cancel(sym, mg)
                        continue
                    want = {mt5.ORDER_TYPE_BUY_STOP: tk.ask + step, mt5.ORDER_TYPE_SELL_STOP: tk.bid - step}
                    have = {o.type for o in ords}
                    for typ, px in want.items():
                        if typ in have:
                            continue
                        d = 1 if typ == mt5.ORDER_TYPE_BUY_STOP else -1
                        ok, r = send(dict(action=mt5.TRADE_ACTION_PENDING, symbol=sym, volume=lot, type=typ, price=round(px, dg),
                                          sl=round(px - d * sl_d, dg), magic=mg, comment="KO grid news", type_time=mt5.ORDER_TIME_GTC))
                        if ok:
                            log(f"📰🎣 {sym}: بعد الخبر — {'Buy' if d > 0 else 'Sell'} Stop على {round(px, dg)}")
                        else:
                            back[sym] = time.time() + 300
                            log(f"⚠️ {sym}: الوسيط رفض ({getattr(r, 'retcode', '?')} {getattr(r, 'comment', '')}) — بجرّب بعد 5 د")
                            break
                    continue
                if pos and ords and len({p.type for p in pos}) == 1:   # تفعّلت جهة: منشيل أوامر الجهة التانية
                    side = pos[0].type
                    for o in ords:
                        if (o.type == mt5.ORDER_TYPE_SELL_STOP and side == 0) or (o.type == mt5.ORDER_TYPE_BUY_STOP and side == 1):
                            mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
                    ords = [o for o in mt5.orders_get(symbol=sym) or [] if MAGIC0 <= o.magic < MAGIC0 + 300]

                for p in pos:                                        # 🛡 أول ما تتحرّك لصالحنا: الستوب عالدخول + سبريد (ما بتسكّر حمرا)
                    d_ = 1 if p.type == 0 else -1
                    now_px = tk.bid if d_ > 0 else tk.ask
                    if (now_px - p.price_open) * d_ >= max(2 * sp, 0.35 * step):
                        be = round(p.price_open + d_ * sp, dg)
                        if not p.sl or (be - p.sl) * d_ > info.point:
                            mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=sym, position=p.ticket, sl=be, tp=p.tp, magic=p.magic))

                # 3) الشبكة المتحرّكة مع الترند
                if pos:
                    tr = 1 if pos[0].type == 0 else -1              # الشبكة المفتوحة بتكمّل باتجاهها
                if tr == 0:
                    if ords and not pos:
                        cancel(sym, mg)
                    continue
                if not pos:                                          # 🧠 ما منراهن نفس الرهان مرتين (متل EURUSD بيع + USDDKK شراء = دولار مرتين)
                    ex = exposure([p for p in mine_pos if p.symbol != sym])
                    b_, q_ = sym[:3], sym[3:6]
                    if ex.get(b_, 0) * tr > 0 or ex.get(q_, 0) * -tr > 0:
                        if ords:
                            cancel(sym, mg)
                        if time.time() - said.get(sym + "x", 0) > 1800:
                            said[sym + "x"] = time.time()
                            log(f"🧠 {sym}: في شبكة تانية مفتوحة على نفس الرهان ({b_ if ex.get(b_, 0) * tr > 0 else q_}) — ما بفتح")
                        continue
                if not pos:                                          # 🧠 من أخطاء الكل: هالعملة بهالساعة دخلاتها بتطلع حمرا ← ما منفتح
                    why_ = entry_ok(sym)
                    if why_:
                        if ords:
                            cancel(sym, mg)
                        if time.time() - said.get(sym + "c", 0) > 1800:
                            said[sym + "c"] = time.time()
                            log(f"🧠 {sym}: {why_} — ما بفتح هلق")
                        continue
                # ⚡ دخلة مؤكّدة بدل أوامر Limit عمياء (كانت تتفعّل والسعر لسا نازل ← تضل بالسالب):
                # منستنى رجعة ضد الترند (≥ نص خطوة خلال آخر 4 دقايق)، وبعدين شمعة رفض، ومنفوت بس لما السعر يكسر
                # أعلى شمعة الرفض (شراء) / أوطى شي فيها (بيع) — يعني الرجعة خلصت والترند رجع. الهدف = رجعة لقمّة الحركة.
                if ords:
                    cancel(sym, mg)
                if len(pos) >= c["levels"]:
                    continue
                r = mt5.copy_rates_from_pos(sym, mt5.TIMEFRAME_M1, 0, 16)
                if r is None or len(r) < 6:
                    continue
                if said.get(sym + "bar") == int(r["time"][-1]):        # دخلة وحدة بالدقيقة
                    continue
                tp_d = max(3 * sp, 0.6 * step)
                pv = r[-2]
                if tr > 0:
                    top = float(r["high"][:-1].max())
                    low4 = float(r["low"][-5:].min())
                    px = tk.ask
                    go = (top - low4 >= 0.5 * step                      # صار في رجعة
                          and pv["low"] <= low4 + 0.15 * step               # الشمعة الماضية هي قاع الرجعة (شمعة الرفض)
                          and tk.bid > pv["high"]                           # السعر كسر أعلاها = الترند رجع
                          and px < top - 0.8 * tp_d)                        # ولسا في مجال للهدف قبل القمّة
                    if pos:
                        go = go and px <= min(p_.price_open for p_ in pos) - step
                else:
                    bot = float(r["low"][:-1].min())
                    hi4 = float(r["high"][-5:].max())
                    px = tk.bid
                    go = (hi4 - bot >= 0.5 * step
                          and pv["high"] >= hi4 - 0.15 * step
                          and tk.ask < pv["low"]
                          and px > bot + 0.8 * tp_d)
                    if pos:
                        go = go and px >= max(p_.price_open for p_ in pos) + step
                if not go:
                    continue
                said[sym + "bar"] = int(r["time"][-1])
                ok, rr = send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=sym, volume=lot, type=mt5.ORDER_TYPE_BUY if tr > 0 else mt5.ORDER_TYPE_SELL,
                                   price=px, sl=round(px - tr * sl_d, dg), tp=round(px + tr * tp_d, dg), magic=mg, comment="KO grid",
                                   deviation=20, type_time=mt5.ORDER_TIME_GTC))
                if not ok:
                    rc = getattr(rr, "retcode", 0)
                    if rc == 10016:
                        wide[sym] = min(4.0, wide.get(sym, 1.0) * 1.5)
                    back[sym] = time.time() + 300
                    log(f"⚠️ {sym}: الوسيط رفض ({rc} {getattr(rr, 'comment', '')}) — بجرّب بعد 5 د")
                    continue
                log(f"✅ {sym}: {'شراء' if tr > 0 else 'بيع'} {lot} بعد رجعة وتأكيد (كسر شمعة الرفض) على {round(px, dg)} | هدف {round(px + tr * tp_d, dg)} | صفقة {len(pos) + 1}/{c['levels']}")
        except Exception as e:
            log("⚠️ خطأ:", repr(e)[:160])
            time.sleep(2)
        time.sleep(max(0.05, LOOP_SEC - (time.time() - t0)))


if __name__ == "__main__":
    main()
