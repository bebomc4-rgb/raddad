# -*- coding: utf-8 -*-
"""🧑‍🎓 التلميذ: بوت بيتعلّم من صفقاتك اليدوية بس (رابحة وخاسرة، من الحسابين)، وبيتداول لحالو.

من وين بيتعلّم: manual_learn.json بس (الفيد بيسجّل كل صفقة يدوية + وضع السوق لحظة الفتح).
صفقاتو هوي بتنكتب بـ mimic_learn.json للمتابعة، بس ما بيتعلّم منها (طلب صاحب البوت 7/12/2026).
كل صفقة بتنحط بـ «حالة» = (شراء/بيع، وين السعر من مدى آخر 15 د: تحت/نص/فوق، آخر شمعة: معك/عكسك).
  ✅ حالة ربحت فيها كتير (≥ 4 صفقات، نجاح ≥ 65%، معدل موجب) ← بيفوت لما تتكرر.
  ⛔ حالة خسرت فيها (نجاح < 50% أو معدل سالب) ← ما بيفوت أبداً (أخطاءك).
الهدف والستوب والمدة من صفقاتك الرابحة: الهدف = نص حركة الرابحة، الستوب = 75% من أسوأ شي بتتحمّلو بالرابحة،
وإذا ما مشيت لصالحو خلال مدتك المعتادة (صفقاتك يلي طوّلت خسرت) بيسكّرها. وبعد ما تمشي شوي: الستوب عالدخول.
🪜 الستوب بيلحق الربح (7/12/2026): تعادل + سبريد من 35% من الهدف، ومن 60% بيقفل 50% من أعلى ربح (65% بعد الهدف، 75% بعد ضعفو)،
والهدف عند الوسيط 3 أضعاف ← الربح بيكبر والصفقة يلي ربحت ما بتتسكّر خاسرة.
الإعدادات: mimic_cfg.json {lot, max_loss} — magic 90400–90499."""
import json
import os
import time
from datetime import datetime, timezone

import numpy as np
import MetaTrader5 as mt5

import ffcal

HERE = os.path.dirname(os.path.abspath(__file__))
ACCT2 = os.environ.get("KO_ACCT") == "2"
DK = r"Z:\opt\raddad\data\kobot"
SRC = [os.path.join(DK, "manual_learn.json"), os.path.join(DK, "manual_learn_acct2_archive.json")]   # 10/12: الحساب التاني انحذف، وصفقاتو اليدوية انحفظت بالأرشيف
OWN = os.path.join(DK, "acct2" if ACCT2 else "", "mimic_learn.json")
OWN_ALL = [os.path.join(DK, "mimic_learn.json"), os.path.join(DK, "acct2", "mimic_learn.json")]   # أغلاطو بالحسابين
MAGIC0 = 90400
DEMO_ONLY = True
FILLS = (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_RETURN)
MIN_SAMPLES = 30


def log(*a):
    print(datetime.now().strftime("%H:%M:%S"), *a, flush=True)


def rj(p, d):
    try:
        with open(p, encoding="utf-8") as h:
            return json.load(h)
    except Exception:
        return d


def wj(p, o):
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as h:
        json.dump(o, h, ensure_ascii=False)
    os.replace(tmp, p)


def cfg():
    c = rj(os.path.join(HERE, "mimic_cfg.json"), {})
    import kolab                                                  # 🧪 أقصى خسارة = نسبة من الرصيد الحالي
    return dict(lot=min(2.0, max(0.01, float(c.get("lot", 0.05)))), max_loss=kolab.cap(min(200.0, max(1.0, float(c.get("max_loss", 10.0)))), mt5, pct_override=1.0))   # التلميذ: 1% من الرصيد (A رجع لوت 0.03)


# ===== وضع السوق (نفس حساب الفيد man_feat) =====
def feat(sym):
    r = mt5.copy_rates_from_pos(sym, mt5.TIMEFRAME_M1, 0, 40)
    if r is None or len(r) < 22:
        return None
    c, h, l, o = r["close"], r["high"], r["low"], r["open"]
    atr = float(np.mean(h[-15:] - l[-15:])) or 1e-9
    ema = c[0]
    for x in c:
        ema = ema + (x - ema) * 2 / 21
    hi, lo = float(h[-15:].max()), float(l[-15:].min())
    return dict(tr=1 if c[-1] > ema else -1, pos=(float(c[-1]) - lo) / max(1e-9, hi - lo), last=1 if c[-1] >= o[-1] else -1,
                mom=float(c[-1] - c[-4]) / atr)


def key(buy, f):
    p = f["pos"]
    zone = ("رجعة" if (buy and p < 0.4) or (not buy and p > 0.6) else "لحاق" if (buy and p > 0.6) or (not buy and p < 0.4) else "نص")
    cand = "عكسك" if (f["last"] > 0) != buy else "معك"
    return f"{'شراء' if buy else 'بيع'}|{zone}|شمعة {cand}"


_PP = {}


def per_price(sym, lot=1.0):
    """كم دولار بتساوي حركة 1 بالسعر للوت المعطى"""
    k = (sym, lot)
    if k not in _PP:
        tk = mt5.symbol_info_tick(sym)
        v = mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, sym, lot, tk.ask, tk.ask + 1.0) if tk else None
        if not v:
            return 0.0
        _PP[k] = abs(v)
    return _PP[k]


# ===== التعلّم =====
_M = {"t": 0.0, "m": None}


def model(sym):
    if time.time() - _M["t"] < 60 and _M["m"] is not None:
        return _M["m"].get(sym)
    _M["t"] = time.time()
    S = []
    for p in SRC:
        S += [dict(x, src="إنت") for x in rj(p, {}).get("t", []) if x.get("f")]
    O = []                                                               # 🧑‍🎓 صفقاتو هوي (الحسابين): من أغلاطو كمان
    for p in OWN_ALL:
        O += [x for x in rj(p, {}).get("t", []) if x.get("f") and x.get("lot")]
    out = {}
    for s in {x["sym"] for x in S}:
        A = [x for x in S if x["sym"] == s]
        if len(A) < MIN_SAMPLES:
            continue
        pp = per_price(s)
        if not pp:
            continue
        mv = lambda v, x: (v or 0.0) / (pp * max(0.01, x["lot"]))       # دولار ← حركة بالسعر
        W = [x for x in A if x["pl"] > 0]
        if len(W) < 10:
            continue
        tp = float(np.median([mv(x["pl"], x) for x in W]))
        sl = float(np.percentile([abs(mv(x.get("mae"), x)) for x in W], 75))
        durs = sorted(x.get("dur") or 0 for x in W)
        T = int(min(180, max(30, durs[int(len(durs) * 0.75)])))
        B = {}
        for x in A:
            k = key(x["buy"], x["f"])
            b = B.setdefault(k, dict(n=0, w=0, net=0.0, own=0, own_net=0.0))
            b["n"] += 1
            b["w"] += x["pl"] > 0
            b["net"] += mv(x["pl"], x)                                    # بالسعر (مشان اللوتات المختلفة)
        for x in O:                                                       # أغلاطو وصحّو هوي بنفس الحالة
            if x.get("sym") != s:
                continue
            b = B.setdefault(key(x["buy"], x["f"]), dict(n=0, w=0, net=0.0, own=0, own_net=0.0))
            b["own"] += 1
            b["own_l"] = b.get("own_l", 0) + (x["pl"] < 0)
            b["own_net"] += mv(x["pl"], x)
        good, bad = set(), set()
        for k, b in B.items():
            wr, avg = (b["w"] / b["n"], b["net"] / b["n"]) if b["n"] else (0.0, 0.0)
            if (b["n"] >= 4 and (wr < 0.5 or avg < 0)) or (b.get("own_l", 0) >= 3 and b["own_net"] < 0):
                # ⛔ غلطك، أو غلطتو هوي 3 مرات بنفس الحالة ← ما بيعيدها (رجعت 7/12: بلاها صار يعيد نفس الغلطة ويخسر).
                # التلميذ ما بيوقف: بيضل يفوت بالحالات الصح.
                bad.add(k)                                             # ⛔ غلطك، أو غلطتو هوي 3 مرات ومجموعها خسران
            elif b["n"] >= 4 and wr >= 0.65 and avg > 0:
                good.add(k)                                            # ✅ بس يلي صح عندك وما غلط فيه هوي
        out[s] = dict(tp=tp, sl=max(sl, tp * 1.2), T=T, good=good, bad=bad, B=B, n=len(A))
    _M["m"] = out
    return out.get(sym)


_N = [0.0, []]


def news_block(sym):
    if time.time() - _N[0] > 300:
        _N[0] = time.time()
        ev = []
        try:
            data, _ = ffcal.get()
        except Exception:
            data = []
        for e in data or []:
            if str(e.get("impact", "")).lower() == "high":
                try:
                    ev.append((datetime.fromisoformat(str(e["date"])).timestamp(), str(e.get("country", "")).upper()))
                except Exception:
                    pass
        _N[1] = ev
    c = {sym[:3], sym[3:6]} | ({"USD"} if sym.startswith(("XAU", "XAG")) else set())
    return any(cur in c and -600 <= time.time() - ts <= 900 for ts, cur in _N[1])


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


# ===== 🪜 الستوب بيلحق الربح (طلب صاحب البوت 7/12/2026: «رفاع الستوب معو كل ما زاد الربح، المهم ما تسكّر خاسرة») =====
BE_AT = 0.35          # لما الحركة لصالحي توصل 35% من الهدف (وعالأقل ضعف السبريد) ← الستوب عالدخول + سبريد: ما بتتسكّر خاسرة
TRAIL_FROM = 0.6      # من 60% من الهدف: الستوب بيلحق أعلى ربح وبيقفل جزء منو، وكل ما زاد الربح بيقفل أكتر
LOCKS = ((2.0, 0.75), (1.0, 0.65), (0.0, 0.5))   # (أعلى حركة ÷ الهدف ≥ x) ← بيقفل هالنسبة من أعلى حركة
TP_FAR = 1.0          # 7/12: رجع الهدف متل ما كان (ربحو كان من الهدف السريع)، والستوب بيضل يلحق الربح قبل الهدف


def trail(p, s, info, tk, M, tr, d, px, sp):
    """🪜 بيطلّع الستوب مع الربح وما بيرجّعو لورا. بيرجّع True إذا حرّك شي."""
    move = (px - p.price_open) * d                                   # قديش مشي السعر لصالحي
    tr["pk"] = pk = max(tr.get("pk", 0.0), move)
    tp, pt = M["tp"], info.point
    gap = max((getattr(info, "trade_stops_level", 0) or 0) * pt, sp, 2 * pt)   # أقرب مسافة بيقبلها الوسيط من السعر
    want = None
    if pk >= max(BE_AT * tp, 2 * sp):
        want = p.price_open + d * sp                                 # 🛡 تعادل + سبريد: ما عاد في خسارة
    if pk >= TRAIL_FROM * tp:
        k = next(v for x, v in LOCKS if pk >= x * tp)
        want = p.price_open + d * max(sp, k * pk)                    # 🪜 بيقفل نسبة من أعلى ربح، وبتكبر مع الربح
    tp_far = round(p.price_open + d * TP_FAR * tp, info.digits)
    new_tp = tp_far if (not p.tp or (tp_far - p.tp) * d > pt) else p.tp   # الصفقات القديمة: الهدف بيبعد لـ 3 أضعاف
    new_sl = p.sl
    if want is not None:
        want = round(want, info.digits)
        if (px - want) * d < gap:                                    # لصيق كتير بالسعر: الوسيط بيرفض ← منترك مسافة
            want = round(px - d * gap, info.digits)
        if (not p.sl or (want - p.sl) * d > pt) and (want - p.price_open) * d >= 0:
            new_sl = want
    if new_sl == p.sl and new_tp == p.tp:
        return False
    r = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=s, position=p.ticket, sl=new_sl or 0.0, tp=new_tp, magic=p.magic))
    ok = r is not None and r.retcode == mt5.TRADE_RETCODE_DONE
    if ok and new_sl != p.sl and time.time() - tr.get("said", 0) > 20:
        tr["said"] = time.time()
        lock_usd = abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY if d > 0 else mt5.ORDER_TYPE_SELL, s, p.volume, p.price_open, new_sl) or 0.0)
        log(f"🪜 {s}: الستوب صار {new_sl} — مضمون {lock_usd:+.2f}$ (أعلى ربح وصل {tr.get('mfe', 0.0):+.2f}$)")
    return ok


def close(p, why):
    tk = mt5.symbol_info_tick(p.symbol)
    if not tk:
        return False
    ok, _ = send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=p.symbol, volume=p.volume, position=p.ticket,
                      type=mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY, price=tk.bid if p.type == 0 else tk.ask,
                      deviation=50, magic=p.magic, comment="KO mimic " + why[:12], type_time=mt5.ORDER_TIME_GTC))
    return ok


def main():
    while not mt5.initialize():
        time.sleep(5)
    a = mt5.account_info()
    if a is None:
        log("❌ ما في حساب")
        return
    if DEMO_ONLY and a.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
        log("⛔ حساب حقيقي — التلميذ مقفول (DEMO_ONLY)")
        while True:
            time.sleep(60)
    log(f"🧑‍🎓 التلميذ شغّال على {a.login}{' (الحساب التاني)' if ACCT2 else ''} — بيتعلّم من صفقاتك اليدوية")
    own = rj(OWN, {"t": []})
    track, said, pause, losses = {}, {}, {}, {}
    while True:
        t0 = time.time()
        try:
            c = cfg()
            _ = model("")
            syms = sorted(_M["m"] or {})
            if not syms and time.time() - said.get("wait", 0) > 1800:
                said["wait"] = time.time()
                n_ = sum(len(rj(p, {}).get("t", [])) for p in SRC)
                log(f"⏳ لسا عم اتعلّم: {n_} صفقة يدوية — بدي {MIN_SAMPLES} عالأقل على رمز واحد (منها 10 رابحة)")
            mine = [p for p in mt5.positions_get() or [] if MAGIC0 <= p.magic < MAGIC0 + 100]
            # 📒 صفقاتي يلي تسكّرت ← بتنضاف للتعلّم (أخطائي كمان)
            live = {p.ticket for p in mine}
            for tkt in [t for t in track if t not in live]:
                x = track.pop(tkt)
                own["t"].append(x)
                own["t"] = own["t"][-500:]
                wj(OWN, own)
                s_ = x["sym"]
                if x["pl"] < 0:
                    losses[s_] = losses.get(s_, 0) + 1
                    log(f"❌ {s_} {'شراء' if x['buy'] else 'بيع'}: {x['pl']:+.2f}$ — سجّلتها غلطة للتعلّم ({key(x['buy'], x['f'])}) — بكمّل بلا وقفة")
                else:
                    losses[s_] = 0
                    log(f"✅ {s_} {'شراء' if x['buy'] else 'بيع'}: {x['pl']:+.2f}$")
                _M["t"] = 0.0
            for s in set(syms) | {p.symbol for p in mine}:
                M = model(s)
                info, tk = mt5.symbol_info(s), mt5.symbol_info_tick(s)
                if not info or not tk:
                    continue
                sp = tk.ask - tk.bid
                pos = [p for p in mine if p.symbol == s]
                # إدارة المفتوحة: نقطة التعادل + وقت متل وقتك
                for p in pos:
                    d = 1 if p.type == 0 else -1
                    px = tk.bid if d > 0 else tk.ask
                    tr = track.setdefault(p.ticket, dict(sym=s, buy=d > 0, lot=p.volume, open_t=datetime.now(timezone.utc).isoformat(),
                                                          pl=0.0, mfe=0.0, mae=0.0, dur=0, f=said.get("f:" + s)))
                    tr["pl"] = round(p.profit + p.swap, 2)
                    tr["mfe"], tr["mae"] = max(tr["mfe"], tr["pl"]), min(tr["mae"], tr["pl"])
                    age = int(tk.time - p.time)                      # بتوقيت السيرفر
                    tr["dur"] = age
                    if M:
                        trail(p, s, info, tk, M, tr, d, px, sp)
                    if M and age >= M["T"] and p.profit <= 0 and not (p.sl and (p.sl - p.price_open) * d >= 0):
                        if close(p, "time"):
                            log(f"⏱ {s}: صرلها {age} ث وما مشيت لصالحي (صفقاتك يلي طوّلت خسرت) — سكّرتها {p.profit:+.2f}$")
                if pos or not M:
                    continue
                if time.time() < pause.get(s, 0) or time.time() - said.get("in:" + s, 0) < 60:
                    continue
                if news_block(s):
                    continue
                if sp > 0.5 * M["tp"]:                                # ربحك المحسوب أصلاً بعد السبريد
                    if time.time() - said.get("sp:" + s, 0) > 1800:
                        said["sp:" + s] = time.time()
                        log(f"↔️ {s}: السبريد ({sp:.{info.digits}f}) كبير على هدفي ({M['tp']:.{info.digits}f}) — ما بفوت")
                    continue
                f = feat(s)
                if not f:
                    continue
                import kolab
                if kolab.blocked("mimic", s):                      # 🧪 A: ثبت بالمختبر إنها بتخسر
                    continue
                for buy in (True, False):
                    k = key(buy, f)
                    if k in M["bad"] or k not in M["good"]:
                        continue
                    pp = per_price(s)
                    lot = c["lot"]
                    if pp and pp * lot * M["sl"] > c["max_loss"]:
                        lot = c["max_loss"] / (pp * M["sl"])
                    vs = info.volume_step or 0.01
                    lot = round(max(info.volume_min, int(lot / vs) * vs), 2)
                    if pp and pp * lot * M["sl"] > c["max_loss"] * 1.05:
                        continue
                    d = 1 if buy else -1
                    px = tk.ask if buy else tk.bid
                    ok, r = send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=s, volume=lot, type=mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL,
                                      price=px, sl=round(px - d * M["sl"], info.digits), tp=round(px + d * TP_FAR * M["tp"], info.digits),
                                      deviation=20, magic=MAGIC0, comment="KO mimic", type_time=mt5.ORDER_TIME_GTC))
                    said["in:" + s] = time.time()
                    if ok:
                        said["f:" + s] = f
                        b = M["B"][k]
                        log(f"🧑‍🎓 {s} {'شراء' if buy else 'بيع'} {lot}: متلك «{k}» (ربحت فيها {b['w']}/{b['n']}) | ستوب {M['sl']:.{info.digits}f} | "
                            f"🪜 الستوب بيلحق الربح (تعادل من {BE_AT * M['tp']:.{info.digits}f}) | بسكّر بعد {M['T']} ث إذا ما مشيت")
                    else:
                        pause[s] = time.time() + 300
                        log(f"⚠️ {s}: الوسيط رفض ({getattr(r, 'retcode', '?')} {getattr(r, 'comment', '')}) — بجرّب بعد 5 د")
                    break
            if time.time() - said.get("sum", 0) > 3600 and _M["m"]:
                said["sum"] = time.time()
                for s_, M_ in _M["m"].items():
                    log(f"🧠 {s_}: {M_['n']} صفقة • بفوت بـ: {', '.join(sorted(M_['good'])) or 'لسا ولا حالة'} • ما بفوت بـ: {', '.join(sorted(M_['bad'])) or '—'}")
        except Exception as e:
            log("⚠️ خطأ:", repr(e)[:160])
            time.sleep(2)
        time.sleep(max(0.1, 1.0 - (time.time() - t0)))


if __name__ == "__main__":
    main()
