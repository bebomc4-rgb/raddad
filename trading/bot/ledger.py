# -*- coding: utf-8 -*-
"""📒 السجل الحقيقي: كل صفقة سكّرها أي بوت من بوتاتنا (من تاريخ MT5 الحقيقي)، مع:
   • مين البوت (الصياد أو أي استراتيجية)، العملة، النتيجة بالدولار، وكيف سكّرت (هدف/وقف/قفل/وقت/نص صفقة/يدوي)
   • أعلى ربح وصلتلو الصفقة (MFE) وأسوأ نزول (MAE) من شموع الدقيقة → منعرف قديش «ضيّعنا» من الربح قبل ما تتسكّر
السجل بيتعبّى من التاريخ القديم أول مرة (التعلّم من الماضي) وبعدين بيكمّل لحاله. الصفقات قبل «rules_t» = القديمة (قبل قفل 80-90%).
التعلّم: live_verdict.json = كل (بوت×عملة) إذا ربّح فعلاً أو لأ، والبوتات بتقراه وبتوقف يلي بيخسر فعلاً وبترجّعو بعد ما يمرّ وقت.
مش بيفتح ولا بيسكّر شي."""
import os
import json
import time
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
LEDGER = os.path.join(HERE, "ledger.json")
VERDICT = r"Z:\opt\kobot\bot\live_verdict.json" if os.environ.get("KO_ACCT") == "2" else os.path.join(HERE, "live_verdict.json")   # التاني: نفس الحظر (يلي ثبت إنو خسران)
KEEP_DAYS = 90
QUARANTINE_H = 36                    # كم ساعة بيوقف يلي ثبت إنو بيخسر فعلاً، وبعدين بيجرّب من جديد
MIN_BAD_N, MIN_GOOD_N = 6, 5


def _j(p, d):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def _save(p, d):
    try:
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)
        os.replace(tmp, p)
    except Exception:
        pass


def bot_of(magic):
    """(اسم البوت، عملة إذا بتنعرف من الرقم). الصياد = 76000-76999 و 77260-77299."""
    if 76000 <= magic < 77000 or 77260 <= magic <= 77299:
        return "hunter", None
    try:
        import strategies as S
        k, s = S.decode_magic(magic)
        if k:
            return k, s
    except Exception:
        pass
    if 77100 <= magic < 77200:
        return "grid", None
    if magic in (77005, 77006, 77007):
        return {77005: "rocket", 77006: "candle", 77007: "candle"}[magic], None
    return f"other{magic}", None


def why_of(deal):
    c = str(getattr(deal, "comment", "") or "").lower()
    if "lock" in c:
        return "قفل"
    if "half" in c:
        return "نص صفقة"
    if "time" in c:
        return "وقت"
    if "maxloss" in c:
        return "حد الخسارة"
    if "basket" in c:
        return "هدف المجموع"
    if "close all" in c:
        return "طوارئ"
    r = getattr(deal, "reason", -1)
    return {4: "وقف", 5: "هدف", 0: "يدوي", 1: "جوال", 2: "ويب"}.get(r, "البوت")


def _excursions(mt5, sym, typ, vol, open_t, close_t, open_p):
    """أعلى ربح وأسوأ خسارة (بالدولار) بين الفتح والإغلاق، من شموع الدقيقة."""
    try:
        a = datetime.fromtimestamp(open_t - 60, timezone.utc)
        b = datetime.fromtimestamp(close_t + 60, timezone.utc)
        r = mt5.copy_rates_range(sym, mt5.TIMEFRAME_M1, a, b)
        if r is None or len(r) == 0:
            return None, None
        hi, lo = float(max(x["high"] for x in r)), float(min(x["low"] for x in r))
        buy = typ == 0
        best, worst = (hi, lo) if buy else (lo, hi)
        ot = mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL
        mfe = mt5.order_calc_profit(ot, sym, vol, open_p, best)
        mae = mt5.order_calc_profit(ot, sym, vol, open_p, worst)
        return (round(max(0.0, mfe), 2) if mfe is not None else None), (round(min(0.0, mae), 2) if mae is not None else None)
    except Exception:
        return None, None


def sync(mt5, days=60, max_new=150):
    """بيجيب الصفقات المسكّرة الجديدة من MT5 وبيضيفها. بيرجّع عدد الجديد."""
    d = _j(LEDGER, {})
    rows = d.get("rows", {})
    d.setdefault("rules_t", time.time())
    end = datetime.now(timezone.utc) + timedelta(days=1)
    deals = mt5.history_deals_get(end - timedelta(days=days + 1), end) or []
    pos = {}
    for x in deals:
        if getattr(x, "type", 0) not in (0, 1):          # شراء/بيع بس (مو رصيد)
            continue
        b, _ = bot_of(x.magic)
        if b.startswith("other") and not (76000 <= x.magic <= 89999):
            continue
        pos.setdefault(x.position_id, []).append(x)
    new = 0
    for pid, ds in pos.items():
        if str(pid) in rows:
            continue
        ins = [x for x in ds if x.entry == 0]
        outs = [x for x in ds if x.entry in (1, 3)]
        if not ins or not outs:
            continue
        if sum(x.volume for x in outs) + 1e-9 < sum(x.volume for x in ins):
            continue                                    # لسا في جزء مفتوح، منستنى
        o, c = ins[0], max(outs, key=lambda x: x.time)
        bot, sym_m = bot_of(o.magic)
        pl = sum(x.profit + getattr(x, "commission", 0.0) + getattr(x, "swap", 0.0) for x in ds)
        row = dict(t=int(c.time), ot=int(o.time), sym=o.symbol, bot=bot, side="شراء" if o.type == 0 else "بيع", vol=o.volume,
                   op=o.price, cp=c.price, pl=round(pl, 2), why=why_of(c), magic=o.magic)
        if new < max_new:
            row["mfe"], row["mae"] = _excursions(mt5, o.symbol, o.type, o.volume, o.time, c.time, o.price)
        rows[str(pid)] = row
        new += 1
    cut = time.time() - KEEP_DAYS * 86400
    d["rows"] = {k: v for k, v in rows.items() if v["t"] >= cut}
    if new or "rules_t" not in _j(LEDGER, {}):
        _save(LEDGER, d)
    return new


def load():
    return _j(LEDGER, {})


def stats(rows, group=lambda r: (r["bot"], r["sym"])):
    out = {}
    for r in rows:
        a = out.setdefault(group(r), dict(n=0, w=0, net=0.0, gp=0.0, gl=0.0, gave=0.0, mfe=0.0, why={}))
        a["n"] += 1
        a["net"] += r["pl"]
        if r["pl"] > 0:
            a["w"] += 1
            a["gp"] += r["pl"]
        else:
            a["gl"] -= r["pl"]
        if r.get("mfe") is not None:
            a["mfe"] += r["mfe"]
            a["gave"] += max(0.0, r["mfe"] - max(r["pl"], 0.0))
        a["why"][r["why"]] = a["why"].get(r["why"], 0) + 1
    for a in out.values():
        a["pf"] = a["gp"] / a["gl"] if a["gl"] > 0 else (9.99 if a["gp"] > 0 else 0.0)
        a["wr"] = a["w"] / a["n"] if a["n"] else 0.0
    return out


def learn(days=14):
    """يلي خسّر فعلاً بيوقف مؤقتاً، يلي ربّح فعلاً بيتسجّل ✅. بيكتب live_verdict.json."""
    d = load()
    now = time.time()
    rows = [r for r in d.get("rows", {}).values() if r["t"] >= now - days * 86400]
    old = _j(VERDICT, {})
    ver = {}
    for (bot, sym), a in stats(rows).items():
        k = f"{bot}:{sym}"
        st = "watch"
        if a["n"] >= MIN_BAD_N and a["net"] < -3.0 and a["pf"] < 0.8:
            st = "bad"
        elif a["n"] >= MIN_GOOD_N and a["net"] > 0 and a["pf"] >= 1.3:
            st = "good"
        last = max(r["t"] for r in rows if r["bot"] == bot and r["sym"] == sym)
        prev = old.get(k, {})
        until = prev.get("until", 0)
        if st == "bad":
            until = max(until, last + QUARANTINE_H * 3600)
            if until < now:                              # انتهت العقوبة: منجرّبو من جديد (بس إذا في صفقات جديدة بعدها بتحكم)
                st = "retry"
        ver[k] = dict(status=st, n=a["n"], net=round(a["net"], 2), pf=round(a["pf"], 2), until=until if st == "bad" else 0)
    _save(VERDICT, ver)
    return ver


_vc = {"t": 0.0, "d": {}}


def blocked(bot, sym):
    """للبوتات: هل هالتركيبة (بوت×عملة) موقوفة لأنها ثبت إنها بتخسر بالحقيقي؟ بيقرا الملف كل 30 ثانية."""
    now = time.time()
    if now - _vc["t"] > 30:
        _vc["t"], _vc["d"] = now, _j(VERDICT, {})
    v = _vc["d"].get(f"{bot}:{sym}")
    if f"{bot}:{sym}" in _j(os.path.join(HERE, "unblock.json"), {}).get("keys", []):   # استثناء يدوي من صاحب البوت: ما بينحظر
        return False
    return bool(v and v.get("status") == "bad" and v.get("until", 0) > now)
