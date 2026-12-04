# -*- coding: utf-8 -*-
"""📋 نسخ الصفقات لحساب تاني (MT5 تاني بـ C:\\KO_Copy1، وضع portable).
بيقرا master.json (لقطة الحساب الأساسي من kobot_feed.py كل 100ms) وبيكرّر عالحساب التاني:
  - الأوامر المعلّقة: نفس النوع والسعر والوقف والهدف واللوت (بتتفعّل لحالها عند الوسيط)
  - الصفقات المفتوحة بالسوق (متل الصياد واليدوي): بيفتح متلها فوراً
  - تحريك الوقف/الهدف: بيحرّكو متلو
  - إذا تسكّرت أو انلغت بالأساسي ← بتتسكّر/بتنلغى هون
  - بينسخ الجديد بس (يلي انفتح بعد ما اشتغل النسخ) وما بيرجع يفتح صفقة تسكّرت هون بوقفها
  - كل شي هون عليه تعليق KO#<رقم الأساسي> لنربطو
  - بيرفض يشتغل على حساب حقيقي (متل البوتات)"""
import json
import os
import time
from datetime import datetime, timezone

import MetaTrader5 as mt5

D = r"Z:\opt\raddad\data\kobot"
TERM = r"C:\KO_Copy1\terminal64.exe"
MASTER, STATE, LIVE = os.path.join(D, "master.json"), os.path.join(D, "copy_state.json"), os.path.join(D, "copy_live.json")
TAG = "KO#"
DEMO_ONLY = True


def log(*a):
    print(datetime.now().strftime("%H:%M:%S"), *a, flush=True)


def wjson(p, o):
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as h:
        json.dump(o, h, ensure_ascii=False)
    os.replace(tmp, p)


def rjson(p, d):
    try:
        with open(p, encoding="utf-8") as h:
            return json.load(h)
    except Exception:
        return d


def tag_of(comment):
    c = comment or ""
    if c.startswith(TAG):
        try:
            return int(c[len(TAG):].split()[0])
        except Exception:
            return None
    return None


FILLS = (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_RETURN)


def send(req):
    """بيجرّب أنواع التنفيذ الثلاثة. بيرجّع (ok, retcode, comment)."""
    r = None
    for f in FILLS:
        req["type_filling"] = f
        r = mt5.order_send(req)
        if r is not None and r.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_PLACED, mt5.TRADE_RETCODE_DONE_PARTIAL):
            return True, r.retcode, r.comment
        if r is None or r.retcode != 10030:
            break
    return False, (r.retcode if r else None), (r.comment if r else str(mt5.last_error()))


def vol(sym, v):
    i = mt5.symbol_info(sym)
    if not i:
        return v
    st = i.volume_step or 0.01
    v = max(i.volume_min, min(i.volume_max, round(round(v / st) * st, 2)))
    return v


CJ = os.path.join(D, "copy_journal.json")


def copy_journal():
    """صفقات حساب النسخ يلي تسكّرت (آخر يومين) ← {رقم الأساسي: نتيجتها هون} للمقارنة باللوحة."""
    now = time.time()
    ds = mt5.history_deals_get(datetime.fromtimestamp(now - 2 * 86400, timezone.utc), datetime.fromtimestamp(now + 86400, timezone.utc)) or []
    by = {}
    for d in ds:
        if d.type in (0, 1):
            by.setdefault(d.position_id, []).append(d)
    out = {}
    for pid, dl in by.items():
        op = [d for d in dl if d.entry == 0]
        cl = [d for d in dl if d.entry in (1, 3)]
        if not op or not cl:
            continue
        k = tag_of(op[0].comment)
        if not k:
            continue
        out[str(k)] = dict(pl=round(sum(d.profit + d.commission + d.swap for d in cl) + op[0].commission, 2),
                           open_px=op[0].price, close_px=cl[-1].price, lot=op[0].volume, open_ms=op[0].time_msc, close_ms=cl[-1].time_msc)
    wjson(CJ, out)


def main():
    c = rjson(os.path.join(D, "copy1.json"), {})
    ok = False
    for n in range(1, 7):                          # MT5 النسخ بياخد وقت أول ما يشتغل ← منعيد المحاولة بدل ما نوقع
        ok = mt5.initialize(path=TERM, portable=True, login=int(c.get("login") or 0), password=c.get("password", ""),
                            server=c.get("server", ""), timeout=90000)
        if ok:
            break
        log("⏳ عم استنى MT5 النسخ (محاولة %d):" % n, mt5.last_error())
        wjson(LIVE, dict(at=datetime.now(timezone.utc).isoformat(), wait="عم يتصل بـ MT5 النسخ (محاولة %d)..." % n))
        mt5.shutdown()
        time.sleep(15)
    if not ok:
        log("❌ ما قدرت اتصل بـ MT5 النسخ:", mt5.last_error())
        wjson(LIVE, dict(at=datetime.now(timezone.utc).isoformat(), err="ما قدر يتصل بـ MT5 النسخ: %s" % (mt5.last_error(),)))
        time.sleep(30)
        return
    a = mt5.account_info()
    if a is None:
        log("❌ ما في حساب:", mt5.last_error())
        time.sleep(30)
        return
    if DEMO_ONLY and a.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
        log("⛔ حساب النسخ حقيقي — النسخ مقفول (DEMO_ONLY). ما رح انسخ شي.")
        wjson(LIVE, dict(at=datetime.now(timezone.utc).isoformat(), login=a.login, err="حساب حقيقي — النسخ مقفول للحماية"))
        while True:
            time.sleep(60)
    log("📋 النسخ شغّال على", a.login, a.server, "| نفس اللوت")
    st = rjson(STATE, {})
    if st.get("login") != a.login or time.time() - st.get("saved", 0) > 600:
        st = dict(login=a.login, start=time.time(), done=[])   # حساب جديد، أو كان واقف أكتر من 10 د ← بينسخ من هلق وطالع بس
    done = set(st.get("done") or [])                # أرقام الأساسي يلي انفتحت هون (ما منرجع نفتحها)
    start = st["start"]
    pend_since = {}                                 # أمر معلّق هون، والأساسي صار صفقة: من إيمتى
    last_err, last_mt, last_save, last_live = {}, 0, 0, 0
    while True:
        t0 = time.time()
        try:
            try:
                mt_ = os.path.getmtime(MASTER)
            except Exception:
                mt_ = 0
            if mt_ == last_mt and time.time() - last_live < 1:
                time.sleep(0.03)
                continue
            last_mt = mt_
            M = rjson(MASTER, None)
            if not M or time.time() - M.get("ts", 0) > 10:   # الأساسي واقف ← ما منعمل شي (ما منسكّر شي غلط)
                time.sleep(0.5)
                continue
            mpos = {p["t"]: p for p in M["pos"]}
            mord = {o["t"]: o for o in M["ord"]}
            spos, sord = {}, {}
            for p in mt5.positions_get() or []:
                k = tag_of(p.comment)
                if k:
                    spos[k] = p
            for o in mt5.orders_get() or []:
                k = tag_of(o.comment)
                if k:
                    sord[k] = o
            new = lambda x: x.get("ts", 0) >= start - 2 or x["t"] in done

            # 1) أوامر معلّقة
            for k, o in list(sord.items()):
                if k in mord:
                    m = mord[k]
                    i = mt5.symbol_info(o.symbol)
                    pt = (i.point if i else 0.00001) / 2
                    if abs(o.price_open - m["price"]) > pt or abs(o.sl - m["sl"]) > pt or abs(o.tp - m["tp"]) > pt:
                        send(dict(action=mt5.TRADE_ACTION_MODIFY, order=o.ticket, price=m["price"], sl=m["sl"], tp=m["tp"],
                                  type_time=mt5.ORDER_TIME_GTC))
                elif k in mpos:                    # الأساسي تفعّل وهون لسا معلّق
                    pend_since.setdefault(k, time.time())
                    if time.time() - pend_since[k] > 2:   # بعد ثانيتين: منلغيه ومنفتح بالسوق متل الأساسي
                        send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
                        pend_since.pop(k, None)
                else:                              # انلغى بالأساسي
                    send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
                    log("🗑 لغيت أمر", o.symbol, k)
            for k, m in mord.items():
                if k in sord or k in spos:         # الأوامر المعلّقة كلها (حتى القديمة): لسا ما تفعّلت، فسعرها نفسو
                    continue
                mt5.symbol_select(m["sym"], True)
                ok_, rc, cm = send(dict(action=mt5.TRADE_ACTION_PENDING, symbol=m["sym"], volume=vol(m["sym"], m["vol"]), type=m["type"],
                                       price=m["price"], sl=m["sl"], tp=m["tp"], magic=m["magic"], comment=TAG + str(k),
                                       type_time=mt5.ORDER_TIME_GTC, deviation=20))
                if ok_:
                    log("➕ أمر", m["sym"], m["type"], m["vol"], "على", m["price"])
                elif time.time() - last_err.get(k, 0) > 60:
                    last_err[k] = time.time()
                    log("⚠️ أمر ما انحط", m["sym"], rc, cm)

            # 2) صفقات مفتوحة
            for k, m in mpos.items():
                p = spos.get(k)
                if p is not None:
                    done.add(k)
                    i = mt5.symbol_info(p.symbol)
                    pt = (i.point if i else 0.00001) / 2
                    if abs(p.sl - m["sl"]) > pt or abs(p.tp - m["tp"]) > pt:   # الوقف/الهدف متل الأساسي
                        send(dict(action=mt5.TRADE_ACTION_SLTP, position=p.ticket, symbol=p.symbol, sl=m["sl"], tp=m["tp"]))
                    continue
                if k in done or k in sord:
                    continue                       # انفتحت هون وتسكّرت (بوقفها) أو لسا معلّقة
                mt5.symbol_select(m["sym"], True)
                tk = mt5.symbol_info_tick(m["sym"])
                if not tk:
                    continue
                buy = m["type"] == 0
                if not new(m) and m.get("open"):   # صفقة قديمة: منفتحها بس إذا السعر هلق متل سعر فتحها أو أحسن (ما منفتح بسعر أسوأ)
                    sp = tk.ask - tk.bid
                    if (tk.ask > m["open"] + sp) if buy else (tk.bid < m["open"] - sp):
                        continue
                ok_, rc, cm = send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=m["sym"], volume=vol(m["sym"], m["vol"]),
                                       type=mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL, price=tk.ask if buy else tk.bid,
                                       sl=m["sl"], tp=m["tp"], magic=m["magic"], comment=TAG + str(k), deviation=30,
                                       type_time=mt5.ORDER_TIME_GTC))
                if ok_:
                    done.add(k)
                    log("✅ فتحت", m["sym"], "شراء" if buy else "بيع", m["vol"])
                elif time.time() - last_err.get(k, 0) > 30:
                    last_err[k] = time.time()
                    log("⚠️ ما انفتحت", m["sym"], rc, cm)
            for k, p in spos.items():
                if k not in mpos:                  # تسكّرت بالأساسي ← منسكّرها هون
                    tk = mt5.symbol_info_tick(p.symbol)
                    if not tk:
                        continue
                    ok_, rc, cm = send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=p.symbol, volume=p.volume, position=p.ticket,
                                           type=mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY,
                                           price=tk.bid if p.type == 0 else tk.ask, deviation=50, magic=p.magic,
                                           type_time=mt5.ORDER_TIME_GTC))
                    if ok_:
                        log("❎ سكّرت", p.symbol, round(p.profit, 2))
                    elif time.time() - last_err.get(-k, 0) > 30:
                        last_err[-k] = time.time()
                        log("⚠️ ما تسكّرت", p.symbol, rc, cm)

            if time.time() - last_save > 10:
                last_save = time.time()
                keep = set(mpos) | set(mord)
                done = {x for x in done if x in keep} | {x for x in done if x in spos}
                st.update(done=sorted(done), saved=time.time())
                wjson(STATE, st)
            if time.time() - st.get("_cj", 0) > 20:
                st["_cj"] = time.time()
                try:
                    copy_journal()
                except Exception as e:
                    log("سجل النسخ:", repr(e)[:120])
            if time.time() - last_live > 1:
                last_live = time.time()
                a = mt5.account_info()
                if a:
                    sp = mt5.positions_get() or []
                    wjson(LIVE, dict(at=datetime.now(timezone.utc).isoformat(), login=a.login, server=a.server, balance=a.balance,
                                     equity=a.equity, profit=round(a.profit, 2), pos=len(sp), orders=len(mt5.orders_get() or []),
                                     copied=len([p for p in sp if tag_of(p.comment)]), lag_ms=round((time.time() - M.get("ts", 0)) * 1000),
                                     loop_ms=round((time.time() - t0) * 1000)))
        except Exception as e:
            log("خطأ:", repr(e)[:200])
            time.sleep(1)


if __name__ == "__main__":
    main()
