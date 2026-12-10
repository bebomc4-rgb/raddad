#!/usr/bin/env bash
# حذف بوت التداول (MT5) من السيرفر نهائياً — يشتغل مرة وحدة كـ root من server-update.sh بعد ما انحذف trading/ من الريبو (10/12/2026).
# بيوقّف الخدمات، بيحذف Wine+MT5 (/opt/kobot)، وبيحط بيانات التداول القديمة بأرشيف (ما بيمسحها).
set -u
K=/opt/kobot
D=/opt/raddad/data
echo "[$(date -Is)] حذف بوت التداول: بدأ" >> "$D/update.log"
for u in kobot-bots kobot-xvfb; do systemctl stop "$u" 2>/dev/null; systemctl disable "$u" 2>/dev/null; done
sudo -u raddad env HOME="$K" WINEPREFIX="$K/wine" wineserver -k 2>/dev/null
pkill -KILL -u raddad -f 'python\.exe|wineserver|terminal64|mt5setup|run-bots\.sh' 2>/dev/null
pkill -KILL -x Xvfb 2>/dev/null
sleep 2
rm -f /etc/systemd/system/kobot-bots.service /etc/systemd/system/kobot-xvfb.service /etc/systemd/system/kobot.slice
systemctl daemon-reload
systemctl reset-failed 2>/dev/null
[ "$K" = /opt/kobot ] && rm -rf -- "$K"
if [ -d "$D/kobot" ] && [ ! -e "$D/kobot-archive" ]; then mv "$D/kobot" "$D/kobot-archive"; fi
touch "$D/trading-removed.done"
echo "[$(date -Is)] حذف بوت التداول: خلص (Wine+MT5 انحذفو، البيانات بـ data/kobot-archive)" >> "$D/update.log"
