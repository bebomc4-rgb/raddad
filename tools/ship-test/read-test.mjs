// فحص قواعد قراءة الوصل (src/ship/read.js) لحالها، بلا نت ولا واتساب: node tools/ship-test/read-test.mjs
// شغّلو قبل أي تعديل على read.js: هالملف بيوصل للسيرفر وبيشتغل بلا إعادة تشغيل.
import { phone, phones, decide, read } from '../../src/ship/read.js';
let bad = 0; const T = (c, n, x) => { if (!c) bad++; console.log(c ? '✅' : '❌', n, c ? '' : JSON.stringify(x)); };
const S = '963938986875', ctx = (...k) => ({ store: new Set([S, '963998676991']), known: (p) => k.includes(p) }), P = '963901234567', Q = '963901234577', p0 = '0901234567', q0 = '0901234577';
const A = (to = [], o = {}) => ({ via: 'gemini-flash-lite-latest', j: { slip: true, count: 1, to: { name: 'أحمد', phones: to }, from: { phones: ['0938986875'] }, other: [], ...o } }), B = (l = [], o = {}) => ({ via: 'gemma-4-31b-it', j: { receipt: true, phones: l.map(([n, whose]) => ({ n, whose })), ...o } });

// ===== الأرقام =====
for (const [t, w] of [['0901234567', P], ['٠٩٠١٢٣٤٥٦٧', P], ['+963 901 234 567', P], ['00963901234567', P], ['9630901234567', P], ['901234567', P], ['0901 23 45 67', P], ['09012345', ''], ['0112345678', ''], ['0901?34567', ''], ['', ''], [null, '']]) T(phone(t) === w, 'رقم: ' + t, phone(t));
T(phones('0901234567 / 0901234577').join() === [P, Q].join(), 'رقمين بسطر واحد', phones('0901234567 / 0901234577')); T(phones('رقم الوصل 45120993 هاتف ٠٩٠١٢٣٤٥٦٧').join() === P, 'رقم الوصل مو رقم موبايل'); T(!phones('100901234567899').length, 'قطعة من رقم أطول: لا');

// ===== القرار =====
const D = (a, b, c = ctx(), same = false) => decide({ a, b, same }, c), is = (r, kind, why = '', to = '') => r.kind === kind && r.why === why && r.to.join() === to;
let r;
T(is(r = D(A([p0]), B([[p0, 'receiver'], ['0938986875', 'sender']])), 'send', '', P), 'موديلين نفس الرقم: ابعت', r);
T(is(r = D(A([p0]), B([[p0, 'unknown']])), 'send', '', P), 'التاني شافو بس ما عرف لمين: ابعت', r);
T(is(r = D(A([p0]), B([[p0, 'sender']])), 'ask', 'unsure'), 'التاني قال للمرسل: اسأل', r); T(is(r = D(A([p0]), B([[p0, 'company']])), 'ask', 'unsure'), 'التاني قال للشركة: اسأل', r);
T(is(r = D(A([p0]), B([[q0, 'receiver']])), 'ask', 'differ'), 'خانة وحدة غير: اسأل', r); T(is(r = D(A([p0]), B([[q0, 'receiver']]), ctx(P)), 'send', '', P), 'خانة غير، وواحد منهن زبون معروف: هوي', r); T(is(r = D(A([p0]), B([[q0, 'receiver']]), ctx(P, Q)), 'ask', 'differ'), 'التنين معروفين: اسأل', r);
T(is(r = D(A([p0]), null), 'ask', 'unsure'), 'قراءة وحدة بس: اسأل', r); T(is(r = D(A([p0]), null, ctx(P)), 'send', '', P), 'قراءة وحدة ورقم زبون معروف: ابعت', r); T(is(r = D(A([p0]), B([[p0, 'receiver']]), ctx(), true), 'ask', 'unsure'), 'نفس الموديل مرتين ما بتنحسب تأكيد', r);
T(is(r = D(A([]), B([])), 'ask', 'none'), 'ولا رقم: اسأل', r); T(is(r = D(A(['0938986875']), B([['0938986875', 'receiver']])), 'ask', 'self'), 'رقم المتجر: لا', r); T(is(r = D(A([p0, q0], { count: 2 }), B([[p0, 'receiver'], [q0, 'receiver']])), 'ask', 'many'), 'وصلين بصورة: اسأل', r);
T(is(r = D(A([p0]), B([[p0, 'receiver'], ['0905111222', 'receiver']], { receipts: 2 })), 'ask', 'many'), 'الأول شاف وصل والتاني شاف وصلين: اسأل', r); T(is(r = D(A([p0]), B([[p0, 'receiver'], ['0905111222', 'receiver']])), 'ask', 'differ'), 'التاني شاف رقم زيادة: اسأل', r); T(is(r = D(A([p0, '0905111222']), B([[p0, 'receiver']])), 'ask', 'differ'), 'الأول شاف رقم زيادة: اسأل', r);
T(is(r = D(A([p0], { count: 2 }), B([[p0, 'receiver']], { receipts: 1 })), 'send', '', P), 'واحد عدّ النسختين وصلين، والرقم نفسو: ابعت', r); T(is(r = D(A([p0], { count: 2 }), B([[p0, 'receiver']], { receipts: 2 })), 'ask', 'many'), 'التنين قالو وصلين وفي رقم واحد مقروء: اسأل', r); T(is(r = D(A([p0, q0]), B([[p0 + ' / ' + q0, 'receiver']])), 'send', '', [P, Q].join()), 'رقمين بخانة وحدة: التنين', r);
T(is(r = D(A([p0, q0]), B([[p0, 'receiver'], [q0, 'receiver']])), 'send', '', [P, Q].join()), 'وصل واحد إلو رقمين: التنين بالترتيب', r); T(D({ j: { slip: false } }, null).kind === 'other', 'مو وصل'); T(is(r = D(A([p0]), { j: { receipt: false, phones: [] } }), 'ask', 'maybe'), 'التاني قال مو وصل: اسأل', r);
T(is(r = D(A([], { other: [p0] }), B([[p0, 'unknown']]), ctx(P)), 'send', '', P), 'ما مكتوب لمين، والرقم الوحيد زبون معروف', r); T(is(r = D(A([], { other: [p0] }), B([[p0, 'unknown']])), 'ask', 'none'), 'ونفسو بس مو معروف: اسأل', r);

// ===== القراءة: مين بيقرا بعد مين =====
const go = async (L, last = false, c = ctx()) => { const asked = []; const look = async (q, lane, { not } = {}) => { asked.push([lane, not]); const x = L[lane]; if (x instanceof Error || !x) throw x || new Error('no eyes'); return x; }; try { return { ...(await read(look, c, last)), asked }; } catch (e) { return { err: e.message, asked }; } }, C = (l) => ({ via: 'gemini-flash-latest', j: { receipt: true, phones: l.map(([n, whose]) => ({ n, whose })) } }), X = new Error('429');
r = await go([A([p0]), B([[p0, 'receiver']])]); T(is(r, 'send', '', P) && r.asked.length === 2 && r.asked[1][1] === 'gemini-flash-lite-latest', 'اتفقو: قرايتين بس، والتانية بموديل غير الأول', r);
r = await go([A([p0]), B([]), C([[p0, 'receiver']])]); T(is(r, 'send', '', P) && r.asked.length === 3 && r.asked[2][1].length === 2, 'التاني ما شاف شي: التالت أكّد', r);
r = await go([A([]), B([[p0, 'receiver']]), C([[p0, 'receiver']])]); T(is(r, 'send', '', P), 'الأول ما شاف شي: التالت أكّد', r); r = await go([A([p0]), B([]), C([[q0, 'receiver']])]); T(is(r, 'ask', 'differ') && r.seen.length === 2, 'التالت شاف رقم غير: اسأل', r);
r = await go([A([p0]), B([]), C([])]); T(is(r, 'ask', 'unsure'), 'التالت ما شاف شي كمان: اسأل', r); r = await go([A([p0]), B([]), X]); T(is(r, 'ask', 'unsure'), 'التالت واقف: اسأل', r);
r = await go([A([p0]), B([[q0, 'receiver']]), C([[p0, 'receiver']])]); T(is(r, 'ask', 'differ') && r.asked.length === 2, 'اختلفو برقم: ما منصوّت، منسأل', r); r = await go([A([p0]), B([[p0, 'sender']]), C([[p0, 'receiver']])]); T(is(r, 'ask', 'unsure') && r.asked.length === 2, 'واحد قال للمرسل: ما منصوّت، منسأل', r); r = await go([A([], { other: [p0] }), B([[p0, 'receiver']]), C([[p0, 'receiver']])]); T(is(r, 'ask', 'unsure') && r.asked.length === 2, 'واحد مو عارف لمين: منسأل', r);
r = await go([A([p0]), X]); T(r.err === '429', 'التاني واقف: منرجع نجرّب بعد شوي', r); r = await go([A([p0]), X], true); T(is(r, 'ask', 'unsure'), 'آخر محاولة والتاني واقف: اسأل', r); r = await go([A([p0]), X], false, ctx(P)); T(is(r, 'send', '', P), 'التاني واقف والرقم زبون معروف: ابعت', r); r = await go([X]); T(r.err === '429', 'الأول واقف: غلط مو قرار', r); r = await go([{ via: 'm', j: { slip: false } }]); T(r.kind === 'other' && r.asked.length === 1, 'مو وصل: قراءة وحدة بتكفي', r);
console.log(bad ? '❌ ' + bad : '✅ قواعد القراءة تمام'); process.exit(bad ? 1 : 0);
