// (5/12/2026) صاحب المتجر: «في مجموعة واتساب بينبعت عليها صور أحدث المنتجات. بدي أي صورة فوراً تنرفع للبوت،
// يقارنها بالموقع: إذا مكررة ما يضيفها، وإذا منتج جديد يضيفو، ويعدّل الصورة ويكتب الموديل والسعر والاسم».
// التفعيل: رقم البوت لازم يكون عضو بالمجموعة، وصاحب المتجر بيكتب فيها «#جملة» مرة وحدة (و«#وقف_جملة» للإيقاف).
// الصورة بتنبعت للموقع موقّعة (/api/wholesale/bot-add)؛ الموقع بيقارن البصمة، والجديدة بتدخل طابور القراءة والتعديل (ko-wholesale.js بيدق /work كل 20 ثانية).
import crypto from 'node:crypto';
import { getSetting, setSetting } from './db.js';
import { isActive } from './failover.js';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';

const SITE = 'https://ko-sport.pages.dev';
const OWNERS = ['963938986875']; // صاحب المتجر
const KEY = 'ko_ws_groups';
const groups = () => { try { const v = JSON.parse(getSetting(KEY, '[]') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const textOf = (msg) => String(msg?.conversation || msg?.extendedTextMessage?.text || msg?.imageMessage?.caption || '').trim();
const seen = new Set(), backfilled = new Map();
let queue = Promise.resolve(), stats = { added: 0, dup: 0, bad: 0, at: 0 }, sumTimer = null;

async function senderPhone(sock, m) {
  const cands = [m.key?.participantAlt, m.key?.participantPn, m.participant, m.key?.participant].filter(Boolean);
  for (const c of cands) { const s = String(c); if (/@s\.whatsapp\.net$/.test(s)) return s.split('@')[0].split(':')[0]; }
  for (const c of cands) { const s = String(c); if (/@lid$/.test(s)) { try { const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(s); if (pn) return String(pn).split('@')[0].split(':')[0]; } catch {} } }
  return '';
}

// نفس بصمة لوحة التحكم: 9×8 رمادي، كل بكسل أفتح من يلي جنبو = 1 → 16 حرف hex
async function dhash(sharp, buf) {
  const d = await sharp(buf).rotate().resize(9, 8, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const L = (k) => d[k] * 0.299 + d[k + 1] * 0.587 + d[k + 2] * 0.114; let h = '';
  for (let y = 0; y < 8; y++) { let n = 0; for (let x = 0; x < 8; x++) n = (n << 1) | (L((y * 9 + x) * 3) > L((y * 9 + x + 1) * 3) ? 1 : 0); h += (n & 255).toString(16).padStart(2, '0'); }
  return h;
}

function summarySoon(notifyOwner) {
  if (sumTimer) return;
  sumTimer = setTimeout(async () => {
    sumTimer = null; const s = stats; stats = { added: 0, dup: 0, bad: 0, at: 0 };
    if (!s.added && !s.dup && !s.bad) return;
    const t = `📦 صور مجموعة الجملة:\n✅ انضاف ${s.added} منتج جديد${s.added ? ' (عم ينقرا الموديل والسعر وتتعدّل الصورة)' : ''}\n🔁 ${s.dup} مكرر ما انضاف${s.bad ? `\n⚠️ ${s.bad} ما زبطو` : ''}`;
    for (const o of OWNERS) await notifyOwner(o, t).catch(() => {});
  }, 5 * 60_000);
  sumTimer.unref?.();
}

// (6/12) صاحب المتجر: «بدي يشوف الصورة الأصلية كاملة، إذا موجودة لا ينقلها». منجيب روابط الصور الأصلية لكل منتجات الجملة،
// ومنحسب بصمة كل وحدة بنفس الطريقة يلي منحسب فيها صورة الواتساب (نفس المكتبة، فالبصمتين بيتقارنو صح). البصمات بتنحفظ بملف
const ORIG_FILE = path.join(DATA_DIR, 'ws-orig-hash.json');
let origList = [], origAt = 0; const origHash = new Map();
try { for (const [u, h] of Object.entries(JSON.parse(fs.readFileSync(ORIG_FILE, 'utf8')))) origHash.set(u, h); } catch {}
const ham = (a, b) => { let n = 0; for (let i = 0; i < 16; i++) { let v = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (v) { n += v & 1; v >>= 1; } } return n; };
async function refreshOrigs(sharp) {
  if (Date.now() - origAt < 10 * 60_000 && origList.length) return;
  const { botSignWsList } = await import('./otp.js'); const q = botSignWsList();
  const r = await fetch(`${SITE}/api/wholesale/origs?ts=${q.ts}&sig=${encodeURIComponent(q.sig)}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error('origs ' + r.status);
  origList = await r.json(); origAt = Date.now();
  const miss = origList.filter((o) => !origHash.has(o.u)); let done = 0;
  for (let i = 0; i < miss.length; i += 6) {
    await Promise.all(miss.slice(i, i + 6).map(async (o) => { try {
      const b = Buffer.from(await (await fetch(SITE + o.u, { signal: AbortSignal.timeout(30_000) })).arrayBuffer());
      origHash.set(o.u, await dhash(sharp, b)); done++; } catch { origHash.set(o.u, ''); } }));
  }
  if (miss.length) { fs.writeFileSync(ORIG_FILE, JSON.stringify(Object.fromEntries(origHash))); console.log(`[ws-group] fingerprinted ${done}/${miss.length} wholesale originals`); }
}
export async function addImage(sock, m, downloadMediaMessage, silent) {
  const { default: sharp } = await import('sharp');
  const raw = await downloadMediaMessage(m, 'buffer', {}, { logger: silent, reuploadRequest: sock.updateMediaMessage });
  const ph = await dhash(sharp, raw);
  try { await refreshOrigs(sharp); } catch (e) { console.error('[ws-group] origs', e.message); }
  const near = origList.map((o) => [o, origHash.get(o.u)]).filter(([, h]) => h && h.length === 16).map(([o, h]) => [o, ham(h, ph)]).sort((a, b) => a[1] - b[1])[0];
  if (near && near[1] <= 10) return { ok: true, dup: true, local: true, name: (near[0].name || 'منتج') + (near[0].model ? ' #' + near[0].model : ''), d: near[1] };
  const jpg = await sharp(raw).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  const { botSignWsAdd } = await import('./otp.js');
  const hx = crypto.createHash('sha256').update(jpg).digest('hex');
  const r = await fetch(SITE + '/api/wholesale/bot-add', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ img: jpg.toString('base64'), ph, ...botSignWsAdd(hx, ph) }), signal: AbortSignal.timeout(60_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`site ${r.status} ${String(j.error || '').slice(0, 120)}`);
  return j;
}

// (5/12) صاحب المتجر: «المجموعة هي مجتمع أدوات رياضية حسان خلف». مجتمع المورّد: ما فيه يكتب «#جملة» بالإعلانات، فمنعرفها من اسمها
// (اسم المجموعة أو اسم المجتمع الأب)، بلا ما نسجّل شي. الاسم بيتقارن بلا همزات ولا فراغات
const NAME_RE = /حسان ?خلف|ادوات ?رياضيه/;
const norm = (t) => String(t || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ىي]/g, 'ي').replace(/\s+/g, ' ').trim();
const meta = new Map();
async function subjectOf(sock, jid) {
  const c = meta.get(jid); if (c && Date.now() - c.at < 3600_000) return c;
  let md = null; try { md = await sock.groupMetadata(jid); } catch {}
  const v = { at: Date.now(), subject: md?.subject || '', parent: md?.linkedParent || '' }; meta.set(jid, v); return v;
}
async function byName(sock, jid) {
  const a = await subjectOf(sock, jid); if (NAME_RE.test(norm(a.subject))) return true;
  if (a.parent) { const p = await subjectOf(sock, a.parent); if (NAME_RE.test(norm(p.subject))) return true; }
  return false;
}
export function onGroupMessage(sock, m, { downloadMediaMessage, silent, notifyOwner, selfOwner }) {
  const jid = m.key?.remoteJid || '';
  if (!/@g\.us$/.test(jid) || !m.message || seen.has(m.key?.id)) return;
  seen.add(m.key?.id); if (seen.size > 5000) seen.clear();
  queue = queue.then(async () => {
    const txt = textOf(m.message);
    if (/^#\s*(وقف_?جملة|stop)/i.test(txt) || /^#\s*جملة\b/.test(txt)) {
      const who = m.key?.fromMe ? 'me' : await senderPhone(sock, m);
      if (who !== 'me' && !OWNERS.includes(who)) return;
      const g = groups().filter((x) => x !== jid);
      if (/^#\s*جملة\b/.test(txt)) g.push(jid);
      setSetting(KEY, JSON.stringify(g));
      console.log(`[ws-group] ${jid} ${g.includes(jid) ? 'ON' : 'OFF'} by ${who}`);
      const say = (t) => (selfOwner ? notifyOwner(OWNERS[0], t) : sock.sendMessage(jid, { text: t })); // على رقم صاحب المتجر نفسو ما منكتب بالمجموعة باسمو، منبعتلو خاص من رقم البوت
      await say(g.includes(jid) ? '✅ تمام، من هلق كل صورة بتنبعت هون بتنرفع لقسم الجملة بموقع KO SPORT: المكرر بيتخطّى، والجديد بينضاف وبتتعدّل صورتو وبينكتب الموديل والسعر والاسم.' : '⏸ وقّفت رفع صور هالمجموعة.').catch(() => {});
      return;
    }
    // (5/12) «وين صور الواتساب؟»: الرقم انربط بلا سحب محادثات قديمة، فأول رسالة (أي نوع) بتوصل من المجتمع منستعملها مرساة ومنطلب من واتساب آخر 50 رسالة قبلها
    // (بتوصل عبر messaging-history.set، وهونيك صور آخر 7 أيام بتمرق من نفس الطريق). مرة لكل مجموعة كل 6 ساعات
    if (isActive() && (groups().includes(jid) || await byName(sock, jid))) {
      const k = 'bf:' + jid, last = backfilled.get(k) || 0;
      if (Date.now() - last > 6 * 3600_000 && sock.fetchMessageHistory) { backfilled.set(k, Date.now());
        try { const ts = Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0); await sock.fetchMessageHistory(50, m.key, ts); console.log(`[ws-group] asked WhatsApp for the last 50 messages of «${String((meta.get(jid) || {}).subject || jid).slice(0, 40)}»`); }
        catch (e) { console.error('[ws-group] backfill', e.message); } }
    }
    if (!m.message.imageMessage || !isActive()) return;
    if (!groups().includes(jid) && !(await byName(sock, jid))) { const md = meta.get(jid); if (md && !md.logged) { md.logged = 1; console.log(`[ws-group] skip photos of «${String(md.subject).slice(0, 40)}» (not the wholesale community)`); } return; }
    try {
      const j = await addImage(sock, m, downloadMediaMessage, silent);
      if (j.dup) { stats.dup++; console.log(`[ws-group] dup of ${String(j.name || j.id).slice(0, 60)}${j.local ? ` (same original photo, diff ${j.d})` : ''}`); }
      else { stats.added++; console.log(`[ws-group] added ${j.id}`); }
    } catch (e) { stats.bad++; console.error('[ws-group]', e.message); }
    summarySoon(notifyOwner);
  }).catch(() => {});
}
