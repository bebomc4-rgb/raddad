#!/usr/bin/env bash
# البوتات الخفاف بس (الرابحة): الكسر أ، الكسر ب، والصياد. (مختبر الدهب بيطفي حالو بلا lab.py، وكان يعيد تشغيل الكل.)
# إذا وقف واحد، systemd بيرجّع الكل بعد 30 ثانية.
export HOME=/opt/kobot WINEPREFIX=/opt/kobot/wine WINEDEBUG=-all WINEARCH=win64 DISPLAY=:99 WINEDLLOVERRIDES="mscoree=d;mshtml=d;winedbg.exe=d"
export PYTHONIOENCODING=utf-8 PYTHONUTF8=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
L=/opt/raddad/data/kobot
cd /opt/kobot/bot || exit 1
PY="wine /opt/kobot/py/python.exe -u"
# wineserver وخدماتو من قبل بلا pipes (وإلا بيمسكوا pipe أول بوت وما منعرف إيمتى يوقف)
wineserver -k </dev/null >/dev/null 2>&1; sleep 1
wineserver -p </dev/null >/dev/null 2>&1
timeout -k 5 300 wineboot -u </dev/null >/dev/null 2>&1
# MT5 منشغّلو نحنا أول (مع تسجيل الدخول والتداول الآلي مفعّل) وبعدين البوتات بتتصل فيه
MT="C:\\Program Files\\MetaTrader 5\\terminal64.exe"
INI=/opt/kobot/start.ini
python3 - "$INI" <<'P'
import json, sys
c = json.load(open("/opt/raddad/data/kobot/login.json"))
ini = ("[Common]\r\nLogin=%s\r\nPassword=%s\r\nServer=%s\r\nKeepPrivate=1\r\nNewsEnable=0\r\n"
       "[Experts]\r\nAllowLiveTrading=1\r\nAllowDllImport=1\r\nEnabled=1\r\nAccount=0\r\nProfile=0\r\n") % (c["login"], c["password"], c["server"])
open(sys.argv[1], "w", encoding="utf-16").write(ini)
P
chmod 600 "$INI"
wine "$MT" /config:Z:\\opt\\kobot\\start.ini </dev/null >> "$L/mt5.log" 2>&1 &
echo "[$(date -Is)] MT5 starting" >> "$L/run.log"
sleep 90
{ echo "--- ps:"; ps -eo pid,etime,rss,args | grep -iE "terminal64|metatester|liveupdate" | grep -v grep | cut -c1-150
  for lf in $(ls -t /opt/kobot/wine/drive_c/users/*/AppData/Roaming/MetaQuotes/Terminal/*/logs/*.log "/opt/kobot/wine/drive_c/Program Files/MetaTrader 5/logs/"*.log 2>/dev/null | head -2); do
    echo "--- $lf"; iconv -f UTF-16LE -t UTF-8 "$lf" 2>/dev/null | tail -12 | cut -c1-200; done; } >> "$L/run.log" 2>&1
import -display :99 -window root -resize 50% "$L/screen.png" 2>/dev/null   # لقطة شاشة MT5 (بتطلع بالتشخيص المشفّر بس)
# بايثون ويندوز جوّا Wine بدو pipes للدخل والخرج (مو /dev/null ولا ملف)
run() { local log="$1"; shift; true | $PY "$@" 2>&1 | cat >> "$L/$log" & }
echo "[$(date -Is)] start" >> "$L/run.log"
on() { python3 -c "import json,sys;d=json.load(open('$L/bots.json')) if __import__('os').path.exists('$L/bots.json') else {};sys.exit(0 if d.get('$1',1) else 1)"; }   # مفاتيح اللوحة
run feed.log kobot_feed.py
on A && run strats.log strategies_bot.py all
sleep 20
on B && run straddle_b.log strategies_bot.py all XAUUSD --b
sleep 5
on hunter && run hunter.log hunter_bot.py
sleep 5
( while sleep 30; do date -Is > "$L/alive.txt"; done ) &
wait -n
echo "[$(date -Is)] a bot stopped — restarting all" >> "$L/run.log"
exit 1
