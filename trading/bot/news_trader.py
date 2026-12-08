# -*- coding: utf-8 -*-
"""📰 بوت الأخبار: بيشتغل بس وقت الأخبار القوية، وبيشتري أو بيبيع حسب ما السوق قرا الخبر.

  • الأخبار: رزنامة Forex Factory (الأحمر = القوي). الخطابات والعطل ما منتداولها (ما إلها لحظة محددة).
  • قبل الخبر بدقيقة ونص: بيحفظ السعر والسبريد العادي وحركة الدقيقة (ATR).
  • بعد الخبر (من الثانية 2 لحد الدقيقة 2): إذا السعر طار لفوق بقوة ← شراء. نزل بقوة ← بيع.
    «بقوة» = أكتر من 1.5 × حركة الدقيقة العادية و 6 × السبريد، وثبتت مرتين ورا بعض، والسبريد رجع طبيعي (حماية من الانزلاق).
  • العملات حسب عملة الخبر: دولار ← الدهب، EURUSD، USDJPY | يورو ← EURUSD، EURJPY | إسترليني ← GBPUSD، GBPJPY …
  • الستوب: نص حركة الخبر (أو أكتر)، واللوت محسوب لحتى الخسارة ما تتعدّى max_loss$.
  • كلشي متحرّك: ما في هدف ثابت. لما الربح يوصل نص الستوب ← الستوب على الدخول + سبريد (ما بتسكّر بالسالب)،
    وبعدها بيلحق أعلى سعر ويقرّب كل ما الربح كبر. وبعد ساعة إذا لسا مفتوحة بتتسكّر (مفعول الخبر خلص).
  • ⚡ (7/12/2026) أخبار مفاجئة مو بالرزنامة (ترامب، تصريحات…): إذا الدهب/EURUSD/USDJPY/GBPUSD طار بدقيقة أكتر من
    4× حركة الدقيقة العادية و8× السبريد، وثبتت مرتين ← بيدخل مع الحركة بنفس الستوب والإدارة (مرة كل 10 د للرمز).
  • الأخبار البرتقالية (medium) صارت شغّالة كمان.
  • DEMO_ONLY: ما بيشتغل على حساب حقيقي.
  الإعدادات (اختياري): news_cfg.json — max_loss, max_lot, enter_atr, window, hold_min, medium (true = الأخبار البرتقالية كمان)."""
import json
import os
import time
from datetime import datetime

import MetaTrader5 as mt5

import ffcal

HERE = os.path.dirname(os.path.abspath(__file__))
ACCT2 = os.environ.get("KO_ACCT") == "2"
MAGIC0 = 90300                                           # 90300–90399 (units.py)
DEMO_ONLY = True
FILLS = (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_RETURN)
CUR_SYMS = {"USD": ["XAUUSD", "EURUSD", "USDJPY"], "EUR": ["EURUSD", "EURJPY"], "GBP": ["GBPUSD", "GBPJPY"],
            "JPY": ["USDJPY"], "CAD": ["USDCAD"], "AUD": ["AUDUSD"], "NZD": ["NZDUSD"], "CHF": ["USDCHF"]}
ALL_SYMS = sorted({s for v in CUR_SYMS.values() for s in v})
SPIKE_SYMS = ["XAUUSD", "EURUSD", "USDJPY", "GBPUSD"]   # ⚡ أخبار مفاجئة (ترامب…): الدهب أولاً
SPIKE_ATR = 4.0                                           # حركة دقيقة أكبر من 4× حركة الدقيقة العادية = خبر
SKIP = ("speaks", "speech", "testifies", "press conference", "holiday", "minutes", "auction", "summit", "election")


def log(*a):
    print(datetime.now().strftime("%H:%M:%S"), *a, flush=True)


def rj(p, d):
    try:
        with open(p, encoding="utf-8") as h:
            return json.load(h)
    except Exception:
        return d


_C = [0.0, {}]


def cfg():
    if time.time() - _C[0] > 15:
        g = rj(os.path.join(HERE, "news_cfg.json"), {})
        _C[0], _C[1] = time.time(), dict(
            max_loss=float(min(200, max(1, g.get("max_loss", 15.0)))),
            max_lot=float(min(1.0, max(0.01, g.get("max_lot", 0.5)))),
            enter_atr=float(min(5, max(0.5, g.get("enter_atr", 1.5)))),
            window=int(min(600, max(20, g.get("window", 120)))),
            hold_min=int(min(240, max(5, g.get("hold_min", 60)))),
            medium=bool(g.get("medium", True)))            # 7/12: البرتقالية كمان (صاحب البوت: «من يومين ولا صفقة»)
    import kolab
    return dict(_C[1], max_loss=kolab.cap(_C[1]["max_loss"], mt5))   # 🧪 نسبة من الرصيد الحالي


# ===== الأخبار =====
_E = [0.0, []]


def events():
    """[(وقت الخبر، العملة، العنوان)] للأخبار القوية الجاية والقريبة"""
    if time.time() - _E[0] < 60:
        return _E[1]
    _E[0] = time.time()
    try:
        data, _ = ffcal.get()
    except Exception:
        data = []
    try:
        data = list(data or []) + list(ffcal.get_next() or [])           # الأسبوع الجاي كمان (لأول الأسبوع والسجل)
    except Exception:
        pass
    imp = {"high", "medium"} if cfg()["medium"] else {"high"}
    out = []
    for e in data or []:
        try:
            if str(e.get("impact", "")).lower() not in imp:
                continue
            title = str(e.get("title", ""))
            if any(w in title.lower() for w in SKIP):
                continue
            dt = datetime.fromisoformat(str(e["date"]))
            if dt.hour == 0 and dt.minute == 0:                   # «طول النهار» ما إلو وقت
                continue
            cur = str(e.get("country", "")).upper()
            if cur in CUR_SYMS:
                out.append((dt.timestamp(), cur, title))
        except Exception:
            pass
    _E[1] = sorted(set(out))
    return _E[1]


# ===== أدوات =====
def atr_m1(sym, before):
    """متوسط حركة الدقيقة (آخر 20 دقيقة قبل الخبر)"""
    import kolab                                                  # 🧪 B: فريم بالدور (1/5/15)، A: أحسن فريم من المختبر
    tfm = {1: mt5.TIMEFRAME_M1, 5: mt5.TIMEFRAME_M5, 15: mt5.TIMEFRAME_M15}.get(kolab.tf("news"), mt5.TIMEFRAME_M1)
    r = mt5.copy_rates_from_pos(sym, tfm, 0, 40)
    if r is None or len(r) < 22:
        return None
    rows = [x for x in r if x["time"] < before] or list(r)
    rows = rows[-21:]
    tr = [max(rows[i]["high"], rows[i - 1]["close"]) - min(rows[i]["low"], rows[i - 1]["close"]) for i in range(1, len(rows))]
    return sum(tr) / len(tr) if tr else None


def send(req):
    r = None
    for f in FILLS:
        req["type_filling"] = f
        r = mt5.order_send(req)
        if r is not None and r.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_PLACED):
            return True, r
        if r is None or r.retcode != 10030:
            break
    return False, r


def close(p, why):
    tk = mt5.symbol_info_tick(p.symbol)
    if not tk:
        return False
    ok, r = send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=p.symbol, volume=p.volume, position=p.ticket,
                      type=mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY, price=tk.bid if p.type == 0 else tk.ask,
                      deviation=100, magic=p.magic, comment="KO news " + why[:8], type_time=mt5.ORDER_TIME_GTC))
    return ok


def lot_for(sym, info, px, sl_d, c):
    per = abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, sym, 1.0, px, px - sl_d) or 0.0)   # خسارة لوت كامل عالستوب
    if per <= 0:
        return None
    stp = info.volume_step or 0.01
    lot = int(min(c["max_lot"], c["max_loss"] / per) / stp + 1e-9) * stp
    return round(lot, 2) if lot >= info.volume_min else None


PAUSED = True


def main():
    while not mt5.initialize():
        time.sleep(5)
    a = mt5.account_info()
    if a is None:
        log("❌ ما في حساب")
        return
    if DEMO_ONLY and a.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
        log("⛔ حساب حقيقي — بوت الأخبار مقفول (DEMO_ONLY)")
        while True:
            time.sleep(60)
    if PAUSED:  # (9/12) صاحب البوت: «عدّل كلشي لحتى ما عاد يخسرو» — بوت الأخبار خسر 4 من 4 يوم 8/12 (−11.66$). موقّف لحد المراجعة (رجّعو False)
        log("⏸ بوت الأخبار موقّف مؤقتاً (خسر 4 من 4 يوم 8/12) — الصفقات المفتوحة إن وجدت بتضل بستوبها")
        while True:
            time.sleep(300)
    syms = [s for s in ALL_SYMS if mt5.symbol_select(s, True) and mt5.symbol_info(s)]
    log(f"📰 بوت الأخبار شغّال على {a.login}{' (الحساب التاني)' if ACCT2 else ''} | {len(syms)} عملة")
    base = {}            # (وقت الخبر، العملة) ← {السعر قبل، السبريد العادي، ATR، تأكيد}
    done = set()         # (وقت الخبر، العملة) يلي تداولناها أو خلص وقتها
    meta = {}            # تذكرة ← {R، أعلى سعر، آخر تعديل}
    spk, spk_cool, spk_atr, spk_hit = {}, {}, {}, {}   # ⚡ الأخبار المفاجئة
    said_next = [0.0]
    while True:
        t0 = time.time()
        busy = False
        try:
            c = cfg()
            now = time.time()
            ev = events()

            # 1) الخبر الجاي (للسجل)
            nxt = [e for e in ev if e[0] > now]
            if nxt and now - said_next[0] > 3600:
                said_next[0] = now
                ts, cur, title = nxt[0]
                log(f"⏳ الخبر الجاي: {cur} {title} — {datetime.fromtimestamp(ts).strftime('%a %H:%M')} (بعد {int((ts - now) // 60)} د)")

            # 2) قبل الخبر ← حفظ السعر | بعدو ← دخول حسب الحركة
            todo = {}
            for ts, cur, title in ev:
                if ts - 95 <= now <= ts + c["window"]:
                    for s in CUR_SYMS[cur]:
                        if s in syms:
                            todo.setdefault((ts, s), []).append(f"{cur} {title}")
            for (ts, s), titles in todo.items():
                busy = True
                key = (ts, s)
                if key in done:
                    continue
                tk, info = mt5.symbol_info_tick(s), mt5.symbol_info(s)
                if not tk or not info:
                    continue
                mid, sp = (tk.bid + tk.ask) / 2, tk.ask - tk.bid
                b = base.get(key)
                if now < ts - 5:                                      # قبل الخبر: آخر سعر وأصغر سبريد
                    if b is None:
                        at = atr_m1(s, ts - 60)
                        if not at:
                            continue
                        b = base[key] = dict(p0=mid, sp0=sp, atr=at, hit=0, t_hit=0.0)
                        log(f"📰 {s}: مستعد لـ «{' + '.join(titles)[:70]}» — حركة الدقيقة {at:.{info.digits}f}")
                    b["p0"], b["sp0"] = mid, min(b["sp0"], sp) if b["sp0"] > 0 else sp
                    continue
                if b is None:                                         # البوت اشتغل بعد بداية الخبر: ما منعرف السعر قبل ← منترك
                    done.add(key)
                    continue
                if now < ts + 2:
                    continue
                if any(p.symbol == s and MAGIC0 <= p.magic < MAGIC0 + 100 for p in mt5.positions_get(symbol=s) or []):
                    done.add(key)
                    continue
                move = mid - b["p0"]
                thr = max(c["enter_atr"] * b["atr"], 6 * b["sp0"])
                calm = sp <= max(3 * b["sp0"], 0.25 * abs(move))     # السبريد رجع طبيعي
                if abs(move) >= thr and calm:
                    d = 1 if move > 0 else -1
                    if b["hit"] != d or now - b["t_hit"] > 3:
                        b["hit"], b["t_hit"] = d, now                 # أول مرة: منستنى تأكيد
                        continue
                    if now - b["t_hit"] < 0.4:
                        continue
                    import kolab
                    if kolab.blocked("news", s):                     # 🧪 A: ثبت بالمختبر إنها بتخسر
                        done.add(key)
                        log(f"⛔ {s}: المختبر بيقول الأخبار عهالعملة/هالساعة بتخسر — ما دخلت")
                        continue
                    px = tk.ask if d > 0 else tk.bid
                    sl_d = max(0.5 * abs(move), 1.2 * b["atr"], 3 * sp)
                    lot = lot_for(s, info, px, sl_d, c)
                    done.add(key)
                    if not lot:
                        log(f"⚠️ {s}: الحركة قوية بس حتى أصغر لوت بيخسر أكتر من {c['max_loss']}$ — ما دخلت")
                        continue
                    dg = info.digits
                    ok, r = send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=s, volume=lot, type=mt5.ORDER_TYPE_BUY if d > 0 else mt5.ORDER_TYPE_SELL,
                                      price=px, sl=round(px - d * sl_d, dg), deviation=max(10, int(2 * b["sp0"] / info.point)),
                                      magic=MAGIC0 + ALL_SYMS.index(s), comment="KO news", type_time=mt5.ORDER_TIME_GTC))
                    if not ok:
                        log(f"⚠️ {s}: الوسيط رفض الدخول ({getattr(r, 'retcode', '?')} {getattr(r, 'comment', '')})")
                        continue
                    fill = getattr(r, "price", 0) or px
                    meta[getattr(r, "order", 0)] = dict(R=sl_d, best=fill, t=0.0, seen=now)
                    if abs(fill - px) > info.point:                   # انزلاق: الستوب من سعر الدخول الحقيقي
                        for p in mt5.positions_get(symbol=s) or []:
                            if p.magic == MAGIC0 + ALL_SYMS.index(s):
                                mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=s, position=p.ticket,
                                                    sl=round(p.price_open - d * sl_d, dg), tp=0.0, magic=p.magic))
                    log(f"{'🟢 شراء' if d > 0 else '🔴 بيع'} {s} {lot} — الخبر حرّك السعر {move:+.{dg}f} (الحد {thr:.{dg}f}) | "
                        f"ستوب {sl_d:.{dg}f} (≈ -{c['max_loss']:.0f}$ بالكتير) | «{' + '.join(titles)[:60]}»")
                elif now > ts + c["window"] - 1:
                    done.add(key)
                    log(f"😴 {s}: الخبر ما حرّك السعر كفاية ({move:+.{info.digits}f}، بدنا {thr:.{info.digits}f}) — ما دخلت")

            # 2.5) ⚡ أخبار مفاجئة (ترامب، تصريحات، أي شي مو بالرزنامة — 7/12/2026): السعر طار فجأة بدقيقة ← منلحقو
            for s in SPIKE_SYMS:
                if s not in syms:
                    continue
                tk, info = mt5.symbol_info_tick(s), mt5.symbol_info(s)
                if not tk or not info:
                    continue
                mid, sp = (tk.bid + tk.ask) / 2, tk.ask - tk.bid
                hist = spk.setdefault(s, [])
                hist.append((now, mid))
                while hist and now - hist[0][0] > 75:
                    hist.pop(0)
                if now - spk_cool.get(s, 0) < 600 or not hist or now - hist[0][0] < 55:
                    continue
                if any(MAGIC0 <= p.magic < MAGIC0 + 100 for p in mt5.positions_get(symbol=s) or []):
                    continue
                if now - spk_atr.get(s, (0, 0))[0] > 60:
                    spk_atr[s] = (now, atr_m1(s, now - 60) or 0.0)
                at = spk_atr[s][1]
                if not at:
                    continue
                p60 = next((m_ for t_, m_ in hist if now - t_ <= 62), hist[0][1])
                move = mid - p60
                thr = max(SPIKE_ATR * at, 8 * sp)
                if abs(move) < thr or sp > 0.3 * abs(move):
                    spk_hit.pop(s, None)
                    continue
                d = 1 if move > 0 else -1
                h0 = spk_hit.get(s)
                if not h0 or h0[0] != d:
                    spk_hit[s] = (d, now)                        # أول مرة: منستنى تأكيد
                    continue
                if now - h0[1] < 0.5:
                    continue
                spk_hit.pop(s, None)
                spk_cool[s] = now
                px = tk.ask if d > 0 else tk.bid
                sl_d = max(0.5 * abs(move), 1.2 * at, 3 * sp)
                lot = lot_for(s, info, px, sl_d, c)
                if not lot:
                    log(f"⚡ {s}: حركة مفاجئة {move:+.{info.digits}f} بس حتى أصغر لوت بيخسر أكتر من {c['max_loss']:.1f}$ — ما دخلت")
                    continue
                dg = info.digits
                ok, r = send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=s, volume=lot, type=mt5.ORDER_TYPE_BUY if d > 0 else mt5.ORDER_TYPE_SELL,
                                  price=px, sl=round(px - d * sl_d, dg), deviation=max(10, int(3 * sp / info.point)),
                                  magic=MAGIC0 + ALL_SYMS.index(s), comment="KO news spike", type_time=mt5.ORDER_TIME_GTC))
                if ok:
                    meta[getattr(r, "order", 0)] = dict(R=sl_d, best=getattr(r, "price", 0) or px, t=0.0, seen=now)
                log(f"⚡ {'🟢 شراء' if d > 0 else '🔴 بيع'} {s} {lot}: خبر مفاجئ (مو بالرزنامة) — السعر طار {move:+.{dg}f} بدقيقة (الحد {thr:.{dg}f})"
                    + ("" if ok else f" — رفض {getattr(r, 'retcode', '?')}"))

            # 3) الصفقات المفتوحة: ستوب متحرّك، ما بتسكّر بالسالب بعد ما تربح
            for p in mt5.positions_get() or []:
                if not MAGIC0 <= p.magic < MAGIC0 + 100:
                    continue
                busy = True
                s = p.symbol
                tk, info = mt5.symbol_info_tick(s), mt5.symbol_info(s)
                if not tk or not info:
                    continue
                d = 1 if p.type == 0 else -1
                px = tk.bid if d > 0 else tk.ask
                sp = tk.ask - tk.bid
                m = meta.get(p.ticket)
                if m is None:                                         # بعد إعادة تشغيل: R من الستوب
                    r0 = abs(p.price_open - p.sl) if p.sl else 0
                    m = meta[p.ticket] = dict(R=r0 if (p.sl and (p.price_open - p.sl) * d > 0) else (atr_m1(s, now) or sp * 10) * 1.5,
                                              best=px, t=0.0)
                m["best"] = max(m["best"], px) if d > 0 else min(m["best"], px)
                R, gain = m["R"], (m["best"] - p.price_open) * d
                m.setdefault("seen", now)                             # عمر الصفقة من أول ما شفناها (وقت الوسيط مو UTC)
                if now - m["seen"] > c["hold_min"] * 60:
                    if close(p, "time"):
                        log(f"⌛ {s}: صار إلها {c['hold_min']} د ومفعول الخبر خلص — سكّرتها ({p.profit:+.2f}$)")
                        meta.pop(p.ticket, None)
                    continue
                if p.profit <= -c["max_loss"] * 1.3:                  # انزلاق كبير تحت الستوب
                    if close(p, "maxloss"):
                        log(f"🛑 {s}: الخسارة وصلت {p.profit:+.2f}$ — سكّرتها")
                        meta.pop(p.ticket, None)
                    continue
                if gain < 0.5 * R:
                    continue
                gap = 0.8 * R if gain < R else (0.5 * R if gain < 2 * R else 0.35 * R)
                want = m["best"] - d * gap
                be = p.price_open + d * max(sp, info.point * 5) * 1.5     # الدخول + سبريد: ما بتسكّر بالسالب
                want = max(want, be) if d > 0 else min(want, be)
                cur_sl = p.sl or (p.price_open - d * R)
                if (want - cur_sl) * d < max(0.05 * R, info.point * 3) or now - m["t"] < 0.5:
                    continue
                if abs(px - want) < (info.trade_stops_level + 2) * info.point:
                    continue
                r = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=s, position=p.ticket, sl=round(want, info.digits), tp=0.0, magic=p.magic))
                m["t"] = now
                if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE and now - m.get("said", 0) > 30:
                    m["said"] = now
                    log(f"🪢 {s}: الستوب لحق → {round(want, info.digits)} (الربح هلق {p.profit:+.2f}$، مضمون {'✅' if (want - p.price_open) * d > 0 else '—'})")

            for k in [k for k in base if k[0] < now - 3600]:
                base.pop(k, None)
            for k in [k for k in done if k[0] < now - 3600]:
                done.discard(k)
            live = {p.ticket for p in mt5.positions_get() or []}
            for t in [t for t in meta if t not in live]:
                meta.pop(t, None)
        except Exception as e:
            log("⚠️ خطأ:", repr(e)[:160])
            time.sleep(2)
        time.sleep(max(0.05, (0.2 if busy else 1.0) - (time.time() - t0)))


if __name__ == "__main__":
    main()
