#!/usr/bin/env bash
# البوتات الخفاف بس (الرابحة): الكسر أ، الكسر ب، والصياد. (مختبر الدهب بيطفي حالو بلا lab.py، وكان يعيد تشغيل الكل.)
# 7/12/2026: البوت علّق كلو (الذاكرة خلصت) — هالتعديل بيعمل إعادة تشغيل كاملة عبر setup.sh
# MT5 واللوحة (kobot_feed) شغّالين دايماً. كل بوت بيشتغل/بيوقف لحالو خلال ثواني حسب bots.json و off
# (بلا ما نعيد تشغيل MT5). لما يوقف بوت منلغي أوامرو المعلّقة (ما في مين يدير أمر بلا بوت). إذا وقع بوت منرجّعو بعد 20 ث.
# إذا MT5 نفسو وقف ← exit 1 وsystemd بيرجّع الكل.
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
       "[Experts]\r\nAllowLiveTrading=1\r\nAllowDllImport=1\r\nEnabled=1\r\nAccount=0\r\nProfile=0\r\n"
       "[StartUp]\r\nExpert=KO_Fast\r\nExpertParameters=KO_Fast.set\r\nSymbol=EURUSD\r\nPeriod=M1\r\n") % (c["login"], c["password"], c["server"])   # EA التسكير السريع على شارت
open(sys.argv[1], "w", encoding="utf-16").write(ini)
# 🔒 قفل الربح بالـ EA (كل 20ms) بنفس أرقام اللوحة: من lock_from$ ربح ← ما بيرجع تحت الأعلى × keep
try:
    sc = json.load(open("/opt/kobot/bot/straddle_cfg.json"))
except Exception:
    sc = {}
gp = min(0.9, max(0.1, float(sc.get("give_pct", 0.5))))
st = "TimerMs=20\r\nA_LockFrom=%s\r\nA_GiveMax=1000000\r\nB_LockFrom=%s\r\nB_GiveMax=1000000\r\nGivePct=%s\r\n" % (
    float(sc.get("lock_from_A", 1.0)), float(sc.get("lock_from_B", 1.0)), gp)
import os
pd = "/opt/kobot/wine/drive_c/Program Files/MetaTrader 5/MQL5/Presets"
os.makedirs(pd, exist_ok=True)
open(os.path.join(pd, "KO_Fast.set"), "w", encoding="utf-16").write(st)
P
chmod 600 "$INI"
wine "$MT" /config:Z:\\opt\\kobot\\start.ini </dev/null >> "$L/mt5.log" 2>&1 &
echo "[$(date -Is)] MT5 starting" >> "$L/run.log"
sleep 90
{ echo "--- ps:"; ps -eo pid,etime,rss,args | grep -iE "terminal64|metatester|liveupdate" | grep -v grep | cut -c1-150
  for lf in $(ls -t /opt/kobot/wine/drive_c/users/*/AppData/Roaming/MetaQuotes/Terminal/*/logs/*.log "/opt/kobot/wine/drive_c/Program Files/MetaTrader 5/logs/"*.log 2>/dev/null | head -2); do
    echo "--- $lf"; iconv -f UTF-16LE -t UTF-8 "$lf" 2>/dev/null | tail -12 | cut -c1-200; done; } >> "$L/run.log" 2>&1
import -display :99 -window root -resize 50% "$L/screen.png" 2>/dev/null   # لقطة شاشة MT5 (بتطلع بالتشخيص المشفّر بس)
# بايثون ويندوز جوّا Wine بدو pipes للدخل والخرج (مو /dev/null ولا ملف). كل بوت بمجموعة عمليات لحالو (setsid) لنقدر نوقّفو لحالو.
# أولوية المعالج: اللوحات والحارس والنسخ أول (0)، البوتات بعدهن (5)، والمتعلّم آخر شي (19، حسابات تقيلة بلا استعجال)
nic() { case "$1" in feed|feed2|guard2|copier|master) echo 0;; learner) echo 19;; *) echo 5;; esac; }
start() { local name="$1" log="$2"; shift 2
  setsid bash -c 'true | nice -n '"$(nic "$name")"' '"$PY"' "$@" 2>&1 | cat >> "'"$L/$log"'"' _ "$@" </dev/null &
  PG[$name]=$!; ST[$name]=$(date +%s); echo "[$(date -Is)] ▶ $name (pg ${PG[$name]})" >> "$L/run.log"; }
# الحساب التاني بوتاتو مستقلة: نفس البرامج من /opt/kobot/bot2 (ملفات حالة لحالها) مع KO_ACCT=2 (sitecustomize بيوصلها بـ MT5 التاني)
start2() { local name="$1" log="$2"; shift 2
  setsid bash -c 'cd /opt/kobot/bot2 && true | KO_ACCT=2 nice -n '"$(nic "$name")"' '"$PY"' "$@" 2>&1 | cat >> "'"$L/acct2/$log"'"' _ "$@" </dev/null &
  PG[$name]=$!; ST[$name]=$(date +%s); echo "[$(date -Is)] ▶ $name (pg ${PG[$name]})" >> "$L/run.log"; }
alive() { local g="${PG[$1]:-}"; [ -n "$g" ] && kill -0 -- "-$g" 2>/dev/null; }
stop() { local g="${PG[$1]:-}"; [ -n "$g" ] || return 0
  kill -TERM -- "-$g" 2>/dev/null; for _ in 1 2 3 4 5; do kill -0 -- "-$g" 2>/dev/null || break; sleep 1; done
  kill -KILL -- "-$g" 2>/dev/null; PG[$1]=""; echo "[$(date -Is)] ■ $1" >> "$L/run.log"
  [ "${2:-}" = keep ] || case "$1" in feed|feed2|guard2|copier|master|learner) ;;
    *2) printf '{"do":"cancel_orders","bot":"%s","by":"stop"}' "${1%2}" > "$L/acct2/cmd_stop_${1%2}.json";;
    *) printf '{"do":"cancel_orders","bot":"%s","by":"stop"}' "$1" > "$L/cmd_stop_$1.json";; esac; }   # أوامرو المعلّقة بتنلغى
want() { [ -f "$L/off" ] && return 1; [ -f "$L/bots.json" ] || return 0; ! grep -Eq "\"$1\": *0" "$L/bots.json"; }
# 🧪 الحساب التاني (المختبر) إلو مفاتيحو لحالو: acct2/bots.json (إذا مو موجود: متل الأساسي)
# 8/12: كل حساب إلو «شغّل/وقّف الكل» لحالو: الأساسي $L/off، التاني $L/acct2/off (كان واحد للتنين ← شغّل A اشتغل B ووقع السيرفر)
want2() { [ -f "$L/acct2/off" ] && return 1; local f="$L/acct2/bots.json"; [ -f "$f" ] || f="$L/bots.json"; [ -f "$f" ] || return 0; ! grep -Eq "\"$1\": *0" "$f"; }
declare -A PG=() ARGS=() LOGF=() LAST=() TWO=() ST=()
# ⏱ بوت واحد بيبلّش كل دورة (2 ث): إذا كلهن بلّشوا سوا (بعد تحديث) الرام بتطلع فوق الحد وMT5 التاني بيعلق دقايق
SN=0
slot() { [ "$SN" -lt 1 ] || return 1; SN=$((SN + 1)); }
slot2() { local x; for x in A B hunter $UX; do want "$x" && ! alive "$x" && [ $(($(date +%s) - ${LAST[$x]:-0})) -ge 20 ] && return 1; done; slot; }   # الحساب الأساسي أول
# 🧩 بوتات إضافية من /opt/kobot/bot/units.py (بتنزل بالتحديث السريع): بوت جديد بلا إعادة تشغيل MT5
UX=""
loadu() { local nu="" name prog log two
  while IFS='|' read -r name prog log two; do
    case "$name" in A|B|hunter|grid|learner|feed|copier|master|guard) continue;; esac
    ARGS[$name]="$prog"; LOGF[$name]="$log"; TWO[$name]="$two"; nu="$nu $name"
  done < <(sed -n '/^UNITS = """/,/^"""/p' /opt/kobot/bot/units.py 2>/dev/null | grep -E '^[a-z]{2,12}\|[a-z0-9_]+\.py[ a-zA-Z0-9_.-]*\|[a-z0-9_]+\.log\|[01]$')
  for u in $UX; do case " $nu " in *" $u "*) ;; *) [ -n "${PG[$u]:-}" ] && stop "$u"; [ -n "${PG[${u}2]:-}" ] && stop "${u}2";; esac; done
  [ "$nu" != "$UX" ] && echo "[$(date -Is)] بوتات إضافية:${nu:- ولا شي}" >> "$L/run.log"
  UX="$nu"; }
ux2() { local u; for u in $UX; do printf '%s2 ' "$u"; done; }
ARGS[A]="strategies_bot.py all";            LOGF[A]=strats.log
bsym() { grep -o '"B": *"[A-Z0-9.]*"' /opt/kobot/bot/straddle_mode.json 2>/dev/null | grep -o '[A-Z0-9.]*"$' | tr -d '"'; }   # رمز الكسر ب من اللوحة
BS=$(bsym); ARGS[B]="strategies_bot.py all ${BS:-XAUUSD} --b"; LOGF[B]=straddle_b.log
ARGS[hunter]="hunter_bot.py";               LOGF[hunter]=hunter.log
ARGS[learner]="hunter_bot.py --learner";    LOGF[learner]=learner.log   # 🧠 المتعلّم: بيعلّم الصياد أيا عملة بتربح (ما بيفتح صفقات). مع مفتاح الصياد، عالأساسي بس
echo "[$(date -Is)] start" >> "$L/run.log"
loadu
start feed feed.log kobot_feed.py
for b in A B hunter $UX; do want "$b" || printf '{"do":"cancel_orders","bot":"%s","by":"stop"}' "$b" > "$L/cmd_stop_$b.json"; done   # بوت واقف ← ما منخلّي أوامرو معلّقة
# 📋 نسخ الصفقات: MT5 تاني (C:\KO_Copy1، portable) على حساب copy1.json + copier.py. بيشتغل/بيوقف لحالو حسب الملف
CPW='C:\KO_Copy1\terminal64.exe'
cwant() { [ -f "$L/copy1.json" ] && ! grep -Eq '"on": *false' "$L/copy1.json"; }
cterm() { pgrep -u "$(id -u)" -f 'KO_Copy1.terminal64' >/dev/null; }
copy_off() { [ -n "${PG[copier]:-}" ] && stop copier; [ -n "${PG[master]:-}" ] && stop master; for u in A2 B2 hunter2 $(ux2)feed2 guard2; do [ -n "${PG[$u]:-}" ] && stop "$u"; done; if cterm; then pkill -u "$(id -u)" -f 'KO_Copy1.terminal64'; echo "[$(date -Is)] ■ MT5 النسخ" >> "$L/run.log"; fi; }
copy_term_start() {
  python3 - /opt/kobot/copy1.ini <<'P'
import json, sys
c = json.load(open("/opt/raddad/data/kobot/copy1.json"))
ini = ("[Common]\r\nLogin=%s\r\nPassword=%s\r\nServer=%s\r\nKeepPrivate=1\r\nNewsEnable=0\r\n"
       "[Experts]\r\nAllowLiveTrading=1\r\nAllowDllImport=1\r\nEnabled=1\r\nAccount=0\r\nProfile=0\r\n") % (c["login"], c["password"], c["server"])
open(sys.argv[1], "w", encoding="utf-16").write(ini)
P
  chmod 600 /opt/kobot/copy1.ini
  setsid wine "$CPW" /portable /config:Z:\\opt\\kobot\\copy1.ini </dev/null >> "$L/mt5copy.log" 2>&1 &
  echo "[$(date -Is)] ▶ MT5 النسخ" >> "$L/run.log"; }
# 🔒 أرقام قفل الربح للـ EA (من straddle_cfg.json). الـ EA ما بيقرا الـ set إلا مع تشغيل MT5 ← إذا تغيّرت من اللوحة منعيد تشغيل MT5
setdiff() { python3 - <<'P'
import json, os, sys
try:
    sc = json.load(open("/opt/kobot/bot/straddle_cfg.json"))
except Exception:
    sys.exit(0)
gp = min(0.9, max(0.1, float(sc.get("give_pct", 0.5))))
st = "TimerMs=20\r\nA_LockFrom=%s\r\nA_GiveMax=1000000\r\nB_LockFrom=%s\r\nB_GiveMax=1000000\r\nGivePct=%s\r\n" % (
    float(sc.get("lock_from_A", 1.0)), float(sc.get("lock_from_B", 1.0)), gp)
f = "/opt/kobot/wine/drive_c/Program Files/MetaTrader 5/MQL5/Presets/KO_Fast.set"
try:
    cur = open(f, encoding="utf-16").read()
except Exception:
    cur = ""
sys.exit(0 if cur.replace("\r\n", "\n") == st.replace("\r\n", "\n") else 1)
P
}
pyhash() { cat /opt/kobot/bot/*.py 2>/dev/null | md5sum | cut -c1-12; }
PH=$(pyhash)
cmode() { grep -Eq '"mode": *"copy"' "$L/copy1.json" 2>/dev/null && echo copy || echo bots; }   # افتراضي: بوتات مستقلة
B2=/opt/kobot/bot2
CONFS="straddle_cfg.json straddle_mode.json allowed_symbols.json manual_pairs.json strat_on.json strat_on_b.json params.json symbols.json big_hours.json"
sync2() {   # كود وإعدادات الحساب التاني = متل الأساسي (الإعدادات من اللوحة بتنطبّق عالتنين). ملفات الحالة لكل حساب لحالو
  mkdir -p "$B2/logs" "$L/acct2"
  if [ ! -f "$B2/.seeded" ]; then for f in /opt/kobot/bot/*.json; do case "$(basename "$f")" in *state*|adopted.json|unblock.json|ledger*|live_verdict.json) ;; *) cp -f "$f" "$B2/";; esac; done; touch "$B2/.seeded"; fi
  for f in /opt/kobot/bot/*.py; do cmp -s "$f" "$B2/${f##*/}" || cp -f "$f" "$B2/"; done
  for c in $CONFS; do [ -f "/opt/kobot/bot/$c" ] && ! cmp -s "/opt/kobot/bot/$c" "$B2/$c" && cp -f "/opt/kobot/bot/$c" "$B2/"; done; }
CM=""
n=0
while sleep 2; do
  SN=0
  pgrep -u "$(id -u)" -f 'MetaTrader 5.terminal64' >/dev/null || { echo "[$(date -Is)] MT5 وقف — إعادة تشغيل الكل" >> "$L/run.log"; for b in A B hunter $UX learner feed copier master A2 B2 hunter2 $(ux2)feed2 guard2; do stop "$b"; done; copy_off; exit 1; }
  alive feed || { echo "[$(date -Is)] feed وقع — رجّعتو" >> "$L/run.log"; start feed feed.log kobot_feed.py; }
  now=$(date +%s)
  nb=$(bsym); if [ -n "$nb" ] && [ "$nb" != "$BS" ]; then   # تغيّر رمز ب من اللوحة ← منعيد تشغيل ب لحالو
    echo "[$(date -Is)] الكسر ب: $BS ← $nb" >> "$L/run.log"; BS=$nb; ARGS[B]="strategies_bot.py all $BS --b"; stop B; LAST[B]=0; [ -n "${PG[B2]:-}" ] && { stop B2; LAST[B2]=0; }; fi
  if cwant; then
    m=$(stat -c %Y "$L/copy1.json" 2>/dev/null)
    if [ -n "$CM" ] && [ "$m" != "$CM" ]; then echo "[$(date -Is)] حساب النسخ تغيّر — إعادة تشغيلو" >> "$L/run.log"; copy_off; LAST[cterm]=0; fi
    CM=$m
    if ! cterm && [ $((now - ${LAST[cterm]:-0})) -ge 90 ]; then LAST[cterm]=$now; copy_term_start; fi
    [ "$(cmode)" = copy ] && { alive master || { [ -n "${PG[master]:-}" ] && echo "[$(date -Is)] لقطة النسخ وقعت — رجّعتها" >> "$L/run.log"; start master master.log kobot_master.py; }; }
    if [ "$(cmode)" = copy ]; then
      for u in A2 B2 hunter2 $(ux2)feed2 guard2; do [ -n "${PG[$u]:-}" ] && stop "$u"; done
      if cterm && [ $((now - ${LAST[cterm]:-0})) -ge 60 ] && ! alive copier && [ $((now - ${LAST[copier]:-0})) -ge 20 ]; then
        [ -n "${PG[copier]:-}" ] && echo "[$(date -Is)] النسخ وقع — رجّعتو" >> "$L/run.log"; LAST[copier]=$now; start copier copy.log copier.py; fi
    else   # 🤖 بوتات مستقلة عالحساب التاني (نفس المفاتيح والإعدادات)
      [ -n "${PG[copier]:-}" ] && stop copier; [ -n "${PG[master]:-}" ] && stop master
      if cterm && [ $((now - ${LAST[cterm]:-0})) -ge 60 ]; then
        [ $((n % 5)) = 1 ] && sync2
        alive guard2 || { [ -n "${PG[guard2]:-}" ] && echo "[$(date -Is)] حارس الحساب التاني وقع — رجّعتو" >> "$L/run.log"; start2 guard2 guard.log kobot_guard.py; }
        alive feed2 || { [ -n "${PG[feed2]:-}" ] && echo "[$(date -Is)] لوحة الحساب التاني وقعت — رجّعتها" >> "$L/run.log"; sync2; start2 feed2 feed.log kobot_feed.py; }
        for b in A B hunter $UX; do
          if want2 "$b" && [ "${TWO[$b]:-1}" != 0 ]; then
            if ! alive "${b}2" && [ $((now - ${LAST[${b}2]:-0})) -ge 20 ] && slot2; then LAST[${b}2]=$now; sync2; start2 "${b}2" "${LOGF[$b]}" ${ARGS[$b]}; fi
          elif [ -n "${PG[${b}2]:-}" ]; then stop "${b}2"; fi
        done
      fi
    fi
  elif [ -n "$CM" ] || cterm; then copy_off; CM=""; fi
  if want hunter; then
    if ! alive learner && [ $((now - ${LAST[learner]:-0})) -ge 60 ] && slot2; then LAST[learner]=$now; start learner learner.log ${ARGS[learner]}; fi
  elif [ -n "${PG[learner]:-}" ]; then stop learner keep; fi
  for b in A B hunter $UX; do
    if want "$b"; then
      if ! alive "$b" && [ $((now - ${LAST[$b]:-0})) -ge 20 ] && slot; then
        [ -n "${PG[$b]:-}" ] && echo "[$(date -Is)] $b وقع — رجّعتو" >> "$L/run.log"
        LAST[$b]=$now; start "$b" "${LOGF[$b]}" ${ARGS[$b]}
      fi
    elif [ -n "${PG[$b]:-}" ]; then stop "$b"; fi
  done
  n=$((n + 1)); [ $((n % 15)) = 0 ] && date -Is > "$L/alive.txt"
  [ $((n % 5)) = 2 ] && loadu
  if [ $((n % 15)) = 11 ]; then   # 🩺 اللوحة شغّالة بس ما عم تكتب (علقت بالاتصال بـ MT5) ← منوقّفها وبترجع لحالها بالدورة الجاية
    for f in feed feed2; do
      lj="$L/live.json"; [ "$f" = feed2 ] && lj="$L/acct2/live.json"
      if [ -n "${PG[$f]:-}" ] && [ -f "$lj" ] && [ $((now - ${ST[$f]:-now})) -gt 180 ]; then
        age=$((now - $(stat -c %Y "$lj"))); [ "$age" -gt 150 ] && { echo "[$(date -Is)] $f علقت (ما اتحدّثت من $age ث) — رجّعتها" >> "$L/run.log"; stop "$f"; }
      fi
    done
  fi
  if [ $((n % 5)) = 3 ]; then nh=$(pyhash); if [ "$nh" != "$PH" ]; then   # تحديث سريع لكود البايثون ← منعيد تشغيل البرامج بس (MT5 والأوامر المعلّقة بيضلّوا)
    PH=$nh; echo "[$(date -Is)] كود البوت اتحدّث — إعادة تشغيل البرامج بلا MT5" >> "$L/run.log"
    for b in A B hunter $UX learner copier master A2 B2 hunter2 $(ux2)feed2 guard2; do [ -n "${PG[$b]:-}" ] && { stop "$b" keep; LAST[$b]=0; }; done
    [ -d "$B2" ] && sync2
    stop feed; start feed feed.log kobot_feed.py; fi; fi
  if [ -f "$L/restart_mt5" ]; then   # 🔄 طلب من اللوحة: إعادة تشغيل MT5 (مثلاً بعد تبديل الحساب إذا التاريخ ما نزل)
    rm -f "$L/restart_mt5"; echo "[$(date -Is)] 🔄 إعادة تشغيل MT5 (طلب من اللوحة)" >> "$L/run.log"
    for b in A B hunter $UX learner feed copier master A2 B2 hunter2 $(ux2)feed2 guard2; do stop "$b" keep; done; copy_off; pkill -u "$(id -u)" -f 'MetaTrader 5.terminal64'; exit 1; fi
  if [ $((n % 15)) = 7 ] && ! setdiff; then   # أرقام قفل الربح تغيّرت ← إعادة تشغيل MT5 (الـ set بينكتب من جديد بأول التشغيل)
    echo "[$(date -Is)] قفل الربح تغيّر من اللوحة — إعادة تشغيل MT5 للـ EA" >> "$L/run.log"; for b in A B hunter $UX learner feed copier master A2 B2 hunter2 $(ux2)feed2 guard2; do stop "$b"; done; copy_off; pkill -u "$(id -u)" -f 'MetaTrader 5.terminal64'; exit 1; fi
done
