// قراءة وصل الشحن وقرار «لمين منبعتو» (25/12/2026، ko-ship.js).
// هالملف ما بيبعت شي وما بيحكي مع واتساب: أسئلة لعين الذكاء + قواعد. فبيتحدّث على السيرفر بلا إعادة تشغيل (deploy/server-update.sh)،
// والنسخة الجديدة ما بتستلم إلا إذا مرقت على وصولات التجربة (tools/ship-test).
//
// القاعدة: الرقم الغلط = وصل زبون بيوصل لغريب. فما منبعت لحالنا إلا إذا موديلين مختلفين قرو نفس رقم المرسل إليه حرف بحرف،
// أو قراءة وحدة وطلع رقم زبون معروف عنا. غير هيك منسأل صاحب المتجر.
export const VERSION = 'a4';

const lat = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
// رقم موبايل سوري واحد ← 9639xxxxxxxx، أو '' (رقم ناقص، أرضي، أو فيه «?»)
export function phone(s) {
  const t = lat(s); if (/[?؟xX*_]/.test(t)) return '';
  const d = t.replace(/\D/g, '').replace(/^00963/, '963').replace(/^9630/, '963');
  return /^9639\d{8}$/.test(d) ? d : /^09\d{8}$/.test(d) ? '963' + d.slice(1) : /^9\d{8}$/.test(d) ? '963' + d : '';
}
// كل أرقام الموبايل بنص (رقم لحالو، أو كذا رقم بينهن / أو -)
export function phones(s) {
  const one = phone(s); if (one) return [one];
  const t = lat(s), out = [];
  for (const m of t.matchAll(/(?<!\d)(?:\+?\s?963|00963|0)?[\s-]?9\d(?:[\s.-]?\d){7}(?!\d)/g)) { const p = phone(m[0]); if (p && !out.includes(p)) out.push(p); }
  return out;
}
export const local = (p) => '0' + String(p).replace(/^963/, '');

export const ASK_FULL = `You read a photo that a sports shop in Syria takes right after shipping a customer's parcel. It is usually the receipt (وصل، إيصال، بوليصة، إشعار شحن) of a transport company such as القدموس (Kadmous), مسارات (Masarat), العودة (Al-Awda) or another one. It can be printed or handwritten, tilted, folded, or lying on a table.
Return ONLY this JSON:
{"count":1,"slip":true,"company":"","no":"","to":{"name":"","phones":[]},"from":{"name":"","phones":[]},"other":[],"city":""}
- count: before anything else, look at the whole photo and count the separate receipts in it. Two papers side by side, or one above the other, each with its own receiver = 2. Two copies of the very same receipt = 1. When it is more than 1, put the receiver phones of ALL of them in to.phones.
- slip: true only for a parcel or transport receipt or its label. false for anything else (a product, a person, a chat screenshot, money, a shop bill).
- company: the transport company, in Arabic. no: the receipt / waybill number. city: the destination.
- to = who RECEIVES the parcel: المرسل إليه، المرسل اليه، المرسل له، المستلم، المستقبل، إلى، إلى السيد، صاحب الطرد، Receiver, Consignee.
- from = who SENDS it: المرسل، الراسل، من، Sender. «المرسل إليه» is the receiver and «المرسل» alone is the sender: never mix them up.
- other: every other phone on the paper (company, branch, driver), and any phone when the paper does not make clear whose it is.
- Copy each phone digit by digit exactly as it is on the paper, in Western digits (٠١٢٣٤٥٦٧٨٩ = 0123456789). Write ? for a digit you cannot read for sure. Never guess and never repair a number.`;

export const ASK_PHONES = `Look at this photo of a parcel receipt from Syria. List every phone number on the paper, from top to bottom, and say whose it is.
Return ONLY this JSON:
{"receipts":1,"receipt":true,"phones":[{"n":"","whose":"receiver","near":""}],"receiver":""}
- receipts: how many separate receipts are in the photo, each with its own receiver (two copies of the very same receipt = 1). List the phones of every one of them.
- n: the digits exactly as they are on the paper, one by one, in Western digits (٠١٢٣٤٥٦٧٨٩ = 0123456789). Write ? for a digit you cannot read for sure. Do not guess.
- near: the words printed or written right beside that number.
- whose: "receiver" if it belongs to المرسل إليه / المرسل له / المستلم / المستقبل / إلى; "sender" if it belongs to المرسل / الراسل / من; "company" if it is printed in the header, footer or stamp; "unknown" if the paper does not say.
- receiver: the name of the person who receives the parcel.
- receipt: false if this is not a parcel receipt.`;

const arr = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const uniq = (l) => [...new Set(l)], far = (x, y) => [...x].reduce((n, c, i) => n + (c !== y[i] ? 1 : 0), 0);
const txt = (v, n = 60) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// a = جواب ASK_FULL، b = جواب ASK_PHONES (أو null). store = أرقام المتجر. known(p) = اسم أو true إذا الرقم معروف عنا
// ← { kind: 'send'|'ask'|'other', to:[أرقام بالترتيب], name, co, no, why, seen:[يلي انقرا] }
export function decide({ a, b, same = false }, { store = new Set(), known = () => false } = {}) {
  const A = a?.j || {}, B = b?.j || {};
  const aTo = uniq(arr(A.to?.phones).flatMap(phones)), bP = arr(B.phones).flatMap((x) => phones(x?.n).map((p) => ({ p, who: String(x?.whose || '') })));
  const bTo = uniq(bP.filter((x) => x.who === 'receiver').map((x) => x.p)), bNot = new Set(bP.filter((x) => x.who === 'sender' || x.who === 'company').map((x) => x.p));
  const out = { to: [], name: txt(A.to?.name) || txt(B.receiver), co: txt(A.company, 40), no: txt(lat(A.no), 40).replace(/[^\w/-]/g, ''), why: '', seen: uniq([...aTo, ...bTo]) };
  if (A.slip === false) return { ...out, kind: 'other' };
  if (B.receipt === false && !bP.length) return { ...out, kind: 'ask', why: 'maybe' };
  const mine = (p) => store.has(p), aT = aTo.filter((p) => !mine(p)), bT = bTo.filter((p) => !mine(p));
  // نفس الرقم من القراءتين. التانية ممكن ما تعرف لمين الرقم (unknown)، بس إذا قالت للمرسل أو للشركة فهو مختلف عليه
  const agree = b && !same ? aT.filter((p) => bTo.includes(p) || (bP.some((x) => x.p === p) && !bNot.has(p))) : [];
  // أكتر من وصل بالصورة: كل زبون لازم ياخد وصلو بس. واحد بس قال «أكتر من وصل» والرقم واحد = غالباً نسختين من نفس الوصل
  const mA = Number(A.count) > 1, mB = Number(B.receipts) > 1;
  if ((mA && mB) || ((mA || mB) && uniq([...aT, ...bT]).length !== 1)) return { ...out, kind: 'ask', why: 'many' };
  // لازم يتفقو على كل الأرقام، مو على واحد منهن: رقم زيادة عند واحد = وصل تاني ما انتبهلو التاني، أو رقم غلط
  if (agree.length && agree.length === aT.length && bT.every((p) => agree.includes(p))) return { ...out, kind: 'send', to: agree };
  // رقم معروف عنا، والقراءة التانية ما طلّعت شي أو غلطت برقم أو رقمين منو: المعروف هوي الصح
  const all = uniq([...aT, ...bT]), kn = all.filter((p) => known(p));
  if (kn.length === 1 && all.every((p) => far(p, kn[0]) <= 2)) return { ...out, kind: 'send', to: kn };
  // ما في ولا رقم مكتوب جنبو «المرسل إليه»: إذا ضل رقم واحد غير رقم المتجر والشركة، وهوي زبون معروف، فهو إلو
  if (!all.length) {
    const rest = uniq([...arr(A.from?.phones).flatMap(phones), ...arr(A.other).flatMap(phones), ...bP.map((x) => x.p)]).filter((p) => !mine(p) && !bP.some((x) => x.p === p && x.who === 'company'));
    if (rest.length === 1 && known(rest[0])) return { ...out, kind: 'send', to: rest };
  }
  if (!all.length) return { ...out, kind: 'ask', why: aTo.some(mine) || bTo.some(mine) ? 'self' : 'none' };
  return { ...out, kind: 'ask', why: all.length > 1 ? 'differ' : 'unsure' };
}

// قراءة كاملة. look(سؤال، حارة، {not}) ← { j: JSON, via: 'الموديل' }. الحارة 1 = موديل تاني غير الأول، و2 = تالت غيرهن.
// last = آخر محاولة: منكتفي بيلي معنا. التالت بس إذا واحد شاف رقم والتاني ما شاف شي (إذا اختلفو برقم: منسأل صاحب المتجر، ما منصوّت)
export async function read(look, ctx, last = false) {
  const weak = !!last, a = await look(ASK_FULL, 0, { weak }); // weak = اسمح للموديل الضعيف (Cloudflare) بآخر محاولة بس
  if (a.j?.slip === false) return { ...decide({ a, b: null }, ctx), via: [a.via] };
  let b = null; try { b = await look(ASK_PHONES, 1, { not: a.via, weak }); } catch (e) { if (!last && decide({ a, b: null }, ctx).kind !== 'send') throw e; } // القراءة التانية واقفة: منرجع نجرّب بعد شوي بدل ما نسأل فوراً
  const via = [a.via, b?.via || ''], r = decide({ a, b, same: !!b && b.via === a.via }, ctx);
  // «ما شاف شي» يعني ولا حدا قال عن هالرقم إنو للمرسل أو للشركة أو مو معروف لمين
  const clash = (p) => arr(b.j?.phones).some((x) => phone(x?.n) === p && x?.whose !== 'receiver') || [...arr(a.j?.from?.phones), ...arr(a.j?.other)].flatMap(phones).includes(p);
  if (b && r.why === 'unsure' && !r.seen.some(clash)) {
    const c = await look(ASK_PHONES, 2, { not: via, weak }).catch(() => null), r3 = c && decide({ a: { j: { ...a.j, to: { ...(a.j?.to || {}), phones: r.seen.map(local) } } }, b: c }, ctx);
    if (r3?.kind === 'send') return { ...r, ...r3, name: r.name, via: [...via, c.via] };
    if (r3?.why === 'differ') return { ...r, why: 'differ', seen: r3.seen, via: [...via, c.via] };
  }
  return { ...r, via };
}
