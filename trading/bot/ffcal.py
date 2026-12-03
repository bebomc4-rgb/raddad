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
