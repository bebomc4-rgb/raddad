#!/usr/bin/env bash
# الخطوة التانية من حذف بوت التداول (10/12/2026، صاحب المنصة: «احذف كلشي نهائي»): مسح أرشيف بياناتو وحزم Wine/Xvfb. بيشتغل مرة وحدة كـ root من server-update.sh.
set -u
D=/opt/raddad/data
echo "[$(date -Is)] حذف نهائي لبيانات التداول وحزم Wine: بدأ" >> "$D/update.log"
for x in "$D/kobot-archive" "$D/kobot"; do [ -d "$x" ] && rm -rf -- "$x"; done
PK=$(dpkg-query -W -f='${db:Status-Abbrev} ${Package}\n' 2>/dev/null | awk '$1 ~ /^ii/ && $2 ~ /^(wine|wine64|wine32|winehq-.*|libwine.*|fonts-wine|xvfb|cabextract)(:.*)?$/ {print $2}')
echo "[$(date -Is)] حزم رح تنشال: $(echo $PK | tr '\n' ' ')" >> "$D/update.log"
if [ -n "$PK" ]; then DEBIAN_FRONTEND=noninteractive timeout 900 apt-get purge -y -q $PK >> "$D/update.log" 2>&1 || echo "[$(date -Is)] apt purge فشل (ما فرق عالمجيب)" >> "$D/update.log"; fi
touch "$D/trading-final.done"
echo "[$(date -Is)] حذف نهائي: خلص (kobot-archive انمسح)" >> "$D/update.log"
df -h / | tail -1 >> "$D/update.log"
