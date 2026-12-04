#!/usr/bin/env bash
# بوت التداول KO_Bot (تجربة) على نفس سيرفر المجيب — محدود: 1.2GB رام ونص نواة (kobot.slice)، فالمجيب ما بيتأثر.
# بيشتغل كـ root من deploy/server-update.sh (بالخلفية). بيتكرّر بلا ضرر.
# إيقاف البوتات: ملف /opt/raddad/data/kobot/off (زر «وقّف الكل» بصفحة /kobot.html). إيقاف كامل: احذف فولدر trading/ من الريبو.
set -u
D=/opt/raddad/data/kobot          # سجلات + كلمة سر MT5 (ما بتنرفع عالريبو)
K=/opt/kobot                      # Wine + بايثون + MT5 + نسخة البوت الشغّالة
SRC=/opt/raddad/trading
mkdir -p "$D" "$K"
chown raddad:raddad "$D" "$K"
exec >>"$D/setup.log" 2>&1
# تركيب قديم علقان؟ منوقّفو (هو وولادو) قبل ما ناخد القفل
for p in $(pgrep -f '/opt/raddad/trading/setup.sh'); do
  [ "$p" = "$$" ] && continue
  echo "[$(date -Is)] killing stuck setup $p"; pkill -KILL -P "$p" 2>/dev/null; kill -KILL "$p" 2>/dev/null
done
systemctl stop kobot-bots 2>/dev/null   # وإلا systemd بيرجّعها بنص التركيب (بعد 30 ث) و wineserver -k تبعها بيقتل البناء وMT5
sudo -u raddad env HOME=/opt/kobot WINEPREFIX=/opt/kobot/wine wineserver -k 2>/dev/null; pkill -KILL -u raddad -f "python.exe|wineserver|mt5setup|terminal64" 2>/dev/null
sleep 1
exec 9>"$D/.setup3.lock"; flock -n 9 || { echo "[$(date -Is)] setup already running"; exit 0; }
say() { echo "[$(date -Is)] $*"; echo "$*" > "$D/stage.txt"; chown raddad:raddad "$D/stage.txt"; }
echo "[$(date -Is)] start (pid $$)"
as() { sudo -u raddad env HOME="$K" WINEPREFIX="$K/wine" WINEDEBUG=-all WINEARCH=win64 DISPLAY=:99 WINEDLLOVERRIDES="mscoree=d;mshtml=d;winedbg.exe=d" "$@" 9>&-; }   # 9>&-: wineserver ما بيمسك القفل
# بايثون ويندوز جوّا Wine بيوقع («init_sys_streams: Invalid handle») إذا الدخل/الخرج /dev/null أو ملف ← منعطيه pipes
pyw() { true | timeout -k 5 600 sudo -u raddad env HOME="$K" WINEPREFIX="$K/wine" WINEDEBUG=-all WINEARCH=win64 DISPLAY=:99 WINEDLLOVERRIDES="mscoree=d;mshtml=d;winedbg.exe=d" PIP_DISABLE_PIP_VERSION_CHECK=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 wine "$K/py/python.exe" "$@" 9>&- 2>&1 | cat; return "${PIPESTATUS[1]}"; }

# ملف off (زر «وقّف الكل») بيوقّف البوتات بس؛ MT5 واللوحة بيضلّوا شغّالين (run-bots.sh بيقراه كل ثانيتين).

# 1) برامج لينكس
if ! command -v wine >/dev/null || ! command -v Xvfb >/dev/null || ! command -v unzip >/dev/null; then
  say "عم ركّب Wine و Xvfb (دقايق)..."
  dpkg --add-architecture i386
  # مرآة Hetzner ناقصها ملفات تحديثات الأمان (404) ← منضيف مصادر أوبونتو الرسمية جنبها (بتنفع كمان لباقي السيرفر)
  if [ ! -f /etc/apt/sources.list.d/kobot-official.sources ]; then
    printf 'Types: deb\nURIs: http://archive.ubuntu.com/ubuntu\nSuites: noble noble-updates\nComponents: main universe\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n\nTypes: deb\nURIs: http://security.ubuntu.com/ubuntu\nSuites: noble-security\nComponents: main universe\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n' > /etc/apt/sources.list.d/kobot-official.sources
  fi
  ok=0
  for i in 1 2 3; do                          # مرآة Hetzner أحياناً متأخرة (404): منعيد التحديث ومنجرّب
    apt-get clean; apt-get update -q
    if DEBIAN_FRONTEND=noninteractive apt-get install -y -q --fix-missing --no-install-recommends wine wine64 wine32:i386 xvfb xauth cabextract unzip curl ca-certificates sudo; then ok=1; break; fi
    sleep 60
  done
  [ "$ok" = 1 ] || { say "فشل تركيب Wine (مرآة التحديثات)، رح جرّب بالتحديث الجاي"; exit 1; }
fi

# MT5 الحديث بيرفض Wine 9.0 تبع أوبونتو («A debugger has been found running in your system») ← WineHQ stable (متل سكربت MetaQuotes الرسمي)
if ! wine --version 2>/dev/null | grep -qE 'wine-(1[0-9]|9\.[1-9])'; then
  say "عم ركّب نسخة Wine أحدث (WineHQ)..."
  systemctl stop kobot-bots 2>/dev/null
  mkdir -pm755 /etc/apt/keyrings
  curl -fsSL https://dl.winehq.org/wine-builds/winehq.key | gpg --dearmor --yes -o /etc/apt/keyrings/winehq-archive.key
  curl -fsSL -o /etc/apt/sources.list.d/winehq-noble.sources https://dl.winehq.org/wine-builds/ubuntu/dists/noble/winehq-noble.sources
  apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get remove -y -q wine wine64 wine32:i386 libwine libwine:i386 fonts-wine >/dev/null 2>&1
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q --install-recommends winehq-stable || { say "فشل تركيب WineHQ"; exit 1; }
  echo "[$(date -Is)] wine now: $(wine --version)"
fi
command -v import >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends imagemagick >/dev/null 2>&1   # لقطة شاشة MT5 للتشخيص
# 2) خدمات systemd (حدود الرام والمعالج)
echo "[$(date -Is)] units"
for u in kobot.slice kobot-xvfb.service kobot-bots.service; do
  cmp -s "$SRC/$u" "/etc/systemd/system/$u" || { cp "$SRC/$u" /etc/systemd/system/; CH=1; }
done
[ "${CH:-0}" = 1 ] && systemctl daemon-reload
timeout 60 systemctl start kobot-xvfb; echo "[$(date -Is)] xvfb rc=$?"
sleep 2

# 3) Wine prefix
if [ ! -f "$K/wine/system.reg" ]; then
  say "عم جهّز Wine..."
  as wineboot -i || true
  as wineserver -w || true
fi

# 4) بايثون ويندوز (النسخة المضمّنة، بلا مثبّت)
PYV=3.12.8
if [ ! -f "$K/py/python.exe" ]; then
  say "عم نزّل بايثون..."
  mkdir -p "$K/py"; cd "$K/py"
  curl -fsSL -o py.zip "https://www.python.org/ftp/python/$PYV/python-$PYV-embed-amd64.zip" && unzip -oq py.zip && rm -f py.zip
  sed -i 's/^#import site/import site/' python312._pth
  grep -q '^Lib\\site-packages' python312._pth || echo 'Lib\site-packages' >> python312._pth
  chown -R raddad:raddad "$K"
fi
[ -d "$K/py" ] && cp "$SRC/sitecustomize.py" "$K/py/sitecustomize.py"
# wineserver وخدمات Wine بيورثوا الـ pipe تبع أول برنامج ← «cat» ما بيخلص أبداً. منشغّلهن من قبل بلا pipes
as wineserver -p </dev/null >/dev/null 2>&1
timeout -k 5 300 sudo -u raddad env HOME="$K" WINEPREFIX="$K/wine" WINEDEBUG=-all DISPLAY=:99 WINEDLLOVERRIDES="mscoree=d;mshtml=d;winedbg.exe=d" wineboot -u </dev/null >/dev/null 2>&1 9>&- || true
echo "[$(date -Is)] wineboot done"
echo "[$(date -Is)] diag: processes"; ps -eo pid,user,etime,args | grep -iE "wine|\.exe|Xvfb" | grep -v grep | cut -c1-160
t40() { true | timeout -k 5 60 sudo -u raddad env HOME="$K" WINEPREFIX="$K/wine" WINEDEBUG=-all WINEARCH=win64 DISPLAY=:99 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 wine "$K/py/python.exe" "$@" 9>&- 2>&1 | cat | tail -3; echo "rc=${PIPESTATUS[1]}"; }
echo "[$(date -Is)] pip check"
if ! pyw -c "import pip" >/dev/null; then
  say "عم ركّب pip..."
  curl -fsSL -o "$K/py/get-pip.py" https://bootstrap.pypa.io/get-pip.py; chown raddad:raddad "$K/py/get-pip.py"
  pyw "Z:$K/py/get-pip.py" --no-warn-script-location -q || { say "فشل تركيب pip"; exit 1; }
fi
echo "[$(date -Is)] lib check"
if ! pyw -c "import MetaTrader5, numpy" >/dev/null; then
  say "عم ركّب مكتبة MetaTrader5..."
  # numpy 2 بتطلب ucrtbase.crealf يلي Wine 9 ما فيه (بتوقع) ← منثبّت numpy<2
  pyw -m pip install -q --no-warn-script-location "numpy<2" MetaTrader5 || { say "فشل تركيب MetaTrader5"; exit 1; }
fi

cp "$SRC/sitecustomize.py" "$K/py/sitecustomize.py"
# بايثون المضمّن (._pth) ما بيضيف مجلد السكربت لـ sys.path ← منضيف مجلد البوت
grep -qx 'Z:\\opt\\kobot\\bot' "$K/py/python312._pth" || echo 'Z:\opt\kobot\bot' >> "$K/py/python312._pth"
echo "[$(date -Is)] python ok"
echo "[$(date -Is)] mt5 check"
# 5) MetaTrader 5
MT="$K/wine/drive_c/Program Files/MetaTrader 5/terminal64.exe"
if [ ! -f "$MT" ]; then
  say "عم نزّل وركّب MetaTrader 5 (دقايق)..."
  curl -fsSL -o "$K/mt5setup.exe" "https://download.mql5.com/cdn/web/metaquotes.software.corp/mt5/mt5setup.exe"
  chown raddad:raddad "$K/mt5setup.exe"
  as timeout 900 wine "$K/mt5setup.exe" /auto || true
  as wineserver -k || true
  [ -f "$MT" ] || { say "فشل تركيب MetaTrader 5"; exit 1; }
fi

# 5ج) نسخة MT5 تانية لنسخ الصفقات (C:\KO_Copy1، وضع portable: كل بياناتها جوّا فولدرها). بلا Bases/logs الأساسي
CP="$K/wine/drive_c/KO_Copy1"
if [ -f "$MT" ] && [ ! -f "$CP/terminal64.exe" ]; then
  mkdir -p "$CP" && (cd "$K/wine/drive_c/Program Files/MetaTrader 5" && tar cf - --exclude=./Bases --exclude=./logs --exclude=./Tester --exclude=./MQL5/Logs --exclude=./Config/accounts.dat . ) | (cd "$CP" && tar xf -)
  chown -R raddad:raddad "$CP"; echo "[$(date -Is)] KO_Copy1: $(du -sh "$CP" 2>/dev/null | cut -f1)"
fi

# 5ب) KO_Fast.mq5: EA بيسكّر كل الصفقات سوا (OrderSendAsync) — منبنيه بـ MetaEditor بكل مجلد MQL5 (التثبيت والـ AppData)
if [ -f "$SRC/KO_Fast.mq5" ]; then
  ME='C:\Program Files\MetaTrader 5\metaeditor64.exe'
  for ex in "$K/wine/drive_c/Program Files/MetaTrader 5/MQL5/Experts" "$K"/wine/drive_c/users/*/AppData/Roaming/MetaQuotes/Terminal/*/MQL5/Experts; do
    [ -d "$ex" ] || continue
    if { ! cmp -s "$SRC/KO_Fast.mq5" "$ex/KO_Fast.built" && ! cmp -s "$SRC/KO_Fast.mq5" "$ex/KO_Fast.tried"; } || [ ! -f "$ex/KO_Fast.ex5" ]; then   # .built = انبنى بنجاح، .tried = جرّبناه وفشل (ما منعيد ننطر 3 د بكل تحديث)
      cp -f "$SRC/KO_Fast.mq5" "$ex/KO_Fast.tried"
      [ -f "$ex/KO_Fast.ex5" ] && mv -f "$ex/KO_Fast.ex5" "$ex/KO_Fast.ex5.old"
      cp -f "$SRC/KO_Fast.mq5" "$ex/KO_Fast.mq5"; chown raddad:raddad "$ex/KO_Fast.mq5"
      W=$(as winepath -w "$ex/KO_Fast.mq5" 2>/dev/null)
      true | as timeout -k 5 180 wine "$ME" /compile:"$W" /log 2>&1 | tail -3 | sed 's/^/  metaeditor: /'; echo "  compile rc=${PIPESTATUS[1]} W=$W"
      for _ in $(seq 180); do [ -f "$ex/KO_Fast.ex5" ] && break; sleep 1; done   # MetaEditor ممكن يرجع قبل ما يخلص البناء
      for lg in "$ex/KO_Fast.log" "$K/wine/drive_c/Program Files/MetaTrader 5/logs/metaeditor.log"; do   # سجل البناء (أخطاء الكود)
        [ -f "$lg" ] && { echo "  --- $lg"; (iconv -f UTF-16LE -t UTF-8 "$lg" 2>/dev/null || cat "$lg") | tr -d '\r\000' | tail -8 | sed 's/^/  /'; }; done
      if [ -f "$ex/KO_Fast.ex5" ]; then cp -f "$SRC/KO_Fast.mq5" "$ex/KO_Fast.built"
      else [ -f "$ex/KO_Fast.ex5.old" ] && cp -f "$ex/KO_Fast.ex5.old" "$ex/KO_Fast.ex5"; fi   # فشل ← منرجّع النسخة الشغّالة (وبنعيد نجرّب بالتحديث الجاي)
      echo "[$(date -Is)] KO_Fast compile in $ex: $([ -f "$ex/KO_Fast.ex5" ] && ! cmp -s "$ex/KO_Fast.ex5" "$ex/KO_Fast.ex5.old" && echo OK || echo FAIL-kept-old) $( (iconv -f UTF-16LE -t UTF-8 "$ex/KO_Fast.log" 2>/dev/null || cat "$ex/KO_Fast.log" 2>/dev/null) | tr -d '\r\000' | grep -iE 'result|error|warning' | tail -4 | tr '\n' ' ')"
    fi
  done
fi

# 6) نسخة البوت: الكود بيتحدّث دايماً، وملفات الحالة (json) ما بتنكتب فوقها
mkdir -p "$K/bot/logs"
cp -f "$SRC"/bot/*.py "$K/bot/"
for f in "$SRC"/bot/*.json; do [ -f "$K/bot/$(basename "$f")" ] || cp "$f" "$K/bot/"; done
python3 - <<'P'
import json
f = "/opt/kobot/bot/allowed_symbols.json"
d = json.load(open(f, encoding="utf-8"))
d["lab_syms"] = []          # عالسيرفر ما في مختبر: الكسر أ بيشتغل عالدهب كمان
json.dump(d, open(f, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
P
chown -R raddad:raddad "$K"

# 7) التشغيل: بس إذا صاحب المنصة حط بيانات حساب MT5 من صفحة /kobot.html
if [ ! -s "$D/login.json" ]; then
  say "جاهز ✅ — ناطر بيانات حساب MT5 من صفحة /kobot.html"
  exit 0
fi
echo "[$(date -Is)] starting bots"
systemctl enable kobot-bots >/dev/null 2>&1
timeout 60 systemctl restart --no-block kobot-bots 9>&-
say "شغّال ✅"
