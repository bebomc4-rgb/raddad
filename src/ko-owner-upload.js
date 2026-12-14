// (14/12/2026) صاحب المتجر: «إذا بعتت صور من 0938986875 (خاص لرقم البوت) وقلتلو رفعهون على الموقع، يعدّل الصور ويرفعها».
// الصور يلي بيبعتها صاحب المتجر بتنحفظ هون 30 دقيقة. لما يكتب «ارفعهن عالموقع» (أو يكتبها مع الصورة)، كلها بتنبعت لقسم الجملة
// بنفس طريق صور مجموعة الجملة (ko-wa-group.js → /api/wholesale/bot-add): المكرر بيتخطّى، والجديد بيتقرا موديلو وسعرو وبتتعدّل صورتو.
// إذا كتب الأمر قبل الصور: كل صورة بتوصل بالـ 15 دقيقة الجاية بترتفع فوراً. «لا تحسب» بيمسح الصور المحفوظة.
import { markBotSent } from './agent.js';
export const OWNER = '963938986875';
const KEEP = 30 * 60_000, ARM = 15 * 60_000;
const CMD = /(ا?رف[ـع]?ع?|نزّ?ل|حط|ضيف|زيد)\S*\s.*(موقع|جمل[ةه])|^\s*ا?رفع(هن|هون|هم|ها|ن|و)?\s*(يا\s*\S+)?\s*$/;
const CANCEL = /^\s*(لا تحسب|الغي|إلغاء|الغاء|امسح الصور)\s*$/;
let pend = [], armedUntil = 0, queue = Promise.resolve();
const imgOf = (msg) => { for (let i = 0; i < 4 && msg; i++) { if (msg.imageMessage) return msg.imageMessage; msg = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message || msg.documentWithCaptionMessage?.message; } return msg?.documentMessage && /^image\//.test(msg.documentMessage.mimetype || '') ? msg.documentMessage : null; };

async function say(sock, jid, text) { const r = await sock.sendMessage(jid, { text }).catch(() => null); if (r?.key?.id) markBotSent(r.key.id); }

async function upload(sock, jid, list, { downloadMediaMessage, silent }) {
  const G = await import('./ko-wa-group.js'); let added = 0, dup = 0, bad = 0; const dups = [];
  for (const m of list) {
    try { const j = await G.addImage(sock, m, downloadMediaMessage, silent); if (j.dup) { dup++; if (dups.length < 5) dups.push(String(j.name || j.id || '').slice(0, 40)); } else added++; }
    catch (e) { bad++; console.error('[owner-upload]', e.message); }
  }
  console.log(`[owner-upload] added ${added}, dup ${dup}, bad ${bad}`);
  await say(sock, jid, `📦 رفع الصور على الموقع (قسم الجملة):\n✅ انضاف ${added} منتج جديد${added ? ' — عم ينقرا الموديل والسعر وتتعدّل الصورة، وبتلاقيهن بقسم الجملة خلال دقايق' : ''}${dup ? `\n🔁 ${dup} مكرر موجود من قبل${dups.length ? ': ' + dups.join('، ') : ''}` : ''}${bad ? `\n⚠️ ${bad} ما زبطو، ابعتهن مرة تانية` : ''}`);
}

// بترجع true إذا الرسالة إلها (فالبوت العادي ما بيرد عليها)
export function onOwnerMessage(sock, m, jid, text, deps) {
  const img = imgOf(m.message), t = String(text || img?.caption || '').trim(), now = Date.now();
  pend = pend.filter((x) => now - x.at < KEEP);
  if (CANCEL.test(t) && pend.length) { const n = pend.length; pend = []; armedUntil = 0; say(sock, jid, `🗑️ تمام، نسيت ${n} صورة وما رفعت شي.`); return true; }
  const cmd = CMD.test(t);
  if (img) {
    if (cmd || now < armedUntil) { if (cmd) armedUntil = now + ARM; const list = [...pend.map((x) => x.m), m]; pend = []; queue = queue.then(() => upload(sock, jid, list, deps)).catch(() => {}); return true; }
    pend.push({ m, at: now }); if (pend.length > 100) pend.shift();
    return true; // الصورة محفوظة؛ البوت ما بيرد عليها لحالها
  }
  if (!cmd) return false;
  if (!pend.length) { armedUntil = now + ARM; say(sock, jid, '👍 ابعت الصور هلق، وكل صورة بتوصل خلال ربع ساعة بترتفع عالموقع وبتتعدّل.'); return true; }
  const list = pend.map((x) => x.m); pend = []; armedUntil = now + ARM;
  say(sock, jid, `⏳ عم ارفع ${list.length} صورة عالموقع وعدّلها…`);
  queue = queue.then(() => upload(sock, jid, list, deps)).catch(() => {});
  return true;
}
