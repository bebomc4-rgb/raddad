// ko-order.js — طلب الزبون من محادثة الواتساب (25/12/2026، رقم 13 بصفحة «اختار شو نصلّح»)
// قبل: الذكاء كان «يسجّل» الطلب من راسو، بسعر 0 أحياناً، وقبل ما الزبون يأكّد، وما كان ينزل بلوحة الموقع.
// هلق: الذكاء بس بيقول «الزبون بدو هالمنتج»، والباقي هون: الناقص منسأل عنو، والمجموع من الموقع نفسو (/api/bot/order موقّع بمفتاح البوت)،
// وبعد ما الزبون يكتب «أكّد» بينزل الطلب بلوحة الموقع متل أي طلب (ونفس إشعارات الموقع بتوصل لصاحب المتجر).
import crypto from 'node:crypto';
import { q } from './db.js';
import { Live as C } from './ko-live.js';

const TTL = 24 * 3600;
// «جرّب المجيب» باللوحة: محادثة وهمية (رقمها نص «sim:…») طلبها بالذاكرة، والموقع بيحسبلها المجموع بس وما بينزّل شي أبداً
const SIM = new Map(), isSim = (cid) => typeof cid === 'string';
export function koPend(cid) {
  if (!cid) return null;
  if (isSim(cid)) return SIM.has(cid) ? JSON.parse(SIM.get(cid)) : null;
  const r = q.get('SELECT data, at FROM ko_pending WHERE contact_id = ?', cid); if (!r) return null;
  if (r.at < Date.now() / 1000 - TTL) { koPendDel(cid); return null; }
  try { return JSON.parse(r.data); } catch { return null; }
}
export const koPendDel = (cid) => { if (isSim(cid)) SIM.delete(cid); else if (cid) q.run('DELETE FROM ko_pending WHERE contact_id = ?', cid); };
const save = (cid, P) => { if (isSim(cid)) SIM.set(cid, JSON.stringify(P)); else if (cid) q.run('INSERT INTO ko_pending (contact_id, data, at) VALUES (?, ?, unixepoch()) ON CONFLICT(contact_id) DO UPDATE SET data = excluded.data, at = excluded.at', cid, JSON.stringify(P)); };

// الموقع: بيرجّع {order, syp} أو {need…}، وإذا ما ردّ منرمي خطأ (البوت بيقول «ثواني وبرد عليك» وبيرجع يجرّب لحالو)
async function site(b) {
  const { botSignStr } = await import('./otp.js'), base = (process.env.KO_STORE_URL || 'https://ko-sport.online').replace(/\/+$/, ''), ts = Date.now(), body = JSON.stringify(b);
  const r = await fetch(`${base}/api/bot/order`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ts, sig: botSignStr(`order|${ts}|${body}`), body }), signal: AbortSignal.timeout(25_000) });
  const j = await r.json().catch(() => null);
  if (!j || (r.status >= 500) || (r.status === 401)) throw new Error('الموقع ما رد على الطلب (' + r.status + ')');
  return j;
}

// خطوة: منسأل الموقع عن المجموع، وإذا في شي ناقص منسأل الزبون عنو
async function step(cid, P, ctx) {
  const call = ctx.call || site;
  if (!P.phone) { P.need = 'phone'; P.quoted = null; save(cid, P); return C.askFor(P, { need: 'phone' }, ctx.girl); }
  const r = await call({ dry: 1, phone: P.phone, name: P.name || '', governorate: P.governorate || '', address: P.address || '', carrier: P.carrier || '', any: P.any ? 1 : 0, notes: P.notes || '', items: P.items.map(i => ({ id: i.id, qty: i.qty, opt: i.opt || '' })) });
  if (r.order) {
    P.need = ''; P.nag = 0; P.rid = crypto.randomBytes(12).toString('hex'); P.quoted = { total: r.order.total, fee: r.order.delivery?.fee ?? null, syp: r.syp || 0 };
    P.quoted.nums = [r.order.total, r.order.subtotal, r.order.delivery?.fee, r.order.discount?.amount, ...r.order.items.map(i => i.price), ...r.order.items.map(i => i.price * i.qty)].filter(x => x > 0);
    save(cid, P); return C.summary(r.order, r.syp, ctx.girl);
  }
  if (r.blocked) { koPendDel(cid); return 'ما فينا ننزل الطلب من هون هلق 🙏 اكتبلي «بدي موظف» وبيتابع معك حدا من الفريق.'; }
  if (r.need === 'stock') { P.items = P.items.filter(i => i.name !== r.item); if (P.items.length) { P.quoted = null; save(cid, P); const rest = await step(cid, P, ctx); return C.askFor(P, r, ctx.girl) + '\n\n' + rest; } koPendDel(cid); return C.askFor(P, r, ctx.girl); }
  if (!r.need || r.need === 'items') { koPendDel(cid); return C.askFor(P, { need: 'items' }, ctx.girl); }
  const same = P.need === r.need; P.need = r.need; P.options = r.options || null; P.branches = r.branches || null; P.type = r.type || ''; P.needItem = r.item || ''; P.quoted = null; P.nag = 0; P.tries = same ? (P.tries || 0) + 1 : 0;
  const text = C.askFor(P, r, ctx.girl); if (r.need === 'governorate' && P.governorate) P.governorate = '';
  save(cid, P); return text;
}

// قبل الذكاء: «أكّد»، «لأ»، أو جواب واضح عن سؤالنا. null = مو إلنا، الذكاء بيكمّل
export async function koOrderAnswer(cid, text, ctx = {}) {
  const P = koPend(cid); if (!P) return null;
  if (P.done) return { text: P.done, order: P.order, items: P.items }; // نزل الطلب بس الرسالة ما وصلت: منعيد الرسالة، مو الطلب
  const sim = isSim(cid), call = sim ? async (b) => { const r = await (ctx.call || site)({ ...b, dry: 1, rid: undefined }); if (r.order) r.order.id = 'KO-تجربة'; return r; } : ctx.call || site;
  if (P.quoted && C.orderYes(text)) {
    const base = { phone: P.phone, name: P.name || '', governorate: P.governorate || '', address: P.address || '', carrier: P.carrier || '', any: P.any ? 1 : 0, notes: P.notes || '', items: P.items.map(i => ({ id: i.id, qty: i.qty, opt: i.opt || '' })) };
    if (!P.placing) { // المجموع تغيّر من وقت ما شافو؟ (سعر أو أجرة): لازم يشوف الجديد قبل
      const r = await call({ ...base, dry: 1 });
      if (!r.order || Math.abs(r.order.total - P.quoted.total) > 0.011) { const old = P.quoted.total, t = await step(cid, P, ctx); return { text: (r.order ? `تغيّر المجموع من ${C.usd(old)} لـ ${C.usd(r.order.total)}، شوفو قبل ما نزلو:\n\n` : '') + t }; }
      P.placing = 1; save(cid, P);
    }
    const r = await call({ ...base, rid: P.rid });
    if (r.order) { P.done = C.placed(r.order, P.quoted.syp, ctx.girl); P.order = r.order; save(cid, P); return { text: P.done, order: P.order, items: P.items }; } // بينمسح بعد ما توصل الرسالة (agent.js)
    P.placing = 0; return { text: r.need ? await step(cid, P, ctx) : r.error || 'ما قدرت نزل الطلب هلق 🙏 اكتبلي «بدي موظف» وبيتابع معك حدا من الفريق.' };
  }
  if (C.orderNo(text) && (P.quoted || ['governorate', 'address', 'name', 'opt', 'phone'].includes(P.need))) { koPendDel(cid); return { text: 'ولا يهمك 🙏 ما نزلت الطلب. إذا بدك شي تاني أنا هون.' }; }
  if (P.need && C.fillFrom(P, text, true)) return { text: await step(cid, P, ctx) };
  if (P.need === 'name' && !/[؟?]/.test(text) && /^[\p{L}]{2,20}$/u.test(String(text).trim()) && C.nameWord(text) && (P.tries || 0) < 2) { P.name = String(text).trim(); P.tries = (P.tries || 0) + 1; save(cid, P); return { text: C.askFor(P, { need: 'name' }, ctx.girl) }; }
  return null;
}

// بعد الذكاء: رجّع order (الزبون قرر يشتري) أو ما رجّع والطلب ناطر جواب
export async function koOrderDraft(cid, draft, text, ctx = {}) {
  let P = koPend(cid); if (P?.done) { koPendDel(cid); P = null; }
  if (draft && typeof draft === 'object') { P = C.mergeDraft(P, draft, ctx); if (!P) return { text: C.askFor({ items: [] }, { need: 'items' }, ctx.girl) }; }
  else if (!P || !P.need || !C.fillFrom(P, text, false)) return null;
  if (!P.governorate && ctx.gov && ctx.gov !== 'برّا سوريا') P.governorate = C.damGov(ctx.gov);
  if (!P.phone && ctx.phone) P.phone = ctx.phone;
  if (!P.name && ctx.name && C.nameFrom(ctx.name).split(' ').length >= 3) P.name = C.nameFrom(ctx.name);
  P.placing = 0;
  return { text: await step(cid, P, ctx) };
}
// الزبون سأل شي تاني والطلب لسا ناطر: منذكّرو بجملة (مرتين بالكتير)
export function koOrderNag(cid, girl = false) {
  const P = koPend(cid); if (!P || P.done || (P.nag || 0) >= 2) return '';
  P.nag = (P.nag || 0) + 1; save(cid, P);
  return C.nagText(P, girl);
}
export function koOrderNote(cid) { const P = koPend(cid); return P && !P.done ? C.orderNote(P) : ''; }
