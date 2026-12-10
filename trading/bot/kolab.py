# -*- coding: utf-8 -*-
"""🧪 المختبر (طلب صاحب البوت 7/12/2026):
  • حساب B = مختبر: كل بوت بيجرّب كل الفريمات بالدور (كل ساعتين فريم)، والنتايج بتنحسب لكل بوت × فريم × ساعة × عملة.
  • حساب A = الشغل الحقيقي: بياخد أحسن فريم لكل بوت (إذا ثبت بالمختبر).
  • ⛔ بالحسابين: أي حالة (بوت × عملة × فريم × ساعة) غلطت 3 مرات ← ممنوعة (promote.py)، وما في حد خسارة يومي.
  • حجم المخاطرة من الرصيد: أقصى خسارة للصفقة = نسبة من الرصيد الحالي (size.json risk_pct، افتراضي A 3% و B 1%).
القرارات بيكتبها promote.py (من لوحة الحساب A) بـ data/kobot/promote.json. هالملف بيقرا بس."""
import json
import os
import time

ACCT2 = os.environ.get("KO_ACCT") == "2"
DK = r"Z:\opt\raddad\data\kobot"
PROMOTE = os.path.join(DK, "promote.json")
SIZE = os.path.join(DK, "acct2" if ACCT2 else "", "size.json")
EPOCH = os.path.join(DK, "acct2" if ACCT2 else "", "epoch.json")

TFS = [1, 5, 15, 30, 60]                               # دقيقة، 5، ربع ساعة، نص ساعة، ساعة
DEFAULT = {"A": 1, "B": 1, "donch": 30, "news": 1, "hunter": 1, "mimic": 1}
ROT = {"A": TFS, "B": TFS, "donch": TFS, "news": [1, 5, 15], "hilo": [1]}   # الصياد والتلميذ مبنيين عالدقيقة (نطاق اليوم / مقارنة بصفقاتك) ← ما بيدوروا
SLOT_S = 2 * 3600
# 🔬 المختبر الكبير بـ B (طلب صاحب البوت 7/12/2026: «جرّب أشهر الاستراتيجيات واخترع، 24 ساعة، داتا ضخمة»):
#   كل استراتيجيات strategies.py شغّالة بـ B على أشهر الرموز، كل وحدة بتدور على الفريمات (كل ساعتين) وعلى «نسخ» (كل 3 ساعات):
#   الوقف والهدف بأشكال مختلفة، أو الإشارة بالمقلوب ← تركيبات جديدة = استراتيجيات «مخترعة»، وكل صفقة بتنسجّل بنسختها.
LAB_SYMS = ["XAUUSD", "EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD"]   # 6 (كانو 11: الذاكرة خلصت والبوت علّق 7/12)
VARIANTS = [("الأصلي", None, None, False), ("وقف 1× هدف 1×", 1.0, 1.0, False), ("وقف 1.5× هدف 2×", 1.5, 2.0, False),
            ("وقف 2× هدف 3×", 2.0, 3.0, False), ("هدف صغير (وقف 2× هدف 0.5×)", 2.0, 0.5, False), ("بالمقلوب", None, None, True)]
VSLOT = 3 * 3600
A_FIXED_T0 = 1796637000                                # من هون وطالع: A على فريماتو الأصلية (الكسر M1، دونشيان M30، الصياد M1)
LAB2_T0 = 1796616000
LAB_AT_ONCE = 4                                        # 🔬 المختبر: 8 استراتيجيات بنفس الوقت بالدور كل 3 ساعات (35 سوا كانو تقال عالسيرفر)


def lab_level():
    """🧯 درجة تخفيف المختبر (اللوحة بتكتبها من ذاكرة/حمل السيرفر): 0 عادي … 3 المختبر واقف. بتأثّر على B بس."""
    if not ACCT2:
        return 0
    if time.time() - _LV[0] > 20:
        _LV[0] = time.time()
        try:
            _LV[1] = int(_j(os.path.join(DK, "lab_level.json"), {}).get("level") or 0)
        except Exception:
            pass
    return _LV[1]


_LV = [0.0, 0]


def lab_syms():
    return LAB_SYMS[: {0: 6, 1: 3, 2: 1}.get(lab_level(), 0)]


def lab_on(keys, ts=None):
    """الاستراتيجيات الشغّالة بالمختبر هلق: الكسر ودونشيان دايماً (اختراعك صار بوت لحالو hilo_bot) + 8 بالدور (كل 3 ساعات المجموعة يلي بعدها)."""
    ts = time.time() if ts is None else ts
    per = {0: LAB_AT_ONCE, 1: 2, 2: 1}.get(lab_level(), 0)
    if per == 0:                                          # 🧯 درجة 3: المختبر واقف، بس الكسر ودونشيان
        return [k for k in keys if k in ("straddle", "donch")]
    ks = sorted(k for k in keys if k not in ("straddle", "donch", "hilo"))   # hilo: صار بوت لحالو (hilo_bot)
    if not ks:
        return [k for k in keys if k in ("straddle", "donch")]
    n = max(1, (len(ks) + per - 1) // per)
    i = int(ts // VSLOT) % n
    return [k for k in keys if k in ("straddle", "donch")] + ks[i * per:(i + 1) * per]                                   # 7/12/2026 04:00 UTC: بداية النسخ (قبلها كلشي «الأصلي»)


def variant(bot, ts=None, acct2=None):
    """رقم النسخة (VARIANTS) يلي البوت شغّال عليها بـ B بهالوقت. A دايماً 0 (الأصلي)."""
    ts = time.time() if ts is None else ts
    if not (ACCT2 if acct2 is None else acct2) or ts < LAB2_T0 or bot in ("hunter", "mimic", "news", "A", "B"):
        return 0
    return (int(ts // VSLOT) + sum(map(ord, str(bot)))) % len(VARIANTS)
LAB_T0 = 1796610600                                    # 7/12/2026 02:30 UTC: بداية المختبر — قبلها كل البوتات كانت عالفريم الافتراضي
OFF = {"A": 0, "B": 2, "donch": 1, "news": 0}          # كل بوت بيبلّش من فريم غير ← بنفس الساعتين في فريمات مختلفة شغّالة
NAME = {"الكسر أ": "A", "الكسر ب": "B", "دونشيان": "donch", "الأخبار": "news", "الصياد": "hunter", "التلميذ": "mimic", "اختراعك": "hilo_u"}
NAME_AR = {v: k for k, v in NAME.items()}
TF_AR = {1: "دقيقة", 5: "5 دقايق", 15: "ربع ساعة", 30: "نص ساعة", 60: "ساعة"}


def _j(p, d):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


_C = {"t": 0.0, "p": {}}


# 🗑️ 10/12/2026 (صاحب البوت: «احدف المختبر كلو من الكود ليخف الحمل ونهائياً ماعد يفصل البوت»): المختبر (promote.py) انحذف.
# ما عاد في حساب لحظي ولا ضرب اللوت ×3 بعد كل ربحة (كان سبب لوت 0.12–0.13 وصفقة −37.68$) ولا منع ساعات ولا بوابات.
# الاستراتيجيات يلي ثبتت ربحها بسجل 9–10/12 صارت ثابتة هون (ibs و round انشالوا: خاسرين). كل شي تاني بيرجع للافتراضي.
STATIC_PICK = {"a1_pick": {
    "A": {"tf": 15, "syms": ["XAUUSD"]},
    "stoch": {"tf": 1, "syms": ["XAUUSD"]},
    "donch": {"tf": 5, "syms": ["XAUUSD"]},
}}   # 10/12 صاحب البوت: «الدهب لحالو… ما في شي تاني عم يربح» ← ذهب بس (rsi2/heikin/دونشيان فوركس ≈ صفر: +2.3$ مجموعهن بـ 21 ساعة)


def promote():
    return STATIC_PICK


def rot_tf(bot, ts):
    L = ROT.get(bot, None if bot in ("hunter", "mimic") else TFS)     # أي استراتيجية تانية بالمختبر: كل الفريمات
    if not L:
        return DEFAULT.get(bot, 1)
    return L[(int(ts // SLOT_S) + OFF.get(bot, 0)) % len(L)]


def tf(bot, ts=None, acct2=None):
    """الفريم (بالدقايق) يلي لازم يشتغل عليه البوت. B: بالدور. A: أحسن فريم من المختبر وإلا الافتراضي."""
    ts = time.time() if ts is None else ts
    a2 = ACCT2 if acct2 is None else acct2
    if a2:
        return rot_tf(bot, ts) if ts >= LAB_T0 else DEFAULT.get(bot, 1)
    if ts >= A_BEST_T0:                                   # 🔍 9/12: الاستراتيجيات المختارة بالحساب الأول على فريمها الرابح بالمختبر
        pk = a1_pick(bot)
        if pk:
            return pk["tf"]
        if bot == "A":
            return a_best_tf()
    if ts >= A_FIXED_T0:                                  # طلب صاحب البوت: A رجع متل ما كان يربح ← فريماتو الأصلية دايماً
        return DEFAULT.get(bot, 1)
    hist = promote().get("tf_hist", [])                   # [[وقت، بوت، فريم]] أو [[وقت، بوت، فريم، ساعة]] ← نعرف فريم صفقة قديمة كمان
    h = int(((ts + 3 * 3600) % 86400) // 3600)
    cur = DEFAULT.get(bot, 1)
    for e in hist:
        if e[1] == bot and e[0] <= ts and (len(e) < 4 or e[3] == h):
            cur = e[2]
    return cur


A_BEST_T0 = 1796783000     # 9/12/2026 ~02:30 UTC: من هون الكسر أ بالحساب الأول بيمشي عالفريم الرابح من المختبر
_AB = {"t": 0.0, "tf": 15}


def a_best_tf():
    """🔍 9/12 (صاحب البوت: «ليش الكسر أ بالتاني بيربح وبالأول بيخسر؟»): بالمختبر (الحساب التاني، 14 يوم) الكسر أ على M1: 67 صفقة
    عامل ربح 0.89 (خسران)، M5: 1.31، M15: 14 صفقة نجاح 93% عامل ربح 10.9. والحساب الأول كان مثبّت على M1.
    هلق: أحسن فريم بالمختبر (≥10 صفقات، عامل ربح ≥1.3)، وإذا ما في داتا كافية: M15."""
    if time.time() - _AB["t"] > 120:
        _AB["t"] = time.time()
        lt = promote().get("lab_tf") or {}
        c = [(v.get("pf", 0), int(k.split("|")[1])) for k, v in lt.items() if k.startswith("A|") and v.get("n", 0) >= 10 and v.get("pf", 0) >= 1.3]
        _AB["tf"] = max(c)[1] if c else 15
    return _AB["tf"]


LOTX_T0 = 1796786400       # 9/12/2026 ~03:20 UTC: من هون بلّش العدّ
LOTX_MAX = 3               # أعلى درجة: ×27 (0.01 ← 0.03 ← 0.09 ← 0.27) — والخسارة بالصفقة بتضل تحت حد الحساب (cap)


def lot_mult(bot):
    """📈 9/12 (صاحب البوت: «كل ما ربحت استراتيجية صفقة عطيها 3 أضعاف اللوت كل مرة، وإذا خسرت مرتين نزّلها»):
    كل ربح ← درجة لفوق (×3)، كل خسارتين ورا بعض ← درجة لتحت. promote.decide بيحسبها من صفقات كل حساب لحالو."""
    try:
        k = int(((promote().get("lotx") or {}).get("2" if ACCT2 else "1") or {}).get(bot, {}).get("k", 0))
    except Exception:
        k = 0
    return 3 ** max(0, min(LOTX_MAX, k))


def a1_pick(bot):
    """🏆 9/12 (صاحب البوت: «هدول حطّهن بأول حساب»): الاستراتيجيات يلي بالمختبر (14 يوم) إلها فريم فيه ≥10 صفقات، نجاح ≥63%
    وعامل ربح ≥1.3 ← بتشتغل بالحساب الأول على هالفريم (promote.decide ← a1_pick). {tf, syms, n, wr, pf} أو None."""
    if ACCT2:
        return None
    return (promote().get("a1_pick") or {}).get(bot)


def blocked(bot, sym, ts=None):
    """⛔ بالحسابين: الحالة (بوت × عملة × فريم × ساعة دمشق) غلطت 3 مرات ← ممنوعة لحد ما يخلص وقت المنع (promote.py)."""
    if not ACCT2 and bot == "A":                          # 🔍 9/12: ساعات (دمشق) يلي الكسر أ ثبت فيها خسران بالمختبر (≥10 صفقات، عامل ربح <0.8): الساعة 7 (36 صفقة، 8% نجاح)، 9، 10
        hh = int((((time.time() if ts is None else ts) + 3 * 3600) % 86400) // 3600)
        v = (promote().get("lab_hour") or {}).get(f"A|h{hh}")
        if v and v.get("n", 0) >= 10 and v.get("pf", 9) < 0.8:
            return True
    if not ACCT2 and (promote().get("a1_gate") or {}).get(bot, {}).get("on") is False:
        return True                                       # 🔁 9/12: البوت عم يخسر بالحساب التاني ← بالحساب الأول ما بيفوت لحد ما يرجع يربح هونيك
    if ACCT2 and bot in ("hunter", "news", "mimic") and lab_level() >= 3:   # 🧯 السيرفر تعبان: بوتات B الزيادة ما بتفتح جديد (A ما بينلمس)
        return True
    if bot == "mimic":                                    # التلميذ: الغلطة = الحالة يلي فات فيها (mimic_bot.model)، مو الساعة
        return False
    p = promote()
    ts = time.time() if ts is None else ts
    h = int(((ts + 3 * 3600) % 86400) // 3600)
    if NO_LOSS_STOP:                                      # 7/12: «لا توقف شي حتى لو خسر، عم يتعلّم من الخسارة» ← الغلطات بتنسجّل بس
        return False
    k = f"{bot}|{sym}|{tf(bot, ts)}|h{h}"
    rec = (p.get("strikes") or {}).get(k)
    if rec and rec.get("until", 0) > ts:
        return True
    if not ACCT2 and k in (p.get("deny") or {}):           # 🎯 وضع الـ65% بـ A: التركيبة يلي ثبتت (≥10 صفقات) إنها تحت 65% أو خسرانة ← لأ
        return True                                       # (يلي لسا ما إلها داتا بيفوت فيها عادي — كان A واقف كلياً ناطر الداتا)
    return False


_E = {"t": 0.0, "e": 0.0}


def ep_t():
    """🔄 بداية العدّ لهالحساب (epoch.json من اللوحة). البوتات بتصفّر عدّادات ربح/خسارة اليوم لما يتغيّر."""
    if time.time() - _E["t"] > 30:
        _E["t"] = time.time()
        try:
            _E["e"] = float(_j(EPOCH, {}).get("t") or 0.0)
        except Exception:
            pass
    return _E["e"]


# ===== ✂️ حد القص (طلب صاحب البوت 7/12/2026: «شوف أعمق نزلة للرابحة، وزيد عليها 2$ بس، ويلي أكتر خسران ← سكّرو») =====
# لكل بوت × (دهب/غيرو): أعمق نزلة (mae) لصفقة رابحة لكل 0.01 لوت من سجل الحسابين. بينطبّق بس إذا ≥ 5 رابحات
# والحساب على الصفقات القديمة قال إنو القص بيزيد الربح. الحد للصفقة = أعمق نزلة × (اللوت ÷ 0.01) + 2$.
CUT_EXTRA = 2.0
MAX_LOSS_AA = 15.0         # 9/12 صاحب البوت (خيار أ): الكسر أ (AA) بالحساب الأول حدّو 15$ متل الحساب التاني، لأن ستوب M15 أعرض
MAX_LOSS_A = 8.0           # طلب صاحب البوت 7/12: «أقل من 2$ بالصفقة، أوعك تخسر أكتر» ← حساب A: ولا صفقة بتخسر أكتر من 2$
MAX_LOSS_WHO = {"الكسر ب": 15.0}   # 10/12: رجع 15$ (كان 40$ ← صفقة −37.68$ بلوت 0.12) — الباقي لحدّو القديم (8$)
MAX_LOSS_BOT = {"A": 15.0, "B": 15.0}   # 9/12 صاحب البوت: «رفّع لوت الكسر ب بـ A» (0.02←0.03): حدّو 12$ بدل 8$
CUT_EXTRA_BY = {"التلميذ": 1.0}   # طلب صاحب البوت 7/12: التلميذ +1$ بس فوق أعمق نزلة لرابحاتو
REPEAT_WIN = True          # طلب صاحب البوت 7/12: «خلّي يضل يتكرّر الرابح» — بلا وقفة بعد الربح، والصياد بيكمّل بعد الربح
NO_LOSS_STOP = True        # طلب صاحب البوت 7/12: ولا بوت بيوقف بسبب خسارة (3 غلطات/تحت 65%/وقفات بعد الخسارة) — بس بيتسجّل للتعلّم
_CT = {"t": 0.0, "c": {}}


def cut_table():
    if time.time() - _CT["t"] < 300:
        return _CT["c"]
    _CT["t"] = time.time()
    rows = []
    for p in (os.path.join(DK, "journal.json"), os.path.join(DK, "acct2", "journal.json")):
        for x in _j(p, []):
            if x.get("who") in (None, "يدوي") or x.get("err") or not x.get("lot") or x.get("mae") is None:
                continue
            k = f"{x['who']}|{'XAU' if str(x.get('sym', '')).startswith('XAU') else 'FX'}"
            n = float(x["lot"]) / 0.01
            rows.append((k, float(x["pl"]) / n, float(x["mae"]) / n, n))
    out = {}
    for k in {r[0] for r in rows}:
        xs = [r for r in rows if r[0] == k]
        W = [r for r in xs if r[1] > 0]
        if len(W) < 5:
            continue
        thr = -min(r[2] for r in W)                       # أعمق نزلة لرابحة (لكل 0.01 لوت)
        ex = CUT_EXTRA_BY.get(k.split("|")[0], CUT_EXTRA)
        cut = lambda r: -(thr + ex / r[3]) if r[2] <= -(thr + ex / r[3]) else r[1]
        real, sim = sum(r[1] for r in xs), sum(cut(r) for r in xs)
        out[k] = dict(thr=round(thr, 2), extra=ex, n=len(xs), w=len(W), real=round(real, 2), sim=round(sim, 2), on=sim > real)
    _CT["c"] = out
    return out


def cut_usd(who, sym, lot):
    """الخسارة يلي بعدها منسكّر (بالدولار للصفقة)، أو None إذا ما في حد لهالبوت."""
    c = cut_table().get(f"{who}|{'XAU' if str(sym).startswith('XAU') else 'FX'}")
    v = c["thr"] * (float(lot) / 0.01) + c.get("extra", CUT_EXTRA) if (c and c.get("on")) else None
    if not ACCT2:                                         # A: سقف ثابت 2$ مهما كان
        _m = MAX_LOSS_WHO.get(who, MAX_LOSS_A)
        v = _m if v is None else min(v, _m)
    return v


_B = {"t": 0.0, "b": None}


def cap(usd, mt5=None, pct_override=None, bot=None):
    """أقصى خسارة للصفقة = الأصغر بين رقم البوت ونسبة من الرصيد الحالي (size.json risk_pct، افتراضي A 3% و B 1%)."""
    try:
        if mt5 is not None and time.time() - _B["t"] > 30:
            a = mt5.account_info()
            if a is not None:
                _B["t"], _B["b"] = time.time(), float(a.balance)
        if time.time() - _B.get("pt", 0) > 30:
            _B["pt"], _B["pct"] = time.time(), float(_j(SIZE, {}).get("risk_pct", 1.0 if ACCT2 else 1.5))   # A: 1.5% (7/12: بـ 3% الكسر ب فتح 0.06 وخسر 13.86$)، B: 1%
        pct = _B["pct"] if pct_override is None else float(pct_override)
        if not ACCT2:                                     # A: أقصى خسارة للصفقة 8$ (9/12 صاحب البوت: «خلّي حد الخسارة 8$») — بلا نسبة الرصيد
            return max(0.5, min(float(usd), MAX_LOSS_BOT.get(bot, MAX_LOSS_A)))   # 9/12: AA حدّو 15$ متل الحساب التاني
        if _B["b"] and pct > 0:
            return max(0.5, min(float(usd), _B["b"] * pct / 100.0))
    except Exception:
        pass
    return float(usd)
