# -*- coding: utf-8 -*-
"""🧩 بوتات إضافية بلا إعادة تشغيل MT5.

بوت جديد = ملف .py + سطر هون، وبس. run-bots.sh بيقرا UNITS كل 10 ث (والملفين بينزلوا بالتحديث السريع)،
واللوحة (kobot_feed.py و src/kobot.js) بتقرا BOTS: مجال الـ magic والاسم.

UNITS: سطر لكل بوت — الاسم|البرنامج ووسائطو|السجل|الحساب التاني (1 = كمان عالتاني، 0 = الأساسي بس)
  الاسم أحرف إنكليزية صغيرة بس (2–12)، ومفتاحو بـ bots.json هو نفسو (مفتاح التشغيل باللوحة).
"""

UNITS = """
news|news_trader.py|news.log|1
mimic|mimic_bot.py|mimic.log|1
hilo|hilo_bot.py|hilo.log|1
"""

# مجال الـ magic لكل بوت (لازم ما يتداخل مع غيرو)، واسمو باللوحة، وشو بينكتب جنب صفقاتو
BOTS = {
    "news": dict(lo=90300, hi=90399, label="📰 بوت الأخبار", who="الأخبار"),
    "mimic": dict(lo=90400, hi=90499, label="🧑‍🎓 التلميذ (بيتعلّم منك)", who="التلميذ"),
    "hilo": dict(lo=90500, hi=90599, label="↕️ اختراعك (قناة القمم والقيعان)", who="اختراعك"),
}


def of(m):
    """(المفتاح، معلومات البوت) لرقم magic، أو (None, None)"""
    for k, v in BOTS.items():
        if v["lo"] <= m <= v["hi"]:
            return k, v
    return None, None
