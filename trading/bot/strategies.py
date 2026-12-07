# -*- coding: utf-8 -*-
"""🧩 20 استراتيجية تداول — دوال صافية بتاخد شموع وبترجّع إشارات. نفس الدوال للبوت الحي وللاختبار.

signals(key, ind) → مصفوفة اتجاهات لكل شمعة (+1 شراء، -1 بيع، 0 ولا شي) عند إغلاقها.
PARAMS[key] = (مضاعف الوقف بالـATR، نسبة الهدف للوقف). SYSTEMS[key] = (الاسم، أيقونة، الفريم بالدقايق، أقصى عدد شموع بالصفقة).
"""
import numpy as np

import kosyms

SYSTEMS = {
    "trend": ("تقاطع المتوسطات", "📈", 15, 48),
    "rsi": ("ارتداد RSI", "🔁", 15, 24),
    "boll": ("ارتداد بولينجر", "🎯", 15, 24),
    "donch": ("اختراق دونشيان", "🚀", 30, 48),
    "pull": ("سحب بالاتجاه", "↩️", 15, 32),
    "macd": ("زخم MACD", "⚡", 30, 48),
    "stoch": ("ستوكاستيك عكسي", "🌀", 15, 24),
    "adx": ("اتجاه قوي ADX", "💪", 30, 48),
    "super": ("سوبر ترند", "🦸", 30, 64),
    "kelt": ("اختراق كلتنر", "📦", 30, 48),
    "ichi": ("إيشيموكو", "☁️", 60, 48),
    "psar": ("بارابوليك SAR", "🔺", 30, 48),
    "cci": ("ارتداد CCI", "🎚️", 15, 24),
    "willr": ("وليامز %R مع الاتجاه", "🧭", 15, 24),
    "squeeze": ("انضغاط وانفجار", "🗜️", 30, 48),
    "inside": ("كسر الشمعة الداخلية", "🕯️", 60, 24),
    "engulf": ("الشمعة الابتلاعية", "🐍", 60, 24),
    "ribbon": ("شريط المتوسطات", "🎗️", 30, 64),
    "zscore": ("رجوع للمتوسط (Z)", "🧲", 15, 24),
    "heikin": ("هايكن آشي", "🟩", 60, 32),
    "trail": ("شمعة قوية + وقف بيلحق", "🪝", 15, 96),
    "straddle": ("كسر من الجهتين (Buy/Sell Stop)", "🎣", 15, 64),
    "golden": ("تقاطع 50/200 (ذهبي/موت)", "🏅", 60, 96),
    "ema200": ("السعر بيعبر EMA200", "📏", 60, 96),
    # ===== مختبر الأفكار الجديدة (كلهن على شموع 15 دقيقة، والخسران بينشال) =====
    "asia": ("كسر رينج آسيا عافتتاح لندن", "🌏", 15, 32),
    "orb": ("كسر أول ربع ساعة بنيويورك", "🗽", 15, 32),
    "pdhl": ("كسر قمة/قاع امبارح", "📅", 15, 48),
    "round": ("كسر الأرقام الدايرية", "⭕", 15, 32),
    "retest": ("رجعة بعد الكسر", "🔂", 15, 32),
    "mtf": ("كسر مع تأكيد الفريم الأكبر", "🔭", 15, 48),
    "vol": ("كسر بحجم تداول عالي", "📊", 15, 32),
    "auto": ("🧠 الذكي: بيختار الاستراتيجية حسب حالة السوق", "🧠", 15, 48),
    # ===== من النت (Larry Connors وغيرو): ارتداد مع الترند الكبير — الباك تيست والحي بيقرّروا =====
    "rsi2": ("RSI(2) تبع Connors", "2️⃣", 60, 24),
    "ibs": ("قوة الإغلاق IBS", "📍", 60, 24),
    "dbl7": ("Double 7s تبع Connors", "7️⃣", 60, 48),
    # ===== فكرة صاحب البوت (7/12/2026): متوسط القمم ومتوسط القيعان عالدقيقة — تحت بيشتري، فوق ببيع =====
    "hilo": ("↕️ قناة متوسط القمم والقيعان (فكرتك)", "↕️", 1, 30),
}
ORDER = tuple(SYSTEMS)
BASE20 = ORDER[:20]                       # أرقام magic القديمة محجوزة لأول 20
NEW_KEYS = ORDER[20:]                     # الجداد: 88000 + رقم×400 + العملة
PARAMS = {
    "trend": (1.5, 2.0), "rsi": (1.5, 1.2), "boll": (1.5, 1.0), "donch": (2.0, 3.0), "pull": (1.5, 1.5),
    "macd": (1.8, 2.0), "stoch": (1.5, 1.2), "adx": (2.0, 2.0), "super": (2.5, 2.5), "kelt": (2.0, 2.0),
    "ichi": (2.0, 2.0), "psar": (2.0, 2.0), "cci": (1.5, 1.2), "willr": (1.5, 1.5), "squeeze": (2.0, 2.0),
    "inside": (1.5, 2.0), "engulf": (1.5, 1.5), "ribbon": (2.0, 2.5), "zscore": (1.5, 1.0), "heikin": (2.0, 2.0),
    "trail": (1.0, 20.0), "straddle": (1.0, 20.0), "golden": (2.0, 3.0), "ema200": (2.0, 2.5),
    "asia": (1.5, 2.0), "orb": (1.5, 2.0), "pdhl": (1.5, 2.0), "round": (1.5, 1.5), "retest": (1.5, 2.0),
    "mtf": (2.0, 2.0), "vol": (1.5, 2.0), "auto": (1.5, 1.5),
    "rsi2": (2.5, 1.0), "ibs": (2.5, 1.0), "dbl7": (2.5, 1.2), "hilo": (1.0, 1.0)}
PARAMS = {k: (v[0], 1.0 if k not in ("trail", "straddle") else v[1]) for k, v in PARAMS.items()}   # تجربة: الهدف = قد الوقف (1:1) بكل الاستراتيجيات
SYMBOLS = kosyms.load()                 # كل الرموز (القدام + يلي ضفتن بـ Market Watch)، بترتيب ثابت
OLD_ORDER = ("trend", "rsi", "boll", "donch", "pull", "macd")             # لأرقام الـmagic القديمة
OLD_SYMBOLS = ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "EURJPY", "AUDUSD"]
MIN_BARS = 260
# قفل الربح (نفس الصياد): كل ما علي الربح بيقفل نسبة أكبر من أعلى ربح وصلو. (من كم R، نسبة المقفول)
LOCK_TIERS = ((0.8, 0.90), (0.5, 0.85), (0.3, 0.80), (0.2, 0.60))   # القفل بيبلّش من 0.2 (بيحفظ 60%)
LOCK_MIN_R = 0.05


LOCK_TIERS_WIDE = ((3.0, 0.80), (2.0, 0.70), (1.5, 0.60), (1.0, 0.50))   # حسب السجل: الربح كان يتسكّر قبل 1R ← هلق بيبلّش بعد 1R


def keep_frac(peak, dd, wide=False):
    for r, k in (LOCK_TIERS_WIDE if wide else LOCK_TIERS):
        if peak >= r * dd:
            return k
    return 0.0


def magic_of(key, sym):
    """78000 + رقم الاستراتيجية×100 + رقم العملة (لكل استراتيجية وعملة رقم خاص، لنعرف مين ربح ومين خسر)."""
    reg = kosyms.load()
    i = reg.index(sym) if sym in reg else 399
    if key in NEW_KEYS:
        j = NEW_KEYS.index(key)
        if j < 4:
            return 88000 + j * 400 + i
        return 80000 + (j - 4) * 400 + 200 + i                # الجداد بعد ema200: بالخانات الفاضية (200–399) جوّا نطاق KO
    k = BASE20.index(key)
    return 78000 + k * 100 + i if i < 99 else 80000 + k * 400 + i       # أول 99 رمز بالأرقام القديمة


def magic_inv(key, sym):
    """النسخة المعكوسة (بيع بدل شراء) للمختبر: خانات 340–399 جوّا نطاق KO (بس لأول 30 رمز)."""
    reg = kosyms.load()
    i = reg.index(sym) if sym in reg else 29
    idx = ORDER.index(key)
    return 80000 + (idx % 20) * 400 + 340 + (idx // 20) * 30 + min(i, 29)


def decode_magic(m):
    """بيرجّع (استراتيجية، عملة) من رقم الـmagic، الجديد أو القديم."""
    if 88000 <= m < 88000 + 400 * len(NEW_KEYS):
        k, s = divmod(m - 88000, 400)
        reg = kosyms.load()
        return NEW_KEYS[k], (reg[s] if s < len(reg) else "?")
    if 78000 <= m < 78000 + 100 * len(BASE20):
        k, s = divmod(m - 78000, 100)
        reg = kosyms.load()
        return ORDER[k], (reg[s] if s < len(reg) else "?")
    if 80000 <= m < 80000 + 400 * len(BASE20):
        k, s = divmod(m - 80000, 400)
        reg = kosyms.load()
        if s >= 340:                                          # معكوسة
            idx = k + 20 * ((s - 340) // 30)
            return (ORDER[idx] if idx < len(ORDER) else None), (reg[(s - 340) % 30] if (s - 340) % 30 < len(reg) else "?")
        if s >= 200:
            j = 4 + k
            return (NEW_KEYS[j] if j < len(NEW_KEYS) else None), (reg[s - 200] if s - 200 < len(reg) else "?")
        return ORDER[k], (reg[s] if s < len(reg) else "?")
    if 77200 <= m < 77260:
        k, s = divmod(m - 77200, 10)
        if k < len(OLD_ORDER):
            return OLD_ORDER[k], (OLD_SYMBOLS[s] if s < len(OLD_SYMBOLS) else "?")
    return None, None


# ======================= مؤشرات =======================
def ema(x, n):
    a = 2.0 / (n + 1)
    out = np.empty(len(x))
    out[0] = x[0]
    for i in range(1, len(x)):
        out[i] = a * x[i] + (1 - a) * out[i - 1]
    return out


def sma(x, n):
    out = np.full(len(x), np.nan)
    cs = np.cumsum(np.insert(np.asarray(x, float), 0, 0.0))
    out[n - 1:] = (cs[n:] - cs[:-n]) / n
    return out


def rolling_std(x, n):
    m = sma(x, n)
    m2 = sma(np.asarray(x, float) ** 2, n)
    return np.sqrt(np.maximum(m2 - m * m, 0.0))


def rolling_max(x, n):
    out = np.full(len(x), np.nan)
    if len(x) >= n:
        w = np.lib.stride_tricks.sliding_window_view(x, n)
        out[n - 1:] = w.max(axis=1)
    return out


def rolling_min(x, n):
    out = np.full(len(x), np.nan)
    if len(x) >= n:
        w = np.lib.stride_tricks.sliding_window_view(x, n)
        out[n - 1:] = w.min(axis=1)
    return out


def shift(x, k=1):
    out = np.full(len(x), np.nan)
    out[k:] = x[:-k]
    return out


def rsi(c, n=14):
    d = np.diff(c, prepend=c[0])
    up, dn = np.where(d > 0, d, 0.0), np.where(d < 0, -d, 0.0)
    au, ad = ema(up, 2 * n - 1), ema(dn, 2 * n - 1)
    return 100 - 100 / (1 + au / np.maximum(ad, 1e-12))


def atr(h, l, c, n=14):
    pc = shift(c)
    pc[0] = c[0]
    tr = np.maximum(h - l, np.maximum(abs(h - pc), abs(l - pc)))
    return ema(tr, 2 * n - 1), tr


def supertrend(h, l, c, a, mult=3.0):
    mid = (h + l) / 2
    ub, lb = mid + mult * a, mid - mult * a
    d = np.ones(len(c))
    fu, fl = ub.copy(), lb.copy()
    for i in range(1, len(c)):
        fu[i] = ub[i] if (ub[i] < fu[i - 1] or c[i - 1] > fu[i - 1]) else fu[i - 1]
        fl[i] = lb[i] if (lb[i] > fl[i - 1] or c[i - 1] < fl[i - 1]) else fl[i - 1]
        d[i] = 1 if c[i] > fu[i - 1] else (-1 if c[i] < fl[i - 1] else d[i - 1])
    return d


def psar(h, l, step=0.02, mx=0.2):
    n = len(h)
    d = np.ones(n)
    sar, ep, af, up = l[0], h[0], step, True
    for i in range(1, n):
        sar = sar + af * (ep - sar)
        if up:
            sar = min(sar, l[i - 1], l[i - 2] if i > 1 else l[i - 1])
            if l[i] < sar:
                up, sar, ep, af = False, ep, l[i], step
            elif h[i] > ep:
                ep, af = h[i], min(mx, af + step)
        else:
            sar = max(sar, h[i - 1], h[i - 2] if i > 1 else h[i - 1])
            if h[i] > sar:
                up, sar, ep, af = True, ep, h[i], step
            elif l[i] < ep:
                ep, af = l[i], min(mx, af + step)
        d[i] = 1 if up else -1
    return d


def prepare(o, h, l, c, t=None, v=None):
    """بيحسب كل المؤشرات مرة وحدة. t = وقت الشمعة (سيرفر)، v = حجم التداول (للاستراتيجيات الجديدة)."""
    o, h, l, c = (np.asarray(x, float) for x in (o, h, l, c))
    a, tr = atr(h, l, c)
    ind = dict(o=o, h=h, l=l, c=c, atr=a)
    ind["t"] = None if t is None else np.asarray(t, np.int64)
    ind["v"] = None if v is None else np.asarray(v, float)
    for n in (8, 20, 21, 50, 55, 200):
        ind[f"e{n}"] = ema(c, n)
    ind["rsi14"], ind["rsi5"] = rsi(c, 14), rsi(c, 5)
    m20, sd20 = sma(c, 20), rolling_std(c, 20)
    ind["bm"], ind["bu"], ind["bl"] = m20, m20 + 2.2 * sd20, m20 - 2.2 * sd20
    ind["bu2"], ind["bl2"] = m20 + 2.0 * sd20, m20 - 2.0 * sd20
    ind["hh"], ind["ll"] = shift(rolling_max(h, 20)), shift(rolling_min(l, 20))
    macd = ema(c, 12) - ema(c, 26)
    ind["macd"], ind["hist"] = macd, macd - ema(macd, 9)
    hh14, ll14 = rolling_max(h, 14), rolling_min(l, 14)
    k = 100 * (c - ll14) / np.maximum(hh14 - ll14, 1e-12)
    ind["sk"] = sma(np.nan_to_num(k, nan=50.0), 3)
    ind["sd"] = sma(np.nan_to_num(ind["sk"], nan=50.0), 3)
    ind["willr"] = -100 * (hh14 - c) / np.maximum(hh14 - ll14, 1e-12)
    # ADX
    upm, dnm = h - shift(h), shift(l) - l
    pdm = np.where((upm > dnm) & (upm > 0), upm, 0.0)
    ndm = np.where((dnm > upm) & (dnm > 0), dnm, 0.0)
    trs = ema(np.nan_to_num(tr), 27)
    pdi = 100 * ema(np.nan_to_num(pdm), 27) / np.maximum(trs, 1e-12)
    ndi = 100 * ema(np.nan_to_num(ndm), 27) / np.maximum(trs, 1e-12)
    dx = 100 * abs(pdi - ndi) / np.maximum(pdi + ndi, 1e-12)
    ind["pdi"], ind["ndi"], ind["adx"] = pdi, ndi, ema(dx, 27)
    ind["st"] = supertrend(h, l, c, ema(tr, 19))
    ind["kel_u"], ind["kel_l"] = ind["e20"] + 2.0 * a, ind["e20"] - 2.0 * a
    ind["kel_u15"], ind["kel_l15"] = ind["e20"] + 1.5 * a, ind["e20"] - 1.5 * a
    # إيشيموكو
    ten = (rolling_max(h, 9) + rolling_min(l, 9)) / 2
    kij = (rolling_max(h, 26) + rolling_min(l, 26)) / 2
    sa = shift((ten + kij) / 2, 26)
    sb = shift((rolling_max(h, 52) + rolling_min(l, 52)) / 2, 26)
    ind["ten"], ind["kij"], ind["cloud_hi"], ind["cloud_lo"] = ten, kij, np.fmax(sa, sb), np.fmin(sa, sb)
    ind["psar"] = psar(h, l)
    tp_ = (h + l + c) / 3
    md = sma(np.nan_to_num(np.abs(tp_ - sma(tp_, 20)), nan=0.0), 20)
    ind["cci"] = (tp_ - sma(tp_, 20)) / np.maximum(0.015 * md, 1e-12)
    m50, s50 = sma(c, 50), rolling_std(c, 50)
    ind["z"] = (c - m50) / np.maximum(s50, 1e-12)
    # هايكن آشي
    hc = (o + h + l + c) / 4
    ho = np.empty(len(c))
    ho[0] = (o[0] + c[0]) / 2
    for i in range(1, len(c)):
        ho[i] = (ho[i - 1] + hc[i - 1]) / 2
    ind["ha"] = np.sign(hc - ho)
    return ind


def _cross_up(a, b):
    return (shift(a) <= shift(b)) & (a > b)


def _cross_dn(a, b):
    return (shift(a) >= shift(b)) & (a < b)


def _lvl_up(x, v):
    return (shift(x) < v) & (x >= v)


def _lvl_dn(x, v):
    return (shift(x) > v) & (x <= v)


def signals(key, ind):
    """مصفوفة إشارات لكل الشموع."""
    c, o, h, l = ind["c"], ind["o"], ind["h"], ind["l"]
    up200, dn200 = c > ind["e200"], c < ind["e200"]
    B, S = np.zeros(len(c), bool), np.zeros(len(c), bool)
    with np.errstate(invalid="ignore"):
        if key == "trend":
            B, S = _cross_up(ind["e20"], ind["e50"]) & up200, _cross_dn(ind["e20"], ind["e50"]) & dn200
        elif key == "rsi":
            B, S = _lvl_up(ind["rsi14"], 25), _lvl_dn(ind["rsi14"], 75)
        elif key == "hilo":                                  # ↕️ فكرة صاحب البوت: قناة متوسط القمم (20) ومتوسط القيعان (20)
            mh, ml = sma(h, 20), sma(l, 20)
            B = (shift(c) <= shift(ml)) & (c > ml)           # نزل تحت متوسط القيعان ورجع طلع ← شراء
            S = (shift(c) >= shift(mh)) & (c < mh)           # طلع فوق متوسط القمم ورجع نزل ← بيع
        elif key == "boll":
            B = (shift(c) < shift(ind["bl"])) & (c > ind["bl"])
            S = (shift(c) > shift(ind["bu"])) & (c < ind["bu"])
        elif key == "donch":
            B, S = (c > ind["hh"]) & up200, (c < ind["ll"]) & dn200
        elif key == "pull":
            B = (ind["e50"] > ind["e200"]) & up200 & _lvl_up(ind["rsi5"], 25)
            S = (ind["e50"] < ind["e200"]) & dn200 & _lvl_dn(ind["rsi5"], 75)
        elif key == "macd":
            hs = ind["hist"]
            B = (shift(hs) <= 0) & (hs > 0) & (ind["macd"] < 0) & up200
            S = (shift(hs) >= 0) & (hs < 0) & (ind["macd"] > 0) & dn200
        elif key == "stoch":
            B = _cross_up(ind["sk"], ind["sd"]) & (ind["sk"] < 20)
            S = _cross_dn(ind["sk"], ind["sd"]) & (ind["sk"] > 80)
        elif key == "adx":
            strong = ind["adx"] > 25
            B, S = _cross_up(ind["pdi"], ind["ndi"]) & strong, _cross_up(ind["ndi"], ind["pdi"]) & strong
        elif key == "super":
            st = ind["st"]
            B, S = (shift(st) < 0) & (st > 0), (shift(st) > 0) & (st < 0)
        elif key == "kelt":
            B = (shift(c) <= shift(ind["kel_u"])) & (c > ind["kel_u"]) & up200
            S = (shift(c) >= shift(ind["kel_l"])) & (c < ind["kel_l"]) & dn200
        elif key == "ichi":
            B = _cross_up(ind["ten"], ind["kij"]) & (c > ind["cloud_hi"])
            S = _cross_dn(ind["ten"], ind["kij"]) & (c < ind["cloud_lo"])
        elif key == "psar":
            ps = ind["psar"]
            B, S = (shift(ps) < 0) & (ps > 0) & up200, (shift(ps) > 0) & (ps < 0) & dn200
        elif key == "cci":
            B, S = _lvl_up(ind["cci"], -100), _lvl_dn(ind["cci"], 100)
        elif key == "willr":
            B, S = _lvl_up(ind["willr"], -80) & up200, _lvl_dn(ind["willr"], -20) & dn200
        elif key == "squeeze":
            sq = (ind["bu2"] < ind["kel_u15"]) & (ind["bl2"] > ind["kel_l15"])
            was = np.zeros(len(c), bool)
            for k in range(1, 6):
                was |= np.r_[np.zeros(k, bool), sq[:-k]]
            B, S = was & ~sq & (c > ind["bu2"]), was & ~sq & (c < ind["bl2"])
        elif key == "inside":
            ins = (shift(h) < shift(h, 2)) & (shift(l) > shift(l, 2))
            B, S = ins & (c > shift(h, 2)), ins & (c < shift(l, 2))
        elif key == "engulf":
            po, pc = shift(o), shift(c)
            B = (pc < po) & (c > o) & (o <= pc) & (c >= po) & (ind["rsi14"] < 45)
            S = (pc > po) & (c < o) & (o >= pc) & (c <= po) & (ind["rsi14"] > 55)
        elif key == "ribbon":
            al_up = (ind["e8"] > ind["e21"]) & (ind["e21"] > ind["e55"])
            al_dn = (ind["e8"] < ind["e21"]) & (ind["e21"] < ind["e55"])
            B, S = al_up & ~np.r_[False, al_up[:-1]], al_dn & ~np.r_[False, al_dn[:-1]]
        elif key == "zscore":
            B, S = _lvl_up(ind["z"], -2.0), _lvl_dn(ind["z"], 2.0)
        elif key == "trail":                                    # شمعة قوية (جسم > 1.5 ATR) مع الاتجاه → دخول، والخروج بالوقف يلي بيلحق
            body = c - o
            B = (body > 1.3 * ind["atr"]) & (c > ind["e50"]) & up200
            S = (body < -1.3 * ind["atr"]) & (c < ind["e50"]) & dn200
        elif key == "straddle":                                 # نطاق ضيق آخر 8 شمعات، وكسر لأي جهة = تفعيل Buy Stop أو Sell Stop
            hi8, lo8 = shift(rolling_max(h, 8)), shift(rolling_min(l, 8))
            tight = (hi8 - lo8) < 1.5 * ind["atr"]
            B = tight & (c > hi8 + 0.1 * ind["atr"])
            S = tight & (c < lo8 - 0.1 * ind["atr"])
        elif key == "golden":
            s50, s200 = sma(c, 50), sma(c, 200)
            B, S = _cross_up(s50, s200), _cross_dn(s50, s200)
        elif key == "ema200":
            B, S = _cross_up(c, ind["e200"]), _cross_dn(c, ind["e200"])
        elif key in ("asia", "orb", "pdhl") and ind.get("t") is not None:
            B, S = _session_break(key, ind)
        elif key == "round":
            step = 50.0 if np.nanmean(c[-50:]) > 500 else 0.005
            lv = np.ceil(shift(c) / step) * step
            body = np.abs(c - o) > 0.5 * ind["atr"]
            B = (shift(c) < lv) & (c >= lv) & body
            lv2 = np.floor(shift(c) / step) * step
            S = (shift(c) > lv2) & (c <= lv2) & body
        elif key == "retest":
            B, S = _retest(ind)
        elif key == "mtf":
            B = (c > ind["hh"]) & (ind["e20"] > ind["e50"]) & (ind["e50"] > ind["e200"])
            S = (c < ind["ll"]) & (ind["e20"] < ind["e50"]) & (ind["e50"] < ind["e200"])
        elif key == "vol" and ind.get("v") is not None:
            hiv = ind["v"] > 1.5 * sma(ind["v"], 20)
            B, S = (c > ind["hh"]) & hiv, (c < ind["ll"]) & hiv
        elif key == "auto":
            B, S = _auto(ind)
        elif key in ("rsi2", "ibs", "dbl7"):
            up, dn = c > sma(c, 200), c < sma(c, 200)         # مع الترند الكبير بس (متوسط 200)
            if key == "rsi2":                                 # Connors: RSI(2) تحت 10 بترند طالع ← شراء الهبوط
                r2 = rsi(c, 2)
                B, S = up & (r2 < 10), dn & (r2 > 90)
            elif key == "ibs":                                # الإغلاق بأسفل 20% من الشمعة بترند طالع ← شراء
                rg = np.maximum(h - l, 1e-12)
                ib = (c - l) / rg
                B, S = up & (ib < 0.2), dn & (ib > 0.8)
            else:                                             # Double 7s: أدنى إغلاق 7 شموع بترند طالع ← شراء
                lo7 = np.array([np.min(c[max(0, i - 6):i + 1]) for i in range(len(c))])
                hi7 = np.array([np.max(c[max(0, i - 6):i + 1]) for i in range(len(c))])
                B, S = up & (c <= lo7), dn & (c >= hi7)
        elif key == "heikin":
            ha = ind["ha"]
            reds = (shift(ha) < 0) & (shift(ha, 2) < 0) & (shift(ha, 3) < 0)
            greens = (shift(ha) > 0) & (shift(ha, 2) > 0) & (shift(ha, 3) > 0)
            B, S = reds & (ha > 0) & up200, greens & (ha < 0) & dn200
    out = np.where(np.nan_to_num(B, nan=0).astype(bool), 1, np.where(np.nan_to_num(S, nan=0).astype(bool), -1, 0)).astype(np.int8)
    out[:MIN_BARS] = 0
    out[~(ind["atr"] > 0)] = 0
    return out


REGIMES = {0: "هادي", 1: "ترند طالع", 2: "ترند نازل", 3: "رينج (رايح جاي)", 4: "انضغاط/انفجار", 5: "شمعة قوية"}
REGIME_PICK = {0: ("straddle", "inside"), 1: ("super", "pull", "donch"), 2: ("super", "pull", "donch"), 3: ("boll", "rsi", "zscore"),
               4: ("squeeze", "kelt", "straddle"), 5: ("trail", "macd")}


def regimes(ind):
    """حالة السوق لكل شمعة: ترند (ADX>25 والمتوسطات مرتّبة)، رينج (ADX<20)، انضغاط، شمعة قوية (جسم > 1.5 ATR)، وإلا هادي."""
    c, o, a = ind["c"], ind["o"], ind["atr"]
    adx = np.nan_to_num(ind["adx"])
    up = (ind["e20"] > ind["e50"]) & (ind["e50"] > ind["e200"])
    dn = (ind["e20"] < ind["e50"]) & (ind["e50"] < ind["e200"])
    sq = (ind["bu2"] < ind["kel_u15"]) & (ind["bl2"] > ind["kel_l15"])
    big = np.abs(c - o) > 1.5 * np.nan_to_num(a)
    r = np.zeros(len(c), np.int8)
    r[adx < 20] = 3
    r[sq] = 4
    r[(adx > 25) & up] = 1
    r[(adx > 25) & dn] = 2
    r[big] = 5
    return r


def _auto(ind):
    """الذكي: بكل شمعة بياخد إشارة الاستراتيجيات يلي بتناسب حالة السوق هلق (ترند ← ترند، رينج ← ارتداد...)."""
    r = regimes(ind)
    n = len(r)
    out = np.zeros(n, np.int8)
    cache = {}
    for reg, keys in REGIME_PICK.items():                # هادي ← كسر نطاق ضيق (ما منضل بلا صفقات)
        m = r == reg
        if not m.any():
            continue
        acc = np.zeros(n, np.int8)
        for k in keys:
            if k not in cache:
                cache[k] = signals(k, ind)
            sk = cache[k]
            acc = np.where(acc == 0, sk, acc)
        if reg == 1:
            acc = np.where(acc > 0, acc, 0)          # ترند طالع: شراء بس
        elif reg == 2:
            acc = np.where(acc < 0, acc, 0)          # ترند نازل: بيع بس
        out = np.where(m, acc, out)
    return out == 1, out == -1


def _session_break(key, ind):
    """asia: رينج 00:00–09:00 سيرفر وكسرو 09:00–13:00 | orb: شمعة 16:30 وكسرها 16:45–19:00 | pdhl: قمة/قاع امبارح. أول كسر باليوم بس."""
    c, h, l, t = ind["c"], ind["h"], ind["l"], ind["t"]
    n = len(c)
    B, S = np.zeros(n, bool), np.zeros(n, bool)
    day, mins = t // 86400, (t // 60) % 1440
    hi, lo, done = {}, {}, set()
    prev = {}
    for i in range(n):
        d, m = int(day[i]), int(mins[i])
        if key == "asia":
            in_rng, can = m < 9 * 60, 9 * 60 <= m < 13 * 60
        elif key == "orb":
            in_rng, can = 16 * 60 + 30 <= m < 16 * 60 + 45, 16 * 60 + 45 <= m < 19 * 60
        else:
            in_rng, can = False, True
        if key == "pdhl":
            prev.setdefault(d, [h[i], l[i]])
            prev[d][0], prev[d][1] = max(prev[d][0], h[i]), min(prev[d][1], l[i])
            pd = prev.get(d - 1) or prev.get(d - 3)                  # بعد الويكند: الجمعة
            if pd is None or d in done:
                continue
            if c[i] > pd[0]:
                B[i] = True; done.add(d)
            elif c[i] < pd[1]:
                S[i] = True; done.add(d)
            continue
        if in_rng:
            hi[d] = max(hi.get(d, h[i]), h[i])
            lo[d] = min(lo.get(d, l[i]), l[i])
        elif can and d in hi and d not in done:
            if c[i] > hi[d]:
                B[i] = True; done.add(d)
            elif c[i] < lo[d]:
                S[i] = True; done.add(d)
    return B, S


def _retest(ind):
    """بعد كسر قمة/قاع 20 شمعة: إذا السعر رجع لعند المستوى المكسور وسكّر معو ← دخول (أرخص من اللحاق بالكسر)."""
    c, o, l, h, a = ind["c"], ind["o"], ind["l"], ind["h"], ind["atr"]
    hh, ll = ind["hh"], ind["ll"]
    n = len(c)
    B, S = np.zeros(n, bool), np.zeros(n, bool)
    up = dn = None
    for i in range(1, n):
        if not (a[i] > 0):
            continue
        if c[i] > hh[i]:
            up, dn = (hh[i], i), None
            continue
        if c[i] < ll[i]:
            dn, up = (ll[i], i), None
            continue
        if up and i - up[1] <= 10 and l[i] <= up[0] + 0.2 * a[i] and c[i] > up[0] and c[i] > o[i]:
            B[i], up = True, None
        elif dn and i - dn[1] <= 10 and h[i] >= dn[0] - 0.2 * a[i] and c[i] < dn[0] and c[i] < o[i]:
            S[i], dn = True, None
    return B, S


def last_signal(key, ind):
    """إشارة آخر شمعة مسكّرة: (اتجاه، مضاعف الوقف، نسبة الهدف) أو None."""
    s = signals(key, ind)
    if len(s) == 0 or s[-1] == 0:
        return None
    return (int(s[-1]),) + PARAMS[key]


def signal(key, ind, i):
    """توافق مع الكود القديم."""
    s = signals(key, ind)
    return (int(s[i]),) + PARAMS[key] if s[i] else None
