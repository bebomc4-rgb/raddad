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
ROT = {"A": TFS, "B": TFS, "donch": TFS, "news": [1, 5, 15]}   # الصياد والتلميذ مبنيين عالدقيقة (نطاق اليوم / مقارنة بصفقاتك) ← ما بيدوروا
SLOT_S = 2 * 3600
# 🔬 المختبر الكبير بـ B (طلب صاحب البوت 7/12/2026: «جرّب أشهر الاستراتيجيات واخترع، 24 ساعة، داتا ضخمة»):
#   كل استراتيجيات strategies.py شغّالة بـ B على أشهر الرموز، كل وحدة بتدور على الفريمات (كل ساعتين) وعلى «نسخ» (كل 3 ساعات):
#   الوقف والهدف بأشكال مختلفة، أو الإشارة بالمقلوب ← تركيبات جديدة = استراتيجيات «مخترعة»، وكل صفقة بتنسجّل بنسختها.
LAB_SYMS = ["XAUUSD", "XAGUSD", "EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD", "GBPJPY", "EURJPY"]
VARIANTS = [("الأصلي", None, None, False), ("وقف 1× هدف 1×", 1.0, 1.0, False), ("وقف 1.5× هدف 2×", 1.5, 2.0, False),
            ("وقف 2× هدف 3×", 2.0, 3.0, False), ("هدف صغير (وقف 2× هدف 0.5×)", 2.0, 0.5, False), ("بالمقلوب", None, None, True)]
VSLOT = 3 * 3600
A_FIXED_T0 = 1796637000                                # من هون وطالع: A على فريماتو الأصلية (الكسر M1، دونشيان M30، الصياد M1)
LAB2_T0 = 1796616000
LAB_AT_ONCE = 8                                        # 🔬 المختبر: 8 استراتيجيات بنفس الوقت بالدور كل 3 ساعات (35 سوا كانو تقال عالسيرفر)


def lab_on(keys, ts=None):
    """الاستراتيجيات الشغّالة بالمختبر هلق: الكسر ودونشيان دايماً + 8 بالدور (كل 3 ساعات المجموعة يلي بعدها)."""
    ts = time.time() if ts is None else ts
    ks = sorted(k for k in keys if k not in ("straddle", "donch"))
    if not ks:
        return [k for k in keys if k in ("straddle", "donch")]
    n = max(1, (len(ks) + LAB_AT_ONCE - 1) // LAB_AT_ONCE)
    i = int(ts // VSLOT) % n
    return [k for k in keys if k in ("straddle", "donch")] + ks[i * LAB_AT_ONCE:(i + 1) * LAB_AT_ONCE]                                   # 7/12/2026 04:00 UTC: بداية النسخ (قبلها كلشي «الأصلي»)


def variant(bot, ts=None, acct2=None):
    """رقم النسخة (VARIANTS) يلي البوت شغّال عليها بـ B بهالوقت. A دايماً 0 (الأصلي)."""
    ts = time.time() if ts is None else ts
    if not (ACCT2 if acct2 is None else acct2) or ts < LAB2_T0 or bot in ("hunter", "mimic", "news", "A", "B"):
        return 0
    return (int(ts // VSLOT) + sum(map(ord, str(bot)))) % len(VARIANTS)
LAB_T0 = 1796610600                                    # 7/12/2026 02:30 UTC: بداية المختبر — قبلها كل البوتات كانت عالفريم الافتراضي
OFF = {"A": 0, "B": 2, "donch": 1, "news": 0}          # كل بوت بيبلّش من فريم غير ← بنفس الساعتين في فريمات مختلفة شغّالة
NAME = {"الكسر أ": "A", "الكسر ب": "B", "دونشيان": "donch", "الأخبار": "news", "الصياد": "hunter", "التلميذ": "mimic"}
NAME_AR = {v: k for k, v in NAME.items()}
TF_AR = {1: "دقيقة", 5: "5 دقايق", 15: "ربع ساعة", 30: "نص ساعة", 60: "ساعة"}


def _j(p, d):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


_C = {"t": 0.0, "p": {}}


def promote():
    if time.time() - _C["t"] > 30:
        _C["t"], _C["p"] = time.time(), _j(PROMOTE, {})
    return _C["p"]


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
    if ts >= A_FIXED_T0:                                  # طلب صاحب البوت: A رجع متل ما كان يربح ← فريماتو الأصلية دايماً
        return DEFAULT.get(bot, 1)
    hist = promote().get("tf_hist", [])                   # [[وقت، بوت، فريم]] أو [[وقت، بوت، فريم، ساعة]] ← نعرف فريم صفقة قديمة كمان
    h = int(((ts + 3 * 3600) % 86400) // 3600)
    cur = DEFAULT.get(bot, 1)
    for e in hist:
        if e[1] == bot and e[0] <= ts and (len(e) < 4 or e[3] == h):
            cur = e[2]
    return cur


def blocked(bot, sym, ts=None):
    """⛔ بالحسابين: الحالة (بوت × عملة × فريم × ساعة دمشق) غلطت 3 مرات ← ممنوعة لحد ما يخلص وقت المنع (promote.py)."""
    if bot == "mimic":                                    # التلميذ: الغلطة = الحالة يلي فات فيها (mimic_bot.model)، مو الساعة
        return False
    p = promote()
    ts = time.time() if ts is None else ts
    h = int(((ts + 3 * 3600) % 86400) // 3600)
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


_B = {"t": 0.0, "b": None}


def cap(usd, mt5=None, pct_override=None):
    """أقصى خسارة للصفقة = الأصغر بين رقم البوت ونسبة من الرصيد الحالي (size.json risk_pct، افتراضي A 3% و B 1%)."""
    try:
        if mt5 is not None and time.time() - _B["t"] > 30:
            a = mt5.account_info()
            if a is not None:
                _B["t"], _B["b"] = time.time(), float(a.balance)
        if time.time() - _B.get("pt", 0) > 30:
            _B["pt"], _B["pct"] = time.time(), float(_j(SIZE, {}).get("risk_pct", 1.0 if ACCT2 else 3.0))   # A: 3% (طلب صاحب البوت)، B: 1%
        pct = _B["pct"] if pct_override is None else float(pct_override)
        if _B["b"] and pct > 0:
            return max(0.5, min(float(usd), _B["b"] * pct / 100.0))
    except Exception:
        pass
    return float(usd)
