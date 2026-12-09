# -*- coding: utf-8 -*-
"""↕️ اختراعك (فكرة صاحب البوت 7/12/2026): قناة متوسط القمم ومتوسط القيعان عالدقيقة — بوت لحالو، سريع وخاطف.

  • الخطين: متوسط أعلى سعر لآخر 20 شمعة دقيقة (فوق) ومتوسط أقل سعر (تحت).
  • أوامر مسبقة: Buy Limit عالخط التحتاني و Sell Limit عالفوقاني، بتلحق الخطين كل ثانيتين.
  • خاطف: الهدف 60% من عرض القناة (ما بيستنّى الخط التاني كلو)، والستوب ورا الخط بشوي (max(0.6×ATR، 2×سبريد)).
  • ذكي:
      - الترند (ميل EMA50): طالع قوي ← بس شراء عالقاع، نازل قوي ← بس بيع عالقمة، هادي ← الجهتين.
      - القناة أضيق من 4× السبريد ← ما بيحط أوامر (ما في ربح بعد السبريد).
      - السبريد فجأة كبر (أكبر من 2.5× وسطيّو) ← بيشيل الأوامر لحد ما يرجع.
      - أول ما الصفقة تربح قد السبريد: الستوب فوق الدخول (ما بتتسكّر سالب)، وبعدها بيقفل نص أعلى ربح.
      - طوّلت 15 دقيقة ← بتتسكّر. بعد ما تتسكّر بيرجع يحط الأوامر فوراً (الرابح بيتكرّر).
  • اللفّة كل ربع ثانية. اللوت بيصغر لحتى الخسارة ≤ kolab.cap (على A ≤ 2$)، وإذا ما زبط حتى عـ 0.01 بيتخطّى.
الإعدادات (اختياري): hilo_cfg.json {syms, lot, max_loss} — magic 90500–90599."""
import json
import os
import time
from datetime import datetime

import numpy as np
import MetaTrader5 as mt5

import kolab

HERE = os.path.dirname(os.path.abspath(__file__))
ACCT2 = os.environ.get("KO_ACCT") == "2"
MAGIC0 = 90500
DEMO_ONLY = True
N = 20                    # شمعات المتوسط
TP_FRAC = 0.9             # الهدف قرب الخط التاني (7/12: كان 60% والقفل السريع خلّا الربح سنتات والخسارة دولارين)
DIP = 0.25                # الأمر أبعد من الخط بـ 0.25×ATR: بيتفعّل بس عالنزلة/الطلعة الحقيقية وبسعر أحسن
SL_ATR = 1.2              # الستوب ورا الأمر بـ 1.2×ATR (كان 0.6 ← الضجيج كان يضربو)
MAX_AGE = 15 * 60         # أطول مدة للصفقة (بس إذا لسا ما قفلنا ربح؛ الرابحة المقفولة بتضل ماشية)
# (9/12) صاحب البوت: «اختراعي عم يربح ربح قليل كتير، خليه بلا هدف والستوب يطلع معو». امبارح: 22 ربحانة وسطيها +0.81$ و19 خسرانة −1.62$.
NO_TP = True              # بلا هدف: الصفقة بتمشي مع الحركة والستوب اللاحق هو يلي بيسكّرها
BE_R = 0.5                # لما الربح يوصل نص المخاطرة (R = بعد الستوب الأصلي): الستوب عالدخول + شوي (ما بتخسر)
TRAIL_R = 1.0             # من ربح 1R: الستوب بيلحق أعلى سعر ورا بـ 0.7R (كل ما طلع السعر بيطلع الستوب، وما بينزل أبداً)
TRAIL_GAP = 0.7
NEWS_BEFORE, NEWS_AFTER = 30 * 60, 45 * 60   # خبر قوي (High) عالدولار/عملة الرمز: ما في أوامر جديدة من نص ساعة قبل لـ 45 د بعد
LOOP = 0.25
REFRESH = 2.0             # كل قديش منلحّق الأوامر بالخطين


def log(*a):
    print(datetime.now().strftime("%H:%M:%S"), *a, flush=True)


def rj(p, d):
    try:
        with open(p, encoding="utf-8") as h:
            return json.load(h)
    except Exception:
        return d


def cfg():
    c = rj(os.path.join(HERE, "hilo_cfg.json"), {})
    import kolab
    syms = [s for s in (c.get("syms") or ["XAUUSD"]) if isinstance(s, str)][:5]
    return dict(syms=syms, lot=min(1.0, max(0.01, float(c.get("lot", 0.05 if ACCT2 else 0.10)))),
                max_loss=kolab.cap(min(100.0, max(0.5, float(c.get("max_loss", 8.0 if ACCT2 else 40.0)))), mt5, bot="hilo"))


def magic(i):
    return MAGIC0 + i


def ema(x, n):
    k, e = 2.0 / (n + 1), float(x[0])
    out = []
    for v in x:
        e = e + (float(v) - e) * k
        out.append(e)
    return np.array(out)


def levels(s):
    """الخطين + ATR + الترند من آخر شموع دقيقة مسكّرة."""
    r = mt5.copy_rates_from_pos(s, mt5.TIMEFRAME_M1, 1, 70)
    if r is None or len(r) < 60:
        return None
    h, l, c = r["high"], r["low"], r["close"]
    mh, ml = float(h[-N:].mean()), float(l[-N:].mean())
    tr = np.maximum(h[1:], c[:-1]) - np.minimum(l[1:], c[:-1])
    atr = float(tr[-14:].mean()) or (mh - ml)
    e = ema(c, 50)
    slope = (e[-1] - e[-6]) / max(atr, 1e-9)                 # ميل EMA50 بآخر 5 شمعات، بوحدات ATR
    trend = 1 if slope > 0.2 else -1 if slope < -0.2 else 0   # 7/12: كان 0.6 ← باع بالطلوع الهادي (+0.2…+0.33) وانضرب 3 مرات
    push = (float(c[-1]) - float(c[-4])) / max(atr, 1e-9)         # دفعة آخر 3 شمعات (بوحدات ATR)
    return dict(mh=mh, ml=ml, atr=atr, trend=trend, slope=round(slope, 2), push=round(push, 2),
                below=float(c[-1]) < ml, above=float(c[-1]) > mh)


def fill_send(req):
    for f in (mt5.ORDER_FILLING_RETURN, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_FOK):
        req["type_filling"] = f
        r = mt5.order_send(req)
        if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE:
            return r
        if r is None or r.retcode != 10030:
            return r
    return None


def lot_for(s, px, sl_d, c):
    info = mt5.symbol_info(s)
    per = abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, s, 1.0, px, px - sl_d) or 0.0)
    if not info or per <= 0:
        return None
    step = info.volume_step or 0.01
    v = min(c["lot"] * kolab.lot_mult("hilo_u"), c["max_loss"] / per)   # 📈 9/12: ×3 مع كل ربح
    v = int(v / step + 1e-9) * step
    v = max(info.volume_min, round(v, 2))
    if v * per > c["max_loss"] * 1.02:
        return None
    return v


def close_pos(p, why):
    tk = mt5.symbol_info_tick(p.symbol)
    if not tk:
        return False
    r = fill_send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=p.symbol, volume=p.volume, position=p.ticket,
                       type=mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY,
                       price=tk.bid if p.type == 0 else tk.ask, deviation=30, magic=p.magic, comment="KO hilo " + why,
                       type_time=mt5.ORDER_TIME_GTC))
    return r is not None and r.retcode == mt5.TRADE_RETCODE_DONE


def manage(p, info, tk, st, tp_d=None):
    """(9/12) بلا هدف: تعادل من 0.5R، ومن 1R الستوب بيلحق أعلى سعر ورا بـ 0.7R. المدة بتسكّر بس الصفقة يلي لسا ما قفلت ربح."""
    d = 1 if p.type == 0 else -1
    px = tk.bid if d > 0 else tk.ask
    sp = tk.ask - tk.bid
    g = st.setdefault(p.ticket, {"pk": 0.0})
    if "R" not in g:                                                   # المخاطرة الأصلية = بعد الستوب الأول عن الدخول
        g["R"] = abs(p.price_open - p.sl) if p.sl else max(10 * sp, 50 * info.point)
    R = max(g["R"], 3 * sp, 5 * info.point)
    mv = (px - p.price_open) * d
    g["pk"] = pk = max(g["pk"], mv)
    g.setdefault("t0", time.time())
    locked = bool(p.sl) and (p.sl - p.price_open) * d > 0
    if time.time() - g["t0"] > MAX_AGE and not locked:
        if close_pos(p, "time"):
            log(f"⏱ {p.symbol}: طوّلت 15 د بلا ربح مقفول — سكّرت {p.profit:+.2f}$")
        return
    want = None
    if pk >= max(BE_R * R, 2 * sp):
        want = p.price_open + d * max(2 * info.point, sp)              # 🛡 تعادل + سبريد
    if pk >= TRAIL_R * R:
        want = p.price_open + d * max(sp, pk - TRAIL_GAP * R)          # 🪜 بيلحق أعلى سعر ورا بـ 0.7R
    if want is None:
        return
    gap = max((getattr(info, "trade_stops_level", 0) or 0) * info.point, 3 * info.point)
    if (px - want) * d < gap:
        want = px - d * gap
    want = round(want, info.digits)
    if (want - p.price_open) * d < 0 or (p.sl and (want - p.sl) * d <= info.point):
        return
    r = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=p.symbol, position=p.ticket, sl=want, tp=0.0 if NO_TP else p.tp, magic=p.magic))
    if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE and time.time() - g.get("said", 0) > 10:
        g["said"] = time.time()
        log(f"🪜 {p.symbol}: الستوب طلع لـ {want} (أعلى حركة {pk:.2f} = {pk / R:.1f}R)")


_NEWS = [0.0, []]


def news_near(s):
    """خبر قوي (High) قريب على عملة من عملات الرمز (الدهب = دولار)؟ بيرجّع عنوانو أو None. الرزنامة المشتركة ffcal."""
    if time.time() - _NEWS[0] > 300:
        _NEWS[0] = time.time()
        ev = []
        try:
            import ffcal
            data, _ = ffcal.get()
        except Exception:
            data = []
        for e in data or []:
            if str(e.get("impact", "")).lower() == "high":
                try:
                    ev.append((datetime.fromisoformat(str(e["date"])).timestamp(), str(e.get("country", "")).upper(), str(e.get("title", ""))))
                except Exception:
                    pass
        _NEWS[1] = ev
    cur = {s[:3], s[3:6]} | ({"USD"} if s.startswith(("XAU", "XAG")) else set())
    now = time.time()
    for ts, c, t in _NEWS[1]:
        if c in cur and -NEWS_BEFORE <= now - ts <= NEWS_AFTER:
            return f"{c} {t}"
    return None


def main():
    while not mt5.initialize():
        time.sleep(5)
    a = mt5.account_info()
    if a is None:
        log("❌ ما في حساب")
        return
    if DEMO_ONLY and a.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
        log("⛔ حساب حقيقي — اختراعك مقفول (DEMO_ONLY)")
        while True:
            time.sleep(60)
    log(f"↕️ اختراعك شغّال على {a.login}{' (الحساب التاني)' if ACCT2 else ''} — قناة متوسط القمم والقيعان عالدقيقة، أوامر مسبقة، لفّة كل ربع ثانية")
    st, lv, last_ref, sp_avg, said, known = {}, {}, {}, {}, {}, {}
    c, c_t = cfg(), time.time()
    while True:
        t0 = time.time()
        try:
            if time.time() - c_t > 30:
                c, c_t = cfg(), time.time()
            for i, s in enumerate(c["syms"]):
                mt5.symbol_select(s, True)
                info, tk = mt5.symbol_info(s), mt5.symbol_info_tick(s)
                if info is None or tk is None:
                    continue
                m = magic(i)
                my = [p for p in (mt5.positions_get(symbol=s) or []) if p.magic == m]
                orders = [o for o in (mt5.orders_get(symbol=s) or []) if o.magic == m]
                sp = tk.ask - tk.bid
                sp_avg[s] = sp if s not in sp_avg else sp_avg[s] * 0.98 + sp * 0.02
                # صفقات تسكّرت ← نتيجتها
                for t in [t for t in known if t not in {p.ticket for p in my} and known[t] == s]:
                    known.pop(t, None)
                    st.pop(t, None)
                    ds = mt5.history_deals_get(position=t) or []
                    pl = sum(x.profit + x.commission + x.swap for x in ds if x.entry in (1, 3))
                    log(f"{'💵' if pl > 0 else '🛑'} {s}: سكّرت {pl:+.2f}$ — برجع بحط الأوامر فوراً")
                    last_ref[s] = 0
                for p in my:
                    known[p.ticket] = s
                    manage(p, info, tk, st)
                if my:                                           # في صفقة ← الأوامر التانية بتنشال
                    for o in orders:
                        mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
                    continue
                if time.time() - last_ref.get(s, 0) < REFRESH:
                    continue
                last_ref[s] = time.time()
                L = levels(s)
                if L is None:
                    continue
                mh, ml, atr = L["mh"], L["ml"], L["atr"]
                width = mh - ml
                why = None
                nw = news_near(s)
                if kolab.blocked("hilo_u", s):
                    why = "بيتعلّم بالحساب التاني (عم يخسر هونيك) — بيرجع لما يربح"
                elif nw:
                    why = f"خبر قوي قريب: {nw[:50]}"
                elif width < 4 * sp:
                    why = f"القناة ضيقة ({width:.2f} < 4× السبريد)"
                elif sp > 2.5 * max(sp_avg[s], info.point):
                    why = f"السبريد فجأة كبر ({sp:.2f})"
                if why:
                    for o in orders:
                        mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
                    if time.time() - said.get("w" + s, 0) > 600:
                        said["w" + s] = time.time()
                        log(f"⏸ {s}: {why} — ما حطيت أوامر")
                    continue
                sl_d = max(SL_ATR * atr, 3 * sp)
                minD = ((getattr(info, "trade_stops_level", 0) or 0) + 3) * info.point
                plan = {}
                bl, sl_lvl = ml - DIP * atr, mh + DIP * atr
                # ذكي: ما منشتري والسعر عم يكسر لتحت بقوة (مسكّر تحت الخط أو دفعة > 1 ATR لتحت)، والعكس للبيع
                if L["trend"] >= 0 and not L["below"] and L["push"] > -1.0 and tk.ask > bl + minD:
                    plan[mt5.ORDER_TYPE_BUY_LIMIT] = (bl, 1)
                if L["trend"] <= 0 and not L["above"] and L["push"] < 1.0 and tk.bid < sl_lvl - minD:
                    plan[mt5.ORDER_TYPE_SELL_LIMIT] = (sl_lvl, -1)
                have = {o.type: o for o in orders}
                for o in orders:
                    if o.type not in plan:
                        mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket))
                for typ, (px, d) in plan.items():
                    px_ = round(px, info.digits)
                    sl_ = round(px - d * sl_d, info.digits)
                    tp_ = 0.0 if NO_TP else round((ml + (1 - TP_FRAC) * width) if d < 0 else (mh - (1 - TP_FRAC) * width), info.digits)
                    o = have.get(typ)
                    if o is None:
                        vol = lot_for(s, px, sl_d, c)
                        if vol is None:
                            if time.time() - said.get("cap" + s, 0) > 600:
                                said["cap" + s] = time.time()
                                log(f"⏸ {s}: الستوب ({sl_d:.2f}) أكبر من حد الخسارة {c['max_loss']:.2f}$ حتى عـ أصغر لوت — تخطّيت")
                            continue
                        r = mt5.order_send(dict(action=mt5.TRADE_ACTION_PENDING, symbol=s, volume=vol, type=typ, price=px_, sl=sl_, tp=tp_,
                                                magic=m, comment="KO hilo", type_time=mt5.ORDER_TIME_GTC, type_filling=mt5.ORDER_FILLING_RETURN))
                        ok = r is not None and r.retcode == mt5.TRADE_RETCODE_DONE
                        if time.time() - said.get(f"p{s}{typ}", 0) > (120 if ok else 600):
                            said[f"p{s}{typ}"] = time.time()
                            log(f"{'↕️' if ok else '⚠️'} {s}: {'Buy Limit' if d > 0 else 'Sell Limit'} {vol} على {px_} | هدف {tp_} | وقف {sl_} "
                                f"(ترند {L['slope']:+.2f})" + ("" if ok else f" — {getattr(r, 'retcode', None)} {getattr(r, 'comment', '')}"))
                    elif abs(o.price_open - px) > max(0.15 * atr, 2 * info.point):
                        mt5.order_send(dict(action=mt5.TRADE_ACTION_MODIFY, order=o.ticket, price=px_, sl=sl_, tp=tp_, type_time=mt5.ORDER_TIME_GTC))
        except Exception as e:
            log("⚠️ خطأ:", repr(e)[:160])
            time.sleep(1)
        time.sleep(max(0.05, LOOP - (time.time() - t0)))


if __name__ == "__main__":
    main()
