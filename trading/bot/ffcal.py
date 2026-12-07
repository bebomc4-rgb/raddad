# -*- coding: utf-8 -*-
"""📅 رزنامة Forex Factory مشتركة لكل البوتات (ملف واحد ff_calendar.json).

الموقع بيحظر (429) إذا انطلب كتير، فمنجيبها مرة كل نص ساعة بالكتير لكل البوتات سوا،
وإذا حظرنا منكمّل بالنسخة المحفوظة ومنرجع نجرّب بعد ساعة.
"""
import os
import json
import time
import urllib.request
import urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
if os.environ.get("KO_ACCT") == "2":                 # الحساب التاني (bot2): نفس ملف الأخبار تبع الأساسي — كان عندو نسخة قديمة لحالو
    HERE = r"Z:\opt\kobot\bot"
CACHE = os.path.join(HERE, "ff_calendar.json")
URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"


def _load():
    try:
        with open(CACHE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def _save(d):
    try:
        tmp = CACHE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)
        os.replace(tmp, CACHE)
    except Exception:
        pass


def get(max_age=1800):
    """بيرجّع (الأحداث، الخطأ أو None). الأحداث ممكن تكون من النسخة المحفوظة."""
    c = _load()
    now = time.time()
    data = c.get("data")
    if data is not None and now - c.get("t", 0) < max_age:
        return data, None
    if now < c.get("retry", 0):
        return data or [], c.get("err") or "عم نستنى"
    c["retry"] = now + 120                       # «حجز»: بوت تاني ما يطلبها بنفس اللحظة
    _save(c)
    try:
        req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) KO-Bot"})
        with urllib.request.urlopen(req, timeout=12) as f:
            data = json.loads(f.read().decode("utf-8"))
        _save(dict(t=now, data=data, retry=0, err=""))
        return data, None
    except urllib.error.HTTPError as e:
        err = f"{e.code}"
        wait = 3600 if e.code == 429 else 900
    except Exception as e:
        err = e.__class__.__name__
        wait = 600
    c.update(retry=now + wait, err=err)
    _save(c)
    return c.get("data") or [], err


NEXT_CACHE = os.path.join(HERE, "ff_calendar_next.json")
NEXT_URL = "https://nfs.faireconomy.media/ff_calendar_nextweek.json"


def get_next(max_age=6 * 3600):
    """أخبار الأسبوع الجاي (للوحة). الموقع بينشرها آخر الأسبوع؛ قبلها 404 ← منرجع نجرّب بعد 3 ساعات."""
    try:
        with open(NEXT_CACHE, encoding="utf-8") as f:
            c = json.load(f)
    except Exception:
        c = {}
    now = time.time()
    if (c.get("data") is not None and now - c.get("t", 0) < max_age) or now < c.get("retry", 0):
        return c.get("data") or []
    try:
        req = urllib.request.Request(NEXT_URL, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) KO-Bot"})
        with urllib.request.urlopen(req, timeout=12) as f:
            c = dict(t=now, data=json.loads(f.read().decode("utf-8")), retry=0)
    except Exception as e:
        c.update(retry=now + (3 * 3600 if "404" in str(e) else 3600), err=str(e)[:80])
    try:
        tmp = NEXT_CACHE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(c, f, ensure_ascii=False)
        os.replace(tmp, NEXT_CACHE)
    except Exception:
        pass
    return c.get("data") or []
