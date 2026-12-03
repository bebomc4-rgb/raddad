#!/usr/bin/env bash
# البوتات الأربعة الخفاف بس (الرابحة): الكسر أ، الكسر ب، الصياد، ومختبر الدهب بالاستراتيجيات الرابحة.
# إذا وقف واحد، systemd بيرجّع الكل بعد 30 ثانية.
export HOME=/opt/kobot WINEPREFIX=/opt/kobot/wine WINEDEBUG=-all WINEARCH=win64 DISPLAY=:99
export PYTHONIOENCODING=utf-8 PYTHONUTF8=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
L=/opt/raddad/data/kobot
cd /opt/kobot/bot || exit 1
PY="wine /opt/kobot/py/python.exe -u"
echo "[$(date -Is)] start" >> "$L/run.log"
$PY strategies_bot.py all >> "$L/strats.log" 2>&1 &
sleep 40                                    # الأول بيفتح MT5 وبيسجّل دخول، والباقي بيتصلوا فيه
$PY strategies_bot.py all XAUUSD --b >> "$L/straddle_b.log" 2>&1 &
sleep 5
$PY hunter_bot.py >> "$L/hunter.log" 2>&1 &
sleep 5
$PY strategies_bot.py all XAUUSD --on=lab_on_XAUUSD.json --lab >> "$L/lab_xau.log" 2>&1 &
( while sleep 30; do date -Is > "$L/alive.txt"; done ) &
wait -n
echo "[$(date -Is)] a bot stopped — restarting all" >> "$L/run.log"
exit 1
