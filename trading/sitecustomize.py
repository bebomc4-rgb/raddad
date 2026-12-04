# بيشتغل لحالو مع كل بوت (بايثون ويندوز جوّا Wine): mt5.initialize() بلا شي ← بيفتح MT5 تبع السيرفر وبيسجّل دخول
# من ملف /opt/raddad/data/kobot/login.json (صاحب المنصة بيعبّيه من /kobot.html؛ ما بينرفع عالريبو).
# بيشتغل بس لما البوت يستورد MetaTrader5 (مو مع كل بايثون، حتى pip ما يعلق).
import importlib.abc
import json
import os
import sys

# بايثون 3.12 بيسأل WMI عن نسخة الويندوز (platform)، وهالسؤال بيعلق جوّا Wine ← منلغيه (بيرجع للطريقة القديمة)
sys.modules.setdefault("_wmi", None)


def _patch(m):
    orig = m.initialize

    def _init(*a, **k):
        if not a and not k:
            two = os.environ.get("KO_ACCT") == "2"          # الحساب التاني: MT5 تبعو (C:\KO_Copy1، portable) وبياناتو من copy1.json
            k = dict(path=r"C:\KO_Copy1\terminal64.exe" if two else r"C:\Program Files\MetaTrader 5\terminal64.exe", timeout=90000)
            if two:
                k["portable"] = True
            try:
                with open(r"Z:\opt\raddad\data\kobot\copy1.json" if two else r"Z:\opt\raddad\data\kobot\login.json", encoding="utf-8") as f:
                    c = json.load(f)
                k.update(login=int(c["login"]), password=str(c["password"]), server=str(c["server"]))
            except Exception:
                pass
        return orig(*a, **k)

    m.initialize = _init


class _Hook(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path, target=None):
        if name != "MetaTrader5":
            return None
        sys.meta_path.remove(self)
        try:
            import importlib.util
            spec = importlib.util.find_spec(name)
        finally:
            pass
        if spec and spec.loader:
            ld = spec.loader
            orig_exec = ld.exec_module

            def exec_module(mod):
                orig_exec(mod)
                try:
                    _patch(mod)
                except Exception:
                    pass

            ld.exec_module = exec_module
        return spec


sys.meta_path.insert(0, _Hook())
