# -*- coding: utf-8 -*-
"""🔒 حارس قفل الربح بالبايثون (للحساب التاني، لأن الـ EA ما بينفع عليه: ملفاتو بـ Common مشتركة بين الـ MT5ين).
نفس شغل KO_Fast EA: كل 50ms بيتابع أعلى ربح لكل صفقة كسر (أ وب)، وإذا وصل حد القفل ورجع تحت (الأعلى × keep) بيسكّرها فوراً.
الأرقام من straddle_cfg.json (نفس اللوحة): lock_from_A / lock_from_B / give_pct."""
import json
import os
import time
from datetime import datetime

import MetaTrader5 as mt5

HERE = os.path.dirname(os.path.abspath(__file__))
HB = os.path.join(r"Z:\opt\raddad\data\kobot", "acct2" if os.environ.get("KO_ACCT") == "2" else "", "guard_hb.txt")
FILLS = (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_RETURN)


def log(*a):
    print(datetime.now().strftime("%H:%M:%S"), *a, flush=True)


def target_only():
    try:
        with open(r"Z:\opt\raddad\data\kobot\acct2\override.json", encoding="utf-8") as h:
            return os.environ.get("KO_ACCT") == "2" and json.load(h).get("mode") == "target"
    except Exception:
        return False


def cfg():
    if target_only():                              # 🧪 عالهدف بس: الحارس ما بيسكّر شي
        return (1e9, 1e9, 0.5)
    try:
        with open(os.path.join(HERE, "straddle_cfg.json"), encoding="utf-8") as h:
            d = json.load(h)
    except Exception:
        d = {}
    return (float(d.get("lock_from_A", 1.0)), float(d.get("lock_from_B", 1.0)), min(0.9, max(0.1, float(d.get("give_pct", 0.5)))))


def close(p):
    for f in FILLS:
        tk = mt5.symbol_info_tick(p.symbol)
        if not tk:
            return False
        r = mt5.order_send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=p.symbol, volume=p.volume, position=p.ticket,
                                type=mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY,
                                price=tk.bid if p.type == 0 else tk.ask, deviation=50, magic=p.magic, comment="KO guard",
                                type_time=mt5.ORDER_TIME_GTC, type_filling=f))
        if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE:
            return True
        if r is None or r.retcode != 10030:
            return False
    return False


def main():
    while not mt5.initialize():
        time.sleep(5)
    a = mt5.account_info()
    log("🔒 الحارس شغّال على", a.login if a else "?", "| كل 50ms")
    peak, done, c, c_t, hb_t = {}, set(), cfg(), time.time(), 0.0
    busy = False
    while True:
        t0 = time.time()
        try:
            if t0 - c_t > 10:
                c, c_t = cfg(), t0
            if t0 - hb_t >= 2:
                hb_t = t0
                try:
                    with open(HB, "w") as h:
                        h.write(str(int(t0)))
                except Exception:
                    pass
            live = set()
            busy = False
            for p in mt5.positions_get() or []:
                m = p.magic
                isB, isA = 1088400 <= m <= 1088799, 88400 <= m <= 88799
                if not (isA or isB):
                    continue
                live.add(p.ticket)
                busy = busy or (c[1] if isB else c[0]) < 1e8
                pk = peak[p.ticket] = max(peak.get(p.ticket, -1e9), p.profit)
                lf = c[1] if isB else c[0]
                if pk < lf or p.ticket in done:
                    continue
                lim = pk - c[2] * pk
                if p.profit <= lim:
                    if close(p):
                        done.add(p.ticket)
                        log(f"🔒 {p.symbol}: وصل {pk:+.2f}$ ورجع {p.profit:+.2f}$ (الحد {lim:+.2f}$) — سكّرت")
            for k in [k for k in peak if k not in live]:
                peak.pop(k, None)
                done.discard(k)
        except Exception as e:
            log("خطأ:", repr(e)[:150])
            time.sleep(1)
        time.sleep(max(0.01, (0.05 if busy else 1.0) - (time.time() - t0)))   # بلا صفقات كسر: ما في داعي نتقّل MT5 كل 50ms


if __name__ == "__main__":
    main()
