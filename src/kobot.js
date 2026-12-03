// بوت التداول KO_Bot (تجربة، trading/): صفحة /kobot.html لمدير المنصة بس — حالة البوت، بيانات حساب MT5 (مرة وحدة)، تشغيل/إيقاف.
// كلمة سر MT5 بتنحفظ بـ data/kobot/login.json عالسيرفر بس (ما بترجع بأي رد، وما بتنرفع عالريبو).
import fs from 'node:fs';
import path from 'node:path';
import { router } from './routes.js';
import { DATA_DIR } from './config.js';
import { HttpError } from './http.js';

const D = path.join(DATA_DIR, 'kobot');
const need = (c, s, m) => { if (!c) throw new HttpError(s, m); };
const sup = ctx => { need(ctx.user, 401, 'سجّل دخول أول'); need(ctx.user.is_super, 403, 'هالقسم لمدير المنصة بس'); };
const tail = (f, n) => { try { return fs.readFileSync(path.join(D, f), 'utf8').split('\n').slice(-n).join('\n'); } catch { return ''; } };
const read = f => { try { return fs.readFileSync(path.join(D, f), 'utf8').trim(); } catch { return ''; } };
const kick = () => {
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(D, 'kick'), String(Date.now()));
  fs.writeFileSync(path.join(DATA_DIR, 'update-now'), String(Date.now()));   // بيصحّي server-update.sh (root) فوراً
};
const memNow = () => { try { return Math.round(Number(fs.readFileSync('/sys/fs/cgroup/kobot.slice/memory.current', 'utf8')) / 1048576); } catch { return null; } };

export function kobotStatus() {
  let login = null;
  try { const c = JSON.parse(fs.readFileSync(path.join(D, 'login.json'), 'utf8')); login = { login: c.login, server: c.server }; } catch {}
  return {
    stage: read('stage.txt') || 'لسا ما بلّش التركيب',
    off: fs.existsSync(path.join(D, 'off')),
    login, alive: read('alive.txt'), memMB: memNow(), memMaxMB: 1200,
    setup: tail('setup.log', 25), run: tail('run.log', 8),
    screen: (() => { try { const b = fs.readFileSync(path.join(D, 'screen.png')); return b.length < 400000 ? b.toString('base64') : 'big ' + b.length; } catch { return null; } })(),
    strats: tail('strats.log', 12), b: tail('straddle_b.log', 8), hunter: tail('hunter.log', 12), lab: tail('lab_xau.log', 8),
  };
}

router.get('/api/kobot/status', ctx => { sup(ctx); return kobotStatus(); });

router.post('/api/kobot/login', ctx => {
  sup(ctx);
  const login = String(ctx.body.login || '').trim(), server = String(ctx.body.server || '').trim(), password = String(ctx.body.password || '');
  need(/^\d{4,15}$/.test(login), 400, 'رقم الحساب لازم يكون أرقام بس');
  need(server.length >= 3 && server.length <= 80, 400, 'اكتب اسم السيرفر متل ما بـ MT5 (مثلاً MetaQuotes-Demo)');
  need(password.length >= 4 && password.length <= 100, 400, 'كلمة السر ناقصة');
  fs.mkdirSync(D, { recursive: true });
  const f = path.join(D, 'login.json');
  fs.writeFileSync(f, JSON.stringify({ login, server, password, at: new Date().toISOString() }), { mode: 0o600 });
  try { fs.chmodSync(f, 0o600); } catch {}
  try { fs.unlinkSync(path.join(D, 'off')); } catch {}
  kick();
  return { ok: true };
});

router.post('/api/kobot/power', ctx => {
  sup(ctx);
  const on = !!ctx.body.on;
  fs.mkdirSync(D, { recursive: true });
  if (on) { try { fs.unlinkSync(path.join(D, 'off')); } catch {} } else fs.writeFileSync(path.join(D, 'off'), String(Date.now()));
  kick();
  return { ok: true, on };
});
