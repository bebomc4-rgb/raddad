// بوت التداول KO_Bot (تجربة، trading/): صفحة /kobot.html لمدير المنصة بس — حالة البوت، بيانات حساب MT5 (مرة وحدة)، تشغيل/إيقاف.
// كلمة سر MT5 بتنحفظ بـ data/kobot/login.json عالسيرفر بس (ما بترجع بأي رد، وما بتنرفع عالريبو).
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { router } from './routes.js';
import { DATA_DIR } from './config.js';
import { HttpError } from './http.js';
import { sendFromPlatform, adminPhone } from './notify.js';

const D = path.join(DATA_DIR, 'kobot');
const need = (c, s, m) => { if (!c) throw new HttpError(s, m); };
const sup = ctx => { need(ctx.user, 401, 'سجّل دخول أول'); need(ctx.user.is_super, 403, 'هالقسم لمدير المنصة بس'); };
const tail = (f, n) => { try { return fs.readFileSync(path.join(D, f), 'utf8').split('\n').slice(-n).join('\n'); } catch { return ''; } };
const read = f => { try { return fs.readFileSync(path.join(D, f), 'utf8').trim(); } catch { return ''; } };
// 🧩 بوتات إضافية من trading/bot/units.py (بوت جديد = .py + سطر هناك، بلا تعديل هون ولا إعادة تشغيل)
function units() {
  let t = ''; try { t = fs.readFileSync('/opt/kobot/bot/units.py', 'utf8'); } catch { return []; }
  const logs = {}; for (const m of t.matchAll(/^([a-z]{2,12})\|[^|\n]+\|([a-z0-9_]+\.log)\|([01])$/gm)) logs[m[1]] = { log: m[2], two: m[3] === '1' };
  const out = [];
  for (const m of t.matchAll(/^\s*"([a-z]{2,12})": dict\(lo=(\d+), hi=(\d+), label="([^"]+)", who="([^"]+)"\)/gm)) if (logs[m[1]]) out.push({ k: m[1], label: m[4], who: m[5], ...logs[m[1]] });
  return out;
}
const BOTKEYS = () => ['A', 'B', 'hunter', ...units().map(u => u.k)];
const kick = () => {
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(D, 'kick'), String(Date.now()));
  fs.writeFileSync(path.join(DATA_DIR, 'update-now'), String(Date.now()));   // بيصحّي server-update.sh (root) فوراً
};
const memNow = () => { try { return Math.round(Number(fs.readFileSync('/sys/fs/cgroup/kobot.slice/memory.current', 'utf8')) / 1048576); } catch { return null; } };
// الرام الحقيقية (بلا كاش الملفات يلي الكرنل بيرجّعو لحالو)
const memAnon = () => { try { const m = /^anon (\d+)/m.exec(fs.readFileSync('/sys/fs/cgroup/kobot.slice/memory.stat', 'utf8')); return m ? Math.round(Number(m[1]) / 1048576) : null; } catch { return null; } };

// 🩺 تشخيص (كل 30 ث بالكتير): مساحة الديسك وآخر سطور سجل MT5 الأساسي
const diagC = { t: 0, v: {} };
function diagCached() {
  if (Date.now() - diagC.t < 30000) return diagC.v;
  diagC.t = Date.now();
  diagC.v = {
    mt5grep: (() => { try { return execSync("for f in $(ls -t '/opt/kobot/wine/drive_c/Program Files/MetaTrader 5/logs/'*.log 2>/dev/null | head -2); do iconv -f UTF-16LE -t UTF-8 \"$f\" 2>/dev/null; done | grep -aiE 'synchron|history|authoriz|login|account|error|failed|database|base' | grep -v 'Trades\\s' | tail -25 | cut -c1-200", { encoding: 'utf8', timeout: 5000, shell: '/bin/bash' }); } catch { return null; } })(),
    disk: (() => { try { return execSync("df -BM --output=target,size,used,avail,pcent / /opt 2>/dev/null | tail -n +2", { encoding: 'utf8', timeout: 3000 }).trim(); } catch { return null; } })(),
    mt5log: (() => { try { return execSync("f=$(ls -t /opt/kobot/wine/drive_c/users/*/AppData/Roaming/MetaQuotes/Terminal/*/logs/*.log '/opt/kobot/wine/drive_c/Program Files/MetaTrader 5/logs/'*.log 2>/dev/null | head -1); [ -n \"$f\" ] && echo \"$f\" && iconv -f UTF-16LE -t UTF-8 \"$f\" 2>/dev/null | tail -25 | cut -c1-220", { encoding: 'utf8', timeout: 4000, shell: '/bin/bash' }); } catch { return null; } })()
  };
  return diagC.v;
}
// 🩺 المعالج: الحمل، وقديش انقطع البوت عن المعالج بسبب الحد (throttled)، والضغط (pressure)
const cpuPrev = { t: 0, u: 0, th: 0 };
function cpuInfo() {
  const rd = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const st = Object.fromEntries(rd('/sys/fs/cgroup/kobot.slice/cpu.stat').trim().split('\n').map(l => l.split(' ')).filter(x => x.length === 2).map(([k, v]) => [k, Number(v)]));
  const now = Date.now(), dt = (now - cpuPrev.t) * 1000, out = { load: rd('/proc/loadavg').split(' ').slice(0, 3).join(' '), pressure: rd('/sys/fs/cgroup/kobot.slice/cpu.pressure').split('\n')[0], max: rd('/sys/fs/cgroup/kobot.slice/cpu.max').trim(), nproc: (rd('/proc/cpuinfo').match(/^processor/gm) || []).length };
  if (cpuPrev.t && dt > 0) { out.usePct = Math.round((st.usage_usec - cpuPrev.u) / dt * 100); out.throttledPct = Math.round((st.throttled_usec - cpuPrev.th) / dt * 100); }
  Object.assign(cpuPrev, { t: now, u: st.usage_usec || 0, th: st.throttled_usec || 0 });
  return out;
}
// الرام لكل برنامج (لنعرف مين عم يكبر) + أعلى رقم باليوم (ram.json، من المراقب)
function procs() {
  try {
    return execSync("ps -eo rss=,pcpu=,etimes=,args= | grep -E 'python.exe|terminal64|wineserver' | grep -v grep", { encoding: 'utf8', timeout: 3000 })
      .trim().split('\n').filter(Boolean).map(l => { const m = /^\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/.exec(l); if (!m) return null; const cpu = Number(m[2]), up = Number(m[3]); m[2] = m[4];
        const a = m[2], name = /copier/.test(a) ? '📋 النسخ' : /kobot_feed/.test(a) ? 'اللوحة' : /--b/.test(a) ? 'الكسر ب' : /strategies_bot/.test(a) ? 'الكسر أ' : /hunter_bot.py --learner/.test(a) ? '🧠 المتعلّم' : /hunter/.test(a) ? 'الصياد' : /KO_Copy1/.test(a) ? 'MT5 النسخ' : /terminal64/.test(a) ? 'MT5' : /wineserver/.test(a) ? 'wineserver' : a.slice(0, 40);
        return { name, mb: Math.round(Number(m[1]) / 1024), cpu, up }; }).filter(Boolean).sort((x, y) => y.mb - x.mb);
  } catch { return []; }
}
function ramInfo() { const r = (() => { try { return JSON.parse(fs.readFileSync(path.join(D, 'ram.json'), 'utf8')); } catch { return {}; } })(); return { days: r.days || {}, procs: procs() }; }
export function kobotStatus() {
  let login = null;
  try { const c = JSON.parse(fs.readFileSync(path.join(D, 'login.json'), 'utf8')); login = { login: c.login, server: c.server }; } catch {}
  return {
    stage: read('stage.txt') || 'لسا ما بلّش التركيب',
    off: fs.existsSync(path.join(D, 'off')), off2: fs.existsSync(path.join(D, 'acct2', 'off')),
    ...diagCached(),
    login, alive: read('alive.txt'), memMB: memNow(), memAnonMB: memAnon(), memMaxMB: 3000, memHighMB: 2700, ram: ramInfo(), cpu: cpuInfo(), labLevel: (() => { try { return JSON.parse(fs.readFileSync(LABLV, 'utf8')); } catch { return null; } })(), sysMem: (() => { try { const t = fs.readFileSync('/proc/meminfo', 'utf8'); const g = k => Math.round(Number((new RegExp('^' + k + ':\\s+(\\d+)', 'm').exec(t) || [])[1] || 0) / 1024); return { total: g('MemTotal'), avail: g('MemAvailable'), swap: g('SwapTotal'), swapFree: g('SwapFree') }; } catch { return null; } })(),
    copy: (() => { try { const c = JSON.parse(fs.readFileSync(path.join(D, 'copy1.json'), 'utf8')); return { login: c.login, server: c.server, on: c.on !== false, mode: c.mode || 'bots' }; } catch { return null; } })(),
    copyLive: (() => { try { return JSON.parse(fs.readFileSync(path.join(D, 'copy_live.json'), 'utf8')); } catch { return null; } })(), acct2Mode: (() => { try { return JSON.parse(fs.readFileSync(path.join(D, 'acct2', 'override.json'), 'utf8')).mode; } catch { return 'same'; } })(), copyJournal: (() => { try { return JSON.parse(fs.readFileSync(path.join(D, 'copy_journal.json'), 'utf8')); } catch { return null; } })(), copyLog: tail('copy.log', 10),
    setup: tail('setup.log', 25), run: tail('run.log', 40), offWhy: read('off'),
    strats: tail('strats.log', 12), b: tail('straddle_b.log', 8), units: units(), ulogs: Object.fromEntries(units().map(u => [u.k, tail(u.log, 12)])), acct2Logs: { ulogs: Object.fromEntries(units().map(u => [u.k, tail('acct2/' + u.log, 12)])), strats: tail('acct2/strats.log', 12), b: tail('acct2/straddle_b.log', 8), hunter: (() => { try { return fs.readFileSync('/opt/kobot/bot2/logs/hunter.log', 'utf8').split('\n').slice(-12).join('\n'); } catch { return tail('acct2/hunter.log', 12); } })() }, hunter: (() => { try { return fs.readFileSync('/opt/kobot/bot/logs/hunter.log', 'utf8').split('\n').slice(-12).join('\n'); } catch { return tail('hunter.log', 12); } })(), lab: tail('lab_xau.log', 8),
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

// 🔄 إعادة تشغيل MT5 (والبوتات) بلا ما نلمس الإعدادات — run-bots.sh بيشوف الملف خلال ثانيتين. الأوامر المعلّقة بتضل
router.post('/api/kobot/restart-mt5', ctx => {
  sup(ctx);
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(D, 'restart_mt5'), String(Date.now()));
  return { ok: true };
});

router.post('/api/kobot/power', ctx => {
  sup(ctx);
  const on = !!ctx.body.on;
  const DD = Number(ctx.body.acct) === 2 ? path.join(D, 'acct2') : D;   // 8/12: كل حساب لحالو
  fs.mkdirSync(DD, { recursive: true });
  if (on) { try { fs.unlinkSync(path.join(DD, 'off')); } catch {} } else fs.writeFileSync(path.join(DD, 'off'), String(Date.now()));
  // ما في kick: run-bots.sh بيقرا off كل ثانيتين وبيوقّف/بيشغّل البوتات بلا ما يعيد تشغيل MT5
  return { ok: true, on };
});

// اللوحة الحيّة: الحساب، الصفقات، الأخبار، السرعة (بيكتبها kobot_feed.py جوّا Wine كل ثانيتين)
router.get('/api/kobot/live', ctx => {
  sup(ctx);
  let live = null; try { live = JSON.parse(fs.readFileSync(path.join(D, 'live.json'), 'utf8')); } catch {}
  let live2 = null; try { live2 = JSON.parse(fs.readFileSync(path.join(D, 'acct2', 'live.json'), 'utf8')); } catch {}   // الحساب التاني (بوتات مستقلة)
  let bots = {}; try { bots = JSON.parse(fs.readFileSync(path.join(D, 'bots.json'), 'utf8')); } catch {}
  let bots2 = null; try { bots2 = JSON.parse(fs.readFileSync(path.join(D, 'acct2', 'bots.json'), 'utf8')); } catch {}   // 🧪 مفاتيح المختبر (B) لحالها
  return { live, live2, bots: Object.fromEntries(BOTKEYS().map(k => [k, bots[k] ?? 1])), bots2: Object.fromEntries(BOTKEYS().map(k => [k, (bots2 || bots)[k] ?? 1])), ...kobotStatus() };
});

// 📜 9/12 صاحب البوت: «بدي كامل السجل من أول ما فتحت الحسابين»: كل صفقات البوتات بالحسابين (lab_rows.json، 30 يوم) + سجل كل حساب (journal.json، فيه اليدوي)
router.get('/api/kobot/history', ctx => {
  sup(ctx);
  const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
  const rows = Object.values((rj(path.join(D, 'lab_rows.json'), {}).rows) || {});
  return { at: Date.now(), rows, j1: rj(path.join(D, 'journal.json'), []), j2: rj(path.join(D, 'acct2', 'journal.json'), []) };
});

// 🧩 زر لكل استراتيجية (كل حساب لحالو): strat_off.json بيقراه محرّك الاستراتيجيات كل 5 ث، وهو بيكتب strat_status.json (القايمة)
const stratDir = a => String(a) === '2' ? path.join(D, 'acct2') : D;
const stratRead = a => {
  const rj = f => { try { return JSON.parse(fs.readFileSync(path.join(stratDir(a), f), 'utf8')); } catch { return {}; } };
  const st = rj('strat_status.json'), off = rj('strat_off.json');
  return { at: st.at || null, items: Array.isArray(st.items) ? st.items : [], off: Array.isArray(off.off) ? off.off : [] };
};
router.get('/api/kobot/strat', ctx => { sup(ctx); return stratRead(String(ctx.query?.acct || ctx.url?.searchParams?.get?.('acct') || '1')); });
router.post('/api/kobot/strat', ctx => {
  sup(ctx);
  const k = String(ctx.body.k || ''), a = Number(ctx.body.acct) === 2 ? '2' : '1';
  need(/^[a-z0-9_]{1,24}$/.test(k), 400, 'اسم استراتيجية غلط');
  const off = new Set(stratRead(a).off);
  if (ctx.body.on) off.delete(k); else off.add(k);
  fs.mkdirSync(stratDir(a), { recursive: true });
  fs.writeFileSync(path.join(stratDir(a), 'strat_off.json'), JSON.stringify({ off: [...off] }));
  return { ok: true, off: [...off] };
});

// 📈 شموع مباشرة للشارت (اللوحة بتطلبها كل ثانية): منكتب الرمز/الفريم المطلوب، والفيد بيرد بـ candles.json
const CREQ = {};
router.get('/api/kobot/candles', ctx => {
  sup(ctx);
  const q = k => String(ctx.query?.[k] || ctx.url?.searchParams?.get?.(k) || '');
  const DD = q('acct') === '2' ? path.join(D, 'acct2') : D;
  const sym = (q('sym') || 'XAUUSD').replace(/[^A-Za-z0-9.]/g, '').slice(0, 20).toUpperCase(), tf = ['M1', 'M5', 'M15', 'H1'].includes(q('tf')) ? q('tf') : 'M1';
  const k = DD + sym + tf;
  if (!CREQ[DD] || CREQ[DD].k !== k || Date.now() - CREQ[DD].t > 30000) {
    CREQ[DD] = { k, t: Date.now() };
    try { fs.mkdirSync(DD, { recursive: true }); fs.writeFileSync(path.join(DD, 'chart_req.json'), JSON.stringify({ sym, tf, at: Date.now() })); } catch {}
  }
  let c = null; try { c = JSON.parse(fs.readFileSync(path.join(DD, 'candles.json'), 'utf8')); } catch {}
  if (c && (c.sym !== sym || c.tf !== tf)) c = { sym, tf, wait: true };
  return c || { sym, tf, wait: true };
});

// تشغيل/إيقاف كل بوت لحالو (الكسر أ، الكسر ب، الصياد) ← خلال ثواني، والبوت يلي بيوقف بتنلغى أوامرو المعلّقة
router.post('/api/kobot/bots', ctx => {
  sup(ctx);
  const b = {}; for (const k of BOTKEYS()) b[k] = ctx.body[k] ? 1 : 0;
  const DD = Number(ctx.body.acct) === 2 ? path.join(D, 'acct2') : D;   // 🧪 كل حساب مفاتيحو لحالو
  fs.mkdirSync(DD, { recursive: true });
  fs.writeFileSync(path.join(DD, 'bots.json'), JSON.stringify(b));   // run-bots.sh بيطبّقو خلال ثواني (بلا إعادة تشغيل MT5)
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
    A: { syms: syms(b.A?.syms), lot: n(b.A?.lot), max_loss: n(b.A?.max_loss), lock_from: n(b.A?.lock_from) },
    B: { sym: b.B?.sym !== undefined ? String(b.B.sym).toUpperCase().replace(/[^A-Z0-9.]/g, '').slice(0, 16) : undefined, lot: n(b.B?.lot), max_loss: n(b.B?.max_loss), lock_from: n(b.B?.lock_from) },
    keep: n(b.keep),
    tp_mult: n(b.tp_mult),
    sessions_only: typeof b.sessions_only === 'boolean' ? b.sessions_only : undefined,
    hunter: { syms: syms(b.hunter?.syms), allday: typeof b.hunter?.allday === 'boolean' ? b.hunter.allday : undefined },
  };
  for (const k of ['A', 'B']) for (const f of ['lot', 'max_loss', 'lock_from']) if (req[k][f] !== undefined) need(Number.isFinite(req[k][f]) && req[k][f] > 0, 400, 'رقم غلط');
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
  need(['close_all', 'close_win', 'close_lose', 'cancel_orders', 'close_ticket', 'close_manual', 'place', 'cancel_order', 'reset_pl'].includes(d), 400, 'أمر مو معروف');
  const t = ['close_ticket', 'cancel_order'].includes(d) ? String(ctx.body.t || '') : '';
  need(!['close_ticket', 'cancel_order'].includes(d) || /^\d{1,20}$/.test(t), 400, 'رقم الصفقة غلط');
  const num = k => { const v = Number(ctx.body[k] || 0); need(Number.isFinite(v) && v >= 0 && v < 1e7, 400, 'رقم غلط: ' + k); return v; };
  const pl = d === 'place' ? { sym: String(ctx.body.sym || 'XAUUSD').replace(/[^A-Za-z0-9.]/g, '').slice(0, 20), side: ctx.body.side === 'sell' ? 'sell' : 'buy',
    px: num('px'), tp: num('tp'), sl: num('sl'), lot: num('lot'), exp: Math.max(0, Math.min(Date.now() / 1000 + 30 * 86400, Number(ctx.body.exp) || 0)) } : {};
  need(d !== 'place' || (pl.lot > 0 && pl.lot <= 5), 400, 'اللوت لازم بين 0.01 و 5');
  const id = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const DD = Number(ctx.body.acct) === 2 ? path.join(D, 'acct2') : D;   // أوامر الحساب التاني لِلوحتو
  fs.mkdirSync(DD, { recursive: true });
  fs.writeFileSync(path.join(DD, 'cmd.json'), JSON.stringify({ do: d, t: t ? Number(t) : undefined, ...pl, at: Date.now(), id }));
  // ننطر النتيجة من kobot_feed.py (بيشيّك كل 50ms) لحد 10 ثواني، فاللوحة بتعرف فوراً
  for (let i = 0; i < 200; i++) {
    await new Promise(r => setTimeout(r, 50));
    try { const r = JSON.parse(fs.readFileSync(path.join(DD, 'cmd_result.json'), 'utf8')); if (r.id === id) return { ok: true, result: r }; } catch {}
  }
  return { ok: true, result: null };
});


// ===== الحماية والتنبيهات (من تبويب الإعدادات) =====
// risk.json: {daily_pct: 0|2|3|5} (kobot_feed.py بيطبّقو) — alerts.json: {on, phone, big_loss, summary}
const rjs = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(D, f), 'utf8')); } catch { return d; } };
const alertsCfg = () => ({ on: true, phone: adminPhone(), big_loss: 20, summary: true, ...rjs('alerts.json', {}) });
router.get('/api/kobot/protect', ctx => { sup(ctx); return { risk: { daily_pct: 0, ...rjs('risk.json', {}) }, alerts: alertsCfg() }; });
router.post('/api/kobot/protect', ctx => {
  sup(ctx);
  const b = ctx.body || {};
  const pct = Number(b.daily_pct || 0);
  need([0, 1, 2, 3, 5, 10].includes(pct), 400, 'اختار حد من القائمة');
  const a = alertsCfg();
  const al = { on: b.alerts_on !== undefined ? !!b.alerts_on : a.on, summary: b.summary !== undefined ? !!b.summary : a.summary,
    phone: b.phone !== undefined ? String(b.phone).replace(/[^\d+]/g, '').slice(0, 16) : a.phone,
    big_loss: b.big_loss !== undefined ? Math.max(1, Math.min(10000, Number(b.big_loss) || 20)) : a.big_loss };
  need(al.phone.replace(/\D/g, '').length >= 9, 400, 'رقم الواتساب ناقص');
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(D, 'risk.json'), JSON.stringify({ daily_pct: pct }));
  fs.writeFileSync(path.join(D, 'alerts.json'), JSON.stringify(al));
  return { ok: true, risk: { daily_pct: pct }, alerts: al };
});
router.post('/api/kobot/alert-test', async ctx => { sup(ctx); const a = alertsCfg(); return { ok: await sendFromPlatform(a.phone, '🧪 تجربة تنبيهات بوت التداول — وصلت ✅') }; });

// المراقب: كل 20 ث بيقرا live.json وrun.log وبيبعت واتساب لصاحب البوت (كل نوع تنبيه مرة كل 30 د بالكتير)
const W = { seen: null, last: {}, stale: false, ea: true, eaSince: 0, runSize: null, summaryDay: rjs('alert_state.json', {}).summaryDay || null, hitDay: null };
async function alert(kind, text, every = 30 * 60e3) {
  const a = alertsCfg();
  if (!a.on) return;
  if (Date.now() - (W.last[kind] || 0) < every) return;
  W.last[kind] = Date.now();
  const ok = await sendFromPlatform(a.phone, text).catch(() => false);
  console.log('[kobot-alert]', kind, ok ? 'sent' : 'FAILED');
}
const m2 = v => (v >= 0 ? '+' : '') + Number(v || 0).toFixed(2) + '$';
async function watch() {
  if (!fs.existsSync(path.join(D, 'login.json'))) return;
  const live = rjs('live.json', null), off = fs.existsSync(path.join(D, 'off'));
  if (!live || !live.at) return;
  const age = (Date.now() - new Date(live.at)) / 1000;
  // 1) اللوحة/MT5 واقفين
  if (age > 180 && !W.stale) { W.stale = true; alert('stale', `⚠️ بوت التداول: MT5 أو البوت ما عم يرد من ${Math.round(age / 60)} دقيقة. إذا ما رجع لحالو خلال دقايق، شوف اللوحة.`); }
  else if (age < 30 && W.stale) { W.stale = false; alert('back', '✅ بوت التداول رجع يشتغل.', 60e3); }
  if (age > 60) return;
  // 2) التسكير السريع (EA)
  if (!live.ea) { if (!W.eaSince) W.eaSince = Date.now(); if (W.ea && Date.now() - W.eaSince > 120e3) { W.ea = false; alert('ea', '⚠️ التسكير السريع وحارس الربح (EA) واقفين. البوت بيكمّل بس أبطأ.'); } }
  else { W.eaSince = 0; if (!W.ea) { W.ea = true; alert('ea_back', '✅ التسكير السريع (EA) رجع.', 60e3); } }
  // 3) صفقة خسرت كتير
  const a = alertsCfg(), today = live.today || [];
  if (W.seen === null) W.seen = new Set(today.map(d => d.t));
  for (const d of today) {
    if (W.seen.has(d.t)) continue;
    W.seen.add(d.t);
    if (d.pl <= -a.big_loss) alert('loss_' + d.t, `🛑 صفقة خسرت ${m2(d.pl)} — ${d.sym} (${d.who}، لوت ${d.lot}).\nالرصيد: ${Number(live.balance).toFixed(2)}$ | اليوم: ${m2(live.today_pl)}`, 0);
  }
  // 4) حد الخسارة اليومي
  const r = live.risk || {};
  if (r.hit && W.hitDay !== r.day) { W.hitDay = r.day; alert('limit', `🛡 وصل حد الخسارة اليومي (${r.pct}% = ${r.lim}$): خسارة اليوم ${m2(r.hit.pl)}.\nوقّفت كل البوتات ولغيت الأوامر المعلّقة لبكرا. الصفقات المفتوحة بوقفها.`, 0); }
  // 5) بوت وقع (من سجل التشغيل)
  try {
    const f = path.join(D, 'run.log'), sz = fs.statSync(f).size;
    if (W.runSize !== null && sz > W.runSize) {
      const fd = fs.openSync(f, 'r'), b = Buffer.alloc(Math.min(sz - W.runSize, 65536)); fs.readSync(fd, b, 0, b.length, W.runSize); fs.closeSync(fd);
      const bad = b.toString('utf8').split('\n').filter(l => /وقع|MT5 وقف/.test(l));
      if (bad.length && !off) alert('crash', '⚠️ بوت التداول: ' + bad.slice(-2).map(l => l.replace(/^\[[^\]]+\]\s*/, '')).join(' | ') + ' (رجّعتو لحالو).');
    }
    W.runSize = sz;
  } catch {}
  // 5ب) الرام: أعلى رقم باليوم + تنبيه فوق 1500 MB
  try {
    const mb = memAnon(), dday = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    if (mb != null) {
      const f = path.join(D, 'ram.json'); let r = {}; try { r = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
      r.days = r.days || {}; if (!r.days[dday] || mb > r.days[dday]) { r.days[dday] = mb; const ks = Object.keys(r.days).sort().slice(-14); r.days = Object.fromEntries(ks.map(k => [k, r.days[k]])); fs.writeFileSync(f, JSON.stringify(r)); }
      if (mb > 2600) alert('ram', `⚠️ رام بوت التداول ${mb} MB من 3000 (البطء بيبلّش فوق 2700). إذا ضلّت تطلع البوت رح يبطّأ. شوف تبويب السجلات.`, 60 * 60e3);
    }
  } catch {}
  // 6) ملخص آخر اليوم (23:55 بتوقيت دمشق)
  const dm = new Date(Date.now() + 3 * 3600e3), day = dm.toISOString().slice(0, 10);
  if (a.summary && dm.getUTCHours() === 23 && dm.getUTCMinutes() >= 55 && W.summaryDay !== day) {
    W.summaryDay = day;
    try { fs.writeFileSync(path.join(D, 'alert_state.json'), JSON.stringify({ summaryDay: day })); } catch {}
    const by = live.by_bot || {}, wk = (live.week || []).find(x => x.day === day) || {};
    const rows = Object.keys(by).map(k => `• ${k}: ${m2(wk[k] ?? by[k])}`).join('\n');
    alert('summary', `📊 ملخص اليوم (${day})\nأعلى رام اليوم: ${(rjs('ram.json', {}).days || {})[day] ?? '—'} MB\nالرصيد: ${Number(live.balance).toFixed(2)}$ | الإيكويتي: ${Number(live.equity).toFixed(2)}$\nربح اليوم: ${m2(r.pl ?? live.today_pl)} (${wk.n || live.today_n || 0} صفقة)\n${rows}\nمفتوحة هلق: ${(live.pos || []).length}`, 0);
  }
}
if (fs.existsSync(D)) setInterval(() => { watch().catch(e => console.error('[kobot-alert]', e.message)); }, 20e3).unref?.();

// 🧯 تخفيف المختبر (B) لحالو إذا السيرفر قرّب يوقع أو يعلق — حساب A ما بينلمس أبداً (طلب صاحب البوت 7/12/2026).
// lab_level.json: 0 عادي (4 استراتيجيات × 6 رموز) | 1 (2 × 3) | 2 (1 × الدهب) | 3 المختبر واقف + بوتات B الزيادة ما بتفتح جديد.
// بيطلع درجة (وحدة كل 5 د بالأكتر) إذا الذاكرة المتاحة < 450 ميغا أو ضغط المعالج (PSI avg60) > 92%، وبينزل درجة إذا ضل مرتاح (> 800 ميغا وضغط < 85%) 15 دقيقة (ضغط المعالج العادي هون ~75% حتى والمختبر واقف).
const LABLV = path.join(D, 'lab_level.json');
let labOk = 0;
function labThrottle() {
  try {
    const t = fs.readFileSync('/proc/meminfo', 'utf8');
    const avail = Math.round(Number((/^MemAvailable:\s+(\d+)/m.exec(t) || [])[1] || 0) / 1024);
    const load5 = Number(fs.readFileSync('/proc/loadavg', 'utf8').split(' ')[1]) || 0;   // للعرض بس: بـ Wine الحمل دايماً عالي
    let cpuP = 0; try { cpuP = Number((/some avg10=[\d.]+ avg60=([\d.]+)/.exec(fs.readFileSync('/proc/pressure/cpu', 'utf8')) || [])[1]) || 0; } catch {}
    let cur = { level: 0, log: [] }; try { cur = JSON.parse(fs.readFileSync(LABLV, 'utf8')); } catch {}
    let lv = cur.level || 0, why = '';
    const upOk = Date.now() / 1000 - (cur.up || 0) > 300;            // درجة وحدة كل 5 د بالأكتر (بعد إعادة التشغيل في قفزة عادية)
    if (avail && (avail < 450 || cpuP > 92)) { labOk = 0; if (lv < 3 && upOk) { lv++; cur.up = Math.floor(Date.now() / 1000); why = `⬆️ خففت المختبر لدرجة ${lv} (الذاكرة ${avail} ميغا، ضغط المعالج ${cpuP}%)`; } }
    else if (avail > 800 && cpuP < 85) { labOk += 1; if (lv > 0 && labOk >= 30) { lv--; labOk = 0; why = `⬇️ السيرفر مرتاح ← المختبر رجع لدرجة ${lv}`; } }
    else labOk = 0;
    const log = (cur.log || []).slice(-30); if (why) log.push([Math.floor(Date.now() / 1000), why]);
    fs.writeFileSync(LABLV, JSON.stringify({ level: lv, avail, load5, cpuP, up: cur.up || 0, at: Math.floor(Date.now() / 1000), log }));
  } catch (e) { console.error('[kobot-lab]', e.message); }
}
if (fs.existsSync(D)) setInterval(labThrottle, 30e3).unref?.();


// 📋 حساب النسخ: بيتخزّن عالسيرفر بس (مو بالريبو). on:false ← بيوقف النسخ وMT5 تبعو
router.post('/api/kobot/copy-login', ctx => {
  sup(ctx);
  const f = path.join(D, 'copy1.json');
  if (ctx.body.on === false || ctx.body.on === true) {
    if (!fs.existsSync(f)) need(false, 400, 'لسا ما حطيت حساب نسخ');
    const c = JSON.parse(fs.readFileSync(f, 'utf8')); c.on = !!ctx.body.on;
    if (ctx.body.mode === 'copy' || ctx.body.mode === 'bots') c.mode = ctx.body.mode;
    fs.writeFileSync(f, JSON.stringify(c), { mode: 0o600 }); return { ok: true, on: c.on, mode: c.mode || 'bots' };
  }
  const login = String(ctx.body.login || '').trim(), server = String(ctx.body.server || '').trim(), password = String(ctx.body.password || '');
  need(/^\d{4,15}$/.test(login), 400, 'رقم الحساب لازم يكون أرقام بس');
  need(server.length >= 3 && server.length <= 80, 400, 'اكتب اسم السيرفر متل ما بـ MT5 (مثلاً MetaQuotes-Demo)');
  need(password.length >= 4 && password.length <= 100, 400, 'كلمة السر ناقصة');
  try { const m = JSON.parse(fs.readFileSync(path.join(D, 'login.json'), 'utf8')); need(String(m.login) !== login, 400, 'هاد نفس الحساب الأساسي — حط حساب تاني'); } catch (e) { if (e.status) throw e; }
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ login, server, password, on: true, mode: ['copy', 'bots'].includes(ctx.body.mode) ? ctx.body.mode : 'bots', at: new Date().toISOString() }), { mode: 0o600 });
  try { fs.chmodSync(f, 0o600); } catch {}
  return { ok: true };
});


// 🧪 مقارنة الحسابين: التاني «متل الأساسي» أو «عالهدف بس» (بلا قفل ربح ولا لحاق ستوب) — البوتات بتقراها خلال 30 ث
router.post('/api/kobot/acct2-mode', ctx => {
  sup(ctx);
  const mode = ctx.body.mode === 'target' ? 'target' : 'same';
  fs.mkdirSync(path.join(D, 'acct2'), { recursive: true });
  fs.writeFileSync(path.join(D, 'acct2', 'override.json'), JSON.stringify({ mode, at: new Date().toISOString() }));
  return { ok: true, mode };
});


// 📡 مباشر: الرصيد والعائم والصفقات المفتوحة (kobot_feed بيكتبها كل ربع ثانية). خفيفة لتنطلب كل ثانية
router.get('/api/kobot/fast', ctx => {
  sup(ctx);
  const two = String(ctx.query?.acct || ctx.url?.searchParams?.get?.('acct') || '') === '2';
  try { return JSON.parse(fs.readFileSync(path.join(D, two ? 'acct2' : '', 'fast.json'), 'utf8')); } catch { return { at: null }; }
});
