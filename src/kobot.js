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
// الرام الحقيقية (بلا كاش الملفات يلي الكرنل بيرجّعو لحالو)
const memAnon = () => { try { const m = /^anon (\d+)/m.exec(fs.readFileSync('/sys/fs/cgroup/kobot.slice/memory.stat', 'utf8')); return m ? Math.round(Number(m[1]) / 1048576) : null; } catch { return null; } };

export function kobotStatus() {
  let login = null;
  try { const c = JSON.parse(fs.readFileSync(path.join(D, 'login.json'), 'utf8')); login = { login: c.login, server: c.server }; } catch {}
  return {
    stage: read('stage.txt') || 'لسا ما بلّش التركيب',
    off: fs.existsSync(path.join(D, 'off')),
    login, alive: read('alive.txt'), memMB: memNow(), memAnonMB: memAnon(), memMaxMB: 2048,
    setup: tail('setup.log', 25), run: tail('run.log', 8),
    strats: tail('strats.log', 12), b: tail('straddle_b.log', 8), hunter: (() => { try { return fs.readFileSync('/opt/kobot/bot/logs/hunter.log', 'utf8').split('\n').slice(-12).join('\n'); } catch { return tail('hunter.log', 12); } })(), lab: tail('lab_xau.log', 8),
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
  // ما في kick: run-bots.sh بيقرا off كل ثانيتين وبيوقّف/بيشغّل البوتات بلا ما يعيد تشغيل MT5
  return { ok: true, on };
});

// اللوحة الحيّة: الحساب، الصفقات، الأخبار، السرعة (بيكتبها kobot_feed.py جوّا Wine كل ثانيتين)
router.get('/api/kobot/live', ctx => {
  sup(ctx);
  let live = null; try { live = JSON.parse(fs.readFileSync(path.join(D, 'live.json'), 'utf8')); } catch {}
  let bots = {}; try { bots = JSON.parse(fs.readFileSync(path.join(D, 'bots.json'), 'utf8')); } catch {}
  return { live, bots: { A: bots.A ?? 1, B: bots.B ?? 1, hunter: bots.hunter ?? 1 }, ...kobotStatus() };
});

// تشغيل/إيقاف كل بوت لحالو (الكسر أ، الكسر ب، الصياد) ← خلال ثواني، والبوت يلي بيوقف بتنلغى أوامرو المعلّقة
router.post('/api/kobot/bots', ctx => {
  sup(ctx);
  const b = {}; for (const k of ['A', 'B', 'hunter']) b[k] = ctx.body[k] ? 1 : 0;
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(D, 'bots.json'), JSON.stringify(b));   // run-bots.sh بيطبّقو خلال ثواني (بلا إعادة تشغيل MT5)
  return { ok: true, bots: b };
});

// أوامر فورية: سكّر الكل / الرابح / الخاسر، أو الغي الأوامر المعلّقة (بس صفقات البوت، مو اليدوي)
// إعدادات البوتات من اللوحة: عملات الكسر أ، رمز الكسر ب، عملات الصياد، اللوت وأقصى خسارة للصفقة
// (kobot_feed.py جوّا Wine بيطبّقها على ملفات البوت خلال ثانية، والبوتات بتقراها لحالها)
router.post('/api/kobot/config', async ctx => {
  sup(ctx);
  const b = ctx.body || {};
  const syms = v => Array.isArray(v) ? v.map(x => String(x).toUpperCase()).filter(x => /^[A-Z0-9.]{3,16}$/.test(x)).slice(0, 60) : undefined;
  const n = v => (v === undefined || v === '' || v === null) ? undefined : Number(v);
  const req = {
    A: { syms: syms(b.A?.syms), lot: n(b.A?.lot), max_loss: n(b.A?.max_loss) },
    B: { sym: b.B?.sym !== undefined ? String(b.B.sym).toUpperCase().replace(/[^A-Z0-9.]/g, '').slice(0, 16) : undefined, lot: n(b.B?.lot), max_loss: n(b.B?.max_loss) },
    hunter: { syms: syms(b.hunter?.syms) },
  };
  for (const k of ['A', 'B']) for (const f of ['lot', 'max_loss']) if (req[k][f] !== undefined) need(Number.isFinite(req[k][f]) && req[k][f] > 0, 400, 'رقم غلط');
  const clean = o => JSON.parse(JSON.stringify(o));
  fs.writeFileSync(path.join(D, 'cfg_req.json'), JSON.stringify(clean(req)));
  for (let i = 0; i < 60; i++) {           // ننطر لحد 3 ث لحتى يتطبّق
    await new Promise(r => setTimeout(r, 50));
    if (!fs.existsSync(path.join(D, 'cfg_req.json'))) return { ok: true, applied: true };
  }
  return { ok: true, applied: false };
});

router.post('/api/kobot/cmd', async ctx => {
  sup(ctx);
  const d = String(ctx.body.do || '');
  need(['close_all', 'close_win', 'close_lose', 'cancel_orders', 'close_ticket', 'close_manual'].includes(d), 400, 'أمر مو معروف');
  const t = d === 'close_ticket' ? String(ctx.body.t || '') : '';
  need(d !== 'close_ticket' || /^\d{1,20}$/.test(t), 400, 'رقم الصفقة غلط');
  const id = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  fs.writeFileSync(path.join(D, 'cmd.json'), JSON.stringify({ do: d, t: t ? Number(t) : undefined, at: Date.now(), id }));
  // ننطر النتيجة من kobot_feed.py (بيشيّك كل 50ms) لحد 10 ثواني، فاللوحة بتعرف فوراً
  for (let i = 0; i < 200; i++) {
    await new Promise(r => setTimeout(r, 50));
    try { const r = JSON.parse(fs.readFileSync(path.join(D, 'cmd_result.json'), 'utf8')); if (r.id === id) return { ok: true, result: r }; } catch {}
  }
  return { ok: true, result: null };
});
