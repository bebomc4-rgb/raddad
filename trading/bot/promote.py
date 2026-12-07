# -*- coding: utf-8 -*-
"""🧪➡️🅰️ النقل من المختبر (B) للحساب الأساسي (A). بيشتغل من لوحة الحساب A (kobot_feed) كل 10 دقايق.
  1) بيجمّع صفقات البوتات المسكّرة من الحسابين (journal.json، بلا اليدوي) بـ lab_rows.json (30 يوم، ما بينمسح شي من السجل).
  2) لكل صفقة: الفريم يلي كانت عليه (kolab.tf بوقت الفتح)، وساعة الفتح بتوقيت دمشق.
  3) القرارات (بنسب، مو بالدولار، لأن الحسابين حجمهن مختلف):
     • أحسن فريم لكل بوت لـ A: من صفقات B بآخر 14 يوم، فريم فيه ≥ 15 صفقة وعامل الربح ≥ 1.2 وأحسن من الافتراضي.
     • حظر بـ A: (بوت×عملة) أو (بوت×ساعة) بالحسابين سوا آخر 14 يوم: ≥ 8 صفقات وعامل الربح < 0.8.
     • بوت شغّال على A وآخر 7 أيام (الحسابين) ≥ 20 صفقة وعامل الربح < 0.7 ← بيطفى على A (auto_off).
       بوت طفّاه النقل وصار بـ B آخر 7 أيام ≥ 20 صفقة وعامل الربح ≥ 1.3 ← بيرجع يشتغل على A.
  4) بيكتب promote.json (القرارات + السجل) وبيرجّع ملخّص للوحة."""
import json
import os
import time
from datetime import datetime

import kolab

DK = kolab.DK
ROWS = os.path.join(DK, "lab_rows.json")
J1, J2 = os.path.join(DK, "journal.json"), os.path.join(DK, "acct2", "journal.json")
BOTS1 = os.path.join(DK, "bots.json")
KEEP_S = 30 * 86400
EVERY = 600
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


def collect():
    d = _j(ROWS, {"rows": {}})
    R = d.get("rows", {})
    for acct, p in ((1, J1), (2, J2)):
        for x in _j(p, []):
            if x.get("err") or x.get("who") in (None, "يدوي"):
                continue
            k = f"{acct}:{x.get('pos')}"
            if k in R:
                continue
            ot, ct = _ts(x.get("open_t")), _ts(x.get("close_t"))
            if ot is None or ct is None:
                continue
            b = kolab.NAME.get(x["who"], x["who"])
            R[k] = dict(a=acct, b=b, sym=x.get("sym"), ot=int(ot), ct=int(ct), pl=float(x.get("pl") or 0.0),
                        tf=kolab.tf(b, ot, acct2=(acct == 2)), h=int(((ot + 3 * 3600) % 86400) // 3600))
    for v in R.values():                               # الفريم بينحسب من جديد (قواعد kolab/tf_hist بتتحدّث)
        v["tf"] = kolab.tf(v["b"], v["ot"], acct2=(v["a"] == 2))
    cut = time.time() - KEEP_S
    d["rows"] = {k: v for k, v in R.items() if v["ct"] >= cut}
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
    return {k: st(v) for k, v in g.items()}


def decide(rows):
    now = time.time()
    P = _j(kolab.PROMOTE, {})
    log = P.get("log", [])[-60:]
    hist = P.get("tf_hist", [])
    r14 = [x for x in rows if x["ct"] >= now - 14 * 86400]
    r7 = [x for x in rows if x["ct"] >= now - 7 * 86400]
    lab = [x for x in r14 if x["a"] == 2]
    # 1) أحسن فريم لكل بوت
    by_tf = group(lab, lambda x: (x["b"], x["tf"]))
    tf_now = {}
    for bot in kolab.ROT:
        cur = kolab.tf(bot)
        cand = [(v["pf"], m) for (b, m), v in by_tf.items() if b == bot and v["n"] >= 15 and v["pf"] >= 1.2]
        best = max(cand)[1] if cand else kolab.DEFAULT[bot]
        dflt = by_tf.get((bot, kolab.DEFAULT[bot]))
        if cand and dflt and dflt["n"] >= 15 and dflt["pf"] >= max(cand)[0]:
            best = kolab.DEFAULT[bot]
        if best != cur:
            hist.append([int(now), bot, best])
            log.append([int(now), f"⏱ {bot}: الفريم بـ A صار {best} د (من المختبر)"])
        tf_now[bot] = best
    # 2) الحظر
    block = {}
    for (b, s), v in group(r14, lambda x: (x["b"], x["sym"])).items():
        if v["n"] >= 8 and v["pf"] < 0.8:
            block[f"{b}|{s}"] = v
    for (b, h), v in group(r14, lambda x: (x["b"], x["h"])).items():
        if v["n"] >= 8 and v["pf"] < 0.8:
            block[f"{b}|h{h}"] = v
    for k in set(block) - set(P.get("block", {})):
        log.append([int(now), f"⛔ A ما عاد يفوت: {k} (عامل الربح {block[k]['pf']}، {block[k]['n']} صفقة)"])
    for k in set(P.get("block", {})) - set(block):
        log.append([int(now), f"✅ رجع مسموح بـ A: {k}"])
    # 3) تشغيل/إطفاء البوتات على A
    bots = _j(BOTS1, {})
    auto_off = set(P.get("auto_off", []))
    key = {"A": "A", "B": "B", "hunter": "hunter", "news": "news", "mimic": "mimic"}
    b7 = group(r7, lambda x: x["b"])
    lab7 = group([x for x in r7 if x["a"] == 2], lambda x: x["b"])
    changed = False
    for b, k in key.items():
        v, l2 = b7.get(b), lab7.get(b)
        if bots.get(k, 1) and v and v["n"] >= 20 and v["pf"] < 0.7:
            bots[k] = 0; auto_off.add(k); changed = True
            log.append([int(now), f"⏸ طفّيت {b} على A (آخر 7 أيام: عامل الربح {v['pf']}، {v['n']} صفقة)"])
        elif not bots.get(k, 1) and k in auto_off and l2 and l2["n"] >= 20 and l2["pf"] >= 1.3:
            bots[k] = 1; auto_off.discard(k); changed = True
            log.append([int(now), f"▶ رجّعت {b} على A (المختبر آخر 7 أيام: عامل الربح {l2['pf']}، {l2['n']} صفقة)"])
    if changed:
        _w(BOTS1, bots)
    out = dict(at=int(now), tf=tf_now, tf_hist=hist[-200:], block=block, auto_off=sorted(auto_off), log=log[-60:],
               lab_tf={f"{b}|{m}": v for (b, m), v in by_tf.items()},
               lab_hour={f"{b}|h{h}": v for (b, h), v in group(lab, lambda x: (x["b"], x["h"])).items()},
               n=dict(all=len(rows), lab14=len(lab)))
    _w(kolab.PROMOTE, out)
    return out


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
