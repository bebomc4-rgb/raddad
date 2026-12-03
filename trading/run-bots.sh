#!/usr/bin/env bash
# البوتات الأربعة الخفاف بس (الرابحة): الكسر أ، الكسر ب، الصياد، ومختبر الدهب بالاستراتيجيات الرابحة.
# إذا وقف واحد، systemd بيرجّع الكل بعد 30 ثانية.
export HOME=/opt/kobot WINEPREFIX=/opt/kobot/wine WINEDEBUG=-all WINEARCH=win64 DISPLAY=:99 WINEDLLOVERRIDES=winedbg.exe=d
export PYTHONIOENCODING=utf-8 PYTHONUTF8=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
L=/opt/raddad/data/kobot
cd /opt/kobot/bot || exit 1
PY="wine /opt/kobot/py/python.exe -u"
# بايثون ويندوز جوّا Wine بدو pipes للدخل والخرج (مو /dev/null ولا ملف)
run() { local log="$1"; shift; true | $PY "$@" 2>&1 | cat >> "$L/$log" & }
echo "[$(date -Is)] start" >> "$L/run.log"
# wineserver وخدماتو من قبل بلا pipes (وإلا بيمسكوا pipe أول بوت وما منعرف إيمتى يوقف)
wineserver -k </dev/null >/dev/null 2>&1; sleep 1
wineserver -p </dev/null >/dev/null 2>&1
wineboot -u </dev/null >/dev/null 2>&1
run strats.log strategies_bot.py all
sleep 40                                    # الأول بيفتح MT5 وبيسجّل دخول، والباقي بيتصلوا فيه
run straddle_b.log strategies_bot.py all XAUUSD --b
sleep 5
run hunter.log hunter_bot.py
sleep 5
run lab_xau.log strategies_bot.py all XAUUSD --on=lab_on_XAUUSD.json --lab
( while sleep 30; do date -Is > "$L/alive.txt"; done ) &
wait -n
echo "[$(date -Is)] a bot stopped — restarting all" >> "$L/run.log"
exit 1
