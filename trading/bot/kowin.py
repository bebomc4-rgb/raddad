# -*- coding: utf-8 -*-
"""نوافذ الشغل (افتتاح لندن ونيويورك) + نبض المختبر. كلشي بتوقيت السيرفر (من وقت التيك)."""
import os
import json
import time

HERE = os.path.dirname(os.path.abspath(__file__))
CFG = os.path.join(HERE, "allowed_symbols.json")
LAB_ALIVE = os.path.join(HERE, "lab_alive2.txt")   # «وقت pid وقت_البداية»
# افتراضي (السيرفر UTC+2 بالشتي): لندن بتفتح 10:00، نيويورك 16:30
DEFAULT = [[9 * 60 + 45, 12 * 60 + 45], [16 * 60 + 15, 19 * 60 + 15]]
_c = [0.0, DEFAULT]


def windows():
    if time.time() - _c[0] > 5:
        _c[0] = time.time()
        try:
            with open(CFG, encoding="utf-8") as f:
                _c[1] = json.load(f).get("windows") or DEFAULT
        except Exception:
            pass
    return _c[1]


def in_window(server_ts):
    m = (int(server_ts) // 60) % 1440
    return any(a <= m < b for a, b in windows())


def label():
    return " و ".join(f"{a // 60:02d}:{a % 60:02d}–{b // 60:02d}:{b % 60:02d}" for a, b in windows())


def lab_info():
    try:
        with open(LAB_ALIVE, encoding="utf-8") as f:
            p = f.read().split()
        return float(p[0]), int(p[1]), float(p[2])
    except Exception:
        return 0.0, 0, 0.0


def lab_dead(max_age=40):
    """المختبر يلي شغّلني انطفى؟ (نبضو قديم، أو المختبر الشغّال هلق مو أبوي) — البوت بيطلع لحالو."""
    t, pid, _ = lab_info()
    if time.time() - t > max_age:
        return True
    try:
        return bool(pid) and os.getppid() != pid
    except Exception:
        return False


COMP = os.path.join(HERE, "compound.json")


def compound_factor(balance):
    """الربح بينضاف عالمجموع: اللوت بيكبر بنفس نسبة ما كبر الرصيد من أول ما بلّشنا (وبيصغر إذا نزل)."""
    try:
        with open(COMP, encoding="utf-8") as f:
            base = float(json.load(f)["base"])
    except Exception:
        base = float(balance or 0)
        try:
            with open(COMP, "w", encoding="utf-8") as f:
                json.dump({"base": base, "since": time.time()}, f)
        except Exception:
            pass
    if base <= 0:
        return 1.0
    gain = float(balance) - base                       # سحب ربح وهمي: كل 5% ربح، نصها بيتثبّت (ما بيدخل بالمضاعفة)
    locked = (int(gain // (0.05 * base)) * 0.05 * base * 0.5) if gain > 0 else 0.0
    return max(0.1, (float(balance) - locked) / base)


def friday_late(server_ts):
    """الجمعة بعد آخر نافذة (نيويورك): سكّر كلشي وما تفتح لحد الإثنين (فجوة الويكند)."""
    import datetime as _dt
    d = _dt.datetime.utcfromtimestamp(int(server_ts))
    if d.weekday() != 4:
        return False
    w = windows()
    return (d.hour * 60 + d.minute) >= (w[-1][1] if w else 19 * 60 + 15)


_AF = [0.0, 1.0]
EQH = os.path.join(HERE, "equity_hist.json")


def acct_factor(mt5):
    """عامل اللوت للحساب كلو (للمترقّين): قفل ربح اليوم ×0.5، الرصيد تحت متوسطو ×0.5، تعرّض كبير عالدولار ×0.7."""
    if time.time() - _AF[0] < 30:
        return _AF[1]
    _AF[0] = time.time()
    f = 1.0
    try:
        acc = mt5.account_info()
        tk = mt5.symbol_info_tick("EURUSD")
        now = int(tk.time) if tk else int(time.time())
        day0 = now - now % 86400
        ds = mt5.history_deals_get(day0, now + 3600) or []
        today = sum(d.profit + d.swap + d.commission for d in ds if d.entry in (1, 2, 3))
        if today >= 0.01 * acc.balance:                       # ربحنا 1% اليوم: منحمي الربح
            f *= 0.5
        try:
            with open(EQH, encoding="utf-8") as fh:
                h = json.load(fh)
        except Exception:
            h = {}
        h[str(day0 // 86400)] = acc.balance
        h = dict(sorted(h.items())[-30:])
        with open(EQH, "w", encoding="utf-8") as fh:
            json.dump(h, fh)
        vals = list(h.values())[-10:]
        if len(vals) >= 5 and acc.balance < sum(vals) / len(vals):   # الرصيد تحت متوسط آخر 10 أيام
            f *= 0.5
        net = 0.0                                                 # تعرّض الدولار: شراء XXXUSD = بيع دولار
        for p in mt5.positions_get() or []:
            s = p.symbol
            sgn = 1 if p.type == 0 else -1
            if s.endswith("USD"):
                net -= sgn * p.volume
            elif s.startswith("USD"):
                net += sgn * p.volume
        if abs(net) > 1.0:
            f *= 0.7
    except Exception:
        pass
    _AF[1] = max(0.25, f)
    return _AF[1]


_LT = [0.0, False]


def light():
    """وضع الجهاز الخفيف (لابتوب 8GB / i3): allowed_symbols.json ← "light": true."""
    if time.time() - _LT[0] > 30:
        _LT[0] = time.time()
        try:
            with open(CFG, encoding="utf-8") as f:
                _LT[1] = bool(json.load(f).get("light"))
        except Exception:
            pass
    return _LT[1]
