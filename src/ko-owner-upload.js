// الصور يلي بيبعتها صاحب المتجر خاص لرقم البوت (من 0938986875):
// (25/12/2026) «لما ابعت صور وصولات الشحن، البوت لحالو يبعت صورة كل وصل لرقم الزبون…»: كل صورة بتمرق أول على ko-ship.js، والوصل بينبعت لزبونو.
// (14/12/2026) «إذا بعتت صور وقلتلو رفعهون على الموقع، يعدّل الصور ويرفعها»: الصور يلي مو وصولات بتنحفظ هون 30 دقيقة. لما يكتب «ارفعهن عالموقع»
// (أو يكتبها مع الصورة)، كلها بتنبعت لقسم الجملة بنفس طريق صور مجموعة الجملة (ko-wa-group.js → /api/wholesale/bot-add): المكرر بيتخطّى، والجديد بيتقرا موديلو وسعرو وبتتعدّل صورتو.
// إذا كتب الأمر قبل الصور: كل صورة بتوصل بالـ 15 دقيقة الجاية بترتفع فوراً (إلا إذا كانت وصل شحن: معلومات زبون ما بتطلع عالموقع أبداً). «لا تحسب» بيمسح الصور المحفوظة.
import { markBotSent } from './agent.js';
import * as Ship from './ko-ship.js';
export const OWNER = '963938986875';
const KEEP = 30 * 60_000, ARM = 15 * 60_000;
const CMD = /(ا?رف[ـع]?ع?|نزّ?ل|حط|ضيف|زيد)\S*\s.*(موقع|جمل[ةه])|^\s*ا?رفع(هن|هون|هم|ها|ن|و)?\s*(يا\s*\S+)?\s*$/;
const CANCEL = /^\s*(لا تحسب|الغي|إلغاء|الغاء|امسح الصور)\s*$/;
let pend = [], armedUntil = 0, queue = Promise.resolve(), askT = null; // pend: [{ m, at, id, kind: وعد بنوع الصورة }]
const inner = (msg) => { for (let i = 0; i < 4 && msg; i++) { const n = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message || msg.documentWithCaptionMessage?.message; if (msg.imageMessage || !n) break; msg = n; } return msg || {}; };
const imgOf = (msg) => { const x = inner(msg); return x.imageMessage || (x.documentMessage && /^image\//.test(x.documentMessage.mimetype || '') ? x.documentMessage : null); };
// نص الرسالة نفسها بس: text يلي بيوصل من baileys.js فيه كمان نص الرسالة يلي رد عليها، وكان ممكن ينفهم أمر
const wrote = (msg) => { const x = inner(msg); return String(x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption || x.documentMessage?.caption || '').trim(); };

async function say(sock, jid, text) { const r = await sock.sendMessage(jid, { text }).catch(() => null); if (r?.key?.id) markBotSent(r.key.id); }

async function upload(sock, jid, all, { downloadMediaMessage, silent }) {
  const kinds = await Promise.all(all.map((x) => x.kind)), list = all.filter((x, i) => kinds[i] !== 'slip'); if (!list.length) return; // كلهن وصولات: راحو لزباينهن
  const G = await import('./ko-wa-group.js'); let added = 0, dup = 0, bad = 0; const dups = [];
  for (const { m } of list) {
    try { const j = await G.addImage(sock, m, downloadMediaMessage, silent); if (j.dup) { dup++; if (dups.length < 5) dups.push(String(j.name || j.id || '').slice(0, 40)); } else added++; }
    catch (e) { bad++; console.error('[owner-upload]', e.message); }
  }
  Ship.drop(list.map((x) => x.id));
  console.log(`[owner-upload] added ${added}, dup ${dup}, bad ${bad}`);
  await say(sock, jid, `📦 رفع الصور على الموقع (قسم الجملة):\n✅ انضاف ${added} منتج جديد${added ? ' — عم ينقرا الموديل والسعر وتتعدّل الصورة، وبتلاقيهن بقسم الجملة خلال دقايق' : ''}${dup ? `\n🔁 ${dup} مكرر موجود من قبل${dups.length ? ': ' + dups.join('، ') : ''}` : ''}${bad ? `\n⚠️ ${bad} ما زبطو، ابعتهن مرة تانية` : ''}`);
}
// صور ما عرفناها وما في أمر رفع: رسالة وحدة بعد ما تخلص الدفعة
function askSoon(jid) {
  clearTimeout(askT); askT = setTimeout(async () => { const L = pend.filter((x) => x.odd && !x.told); if (!L.length) return; for (const x of L) x.told = 1; await Ship.unknown(L.map((x) => x.id), jid).catch((e) => console.error('[ko-ship] unknown', e.message)); }, 6000 * Ship._t.k); askT.unref?.();
}

// شو نوع الصورة؟ slip = وصل (ko-ship.js استلمها)، other/fail = منخبّرو، off = القراءة لسا عم تنفحص: منرجع نسأل أول ما تشتغل
function sort(e) {
  e.off = 0; e.kind = Ship.onPhoto(e.m, e.jid, e.d).catch((x) => { console.error('[ko-ship] photo', x.message); return 'off'; });
  e.kind.then((k) => { if (!pend.includes(e)) return; if (k === 'slip') pend = pend.filter((x) => x !== e); else if (k === 'off') e.off = 1; else { e.odd = 1; askSoon(e.jid); } });
}
Ship.onUp(() => { for (const e of pend.filter((x) => x.off)) sort(e); });

// بترجع true إذا الرسالة إلها (فالبوت العادي ما بيرد عليها)
export function onOwnerMessage(sock, m, jid, text, deps) {
  const img = imgOf(m.message), t = wrote(m.message), now = Date.now();
  if (!img && Ship.onReply(m, jid)) return true; // رد على صورة وصل برقم الزبون
  pend = pend.filter((x) => now - x.at < KEEP);
  if (CANCEL.test(t) && pend.length) { const n = pend.length; Ship.drop(pend.map((x) => x.id)); pend = []; armedUntil = 0; say(sock, jid, `🗑️ تمام، نسيت ${n} صورة وما رفعت شي.`); return true; }
  const cmd = CMD.test(t);
  if (img) {
    const e = { m, jid, at: now, id: m.key?.id, d: { ...deps, sock, cap: t } }; pend.push(e); sort(e);
    if (cmd || now < armedUntil) { if (cmd) armedUntil = now + ARM; const list = pend; pend = []; queue = queue.then(() => upload(sock, jid, list, deps)).catch(() => {}); return true; }
    if (pend.length > 100) pend.shift();
    return true; // الصورة محفوظة؛ البوت ما بيرد عليها لحالها
  }
  if (!cmd) return false;
  if (!pend.length) { armedUntil = now + ARM; say(sock, jid, '👍 ابعت الصور هلق، وكل صورة بتوصل خلال ربع ساعة بترتفع عالموقع وبتتعدّل.'); return true; }
  const list = pend; pend = []; armedUntil = now + ARM;
  say(sock, jid, `⏳ عم ارفع ${list.length} صورة عالموقع وعدّلها…`);
  queue = queue.then(() => upload(sock, jid, list, deps)).catch(() => {});
  return true;
}
