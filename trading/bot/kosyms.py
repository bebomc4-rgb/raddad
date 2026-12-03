# -*- coding: utf-8 -*-
"""🌍 قائمة الرموز للبوتات: بتقرا كل شي ضايفو بـ Market Watch بـ MT5 (عملات، معادن، كريبتو...) وبتعطي كل رمز رقم ثابت.

• symbols.json = السجل: أول 18 رمز (القدام) بأرقامهن القديمة، وكل رمز جديد بينضاف بالآخر وبيضل رقمو ثابت
  (الرقم بيدخل بالـmagic، لحتى نعرف كل صفقة لمين).
• market_watch.json = كل يلي بـ Market Watch مع نوعو (لنشوف شو ضفت).
"""
import os
import re
import json

HERE = os.path.dirname(os.path.abspath(__file__))
REG = os.path.join(HERE, "symbols.json")
DUMP = os.path.join(HERE, "market_watch.json")
CORE = ["EURUSD", "GBPUSD", "USDJPY", "USDCHF", "USDCAD", "AUDUSD", "NZDUSD", "EURGBP", "EURJPY", "GBPJPY",
        "AUDJPY", "EURCHF", "EURAUD", "GBPAUD", "GBPCAD", "AUDNZD", "XAUUSD", "XAGUSD"]
FIAT = {"USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "NZD", "SEK", "NOK", "DKK", "PLN", "HUF", "CZK", "TRY", "ZAR",
        "MXN", "SGD", "HKD", "CNH", "CNY", "RUB", "ILS", "THB", "INR", "BRL", "KRW", "TWD", "AED", "SAR", "KWD", "QAR"}
METAL = {"XAU", "XAG", "XPT", "XPD", "XCU", "GOLD", "SILVER", "COPPER", "PLATINUM", "PALLADIUM"}
CRYPTO = {"BTC", "ETH", "LTC", "XRP", "BCH", "ADA", "DOT", "SOL", "DOGE", "BNB", "LINK", "XLM", "EOS", "TRX", "AVAX",
          "MATIC", "UNI", "SHIB", "ATOM", "XMR", "DASH", "ZEC", "ETC", "NEO", "XTZ", "ALGO", "FIL", "AAVE", "TON", "PEPE"}
MAX_SYMBOLS = 400
AR = {"USD": "دولار", "EUR": "يورو", "GBP": "باوند", "JPY": "ين", "CHF": "فرنك", "CAD": "كندي", "AUD": "أسترالي",
      "NZD": "نيوزلندي", "SEK": "كرون سويدي", "NOK": "كرون نرويجي", "DKK": "كرون دنماركي", "PLN": "زلوتي بولندي",
      "HUF": "فورنت مجري", "CZK": "كورونا تشيكية", "TRY": "ليرة تركية", "ZAR": "راند جنوب أفريقي", "MXN": "بيزو مكسيكي",
      "SGD": "دولار سنغافوري", "HKD": "دولار هونغ كونغ", "CNH": "يوان صيني", "CNY": "يوان صيني", "RUB": "روبل روسي",
      "ILS": "شيكل", "THB": "بات تايلندي", "INR": "روبية هندية", "BRL": "ريال برازيلي", "KRW": "وون كوري",
      "TWD": "دولار تايواني", "AED": "درهم إماراتي", "SAR": "ريال سعودي", "KWD": "دينار كويتي", "QAR": "ريال قطري",
      "XAU": "دهب", "XAG": "فضة", "XPT": "بلاتين", "XPD": "بالاديوم", "XCU": "نحاس", "XZN": "زنك", "XAL": "ألمنيوم",
      "XNI": "نيكل", "XPB": "رصاص", "XSN": "قصدير", "BTC": "بيتكوين", "ETH": "إيثيريوم", "LTC": "لايتكوين", "XRP": "ريبل",
      "SOL": "سولانا", "DOGE": "دوجكوين", "BNB": "بينانس"}
WORDS = {"GOLD": "دهب", "SILVER": "فضة", "COPPER": "نحاس", "ZINC": "زنك", "NICKEL": "نيكل", "ALUMINIUM": "ألمنيوم",
         "ALUMINUM": "ألمنيوم", "LEAD": "رصاص", "TIN": "قصدير", "PLATINUM": "بلاتين", "PALLADIUM": "بالاديوم"}


def ar_name(sym, desc=""):
    """اسم عربي: يورو/دولار، دهب/دولار، فضة..."""
    b = _base(sym)
    for w, a in WORDS.items():
        if b.startswith(w) or w in (desc or "").upper().split():
            rest = b[len(w):] if b.startswith(w) else ""
            return a + (f"/{AR[rest[:3]]}" if rest[:3] in AR else "")
    if len(b) >= 6 and b[:3] in AR and b[3:6] in AR:
        return f"{AR[b[:3]]}/{AR[b[3:6]]}"
    for n in (4, 3):
        if b[:n] in AR:
            q = b[n:n + 3]
            return AR[b[:n]] + (f"/{AR[q]}" if q in AR else "")
    return desc or sym


def _base(name):
    return re.sub(r"[^A-Z]", "", name.upper().split(".")[0])


def kind(name, path=""):
    """forex / metal / crypto / other (أسهم، مؤشرات، طاقة...)."""
    b, p = _base(name), (path or "").lower()
    if any(b.startswith(m) for m in METAL) or "metal" in p:
        return "metal"
    if any(b.startswith(c) for c in CRYPTO) or "crypto" in p:
        return "crypto"
    if len(b) >= 6 and b[:3] in FIAT and b[3:6] in FIAT:
        return "forex"
    return "other"


def add_all(mt5, kinds=("forex", "metal")):
    """بيضيف لـ Market Watch كل العملات والمعادن يلي عند الوسيط. بيرجّع عدد الجداد."""
    n = 0
    for s in (mt5.symbols_get() or []):
        if getattr(s, "visible", False) or getattr(s, "trade_mode", 4) == 0:
            continue
        if kind(s.name, getattr(s, "path", "")) in kinds and mt5.symbol_select(s.name, True):
            n += 1
    return n


def market_watch(mt5):
    """كل الرموز الظاهرة بـ Market Watch."""
    out = []
    for s in (mt5.symbols_get() or []):
        if not getattr(s, "visible", False):
            continue
        out.append(dict(name=s.name, path=getattr(s, "path", ""), kind=kind(s.name, getattr(s, "path", "")),
                        ar=ar_name(s.name, getattr(s, "description", "")),
                        desc=getattr(s, "description", ""), digits=getattr(s, "digits", 0),
                        trade=getattr(s, "trade_mode", 4)))
    return out


def dump(mt5):
    """بيكتب شو ظاهر بـ Market Watch، وشو متوفّر عند الوسيط (عدد الرموز لكل قسم)."""
    mw = market_watch(mt5)
    server = {}
    for s in (mt5.symbols_get() or []):
        root = (getattr(s, "path", "") or "?").split("\\")[0]
        server[root] = server.get(root, 0) + 1
    try:
        with open(DUMP, "w", encoding="utf-8") as f:
            json.dump({"visible": mw, "server": server}, f, ensure_ascii=False, indent=0)
    except Exception:
        pass
    return mw


def registry(mt5=None, kinds=("forex", "metal")):
    """السجل المرتّب (ثابت). إذا في mt5: بيضيف الجديد من Market Watch."""
    try:
        with open(REG, encoding="utf-8") as f:
            reg = json.load(f).get("list", [])
    except Exception:
        reg = []
    if reg[:len(CORE)] != CORE:
        reg = list(CORE) + [s for s in reg if s not in CORE]
    if mt5 is not None:
        new = sorted(s["name"] for s in market_watch(mt5)
                     if s["kind"] in kinds and s["trade"] != 0 and s["name"] not in reg)
        if new:
            reg += new
    reg = reg[:MAX_SYMBOLS]
    try:
        tmp = REG + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"list": reg}, f, ensure_ascii=False)
        os.replace(tmp, REG)
    except Exception:
        pass
    return reg


def active(mt5, kinds=("forex", "metal")):
    """الرموز يلي بيشتغل عليها البوت: كل يلي بالسجل وظاهر بـ Market Watch (والقدام دايماً)."""
    reg = registry(mt5, kinds)
    vis = {s["name"] for s in market_watch(mt5)}
    return [s for s in reg if s in CORE or s in vis]


def index(sym, reg=None):
    reg = reg if reg is not None else registry(None)
    return reg.index(sym) if sym in reg else None


def load():
    """السجل من الملف بلا MT5 (للواجهة والتقارير)."""
    try:
        with open(REG, encoding="utf-8") as f:
            reg = json.load(f).get("list", [])
        return reg if reg[:len(CORE)] == CORE else list(CORE) + [s for s in reg if s not in CORE]
    except Exception:
        return list(CORE)
