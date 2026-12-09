# -*- coding: utf-8 -*-
"""🧪➡️🅰️ المختبر والتعلّم من الأخطاء. بيشتغل من لوحة الحساب A (kobot_feed) كل دقيقتين.
  1) بيجمّع صفقات البوتات المسكّرة من الحسابين (journal.json، بلا اليدوي) بـ lab_rows.json (30 يوم، ما بينمسح شي من السجل).
     لكل صفقة: البوت، العملة، الفريم يلي كانت عليه (kolab.tf بوقت الفتح)، ساعة الفتح بتوقيت دمشق، النتيجة واللوت.
  2) ⛔ «3 غلطات» (طلب صاحب البوت 7/12/2026: «أي شي خطأ 3 مرات ما بينعاد، بالحسابين بيتجنّبوه»):
     الحالة = بوت × عملة × فريم × ساعة. إذا خسرت 3 مرات (والمجموع خسران، محسوب لكل لوت لأن الحسابين حجمهن مختلف)
     ← ممنوعة بالحسابين 24 ساعة. بعدها بتنجرّب من جديد: أول خسارة ← ممنوعة ضعف المدة (48 س، 4 أيام… لحد 7 أيام)،
     وإذا ربحت (صفقتين والمجموع رابح) ← بتنمسح من القائمة.
  3) ✅ أحسن فريم لكل بوت لـ A: من صفقات B بآخر 14 يوم، فريم فيه ≥ 15 صفقة وعامل الربح ≥ 1.2 وأحسن من الافتراضي.
  4) ما في حد خسارة يومي ولا إطفاء بوتات: البوتات بتضل تفتح صفقات لتتعلّم، والممنوع بس الحالات يلي غلطت 3 مرات.
  بيكتب promote.json (القرارات + السجل) وبيرجّع ملخّص للوحة."""
import json
import os
import time
from datetime import datetime

import kolab

DK = kolab.DK
ROWS = os.path.join(DK, "lab_rows.json")
J1, J2 = os.path.join(DK, "journal.json"), os.path.join(DK, "acct2", "journal.json")
KEEP_S = 30 * 86400
EVERY = 120
STRIKES = 3                       # كم غلطة لحتى تنمنع
BASE_S, MAX_S = 86400, 7 * 86400  # مدة المنع: 24 س، وبتتضاعف كل ما ترجع تغلط، لحد 7 أيام
_T = [0.0, None]


def _j(p, d):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def _w(p, d):
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False)
    os.replace(tmp, p)


def _ts(s):
    try:
        return datetime.fromisoformat(str(s)).timestamp()
    except Exception:
        return None


def bot_key(x):
    """اسم البوت للمختبر: الاستراتيجيات بمفتاحها (super، rsi، …) من الـ magic، والباقي من kolab.NAME."""
    w = x.get("who")
    if w in ("استراتيجية", "دونشيان") and x.get("magic"):
        try:
            import strategies as S
            k, _ = S.decode_magic(int(x["magic"]))
            if k:
                return k
        except Exception:
            pass
    return kolab.NAME.get(w, w)


def collect():
    d = _j(ROWS, {"rows": {}})
    R = d.get("rows", {})
    ch = False
    for acct, p in ((1, J1), (2, J2)):
        for x in _j(p, []):
            if x.get("err") or x.get("who") in (None, "يدوي"):
                continue
            k = f"{acct}:{x.get('pos')}"
            if k in R:
                if not R[k].get("lot") and x.get("lot"):
                    R[k]["lot"] = float(x["lot"])
                    ch = True
                continue
            ot, ct = _ts(x.get("open_t")), _ts(x.get("close_t"))
            if ot is None or ct is None:
                continue
            b = bot_key(x)
            R[k] = dict(a=acct, b=b, sym=x.get("sym"), ot=int(ot), ct=int(ct), pl=float(x.get("pl") or 0.0),
                        lot=float(x.get("lot") or 0.0) or None, h=int(((ot + 3 * 3600) % 86400) // 3600))
            ch = True
    for v in R.values():                               # الفريم بينحسب من جديد (قواعد kolab/tf_hist بتتحدّث)
        tf = kolab.tf(v["b"], v["ot"], acct2=(v["a"] == 2))
        vr = kolab.variant(v["b"], v["ot"], acct2=(v["a"] == 2))
        if v.get("tf") != tf or v.get("v") != vr:
            v["tf"], v["v"] = tf, vr
            ch = True
    cut = time.time() - KEEP_S
    n0 = len(R)
    d["rows"] = {k: v for k, v in R.items() if v["ct"] >= cut}
    if ch or len(d["rows"]) != n0:
        _w(ROWS, d)
    return list(d["rows"].values())


def st(xs):
    gp = sum(x["pl"] for x in xs if x["pl"] > 0)
    gl = -sum(x["pl"] for x in xs if x["pl"] < 0)
    n = len(xs)
    return dict(n=n, wr=round(sum(1 for x in xs if x["pl"] > 0) / n, 2) if n else 0.0,
                pf=round(gp / gl, 2) if gl > 0 else (9.99 if gp > 0 else 0.0))


def group(xs, key):
    g = {}
    for x in xs:
        g.setdefault(key(x), []).append(x)
    return g


def norm(x):
    """النتيجة لكل 0.01 لوت (الحسابين حجمهن مختلف)."""
    lot = x.get("lot") or 0.0
    return x["pl"] / (lot / 0.01) if lot > 0 else x["pl"]


def skey(x):
    return f"{x['b']}|{x['sym']}|{x['tf']}|h{x['h']}"


def _say_key(k):
    b, s, tf, h = k.split("|")
    return f"{kolab.NAME_AR.get(b, b)} {s} فريم {kolab.TF_AR.get(int(tf), tf + ' د')} الساعة {h[1:]}"


def strikes(rows, old, now, log):
    """⛔ الحالات يلي غلطت 3 مرات ← ممنوعة بالحسابين. old/new = {مفتاح: {n, until, since, nl, nw, at}}."""
    out = {}
    rows = [x for x in rows if x["b"] != "mimic"]           # التلميذ بيتعلّم من غلطاتو بالحالة (mimic_bot)، مو بالساعة
    old = {k: v for k, v in old.items() if not k.startswith("mimic|")}
    g = group(rows, skey)
    for k in set(g) | set(old):
        xs = sorted(g.get(k, []), key=lambda x: x["ct"])
        rec = dict(old.get(k) or {"n": 0, "since": 0, "until": 0})
        if rec.get("until", 0) > now:                      # لسا ممنوعة
            out[k] = rec
            continue
        new = [x for x in xs if x["ct"] > rec.get("since", 0)]
        loss = [x for x in new if x["pl"] < 0]
        net = sum(norm(x) for x in new)
        need = STRIKES if not rec.get("n") else 1          # بعد أول منع: غلطة وحدة بترجّع المنع (ضعف المدة)
        if len(loss) >= need and net < 0:
            n = int(rec.get("n") or 0) + 1
            dur = min(MAX_S, BASE_S * 2 ** (n - 1))
            out[k] = dict(n=n, until=int(now + dur), since=int(now + dur), nl=len(loss), nw=len(new) - len(loss), at=int(now))
            log.append([int(now), (f"⛔ {_say_key(k)}: غلط {len(loss)} مرات (انسجّلت للتعلّم، ما بتوقف)" if n == 1 else
                                   f"⛔ {_say_key(k)}: رجع غلط (المرة {n}، انسجّلت للتعلّم)")])
        elif rec.get("n") and len(new) >= 2 and net >= 0:   # رجعت انجرّبت وربحت ← انمسحت
            log.append([int(now), f"✅ {_say_key(k)}: رجعت انجرّبت وربحت ← ما عادت ممنوعة"])
        elif rec.get("n"):
            out[k] = rec                                   # خلص المنع، عم تنجرّب من جديد
    return out


A_BOTS = {"A": 1, "B": 1, "hunter": 1, "news": 0, "mimic": 0}   # طلب صاحب البوت: A رجع على الكسر أ وب ودونشيان والصياد (كانو عم يربحو)


def decide(rows):
    now = time.time()
    P = _j(kolab.PROMOTE, {})
    if not P.get("a_restored_1"):                           # مرة وحدة: مفاتيح A (اللوحة بتضل تقدر تغيّرها بعدين)
        try:
            _w(os.path.join(DK, "bots.json"), A_BOTS)
            P.setdefault("log", []).append([int(now), "▶ A رجع على الكسر أ والكسر ب ودونشيان والصياد (الأخبار والتلميذ على B بس)"])
        except Exception:
            pass
    log = P.get("log", [])[-80:]
    hist = P.get("tf_hist", [])
    r14 = [x for x in rows if x["ct"] >= now - 14 * 86400]
    lab = [x for x in r14 if x["a"] == 2]
    # 1) أحسن فريم لكل بوت لـ A
    by_tf = {k: st(v) for k, v in group(lab, lambda x: (x["b"], x["tf"])).items()}
    tf_now = {}
    for bot in kolab.ROT:
        cur = kolab.tf(bot)
        cand = [(v["pf"], m) for (b, m), v in by_tf.items() if b == bot and v["n"] >= 15 and v["pf"] >= 1.2]
        best = max(cand)[1] if cand else kolab.DEFAULT.get(bot, 1)
        dflt = by_tf.get((bot, kolab.DEFAULT.get(bot, 1)))
        if cand and dflt and dflt["n"] >= 15 and dflt["pf"] >= max(cand)[0]:
            best = kolab.DEFAULT.get(bot, 1)
        tf_now[bot] = best                                 # للعرض بس: فريم A صار بالساعة من وضع الـ65% (a_plan)
    # 2) ⛔ 3 غلطات ← ممنوع بالحسابين
    S = strikes(rows, P.get("strikes", {}), now, log)
    active = sorted(k for k, v in S.items() if v.get("until", 0) > now)
    # 3) 🎯 وضع الـ65% (طلب صاحب البوت 7/12): A بيفوت بس بالتركيبة (بوت×عملة×فريم×ساعة) يلي ثبتت بالحسابين:
    #    ≥ 10 صفقات آخر 14 يوم، نجاح ≥ 65%، والمجموع رابح (لكل 0.01 لوت). التلميذ برّا (إلو قاعدتو).
    allow, deny = {}, {}
    for k, xs in group([x for x in r14 if x["b"] != "mimic"], skey).items():
        n, w = len(xs), sum(1 for x in xs if x["pl"] > 0)
        net = sum(norm(x) for x in xs)
        if n >= 10 and w / n >= 0.65 and net > 0:
            allow[k] = dict(n=n, wr=round(w / n, 2), net=round(net, 2))
        elif n >= 10:                                   # ثبت إنها تحت 65% أو خسرانة ← A ما بيفوت فيها
            deny[k] = dict(n=n, wr=round(w / n, 2), net=round(net, 2))
    old_allow = P.get("allow") or {}
    for k in set(allow) - set(old_allow):
        log.append([int(now), f"🎯 ثبتت ({allow[k]['wr'] * 100:.0f}% من {allow[k]['n']}): {_say_key(k)} ← A صار يفوت فيها"])
    for k in set(old_allow) - set(allow):
        log.append([int(now), f"↩️ نزلت تحت 65%: {_say_key(k)} ← A ما عاد يفوت فيها"])
    plan = dict(P.get("a_plan") or {})                     # لكل بوت×ساعة: الفريم يلي فيه أحسن تركيبة ثابتة
    best = {}
    for k, v in allow.items():
        b, s_, m, h = k.split("|")
        bh = f"{b}|{h[1:]}"
        if bh not in best or (v["wr"], v["n"]) > best[bh][0]:
            best[bh] = ((v["wr"], v["n"]), int(m))
    for bh, (_, m) in best.items():
        if plan.get(bh) != m:
            b, h = bh.split("|")
            plan[bh] = m
            hist.append([int(now), b, m, int(h)])
    # 4) 🔁 (9/12 صاحب البوت: «الرابحة انقلها للحساب الأول، والخسرانة للحساب التاني لحتى تتعلّم، وبعدين رجّعها»):
    #    كل بوت بالحساب التاني آخر 3 أيام (≥8 صفقات، محسوبة لكل 0.01 لوت): رابح (عامل ربح ≥1.1) ← بيشتغل بالحساب الأول؛
    #    خسران ← بالحساب الأول ما بيفوت صفقات جديدة (بيضل يتعلّم بالتاني) لحد ما يرجع رابح. داتا قليلة ← بيضل متل ما هو.
    # 5) 🏆 (9/12 «هدول حطّهن بأول حساب»): لكل استراتيجية أحسن فريم بالمختبر (≥10 صفقات، نجاح ≥63%، عامل ربح ≥1.3)
    #    ← بتشتغل بالحساب الأول على هالفريم، وعلى الرموز يلي ربحت فيها بهالفريم (≥2 صفقات، رابحة لكل 0.01 لوت؛ وإلا XAUUSD).
    pick = {}
    for (b, m), v in by_tf.items():
        if b in ("mimic", "hilo_u", "news", "hunter", "B") or v["n"] < 10 or v["wr"] < 0.63 or v["pf"] < 1.3:
            continue
        if b in pick and (pick[b]["pf"], pick[b]["n"]) >= (v["pf"], v["n"]):
            continue
        ss = {}
        for x in lab:
            if x["b"] == b and x.get("tf") == m:
                ss.setdefault(x["sym"], []).append(norm(x))
        syms = sorted(s_ for s_, ps in ss.items() if len(ps) >= 2 and sum(ps) > 0) or ["XAUUSD"]
        pick[b] = dict(tf=int(m), syms=syms, n=v["n"], wr=v["wr"], pf=v["pf"])
    old_pick = P.get("a1_pick") or {}
    for b in set(pick) - set(old_pick):
        log.append([int(now), f"🏆 {kolab.NAME_AR.get(b, _names().get(b, b))} صارت بالحساب الأول على فريم {pick[b]['tf']} د ({pick[b]['wr'] * 100:.0f}% من {pick[b]['n']})"])
    for b in set(old_pick) - set(pick):
        log.append([int(now), f"↩️ {kolab.NAME_AR.get(b, _names().get(b, b))} نزلت عن الشروط ← طلعت من الحساب الأول"])
    gate = dict(P.get("a1_gate") or {})
    ptf = {b: v["tf"] for b, v in pick.items()}
    if "A" not in ptf:
        ptf["A"] = kolab.a_best_tf()
    r3 = [x for x in rows if x["a"] == 2 and x["ct"] >= now - 3 * 86400 and x["b"] not in ptf]
    r3 += [x for x in r14 if x["a"] == 2 and x["b"] in ptf and x.get("tf") == ptf[x["b"]]]   # المختارة: بس فريمها بالحساب الأول (14 يوم)
    for b, xs in group(r3, lambda x: x["b"]).items():
        if len(xs) < 8:
            continue
        gp = sum(norm(x) for x in xs if x["pl"] > 0)
        gl = -sum(norm(x) for x in xs if x["pl"] < 0)
        net, pf = gp - gl, (gp / gl if gl > 0 else 9.99)
        on = net > 0 and pf >= 1.1
        was = (gate.get(b) or {}).get("on", True)
        gate[b] = dict(on=on, n=len(xs), net=round(net, 2), pf=round(pf, 2), at=int(now))
        if on != was:
            log.append([int(now), (f"✅ {kolab.NAME_AR.get(b, b)} رجع يربح بالحساب التاني ({len(xs)} صفقة، عامل ربح {pf:.2f}) ← رجع للحساب الأول" if on else
                                   f"🔁 {kolab.NAME_AR.get(b, b)} عم يخسر بالحساب التاني ({len(xs)} صفقة، عامل ربح {pf:.2f}) ← بالحساب الأول ما بيفوت، بيتعلّم بالتاني")])
    # 6) 📈 لوت الرابح (9/12): لكل حساب ولكل استراتيجية: ربح ← درجة لفوق (×3، لحد kolab.LOTX_MAX)، خسارتين ورا بعض ← درجة لتحت.
    lotx, oldx = {}, (P.get("lotx") or {})
    for (a, b), xs in group([x for x in rows if x["ct"] >= kolab.LOTX_T0], lambda x: (x["a"], x["b"])).items():
        k = lr = 0
        for x in sorted(xs, key=lambda x: x["ct"]):
            if x["pl"] > 0:
                k, lr = min(kolab.LOTX_MAX, k + 1), 0
            elif x["pl"] < 0:
                lr += 1
                if lr >= 2:
                    k, lr = max(0, k - 1), 0
        lotx.setdefault(str(a), {})[b] = dict(k=k, lr=lr, n=len(xs))
        was = ((oldx.get(str(a)) or {}).get(b) or {}).get("k", 0)
        if k != was:
            log.append([int(now), f"{'📈' if k > was else '📉'} {kolab.NAME_AR.get(b, _names().get(b, b))} (الحساب {a}): اللوت صار ×{3 ** k}"])
    out = dict(at=int(now), lotx=lotx, a1_pick=pick, a1_gate=gate, tf=tf_now, tf_hist=hist[-400:], strikes=S, active=active, log=log[-80:], allow=allow, deny=deny, a_plan=plan, a_restored_1=1,
               lab_tf={f"{b}|{m}": v for (b, m), v in by_tf.items()},
               lab_var={f"{b}|{vv}": st(xs) for (b, vv), xs in group([x for x in lab if x.get("v") is not None], lambda x: (x["b"], x["v"])).items()},
               lab_best=sorted(([f"{b}|{x0}|{m}|{vv}", st(xs)] for (b, x0, m, vv), xs in
                                group(lab, lambda x: (x["b"], x["sym"], x["tf"], x.get("v", 0))).items() if len(xs) >= 10),
                               key=lambda r: (-r[1]["wr"], -r[1]["n"]))[:30],
               variants=[v[0] for v in kolab.VARIANTS], names=_names(),
               lab_hour={f"{b}|h{h}": st(v) for (b, h), v in group(lab, lambda x: (x["b"], x["h"])).items()},
               n=dict(all=len(rows), lab14=len(lab)))
    _w(kolab.PROMOTE, out)
    return out


def _names():
    try:
        import strategies as S
        return {k: v[0] for k, v in S.SYSTEMS.items()}
    except Exception:
        return {}


def tick():
    """من kobot_feed (الحساب A بس). بيرجّع آخر نتيجة (للوحة)."""
    if kolab.ACCT2:
        return None
    if time.time() - _T[0] >= EVERY or _T[1] is None:
        _T[0] = time.time()
        try:
            _T[1] = decide(collect())
        except Exception as e:
            _T[1] = dict(err=repr(e)[:200])
    return _T[1]
