# بيشتغل لحالو مع كل بوت (بايثون ويندوز جوّا Wine): mt5.initialize() بلا شي ← بيفتح MT5 تبع السيرفر وبيسجّل دخول
# من ملف /opt/raddad/data/kobot/login.json (صاحب المنصة بيعبّيه من /kobot.html؛ ما بينرفع عالريبو).
import json

try:
    import MetaTrader5 as _m

    _orig = _m.initialize

    def _init(*a, **k):
        if not a and not k:
            k = dict(path=r"C:\Program Files\MetaTrader 5\terminal64.exe", timeout=90000)
            try:
                with open(r"Z:\opt\raddad\data\kobot\login.json", encoding="utf-8") as f:
                    c = json.load(f)
                k.update(login=int(c["login"]), password=str(c["password"]), server=str(c["server"]))
            except Exception:
                pass
        return _orig(*a, **k)

    _m.initialize = _init
except Exception:
    pass
