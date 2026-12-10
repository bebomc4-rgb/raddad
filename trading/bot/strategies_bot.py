# -*- coding: utf-8 -*-
"""🤖 محرّك الاستراتيجيات: بيشغّل الـ20 استراتيجية (strategies.py) من بوت واحد (أخف عالجهاز بكتير من 20 بوت).

الاستعمال:
  python strategies_bot.py all                 ← المحرّك الواحد: بيقرا strat_on.json ({"on": ["super", ...]}) كل 5 ثواني
  python strategies_bot.py <استراتيجية> [عملات]  ← استراتيجية وحدة (متل قبل، مثلاً دونشيان عالدهب)
ديمو بس.

• لوت ثابت 0.01 لكل الاستراتيجيات (لحتى المقارنة بيناتهن تكون عادلة).
• صفقة وحدة لكل استراتيجية على كل عملة، وقف وهدف من الـATR عند السيرفر، ووقف زمني.
• كل استراتيجية×عملة إلها رقم (magic) خاص، فتقرير «📊 الاستراتيجيات الحي» بيعرف مين ربح ومين خسر وكيف.
• الوضع (strat_mode.json): good = العملات يلي نجحت فيها بالاختبار | adopted = يلي اعتمدتها | all = كلهن.
"""
import os
for _v in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_v, "1")                    # خيط واحد = ذاكرة أقل (كان الجهاز عم يعلق)
import sys
import json
import time
from datetime import datetime

import numpy as np
import MetaTrader5 as mt5

import strategies as S
import ledger
import kolab
import kosyms
import kowin

HERE = os.path.dirname(os.path.abspath(__file__))
DEMO_ONLY = True
LOT = 0.01
A_LOT = 0.0   # 9/12 رجعنا (لوت 0.10 عالفوركس خسّر -34.79$ بـ25 صفقة، بـ0.01 كان +10.78$)؛ كان: 0.10 على A       # 9/12 صاحب البوت: «كلشي عالحساب الأول بلوت 0.10 (دهب وفوركس)» — الكسر ما بيتأثر (لوتو من cfg)
_HB = [0.0]
def _hb():
    """كل 3 ث منكتب الوقت بملف مشترك مع MT5. إذا وقف (علّق/ما في نت)، KO_Fast بيستلم قفل الربح."""
    if time.time() - _HB[0] < 3:
        return
    _HB[0] = time.time()
    try:
        p = os.path.join(os.environ.get("APPDATA", ""), "MetaQuotes", "Terminal", "Common", "Files",
                         "ko_sxb_alive.txt" if SB_B else "ko_sx_alive.txt")
        with open(p, "w", encoding="ascii") as f:
            f.write(str(int(time.time())))
    except Exception:
        pass
_SC = [0.0, {}]
_AB_F = None
def ab_shadow(p, s, mm, final=None):
    """تجربة أ/ب: أ = الصفقة الحقيقية (لوت صغير). ب = نفس الصفقة محسوبة على لوت 0.17 مع قفل يبلّش من +25$ وتنازل أقصى 15$."""
    if not s.startswith("XAU") or final is None:                 # منسجّل النتيجة الحقيقية لكل نسخة (أ أو ب)
        return
    try:
        f = os.path.join(HERE, "straddle_ab.json")
        d = _j(f, {}) or {}
        d[str(p.ticket)] = dict(v="B" if SB_B else "A", lot=round(p.volume, 2), pl=round(final, 2), t=int(time.time()))
        with open(f, "w", encoding="utf-8") as fh:
            json.dump(d, fh, ensure_ascii=False)
    except Exception:
        pass
    return
    try:
        f = os.path.join(HERE, "straddle_ab.json")
        d = _j(f, {}) or {}
        rec = d.setdefault(str(p.ticket), dict(sym=s, lotA=p.volume, t=int(time.time())))
        k = 0.17 / max(p.volume, 0.01)
        bnow = (final if final is not None else p.profit) * k
        rec["pkA"] = round(max(rec.get("pkA", 0.0), p.profit if final is None else final), 2)
        rec["pkB"] = round(max(rec.get("pkB", 0.0), bnow), 2)
        if "B" not in rec:
            if rec["pkB"] >= 25.0 and bnow <= rec["pkB"] - min(15.0, 0.3 * rec["pkB"]):
                rec["B"] = round(bnow, 2); rec["B_why"] = "قفل"
            elif final is not None:
                rec["B"] = round(bnow, 2); rec["B_why"] = "متل أ"
        if final is not None:
            rec["A"] = round(final, 2)
        with open(f, "w", encoding="utf-8") as fh:
            json.dump(d, fh, ensure_ascii=False)
    except Exception:
        pass
def _scfg():
    """إعدادات الكسر من الجهتين (straddle_cfg.json): هدف الربح + الوقف الزاحف المشدود. بتنقرا كل 30 ثانية."""
    if time.time() - _SC[0] > 30:
        d = {}
        try:
            d = _j(os.path.join(HERE, "straddle_cfg.json"), {}) or {}
        except Exception:
            pass
        _SC[0], _SC[1] = time.time(), dict(tp_mult=float(d.get("tp_mult", 1.0)),        # الهدف = هالمرّة × مسافة الوقف
                                          be_at=float(d.get("be_at", 1.0)),              # لما الربح يوصل هالمرّة × ATR: الوقف على نقطة الدخول (ما منخسر)
                                          tight=float(d.get("tight", 0.6)),
                                          lock_from=float(d.get("lock_from", 12.0)), give_max=float(d.get("give_max", 8.0)), give_pct=float(d.get("give_pct", 0.3)))
        k = "B" if SB_B else "A"                                      # من لوحة التحكم: اللوت وأقصى خسارة للصفقة وقفل الربح
        try:                                                          # 🔒 قفل الربح (طلب صاحب البوت): من أول 1$ ربح الوقف بيلحق وبيضل يطلع —
            _SC[1].update(lock_from=min(1000.0, max(0.1, float(d.get("lock_from_" + k, 1.0)))),   # الحد = الأعلى × (1 − give_pct)، يعني ما بتتسكّر بالسالب
                          give_max=1e9, give_pct=min(0.9, max(0.1, float(d.get("give_pct", 0.5)))))
        except Exception:
            _SC[1].update(lock_from=1.0, give_max=1e9, give_pct=0.5)
        _SC[1]["sessions_only"] = bool(d.get("sessions_only", True))
        try:
            _SC[1]["lot"] = min(1.0, max(0.01, float(d.get("lot_" + k, 0.17 if SB_B else 0.03))))
            _SC[1]["max_loss"] = min(500.0, max(1.0, float(d.get("max_loss_" + k, 40.0 if SB_B else 15.0))))
        except Exception:
            _SC[1]["lot"], _SC[1]["max_loss"] = (0.17, 40.0) if SB_B else (0.03, 15.0)
        _SC[1]["target_only"] = False
        ovp = r"Z:\opt\raddad\data\kobot\acct2\override.json" if os.environ.get("KO_ACCT") == "2" else r"Z:\opt\raddad\data\kobot\override.json"
        ov = _j(ovp, {}) or {}                                        # 🎯 «عالهدف بس» (بلا قفل ربح ولا لحاق ستوب) — لكل حساب لحالو
        if ov.get("mode") == "target":
            _SC[1].update(target_only=True, lock_from=1e9)
    return dict(_SC[1], max_loss=kolab.cap(_SC[1]["max_loss"], mt5, bot="B" if SB_B else "A"))    # 🧪 أقصى خسارة = نسبة من الرصيد الحالي (size.json)
# أقصى خسارة حقيقية للصفقة بالكسر واللوت: straddle_cfg.json (lot_A/lot_B، max_loss_A/max_loss_B) من لوحة التحكم — الافتراضي أ 0.03/15$، ب 0.17/40$
MAX_LOSS_USD = 40.0 if "--lab" in sys.argv else 10.0     # المختبر: الدهب بلوت 0.01 وقفو ممكن يوصل 25–35$
MAX_LOSS_KEY = {"donch": 40.0}   # دونشيان: متل مختبر الكمبيوتر (الدهب بلوت 0.01 وقفو 25–35$ على فريم نص ساعة) — كان يتخطّى إشارات الدهب
MAX_TRADES_DAY = 1000            # طلب صاحب البوت 7/12: ما في حد يومي، البوتات بتضل تفتح لتتعلّم (كان 6 لكل استراتيجية على كل عملة)
MAX_OPEN = 6                     # أقصى صفقات مفتوحة لكل استراتيجية
DAILY_STOP_USD = 1e9              # طلب صاحب البوت: ما في حد خسارة يومي (كل صفقة إلها وقف) — كان 25.0            # إذا الاستراتيجية خسّرت هالرقم باليوم بتوقف لبكرا
H_FROM, H_TO = 1, 22
SPREAD_X = 3.0
MAX_SPREAD_FRAC = 0.10
TP_USD = 0.50                      # من سجلك: لو سكّرنا على +0.5$ كان ربحنا (59% من الصفقات بتوصلها)              # ما منفوت إذا السبريد أكتر من 10% من مسافة الوقف
OPEN_TARGET = True                # 10/12 صاحب البوت: «لا تخلي الهدف 3$، خليه مفتوح ويرافقو الستوب» ← الاستراتيجيات بتفتح الصفقة بلا هدف (tp=0) والوقف بيلحق السعر (manage_lock + حماية الربح بالفيد)؛ الخروج بالوقف الملحوق أو بحد المدة (maxb شمعة)
TFM = {1: mt5.TIMEFRAME_M1, 15: mt5.TIMEFRAME_M15, 30: mt5.TIMEFRAME_M30, 60: mt5.TIMEFRAME_H1, 5: mt5.TIMEFRAME_M5}
REASON = {4: "وقف", 5: "هدف"}
MODE_FILE = os.path.join(HERE, "strat_mode.json")
RESULTS = os.path.join(HERE, "strat_results.json")
ADOPTED = os.path.join(HERE, "adopted.json")
_ONA = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--on=")), None)   # المختبر: ملف تشغيل خاص
LAB = "--lab" in sys.argv
INVERT = "--invert" in sys.argv                           # المختبر: نسخة معكوسة (الخاسر الثابت ممكن يربح بالمقلوب)
WIN = "--win" in sys.argv or LAB
LAB2 = os.environ.get("KO_ACCT") == "2" and "--b" not in sys.argv and len(sys.argv) > 1 and sys.argv[1] == "all"   # 🔬 المختبر الكبير بـ B
A_GOLD_ONLY = False                # 9/12: بالحساب الأول الاستراتيجيات عالدهب بس (لوت 0.01 عالفوركس = سنتات وصافيها سالب)
SB_B = "--b" in sys.argv                                    # نسخة ب من الكسر: لوت 0.17 وقفل أوسع، بأرقام magic خاصة
ON_FILE = os.path.join(HERE, "strat_on_b.json" if SB_B else (_ONA or "strat_on.json"))
DKD = r"Z:\opt\raddad\data\kobot" + ("\\acct2" if os.environ.get("KO_ACCT") == "2" else "")   # مجلد بيانات الحساب (اللوحة بتكتب فيه strat_off.json)
STATE_FILE = os.path.join(HERE, "strat_state_b.json" if SB_B else (("strat_state_" + _ONA) if _ONA else "strat_state.json"))      # نتيجة اليوم والصفقات المعروفة: إذا البوت سكّر ورجع بيعرف وين كان
MODE_AR = {"good": "✅ وضع الناجحين", "adopted": "📌 وضع المعتمد", "all": "🌍 وضع التجربة"}


def _cm(key):
    """اسم البوت بتعليق الصفقة (بيبيّن بتطبيق MetaTrader 5): الكسر أ / الكسر ب بدل «straddle» للاتنين (9/12 صاحب البوت)."""
    return ("BB" if SB_B else "AA") if key == "straddle" else key   # 9/12: «حطو بالإنكليزي، بس AA و BB»


def say(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


_JC = {}


def _j(path, d):
    """قراءة JSON مع كاش (بس إذا الملف تغيّر منرجع نقراه) — أسرع بكتير."""
    try:
        m = os.path.getmtime(path)
        v = _JC.get(path)
        if v and v[0] == m:
            return v[1]
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        _JC[path] = (m, data)
        return data
    except Exception:
        return d


def get_mode():
    if _ONA or (len(sys.argv) > 1 and sys.argv[1].lower() == "auto"):   # المختبر أو زر 🧠 الذكي: كل العملات                                                     # المختبر: كل العملات يلي انعطت (اليورو أو الدهب)
        return "all"
    m = _j(MODE_FILE, {})
    if "mode" in m:
        return m["mode"]
    return "good" if m.get("only_good", True) else "all"


def allowed_symbols(key, syms, mode=None, res=None, ad=None):
    if LAB2:                                                          # 🔬 المختبر: كل استراتيجية على أشهر الرموز
        return set(syms) & set(kolab.lab_syms()) | ({"XAUUSD"} & set(syms) if key in ("straddle", "donch", "hilo") else set()), "all"
    if SB_B:                                                          # نسخة ب: بس الكسر على الرمز يلي انعطى
        return (set(syms) if key == "straddle" else set()), "all"
    al, m = _allowed(key, syms, mode, res, ad)
    al_j = _j(os.path.join(HERE, "allowed_symbols.json"), {})
    blk = set((al_j.get("block") or {}).get(key, []))                 # يلي خسر عليها: وقفت
    al = al - blk
    only = (al_j.get("only") or {}).get(key)                          # بس العملات يلي جرّبناها وربحت
    if only is not None:
        al = al & set(only)
    man = _j(os.path.join(HERE, "manual_pairs.json"), {}).get(key, [])   # تجربة يدوية من الواجهة: استراتيجية على عملة بتختارها
    al = al | (set(man) & set(syms))
    if A_GOLD_ONLY and key != "straddle":
        al = al & {"XAUUSD"}
    return al, m


def _allowed(key, syms, mode=None, res=None, ad=None):
    mode = mode or get_mode()
    if mode == "real":                                           # «الرابح بس»: الأزواج (استراتيجية، عملة) يلي ربحت بالحقيقي
        w = _j(os.path.join(HERE, "live_winners.json"), {}).get("strats", {})
        return {s for s in syms if s in w.get(key, [])}, mode
    if mode == "only":                                           # اختبار عملة عملة: عملة وحدة بس
        one = _j(MODE_FILE, {}).get("symbol")
        return ({one} & set(syms)), mode
    if mode == "all":
        return set(syms), mode
    if mode == "adopted":
        ad = ad if ad is not None else _j(ADOPTED, {})
        return {s for s in syms if key in ad.get(s, {}).get("strats", [])}, mode
    res = res if res is not None else _j(RESULTS, {})
    return {s for s in syms if res.get(f"{key}:{s}", {}).get("ok")}, mode


NEWS_BEFORE, NEWS_AFTER = 15 * 60, 15 * 60   # الكسر بيوقف 15 د قبل الخبر القوي و15 د بعدو (وقت الانزلاق الكبير)
_NEWS = [0.0, []]


def news_near(sym):
    """خبر قوي (High) على عملة من عملات الرمز قريب؟ بيرجّع عنوانو أو None. الرزنامة مشتركة (ffcal)."""
    if time.time() - _NEWS[0] > 300:
        _NEWS[0] = time.time()
        try:
            import ffcal
            data, _ = ffcal.get()
            ev = []
            for e in data or []:
                if str(e.get("impact", "")).lower() != "high":
                    continue
                try:
                    ts = datetime.fromisoformat(str(e["date"])).timestamp()
                except Exception:
                    continue
                ev.append((ts, str(e.get("country", "")).upper(), str(e.get("title", ""))))
            _NEWS[1] = ev
        except Exception:
            pass
    c = {sym[:3], sym[3:6]}
    if c & {"XAU", "XAG"}:
        c |= {"USD"}
    now = time.time()
    for ts, cur, title in _NEWS[1]:
        if cur in c and -NEWS_AFTER <= ts - now <= NEWS_BEFORE:
            return f"{cur} {title}"
    return None


def spread_wide(s, tick, info):
    """السبريد هلق أعرض من 3 أضعاف العادي (وسيط آخر ساعة)؟ = السوق متوتر."""
    r = mt5.copy_rates_from_pos(s, mt5.TIMEFRAME_M1, 1, 60)
    if r is None or len(r) < 20 or "spread" not in r.dtype.names:
        return False
    norm = float(np.median(r["spread"])) * info.point
    return norm > 0 and (tick.ask - tick.bid) > SPREAD_X * norm


def filling(info):
    fm = getattr(info, "filling_mode", 1)
    return mt5.ORDER_FILLING_FOK if fm & 1 else (mt5.ORDER_FILLING_IOC if fm & 2 else mt5.ORDER_FILLING_RETURN)


def why_closed(deals):
    for d in deals:
        if d.entry == 1:
            if "lock" in str(getattr(d, "comment", "")):
                return "قفل ربح"
            if "time" in str(getattr(d, "comment", "")):
                return "وقت"
            return REASON.get(getattr(d, "reason", -1), "يدوي/البوت")
    return "?"


class Runner:
    """استراتيجية وحدة على كل عملاتها."""
    def __init__(self, key, syms):
        self.key = key
        self.name, self.icon, self.tf, self.maxb = S.SYSTEMS[key]
        self.kb = ("B" if SB_B else "A") if key == "straddle" else key      # 🧪 اسم البوت بالمختبر (kolab)
        self.syms = list(syms)
        self.magic = {s: S.magic_of(key, s) + (1000000 if SB_B else 0) for s in self.syms}
        self.legacy = {}
        if key in S.OLD_ORDER:
            for s in self.syms:
                if s in S.OLD_SYMBOLS:
                    self.legacy[s] = 77200 + S.OLD_ORDER.index(key) * 10 + S.OLD_SYMBOLS.index(s)
        self.mset = set(self.magic.values()) | set(self.legacy.values())
        self.allowed, self.mode = set(), None
        self.last_bar, self.day_state, self.known, self.meta = {}, {}, {}, {}
        self.st_said = {}
        self.day_tot = {"day": None, "pnl": 0.0}
        self.ep = None                                                # 🔄 بداية العدّ يلي العدّادات تابعة إلها

    def ep_check(self):
        """🔄 بداية عدّ جديدة (صاحب البوت صفّر الأرباح) ← ربح/خسارة اليوم وعدد الصفقات بيرجعو صفر."""
        e = kolab.ep_t()
        if e and e != self.ep:
            self.ep = e
            self.day_tot.update(pnl=0.0)
            for v in self.day_state.values():
                v.update(trades=0, pnl=0.0)

    def dump(self):
        return dict(ep=self.ep, day_tot=self.day_tot, day_state=self.day_state, known={str(k): v for k, v in self.known.items()},
                    meta={str(k): v for k, v in self.meta.items()})

    def load(self, d):
        if not d:
            return
        self.day_tot.update(d.get("day_tot", {}))
        self.day_state.update(d.get("day_state", {}))
        self.ep = d.get("ep")
        self.ep_check()
        self.known.update({int(k): v for k, v in d.get("known", {}).items()})
        self.meta.update({int(k): v for k, v in d.get("meta", {}).items()})

    def add_syms(self, new):
        for s in new:
            if s not in self.syms:
                self.syms.append(s)
                self.magic[s] = S.magic_inv(self.key, s) if INVERT else S.magic_of(self.key, s) + (1000000 if SB_B else 0)
                self.mset.add(self.magic[s])

    def say(self, *a):
        say(self.icon, *a)

    def set_allowed(self, allowed, mode, quiet=False):
        if allowed != self.allowed or mode != self.mode:
            self.allowed, self.mode = allowed, mode
            if not quiet:
                self.say(f"{self.name} — {MODE_AR.get(mode, mode)}: " +
                         ((", ".join(sorted(allowed)) if allowed else "ولا عملة — عم استنى") if mode != "all" else f"كل الـ{len(self.syms)} رمز"))

    def close_pos(self, p, info, tick, why):
        r = mt5.order_send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=p.symbol, volume=p.volume, position=p.ticket,
                                type=mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY,
                                price=tick.bid if p.type == 0 else tick.ask, deviation=30, magic=p.magic,
                                comment=f"KO {_cm(self.key)} {why}"[:31], type_time=mt5.ORDER_TIME_GTC, type_filling=filling(info)))
        return r is not None and r.retcode == mt5.TRADE_RETCODE_DONE

    def atr_now(self, s, tf=None, n=20):
        """ATR على فريم الدقيقة (متل الفيديو: XAUUSD M1). الكسر: على فريمو من المختبر (kolab)."""
        if tf is None:
            tf = kolab.tf(self.kb) if self.key == "straddle" else 1
        c = self.__dict__.setdefault("_atr", {})
        v = c.get((s, tf))
        if v and time.time() - v[0] < 20:
            return v[1]
        r = mt5.copy_rates_from_pos(s, TFM.get(tf, mt5.TIMEFRAME_M1), 0, n + 15)
        if r is None or len(r) < n:
            return None
        h, l, cl = r["high"], r["low"], r["close"]
        tr = np.maximum(h[1:] - l[1:], np.maximum(abs(h[1:] - cl[:-1]), abs(l[1:] - cl[:-1])))
        a = float(np.median(tr[-n:]))                            # الوسيط: الشمعة الكبيرة (السبايك) ما بتضخّمو
        c[(s, tf)] = (time.time(), a)
        return a

    def lot(self, s):
        if A_LOT and not (LAB2 or SB_B) and self.key != "straddle":   # 🅰️ لوت ثابت 0.10 (بيصغّر بس إذا الهامش ما بيكفي: 60% من الرصيد)
            try:
                info, acc, tk = mt5.symbol_info(s), mt5.account_info(), mt5.symbol_info_tick(s)
                stp = getattr(info, "volume_step", 0.01) or 0.01
                vmin = getattr(info, "volume_min", 0.01) or 0.01
                v = A_LOT
                m1 = (mt5.order_calc_margin(mt5.ORDER_TYPE_BUY, s, 1.0, tk.ask) or 0.0) if tk else 0.0
                if m1 > 0:
                    v = min(v, max(0.0, 0.6 * acc.equity - acc.margin) / m1)
                return max(vmin, round(np.floor(v / stp + 1e-9) * stp, 2))
            except Exception:
                return LOT
        if self.key == "straddle":                                  # وضع أ/ب
            sm = _j(os.path.join(HERE, "straddle_mode.json"), {}) or {}
            if sm.get("B" if SB_B else "A") == s or (not SB_B and s in (sm.get("A_more") or [])):
                return _scfg()["lot"]
        """المختبر: الرابح بياخد لوت أكبر (lab_lot.json)، الحسابات (وقف/هدف) بتضل بنفس النسبة."""
        fx = self.__dict__.setdefault("_fx", [0.0, {}])          # لوت ثابت بطلب صاحب البوت (allowed_symbols → fixed_lot)
        if time.time() - fx[0] > 30:
            fx[0], fx[1] = time.time(), _j(os.path.join(HERE, "allowed_symbols.json"), {}).get("fixed_lot", {}) or {}
        if self.key in fx[1] and not INVERT:                     # لوت أساسي (0.1) وبيزيد أو بينقص حسب ربح/خسارة كل عملة (المختبر بيحسبو → boost)
            try:
                v = float(fx[1][self.key])
                bb = self.__dict__.setdefault("_bb2", [0.0, {}])
                if time.time() - bb[0] > 20:
                    bb[0], bb[1] = time.time(), _j(os.path.join(HERE, "allowed_symbols.json"), {}).get("boost", {}) or {}
                v = float(bb[1].get(f"{self.key}:{s}", v))
                info = mt5.symbol_info(s)
                stp = getattr(info, "volume_step", 0.01) or 0.01
                acc, tk = mt5.account_info(), mt5.symbol_info_tick(s)
                m1 = mt5.order_calc_margin(mt5.ORDER_TYPE_BUY, s, 1.0, tk.ask) or 0.0
                if m1 > 0:                                       # بس ما يتخطّى 60% هامش للكل
                    v = min(v, max(LOT, (0.6 * acc.equity - acc.margin) / m1))
                return round(max(LOT, v) / stp) * stp
            except Exception:
                pass
        if not _ONA:                                             # برّا المختبر: لوت أكبر للرابح (المختبر بيحسبو بـ allowed_symbols → boost)
            c = self.__dict__.setdefault("_bc", [0.0, {}])
            if time.time() - c[0] > 30:
                c[0], c[1] = time.time(), _j(os.path.join(HERE, "allowed_symbols.json"), {}).get("boost", {}) or {}
            try:
                return max(LOT, float(c[1].get(f"{self.key}:{s}", LOT)))
            except Exception:
                return LOT
        c = self.__dict__.setdefault("_lc", [0.0, {}])
        if time.time() - c[0] > 10:
            c[0], c[1] = time.time(), _j(os.path.join(HERE, "lab_lot.json"), {})
        v = c[1].get(f"{'inv' if INVERT else 'strat'}:{self.key}:{s}")
        try:
            v = float(v)
        except Exception:
            return LOT
        try:                                                     # الربح بينضاف عالمجموع + حماية الحساب
            v *= kowin.compound_factor(mt5.account_info().balance) * kowin.acct_factor(mt5)
        except Exception:
            pass
        info = mt5.symbol_info(s)
        stp = getattr(info, "volume_step", 0.01) or 0.01
        try:                                                     # كل البوتات سوا ما بيتخطّوا 60% هامش
            acc, tk = mt5.account_info(), mt5.symbol_info_tick(s)
            m1 = mt5.order_calc_margin(mt5.ORDER_TYPE_BUY, s, 1.0, tk.ask) or 0.0
            if m1 > 0:
                v = min(v, max(0.0, 0.6 * acc.equity - acc.margin) / m1)
        except Exception:
            pass
        return round(max(LOT, min(v, getattr(info, "volume_max", v) or v)) / stp) * stp

    def capped_lot(self, s, info, px, sl_d):
        """لوت الكسر بحيث خسارة الوقف (بالدولار، باللوت الحقيقي) ما تتعدّى max_loss (straddle_cfg). None = حتى أصغر لوت أكبر من الحد."""
        lot = self.lot(s) * kolab.lot_mult(self.kb)              # 📈 9/12: الرابحة لوتها ×3 مع كل ربح (والخسارة بتضل تحت الحد تحت)
        per_lot = abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, s, 1.0, px, px - sl_d) or 0.0)
        if per_lot <= 0:
            return None
        stp = getattr(info, "volume_step", 0.01) or 0.01
        vmin = getattr(info, "volume_min", 0.01) or 0.01
        cap = np.floor(_scfg()["max_loss"] / per_lot / stp + 1e-9) * stp
        if cap < vmin:
            return None
        return round(min(lot, cap), 2)

    def sl_dist(self, s, a, k):
        """مسافة الوقف = k×ATR(M1)، وما بتطلع خسارة الصفقة فوق الحد."""
        d = a * k
        tk = mt5.symbol_info_tick(s)
        one = abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, s, LOT, tk.ask, tk.ask - d) or 0.0) if tk else 0.0
        ml = kolab.cap(MAX_LOSS_USD, mt5, bot=self.kb if self.key == "straddle" else None)
        return d * (ml / one) if one > ml else d

    def hand_exit(self, p, s, info, tick):
        """✋🧠 التعلّم من تسكيراتك: إذا إنت عادةً بتسكّر صفقات هالبوت عند +X R (وطلع تسكيرك صح بعد 30 د)، البوت بيسكّر هونيك.
        القاعدة من hand_rules.json (فيد الأساسي بيحسبها من الحسابين، لازم 3 تسكيرات صح عالأقل)."""
        hr = _j(r"Z:\opt\raddad\data\kobot\hand_rules.json", {}).get("rules", {}).get("B" if SB_B else "A") or {}
        tpR = hr.get("tpR")
        if not tpR:
            return False
        mm = self.meta.setdefault(p.ticket, {})
        if "r0" not in mm:                                            # الخطر الأصلي ($) من الستوب الأول (إذا لسا ما تحرّك لفوق الدخول)
            d = 1 if p.type == 0 else -1
            if not p.sl or (p.sl - p.price_open) * d >= 0:
                mm["r0"] = 0.0
            else:
                mm["r0"] = round(abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, s, p.volume, p.price_open, p.sl) or 0.0), 2)
        r0 = mm.get("r0") or 0.0
        if r0 <= 0 or p.profit < tpR * r0:
            return False
        if self.close_pos(p, info, tick, "hand"):
            self.say(f"✋🧠 {s} {self.name}: سكّرت متلك عند {p.profit:+.2f}$ (+{p.profit / r0:.1f}R) — تعلّمتها من {hr.get('n_good')} تسكيرة إلك طلعت صح")
            return True
        return False

    def trail_sl(self, p, s, info, tick):
        """الوقف بيلحق السعر وبس لصالحك. جديد: هدف ربح، ونقطة تعادل (ما بتسكّر خسارة بعد ما تربح)، ولحاق أقرب بعد الربح."""
        a = self.atr_now(s)
        if not a:
            return False
        cfg = _scfg()
        buy = p.type == 0
        if self.hand_exit(p, s, info, tick):                          # ✋🧠 بيسكّر متلك (تعلّمها من تسكيراتك)
            return True
        if cfg.get("target_only"):                                    # 🧪 عالهدف بس: الستوب والهدف متل ما انفتحوا، بلا تحريك
            if not p.tp:
                d0 = 1 if buy else -1
                tp0 = round(p.price_open + d0 * self.sl_dist(s, a, 1.2) * cfg["tp_mult"], info.digits)
                mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=s, position=p.ticket, sl=p.sl, tp=tp0, magic=p.magic))
            d0 = 1 if buy else -1                                     # 🔒 حماية الربح (حتى بوضع الهدف): نسبةً لمسافة الستوب الأصلية
            sp0 = tick.ask - tick.bid
            px0 = tick.bid if buy else tick.ask
            W_ = self.__dict__.setdefault("r0", {})
            if p.sl and (p.price_open - p.sl) * d0 > 0:
                W_.setdefault(p.ticket, abs(p.price_open - p.sl))
            r0 = W_.get(p.ticket)
            mv = (px0 - p.price_open) * d0
            if r0 and mv > 0:
                new = None
                if mv >= 1.0 * r0:
                    new = p.price_open + d0 * max(2 * sp0, 0.5 * mv)        # تحرّكت قد الستوب: منقفل نص الربح
                elif mv >= 0.35 * r0:
                    new = p.price_open + d0 * 2 * sp0                        # تحرّكت نص الستوب: الستوب عالدخول
                if new is not None:
                    new = round(new, info.digits)
                    if (px0 - new) * d0 > sp0 and (not p.sl or (new - p.sl) * d0 > info.point):
                        r_ = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=s, position=p.ticket, sl=new, tp=p.tp, magic=p.magic))
                        if r_ is not None and r_.retcode == mt5.TRADE_RETCODE_DONE:
                            self.say(f"🔒 {s} {self.name}: {p.profit:+.2f}$ — الستوب صار {new} (ما بترجع سالب)")
            return False
        px = tick.bid if buy else tick.ask
        sp = tick.ask - tick.bid
        d = 1 if buy else -1
        moved = (px - p.price_open) * d                               # كم تحرّك السعر لصالحنا
        mm = self.meta.setdefault(p.ticket, {})
        mm["pk"] = max(mm.get("pk", 0.0), p.profit)                   # أعلى ربح بالدولار
        ab_shadow(p, s, mm)                                           # تجربة ب (افتراضية) على نفس الصفقة
        if mm["pk"] >= cfg["lock_from"]:                              # قفل بالدولار: وصل 48 ← ما بينزل تحت 40، وصل 25 ← ما بينزل تحت 18
            floor = mm["pk"] - min(cfg["give_max"], cfg["give_pct"] * mm["pk"])
            if p.profit <= floor:
                if self.close_pos(p, info, tick, "lock"):
                    self.say(f"🔒 {s} {self.name}: وصل {mm['pk']:+.2f}$ ورجع {p.profit:+.2f}$ — سكّرت (الحد {floor:+.2f}$)")
                    return True
            elif moved > 0 and p.profit > 0:                          # منحط الوقف عند السيرفر على نفس الحد (حماية لو البوت وقف)
                fpx = p.price_open + d * moved * (floor / p.profit)
                if (fpx > (p.sl or -1e18) + info.point * 3) if buy else (fpx < (p.sl or 1e18) - info.point * 3):
                    stop_lvl0 = (getattr(info, "trade_stops_level", 0) or 0) * info.point
                    if abs(px - fpx) >= stop_lvl0:
                        mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=s, position=p.ticket, sl=round(fpx, info.digits), tp=p.tp, magic=p.magic))
                        return False
        gap = max(a * 1.2, sp * 2)
        if moved >= a * cfg["be_at"]:                                 # ربحان: شدّ اللحاق
            gap = max(a * cfg["tight"], sp * 2)
        want = px - d * gap
        if moved >= a * cfg["be_at"]:                                 # ما بيرجع الوقف تحت نقطة الدخول
            be = p.price_open + d * sp * 1.5
            want = max(want, be) if buy else min(want, be)
        tp = p.tp
        if not tp:                                                    # صفقة انفتحت بلا هدف: منحط هدف
            tp = round(p.price_open + d * self.sl_dist(s, a, 1.2) * cfg["tp_mult"], info.digits)
        stop_lvl = (getattr(info, "trade_stops_level", 0) or 0) * info.point
        better = (want > (p.sl or -1e18) + info.point * 3) if buy else (want < (p.sl or 1e18) - info.point * 3)
        need_tp = abs((p.tp or 0) - tp) > info.point
        if (not better or abs(px - want) < stop_lvl) and not need_tp:
            return False
        new = round(want, info.digits) if (better and abs(px - want) >= stop_lvl) else p.sl
        r = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=s, position=p.ticket, sl=new, tp=tp, magic=p.magic))
        if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE and new != p.sl:
            m = self.meta.setdefault(p.ticket, {})
            if time.time() - m.get("said", 0) > 60:
                m["said"] = time.time()
                self.say(f"🪢 {s} {self.name}: الوقف لحق السعر → {new} | الهدف {tp} (الربح هلق {p.profit:+.2f}$)")
        return False
        buy = p.type == 0
        px = tick.bid if buy else tick.ask
        gap = max(a * 1.2, (tick.ask - tick.bid) * 2)
        want = px - gap if buy else px + gap
        stop_lvl = (getattr(info, "trade_stops_level", 0) or 0) * info.point
        better = (want > (p.sl or -1e18) + info.point * 3) if buy else (want < (p.sl or 1e18) - info.point * 3)
        if not better or abs(px - want) < stop_lvl:
            return False
        new = round(want, info.digits)
        r = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=s, position=p.ticket, sl=new, tp=0.0, magic=p.magic))
        if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE:
            m = self.meta.setdefault(p.ticket, {})
            if time.time() - m.get("said", 0) > 60:
                m["said"] = time.time()
                self.say(f"🪢 {s} {self.name}: الوقف لحق السعر → {new} (الربح هلق {p.profit:+.2f}$)")
        return False

    def active_until(self, s):
        c = self.__dict__.setdefault("_au", {})
        v = c.get(s)
        if v and time.time() - v[0] < 5:                          # كاش 5 ث: ما منسأل MT5 كل دورة
            return v[1]
        u = self._active_until(s)
        c[s] = (time.time(), u)
        return u

    def _active_until(self, s):
        """الاستراتيجية «مفعّلة» على العملة: زر «جرّب» (ساعة) أو شمعة دقيقة ضخمة (سبايك ≥ 4×ATR) آخر 10 دقايق (30 دقيقة)."""
        if self.key == "straddle":                                  # زر أ/ب نظامي: شغّال لحتى يتوقّف
            sm = _j(os.path.join(HERE, "straddle_mode.json"), {}) or {}
            if sm.get("B" if SB_B else "A") == s or (not SB_B and s in (sm.get("A_more") or [])):
                return int(time.time()) + 3600
        mp = _j(os.path.join(HERE, "manual_pairs.json"), {})
        ts = mp.get("force", {}).get(self.key, {}).get(s, 0)
        until = ts + 3600 if ts else 0
        r = mt5.copy_rates_from_pos(s, mt5.TIMEFRAME_M1, 0, 12)
        a = self.atr_now(s)
        if r is not None and len(r) >= 10 and a:
            rng = r["high"][-11:-1] - r["low"][-11:-1]
            k = int(np.argmax(rng))
            if rng[k] >= 4 * a:
                until = max(until, int(time.time()) + 1800 - (10 - k) * 60)
        return until

    def manual_tick(self, s, info, tick, my):
        """🪝 بيفوت فوراً باتجاه آخر شمعة دقيقة، والوقف لصيق وبيلحق.
        🎣 متل الفيديو: Buy Stop فوق السعر و Sell Stop تحتو (لصيقين، بيلحقوا السعر)، أول ما يتفعّل واحد بينلغى التاني،
        الوقف لصيق وبيلحق، وبس يسكّر بيرجع يحط الزوج من جديد — طول ما في حركة قوية (أو ساعة بعد «جرّب»)."""
        if ledger.blocked(self.key, s) or kolab.blocked(self.kb, s) or time.time() > self.active_until(s):   # ثبت إنو بيخسّر بالحقيقي = ما بيفوت
            if self.key == "straddle":                              # انتهى الوقت: منشيل الأوامر المعلّقة
                for o in (mt5.orders_get(symbol=s) or []):
                    if o.magic == self.magic[s]:
                        mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
            return
        a = self.atr_now(s)
        if self.key == "straddle":                                  # 🪤 كسر كاذب: صفقة ضربت الستوب بأقل من 30 ث
            W = self.__dict__.setdefault("whip", {})
            seen = W.setdefault("seen:" + s, {})
            now_ = time.time()
            for p in my:
                e = seen.setdefault(p.ticket, [now_, p.profit, 1 if p.type == 0 else -1])
                e[1] = p.profit
            live_ = {p.ticket for p in my}
            for t in [t for t in seen if t not in live_]:
                t0_, pl_, *dd_ = seen.pop(t)
                if pl_ > 0 and dd_:                                 # 🏁 ربحت (هدف/قفل): الحركة غالباً خلصت ← ما منلحقها فوراً
                    W["done:" + s] = (now_, dd_[0])
                if pl_ < 0:                                         # 🌀 سوق متقلّب: ستوبين خلال 10 د (أي اتجاه) ← ربع ساعة بلا أوامر
                    L_ = [x for x in W.get("stops:" + s, []) if now_ - x < 600] + [now_]
                    W["stops:" + s] = L_
                    if len(L_) >= 2:
                        W["chop:" + s] = now_
                        W["stops:" + s] = []
                        self.say(f"🌀 {s} {self.name}: ستوبين ورا بعض خلال 10 د (السوق عم يقلب) — وقّفت ربع ساعة")
                if pl_ < 0 and now_ - t0_ <= 30:
                    W[s] = now_
                    self.say(f"🪤 {s} {self.name}: ضرب الستوب بـ {int(now_ - t0_)} ث (كسر كاذب) — بستنى دقيقة، والدخلة الجاية أبعد ووقفها أوسع (نفس الخسارة بالدولار)")
        if not a or my:
            return
        whip_t = self.__dict__.get("whip", {}).get(s, 0)
        if self.key == "straddle" and time.time() - whip_t < 60 and not kolab.NO_LOSS_STOP:   # 🪤 بعد كسر كاذب: دقيقة بلا أوامر (7/12: مطفي، ما منوقف بعد خسارة)
            for o in (mt5.orders_get(symbol=s) or []):
                if o.magic == self.magic[s]:
                    mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
            return
        done_t, done_d = self.__dict__.get("whip", {}).get("done:" + s, (0, 0))
        if self.key == "straddle" and time.time() - self.__dict__.get("whip", {}).get("chop:" + s, 0) < 900 and not kolab.NO_LOSS_STOP:
            done_t = time.time()                                    # 🌀 السوق متقلّب: ربع ساعة بلا أوامر
        if self.key == "straddle" and time.time() - done_t < 120 and not kolab.REPEAT_WIN:   # 🏁 بعد ربح: دقيقتين بلا أوامر (7/12: مطفي، الرابح بيتكرّر فوراً)
            for o in (mt5.orders_get(symbol=s) or []):
                if o.magic == self.magic[s]:
                    mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
            return
        wide_ = 1.4 if self.key == "straddle" and time.time() - whip_t < 1800 else 1.0   # نص ساعة بعدها: أبعد وأوسع
        if self.key == "straddle":                                  # 📰 خبر قوي قريب أو سبريد عريض ← ما في أوامر معلّقة (هون بيصير الانزلاق)
            why = news_near(s)
            why = f"خبر قوي: {why}" if why else ("السبريد عريض (أكتر من 3 أضعاف العادي)" if spread_wide(s, tick, info) else None)
            if not why and _scfg().get("sessions_only", True) and not kowin.in_window(int(tick.time)):
                why = f"برّا افتتاح لندن/نيويورك ({kowin.label()} سيرفر)"   # طلب صاحب البوت: الكسر بس بالافتتاحات (برّاها كسر كاذب كتير)
            if why:
                for o in (mt5.orders_get(symbol=s) or []):
                    if o.magic == self.magic[s]:
                        mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
                if time.time() - self.__dict__.setdefault("blk_said", {}).get(s, 0) > 600:
                    self.blk_said[s] = time.time()
                    self.say(f"⏸ {s} {self.name}: وقّفت الأوامر — {why}")
                return
        dg = info.digits
        sp = tick.ask - tick.bid
        sl_d = self.sl_dist(s, a, 1.2) * wide_
        if self.key == "straddle":                                  # 🛡 وقف ما بينضرب من الضجّة: عالأقل 0.6 × حركة الـ5 دقايق (الدهب كان وقفو ~2$ وبينضرب بـ 10 ث)
            a5 = self.atr_now(s, 5)
            if a5:
                sl_d = max(sl_d, 0.6 * a5 * wide_)
        if self.key == "trail":
            last = self.__dict__.setdefault("man_last", {}).get(s, 0)
            if time.time() - last < 60:
                return
            self.man_last[s] = time.time()
            r = mt5.copy_rates_from_pos(s, mt5.TIMEFRAME_M1, 1, 1)
            d = 1 if (r is not None and len(r) and r["close"][-1] >= r["open"][-1]) else -1
            entry = tick.ask if d > 0 else tick.bid
            res = mt5.order_send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=s, volume=self.lot(s), type=mt5.ORDER_TYPE_BUY if d > 0 else mt5.ORDER_TYPE_SELL,
                                      price=entry, sl=round(entry - d * sl_d, dg), tp=0.0, deviation=30, magic=self.magic[s],
                                      comment="KO trail", type_time=mt5.ORDER_TIME_GTC, type_filling=filling(info)))
            ok = res is not None and res.retcode == mt5.TRADE_RETCODE_DONE
            self.say(f"{'✅' if ok else '⚠️'} {s} {self.name}: {'شراء' if d > 0 else 'بيع'} {LOT} | وقف لصيق {round(entry - d * sl_d, dg)} وبيلحق، بلا هدف"
                     + ("" if ok else f" — {getattr(res, 'retcode', None)} {getattr(res, 'comment', '')}"))
            return
        gap = max(a * 0.6, sp * 1.5) * (1.3 if wide_ > 1 else 1.0)  # بُعد الأوامر عن السعر (بعد كسر كاذب: أبعد = بدها حركة أقوى)
        same_ = 1.6 if self.key == "straddle" and time.time() - done_t < 900 else 1.0   # ربع ساعة: نفس الاتجاه بدو دفعة أقوى
        want = {mt5.ORDER_TYPE_BUY_STOP: tick.ask + gap * (same_ if done_d > 0 else 1.0),
                mt5.ORDER_TYPE_SELL_STOP: tick.bid - gap * (same_ if done_d < 0 else 1.0)}
        mine = [o for o in (mt5.orders_get(symbol=s) or []) if o.magic == self.magic[s]]
        have = {o.type: o for o in mine}
        tk2 = mt5.symbol_info_tick(s) or tick                     # سعر جديد (القديم بيعمل 10015 Invalid price)
        minD = ((getattr(info, "trade_stops_level", 0) or 0) + 5) * info.point
        # (7/12/2026) صاحب البوت: «خليه يوقف لحد ما يفتح السوق». كان يعيد Buy/Sell Stop كل لفّة (~0.6 ث) والسوق مسكّر (10018/10021/10017)
        # وياكل معالج السيرفر عالفاضي. هلق أول رفض «سوق مسكّر» ← ما منبعت أوامر لهالرمز دقيقة، ومنجرّب مرة كل دقيقة لحد ما يفتح
        mc_ = self.__dict__.setdefault("mkt_closed", {})
        if time.time() - mc_.get(s, 0) < 60:
            return
        for typ, px in want.items():
            d = 1 if typ == mt5.ORDER_TYPE_BUY_STOP else -1
            px = max(px, tk2.ask + minD) if d > 0 else min(px, tk2.bid - minD)
            o = have.get(typ)
            if o is None:
                vol = self.capped_lot(s, info, px, sl_d)
                if vol is None:                                      # الوقف بعيد كتير حتى على أصغر لوت ← ما منحط أمر
                    if time.time() - self.__dict__.setdefault("cap_said", {}).get(s, 0) > 900:
                        self.cap_said[s] = time.time()
                        self.say(f"⏸ {s} {self.name}: الوقف بعيد كتير (خسارة أصغر لوت أكبر من {_scfg()['max_loss']:g}$) — تخطّيت")
                    continue
                res = mt5.order_send(dict(action=mt5.TRADE_ACTION_PENDING, symbol=s, volume=vol, type=typ, price=round(px, dg),
                                          sl=round(px - d * sl_d, dg), tp=round(px + d * sl_d * _scfg()["tp_mult"], dg), magic=self.magic[s], comment="KO " + _cm("straddle"),
                                          type_time=mt5.ORDER_TIME_GTC, type_filling=mt5.ORDER_FILLING_RETURN))
                ok = res is not None and res.retcode == mt5.TRADE_RETCODE_DONE
                closed_ = res is not None and res.retcode in (10018, 10021, 10017)   # Market closed / No prices / Trade disabled
                if closed_:
                    mc_[s] = time.time()
                if time.time() - self.st_said.get(s, 0) > (120 if ok else 900):   # الفشل (سوق مسكّر/رمز مقفول) ما بيعبّي السجل
                    self.st_said[s] = time.time()
                    self.say(f"{'🎣' if ok else '⚠️'} {s}: {'Buy Stop' if d > 0 else 'Sell Stop'} {vol} على {round(px, dg)} | وقف {round(px - d * sl_d, dg)} (≈-{abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, s, vol, px, px - sl_d) or 0):.1f}$)"
                             + ("" if ok else f" — {getattr(res, 'retcode', None)} {getattr(res, 'comment', '')}"))
                if closed_:
                    break                                            # السوق مسكّر: ما منجرّب الأمر التاني هاللفّة كمان
            elif abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, s, o.volume_current, px, px - sl_d) or 0.0) > _scfg()["max_loss"] * 1.05:
                mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))   # الـATR كبر والخسارة صارت فوق الحد ← منشيلو وبينحط من جديد بلوت أصغر
            elif (px - o.price_open) * d > a * 0.3:                    # بيلحق السعر بس لما يبعد عنو (إذا السعر جايي لعندو منتركو يتفعّل)
                mt5.order_send(dict(action=mt5.TRADE_ACTION_MODIFY, order=o.ticket, price=round(px, dg), sl=round(px - d * sl_d, dg), tp=round(px + d * sl_d * _scfg()["tp_mult"], dg),
                                    type_time=mt5.ORDER_TIME_GTC))

    def hilo_tick(self, s, info, tick, my):
        """↕️ فكرة صاحب البوت بأوامر معلّقة (7/12/2026: «لازم تحط طلب مسبق»): Buy Limit على متوسط القيعان (20 شمعة دقيقة)
        وSell Limit على متوسط القمم، الهدف عالخط التاني، الستوب ورا الخط. أول ما يتفعّل واحد منلغي التاني.
        النسخة «بالمقلوب» بالمختبر: Buy Stop عالقمم وSell Stop عالقيعان (كسر)."""
        mine = [o for o in (mt5.orders_get(symbol=s) or []) if o.magic == self.magic[s]]
        if my:                                                      # في صفقة: الأمر التاني بينلغى
            for o in mine:
                mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
            return
        lc = self.__dict__.setdefault("_hilo_t", {})
        if time.time() - lc.get(s, 0) < 5:
            return
        lc[s] = time.time()
        r = mt5.copy_rates_from_pos(s, mt5.TIMEFRAME_M1, 1, 20)     # آخر 20 شمعة مسكّرة
        if r is None or len(r) < 20:
            return
        mh, ml = float(r["high"].mean()), float(r["low"].mean())
        a = self.atr_now(s, 1) or (mh - ml)
        sp = tick.ask - tick.bid
        dg = info.digits
        _vn, _vs, _vr, _vi = kolab.VARIANTS[kolab.variant(self.kb)] if LAB2 else ("الأصلي", None, None, False)
        sl_d = max(a * (_vs or 1.0), 3 * sp, (mh - ml) * 0.3)
        minD = ((getattr(info, "trade_stops_level", 0) or 0) + 5) * info.point
        if _vi:                                                     # بالمقلوب: كسر
            plan = {mt5.ORDER_TYPE_BUY_STOP: (mh, 1), mt5.ORDER_TYPE_SELL_STOP: (ml, -1)}
        else:
            plan = {mt5.ORDER_TYPE_BUY_LIMIT: (ml, 1), mt5.ORDER_TYPE_SELL_LIMIT: (mh, -1)}
        have = {o.type: o for o in mine}
        for o in mine:                                              # نوع قديم (تغيّرت النسخة) ← بينشال
            if o.type not in plan:
                mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
        for typ, (px, d) in plan.items():
            ok_side = (tick.ask < px - minD if typ == mt5.ORDER_TYPE_BUY_STOP else tick.bid > px + minD if typ == mt5.ORDER_TYPE_SELL_STOP
                       else tick.ask > px + minD if typ == mt5.ORDER_TYPE_BUY_LIMIT else tick.bid < px - minD)
            tp_px = (px + d * sl_d * _vr) if _vr else (mh if d > 0 else ml)
            if _vi and not _vr:
                tp_px = px + d * (mh - ml)
            if (tp_px - px) * d < 2 * sp:                           # القناة أضيق من السبريد: ما في ربح
                ok_side = False
            o = have.get(typ)
            if not ok_side:
                if o is not None:
                    mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
                continue
            sl_px, px_, tp_ = round(px - d * sl_d, dg), round(px, dg), round(tp_px, dg)
            if o is None:
                vol = self.capped_lot(s, info, px, sl_d)
                if vol is None:
                    continue
                res = mt5.order_send(dict(action=mt5.TRADE_ACTION_PENDING, symbol=s, volume=vol, type=typ, price=px_, sl=sl_px, tp=tp_,
                                          magic=self.magic[s], comment="KO hilo", type_time=mt5.ORDER_TIME_GTC, type_filling=mt5.ORDER_FILLING_RETURN))
                if time.time() - self.st_said.get(s, 0) > 300:
                    self.st_said[s] = time.time()
                    nm = {mt5.ORDER_TYPE_BUY_LIMIT: "Buy Limit", mt5.ORDER_TYPE_SELL_LIMIT: "Sell Limit", mt5.ORDER_TYPE_BUY_STOP: "Buy Stop", mt5.ORDER_TYPE_SELL_STOP: "Sell Stop"}[typ]
                    self.say(f"↕️ {s}: {nm} {vol} على {px_} | هدف {tp_} | وقف {sl_px} ({_vn})" + ("" if res is not None and res.retcode == mt5.TRADE_RETCODE_DONE else f" — {getattr(res, 'retcode', None)} {getattr(res, 'comment', '')}"))
            elif abs(o.price_open - px) > max(a * 0.2, 2 * info.point):  # الخط تحرّك ← الأمر بيلحقو
                mt5.order_send(dict(action=mt5.TRADE_ACTION_MODIFY, order=o.ticket, price=px_, sl=sl_px, tp=tp_, type_time=mt5.ORDER_TIME_GTC))

    def oco(self, s, my):
        """أول ما يتفعّل واحد من Buy Stop/Sell Stop، منلغي التاني."""
        if not my:
            return
        for o in (mt5.orders_get(symbol=s) or []):
            if o.magic == self.magic.get(s):
                mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
                self.say(f"🎣 {s}: تفعّل أمر، لغيت الأمر التاني")

    def manage_lock(self, p, s, info, tick):
        """قفل الربح 80–90% من أعلى ربح: الوقف بيمشي ورا السعر، وإذا ما قدر (حد الوقف) بيسكّر البوت. True = تسكّرت."""
        m = self.meta.get(p.ticket)
        if m is None:
            m = self.meta[p.ticket] = {"d": abs(p.price_open - p.sl) if p.sl else 0.0, "peak": 0.0, "pu": 0.0}
        buy = p.type == 0
        side = 1 if buy else -1
        px = tick.bid if buy else tick.ask
        m["peak"] = max(m["peak"], (px - p.price_open) * side)
        m["pu"] = max(m["pu"], p.profit)
        dd = m["d"]
        if dd <= 0:
            return False
        kf = S.keep_frac(m["peak"], dd, wide=self.key not in ("straddle", "trail"))   # الكسر من الجهتين رابح متل ما هو ← ما منلمسو
        scale = max(p.volume / 0.01, 1.0)
        upp = (m["pu"] / m["peak"]) if m["peak"] > 0 else 0.0         # $ لكل وحدة سعر
        R = dd * upp                                                  # الخسارة الممكنة بالدولار (1R)
        if R > 0 and self.key not in ("straddle", "trail"):            # حسب السجل: الربح كان يتسكّر على سنتات والخسارة دولارات ← القفل صار بالـR
            if m["pu"] >= 2.0 * R:
                kf = max(kf or 0.0, 0.70)
            elif m["pu"] >= 1.0 * R:
                kf = max(kf or 0.0, 0.50)
        elif (R <= 0 or self.key in ("straddle", "trail")) and m["pu"] >= 0.40 * scale:   # «ما تطمع» (القديم)
            kf = max(kf or 0.0, 0.70)
        elif (R <= 0 or self.key in ("straddle", "trail")) and m["pu"] >= 0.20 * scale:
            kf = max(kf or 0.0, 0.50)
        if s.startswith("XAU") and self.key not in ("straddle", "trail"):   # الدهب بالمختبر: لحاق بالدولار بدل هدف 0.5$
            if m["pu"] >= 8.0 * scale:
                kf = max(kf or 0.0, 0.80)
            elif m["pu"] >= 3.0 * scale:
                kf = max(kf or 0.0, 0.65)
            elif m["pu"] >= 1.5 * scale:
                kf = max(kf or 0.0, 0.40)
        if not kf:
            return False
        if m["pu"] > 0 and p.profit < kf * m["pu"]:
            if self.close_pos(p, info, tick, "lock"):
                self.say(f"🔒 {s} {self.name}: وصل {m['pu']:+.2f}$ ورجع {p.profit:+.2f}$ — سكّرت وقفلت الربح")
                return True
            return False
        new_sl = round(p.price_open + side * max(kf * m["peak"], S.LOCK_MIN_R * dd), info.digits)
        stops = (getattr(info, "trade_stops_level", 0) or 0) * info.point
        better = (not p.sl) or ((new_sl - p.sl) * side > max(info.point * 10, 0.05 * dd))
        if better and (px - new_sl) * side > stops:
            r = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=s, position=p.ticket, sl=new_sl, tp=p.tp))
            if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE and time.time() - m.get("said", 0) > 120:
                m["said"] = time.time()
                self.say(f"🔒 {s} {self.name}: الوقف صار {new_sl} (قافل {kf * 100:.0f}% من أعلى ربح {m['pu']:+.2f}$)")
        return False

    def tick(self, positions):
        key, name, tf, maxb = self.key, self.name, self.tf, self.maxb
        self.ep_check()
        if self.kb in kolab.ROT or LAB2 or kolab.a1_pick(self.kb):   # 🧪 B: فريم بالدور، A والمختارة: أحسن فريم من المختبر
            tf = kolab.tf(self.kb)
        mine = [p for p in positions if p.magic in self.mset]
        n_open = len(mine)
        loop_syms = [s for s in self.syms if s in self.allowed or any(p.symbol == s for p in mine)]
        _lc = self.__dict__.setdefault("_lab_chk", {})
        for s in loop_syms:
            if LAB2 and not any(p.symbol == s for p in mine):      # 🔬 المختبر: 35 استراتيجية × 11 رمز ← فحص كل 3 ث للرمز يلي ما عليه صفقة (أخف عالسيرفر)
                if time.time() - _lc.get(s, 0) < 5:
                    continue
                _lc[s] = time.time()
            info, tick = mt5.symbol_info(s), mt5.symbol_info_tick(s)
            if info is None or tick is None:
                continue
            day = int(tick.time) // 86400
            hour = (int(tick.time) // 3600) % 24
            win_no = WIN and not kowin.in_window(int(tick.time)) and self.key not in ("auto", "straddle")   # الذكي والكسر: طول اليوم
            if self.day_tot["day"] != day:
                self.day_tot.update(day=day, pnl=0.0)
            ds = self.day_state.setdefault(s, dict(day=day, trades=0, pnl=0.0))
            if ds["day"] != day:
                ds.update(day=day, trades=0, pnl=0.0)
            my = [p for p in mine if p.symbol == s]
            for tk in [t for t, m in self.known.items() if m == s and t not in {p.ticket for p in my}]:
                self.known.pop(tk)
                self.meta.pop(tk, None)
                deals = mt5.history_deals_get(position=tk) or []
                outs = [d for d in deals if d.entry == 1]
                if outs:
                    v = sum(d.profit + d.commission + d.swap for d in outs)
                    if key == "straddle":
                        class _P: pass
                        _pp = _P(); _pp.ticket, _pp.volume, _pp.profit = tk, sum(x.volume for x in outs), v
                        ab_shadow(_pp, s, {}, final=v)
                    ds["pnl"] += v
                    self.day_tot["pnl"] += v
                    self.say(f"{'💵' if v > 0 else '🛑'} {s} {name}: سكّرت {v:+.2f}$ ({why_closed(deals)}) | "
                             f"نتيجة {s} اليوم {ds['pnl']:+.2f}$ | الاستراتيجية اليوم {self.day_tot['pnl']:+.2f}$")
            if key == "hilo":                                        # ↕️ أوامر معلّقة عالخطين
                self.hilo_tick(s, info, tick, my)
            if key in ("trail", "straddle"):
                self.manual_tick(s, info, tick, my)
                if key == "straddle":
                    self.oco(s, my)
            for p in my:
                self.known[p.ticket] = s
                if key in ("trail", "straddle"):                       # بلا هدف: الوقف بيلحق السعر
                    self.trail_sl(p, s, info, tick)
                    continue
                if self.manage_lock(p, s, info, tick):
                    continue
                if (int(tick.time) - p.time) > maxb * tf * 60:
                    r = mt5.order_send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=s, volume=p.volume, position=p.ticket,
                                            type=mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY,
                                            price=tick.bid if p.type == 0 else tick.ask, deviation=30, magic=p.magic,
                                            comment=f"KO {key} time", type_time=mt5.ORDER_TIME_GTC, type_filling=filling(info)))
                    self.say(f"⏱️ {s} {name}: طوّلت الصفقة ({maxb} شمعة)، سكّرتها", getattr(r, "retcode", None))
            if s not in self.allowed:
                continue
            if ledger.blocked(key, s) or kolab.blocked(self.kb, s):  # ثبت بالحقيقي إنو بيخسّر: موقوف مؤقتاً
                continue
            if key in ("trail", "straddle", "hilo"):                 # هدول بيشتغلوا بأوامر معلّقة (manual_tick/hilo_tick)، مو بإشارة الشمعة
                continue
            force = self.mode == "only" and s not in self.__dict__.setdefault("forced", set())
            r1 = mt5.copy_rates_from_pos(s, TFM[tf], 0, 1)
            if r1 is None or len(r1) == 0 or (self.last_bar.get(s) == int(r1[-1]["time"]) and not force):
                continue
            rates = mt5.copy_rates_from_pos(s, TFM[tf], 0, 400)
            if rates is None or len(rates) < S.MIN_BARS + 5:
                continue
            self.last_bar[s] = int(rates[-1]["time"])
            if my or (not force and (ds["trades"] >= MAX_TRADES_DAY or self.day_tot["pnl"] <= -DAILY_STOP_USD or (not LAB2 and not (H_FROM <= hour < H_TO)) or win_no)):
                continue
            if n_open >= MAX_OPEN:
                continue
            norm_spread = float(np.median(rates["spread"])) * info.point if "spread" in rates.dtype.names else 0.0
            if norm_spread > 0 and (tick.ask - tick.bid) > SPREAD_X * norm_spread:
                continue
            r_ = rates[:-1]
            ind = S.prepare(r_["open"], r_["high"], r_["low"], r_["close"], r_["time"], r_["tick_volume"])
            sg = S.last_signal(key, ind)
            if not sg and force:                                     # اختبار عملة عملة: بتفوت فوراً باتجاه آخر إشارة إلها (أو الاتجاه العام)
                sig_all = S.signals(key, ind)
                nz = np.nonzero(sig_all)[0]
                dd = int(sig_all[nz[-1]]) if len(nz) else (1 if ind["c"][-1] > ind["e200"][-1] else -1)
                sg = (dd,) + S.PARAMS[key]
            if not sg:
                continue
            if force:
                self.forced.add(s)
            d, slk, rr = sg
            if INVERT:
                d = -d
            if LAB2:                                                 # 🔬 نسخة المختبر هلق (الوقف/الهدف/بالمقلوب)
                _vn, _vs, _vr, _vi = kolab.VARIANTS[kolab.variant(self.kb)]
                slk, rr = (_vs or slk), (_vr or rr)
                if _vi:
                    d = -d
            tuned = None
            if self.mode == "adopted":                                # الوقف/الهدف يلي طلع أحسن لهالعملة بالتعديل الذاتي
                tuned = _j(ADOPTED, {}).get(s, {}).get("params", {}).get(key)
                if tuned:
                    slk, rr = tuned
            sl_d = slk * ind["atr"][-1]
            if sl_d > 0 and (tick.ask - tick.bid) > MAX_SPREAD_FRAC * sl_d:   # السبريد بياكل أكتر من 10% من الوقف: تخطّي
                if time.time() - self.__dict__.setdefault("sp_said", {}).get(s, 0) > 3600:
                    self.sp_said[s] = time.time()
                    self.say(f"⏸ {s} {name}: السبريد {(tick.ask - tick.bid) / sl_d * 100:.0f}% من الوقف (أكتر من {MAX_SPREAD_FRAC * 100:.0f}%) — تخطّيت")
                continue
            entry = tick.ask if d > 0 else tick.bid
            sl, tp = entry - d * sl_d, entry + d * sl_d * rr
            one = abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY if d > 0 else mt5.ORDER_TYPE_SELL, s, LOT, entry, entry + d * sl_d) or 0.0)
            if one > 0 and one * rr > TP_USD and not tuned and key not in ("trail", "straddle") and not s.startswith("XAU"):   # الدهب: بلا سقف 0.5$، الوقف بيلحق                        # الهدف بالدولار: أقصى +0.75$ (من سجلك: 34% بيوصلوا 0.75$، و20% بس بيوصلوا 1$)
                tp = entry + d * sl_d * (TP_USD / one)
            typ = mt5.ORDER_TYPE_BUY if d > 0 else mt5.ORDER_TYPE_SELL
            loss = abs(mt5.order_calc_profit(typ, s, LOT, entry, sl) or 0.0)
            if loss > kolab.cap(MAX_LOSS_KEY.get(key, MAX_LOSS_USD), mt5) or loss == 0.0:
                self.say(f"⏸ {s} {name}: خسارة الوقف {loss:.1f}$ أكبر من الحد، تخطّيت الإشارة")
                continue
            dg = info.digits
            r = mt5.order_send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=s, volume=self.lot(s), type=typ, price=entry,
                                    sl=round(sl, dg), tp=(0.0 if OPEN_TARGET else round(tp, dg)), deviation=30, magic=self.magic[s],
                                    comment=f"KO {key}", type_time=mt5.ORDER_TIME_GTC, type_filling=filling(info)))
            if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE:
                ds["trades"] += 1
                n_open += 1
                gain = abs(mt5.order_calc_profit(typ, s, LOT, entry, tp) or 0.0)
                self.say(f"{s} {name}: {'شراء' if d > 0 else 'بيع'} {LOT} | وقف {round(sl, dg)} (≈-{loss:.2f}$) | " + ("هدف مفتوح (الوقف بيلحق السعر)" if OPEN_TARGET else f"هدف {round(tp, dg)} (≈+{gain:.2f}$)"))
            else:
                self.say(f"⚠️ {s} {name}: ما انفتحت الصفقة:", getattr(r, "retcode", None), getattr(r, "comment", ""))


def connect():
    if not mt5.initialize():
        say("ما قدرت اتصل بـ MT5:", mt5.last_error())
        return None
    acc = mt5.account_info()
    if acc is None:
        return None
    if DEMO_ONLY and acc.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
        say("هاد حساب حقيقي، البوت موقّف. جرّب على ديمو أول شي.")
        sys.exit(0)
    return acc


def main():
    arg = (sys.argv[1] if len(sys.argv) > 1 else "").lower()
    if arg != "all" and arg not in S.SYSTEMS:
        print("اكتب all أو اسم استراتيجية من:", ", ".join(S.ORDER))
        return
    acc = connect()
    while acc is None:
        time.sleep(10)
        acc = connect()
    syms_arg = [a.upper() for a in sys.argv[2:] if not a.startswith("-")]
    syms = [s for s in (syms_arg or kosyms.active(mt5)) if mt5.symbol_select(s, True)]
    if not _ONA and not SB_B:                                     # رموز المختبر (يورو ودهب) إلها محرّكها الخاص
        own = _j(os.path.join(HERE, "allowed_symbols.json"), {}).get("lab_syms", [])
        syms = [x for x in syms if x not in own]
    runners = {}
    saved = _j(STATE_FILE, {}) if arg == "all" else {}
    if saved.get("_login", None if os.environ.get("KO_ACCT") == "2" else "?") not in (None, acc.login):   # 🔁 حساب جديد ← عدّادات اليوم من الصفر
        say(f"🔁 حساب جديد {acc.login}: صفّرت نتيجة وعدّادات اليوم")
        saved = {}
    if arg == "all":
        say(f"🧩 محرّك الاستراتيجيات شغّال على {acc.login} | {len(syms)} رمز | لوت {LOT} | بوت واحد لكل الـ20")
    else:
        runners[arg] = Runner(arg, syms)
        r = runners[arg]
        say(f"{r.icon} {r.name} شغّال على {acc.login} | {len(syms)} رمز | فريم {r.tf} د | لوت {LOT} | وقف {S.PARAMS[arg][0]}×ATR، "
            f"هدف {S.PARAMS[arg][1]}× الوقف | أقصى خسارة للصفقة {MAX_LOSS_USD:g}$")
    last_cfg, last_hb, last_syms, on_prev = 0.0, 0.0, time.time(), None
    while True:
        try:
            now = time.time()
            if LAB and now - getattr(main, "_lab", 0) > 5:
                main._lab = now
                if kowin.lab_dead():
                    say("🧪 المختبر انطفى ← طلعت")
                    return
            if mt5.terminal_info() is None:                       # انقطع MT5؟ منرجع نتصل
                say("⚠️ MT5 انقطع، عم حاول ارجع اتصل...")
                mt5.shutdown()
                time.sleep(5)
                connect()
                continue
            if arg == "all" and not syms_arg and now - last_syms > 120:   # رموز جديدة بـ Market Watch
                last_syms = now
                new = [s for s in kosyms.active(mt5) if s not in syms and mt5.symbol_select(s, True)]
                if new:
                    syms += new
                    for r in runners.values():
                        r.add_syms(new)
                    say("🌍 رموز جديدة للاستراتيجيات: " + ", ".join(new))
            if now - last_cfg > 5:
                last_cfg = now
                on = on_prev or []
                if arg == "all":
                    on = [k for k in _j(ON_FILE, {}).get("on", []) if k in S.SYSTEMS]
                    ok_ = _j(os.path.join(HERE, "allowed_symbols.json"), {}).get("strats")   # بس الرابحة بالسجل
                    if LAB2:                                                  # 🔬 المختبر: كل الاستراتيجيات
                        on, ok_ = kolab.lab_on(list(S.SYSTEMS)), None
                    if ok_ and not _ONA:
                        on = [k for k in on if k in ok_]
                    if not (LAB2 or _ONA or SB_B):                            # 🏆 9/12: المختارة من المختبر بتشتغل بالحساب الأول (kolab.a1_pick)
                        on = on + [k for k in (kolab.promote().get("a1_pick") or {}) if k in S.SYSTEMS and k not in on and k != "straddle"]
                    if not (SB_B or _ONA):                                    # 🧩 زر لكل استراتيجية: strat_off.json من اللوحة (بيطفّي هالاستراتيجية بهالحساب، المفتوح بيتكمّل إدارتو)
                        try:
                            off_ = set(_j(os.path.join(DKD, "strat_off.json"), {}).get("off", []))
                            allk = [k for k in dict.fromkeys(list(on) + sorted(off_)) if k in S.SYSTEMS]
                            on = [k for k in on if k not in off_]
                            tmp_ = os.path.join(DKD, "strat_status.json.tmp")
                            with open(tmp_, "w", encoding="utf-8") as f_:
                                json.dump(dict(at=int(now), items=[dict(k=k, n=S.SYSTEMS[k][0], i=S.SYSTEMS[k][1], on=k not in off_) for k in allk]), f_, ensure_ascii=False)
                            os.replace(tmp_, os.path.join(DKD, "strat_status.json"))
                        except Exception as e_:
                            say("strat_off:", repr(e_)[:100])
                    if on != on_prev:
                        for k in on:
                            if k not in runners:
                                sx_ = syms
                                al0 = _j(os.path.join(HERE, "allowed_symbols.json"), {})
                                if not _ONA and al0.get(f"{k}_all"):          # تجربة على كل العملات (فوركس + معادن)
                                    own_ = set(al0.get("lab_syms", []))
                                    sx_ = [s for s in kosyms.registry(mt5) if s not in own_ and mt5.symbol_select(s, True)]
                                    say(f"🌍 {S.SYSTEMS[k][0]}: عم جرّب على كل العملات ({len(sx_)} رمز) بلوت {LOT}، والرابح بياخد لوت أكبر")
                                runners[k] = Runner(k, sx_)
                                runners[k].load(saved.get(k))
                        for k in list(runners):
                            if k not in on and not runners[k].known:   # يلي إلها صفقات مفتوحة منكمّل إدارتها
                                runners.pop(k)
                        say("🧩 الاستراتيجيات الشغّالة: " + (", ".join(S.SYSTEMS[k][0] for k in on) if on else "ولا وحدة"))
                        on_prev = on
                mode, res, ad = get_mode(), _j(RESULTS, {}), _j(ADOPTED, {})
                for k, r in runners.items():
                    if arg == "all" and k not in on:
                        r.set_allowed(set(), mode, quiet=True)          # مطفية: بس إدارة المفتوح
                    else:
                        al, m = allowed_symbols(k, r.syms, mode, res, ad)
                        pk_ = None if (LAB2 or _ONA or SB_B) else kolab.a1_pick(k)
                        if pk_:                                                # 🏆 الرموز يلي ربحت فيها بالمختبر على فريمها
                            al, m = set(pk_.get("syms") or ["XAUUSD"]) & set(r.syms) or ({"XAUUSD"} & set(r.syms)), "good"
                            if A_GOLD_ONLY and k != "straddle":
                                al = al & {"XAUUSD"}
                        r.set_allowed(al, m)
            positions = mt5.positions_get() or []
            for r in list(runners.values()):
                r.tick(positions)
            if arg == "all" and now - getattr(main, "_sv", 0) > 10:
                main._sv = now
                try:
                    tmp = STATE_FILE + ".tmp"
                    with open(tmp, "w", encoding="utf-8") as f:
                        json.dump({"_login": acc.login, **{k: r.dump() for k, r in runners.items()}}, f)
                    os.replace(tmp, STATE_FILE)
                except Exception:
                    pass
            if now - last_hb > 300:
                last_hb = now
                say("🧩 عم راقب: " + (" | ".join(f"{r.icon} {len(r.allowed)} رمز {r.day_tot['pnl']:+.1f}$" for r in runners.values())
                                      if runners else "ولا استراتيجية شغّالة"))
            _hb()                                                  # نبض: KO_Fast بيعرف إنو بايثون صاحي (ما بيتدخّل بالقفل)
            time.sleep(0.5)                                        # نص ثانية (0.3 × 4 برامج كان يتقّل MT5؛ التسكير السريع والقفل بالـ EA/الحارس)
        except KeyboardInterrupt:
            break
        except Exception as e:
            say("⚠️ خطأ:", repr(e)[:150])
            time.sleep(5)


if __name__ == "__main__":
    main()
