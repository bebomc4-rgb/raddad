# لوحة بوت التداول (K FAST ← /kobot.html): كل ثانيتين بيقرا MT5 وبيكتب data/kobot/live.json
# (الحساب، الصفقات المفتوحة، الأوامر، صفقات اليوم، الأخبار، سرعة الاتصال بالـ ms)، وبينفّذ أوامر اللوحة (cmd.json).
import json
import os
import socket
import time
from datetime import datetime, timedelta, timezone

import MetaTrader5 as mt5
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
D = r"Z:\opt\raddad\data\kobot"
ACCT2 = os.environ.get("KO_ACCT") == "2"     # نسخة اللوحة للحساب التاني: كل ملفاتها بـ data/kobot/acct2، وبلا EA (ملفات الـ EA مشتركة بين الـ MT5ين)
if ACCT2:
    D = os.path.join(D, "acct2")
    os.makedirs(D, exist_ok=True)
LIVE, CMD = os.path.join(D, "live.json"), os.path.join(D, "cmd.json")


try:
    import units as _units                                   # 🧩 بوتات إضافية (units.py): مجال الـ magic والاسم
except Exception:
    _units = None


def _unit(m):
    try:
        return _units.of(m) if _units else (None, None)
    except Exception:
        return None, None


def is_ko(m):
    m = m - 1000000 if 1000000 <= m < 2000000 else m
    return 76000 <= m <= 77299 or 78000 <= m <= 90299 or _unit(m)[0] is not None


def who(m):
    if 1000000 <= m < 2000000:
        return "الكسر ب"
    if 88000 <= m <= 88999:
        return "الكسر أ"
    if 76000 <= m <= 77299:
        return "الصياد"
    if 78300 <= m <= 78398 or 81200 <= m <= 81339:           # دونشيان (strategies.magic_of("donch", …))
        return "دونشيان"
    if 78000 <= m <= 89999:
        return "استراتيجية"
    if 90000 <= m <= 90299:
        return "الشبكة"
    k, v = _unit(m)
    if k:
        return v.get("who") or k
    return "يدوي"


def wjson(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, path)


LAST_ERR = [None]


def close_pos(p):
    """بيسكّر صفقة. بيجرّب أنواع التنفيذ الثلاثة (كل رمز بيقبل نوع: FOK أو IOC أو RETURN) وبيحفظ سبب الرفض."""
    for fill in (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_RETURN):
        tk = mt5.symbol_info_tick(p.symbol)
        if not tk:
            LAST_ERR[0] = ("tick", p.symbol)
            return False
        r = mt5.order_send(dict(action=mt5.TRADE_ACTION_DEAL, symbol=p.symbol, volume=p.volume, position=p.ticket,
                                type=mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY,
                                price=tk.bid if p.type == 0 else tk.ask, deviation=50, magic=p.magic, comment="KO panel",
                                type_time=mt5.ORDER_TIME_GTC, type_filling=fill))
        if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE:
            return True
        LAST_ERR[0] = (r.retcode, r.comment) if r is not None else ("none", str(mt5.last_error()))
        if r is not None and r.retcode != 10030:   # 10030 = نوع التنفيذ مو مقبول ← جرّب الجاي. غير هيك ما في داعي نعيد
            return False
    return False


# EA KO_Fast جوّا MT5: بيبعت كل التسكيرات سوا (async). إذا مو شغّال منرجع للطريقة العادية (وحدة ورا التانية)
COMMON = os.path.join(os.environ.get("APPDATA") or r"C:\users\raddad\AppData\Roaming", "MetaQuotes", "Terminal", "Common", "Files")


def ea_alive():
    if ACCT2:
        return False
    try:
        with open(os.path.join(COMMON, "ko_hb.txt")) as h:
            return time.time() - int((h.read().strip() or "0").split("|")[0]) < 5
    except Exception:
        return False


def guard_alive():
    try:
        with open(os.path.join(D, "guard_hb.txt")) as h:
            return time.time() - int(h.read().strip() or 0) < 6
    except Exception:
        return False


def ea_ver():
    try:
        with open(os.path.join(COMMON, "ko_hb.txt")) as h:
            f = h.read().strip().split("|")
        return f[1] if len(f) > 1 else "1.00"
    except Exception:
        return None


def ea_close(what, bot, ticket, targets):
    """بيبعت الأمر للـ EA وبينطر لحد ما تختفي الصفقات (لحد 3 ث). بيرجّع (عدد المسكّرة، الخطأ) أو None إذا ما رد."""
    cid = "%d" % (time.time() * 1000)
    try:
        os.remove(os.path.join(COMMON, "ko_res.txt"))
    except Exception:
        pass
    tmp = os.path.join(COMMON, "ko_cmd.tmp")
    with open(tmp, "w") as h:
        h.write("%s|%s|%s|%s" % (cid, what, bot or "", ticket or 0))
    os.replace(tmp, os.path.join(COMMON, "ko_cmd.txt"))
    end, got = time.time() + 1.0, None
    while time.time() < end:
        try:
            with open(os.path.join(COMMON, "ko_res.txt")) as h:
                f = h.read().strip().split("|")
            if f[0] == cid:
                got = f
                break
        except Exception:
            pass
        time.sleep(0.01)
    if got is None:
        try:
            os.remove(os.path.join(COMMON, "ko_cmd.txt"))
        except Exception:
            pass
        return None
    end = time.time() + 5                     # الـ EA بيكتب ko_done.txt لما الوسيط يأكّد آخر تسكير (الوقت الحقيقي)
    while got[1] != "0" and time.time() < end:
        try:
            with open(os.path.join(COMMON, "ko_done.txt")) as h:
                f = h.read().strip().split("|")
            if f[0] == cid:
                err = ("EA", got[3]) if got[2] != "0" else None
                return int(f[1]), err, round(int(f[2]) / 1000), round(int(got[4]) / 1000)
        except Exception:
            pass
        time.sleep(0.005)
    end = time.time() + 3
    while time.time() < end:
        still = {p.ticket for p in mt5.positions_get() or []} & targets
        if not still:
            break
        time.sleep(0.02)
    err = ("EA", got[3]) if got[2] != "0" else None
    return len(targets - ({p.ticket for p in mt5.positions_get() or []} & targets)), err, None, None


def bot_of(m):
    if 1000000 <= m < 2000000:
        return "B"
    if 76000 <= m <= 77299:
        return "hunter"
    if 78000 <= m <= 89999:
        return "A"
    if 90000 <= m <= 90299:
        return "grid"
    return _unit(m)[0]


def wanted(b):
    if os.path.exists(os.path.join(D, "off")):
        return False
    try:
        with open(os.path.join(D, "bots.json"), encoding="utf-8") as h:
            return bool(json.load(h).get(b, 1))
    except Exception:
        return True


def run_cmd(c):
    r = _run_cmd(c)
    r["ms"] = round((time.time() - r.pop("_t0")) * 1000)
    return r


def place_manual(c, res):
    a = mt5.account_info()
    if a is None or a.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:   # DEMO_ONLY
        res["err"] = ("demo", "الحساب مو تجريبي — الأوامر من اللوحة مقفولة")
        return res
    sym = str(c.get("sym") or "XAUUSD").upper()[:20]
    mt5.symbol_select(sym, True)
    info, tk = mt5.symbol_info(sym), mt5.symbol_info_tick(sym)
    if not info or not tk:
        res["err"] = ("sym", f"الرمز {sym} مو موجود")
        return res
    buy = c.get("side") == "buy"
    px, tp, sl = (float(c.get(k) or 0) for k in ("px", "tp", "sl"))
    vs = info.volume_step or 0.01
    lot = round(min(5.0, max(info.volume_min, round(float(c.get("lot") or 0.01) / vs) * vs)), 2)
    ref = tk.ask if buy else tk.bid
    ent = px or ref
    d = 1 if buy else -1
    if tp and (tp - ent) * d <= 0:
        res["err"] = ("tp", f"الهدف لازم يكون {'فوق' if buy else 'تحت'} سعر الدخول ({round(ent, info.digits)})")
        return res
    if sl and (ent - sl) * d <= 0:
        res["err"] = ("sl", f"الستوب لازم يكون {'تحت' if buy else 'فوق'} سعر الدخول")
        return res
    dg = info.digits
    if not px:
        req = dict(action=mt5.TRADE_ACTION_DEAL, type=mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL, price=ref, deviation=50)
        kind = "فوري"
    else:
        if buy:
            typ, kind = (mt5.ORDER_TYPE_BUY_LIMIT, "Buy Limit") if px < tk.ask else (mt5.ORDER_TYPE_BUY_STOP, "Buy Stop")
        else:
            typ, kind = (mt5.ORDER_TYPE_SELL_LIMIT, "Sell Limit") if px > tk.bid else (mt5.ORDER_TYPE_SELL_STOP, "Sell Stop")
        req = dict(action=mt5.TRADE_ACTION_PENDING, type=typ, price=round(px, dg))
    req.update(symbol=sym, volume=lot, sl=round(sl, dg) if sl else 0.0, tp=round(tp, dg) if tp else 0.0, magic=0,
               comment="KO panel يدوي", type_time=mt5.ORDER_TIME_GTC)
    r = None
    for fill in ((mt5.ORDER_FILLING_RETURN,) if px else (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_RETURN)):
        req["type_filling"] = fill
        r = mt5.order_send(req)
        if r is not None and r.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_PLACED):
            break
        if r is None or r.retcode != 10030:
            break
    ok = r is not None and r.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_PLACED)
    res["closed"] = 1 if ok else 0
    res["placed"] = dict(sym=sym, side="شراء" if buy else "بيع", kind=kind, lot=lot, px=round(px, dg) if px else round(ref, dg),
                         tp=tp or None, sl=sl or None, ticket=getattr(r, "order", None) or getattr(r, "deal", None))
    if not ok:
        res["err"] = (getattr(r, "retcode", "none"), getattr(r, "comment", "") or str(mt5.last_error()))
    exp = float(c.get("exp") or 0)
    if ok and exp > time.time():                 # ⏱ وقت الصفقة (حافة المستطيل): بعدو بينلغى الأمر أو بتتسكّر الصفقة
        tk_ = getattr(r, "order", 0) or getattr(r, "deal", 0)
        if tk_:
            dl = dl_load()
            dl[str(tk_)] = exp
            wjson(DLF, dl)
            res["placed"]["exp"] = datetime.fromtimestamp(exp, timezone.utc).isoformat()
    print(datetime.now().strftime("%H:%M:%S"), f"✋ أمر من اللوحة: {res['placed']}", "✅" if ok else f"⚠️ {res.get('err')}", flush=True)
    return res


DLF = os.path.join(D, "manual_deadlines.json")


def dl_load():
    try:
        with open(DLF, encoding="utf-8") as h_:
            return json.load(h_)
    except Exception:
        return {}


_DL = [0.0]


def deadline_check():
    """⏱ الأوامر/الصفقات اليدوية يلي إلها وقت: خلص الوقت ← منلغي الأمر المعلّق أو منسكّر الصفقة"""
    if time.time() - _DL[0] < 1:
        return
    _DL[0] = time.time()
    dl = dl_load()
    if not dl:
        return
    now, ch = time.time(), False
    pos = {}
    for p in mt5.positions_get() or []:
        pos[str(p.ticket)] = p
        pos.setdefault(str(getattr(p, "identifier", p.ticket)), p)
    ords = {str(o.ticket): o for o in mt5.orders_get() or []}
    for k, exp in list(dl.items()):
        if k not in pos and k not in ords:            # تسكّرت أو انلغت قبل الوقت ← منشيلها
            dl.pop(k)
            ch = True
            continue
        if now < exp:
            continue
        if k in ords:
            r_ = mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=int(k)))
            ok_ = r_ is not None and r_.retcode == mt5.TRADE_RETCODE_DONE
            print(datetime.now().strftime("%H:%M:%S"), f"⏱ خلص وقت الأمر {k} — {'لغيتو' if ok_ else 'ما قدرت الغيه'}", flush=True)
        else:
            p = pos[k]
            ok_ = close_pos(p)
            print(datetime.now().strftime("%H:%M:%S"), f"⏱ خلص وقت الصفقة {p.symbol} {k} — {'سكّرتها' if ok_ else 'ما قدرت سكّرها'} ({p.profit:+.2f}$)", flush=True)
        if ok_:
            dl.pop(k)
            ch = True
    if ch:
        wjson(DLF, dl)


def _run_cmd(c):
    """c = {"do": ..., "bot": "A"/"B"/"hunter" (اختياري), "at": ms}. بس صفقات البوت (مو اليدوي)."""
    what, bot = c.get("do"), c.get("bot")
    res = {"_t0": time.time(), "do": what, "bot": bot, "by": c.get("by"), "id": c.get("id"), "at": datetime.now(timezone.utc).isoformat()}
    if c.get("at") and time.time() * 1000 - c["at"] > 10 * 60 * 1000:
        res["skipped"] = "قديم"          # أمر انبعت من أكتر من 10 دقايق (كان كلشي واقف) ← ما منفّذو
        return res
    if what == "reset_pl":                    # 🔄 «صفّر الأرباح» من اللوحة: بداية عدّ جديدة من هلق (الصفقات القديمة بتضل بالسجل)
        a = mt5.account_info()
        if a is None:
            res["err"] = ("mt5", "MT5 مو جاهز")
            return res
        e = dict(t=time.time(), balance=round(a.balance, 2), login=a.login, at=datetime.now(timezone.utc).isoformat())
        wjson(EPF, e)
        _EP[0], _EP[1] = time.time(), e
        _PS[0], WEEK[0] = 0.0, 0.0                 # الأرقام بتنحسب من جديد بالدورة الجاية
        res["reset"] = e
        return res
    if what == "place":                       # ✋ أمر يدوي من اللوحة: شراء/بيع بسعر محدّد (Limit/Stop لحالو) أو فوري، مع هدف وستوب
        return place_manual(c, res)
    if what == "cancel_order":                # إلغاء أمر معلّق بالرقم
        r_ = mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=int(c.get("t") or 0)))
        res["closed"] = 1 if r_ is not None and r_.retcode == mt5.TRADE_RETCODE_DONE else 0
        if not res["closed"]:
            res["err"] = (getattr(r_, "retcode", "none"), getattr(r_, "comment", ""))
        return res
    mine = lambda m: is_ko(m) and (bot is None or bot_of(m) == bot)
    if c.get("by") == "retry":               # إعادة المحاولة بتلغي أوامر البوتات الواقفة بس (مو بوت رجّعتو تشغّلو بعدين)
        mine = lambda m, f=mine: f(m) and not wanted(bot_of(m))
    if what in ("close_all", "close_win", "close_lose", "close_manual", "close_ticket") and ea_alive():
        tk_ = int(c.get("t") or 0)
        tg = set()
        for p in mt5.positions_get() or []:
            if what == "close_ticket":
                ok_ = p.ticket == tk_
            elif what == "close_manual":
                ok_ = not is_ko(p.magic)
            else:
                ok_ = mine(p.magic) and (what == "close_all" or (what == "close_win" and p.profit > 0) or (what == "close_lose" and p.profit < 0))
            if ok_:
                tg.add(p.ticket)
        r_ = ea_close(what, bot, tk_, tg) if tg else (0, None, None, None)
        if r_ is not None:
            res["closed"], res["via"] = r_[0], "⚡ EA"
            if len(r_) > 2 and r_[2] is not None:
                res["broker_ms"], res["send_ms"] = r_[2], r_[3]   # من البعت لتأكيد الوسيط لآخر صفقة / وقت بعت الكل
            if r_[1]:
                res["err"] = r_[1]
            if len(tg) > r_[0]:
                res["left"] = len(tg) - r_[0]
            if what != "close_all":
                return res
            what = "cancel_orders"                # close_all: الصفقات تسكّرت، بقي الأوامر المعلّقة
    if what == "close_manual":               # زر «سكّر اليدوي»: الصفقات يلي مو من البوت
        res["closed"] = sum(close_pos(p) for p in mt5.positions_get() or [] if not is_ko(p.magic))
        left = [p for p in mt5.positions_get() or [] if not is_ko(p.magic)]
        if left:
            res["left"], res["err"] = len(left), LAST_ERR[0]
    if what == "close_ticket":               # زر «سكّر» جنب كل صفقة باللوحة (حتى اليدوية)
        ok = [close_pos(p) for p in mt5.positions_get() or [] if p.ticket == int(c.get("t") or 0)]
        res["closed"] = sum(ok)
        if not ok:
            res["err"] = ("—", "الصفقة مو موجودة")
        elif not res["closed"]:
            res["err"] = LAST_ERR[0]
    if what in ("close_all", "close_win", "close_lose"):
        n, LAST_ERR[0] = 0, None
        for p in mt5.positions_get() or []:
            if not mine(p.magic):
                continue
            if what == "close_win" and p.profit <= 0 or what == "close_lose" and p.profit >= 0:
                continue
            n += close_pos(p)
        res["closed"] = n
        if LAST_ERR[0]:
            res["err"] = LAST_ERR[0]
    if what in ("close_all", "cancel_orders"):
        k = left = 0
        for _ in range(3):                   # البوت ممكن يحط أمر جديد بنفس اللحظة ← منعيد لحد 3 مرات
            todo = [o for o in mt5.orders_get() or [] if mine(o.magic)]
            if not todo:
                break
            for o in todo:
                r = mt5.order_send(dict(action=mt5.TRADE_ACTION_REMOVE, order=o.ticket, symbol=o.symbol, magic=o.magic))
                if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE:
                    k += 1
                else:                        # سبب الرفض بيطلع باللوحة (مثلاً السوق مسكّر)
                    res["err"] = (r.retcode, r.comment) if r is not None else ("none", str(mt5.last_error()))
                    if r is not None and r.retcode == 10018:   # السوق مسكّر (استراحة الدهب اليومية) ← منعيد كل دقيقة لحد ما يفتح
                        wjson(os.path.join(D, "retry_%s.json" % (bot or "all")), dict(do="cancel_orders", bot=bot, by="retry", after=time.time() + 60))
                        res["retry"] = True
            time.sleep(0.3)
        left = len([o for o in mt5.orders_get() or [] if mine(o.magic)])
        res["cancelled"], res["left"] = k, left
    return res


def do_cmd():
    """بينفّذ cmd.json (من اللوحة) و cmd_stop_<بوت>.json (من run-bots لما يوقف بوت). بيرجّع آخر نتيجة."""
    out = None
    try:
        files = sorted(f for f in os.listdir(D) if f.startswith("cmd") and f.endswith(".json") and f != "cmd_result.json")
    except Exception:
        return None
    try:
        files += sorted(f for f in os.listdir(D) if f.startswith("retry_") and f.endswith(".json"))
    except Exception:
        pass
    for f in files:
        path = os.path.join(D, f)
        try:
            with open(path, encoding="utf-8") as h:
                c = json.load(h)
            if c.get("after", 0) > time.time():
                continue
            os.remove(path)
        except Exception:
            continue
        r = run_cmd(c)
        if r.get("id"):                          # أمر من اللوحة ← النتيجة فوراً للخادم (بينطرها)
            try:
                wjson(os.path.join(D, "cmd_result.json"), r)
            except Exception:
                pass
        if out is None or out.get("by") in ("stop", "retry") or r.get("by") not in ("stop", "retry"):
            out = r
    return out


def has_cmd():
    try:
        return any((f.startswith("cmd") and f.endswith(".json") and f != "cmd_result.json") or f == "cfg_req.json" for f in os.listdir(D))
    except Exception:
        return False


_PING = [0.0, None]


def tcp_ping(host="access.metatrader5.com", port=443):
    """بينغ حقيقي: وقت فتح اتصال لسيرفر MetaQuotes (كل 30 ث). MT5 جوّا Wine بيرجّع رقم وهمي (10000)."""
    if time.time() - _PING[0] < 30:
        return _PING[1]
    _PING[0] = time.time()
    best = None
    for _ in range(3):
        try:
            t = time.perf_counter()
            with socket.create_connection((host, port), timeout=3):
                ms = (time.perf_counter() - t) * 1000
            best = ms if best is None else min(best, ms)
        except Exception:
            pass
    _PING[1] = round(best, 1) if best is not None else None
    return _PING[1]


_NEWS_C = [0.0, []]


def news():
    """كل أخبار الأسبوع (وكل القوى: قوي/متوسط/ضعيف/عطلة) من يوم امبارح لقدّام + الأسبوع الجاي إذا انتشر. كل دقيقة."""
    if time.time() - _NEWS_C[0] < 60:
        return _NEWS_C[1]
    _NEWS_C[0] = time.time()
    try:
        import ffcal                                     # ملف مشترك للحسابين (ffcal.CACHE)، وبيتحدّث إذا قديم
        ev = list(ffcal.get()[0] or [])
    except Exception:
        ev = []
    try:
        import ffcal
        ev += ffcal.get_next()
    except Exception:
        pass
    now, out, seen = datetime.now(timezone.utc), [], set()
    for e in ev:
        try:
            t = datetime.fromisoformat(e["date"]).astimezone(timezone.utc)
        except Exception:
            continue
        k = (e.get("date"), e.get("country"), e.get("title"))
        if k in seen or (t - now).total_seconds() < -7 * 86400:
            continue
        seen.add(k)
        out.append(dict(t=t.isoformat(), cur=e.get("country"), title=e.get("title"), imp=e.get("impact"),
                        fc=e.get("forecast"), prev=e.get("previous"), act=e.get("actual")))
    out.sort(key=lambda x: x["t"])
    _NEWS_C[1] = out[:300]
    return _NEWS_C[1]


# ===== لوحة التحكم: إعدادات البوتات (العملات، اللوت، أقصى خسارة) =====
CFG_REQ = os.path.join(D, "cfg_req.json")


def rj(name, d):
    try:
        with open(os.path.join(HERE, name), encoding="utf-8") as h:
            return json.load(h)
    except Exception:
        return d


def wj(name, obj):
    wjson(os.path.join(HERE, name), obj)


_CN = [0.0, None]


def cfg_now():
    if time.time() - _CN[0] < 5 and _CN[1] is not None:
        return _CN[1]
    _CN[0], _CN[1] = time.time(), _cfg_now()
    return _CN[1]


def _cfg_now():
    sm, sc, al, mp = rj("straddle_mode.json", {}), rj("straddle_cfg.json", {}), rj("allowed_symbols.json", {}), rj("manual_pairs.json", {})
    a_syms = [x for x in ([sm.get("A")] + list(sm.get("A_more") or [])) if x]
    a_syms = [x for x in a_syms if x in (mp.get("straddle") or a_syms)]
    return dict(A=dict(syms=a_syms, lot=sc.get("lot_A", 0.03), max_loss=sc.get("max_loss_A", 15.0), lock_from=sc.get("lock_from_A", 1.0)),
                B=dict(sym=sm.get("B") or "", lot=sc.get("lot_B", 0.17), max_loss=sc.get("max_loss_B", 40.0), lock_from=sc.get("lock_from_B", 1.0)),
                keep=round((1 - float(sc.get("give_pct", 0.5))) * 100),
                sessions_only=bool(sc.get("sessions_only", True)),
                tp_mult=float(sc.get("tp_mult", 1.0)),
                hunter=dict(syms=list(al.get("hunter_only") or []), allday=not al.get("hunter_windows")))


def num(v, lo, hi, d):
    try:
        return round(min(hi, max(lo, float(v))), 2)
    except Exception:
        return d


def apply_cfg():
    """بيطبّق cfg_req.json (من اللوحة) على ملفات البوت. البوتات بتقراها لحالها (الكسر خلال 30 ث، الصياد والعملات خلال ثواني)."""
    try:
        with open(CFG_REQ, encoding="utf-8") as h:
            r = json.load(h)
        os.remove(CFG_REQ)
    except Exception:
        return None
    cur, known = _cfg_now(), set(SYMS[1] or [])
    _CN[0] = 0.0                                   # بعد التطبيق اللوحة بتقرا الجديد فوراً
    ok = lambda xs: [x for x in dict.fromkeys(str(y).upper() for y in xs or []) if not known or x in known]
    A, B, H = r.get("A") or {}, r.get("B") or {}, r.get("hunter") or {}
    a_syms = ok(A.get("syms", cur["A"]["syms"]))
    b_sym = (ok([B.get("sym", cur["B"]["sym"])]) or [""])[0] if B.get("sym", cur["B"]["sym"]) else ""
    sc = rj("straddle_cfg.json", {})
    sc.update(lot_A=num(A.get("lot"), 0.01, 1.0, cur["A"]["lot"]), max_loss_A=num(A.get("max_loss"), 1, 500, cur["A"]["max_loss"]),
              lot_B=num(B.get("lot"), 0.01, 1.0, cur["B"]["lot"]), max_loss_B=num(B.get("max_loss"), 1, 500, cur["B"]["max_loss"]),
              lock_from_A=num(A.get("lock_from"), 0.1, 1000, cur["A"]["lock_from"]), lock_from_B=num(B.get("lock_from"), 0.1, 1000, cur["B"]["lock_from"]),
              give_pct=round(1 - num(r.get("keep"), 10, 90, cur["keep"]) / 100, 2),
              sessions_only=bool(r["sessions_only"]) if "sessions_only" in r else cur["sessions_only"],
              tp_mult=num(r.get("tp_mult"), 0.5, 5.0, cur["tp_mult"]))
    wj("straddle_cfg.json", sc)
    sm = rj("straddle_mode.json", {})
    first = "XAUUSD" if "XAUUSD" in a_syms else (a_syms[0] if a_syms else "")
    sm.update(A=first, A_more=[x for x in a_syms if x != first], B=b_sym)
    wj("straddle_mode.json", sm)
    mp = rj("manual_pairs.json", {})
    mp["straddle"] = a_syms
    wj("manual_pairs.json", mp)
    al = rj("allowed_symbols.json", {})
    al.setdefault("only", {})["straddle"] = sorted(set(a_syms) | ({b_sym} if b_sym else set()))
    if "syms" in H:
        al["hunter_only"] = ok(H["syms"])
    if "allday" in H:                              # الصياد 24 ساعة ← منخبّي ساعاتو (ومنرجّعها إذا رجع)
        if H["allday"]:
            if al.get("hunter_windows"):
                al["hunter_windows_saved"] = al.pop("hunter_windows")
        elif not al.get("hunter_windows"):
            al["hunter_windows"] = al.get("hunter_windows_saved") or [[600, 840], [960, 1020]]
    wj("allowed_symbols.json", al)
    return datetime.now(timezone.utc).isoformat()


SYMS = [0.0, []]


def symbols():
    if time.time() - SYMS[0] > 300 or not SYMS[1]:
        SYMS[0] = time.time()
        try:
            import kosyms
            SYMS[1] = list(kosyms.active(mt5))
        except Exception:
            pass
    return SYMS[1]


_OFF = [0.0, 7200]


def srv_off():
    """فرق وقت سيرفر الوسيط عن UTC (MetaQuotes = EET: +2 شتوي، +3 صيفي). أوقات MT5 بتجي بتوقيت السيرفر."""
    if time.time() - _OFF[0] > 300:
        _OFF[0] = time.time()
        try:
            best = max((mt5.symbol_info_tick(x).time for x in ("EURUSD", "XAUUSD", "USDJPY") if mt5.symbol_info_tick(x)), default=0)
            o = round((best - time.time()) / 1800) * 1800
            if best and 0 <= o <= 4 * 3600 and abs(best - o - time.time()) < 120:   # بس إذا السوق مفتوح (التيك جديد)
                _OFF[1] = o
        except Exception:
            pass
    return _OFF[1]


def utc_iso(t):
    return datetime.fromtimestamp(t - srv_off(), timezone.utc).isoformat()


DAM = 3 * 3600                     # توقيت دمشق للأيام
SYMW = [0.0, {}]                   # 📊 كل عملة (آخر 7 أيام): عدد، رابحة، خاسرة، صافي، ولكل بوت


def sym_add(sy, sym, w, pl):
    r = sy.setdefault(sym, dict(n=0, w=0, l=0, net=0.0, win=0.0, loss=0.0, by={}))
    r["n"] += 1
    r["net"] += pl
    if pl > 0:
        r["w"] += 1
        r["win"] += pl
    else:
        r["l"] += 1
        r["loss"] += pl
    r["by"][w] = r["by"].get(w, 0.0) + pl


def sym_fin(sy):
    for r in sy.values():
        r["net"], r["win"], r["loss"] = round(r["net"], 2), round(r["win"], 2), round(r["loss"], 2)
        r["by"] = {k: round(v, 2) for k, v in r["by"].items()}
    return sy
_PT = {}                           # 📐 رقم الصفقة (position) ← وقت فتحها UTC (لفريم الصفقة)


def tf_of(w, ts):
    """📐 فريم الصفقة (بالدقايق) حسب البوت يلي فتحها ووقت الفتح (kolab: B بالدور، A من المختبر). None = يدوي أو مو معروف."""
    try:
        import kolab
        b = kolab.NAME.get(w)
        return kolab.tf(b, ts) if b and ts else None
    except Exception:
        return None


_PM = {}                           # رقم الصفقة (position) ← magic يلي فتحها (إذا سكّرتها إنت بإيدك، الربح بينحسب للبوت يلي فتحها)


def opener(d):
    """magic البوت يلي فتح الصفقة (مش يلي سكّرها): التسكير من الموبايل/اللوحة بيجي بـ magic 0"""
    if d.entry == 0:
        _PM[d.position_id] = d.magic
        return d.magic
    if is_ko(d.magic):
        return d.magic
    return _PM.get(d.position_id, d.magic)


def by_hand(d):
    return d.entry in (1, 3) and d.reason in (0, 1, 2) and is_ko(_PM.get(d.position_id, 0))   # بوت فتحها وإنت سكّرتها
WEEK = [0.0, []]


def week():
    """آخر 7 أيام: ربح كل يوم لكل بوت (بتوقيت دمشق). كل دقيقة."""
    if time.time() - WEEK[0] < 60:
        return WEEK[1]
    WEEK[0] = time.time()
    try:
        now = datetime.now(timezone.utc)
        ds = mt5.history_deals_get(datetime.fromtimestamp(now.timestamp() - 8 * 86400, timezone.utc),
                                   datetime.fromtimestamp(now.timestamp() + srv_off() + 120, timezone.utc)) or []   # لحد هلق بتوقيت السيرفر
        days = {}
        for d in ds:
            if d.entry == 0:
                _PM[d.position_id] = d.magic
                _PT[d.position_id] = d.time - srv_off()
        for d in ds:
            if d.entry not in (1, 3) or d.type not in (0, 1):
                continue
            k = datetime.fromtimestamp(d.time - srv_off() + DAM, timezone.utc).strftime("%Y-%m-%d")   # وقت السيرفر ← UTC ← دمشق
            w = who(opener(d))
            if d.time - srv_off() < ep_t():              # 🔄 قبل بداية العدّ
                continue
            if w == "يدوي":                              # 🙈 اليدوي منسي من الأرقام (طلب صاحب البوت 7/12/2026)
                continue
            row = days.setdefault(k, {})
            row[w] = round(row.get(w, 0.0) + d.profit + d.commission + d.swap, 2)
            row["n"] = row.get("n", 0) + 1
        WEEK[1] = [dict(day=k, **v) for k, v in sorted(days.items(), reverse=True)[:7]]
        sy = {}
        for d in ds:
            if d.entry not in (1, 3) or d.type not in (0, 1):
                continue
            pl = d.profit + d.commission + d.swap
            if who(opener(d)) != "يدوي" and d.time - srv_off() >= ep_t():
                sym_add(sy, d.symbol, who(opener(d)), pl)
        SYMW[1] = sym_fin(sy)
    except Exception:
        pass
    return WEEK[1]


# ===== حد الخسارة اليومي (اختياري من اللوحة: data/kobot/risk.json {"daily_pct": 0|2|3|5}) =====
DAYF, OFF = os.path.join(D, "day.json"), os.path.join(D, "off")


def day_guard(a, today_pl=None):
    """يوم الوسيط: رصيد البداية، وإذا الخسارة (الإيكويتي − رصيد البداية) وصلت الحد ← وقف البوتات (off = limit:اليوم) مرة وحدة باليوم.
    يوم جديد ← إذا الوقف كان من الحد، بترجع البوتات لحالها."""
    day = datetime.fromtimestamp(time.time() + DAM, timezone.utc).strftime("%Y-%m-%d")   # يوم دمشق (متل باقي اللوحة)
    try:
        with open(DAYF, encoding="utf-8") as h:
            st = json.load(h)
    except Exception:
        st = {}
    if st.get("day") != day:
        st = dict(day=day, start=a.balance, hit=None)
        try:
            with open(OFF, encoding="utf-8") as h:
                if h.read().startswith("limit:"):
                    os.remove(OFF)                 # يوم جديد: الحد بيرجع من الصفر والبوتات بترجع تشتغل
        except Exception:
            pass
        wjson(DAYF, st)
    try:
        with open(os.path.join(D, "risk.json"), encoding="utf-8") as h:
            pct = float(json.load(h).get("daily_pct") or 0)
    except Exception:
        pct = 0.0
    if today_pl is not None:                       # نتيجة اليوم = المسكّر من نص ليل دمشق + العائم (رصيد أول اليوم = الرصيد − المسكّر اليوم)
        st["start"] = round(a.balance - today_pl, 2)
    e = epoch(a)                                   # 🔄 بداية العدّ اليوم ← الحد بينحسب من رصيدها، وأي وقف قبلها بينلغى
    dam0 = (int(time.time()) + DAM) // 86400 * 86400 - DAM
    if e and float(e.get("t", 0)) >= dam0 and e.get("balance") is not None:
        st["start"] = float(e["balance"])
        h0 = st.get("hit") or {}
        lim0 = round(st["start"] * pct / 100, 2) if pct > 0 else None
        if h0 and (lim0 is None or abs(float(h0.get("lim") or 0) - lim0) > 0.01):   # الوقف انحسب على رصيد غير بداية العدّ ← ملغى
            st["hit"] = None
            wjson(DAYF, st)
            try:
                with open(OFF, encoding="utf-8") as h:
                    lim_off = h.read().startswith("limit:")
                if lim_off:
                    os.remove(OFF)
            except Exception:
                pass
    pl = round(a.equity - st["start"], 2)
    lim = round(st["start"] * pct / 100, 2) if pct > 0 else None
    if lim and pl <= -lim and not st.get("hit"):
        st["hit"] = dict(at=datetime.now(timezone.utc).isoformat(), pl=pl, lim=lim)
        wjson(DAYF, st)
        with open(OFF, "w", encoding="utf-8") as h:
            h.write("limit:" + day)                # run-bots.sh بيوقّف البوتات وبيلغي أوامرهن المعلّقة
    return dict(day=day, start=st["start"], pl=pl, pct=pct, lim=lim, hit=st.get("hit"))


# ===== 📋 نسخ الصفقات: اللقطة صارت ببرنامج لحالو (kobot_master.py) — هالدوال ما عادت تنستعمل هون =====
COPYF, MASTERF = os.path.join(D, "copy1.json"), os.path.join(D, "master.json")
_CP = [0.0, False, 0.0, False]   # آخر فحص، شغّال؟، آخر فحص اتصال، متصل؟


def copy_on():
    if time.time() - _CP[0] > 2:
        _CP[0] = time.time()
        try:
            with open(COPYF, encoding="utf-8") as h:
                _CP[1] = json.load(h).get("on", True) is not False
        except Exception:
            _CP[1] = False
    return _CP[1]


def master_snap():
    """ما منكتب إلا إذا MT5 متصل وجاوب صح (لقطة فاضية غلط كانت بتسكّر كل شي بحساب النسخ)."""
    if time.time() - _CP[2] > 1:
        _CP[2] = time.time()
        ti = mt5.terminal_info()
        _CP[3] = bool(ti and ti.connected)
    if not _CP[3]:
        return
    ps, os_ = mt5.positions_get(), mt5.orders_get()
    if ps is None or os_ is None:
        return
    off = srv_off()
    wjson(MASTERF, dict(ts=time.time(),
                        pos=[dict(t=p.ticket, sym=p.symbol, type=p.type, vol=p.volume, sl=p.sl, tp=p.tp, magic=p.magic, ts=p.time - off, open=p.price_open) for p in ps],
                        ord=[dict(t=o.ticket, sym=o.symbol, type=o.type, vol=o.volume_current, price=o.price_open, sl=o.sl, tp=o.tp,
                                  magic=o.magic, ts=o.time_setup - off) for o in os_ if o.type in (2, 3, 4, 5)]))


# ===== 📒 سجل الصفقات: كل صفقة من فتحها لتسكيرها (أعلى ربح، الستوب، مين سكّرها، التأخير، الانزلاق) =====
JF, TRF = os.path.join(D, "journal.json"), os.path.join(D, "track.json")
REASON = {0: "إنت (كمبيوتر)", 1: "إنت (موبايل)", 2: "إنت (ويب)", 3: "البوت", 4: "🛑 الستوب", 5: "🎯 الهدف", 6: "Stop Out (الهامش)", 7: "تبييت", 8: "تبييت", 9: "تغيير رمز"}
_TR = [None, 0.0]       # تتبّع الصفقات المفتوحة: {ticket: {"sl": [[utc, sl]...], "pk": ربح, "pkt": utc}}
_JR = [None, 0.0]


def track(ps):
    """كل دورة: الستوب (كل ما تغيّر) وأعلى ربح لكل صفقة مفتوحة."""
    if _TR[0] is None:
        try:
            with open(TRF, encoding="utf-8") as h:
                _TR[0] = json.load(h)
        except Exception:
            _TR[0] = {}
    T, now = _TR[0], time.time()
    for p in ps:
        k = str(p.ticket)
        e = T.setdefault(k, dict(sl=[], pk=p.profit, pkt=now, mn=p.profit))
        if not e["sl"] or abs(e["sl"][-1][1] - p.sl) > 1e-9:
            e["sl"].append([round(now), p.sl])
            e["sl"] = e["sl"][-40:]
        if p.profit > e["pk"]:
            e["pk"], e["pkt"], e["slpk"] = p.profit, now, p.sl
        e["mn"] = min(e.get("mn", p.profit), p.profit)
    if now - _TR[1] > 30:
        _TR[1] = now
        live = {str(p.ticket) for p in ps}
        for k in [k for k, e in T.items() if k not in live and now - e.get("pkt", now) > 3 * 86400]:
            T.pop(k, None)
        wjson(TRF, T)


def _extreme(sym, buy, t_open, t_close):
    """أعلى وأسوأ سعر بين الفتح والتسكير (تيكات لحد 3 ساعات، وإلا شموع M1). الأوقات بتوقيت السيرفر."""
    f, t = datetime.fromtimestamp(t_open, timezone.utc), datetime.fromtimestamp(t_close + 1, timezone.utc)
    try:
        if t_close - t_open <= 15 * 60:                # تيكات بس للصفقات القصيرة (الدهب 3 ساعات = عشرات آلاف التيكات وكانت تعلّق اللوحة)
            tk = mt5.copy_ticks_range(sym, f, t, mt5.COPY_TICKS_INFO)
            if tk is not None and len(tk):
                px = tk["bid"] if buy else tk["ask"]
                px = px[px > 0]
                if len(px):
                    i_best = int(px.argmax() if buy else px.argmin())
                    best, worst = float(px.max() if buy else px.min()), float(px.min() if buy else px.max())
                    tt = tk["time"][tk["bid" if buy else "ask"] > 0]
                    return best, worst, int(tt[i_best])
        r = mt5.copy_rates_range(sym, mt5.TIMEFRAME_M1, f, t)
        if r is not None and len(r):
            i_best = int(r["high"].argmax() if buy else r["low"].argmin())
            return (float(r["high"].max()) if buy else float(r["low"].min()), float(r["low"].min()) if buy else float(r["high"].max()),
                    int(r["time"][i_best]))
    except Exception:
        pass
    return None, None, None


def journal():
    """كل 20 ث: الصفقات يلي تسكّرت (آخر يومين) ← سطر لكل وحدة. محفوظ بـ journal.json (آخر 400)."""
    if _JR[0] is None:
        try:
            with open(JF, encoding="utf-8") as h:
                _JR[0] = json.load(h)
        except Exception:
            _JR[0] = []
    J = _JR[0]
    if time.time() - _JR[1] < 20:
        return J
    _JR[1] = time.time()
    have = {j["pos"] for j in J}
    now = datetime.now(timezone.utc)
    ds = mt5.history_deals_get(datetime.fromtimestamp(now.timestamp() - 2 * 86400, timezone.utc), datetime.fromtimestamp(now.timestamp() + 86400, timezone.utc)) or []
    by = {}
    for d in ds:
        if d.type in (0, 1):
            by.setdefault(d.position_id, []).append(d)
    off, T, added = srv_off(), (_TR[0] or {}), 0
    oldest = min((j["close_t"] for j in J), default=None) if len(J) >= 400 else None
    for pid, dl in sorted(by.items(), key=lambda kv: -max(d.time_msc for d in kv[1])):   # الأحدث أول
        if pid in have:
            continue
        if oldest and datetime.fromtimestamp(max(d.time_msc for d in dl) / 1000 - srv_off(), timezone.utc).isoformat() < oldest:
            break                                        # أقدم من يلي محفوظ (السجل مليان) ← ما منرجع نعالجها كل مرة
        op = [d for d in dl if d.entry == 0]
        cl = [d for d in dl if d.entry in (1, 3)]
        if not op or not cl or sum(d.volume for d in cl) + 1e-9 < sum(d.volume for d in op):
            continue                                     # لسا مفتوحة (أو تسكّر قسم منها)
        o, c = op[0], cl[-1]
        buy = o.type == 0
        pl = round(sum(d.profit + d.commission + d.swap for d in cl) + o.commission, 2)
        best, worst, tbest = _extreme(o.symbol, buy, o.time, c.time)
        calc = lambda px: round(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL, o.symbol, o.volume, o.price, px) or 0.0, 2) if px else None
        mfe, mae = calc(best), calc(worst)
        tr = T.get(str(pid), {})
        sl_hist = tr.get("sl", [])
        sl_close = sl_hist[-1][1] if sl_hist else None
        cmd_ms = cmd_t = None
        try:
            ho = mt5.history_orders_get(ticket=c.order)
            if ho:
                cmd_t = ho[0].time_setup_msc / 1000 - off
                cmd_ms = ho[0].time_done_msc - ho[0].time_setup_msc
        except Exception:
            pass
        info = mt5.symbol_info(o.symbol)
        dg = info.digits if info else 5
        slip = None
        if c.reason == 4 and sl_close:                   # ضرب الستوب: قديش انزلق عن سعر الستوب
            slip = calc(c.price) - calc(sl_close) if calc(sl_close) is not None else None
            slip = round(slip, 2) if slip is not None else None
        sl_be = None
        if sl_close:
            sl_be = (sl_close >= o.price) if buy else (sl_close <= o.price)   # الستوب كان بالربح (فوق سعر الفتح)؟
        why = ""
        if pl < 0 and mfe is not None and mfe > max(3.0, abs(pl) * 0.5):
            if c.reason == 4:
                why = f"كانت رابحة {mfe:+.2f}$ ورجعت ضربت الستوب: الستوب وقت التسكير كان {'بالربح' if sl_be else 'بالخسارة (ما تحرّك لفوق سعر الفتح)'}"
            elif c.reason == 3:
                why = f"كانت رابحة {mfe:+.2f}$ وسكّرها البوت خسرانة"
            else:
                why = f"كانت رابحة {mfe:+.2f}$ وتسكّرت خسرانة ({REASON.get(c.reason, c.reason)})"
        J.append(dict(pos=pid, sym=o.symbol, who=who(o.magic), magic=o.magic, side="شراء" if buy else "بيع", lot=o.volume,
                      open_t=datetime.fromtimestamp(o.time_msc / 1000 - off, timezone.utc).isoformat(), open_px=round(o.price, dg),
                      close_t=datetime.fromtimestamp(c.time_msc / 1000 - off, timezone.utc).isoformat(), close_px=round(c.price, dg),
                      cmd_t=datetime.fromtimestamp(cmd_t, timezone.utc).isoformat() if cmd_t else None, cmd_ms=cmd_ms,
                      by=REASON.get(c.reason, str(c.reason)), comment=c.comment, pl=pl, mfe=mfe, mae=mae,
                      best_px=round(best, dg) if best else None,
                      best_t=datetime.fromtimestamp(tbest - off, timezone.utc).isoformat() if tbest else None,
                      sl_close=round(sl_close, dg) if sl_close else None, sl_moves=max(0, len(sl_hist) - 1),
                      sl_open=round(sl_hist[0][1], dg) if sl_hist else None, slip=slip,
                      dur=int(c.time - o.time), why=why))
        added += 1
        if added >= 40 or time.time() - _JR[1] > 1.5:  # ما منعلّق الحلقة (الباقي بالدورة الجاية)
            break
    if added:
        J.sort(key=lambda j: j["close_t"])
        del J[:-400]
        wjson(JF, J)
    return J


# ===== ✋🧠 التعلّم من تسكيراتك: كل صفقة بوت سكّرتها إنت بإيدك ← قديش كان ربحها (بالـ R)، وبعد 30 د: كان أحسن تسكّر؟ =====
HLF = os.path.join(D, "hand_learn.json")
HRF = os.path.join(r"Z:\opt\raddad\data\kobot", "hand_rules.json")     # القواعد من الحسابين سوا (بيكتبها فيد الأساسي)
LABEL2KEY = {"الكسر أ": "A", "الكسر ب": "B", "الصياد": "hunter", "الشبكة": "grid", "دونشيان": "donch"}
_HL = [None, 0.0, set()]


def hl_load():
    if _HL[0] is None:
        try:
            with open(HLF, encoding="utf-8") as h:
                _HL[0] = json.load(h)
        except Exception:
            _HL[0] = {"samples": []}
        _HL[2] = {x["pos"] for x in _HL[0]["samples"]}
    return _HL[0]


def label_key(w):
    if w in LABEL2KEY:
        return LABEL2KEY[w]
    try:
        for k, v in (_units.BOTS if _units else {}).items():
            if v.get("who") == w:
                return k
    except Exception:
        pass
    return None


def hand_sample(j):
    """سطر من السجل ← عيّنة إذا البوت فتحها وإنت سكّرتها"""
    if not str(j.get("by", "")).startswith("إنت"):
        return False
    key = label_key(j.get("who"))
    H = hl_load()
    if not key or j.get("pos") in _HL[2]:
        return False
    buy = j.get("side") == "شراء"
    R = None
    try:
        if j.get("sl_open"):
            R = abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, j["sym"], j["lot"], j["open_px"], j["sl_open"]) or 0.0) or None
    except Exception:
        R = None
    H["samples"].append(dict(pos=j["pos"], bot=key, sym=j["sym"], buy=buy, lot=j["lot"], open_px=j["open_px"], close_px=j["close_px"],
                             close_t=j["close_t"], pl=j["pl"], mfe=j.get("mfe"), R=round(R, 2) if R else None))
    H["samples"] = H["samples"][-300:]
    _HL[2].add(j["pos"])
    return True


def hand_cycle(J):
    """كل دقيقة: عيّنات جديدة من السجل، فحص «بعد 30 د»، والقواعد"""
    if time.time() - _HL[1] < 60:
        return
    _HL[1] = time.time()
    H = hl_load()
    changed = any([hand_sample(j) for j in J])
    now, off = time.time(), srv_off()
    for x in H["samples"]:
        if "after" in x:
            continue
        ct = datetime.fromisoformat(x["close_t"]).timestamp()
        if now - ct < 1800:
            continue
        t = ct + 1800 + off                        # بعد 30 د بتوقيت السيرفر
        try:
            r = mt5.copy_rates_range(x["sym"], mt5.TIMEFRAME_M1, datetime.fromtimestamp(t - 120, timezone.utc), datetime.fromtimestamp(t + 60, timezone.utc))
        except Exception:
            r = None
        if r is None or not len(r):
            if now - ct > 3 * 86400:
                x["after"] = None
                changed = True
            continue
        hold = mt5.order_calc_profit(mt5.ORDER_TYPE_BUY if x["buy"] else mt5.ORDER_TYPE_SELL, x["sym"], x["lot"], x["open_px"], float(r[-1]["close"])) or 0.0
        x["after"], x["good"] = round(hold, 2), hold < x["pl"]   # لو ضلّت مفتوحة 30 د كانت أسوأ ← تسكيرك كان صح
        changed = True
    if changed:
        wjson(HLF, H)
    if ACCT2:
        return
    S = list(H["samples"])                         # القواعد من الحسابين
    try:
        with open(os.path.join(D, "acct2", "hand_learn.json"), encoding="utf-8") as h:
            S += json.load(h).get("samples", [])
    except Exception:
        pass
    rules = {}
    for k in {x["bot"] for x in S}:
        mine = [x for x in S if x["bot"] == k]
        pos_ = [x for x in mine if x["pl"] > 0 and x.get("R")]
        judged = [x for x in pos_ if "after" in x and x["after"] is not None]
        good = sorted(x["pl"] / x["R"] for x in judged if x.get("good"))
        rec = dict(n=len(mine), n_win=len(pos_), n_judged=len(judged), n_good=len(good), tpR=None)
        if len(good) >= 3 and len(good) >= 0.6 * len(judged):       # تسكيراتك الرابحة طلعت صح أغلب المرات ← البوت بيقلّدك
            rec["tpR"] = round(max(0.5, good[len(good) // 2]), 2)
        rules[k] = rec
    wjson(HRF, dict(at=datetime.now(timezone.utc).isoformat(), rules=rules))


_HRC = [0.0, {}]


def hand_rules_now():
    if time.time() - _HRC[0] > 30:
        _HRC[0] = time.time()
        try:
            with open(HRF, encoding="utf-8") as h:
                _HRC[1] = json.load(h).get("rules", {})
        except Exception:
            _HRC[1] = {}
    return _HRC[1]


MLF = os.path.join(D, "manual_learn.json")
_ML = [None, 0.0, None]


def man_feat(sym, open_iso):
    """شو كان وضع السوق لحظة ما فتحت إنت: الترند، وين السعر من مدى آخر 15 دقيقة، لون آخر شمعة، الزخم"""
    t = datetime.fromisoformat(open_iso).timestamp() + srv_off()
    r = mt5.copy_rates_range(sym, mt5.TIMEFRAME_M1, datetime.fromtimestamp(t - 40 * 60, timezone.utc), datetime.fromtimestamp(t, timezone.utc))
    if r is None or len(r) < 22:
        return None
    c, h, l, o = r["close"], r["high"], r["low"], r["open"]
    atr = float(np.mean(h[-15:] - l[-15:])) or 1e-9
    ema = c[0]
    for x in c:
        ema = ema + (x - ema) * 2 / 21
    hi, lo = float(h[-15:].max()), float(l[-15:].min())
    pos = (float(c[-1]) - lo) / max(1e-9, hi - lo)
    return dict(tr=1 if c[-1] > ema else -1, pos=round(pos, 2), last=1 if c[-1] >= o[-1] else -1,
                mom=round(float(c[-1] - c[-4]) / atr, 2))


def man_cycle(J):
    """✋ تعلّم من صفقاتك اليدوية: كل صفقة + وضع السوق لحظة الفتح، وبعدين شو بيميّز الرابحة عن الخاسرة"""
    if time.time() - _ML[1] < 60:
        return
    _ML[1] = time.time()
    if _ML[0] is None:
        try:
            with open(MLF, encoding="utf-8") as h_:
                _ML[0] = json.load(h_)
        except Exception:
            _ML[0] = {"t": []}
    T = _ML[0]["t"]
    seen = {x["pos"] for x in T}
    new = False
    for j in J:
        if j.get("who") != "يدوي" or j.get("err") or j.get("pos") in seen:
            continue
        try:
            f = man_feat(j["sym"], j["open_t"])
        except Exception:
            f = None
        T.append(dict(pos=j["pos"], sym=j["sym"], buy=j["side"] == "شراء", lot=j["lot"], open_t=j["open_t"], pl=j["pl"],
                      mfe=j.get("mfe"), mae=j.get("mae"), dur=j.get("dur"), f=f))
        seen.add(j["pos"])
        new = True
    if new:
        _ML[0]["t"] = T[-1500:]
        wjson(MLF, _ML[0])
    if new or _ML[2] is None:
        _ML[2] = man_summary(_ML[0]["t"])


def man_summary(T):
    def st(a):
        if not a:
            return None
        n = len(a)
        return dict(n=n, net=round(sum(x["pl"] for x in a), 2), wr=round(100 * sum(1 for x in a if x["pl"] > 0) / n),
                    avg=round(sum(x["pl"] for x in a) / n, 2), dur=round(sum(x.get("dur") or 0 for x in a) / n))
    W = [x for x in T if x["pl"] > 0]
    cap = sorted(x["pl"] / x["mfe"] for x in W if (x.get("mfe") or 0) > 0)
    F = [x for x in T if x.get("f")]
    with_tr = [x for x in F if (x["f"]["tr"] > 0) == x["buy"]]
    rows = {
        "الكل": st(T), "الرابحة": st(W), "الخاسرة": st([x for x in T if x["pl"] <= 0]),
        "شراء": st([x for x in T if x["buy"]]), "بيع": st([x for x in T if not x["buy"]]),
        "سكّرتها ≤ 30 ث": st([x for x in T if (x.get("dur") or 0) <= 30]),
        "30–90 ث": st([x for x in T if 30 < (x.get("dur") or 0) <= 90]),
        "> 90 ث": st([x for x in T if (x.get("dur") or 0) > 90]),
        "مع الترند": st(with_tr), "عكس الترند": st([x for x in F if x not in with_tr]),
        "بعد شمعة بلونها": st([x for x in F if (x["f"]["last"] > 0) == x["buy"]]),
        "بعد شمعة عكسها": st([x for x in F if (x["f"]["last"] > 0) != x["buy"]]),
        "شريت تحت / بعت فوق (رجعة)": st([x for x in F if (x["buy"] and x["f"]["pos"] < 0.4) or (not x["buy"] and x["f"]["pos"] > 0.6)]),
        "شريت فوق / بعت تحت (لحقت)": st([x for x in F if (x["buy"] and x["f"]["pos"] > 0.6) or (not x["buy"] and x["f"]["pos"] < 0.4)]),
        "نزلت أكتر من 2× ربحها المعتاد": st([x for x in T if (x.get("mae") or 0) < -2 * max(1, abs(sum(y["pl"] for y in W) / max(1, len(W))))]),
    }
    tips = []
    a, b = rows["سكّرتها ≤ 30 ث"], rows["> 90 ث"]
    if a and b and a["n"] >= 5 and b["n"] >= 5 and a["avg"] > b["avg"]:
        tips.append(f"صفقاتك السريعة (≤30 ث) أحسن: معدل {a['avg']:+.2f}$ ضد {b['avg']:+.2f}$ للي طوّلت فوق دقيقة ونص — إذا ما مشيت لصالحك بسرعة، سكّرها")
    a, b = rows["شراء"], rows["بيع"]
    if a and b and a["n"] >= 5 and b["n"] >= 5 and abs(a["avg"] - b["avg"]) > 3:
        tips.append(f"{'الشراء' if a['avg'] > b['avg'] else 'البيع'} أحسن عندك ({a['avg']:+.2f}$ ضد {b['avg']:+.2f}$ بالصفقة)")
    a, b = rows["مع الترند"], rows["عكس الترند"]
    if a and b and a["n"] >= 5 and b["n"] >= 5:
        tips.append(f"مع الترند: نجاح {a['wr']}% • عكسو: {b['wr']}%")
    if cap:
        tips.append(f"بتاخد بالنص {round(100 * cap[len(cap) // 2])}% من أعلى ربح بتوصلو الصفقة (البوت بيقلّد هالنسبة بقفل الربح)")
    return dict(rows=rows, cap=round(cap[len(cap) // 2], 2) if cap else None, tips=tips, n=len(T),
                last=[dict(t=x["open_t"][11:19], s="شراء" if x["buy"] else "بيع", lot=x["lot"], pl=x["pl"], mfe=x.get("mfe"), mae=x.get("mae"), dur=x.get("dur"), f=x.get("f")) for x in T[-30:]][::-1])


_TFM = {"M1": mt5.TIMEFRAME_M1, "M5": mt5.TIMEFRAME_M5, "M15": mt5.TIMEFRAME_M15, "H1": mt5.TIMEFRAME_H1}


def chart_out():
    """📈 شموع مباشرة للوحة (الرمز والفريم من chart_req.json يلي بتكتبو اللوحة) ← candles.json"""
    q = {}
    try:
        with open(os.path.join(D, "chart_req.json"), encoding="utf-8") as h_:
            q = json.load(h_)
    except Exception:
        pass
    if q.get("at") and time.time() * 1000 - q["at"] > 120000:     # ما حدا فاتح الشارت من دقيقتين ← ما منتعب حالنا
        return
    sym = str(q.get("sym") or "XAUUSD").upper()[:20]
    tf = q.get("tf") if q.get("tf") in _TFM else "M1"
    mt5.symbol_select(sym, True)
    r = mt5.copy_rates_from_pos(sym, _TFM[tf], 0, 150)
    tk, info = mt5.symbol_info_tick(sym), mt5.symbol_info(sym)
    if r is None or not len(r) or not tk or not info:
        wjson(os.path.join(D, "candles.json"), dict(sym=sym, tf=tf, err="ما في بيانات للرمز"))
        return
    off = srv_off()
    wjson(os.path.join(D, "candles.json"), dict(sym=sym, tf=tf, digits=info.digits, bid=tk.bid, ask=tk.ask, at=time.time(),
                                                 t=[int(x) - off for x in r["time"]], o=[float(x) for x in r["open"]], h=[float(x) for x in r["high"]],
                                                 l=[float(x) for x in r["low"]], c=[float(x) for x in r["close"]]))


def safe_journal(ps):
    try:
        track(ps)
        J = journal()
        try:
            hand_cycle(J)
        except Exception:
            pass
        try:
            man_cycle(J)
        except Exception as e_:
            print("man_cycle", repr(e_)[:120], flush=True)
        return J[-80:]
    except Exception as e:
        return [dict(err=repr(e)[:150])]


_NET = [0.0, None]


CAPF = os.path.join(D, "capital.json")


def capital(login):
    """رأس مال الحساب يلي حدّدو صاحب البوت (capital.json: {"رقم الحساب": المبلغ}) — بيغلب على حساب الإيداعات"""
    try:
        with open(CAPF, encoding="utf-8") as h:
            v = json.load(h).get(str(login))
        return float(v) if v is not None else None
    except Exception:
        return None


def first_day(login):
    """الحساب انضاف اليوم (بتوقيت دمشق)؟"""
    try:
        with open(ACCTF, encoding="utf-8") as h:
            d = json.load(h)
        if d.get("login") != login:
            return False
        t = datetime.fromisoformat(d["at"]).timestamp()
        return int((t + DAM) // 86400) == int((time.time() + DAM) // 86400)
    except Exception:
        return False


def deposits():
    """مجموع الإيداعات/السحوبات من أول الحساب (deal type 2 = رصيد). كل 5 دقايق. صافي الربح = الإيكويتي − هالرقم."""
    a0 = mt5.account_info()
    e = epoch(a0)
    if e and e.get("balance") is not None:                 # 🔄 من بداية العدّ
        return float(e["balance"])
    cap = capital(a0.login) if a0 is not None else None
    if cap is not None:
        return cap
    if time.time() - _NET[0] > 300 or _NET[1] is None:
        _NET[0] = time.time()
        try:
            ds = mt5.history_deals_get(datetime(2015, 1, 1, tzinfo=timezone.utc), datetime.now(timezone.utc) + timedelta(days=1)) or []
            if any(d.type == 2 for d in ds):
                _NET[1] = round(sum(d.profit for d in ds if d.type == 2), 2)
            else:                                          # حساب جديد بلا سطر إيداع بالتاريخ: رأس المال = الرصيد − ربح/خسارة الصفقات المسكّرة
                a = mt5.account_info()
                if a is not None:
                    _NET[1] = round(a.balance - sum(d.profit + d.commission + d.swap for d in ds if d.type in (0, 1)), 2)
        except Exception:
            pass
    return _NET[1]


EPF = os.path.join(D, "epoch.json")
_EP = [0.0, None]


def _iso_ts(s):
    try:
        return datetime.fromisoformat(str(s)).timestamp()
    except Exception:
        return None


def _tf_now():
    """📐 الفريم يلي كل بوت شغّال عليه هلق بهالحساب (للكروت باللوحة)."""
    try:
        import kolab
        return {b: kolab.tf(b) for b in kolab.DEFAULT}
    except Exception:
        return None


def epoch(a=None):
    """🔄 بداية العدّ (طلب صاحب البوت 7/12/2026: «صفّر الأرباح وبلّش من الرصيد الحالي، بلا حذف الصفقات القديمة»).
    epoch.json = {t: وقت UTC، balance}. كل الأرقام (اليوم، 7 أيام، السجل، من أول ما انفتح) من هالوقت. إذا مو موجود بينعمل هلق."""
    if _EP[1] is not None and time.time() - _EP[0] < 30:
        return _EP[1]
    _EP[0] = time.time()
    e = None
    try:
        with open(EPF, encoding="utf-8") as h:
            e = json.load(h)
    except Exception:
        e = None
    if not e or "t" not in e:
        a = a or mt5.account_info()
        if a is None:
            return _EP[1]
        e = dict(t=time.time(), balance=round(a.balance, 2), login=a.login, at=datetime.now(timezone.utc).isoformat())
        wjson(EPF, e)
    _EP[1] = e
    return e


def ep_t():
    e = epoch()
    return float(e["t"]) if e else 0.0


FASTF = os.path.join(D, "fast.json")
_FAST = [0.0]


# ===== 🛡 حارس الربح (طلب صاحب البوت 7/12/2026: «الصفقة يلي ربحت ما بدي تتسكّر بالسالب، ارفع الستوب معها») =====
# لكل صفقة بوت (مو اليدوي) بالحسابين: أول ما الحركة لصالحها توصل max(3×السبريد، 20% من مسافة الستوب الأولى) ← الستوب
# عالدخول + سبريد (ما بتتسكّر سالب). من 40% من الستوب ← بيقفل 50% من أعلى حركة، من 80% ← 65%، من 150% ← 75%.
# بس بيطلّع الستوب لقدّام (ما بيرجّعو)، وبيشتغل فوق إدارة كل بوت (يلي أحسن بيمشي).
_PG = {}
PG_BE, PG_LOCKS = 0.25, ((1.5, 0.75), (0.8, 0.65), (0.4, 0.50))   # 9/12: 0.08→0.25 (التعادل من 8% من الستوب كان يسكّر كلشي بـ +0.01…0.03 حتى لو الصفقة وصلت 0.7$) | 7/12: التعادل من حركة قد السبريد (كان 3× سبريد أو 20% من الستوب ← صفقة +2.34$ رجعت ‎-13.86$)


def guard_profit(ps):
    now = time.time()
    live = set()
    for p in ps or []:
        live.add(p.ticket)
        if who(p.magic) == "يدوي":
            continue
        g = _PG.setdefault(p.ticket, {"pk": 0.0, "r0": None, "t": 0.0})
        if now - g["t"] < 1.0:
            continue
        info, tk = mt5.symbol_info(p.symbol), mt5.symbol_info_tick(p.symbol)
        if info is None or tk is None:
            continue
        d = 1 if p.type == 0 else -1
        px = tk.bid if d > 0 else tk.ask
        sp = max(tk.ask - tk.bid, info.point)
        if g["r0"] is None:
            g["r0"] = abs(p.price_open - p.sl) if p.sl and (p.price_open - p.sl) * d > 0 else 6 * sp
        mv = (px - p.price_open) * d
        g["pk"] = pk = max(g["pk"], mv)
        r0 = g["r0"]
        try:                                                     # ✂️ حد القص: الستوب ما بيكون أبعد من (أعمق نزلة للرابحة + 2$)
            import kolab
            cu = kolab.cut_usd(who(p.magic), p.symbol, p.volume)
            if cu:
                per = abs(mt5.order_calc_profit(mt5.ORDER_TYPE_BUY if d > 0 else mt5.ORDER_TYPE_SELL, p.symbol, p.volume, p.price_open, p.price_open + d) or 0.0)
                if per > 0:
                    cut_px = round(p.price_open - d * cu / per, info.digits)
                    if not p.sl or (cut_px - p.sl) * d > info.point:
                        if (px - cut_px) * d <= max((getattr(info, "trade_stops_level", 0) or 0) * info.point, sp):
                            close_pos(p)
                            print(f"[{datetime.now(timezone.utc).isoformat()}] ✂️ سكّرت {who(p.magic)} {p.symbol} #{p.ticket}: وصلت حد القص {cu:.2f}$", flush=True)
                            continue
                        g["t"] = now
                        r_ = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=p.symbol, position=p.ticket, sl=cut_px, tp=p.tp, magic=p.magic))
                        if r_ is not None and r_.retcode == mt5.TRADE_RETCODE_DONE:
                            print(f"[{datetime.now(timezone.utc).isoformat()}] ✂️ {who(p.magic)} {p.symbol} #{p.ticket}: الستوب {p.sl} ← {cut_px} (حد القص {cu:.2f}$)", flush=True)
                        continue
        except Exception as e:
            print("cut:", repr(e)[:120], flush=True)
        if who(p.magic) == "اختراعك":                            # اختراعك بيدير ربحو لحالو (تعادل من 30% من الهدف) — التعادل من أول سبريد كان يسكّرو عالسنتات
            continue
        want = None
        if pk >= max(sp, 8 * info.point, PG_BE * r0):
            want = p.price_open + d * max(2 * info.point, 0.2 * sp)   # 🛡 أول ما تربح (حركة ≥ سبريد): الستوب فوق الدخول بشعرة ← ما بتتسكّر سالب
        for x, k in PG_LOCKS:
            if pk >= x * r0:
                want = p.price_open + d * max(sp, k * pk)        # 🪜 قفل جزء من أعلى حركة
                break
        if want is None:
            continue
        gap = max((getattr(info, "trade_stops_level", 0) or 0) * info.point, 3 * info.point)   # أقرب مسافة بيقبلها الوسيط (كانت سبريد كامل)
        if (px - want) * d < gap:
            want = px - d * gap
        want = round(want, info.digits)
        if (want - p.price_open) * d < 0 or (p.sl and (want - p.sl) * d <= info.point):
            continue
        g["t"] = now
        r = mt5.order_send(dict(action=mt5.TRADE_ACTION_SLTP, symbol=p.symbol, position=p.ticket, sl=want, tp=p.tp, magic=p.magic))
        if r is not None and r.retcode == mt5.TRADE_RETCODE_DONE:
            print(f"[{datetime.now(timezone.utc).isoformat()}] 🛡 {who(p.magic)} {p.symbol} #{p.ticket}: الستوب {p.sl} ← {want} (أعلى حركة {pk:.2f})", flush=True)
    for t in list(_PG):
        if t not in live:
            _PG.pop(t, None)


def fast_write():
    """📡 مباشر: الرصيد والعائم والصفقات المفتوحة كل ربع ثانية (اللوحة بتقراها كل ثانية). خفيف: حسابين بس ما في تاريخ."""
    if time.time() - _FAST[0] < 0.5:
        return
    _FAST[0] = time.time()
    a = mt5.account_info()
    ps = mt5.positions_get()
    try:
        guard_profit(ps)
    except Exception as e:
        print("guard_profit:", repr(e)[:160], flush=True)
    if a is None or ps is None:
        return
    wjson(FASTF, dict(at=datetime.now(timezone.utc).isoformat(), balance=a.balance, equity=a.equity, profit=round(sum(p.profit + p.swap for p in ps if who(p.magic) != "يدوي"), 2), profit_all=round(a.profit, 2),
                      margin=a.margin, free=a.margin_free,
                      pos=[dict(t=p.ticket, sym=p.symbol, who=who(p.magic), side="شراء" if p.type == 0 else "بيع", lot=p.volume,
                                open=p.price_open, cur=p.price_current, sl=p.sl, tp=p.tp, pl=round(p.profit + p.swap, 2),
                                since=utc_iso(p.time), tf=tf_of(who(p.magic), p.time - srv_off())) for p in ps]))


def migrate():
    """تعديلات إعدادات لمرة وحدة (بلا ما نوقّف شي). كل وحدة إلها علامة ملف."""
    if ACCT2:
        return                                     # الحساب التاني بياخد إعداداتو من bot/ (sync2)
    mk6 = os.path.join(D, "migr_acct2_remove.done")
    if not os.path.exists(mk6):                    # 🗑 10/12 صاحب البوت: «شيل الحساب التاني نهائياً»: أرشفة صفقاتو اليدوية للتلميذ، وبعدين حذف بياناتو وملف دخولو (بس إذا مطفي ونجحت الأرشفة)
        try:
            import shutil
            cfgp, a2 = os.path.join(D, "copy1.json"), os.path.join(D, "acct2")
            off_ = True
            if os.path.exists(cfgp):
                with open(cfgp, encoding="utf-8") as h_:
                    off_ = json.load(h_).get("on") is False
            if off_:
                src, dst = os.path.join(a2, "manual_learn.json"), os.path.join(D, "manual_learn_acct2_archive.json")
                ok_, n_ = True, 0
                if os.path.exists(src):
                    with open(src, encoding="utf-8") as h_:
                        d_ = json.load(h_)
                    n_ = len(d_.get("t", []))
                    wjson(dst, d_)
                    with open(dst, encoding="utf-8") as h_:
                        ok_ = len(json.load(h_).get("t", [])) == n_
                if ok_:
                    shutil.rmtree(a2, ignore_errors=True)
                    shutil.rmtree(r"Z:\opt\kobot\bot2", ignore_errors=True)
                    if os.path.exists(cfgp):
                        os.remove(cfgp)
                    with open(mk6, "w") as h_:
                        h_.write(json.dumps(dict(at=datetime.now(timezone.utc).isoformat(), archived=n_)))
                    print(f"migr_acct2_remove: أرشفت {n_} صفقة يدوية وحذفت الحساب التاني", flush=True)
        except Exception as e:
            print("migr_acct2_remove:", repr(e)[:160], flush=True)
    mk = os.path.join(D, "migr_donch.done")
    if not os.path.exists(mk):                     # 📏 دونشيان (طلب صاحب البوت، كان رابح عالكمبيوتر): الدهب، USDCHF، EURJPY، AUDUSD بلوت 0.01
        on = rj("strat_on.json", {"on": []})
        if "donch" not in on.get("on", []):
            on.setdefault("on", []).append("donch")
            wj("strat_on.json", on)
        mp = rj("manual_pairs.json", {})
        mp["donch"] = ["XAUUSD", "USDCHF", "EURJPY", "AUDUSD"]
        wj("manual_pairs.json", mp)
        al = rj("allowed_symbols.json", {})
        al.setdefault("fixed_lot", {})["donch"] = 0.01
        (al.get("boost") or {}).pop("donch:XAUUSD", None)          # كان 0.05 عالدهب (خسارة الستوب لحد 50$) ← 0.01
        wj("allowed_symbols.json", al)
        with open(mk, "w") as h:
            h.write(datetime.now(timezone.utc).isoformat())
    mk5 = os.path.join(D, "migr_target1.done")
    if not os.path.exists(mk5):                    # صاحب البوت: الأساسي (3000$) نفس خطة التاني ← الكسر «عالهدف بس»
        wjson(os.path.join(D, "override.json"), dict(mode="target", at=datetime.now(timezone.utc).isoformat()))
        with open(mk5, "w") as h:
            h.write(datetime.now(timezone.utc).isoformat())
    mk4 = os.path.join(D, "migr_cap_116679584.done")
    if not os.path.exists(mk4):                    # صاحب البوت: الحساب 116679584 مصرياتو 3000$ ← الربح/الخسارة منها
        try:
            with open(CAPF, encoding="utf-8") as h:
                c = json.load(h)
        except Exception:
            c = {}
        c.setdefault("116679584", 3000.0)
        wjson(CAPF, c)
        with open(mk4, "w") as h:
            h.write(datetime.now(timezone.utc).isoformat())
    mk3 = os.path.join(D, "migr_newacct1.done")
    if not os.path.exists(mk3):                    # الأساسي انبدّل 5059750008 ← 116679584 قبل ما ينحفظ رقم الحساب: سجل القديم بيروح لـ old/
        arch = os.path.join(D, "old", "5059750008_20261204")
        os.makedirs(arch, exist_ok=True)
        for f in (JF, TRF, DAYF):
            try:
                os.replace(f, os.path.join(arch, os.path.basename(f)))
            except Exception:
                pass
        _JR[0], _JR[1], _TR[0], WEEK[0], WEEK[1] = None, 0.0, None, 0.0, []
        with open(mk3, "w") as h:
            h.write(datetime.now(timezone.utc).isoformat())
    mk2 = os.path.join(D, "migr_donch2.done")
    if not os.path.exists(mk2):                    # «strats» بـ allowed_symbols هي قائمة الاستراتيجيات المسموحة ← لازم فيها دونشيان كمان
        al = rj("allowed_symbols.json", {})
        if al.get("strats") is not None and "donch" not in al["strats"]:
            al["strats"].append("donch")
            wj("allowed_symbols.json", al)
        with open(mk2, "w") as h:
            h.write(datetime.now(timezone.utc).isoformat())


ACCTF = os.path.join(D, "acct_id.json")
_AC = [None]


def acct_switch(login):
    """حساب جديد بنفس الـ MT5 ← سجل الصفقات وتتبّعها ورصيد أول اليوم للحساب القديم بينحفظوا بـ old/ وبنبلّش نضاف.
    (المتعلّم ودروس الشبكة والحظر بيضلّوا: هني معرفة عن العملات مو عن الحساب)"""
    if _AC[0] == login:
        return
    try:
        with open(ACCTF, encoding="utf-8") as h:
            old = json.load(h).get("login")
    except Exception:
        old = None
    if old == login:
        _AC[0] = login
        return
    if old is not None:
        arch = os.path.join(D, "old", "%s_%s" % (old, datetime.now(timezone.utc).strftime("%Y%m%d_%H%M")))
        os.makedirs(arch, exist_ok=True)
        for f in (JF, TRF, DAYF):
            try:
                os.replace(f, os.path.join(arch, os.path.basename(f)))
            except Exception:
                pass
        _JR[0], _JR[1], _TR[0], _NET[1], WEEK[0], WEEK[1] = None, 0.0, None, None, 0.0, []
        print(datetime.now().strftime("%H:%M:%S"), f"🔁 حساب جديد {login} (كان {old}) — سجل القديم انحفظ بـ {arch}", flush=True)
    wjson(ACCTF, dict(login=login, at=datetime.now(timezone.utc).isoformat()))
    _AC[0] = login


# 🧺 سلة الصفقات (متل ما كان صاحب البوت يعمل بإيدو): مجموع عائم صفقات البوتات وصل 28$ ← منقفل الربح،
# إذا رجع تحت 70% من أعلى رقم أو وصل 50$ ← منسكّر كل صفقات البوتات. basket.json: on/from/max/keep
_BK = {"pk": None, "t": 0.0}


def basket_guard():
    try:
        with open(os.path.join(D, "basket.json"), encoding="utf-8") as h:
            c = json.load(h)
    except Exception:
        c = {}
    if c.get("on") is False:
        return None
    frm, mx, keep = float(c.get("from", 28)), float(c.get("max", 50)), float(c.get("keep", 0.7))
    ps = [p for p in mt5.positions_get() or [] if is_ko(p.magic)]
    if not ps:
        _BK["pk"] = None
        return None
    fl = round(sum(p.profit + p.swap for p in ps), 2)
    pv = lambda p: p.profit + p.swap
    win, lose = [p for p in ps if pv(p) > 0], [p for p in ps if pv(p) < 0]
    if win and lose and time.time() - _BK["t"] > 10:
        mix = float(c.get("mix_from", 5))
        if fl >= mix:                                         # 🧺 خاسرة ورابحة والمجموع ≥ 5$: سكّر الكل (الرابحة بتعوّض الخسارة)
            _BK["t"], _BK["pk"] = time.time(), None
            r = run_cmd(dict(do="close_all", by="basket", at=time.time() * 1000))
            why = f"في {len(lose)} خاسرة و {len(win)} رابحة والمجموع {fl:+.2f}$ (≥ {mix:g}$)"
            print(datetime.now().strftime("%H:%M:%S"), f"🧺 {why} — سكّرت الكل", r.get("closed") if isinstance(r, dict) else "", flush=True)
            return dict(why=why, fl=fl, n=len(ps), at=datetime.now(timezone.utc).isoformat())
        old_s, net_min = float(c.get("old_min", 10)) * 60, float(c.get("off_net", 1))
        for bad in sorted(lose, key=pv):                      # 🧺 «سكّر الخسارة بالربح»: صفقة خاسرة طوّلت + رابحات بتغطّيها بربح ≥ 1$
            tk_ = mt5.symbol_info_tick(bad.symbol)
            if not tk_ or tk_.time - bad.time < old_s:
                continue
            grp, net = [bad], pv(bad)
            for w in sorted(win, key=pv, reverse=True):
                grp.append(w)
                net += pv(w)
                if net >= net_min:
                    break
            if net >= net_min:
                _BK["t"] = time.time()
                n_ = sum(close_pos(p) for p in grp)
                why = (f"{bad.symbol} خاسرة {pv(bad):+.2f}$ من {int((tk_.time - bad.time) // 60)} د — سكّرتها مع {len(grp) - 1} رابحة"
                       f" والصافي {net:+.2f}$")
                print(datetime.now().strftime("%H:%M:%S"), f"🧺 {why} ({n_}/{len(grp)})", flush=True)
                return dict(why=why, fl=fl, n=len(grp), at=datetime.now(timezone.utc).isoformat())
            break                                             # أسوأ وحدة ما بتتغطّى ← ما منلعب بالباقي
    if fl >= frm:
        _BK["pk"] = max(_BK["pk"] or fl, fl)
    pk = _BK["pk"]
    why = None
    if fl >= mx:
        why = f"المجموع وصل {fl:+.2f}$ (الحد {mx:g}$)"
    elif pk is not None and fl <= pk * keep:
        why = f"المجموع وصل {pk:+.2f}$ ورجع {fl:+.2f}$"
    if why and time.time() - _BK["t"] > 10:
        _BK["t"], _BK["pk"] = time.time(), None
        r = run_cmd(dict(do="close_all", by="basket", at=time.time() * 1000))
        print(datetime.now().strftime("%H:%M:%S"), f"🧺 {why} — سكّرت كل صفقات البوتات ({len(ps)})", r.get("closed") if isinstance(r, dict) else "", flush=True)
        return dict(why=why, fl=fl, n=len(ps), at=datetime.now(timezone.utc).isoformat())
    return dict(fl=fl, pk=pk, frm=frm, mx=mx)


SHF = os.path.join(D, "shadow_deals.json")
_SH = {"prev": None, "bal": None, "list": None}


def shadow(a, ps):
    """كل دورة: صفقة اختفت من المفتوحة = تسكّرت. ربحها الحقيقي = فرق الرصيد (إذا تسكّر أكتر من وحدة: منقسمو حسب آخر ربح)."""
    if _SH["list"] is None:
        try:
            with open(SHF, encoding="utf-8") as h:
                _SH["list"] = json.load(h)
        except Exception:
            _SH["list"] = []
    cur = {p.ticket: p for p in ps}
    prev = _SH["prev"]
    if prev is not None and _SH["bal"] is not None:
        gone = [g for t, g in prev.items() if t not in cur]
        if gone:
            dbal = round(a.balance - _SH["bal"], 2)
            est = sum(g["pl"] for g in gone)
            now_iso = datetime.now(timezone.utc).isoformat()
            for g in gone:
                pl = dbal if len(gone) == 1 else (round(dbal * g["pl"] / est, 2) if abs(est) > 0.01 else round(dbal / len(gone), 2))
                rng = abs((g["tp"] or g["sl"] or g["open_px"]) - g["open_px"]) or 1e-9
                by = "🎯 الهدف" if g["tp"] and abs(g["cur"] - g["tp"]) < 0.15 * rng else ("🛑 الستوب" if g["sl"] and abs(g["cur"] - g["sl"]) < 0.15 * rng else "تسكّرت")
                why = ""
                if pl < 0 and g["pk"] > max(3.0, abs(pl) * 0.5):
                    why = f"كانت رابحة {g['pk']:+.2f}$ ورجعت ضربت الستوب" if by == "🛑 الستوب" else f"كانت رابحة {g['pk']:+.2f}$ وتسكّرت خسرانة"
                _SH["list"].append(dict(pos=g["t"], sym=g["sym"], who=g["who"], magic=g["magic"], side=g["side"], lot=g["lot"], open_t=g["open_t"],
                                        open_px=g["open_px"], close_t=now_iso, close_px=g["cur"], pl=pl, by=by,
                                        mfe=round(g["pk"], 2), mae=round(g["mn"], 2), best_px=g["pkpx"], best_t=g["pkt"],
                                        sl_open=g["sl0"] or None, sl_close=g["sl"] or None, sl_moves=g["slm"], tp=g["tp"] or None,
                                        cmd_t=now_iso, cmd_ms=None, why=why, dur=int(time.time() - g["seen"]), shadow=True))
            _SH["list"] = _SH["list"][-3000:]
            wjson(SHF, _SH["list"])
    nw, P0 = datetime.now(timezone.utc).isoformat(), prev or {}
    new = {}
    for p in ps:                                   # 📈 أعلى ربح وأسوأ شي ومتى، والستوب من أولو ولآخرو
        o = P0.get(p.ticket, {})
        pl_ = p.profit + p.swap
        up = pl_ > o.get("pk", -1e18)
        sl_moves = o.get("slm", 0) + (1 if o and abs((o.get("sl") or 0) - (p.sl or 0)) > 1e-9 else 0)
        new[p.ticket] = dict(t=p.ticket, sym=p.symbol, who=who(p.magic), magic=p.magic, side="شراء" if p.type == 0 else "بيع", lot=p.volume,
                             open_px=p.price_open, cur=p.price_current, pl=pl_, sl=p.sl, tp=p.tp, open_t=utc_iso(p.time),
                             seen=o.get("seen", time.time()), sl0=o.get("sl0", p.sl), slm=sl_moves,
                             pk=pl_ if up else o["pk"], pkpx=p.price_current if up else o.get("pkpx"), pkt=nw if up else o.get("pkt"),
                             mn=min(pl_, o.get("mn", pl_)))
    _SH["prev"] = new
    _SH["bal"] = a.balance


_PS = [0.0, None]


def pnl_sums():
    """💰 الربح والخسارة والصافي (صفقات مسكّرة): اليوم (من نص ليل دمشق)، آخر 7 أيام، وآخر 30 يوم (للشهري لاحقاً). كل دقيقة."""
    if time.time() - _PS[0] < 60 and _PS[1] is not None:
        return _PS[1]
    _PS[0] = time.time()
    now = time.time()
    rows = []                                      # (وقت UTC، ربح)
    if no_history():
        rows = [(datetime.fromisoformat(x["close_t"]).timestamp(), x["pl"]) for x in (_SH["list"] or []) if x.get("who") != "يدوي"]
    else:
        try:
            off = srv_off()
            ds = mt5.history_deals_get(datetime.fromtimestamp(now - 31 * 86400, timezone.utc), datetime.fromtimestamp(now + off + 120, timezone.utc)) or []
            for d in ds:
                if d.entry == 0:
                    _PM[d.position_id] = d.magic
            rows = [(d.time - off, d.profit + d.commission + d.swap) for d in ds if d.entry in (1, 3) and d.type in (0, 1) and who(opener(d)) != "يدوي"]
        except Exception:
            rows = []
    dam0 = (int(now) + DAM) // 86400 * 86400 - DAM
    out = {}
    for k, t0 in (("day", dam0), ("week", now - 7 * 86400), ("month", now - 30 * 86400)):
        xs = [pl for t, pl in rows if t >= max(t0, ep_t())]
        w, l = sum(x for x in xs if x > 0), sum(x for x in xs if x < 0)
        out[k] = dict(win=round(w, 2), loss=round(l, 2), net=round(w + l, 2), n=len(xs), nw=sum(1 for x in xs if x > 0), nl=sum(1 for x in xs if x < 0))
    _PS[1] = out
    return out


def young_net(a):
    """حساب عمرو أقل من 7 أيام ورأس مالو معروف ← نتيجة الأسبوع = الإيكويتي − رأس المال (أدق من سجل الظل)"""
    try:
        cap = capital(a.login)
        with open(ACCTF, encoding="utf-8") as h:
            d = json.load(h)
        if cap is None or d.get("login") != a.login or time.time() - datetime.fromisoformat(d["at"]).timestamp() > 7 * 86400:
            return None
        return round(a.equity - cap, 2)
    except Exception:
        return None


def no_history():
    return bool(_HD[1]) and _HD[1].get("all") == 0


def shadow_since(t0):
    return [x for x in (_SH["list"] or []) if datetime.fromisoformat(x["close_t"]).timestamp() >= t0]


def safe_guard(a, today_pl=None):
    try:
        return day_guard(a, today_pl)
    except Exception as e:
        return dict(err=repr(e)[:120])


PROF, _MK = {}, [0.0]
_HD = [0.0, None]


def mark(k):
    """⏱ قديش أخدت كل خطوة بالدورة (ms) ← live.json «prof» + سطر بالسجل إذا الدورة بطيئة"""
    t = time.time()
    PROF[k] = round((t - _MK[0]) * 1000)
    try:
        fast_write()                               # 📡 المباشر ما بيستنى آخر الدورة (لو خطوة طوّلت)
    except Exception:
        pass
    _MK[0] = time.time()


def main():
    last_cmd, ready, cfg_at = None, 0, None
    while not mt5.initialize():
        time.sleep(10)
    while True:
        t0 = time.time()
        PROF.clear()
        _MK[0] = t0
        try:
            a, ti = mt5.account_info(), mt5.terminal_info()
            mark("acct")
            if a is not None:
                try:
                    acct_switch(a.login)
                except Exception:
                    pass
            if a is None or ti is None:
                mt5.initialize()
                time.sleep(3)
                continue
            if ti.connected:
                ready = ready or time.time()
            if ready and time.time() - ready > 15:   # ننطر MT5 يتزامن مع الوسيط (وإلا orders_get بترجع فاضية والإلغاء بيضيع)
                last_cmd = do_cmd() or last_cmd
                cfg_at = apply_cfg() or cfg_at
                try:
                    migrate()
                except Exception:
                    pass
            mark("cmd")
            pos = [dict(t=p.ticket, sym=p.symbol, who=who(p.magic), side="شراء" if p.type == 0 else "بيع", lot=p.volume,
                        open=p.price_open, cur=p.price_current, sl=p.sl, tp=p.tp, pl=round(p.profit + p.swap, 2),
                        since=utc_iso(p.time), tf=tf_of(who(p.magic), p.time - srv_off()))
                   for p in mt5.positions_get() or []]
            ords = [dict(t=o.ticket, sym=o.symbol, who=who(o.magic), type=o.type, lot=o.volume_current, price=o.price_open,
                         tf=tf_of(who(o.magic), o.time_setup - srv_off()))
                    for o in mt5.orders_get() or []]
            mark("pos")
            try:
                shadow(a, mt5.positions_get() or [])
            except Exception:
                pass
            if ready and time.time() - ready > 15:
                try:
                    _BK["last"] = basket_guard() or _BK.get("last")
                except Exception:
                    pass
            # «اليوم» = من نص الليل بتوقيت دمشق. أوقات MT5 بتوقيت سيرفر الوسيط ← منزيد فرقو (قبل كان يقطع آخر ساعتين!)
            off_ = srv_off()
            dam0 = (int(time.time()) + DAM) // 86400 * 86400 - DAM
            raw = mt5.history_deals_get(datetime.fromtimestamp(dam0 + off_, timezone.utc),
                                        datetime.fromtimestamp(time.time() + off_ + 120, timezone.utc))
            if raw is None or (not raw and time.time() - _HD[0] > 30):   # 🩺 التاريخ فاضي؟ منسجّل السبب
                _HD[0] = time.time()
                try:
                    _HD[1] = dict(n=None if raw is None else len(raw), err=str(mt5.last_error()), all=mt5.history_deals_total(datetime(2015, 1, 1, tzinfo=timezone.utc), datetime.now(timezone.utc) + timedelta(days=2)),
                                  orders=mt5.history_orders_total(datetime(2015, 1, 1, tzinfo=timezone.utc), datetime.now(timezone.utc) + timedelta(days=2)), at=datetime.now(timezone.utc).isoformat())
                except Exception as e:
                    _HD[1] = dict(err=repr(e)[:120])
            for d in raw or []:
                if d.entry == 0:
                    _PM[d.position_id] = d.magic
                    _PT[d.position_id] = d.time - off_
            if not _PM:
                week()                                   # الخريطة من آخر 8 أيام (صفقات انفتحت قبل اليوم)
            deals = [d for d in (raw or []) if d.entry in (1, 3) and d.type in (0, 1)]
            SH_ = no_history() and not raw
            hist = [dict(t=d.ticket, sym=d.symbol, who=who(opener(d)), lot=d.volume, pl=round(d.profit + d.commission + d.swap, 2),
                         at=utc_iso(d.time), hand=by_hand(d), tf=tf_of(who(opener(d)), _PT.get(d.position_id, d.time - off_))) for d in deals]
            if SH_:                                      # 👥 من سجل الظل
                hist = [dict(t=x["pos"], sym=x["sym"], who=x["who"], lot=x["lot"], pl=x["pl"], at=x["close_t"], hand=False) for x in shadow_since(dam0)]
            by_bot, hand = {}, {}
            for h in hist:
                by_bot[h["who"]] = round(by_bot.get(h["who"], 0.0) + h["pl"], 2)
                if h["hand"]:
                    hand[h["who"]] = round(hand.get(h["who"], 0.0) + h["pl"], 2)
            for p in pos:
                by_bot.setdefault(p["who"], 0.0)
            mark("base")
            t1 = time.time()
            mt5.symbol_info_tick("XAUUSD")
            api_ms = round((time.time() - t1) * 1000, 1)
            v_ping = tcp_ping(); mark("ping")
            v_news = news(); mark("news")
            v_ea = (ea_alive(), ea_ver(), guard_alive()); mark("ea")
            v_cfg = cfg_now(); mark("cfg")
            v_syms = symbols(); mark("syms")
            v_week = week(); mark("week")
            if SH_:                                      # 👥 الأسبوع وكل عملة من سجل الظل
                days, sy = {}, {}
                for x in shadow_since(time.time() - 8 * 86400):
                    if x.get("who") == "يدوي" or datetime.fromisoformat(x["close_t"]).timestamp() < ep_t():
                        continue
                    k = datetime.fromtimestamp(datetime.fromisoformat(x["close_t"]).timestamp() + DAM, timezone.utc).strftime("%Y-%m-%d")
                    row = days.setdefault(k, {})
                    row[x["who"]] = round(row.get(x["who"], 0.0) + x["pl"], 2)
                    row["n"] = row.get("n", 0) + 1
                    sym_add(sy, x["sym"], x["who"], x["pl"])
                v_week = [dict(day=k, **v) for k, v in sorted(days.items(), reverse=True)[:7]]
                SYMW[1] = sym_fin(sy)
            tpl = round(sum(h['pl'] for h in hist), 2)
            if SH_:                                      # أول يوم للحساب ورأس مالو معروف: الرقم الدقيق = الرصيد − رأس المال     # MT5 ما عم يعطي تاريخ: إذا الحساب انضاف اليوم ورأس مالو معروف ← المسكّر اليوم = الرصيد − رأس المال
                cap_ = capital(a.login)
                if cap_ is not None and first_day(a.login):
                    tpl = round(a.balance - cap_, 2)
            v_risk = safe_guard(a, tpl); mark("risk")
            # 🙈 اليدوي منسي من كل الأرقام (طلب صاحب البوت 7/12/2026): اليوم والأسبوع والسجل والعائم للبوتات بس.
            # الصفقات اليدوية المفتوحة بتضل بقائمة «المفتوحة» لتقدر تسكّرها، والتلميذ بيضل يتعلّم منها (manual_learn.json).
            # حارس حد اليوم (safe_guard فوق) بيضل على الحساب كلو، للأمان.
            tpl_all = tpl
            _e0 = ep_t()
            hist = [h for h in hist if h["who"] != "يدوي" and datetime.fromisoformat(h["at"]).timestamp() >= _e0]
            by_bot, hand = {}, {}                        # 🔄 ربح كل بوت وتسكيراتك من بداية العدّ بس
            for h in hist:
                by_bot[h["who"]] = round(by_bot.get(h["who"], 0.0) + h["pl"], 2)
                if h["hand"]:
                    hand[h["who"]] = round(hand.get(h["who"], 0.0) + h["pl"], 2)
            for p in pos:
                if p.get("who") != "يدوي":
                    by_bot.setdefault(p["who"], 0.0)
            tpl = round(sum(h["pl"] for h in hist), 2)
            fl_bots = round(sum(p["pl"] for p in pos if p.get("who") != "يدوي"), 2)
            v_dep = deposits(); mark("dep")
            v_jr = safe_journal(mt5.positions_get() or []); mark("journal")
            if SH_ and not [j for j in v_jr if not j.get("err")]:
                v_jr = [dict(x) for x in (_SH["list"] or [])[-80:]]       # 👥 سجل الظل للمقارنة
            v_jr = [dict(j, tf=tf_of(j.get("who"), _iso_ts(j.get("open_t")))) for j in v_jr
                    if j.get("who") != "يدوي" and (lambda t: t is None or t >= _e0)(_iso_ts(j.get("close_t")))]
            v_lab = None
            if not ACCT2:
                try:
                    import promote
                    v_lab = promote.tick()
                except Exception as e_:
                    v_lab = dict(err=repr(e_)[:160])
            live = dict(at=datetime.now(timezone.utc).isoformat(), login=a.login, server=a.server, leverage=a.leverage, demo=a.trade_mode == 0, currency=a.currency,
                        balance=a.balance, equity=a.equity, profit=fl_bots, profit_all=round(a.profit, 2), today_pl_all=tpl_all, margin=a.margin, free=a.margin_free,
                        connected=bool(ti.connected), trade_allowed=bool(ti.trade_allowed),
                        ping_ms=v_ping, ping_mt5=round((ti.ping_last or 0) / 1000, 1), api_ms=api_ms,
                        pos=pos, orders=ords, today=hist[-60:], today_pl=tpl,
                        today_n=len(hist), news=v_news, cmd=last_cmd, ea=v_ea[0], ea_ver=v_ea[1], guard=v_ea[2], cfg=v_cfg, cfg_at=cfg_at, syms=v_syms,
                        by_bot=by_bot, by_hand=hand, hand_rules=hand_rules_now(), man=_ML[2], basket=_BK.get("last"), sym_stats=SYMW[1], shadow=bool(SH_), sums=pnl_sums(), week_net=None, epoch=epoch(a), lab=v_lab, tf_now=_tf_now(), cut=(__import__('kolab').cut_table() if True else None), week=v_week, risk=v_risk, deposits=v_dep, journal=v_jr, loop_ms=round((time.time() - t0) * 1000), prof=dict(PROF), hist_dbg=_HD[1])
            wjson(LIVE, live)
            try:
                deadline_check()
            except Exception as e_:
                print("deadline", repr(e_)[:120], flush=True)
            try:
                chart_out()
            except Exception as e_:
                print("chart", repr(e_)[:120], flush=True)
            if time.time() - t0 > 5:
                print(datetime.now().strftime("%H:%M:%S"), "🐢 دورة بطيئة", round(time.time() - t0, 1), "ث:", {k: v for k, v in PROF.items() if v >= 200}, flush=True)
        except Exception as e:
            try:
                wjson(LIVE, dict(at=datetime.now(timezone.utc).isoformat(), error=repr(e)[:300]))
            except Exception:
                pass
        end, snap = t0 + 2, 0.0               # ننطر لحد ثانيتين، بس أمر اللوحة بيتنفّذ فوراً (كل 50ms منشيّك)
        while time.time() < end and not (ready and has_cmd()):
            try:
                fast_write()
            except Exception:
                pass
            time.sleep(0.1)


if __name__ == "__main__":
    main()
