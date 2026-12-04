#!/usr/bin/env bash
# تحديث السيرفر من GitHub: بيشتغل كـ root فوراً بعد كل تعديل (GitHub بيدق /api/deploy-hook) وكل دقيقة احتياط
# (1 تشرين التاني 2026) صار فوري: GitHub Actions → /api/deploy-hook → data/update-now → raddad-update.path
main() {
  # systemd ما بيعطي HOME → git ما بيشوف safe.directory تبع root وبيرفض المجلد (dubious ownership). هيك بيشتغل دايماً
  export HOME="${HOME:-/root}"
  git config --system --get-all safe.directory 2>/dev/null | grep -qx /opt/raddad || git config --system --add safe.directory /opt/raddad
  rm -f /opt/raddad/data/update-now
  cd /opt/raddad || return 0
  # بوت التداول (تجربة، trading/): طلب من صفحة /kobot.html (حفظ بيانات MT5 أو إيقاف) ← منشغّل التركيب بالخلفية
  if [ -f /opt/raddad/data/kobot/kick ] && [ -f trading/setup.sh ]; then rm -f /opt/raddad/data/kobot/kick; systemd-run --quiet --collect bash /opt/raddad/trading/setup.sh || true; fi
  git fetch -q origin main || return 0
  [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] && return 0
  local OLD; OLD=$(git rev-parse HEAD:package.json)
  local CHANGED; CHANGED=$(git diff --name-only HEAD origin/main)
  git reset -q --hard origin/main
  [ "$OLD" != "$(git rev-parse HEAD:package.json)" ] && npm install --omit=dev --no-audit --no-fund
  chown -R raddad:raddad /opt/raddad
  # هيرو ستور: مزامنة المورّد (مفصولة عن المجيب، بس على نفس السيرفر)
  if [ -f hero-sync/hero-sync.timer ]; then
    if ! cmp -s hero-sync/hero-sync.service /etc/systemd/system/hero-sync.service || ! cmp -s hero-sync/hero-sync.timer /etc/systemd/system/hero-sync.timer; then
      cp hero-sync/hero-sync.service hero-sync/hero-sync.timer /etc/systemd/system/
      systemctl daemon-reload; systemctl enable hero-sync.timer; systemctl restart hero-sync.timer
    fi
    echo "$CHANGED" | grep -q '^hero-sync/' && systemctl start --no-block hero-sync.service
  fi
  echo "[$(date -Is)] updated to $(git log -1 --format='%h %s')" >> /opt/raddad/data/update.log
  # بوت التداول: إذا تغيّر شي بـ trading/ منشغّل التركيب/التحديث بالخلفية (محدود بـ kobot.slice، والمجيب ما بيوقف)
  # إذا التعديل بس بملفات البايثون تبع البوت (trading/bot/*.py): نسخ سريع بلا ما يوقف MT5 — run-bots.sh بيعيد تشغيل البرامج لحالو بثواني
  if [ -f trading/setup.sh ] && echo "$CHANGED" | grep -q '^trading/'; then
    if ! echo "$CHANGED" | grep '^trading/' | grep -qvE '^trading/(bot/[^/]+\.py|bot/__pycache__/.*|VERSION)$' && [ -d /opt/kobot/bot ]; then
      install -o raddad -g raddad -m 644 trading/bot/*.py /opt/kobot/bot/ && echo "[$(date -Is)] تحديث سريع للبوت (بلا إيقاف MT5)" >> /opt/raddad/data/kobot/setup.log
    else systemd-run --quiet --collect bash /opt/raddad/trading/setup.sh || true; fi
  fi
  # تعديلات ما بتأثر عالمجيب (طلب سجل، GitHub، ملاحظات، صفحات public/ لأنها بتنقرا من الديسك): ما منعيد التشغيل
  if [ -n "$CHANGED" ] && ! echo "$CHANGED" | grep -qvE '^(deploy/diag-request|deploy/diag\.pub\.pem|\.github/|hero-sync/|trading/|public/|README|.*\.md$)'; then return 0; fi
  systemctl restart raddad
}
main "$@"; exit 0
