// (25/12/2026) صاحب المتجر: «لما ابعت للبوت من رقم 0938986875 صور وصولات الشحن (القدموس ومسارات والعودة)، البوت لحالو يبعت صورة كل وصل
// لرقم الزبون المرسل إليه المسجّل بالوصل ويقلو تم شحن طلبك بنجاح. وإذا في صورة ما عرفتها قلي. بدي بس ابعت صورة بدون ما احكي شي».
// الطريق: صورة خاص لرقم البوت ← ko-owner-upload.js ← onPhoto: منحفظها ← منقراها مرتين (src/ship/read.js) ←
//   رقم أكيد: صورة الوصل للزبون (على مهل، مشان ما ينحظر الرقم) + ✅ على صورة صاحب المتجر + ملخص صغير لما تخلص الدفعة.
//   مو أكيد: ما منبعت لحدا. منرد على الصورة «ما ابعتتو: السبب»، وإذا رد عليها برقم الزبون منبعتها فوراً.
// - كلشي محفوظ (data/ko-ship)، فإعادة التشغيل ما بتضيّع وصل وما بتبعتو مرتين. نفس الوصل لنفس الرقم ما بينبعت مرة تانية.
// - القراءة ما بتشتغل إلا إذا مرقت على وصولات التجربة (tools/ship-test) من السيرفر نفسو. النتيجة على /api/whoami ← ship (أرقام بس).
// - قراءة جديدة (read.js) بتتحمّل لحالها بلا إعادة تشغيل، والقديمة بتضل شغّالة لحد ما تمرق الجديدة.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DATA_DIR, ROOT } from './config.js';
import { getSetting, q } from './db.js';
import { getTenant } from './tenants.js';
import { isActive } from './failover.js';

const KO = Number(process.env.KO_TENANT_ID || 1), OWNER = '963938986875', SHOP = '963998676991';
const TEXT = 'تم شحن طلبك بنجاح ✅';
const DIR = path.join(DATA_DIR, 'ko-ship'), FILE = path.join(DIR, 'jobs.json'), READER = path.join(ROOT, 'src', 'ship', 'read.js'), EYES = path.join(ROOT, 'src', 'ship', 'eyes.js'), TEST = path.join(ROOT, 'tools', 'ship-test');
const DAY = 86400_000, nap = (ms) => new Promise((r) => setTimeout(r, ms));
// للتجربة المحلية بس: عين وإرسال وهميين، ووقت أسرع
export const _t = { look: null, send: null, sock: null, k: 1 };

// ===== المحفوظ =====
// job: { id رسالة الصورة، jid، key، f ملف، h بصمة، at، st: new|go|out|ask|other، to:[أرقام]، r:{name,co,no}، ask رسالتنا، why، seen، force }
let S = { jobs: [], log: [], res: [], test: null, day: ['', 0] };
fs.mkdirSync(DIR, { recursive: true });
try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (j && Array.isArray(j.jobs)) S = { ...S, ...j }; } catch {}
function save() { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(S)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { console.error('[ko-ship] save', e.message); } }
const file = (j) => path.join(DIR, path.basename(j.f));
function gone(j) { S.jobs = S.jobs.filter((x) => x !== j); msgs.delete(j.id); try { fs.unlinkSync(file(j)); } catch {} }
const msgs = new Map(); // الرسالة نفسها (مشان نرد عليها)، بالذاكرة بس
const OLD = new Set(S.jobs); // يلي كانو قبل ما يشتغل البوت: بس هدول منكمّلهن بـ start()

// ===== العين والقراءة: src/ship/eyes.js و read.js (بيتحدّثو بلا إعادة تشغيل) =====
let E = null; const today = () => new Date().toISOString().slice(0, 10);
const look = (eyes, ...a) => (_t.look ? _t.look(...a) : eyes.look(getTenant(KO), ...a));
async function prep(buf) { // للقراءة بس: مدوّرة صح وبقياس بيكفي للكتابة الصغيرة. الزبون بياخد الصورة الأصلية
  try { const { default: sharp } = await import('sharp'); return await sharp(buf).rotate().resize(2200, 2200, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer(); } catch { return buf; }
}

// ===== الأرقام =====
const digits = (v) => String(v || '').replace(/\D/g, '');
function stores() {
  const s = new Set([OWNER, SHOP]);
  try { for (const n of getSetting('ko_order_notify', []) || []) s.add(digits(n).replace(/^0/, '963')); } catch {}
  return s;
}
// معروف عنا = حكى مع المتجر قبل (محادثات البوت)، أو إلو اسم محفوظ
let book = null;
function known(p) {
  try { if (q.get('SELECT 1 x FROM contacts WHERE tenant_id = ? AND phone = ?', KO, p)) return true; } catch {}
  try { return !!book?.realName?.(KO, p); } catch { return false; }
}
const ctx = () => ({ store: stores(), known });

// ===== القراءة: نسخة ما مرقت على التجربة ما بتستلم =====
let R = null, Rsig = '', trying = false, nextTry = 0, triedSig = '';
const ups = []; export const onUp = (f) => ups.push(f); // أول ما تشتغل القراءة: الصور يلي وصلت وهي عم تنفحص بترجع تنقرا (ko-owner-upload.js)
const sigOf = () => { const h = crypto.createHash('sha1'); for (const f of [READER, EYES, path.join(TEST, 'cases.json')]) h.update(fs.readFileSync(f)); return h.digest('hex').slice(0, 10); };
async function reader() {
  if (trying) return; let sig; try { sig = sigOf(); } catch (e) { S.test = { ...(S.test || {}), why: e.code || 'files' }; return; }
  if (sig === Rsig || (sig === triedSig && Date.now() < nextTry)) return; trying = true; triedSig = sig; nextTry = 0; // الراحة بس لنفس النسخة: وحدة أجدد بتنفحص فوراً
  try {
    const mod = await import(pathToFileURL(READER).href + '?v=' + sig), eyes = await import(pathToFileURL(EYES).href + '?v=' + sig);
    if (!(S.test?.v === sig && S.test.pass)) {
      if (S.test?.v === sig && S.test.bad) { nextTry = Date.now() + 3600_000; return; } // قرت رقم غلط: ما منرجع نجرّب نفس النسخة كل دقيقة
      const t = await selfTest(mod, eyes, sig); if (t.newer) return; S.test = { v: sig, name: mod.VERSION, at: Date.now(), ...t }; save();
      console.log(`[ko-ship] reader ${mod.VERSION}: ${t.ok}/${t.n}${t.bad ? ' WRONG ' + t.bad : ''}${t.miss ? ' missed ' + t.miss : ''}${t.why ? ' ' + t.why : ''}${t.pass ? ' ← ON' : ''}`);
      if (!t.pass) { nextTry = Date.now() + (t.why ? 10 : 60) * 60_000 * _t.k; return; }
    }
    const first = !R; R = mod; E = eyes; Rsig = sig; if (first) for (const f of ups) f();
  } catch (e) { console.error('[ko-ship] reader', e.message); S.test = { ...(S.test || {}), why: e.message.slice(0, 80) }; nextTry = Date.now() + 10 * 60_000; }
  finally { trying = false; }
}
// أول ثواني بعد التشغيل: إذا هالنسخة مرقت قبل، منحمّلها فوراً (وصل بيوصل وقتها ما لازم يضيع)
async function ready() { if (!R && S.test?.pass) { try { if (S.test.v === sigOf()) { nextTry = 0; await reader(); } } catch {} } return !!R; }
let prog = '', t0 = 0; // وين وصل الفحص (على /api/whoami)
async function selfTest(mod, eyes, sig) {
  // إذا وقف الذكاء بالنص (ضغط، حصة خلصت) يلي مرق من الوصولات بيضل محفوظ، والمرة الجاية منكمّل من عندو
  const C = JSON.parse(fs.readFileSync(path.join(TEST, 'cases.json'), 'utf8')), P = S.part?.v === sig ? S.part : (S.part = { v: sig, r: {} });
  const left = C.filter((c) => !(c.f in P.r)), step = () => { prog = `${Object.keys(P.r).length}/${C.length}`; }; let stop = null; t0 = Date.now(); step();
  const one = async (c) => {
    let r; const jpg = await prep(fs.readFileSync(path.join(TEST, c.f)));
    for (let k = 1; !r; k++) {
      try { r = await mod.read((p, l, o) => look(eyes, p, jpg, l, o), { store: stores(), known: () => false }); }
      catch (e) { if (k > 2 || stop) { stop ||= { why: e.message.slice(0, 80) }; return; } await nap(45_000 * _t.k); }
    }
    const to = c.to ? mod.phones(c.to) : [], right = c.kind === 'send' ? r.kind === 'send' && r.to.length > 0 && r.to.every((p) => to.includes(p)) : r.kind !== 'send' && (c.kind !== 'other' || r.kind === 'other');
    P.r[c.f] = right ? '' : (r.kind === 'send' ? '!' : '') + c.f.replace(/\.\w+$/, '') + ':' + r.kind + (r.why ? '-' + r.why : '') + (r.seen?.length ? '=' + r.seen.map(n0).join('+') : '') + '~' + (r.via || []).map((v) => (/gemma|lite|flash|llama/.exec(v) || [v])[0]).join('+'); // أرقام وهمية، فمافي مشكلة تبيّن
    step(); save(); await nap(1200 * _t.k);
  };
  // تلات صور سوا. إذا وصلت نسخة أجدد من القراءة بنص الفحص منوقف ومنجرّب الجديدة
  await Promise.all([1, 2, 3].map(async () => { while (left.length && !stop) { let s = sig; try { s = sigOf(); } catch {} if (s !== sig) { stop = { newer: 1 }; break; } await one(left.shift()); } }));
  const V = Object.values(P.r), ok = V.filter((x) => !x).length, bad = V.filter((x) => x[0] === '!').map((x) => x.slice(1)).join(), miss = V.filter((x) => x && x[0] !== '!').join(); prog = '';
  if (!stop) S.part = null;
  return { ok, n: C.length, bad, miss, why: '', ...(stop || { pass: !bad && ok >= Math.ceil(C.length * 0.8) }) };
}

// ===== واتساب =====
const B = () => import('./whatsapp/baileys.js');
async function live(ms = 60_000) {
  if (_t.sock) return _t.sock; const W = await B(); book = W;
  for (const end = Date.now() + ms; ;) { const s = W.openSock(KO); if (s) return s; if (Date.now() > end) return null; await nap(1000); }
}
async function put(jid, content, quoted) {
  const s = await live(); if (!s) return '';
  const r = await s.sendMessage(jid, content, quoted ? { quoted } : undefined).catch((e) => { console.error('[ko-ship] say', e.message); return null; });
  if (r?.key?.id) { try { (await import('./agent.js')).markBotSent(r.key.id); } catch {} } return r?.key?.id || '';
}
const mark = (j, emo) => (j.key ? put(j.jid, { react: { text: emo, key: j.key } }) : null);
const n0 = (p) => '0' + String(p).replace(/^963/, '');
const WHY = {
  none: () => 'ما لقيت فيه رقم موبايل واضح للمرسل إليه', self: () => 'رقم المرسل إليه بالوصل رقمك إنت', many: () => 'بالصورة أكتر من وصل، صوّر كل واحد لحالو',
  differ: (s) => `قريت الرقم مرتين وطلعو مختلفين (${s.map(n0).join(' و ')})`, unsure: (s) => `قريت الرقم ${s.map(n0).join(' و ')} بس ما تأكدت منو`,
  maybe: () => 'ما تأكدت إنو وصل شحن', nowa: (s) => `الرقم ${s.map(n0).join(' و ')} ما عليه واتساب`, busy: () => 'ما قدرت اقرا الصورة هلق',
  lost: (s) => `البوت وقف وهوي عم يبعت هالوصل، وما بعرف إذا وصل للرقم ${s.map(n0).join(' و ')}`, refused: (s) => `الواتساب ما قبل يبعت للرقم ${s.map(n0).join(' و ')}` };
async function ask(j, why, seen = []) {
  Object.assign(j, { st: 'ask', why, seen, askAt: Date.now() }); save();
  const again = why === 'lost' || why === 'refused';
  const t = `❓ ${why === 'lost' ? '' : 'هالوصل ما ابعتتو لحدا: '}${WHY[why](seen)}.\n\n` + (again && seen.length === 1 ? 'إذا بدك ياني جرّب مرة تانية، ردّ على الصورة بكلمة «نعم».'
    : why === 'unsure' && seen.length === 1 ? 'إذا الرقم صح، ردّ على الصورة بكلمة «نعم». وإذا غلط، ردّ عليها برقم الزبون وببعتلو ياها فوراً.' : 'ردّ على الصورة برقم الزبون وببعتلو ياها فوراً.');
  j.ask = await put(j.jid, { text: t }, msgs.get(j.id)); mark(j, '❓'); save();
  console.log(`[ko-ship] ask: ${why}`);
}

// ===== صورة من صاحب المتجر ← 'slip' (إلنا) | 'other' (مو وصل) | 'fail' (القراءة واقفة) | 'off' (الميزة لسا ما مرقت فحصها) =====
let lanes = 0; const wait = []; // قرايتين سوا بالأكتر
async function slot(fn) { if (lanes >= 2) await new Promise((r) => wait.push(r)); lanes++; try { return await fn(); } finally { lanes--; wait.shift()?.(); } }
export async function onPhoto(m, jid, { downloadMediaMessage, silent, sock, cap = '' }) {
  if (!(await ready())) return 'off';
  const id = m.key?.id || crypto.randomBytes(8).toString('hex');
  if (S.jobs.some((j) => j.id === id) || S.log.some((l) => l.id === id)) return 'slip'; // نفس الرسالة وصلت مرتين
  let buf = null;
  for (let i = 0; i < 3 && !buf?.length; i++) { if (i) await nap(5000 * i * _t.k); buf = await downloadMediaMessage(m, 'buffer', {}, { logger: silent, reuploadRequest: sock?.updateMediaMessage }).catch((e) => { console.error('[ko-ship] download', e.message); return null; }); }
  if (!buf?.length) { await put(jid, { text: '❓ هالصورة ما نزلت عندي، ابعتها مرة تانية.' }, m); return 'slip'; }
  const j = { id, jid, key: m.key, f: `${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}.jpg`, h: crypto.createHash('sha1').update(buf).digest('hex'), at: Date.now(), st: 'new' };
  fs.writeFileSync(file(j), buf); S.jobs.push(j); msgs.set(id, m); save();
  const own = R.phones(cap); if (own.length === 1 && !stores().has(own[0])) { Object.assign(j, { to: own, st: 'go', force: 1, r: {} }); save(); pump(); return 'slip'; } // كتب الرقم مع الصورة
  return work(j);
}
async function work(j) {
  const jpg = await prep(fs.readFileSync(file(j)));
  for (const rest of [15_000, 60_000, 240_000, 0]) {
    try {
      const r = await slot(() => R.read((p, l, o) => look(E, p, jpg, l, o), ctx(), !rest));
      if (!S.jobs.includes(j)) return 'other'; // انشالت (لا تحسب)
      j.r = { name: r.name, co: r.co, no: r.no };
      console.log(`[ko-ship] read: ${r.kind}${r.why ? ' ' + r.why : ''} (${r.via.join(' + ')})`);
      if (r.kind === 'other') { j.st = 'other'; save(); sumSoon(); return 'other'; }
      if (r.kind === 'ask') { await ask(j, r.why, r.seen); sumSoon(); return 'slip'; }
      Object.assign(j, { to: r.to, st: 'go' }); save(); pump(); return 'slip';
    } catch (e) { console.error('[ko-ship] read', e.message); if (rest) await nap(rest * _t.k); }
  }
  j.st = 'other'; j.why = 'busy'; save(); sumSoon(); return 'fail';
}
// صور ما عرفناها: رسالة وحدة لكل الدفعة
export async function unknown(ids, jid) {
  const L = S.jobs.filter((j) => ids.includes(j.id) && j.st === 'other'); if (!L.length) return;
  const busy = L.every((j) => j.why === 'busy'), one = L.length === 1;
  const t = `❓ ${one ? 'هالصورة' : `في ${L.length === 2 ? 'صورتين' : L.length < 11 ? L.length + ' صور' : L.length + ' صورة'}`} ${busy ? 'ما قدرت اقراها هلق' : one ? 'ما عرفتها، ما بيّنت وصل شحن' : 'ما عرفتهن، ما بيّنو وصولات شحن'}.\n\n`
    + `1. إذا وصل شحن: ردّ على الصورة برقم الزبون وببعتلو ياها.\n2. إذا منتج بدك ياه عالموقع: اكتب «ارفعهن عالموقع».`;
  const id = await put(jid, { text: t }, one ? msgs.get(L[0].id) : undefined);
  for (const j of L) { j.st = 'ask'; j.askAt = Date.now(); j.seen = []; j.ask = id; mark(j, '❓'); } save();
}
export function drop(ids) { for (const j of S.jobs.filter((x) => ids.includes(x.id) && (x.st === 'other' || x.st === 'ask' && !x.to))) gone(j); save(); }

// ===== رد صاحب المتجر على صورة (أو على سؤالنا) برقم الزبون =====
const inner = (m) => { for (let i = 0; i < 4 && m; i++) { const n = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message; if (!n) break; m = n; } return m || {}; };
export function onReply(m, jid) {
  if (!R) return false; const b = inner(m.message), x = b.extendedTextMessage, to = x?.contextInfo?.stanzaId, t = String(x?.text || b.conversation || '').trim(), p = R.phones(t); let L, j;
  if (to) { L = S.jobs.filter((k) => k.st === 'ask' && k.ask === to); j = S.jobs.find((k) => k.st === 'ask' && k.id === to) || (L.length === 1 ? L[0] : null); }
  else { // كتب رقم لحالو أو «نعم» بلا ما يرد على الصورة: مفهوم إذا في وصل واحد بس ناطر جواب من شوي (صورة ما عرفنا شو هيي ما بتنحسب)
    const num = p.length === 1 && !/[^\d٠-٩\s+().-]/.test(t); if (!num && !/^نعم[\s.!]*$/.test(t)) return false;
    L = S.jobs.filter((k) => k.st === 'ask' && k.why && k.why !== 'busy' && Date.now() - (k.askAt || 0) < (num ? 30 : 10) * 60_000 && (num || k.seen?.length === 1)); j = L.length === 1 ? L[0] : null;
  }
  if (!j) { if (L.length) put(jid, { text: 'في أكتر من صورة ناطرة جواب. ردّ على الصورة نفسها برقم الزبون، مشان أعرف أي وحدة.' }, m); return L.length > 0; }
  if (!p.length && /^(لا|انسا?ها?|انسى|إلغاء|الغي?ها?|الغاء|تجاهل(ها)?|خلص)$/.test(t)) { gone(j); save(); mark(j, ''); put(jid, { text: 'تمام، نسيتها.' }); return true; }
  const yes = !p.length && j.seen?.length === 1 && /^(نعم|اي|أي|إي|ايه|تمام|صح|ابعت(و|ها|لو|لها)?|اوك|أوك|ok|👍)[\s.!]*$/i.test(t);
  if (!p.length && !yes) { put(jid, { text: 'اكتبلي رقم موبايل الزبون بس، متل 09xxxxxxxx.' }, m); return true; }
  Object.assign(j, { to: yes ? j.seen : p.slice(0, 1), st: 'go', force: 1, tries: 0, nb: 0 }); save(); pump(); return true;
}

// ===== الإرسال للزبون: وصل ورا وصل، وبين كل زبون والتاني شوي ثواني =====
let busy = false, next = 0, sumT = null;
const log30 = () => { S.log = S.log.filter((l) => Date.now() - l.at < 45 * DAY).slice(-3000); };
const twice = (j) => S.log.find((l) => j.to.includes(l.p) && Date.now() - l.at < 30 * DAY && (l.h === j.h || (j.r?.no && l.no && l.no === j.r.no && j.r.no.length > 3)));
async function sendJob(j) {
  const was = !j.force && twice(j);
  if (was) { // ممكن يكون وصل تاني لنفس الزبون: منخلّي إلو طريق
    const d = new Date(was.at + 3 * 3600_000).toISOString(); Object.assign(j, { st: 'ask', why: 'twice', seen: [was.p], askAt: Date.now() }); save(); mark(j, '🔁');
    j.ask = await put(j.jid, { text: `🔁 هالوصل بعتو قبل للرقم ${n0(was.p)} (${+d.slice(8, 10)}/${+d.slice(5, 7)} الساعة ${d.slice(11, 16)})، فما رجعت بعتتو.\n\nإذا بدك ابعتو مرة تانية، ردّ على الصورة بكلمة «نعم».` }, msgs.get(j.id)); save(); return;
  }
  j.st = 'out'; save();
  const img = fs.readFileSync(file(j)), noWa = []; let last = null;
  for (const p of j.to) {
    const r = _t.send ? await _t.send(p, img, TEXT) : await (await B()).sendSure(KO, p, { image: img, caption: TEXT, mimetype: 'image/jpeg' });
    if (r.ok) {
      if (S.day[0] !== today()) S.day = [today(), 0]; S.day[1]++;
      S.log.push({ id: j.id, p, name: j.r?.name || '', no: j.r?.no || '', h: j.h, at: Date.now() }); log30(); S.res.push({ p, name: j.r?.name || '', jid: j.jid });
      next = Date.now() + (6000 + Math.random() * 6000) * _t.k; gone(j); save(); mark(j, '✅'); console.log(`[ko-ship] sent (${S.day[1]} today)`); return;
    }
    if (r.why === 'nowa') { noWa.push(p); continue; }
    last = { p, why: r.why }; break;
  }
  if (!last) return ask(j, 'nowa', noWa);
  j.tries = (j.tries || 0) + 1; console.log(`[ko-ship] not sent: ${last.why} (try ${j.tries})`);
  if (last.why === 'off' ? Date.now() - j.at > 3 * 3600_000 : j.tries >= 3) return ask(j, 'refused', [last.p]);
  Object.assign(j, { st: 'go', nb: Date.now() + (last.why === 'off' ? 30_000 : 60_000 * j.tries) * _t.k }); save();
}
export async function pump() {
  if (busy) return; busy = true;
  try {
    for (let j; isActive() && (j = S.jobs.find((x) => x.st === 'go' && !(x.nb > Date.now()))); ) {
      const w = next - Date.now(); if (w > 0) await nap(w);
      try { await sendJob(j); } catch (e) { console.error('[ko-ship] send', e.message); if (S.jobs.includes(j)) { j.tries = (j.tries || 0) + 1; if (j.tries >= 3) await ask(j, 'refused', j.to || []); else { j.st = 'go'; j.nb = Date.now() + 60_000 * _t.k; save(); } } }
    }
  } finally { busy = false; }
  sumSoon();
}
function sumSoon() { clearTimeout(sumT); sumT = setTimeout(() => sum().catch((e) => console.error('[ko-ship] sum', e.message)), 4000 * _t.k); sumT.unref?.(); }
async function sum() { // ملخص واحد لما ما يضل شي عم ينقرا أو ينبعت
  if (!S.res.length || busy || S.jobs.some((j) => j.st === 'new' || (j.st === 'go' && !(j.nb > Date.now())))) return;
  const L = S.res; S.res = []; save(); const ln = (x) => `${x.name ? x.name + ' — ' : ''}${n0(x.p)}`;
  await put(L[L.length - 1].jid || `${OWNER}@s.whatsapp.net`, { text: L.length === 1 ? `✅ انبعت الوصل لـ ${ln(L[0])}` : `✅ انبعتو ${L.length === 2 ? 'وصلين' : L.length < 11 ? L.length + ' وصولات' : L.length + ' وصل'}:\n${L.slice(0, 40).map((x, i) => `${i + 1}. ${ln(x)}`).join('\n')}` });
}

export const shipInfo = () => ({ on: !!R, test: S.test ? { ok: S.test.ok ?? 0, n: S.test.n ?? 0, v: S.test.name || '', ...(S.test.bad ? { bad: S.test.bad } : {}), ...(S.test.miss ? { miss: S.test.miss } : {}), ...(S.test.why ? { why: S.test.why } : {}) } : null, ...(prog ? { now: `${prog} ${Math.round((Date.now() - t0) / 1000)}s` } : {}), eyes: (({ used = {}, sec = {}, why = {} }) => ({ used, sec, why }))(globalThis.__koShipEyes || {}), today: S.day[0] === today() ? S.day[1] : 0, ask: S.jobs.filter((j) => j.st === 'ask').length, wait: S.jobs.filter((j) => j.st === 'new' || j.st === 'go').length });

// ===== بعد التشغيل =====
let up = false;
export async function start() { // منكمّل يلي كان ماشي قبل ما يوقف البوت
  if (up || !R) return; up = true;
  for (const j of S.jobs.filter((x) => OLD.has(x))) {
    if (Date.now() - j.at > (j.st === 'ask' || j.st === 'other' ? 3 : 2) * DAY || !fs.existsSync(file(j))) { gone(j); continue; }
    if (j.st === 'out') await ask(j, 'lost', j.to || []); // انقطع بنص الإرسال: ما منبعت مرتين، منسأل
    else if (j.st === 'new') work(j).then((k) => { if (k === 'other' || k === 'fail') unknown([j.id], j.jid); }).catch(() => {});
  }
  save(); pump();
}
export async function tick() {
  if (!isActive()) return; await reader(); if (R && !up) { const s = await live(1000); if (s) await start(); }
  for (const j of S.jobs.filter((x) => (x.st === 'ask' || x.st === 'other') && Date.now() - x.at > 3 * DAY)) gone(j);
  if (S.jobs.some((j) => j.st === 'go')) pump();
}
if (!process.env.KO_SHIP_OFF) { setTimeout(() => ready(), 300).unref?.(); setTimeout(() => tick().catch((e) => console.error('[ko-ship]', e.message)), 40_000).unref?.(); setInterval(() => tick().catch((e) => console.error('[ko-ship]', e.message)), 30_000).unref?.(); }
