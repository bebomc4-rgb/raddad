# -*- coding: utf-8 -*-
"""📋 لقطة الحساب الأساسي لبرنامج النسخ (copier.py) كل 100ms — برنامج لحالو خفيف، مشان بطء اللوحة (kobot_feed) ما يأخّر النسخ.
بيكتب master.json بس إذا MT5 متصل وجاوب صح (لقطة فاضية غلط كانت بتسكّر كل شي بحساب النسخ)."""
import json
import os
import time

import MetaTrader5 as mt5

D = r"Z:\opt\raddad\data\kobot"
COPYF, MASTERF = os.path.join(D, "copy1.json"), os.path.join(D, "master.json")


def wjson(p, o):
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as h:
        json.dump(o, h, ensure_ascii=False)
    os.replace(tmp, p)


def copy_on():
    try:
        with open(COPYF, encoding="utf-8") as h:
            return json.load(h).get("on", True) is not False
    except Exception:
        return False


OFF = [0.0, 7200]


def srv_off():
    """فرق وقت سيرفر الوسيط عن UTC (أوقات MT5 بتوقيت السيرفر)."""
    if time.time() - OFF[0] > 300:
        OFF[0] = time.time()
        try:
            best = max((mt5.symbol_info_tick(x).time for x in ("EURUSD", "XAUUSD", "USDJPY") if mt5.symbol_info_tick(x)), default=0)
            o = round((best - time.time()) / 1800) * 1800
            if best and 0 <= o <= 4 * 3600 and abs(best - o - time.time()) < 120:
                OFF[1] = o
        except Exception:
            pass
    return OFF[1]


def main():
    while not mt5.initialize():
        time.sleep(5)
    ready, last_chk, conn, on, last_on = 0.0, 0.0, False, False, 0.0
    while True:
        t0 = time.time()
        try:
            if t0 - last_on > 2:
                last_on, on = t0, copy_on()
            if t0 - last_chk > 1:
                last_chk = t0
                ti = mt5.terminal_info()
                conn = bool(ti and ti.connected)
                ready = (ready or t0) if conn else 0.0
            if on and conn and ready and t0 - ready > 15:      # ننطر MT5 يتزامن 15 ث بعد الاتصال
                ps, os_ = mt5.positions_get(), mt5.orders_get()
                if ps is not None and os_ is not None:
                    off = srv_off()
                    wjson(MASTERF, dict(ts=time.time(),
                                        pos=[dict(t=p.ticket, sym=p.symbol, type=p.type, vol=p.volume, sl=p.sl, tp=p.tp, magic=p.magic,
                                                  ts=p.time - off, open=p.price_open) for p in ps],
                                        ord=[dict(t=o.ticket, sym=o.symbol, type=o.type, vol=o.volume_current, price=o.price_open, sl=o.sl,
                                                  tp=o.tp, magic=o.magic, ts=o.time_setup - off) for o in os_ if o.type in (2, 3, 4, 5)]))
        except Exception as e:
            print("خطأ:", repr(e)[:150], flush=True)
            time.sleep(1)
        time.sleep(max(0.02, 0.1 - (time.time() - t0)) if on else 1.0)


if __name__ == "__main__":
    main()
