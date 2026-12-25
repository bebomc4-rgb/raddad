// ردّاد — منصة وكيل مبيعات ذكي على واتساب
import './src/off-guard.js'; // لازم يضل أول سطر: الكمبيوتر/الموبايل ما بيشتغلوا بعد ما انتقل المجيب للسيرفر
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config, ROOT, DATA_DIR } from './src/config.js';
import './src/db.js';

// مكتبة التشفير تبع واتساب بتطبع تفاصيل جلسات طويلة (وفيها مفاتيح) — منخفيها من السجل
const NOISY = /^(Closing session|Closing open session|Removing old closed session|Decrypted message with closed session|Migrating session|Session already closed|Session already open)/;
for (const k of ['log', 'info', 'warn']) {
  const orig = console[k].bind(console);
  console[k] = (...a) => { if (typeof a[0] === 'string' && NOISY.test(a[0])) return; orig(...a); };
}
import { router } from './src/routes.js';
import './src/routes-v2.js'; // نقاط الواجهة الجديدة (/next)
import './src/ko-wholesale.js'; // (2/12/2026) شغل صور الجملة بالخلفية (قراءة + تعديل) حتى لو اللوحة مسكّرة
import './src/hetzner-watch.js'; // (7/12/2026) بيسأل Hetzner كل ساعة إذا CX33 توفّر، وبيبعت لصاحب المتجر واتساب
import { replyInfo } from './src/ko-live.js'; // (25/12/2026) كلام البوت مع الزباين (src/reply/) بيتحدّث بلا إعادة تشغيل
import { siteWatchInfo } from './src/site-watch.js'; // (25/12/2026) بيفتح موقع KO SPORT كل دقيقتين، وإذا وقف بيبعت لصاحب المتجر واتساب
import { shipInfo } from './src/ko-ship.js'; // (25/12/2026) صور وصولات الشحن من صاحب المتجر ← لرقم الزبون المكتوب بالوصل
import './src/ko-stock.js'; // (6/12/2026) طابور رسائل «خبّرني لما يرجع» (بيبعت على مهل، ومحفوظ بملف)
import { HttpError, readBody, json, parseCookies, serveFile, fileVersion } from './src/http.js';
import { userFromToken } from './src/security.js';
import { getTenant } from './src/tenants.js';
import { subscribe } from './src/events.js';
import * as cloud from './src/whatsapp/cloud.js';
import { bootAll, statusAll } from './src/whatsapp/baileys.js';
import { startBatchWorker } from './src/batch.js';
import { startSubscriptionWorker } from './src/subscriptions.js';
import { startAutoWorker } from './src/autofolder.js';
import { startTunnel, stopTunnel, setPublishing, tunnelRunning } from './src/tunnel.js';
import { isActive, failoverStatus, startFailover, startPrimaryWatch } from './src/failover.js';
import { getSetting, q } from './src/db.js';
// نسخة الكود الشغّالة (GitHub بيتأكد منها بعد كل تعديل إنو وصل للسيرفر)
const CODE_VERSION = (() => { try { const h = fs.readFileSync(path.join(ROOT, '.git', 'HEAD'), 'utf8').trim(); const ref = h.startsWith('ref:') ? fs.readFileSync(path.join(ROOT, '.git', h.slice(5).trim()), 'utf8').trim() : h; return ref.slice(0, 7); } catch { return ''; } })();

// آخر تحديث من GitHub: إيمت، وبمفتاح (token) ولا بلا (anon). بيكتبو deploy/server-update.sh
const updInfo = () => { try { const [at, how] = fs.readFileSync(path.join(DATA_DIR, 'update-state'), 'utf8').trim().split(' '); return { at: new Date(+at * 1000).toISOString(), how }; } catch { return null; } };
const PUBLIC = path.join(ROOT, 'public');
const COOKIE = 'raddad_sid';

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const pathname = decodeURIComponent(url.pathname);
  const ip = (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
  // لوحة المجيب بتنفتح بس جوّا لوحة موقع Ko Sport (وممنوع أي موقع تاني يحطها جوّاته)
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self' https://ko-sport.pages.dev https://*.ko-sport.pages.dev https://ko-sport.online https://*.ko-sport.online");
  res.setHeader('Referrer-Policy', 'same-origin');

  try {
    // ===== Webhook الربط الرسمي من ميتا =====
    const wh = pathname.match(/^\/webhook\/wa\/(\d+)$/);
    if (wh) {
      const tenantId = Number(wh[1]);
      if (req.method === 'GET') {
        const ch = cloud.verifyWebhook(tenantId, Object.fromEntries(url.searchParams));
        res.writeHead(ch ? 200 : 403, { 'Content-Type': 'text/plain' });
        return res.end(ch || 'forbidden');
      }
      if (req.method === 'POST') {
        const raw = await readBody(req, 2 * 1024 * 1024);
        const t = getTenant(tenantId);
        if (!t || !cloud.checkSignature(t, raw, req.headers['x-hub-signature-256'])) { res.writeHead(403); return res.end(); }
        res.writeHead(200); res.end('ok'); // ميتا بدها رد سريع
        let payload; try { payload = JSON.parse(raw.toString('utf8')); } catch { return; }
        cloud.handleWebhook(tenantId, payload).catch(e => console.error('[cloud]', e.message));
        return;
      }
    }

    // ===== فيسبوك وإنستغرام (ردود التعليقات) =====
    if (pathname === '/meta' || pathname.startsWith('/meta/')) {
      const M = await import('./src/meta.js');
      const mu = userFromToken(parseCookies(req.headers.cookie)[COOKIE]);
      if (await M.handle(req, res, url, pathname, mu, mu ? getTenant(mu.tenant_id) : null, getTenant)) return;
    }

    // ===== مجيب المسنجر: إضافة الكروم/إيدج من نفس الكمبيوتر بس =====
    if (pathname.startsWith('/ext/messenger/')) {
      const MB = await import('./src/messenger.js');
      return MB.handleExtension(req, res, pathname);
    }

    // مين شغّال هلق (الكمبيوتر ولا الموبايل الاحتياط) — بيسألو الموبايل كل 30 ثانية
    if (pathname === '/api/whoami') return json(res, 200, { ...failoverStatus(), version: CODE_VERSION, wa: statusAll()[process.env.KO_TENANT_ID || 1]?.status || 'off', site: siteWatchInfo(), ship: shipInfo(), reply: replyInfo(), upd: updInfo() }); // wa: واتساب المتجر متصل؟ (open)، site: آخر فحص للموقع
    // KO SPORT: كل مناطق دمشق وريف دمشق من OpenStreetMap (أسماء أماكن عامة، بلا معلومات شخصية).
    // Cloudflare ممنوع من Overpass، فالسيرفر بيجيبها وبيحفظها 30 يوم، وموقع KO بيقراها من هون.
    if (pathname === '/api/ko-places') {
      const f = path.join(DATA_DIR, 'ko-places.json');
      let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
      const fresh = c && c.list && c.list.length > 200 && Date.now() - c.at < 30 * 864e5;
      if (!fresh && !globalThis.__koPlacesBusy && Date.now() - (globalThis.__koPlacesTry || 0) > 10 * 60_000) {
        globalThis.__koPlacesBusy = true; globalThis.__koPlacesTry = Date.now();
        const Q = '[out:json][timeout:180];(area["ISO3166-2"="SY-DI"];area["ISO3166-2"="SY-RD"];)->.a;nwr["place"~"^(city|town|village|hamlet|suburb|quarter|neighbourhood|city_block|locality)$"](area.a);out tags center;';
        (async () => {
          const errs = [];
          for (const u of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']) {
            try {
              const r = await fetch(u, { method: 'POST', body: 'data=' + encodeURIComponent(Q), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'KO-SPORT-delivery/1.0 (ko-sport.online)' }, signal: AbortSignal.timeout(200_000) });
              if (!r.ok) { errs.push(u + ' ' + r.status); continue; }
              const j = await r.json(), list = [];
              const cl = (x) => String(x || '').replace(/\s+/g, ' ').trim();
              for (const e of j.elements || []) {
                const t = e.tags || {}, lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
                const ar = cl(t['name:ar'] || (/[\u0600-\u06FF]/.test(t.name || '') ? t.name : ''));
                if (!ar || !lat) continue;
                const al = [t.name, t.alt_name, t['alt_name:ar'], t['old_name:ar'], t['short_name:ar'], t['name:en']].map(cl).filter((x) => x && x !== ar).join('|').replace(/;/g, '|');
                list.push([ar, +(+lat).toFixed(5), +(+lng).toFixed(5), al, t.place]);
              }
              if (list.length > 200) { fs.writeFileSync(f, JSON.stringify({ at: Date.now(), list })); console.log('[ko-places]', list.length, 'places'); return; }
              errs.push(u + ' few ' + list.length);
            } catch (e) { errs.push(u + ' ' + e.message); }
          }
          console.error('[ko-places] failed', errs.join(' | '));
          globalThis.__koPlacesErr = errs.join(' | ');
        })().finally(() => { globalThis.__koPlacesBusy = false; });
      }
      res.setHeader('access-control-allow-origin', '*');
      return json(res, 200, c ? { at: c.at, n: c.list.length, list: c.list } : { at: 0, n: 0, list: [], busy: !!globalThis.__koPlacesBusy, err: globalThis.__koPlacesErr || '' });
    }
    // سجل السيرفر مشفّر (لحتى المساعد يقرا السجل بلا ما صاحب المتجر يكتب أوامر): مشفّر بالمفتاح العام deploy/diag.pub.pem،
    // ما حدا بيقدر يقراه غير يلي معو المفتاح الخاص. GitHub بيجيبو بعد كل تعديل
    if (pathname === '/api/diag') {
      const now = Date.now();
      if (now - (globalThis.__diagAt || 0) < 10_000) return json(res, 429, { error: 'wait' });
      globalThis.__diagAt = now;
      try {
        const tail = (f, n) => { try { const t = fs.readFileSync(path.join(DATA_DIR, f), 'utf8'); return t.split('\n').slice(-n).join('\n'); } catch { return ''; } };
        const os = await import('node:os');
        const B = await import('./src/whatsapp/baileys.js').catch(() => ({}));
        let wa = null; try { wa = typeof B.statusAll === 'function' ? B.statusAll() : null; } catch {}
        const body = JSON.stringify({ at: new Date().toISOString(), version: CODE_VERSION, who: failoverStatus(), uptime: Math.round(process.uptime()), mem: { rss: Math.round(process.memoryUsage().rss / 1048576), free: Math.round(os.freemem() / 1048576), total: Math.round(os.totalmem() / 1048576) }, load: os.loadavg(), wa, update: tail('update.log', 10), heroSync: tail('hero-sync/last.log', 5), auth: (() => { const o = {}; try { const base = path.join(DATA_DIR, 'wa-sessions'); for (const d of fs.readdirSync(base)) { const f = path.join(base, d, 'creds.json'); let st = null, ok = false, me = null; try { st = fs.statSync(f); const j = JSON.parse(fs.readFileSync(f, 'utf8')); ok = true; me = j.me?.id || null; } catch {} o[d] = { size: st?.size ?? null, mtime: st?.mtime ?? null, ok, me, files: (() => { try { return fs.readdirSync(path.join(base, d)).length; } catch { return 0; } })() }; } } catch (e) { o.error = e.message; } return o; })(), auto: await import('./src/autofolder.js').then(A => q.all("SELECT key FROM platform_settings WHERE key LIKE 'auto_%'").map(r => { const tid = Number(r.key.slice(5)), c = A.getAuto(tid); let files = null; try { files = fs.readdirSync(c.folder, { recursive: true }).length; } catch (e) { files = 'ERR ' + e.code; } return { tid, folder: c.folder, running: c.running, uploading: c.uploading, current: c.current, grouping: c.grouping, stopReason: c.stopReason, files, products: A.listProducts(c.folder, tid).length, flat: A.flatImages(c.folder).length, items: q.all('SELECT status, COUNT(*) n FROM auto_items WHERE tenant_id = ? GROUP BY status', tid) }; })).catch(e => e.message), backup: await import('./src/backup.js').then(m => ({ key: m.backupKey(), ...m.backupStatus() })).catch(e => e.message), tenants: (() => { try { return q.all("SELECT id, name, status, wa_provider FROM tenants"); } catch (e) { return e.message; } })(), daily: (() => { try { return q.all("SELECT date(created_at + 10800, 'unixepoch') d, sender s, COUNT(*) n, COUNT(DISTINCT contact_id) c, SUM(CASE WHEN ai_via IS NOT NULL AND ai_via != '' THEN 1 ELSE 0 END) ai FROM messages WHERE tenant_id = ? AND created_at > unixepoch() - 75 * 86400 GROUP BY d, s ORDER BY d", Number(process.env.KO_TENANT_ID || 1)); } catch (e) { return e.message; } })(), aiVia: (() => { try { return q.all("SELECT ai_via v, COUNT(*) n FROM messages WHERE tenant_id = ? AND created_at > unixepoch() - 75 * 86400 AND sender = 'bot' GROUP BY v", Number(process.env.KO_TENANT_ID || 1)); } catch (e) { return e.message; } })(), log: tail('server.log', 400), ko: (() => { try { const fd = fs.openSync(path.join(DATA_DIR, 'server.log'), 'r'), sz = fs.fstatSync(fd).size, n = Math.min(sz, 8 * 1048576), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, sz - n); fs.closeSync(fd); return b.toString('utf8').split('\n').filter(l => /\[lag\]|\[heavy\]|active mode|offline backlog|offline preview|frames in \d+ min|\[ko-deliv\]|\[gkeys\]|\[ko-watchdog\]|\[ws-work\]|\[dprobe\]|\[copy-btn\]|\[ko-welcome\]|\[uncaught|\[in\]|\[ko-otp\]|KO code|\[trace\]|could not decrypt|deploy-hook|connected as|\[wa\] tenant \d+: (connection|closed|disconnected|logged)/.test(l)).slice(-300).join('\n'); } catch (e) { return e.message; } })(), contacts: (() => { try { return typeof B.contactsDiag === 'function' ? B.contactsDiag(Number(process.env.KO_TENANT_ID || 1)) : null; } catch (e) { return e.message; } })() });
        const pub = fs.readFileSync(path.join(ROOT, 'deploy', 'diag.pub.pem'), 'utf8');
        const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
        const c = crypto.createCipheriv('aes-256-gcm', key, iv);
        const enc = Buffer.concat([c.update(body, 'utf8'), c.final()]);
        const ek = crypto.publicEncrypt({ key: pub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
        return json(res, 200, { k: ek.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), d: enc.toString('base64') });
      } catch (e) { return json(res, 500, { error: e.message }); }
    }
    // GitHub بيدق هون بعد كل تعديل (.github/workflows/deploy.yml) → السيرفر بيسحب التعديل فوراً بدل ما يستنّى.
    // ما فيه سر: كل يلي بيعملو إنو السيرفر بيسأل GitHub إذا في جديد (مرة كل 15 ثانية بالأكتر)
    // (25/12/2026) مشان الريبو يصير خاص: GitHub بيبعت معو مفتاح مؤقت (github.token، قراية بس، بيموت أول ما يخلص الشغل)،
    // server-update.sh بيستعملو مرة وحدة وبيمحيه. مفتاح غلط ما بيعمل شي (بيرجع يسحب بلا مفتاح)
    if (pathname === '/api/deploy-hook') {
      const now = Date.now(), tk = String(req.headers['x-gh-token'] || '');
      if (/^gh[a-z]_[\w.-]{20,2000}$/.test(tk)) { try { fs.writeFileSync(path.join(DATA_DIR, 'update-token'), tk, { mode: 0o600 }); globalThis.__deployHookAt = 0; } catch (e) { console.error('[deploy-hook] token', e.message); } }
      if (now - (globalThis.__deployHookAt || 0) > 15_000) { globalThis.__deployHookAt = now; try { fs.writeFileSync(path.join(DATA_DIR, 'update-now'), String(now)); } catch (e) { console.error('[deploy-hook]', e.message); } console.log(`[deploy-hook] ${new Date().toISOString()} GitHub says there is an update`); }
      return json(res, 200, { ok: true });
    }
    // الموبايل الاحتياط بياخد من الكمبيوتر آخر المنتجات والإعدادات (بمفتاح سري بيعرفو الجهازين بس)
    if (pathname === '/api/sync/export') {
      const S = await import('./src/sync.js');
      const k = String(req.headers['x-sync-key'] || ''), want = S.syncKey();
      const ok = k.length === want.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(want));
      if (!ok || !isActive()) return json(res, 403, { error: 'ممنوع' }); // بس الجهاز الشغّال هلق بيعطي بياناتو
      return json(res, 200, S.exportData());
    }

    // ===== API =====
    if (pathname.startsWith('/api/')) {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[COOKIE];
      const user = userFromToken(token);
      const tenant = user ? getTenant(user.tenant_id) : null;

      if (pathname === '/api/events' && req.method === 'GET') {
        if (!user) return json(res, 401, { error: 'سجّل دخول أول' });
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write('retry: 3000\n\n');
        subscribe(user.tenant_id, res);
        return;
      }

      const m = router.match(req.method, pathname);
      if (!m) return json(res, 404, { error: 'غير موجود' });

      // حماية CSRF: الطلبات المعدّلة لازم تكون JSON من نفس الموقع
      let body = {};
      if (req.method !== 'GET') {
        const ct = req.headers['content-type'] || '';
        if (!ct.includes('application/json')) return json(res, 415, { error: 'JSON مطلوب' });
        const origin = req.headers.origin;
        if (origin && !config.dev) {
          let oh = ''; try { oh = new URL(origin).host; } catch {}
          const allowed = [req.headers.host, req.headers['x-forwarded-host']];
          if (config.publicUrl) { try { allowed.push(new URL(config.publicUrl).host); } catch {} }
          try { const pl = getSetting('public_link', {}); allowed.push(...(pl.hosts || [])); if (pl.last_url) allowed.push(new URL(pl.last_url).host); } catch {}
          if (!allowed.includes(oh)) return json(res, 403, { error: 'مصدر غير مسموح' });
        }
        const raw = await readBody(req);
        try { body = raw.length ? JSON.parse(raw.toString('utf8')) : {}; } catch { return json(res, 400, { error: 'JSON غير صالح' }); }
      }

      const secure = (req.headers['x-forwarded-proto'] || '').includes('https') || config.publicUrl.startsWith('https');
      const ctx = {
        req, res, ip, user, tenant, token, body, params: m.params, query: Object.fromEntries(url.searchParams),
        setCookie(value, maxAge = 30 * 86400) {
          res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; Max-Age=${maxAge}${secure ? '; Secure; SameSite=None; Partitioned' : '; SameSite=Lax'}`); // None: مشان يضل مسجّل دخول جوّا لوحة الموقع (الحماية من CSRF فوق: JSON + نفس المصدر)
        }
      };
      let out;
      for (const h of m.handlers) out = await h(ctx);
      if (out && Buffer.isBuffer(out.__file)) { res.writeHead(200, { 'Content-Type': out.type || 'application/octet-stream', 'Content-Length': out.__file.length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.filename || 'file')}`, 'Cache-Control': 'no-store' }); return res.end(out.__file); }
      return json(res, 200, out ?? { ok: true });
    }

    // ===== الملفات =====
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    if (pathname.startsWith('/uploads/')) {
      return serveFile(res, path.join(DATA_DIR, 'uploads', path.basename(pathname)), { cache: 'public, max-age=31536000, immutable' });
    }
    const safe = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
    const file = path.join(PUBLIC, safe);
    if (file.startsWith(PUBLIC) && path.extname(file) && !file.endsWith('index.html')) {
      // ملفات البرنامج دايماً بتتأكد من النسخة الجديدة (حتى ما يضل المتصفح على نسخة قديمة بعد التحديث)
      // ملف عليه رقم نسخة (?v=) = ما بيتغيّر أبداً → المتصفح و Cloudflare بيحفظوه وما بيرجعوا يطلبوه من الكمبيوتر
      if (url.searchParams.has('v')) return serveFile(res, file, { cache: 'public, max-age=31536000, immutable' });
      const fresh = /\.(js|css|html|webmanifest)$/.test(safe);
      return serveFile(res, file, { cache: fresh ? 'no-cache' : 'public, max-age=86400' });
    }
    // الواجهة الجديدة (تجربة جنب القديمة): /next
    if (pathname === '/next') { res.writeHead(301, { Location: '/next/' + (url.search || '') }); return res.end(); }
    if (pathname.startsWith('/next/')) {
      const NEXT = path.join(PUBLIC, 'next');
      // رقم النسخة على app.css بس: الصفحات بتستورد './app.js' بلا رقم، ولو حطّينا رقم على app.js بيتحمّل مرتين (نسختين شغّالين سوا)
      return serveFile(res, path.join(NEXT, 'index.html'), {
        transform: html => html.replace(/href="\/next\/([\w./-]+\.css)"/g, (m, f) => `href="/next/${f}?v=${fileVersion(path.join(NEXT, f))}"`)
      });
    }
    // الرابط الأساسي بيفتح الواجهة الجديدة (صاحب المنصة، 11 تشرين التاني 2026).
    // الواجهة القديمة صارت على /old/ (فيها أدوات صاحب المنصة: الاستوديو، التعديل التلقائي، العقول…)،
    // والروابط القديمة لهالأدوات (/#/studio …) بتروح لحالها على /old/
    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(`<!doctype html><meta charset="utf-8"><title>K FAST AI</title><script>var h=location.hash||"",t=["studio","auto","batch","ai","messenger","link","playground","more","quick","agent","connect","s"],k=h.replace("#/","").split("/")[0];location.replace((h.indexOf("#/")===0&&t.indexOf(k)>=0?"/old/":"/next/")+location.search+h)</script><noscript><a href="/next/">K FAST AI</a></noscript>`);
    }
    if (pathname === '/old') { res.writeHead(301, { Location: '/old/' + (url.search || '') }); return res.end(); }
    // الواجهة القديمة: منحط رقم نسخة على app.js و app.css
    return serveFile(res, path.join(PUBLIC, 'index.html'), {
      transform: html => html
        .replace('href="/app.css"', `href="/app.css?v=${fileVersion(path.join(PUBLIC, 'app.css'))}"`)
        .replace('src="/app.js"', `src="/app.js?v=${fileVersion(path.join(PUBLIC, 'app.js'))}"`)
    });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error('[http]', e);
    if (!res.headersSent) json(res, status, { error: status === 500 ? 'صار خطأ بالسيرفر' : e.message });
    else try { res.end(); } catch {}
  }
});

server.listen(config.port, config.host, () => {
  import('./src/ko-apology.js').then(m => { m.scheduleKoApology(); m.scheduleProbe(); m.scheduleDeliveryProbe(); m.scheduleCopyBtnTest(); m.scheduleGeminiTierProbe(); }).catch(e => console.error('[ko-apology]', e.message));
  console.log(`✅ ردّاد شغّال: http://localhost:${config.port}${config.mockAI ? '  (وضع الذكاء التجريبي MOCK_AI)' : ''}`);
  bootAll().catch(e => console.error('[boot]', e.message));
  startBatchWorker();
  startSubscriptionWorker();
  startAutoWorker();
  // الكمبيوتر بياخد كل نسخة جديدة من GitHub لحالو: منشغّل حلقة التحديث إذا مو شغّالة (مرة وحدة، وبتضل شغّالة لحالها)
  if (process.platform === 'win32' && failoverStatus().device === 'pc') {
    try {
      let alive = false;
      try { const pid = Number(fs.readFileSync(path.join(DATA_DIR, 'update-loop.pid'), 'utf8')); if (pid) { process.kill(pid, 0); alive = true; } } catch {}
      const script = path.join(ROOT, 'deploy', 'windows-update-loop.ps1');
      if (!alive && fs.existsSync(script)) {
        spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        console.log('[update] auto-update from GitHub started (every 5 minutes)');
      }
    } catch (e) { console.error('[update]', e.message); }
  }
  import('./src/sitesync.js').then(m => m.startSiteSync()).catch(e => console.error('[site]', e.message));
  import('./src/health.js').catch(e => console.error('[health]', e.message));
  if (failoverStatus().device === 'server') import('./src/backup.js').then(m => m.startBackups()).catch(e => console.error('[backup]', e.message));
  Promise.all([import('./src/stories.js'), import('./src/routes-v2.js')]).then(([S, R]) => S.startStories(tid => isActive() && R.responderUnlocked(tid))).catch(e => console.error('[stories]', e.message));
  // الموبايل الاحتياط ما بيوجّه الرابط العام لعندو إلا لما يستلم (الكمبيوتر وقف)
  // الأساسي: قبل ما ياخد الرابط، إذا الجهاز التاني هوي الشغّال هلق منسحب منو آخر البيانات (الحسابات، الاشتراكات…) لحتى ما يضيع شي
  // الاحتياط: نفق جاهز بس ما بينشر لحتى يستلم
  (async () => {
    if (isActive()) {
      try {
        const F = await import('./src/failover.js'), who = await F.whoIsLive(8000);
        if (who && who !== F.DEVICE) { const S = await import('./src/sync.js'), u = getSetting('public_link', {}).last_url; if (u) await S.pullFromPC(u, { force: true }); }
      } catch (e) { console.error('[failover] first sync', e.message); }
    }
    await startTunnel(config.port, { publish: isActive() });
  })().catch(e => console.error('[link]', e.message));
  startFailover(on => { if (on) { if (tunnelRunning()) setPublishing(true); else startTunnel(config.port).catch(e => console.error('[link]', e.message)); import('./src/agent.js').then(a => a.catchUp(10)).catch(e => console.error('[failover] catch up', e.message)); import('./src/whatsapp/baileys.js').then(b => b.flushKoLater()).catch(e => console.error('[failover] ko', e.message)); } else setPublishing(false); });
  startPrimaryWatch(() => startTunnel(config.port).catch(e => console.error('[link]', e.message)));
});

// الإيقاف بهدوء: منستنى حفظ ملفات الواتس يخلص قبل ما نطلع (الطلعة الفورية فضّت creds.json مرة)
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => {
  if (stopping) return; stopping = true;
  console.log('إيقاف...'); server.close();
  try { const B = await import('./src/whatsapp/baileys.js'); await B.stopAll(4000); } catch (e) { console.error('[stop]', e.message); }
  process.exit(0);
});
process.on('unhandledRejection', e => console.error('[unhandled]', e?.message || e));
// (1/12/2026) البوت وقع وعاد التشغيل بنص الشغل: تحميل ملف (صورة/PDF) انقطع من الطرف التاني («TypeError: terminated» / «other side closed»
// من undici جوّا Baileys)، والخطأ طلع على stream ما عليه مستمع. أخطاء الشبكة هي منسجّلها ومنكمّل؛ أي خطأ تاني منخلّيه يوقّع البوت متل قبل (systemd بيرجّعو)
const NET_ERR = /terminated|other side closed|ECONNRESET|EPIPE|ETIMEDOUT|ECONNREFUSED|socket hang up|UND_ERR|aborted/i;
process.on('uncaughtException', (e) => {
  const m = String((e && (e.message + ' ' + (e.cause && (e.cause.code || e.cause.message) || ''))) || e);
  if (NET_ERR.test(m) || NET_ERR.test(String(e && e.code))) { console.error('[uncaught-net] ignored:', m.slice(0, 200)); return; }
  console.error('[uncaught] fatal:', e && e.stack || e); process.exit(1);
});
