#!/usr/bin/env bash
# تحديث السيرفر من GitHub: بيشتغل كـ root فوراً بعد كل تعديل (GitHub بيدق /api/deploy-hook) وكل دقيقة احتياط
# (1 تشرين التاني 2026) صار فوري: GitHub Actions → /api/deploy-hook → data/update-now → raddad-update.path
main() {
  # systemd ما بيعطي HOME → git ما بيشوف safe.directory تبع root وبيرفض المجلد (dubious ownership). هيك بيشتغل دايماً
  export HOME="${HOME:-/root}"
  git config --system --get-all safe.directory 2>/dev/null | grep -qx /opt/raddad || git config --system --add safe.directory /opt/raddad
  rm -f /opt/raddad/data/update-now
  cd /opt/raddad || return 0
  # (10/12/2026) حذف بوت التداول من السيرفر مرة وحدة: بعد ما انحذف trading/ من الريبو، منشغّل deploy/remove-trading.sh بالخلفية
  if [ ! -f /opt/raddad/data/trading-removed.done ] && [ -f deploy/remove-trading.sh ] && [ ! -f trading/setup.sh ]; then
    systemd-run --quiet --collect bash /opt/raddad/deploy/remove-trading.sh || true
  fi
  if [ -f /opt/raddad/data/trading-removed.done ] && [ ! -f /opt/raddad/data/trading-final.done ] && [ -f deploy/remove-trading-final.sh ]; then
    systemd-run --quiet --collect bash /opt/raddad/deploy/remove-trading-final.sh || true
  fi
  # (25/12/2026) الريبو الخاص: GitHub Actions بيبعت مفتاح قراية مؤقت مع /api/deploy-hook (data/update-token)، منستعملو مرة وحدة ومنمحيه.
  # بلا مفتاح: متل قبل (بيشتغل بس إذا الريبو عام). النتيجة بتبيّن بـ /api/whoami ← upd
  local TK="" HOW=""; [ -s data/update-token ] && TK=$(tr -d '\r\n ' < data/update-token); rm -f data/update-token
  export GIT_TERMINAL_PROMPT=0
  if [ -n "$TK" ] && GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$TK" | base64 -w0)" git fetch -q origin main 2>/dev/null; then HOW=token
  elif git fetch -q origin main 2>/dev/null; then HOW=anon
  else HOW=failed; fi
  if [ -n "$TK" ] || [ ! -f data/update-state ]; then echo "$(date +%s) $HOW" > data/update-state; chown raddad:raddad data/update-state 2>/dev/null; fi
  [ "$HOW" = failed ] && return 0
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
  # تعديلات ما بتأثر عالمجيب (طلب سجل، GitHub، ملاحظات، صفحات public/ لأنها بتنقرا من الديسك، وsrc/ship/ لأن ko-ship.js بيحمّل الجديد لحالو، وsrc/reply/ لأن ko-live.js متلو): ما منعيد التشغيل
  if [ -n "$CHANGED" ] && ! echo "$CHANGED" | grep -qvE '^(deploy/diag-request|deploy/diag\.pub\.pem|\.github/|hero-sync/|public/|src/ship/|src/reply/|tools/|README|.*\.md$)'; then return 0; fi
  systemctl restart raddad
}
main "$@"; exit 0
