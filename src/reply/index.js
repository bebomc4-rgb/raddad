// كل كلام البوت مع زباين KO SPORT. (25/12/2026) أي تعديل بهالمجلد بيشتغل خلال ثواني بلا إعادة تشغيل (src/ko-live.js)،
// وبس إذا selfTest مرقت؛ وإلا بيضل شغّال على القديم. ممنوع import لأي شي برّا هالمجلد.
import * as search from './search.js';
import * as care from './care.js';
import * as order from './order.js';
import * as talk from './talk.js';
import * as words from './words.js';
export * from './search.js';
export * from './care.js';
export * from './order.js';
export * from './talk.js';
export * from './words.js';

// فحص سريع قبل ما تستلم أي نسخة جديدة: '' = تمام، وإلا السبب
export function selfTest() {
  const C = { ...search, ...care, ...order, ...talk, ...words }, no = [], is = (n, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) no.push(n); };
  try {
    is('موظف', [C.wantsHuman('بدي موظف'), C.wantsHuman('أنا موظف ببنك وبدي كفوف')], [true, false]);
    is('بوت', [C.asksBot('انت بوت؟'), C.asksBot('بدي كفوف')], [true, false]);
    is('محافظة', [C.govOf('أنا من جرمانا')?.gov, C.govOf('شام كاش'), C.govOf('بحمص')?.gov], ['ريف دمشق', null, 'حمص']);
    is('دفع', [/شام كاش قبل الشحن/.test(C.payText('درعا')), /عند الاستلام/.test(C.payText('دمشق'))], [true, true]);
    is('مفاصلة', [C.haggles('راعيني شوي'), C.haggles('تكرم يا غالي'), C.offersCut('بنزلك 10 بالمية'), C.noCut({ extra_instructions: 'ممنوع المفاصلة وتنزيل السعر' })], [true, false, true, true]);
    is('إملاء', [C.fixTypos('المحافظات الشورية'), C.fixTypos('أهلين فيك، قفازات الملاكمة من 8$')], ['المحافظات السورية', 'أهلين فيك، قفازات الملاكمة من 8$']);
    is('معلومات', [C.asksDetails('عطيني اسمك الثلاثي وعنوانك'), C.asksDetails('شو القياس يلي بدك ياه؟'), C.promises('رح نجهزو ونبعتو')], [true, false, true]);
    is('خربان', [!!C.replyBad('هون يا غالي '.repeat(30)), C.replyBad('إي أكيد عنا 👌', 'مرحبا')], [true, '']);
    is('تأكيد', [C.orderYes('أكّد'), C.orderYes('تمام بس بدي أحمر'), C.orderNo('لا')], [true, false, true]);
    const p = (name, cat, price) => ({ id: name, in_stock: true, price_usd: price, _n: C.arN(name), _c: C.arN(cat), _o: '', _d: '' });
    const F = C.koFind([p('كف حارس مرمى', 'كرات قدم', 20), p('قفاز ملاكمة أسود - VENUM', 'قفازات ملاكمة', 40), p('كف جيم', 'كفوف جيم', 6)], 'سعر كفوف الملاكمة');
    is('بحث', [F?.groups[0]?.k, F?.groups[0]?.min], ['boxglove', 40]);
    const sys = C.koSystem({ s: { send_images: true, tone: 'ودود', goal: 'بيع' }, k: {}, products: [{ id: 1, name: 'x' }], cat: { total: 1, cats: [] }, line: (x) => x.name });
    is('تعليمات', [sys.length > 8000, /المساعد الآلي/.test(sys), /undefined|\[object/.test(sys)], [true, true, false]);
    const TB = [{ id: 1, name: 'قفاز أسود', _usd: 5, _in: 1 }, { id: 2, name: 'شورت ذهبي', _usd: 6, _in: 1 }];
    is('أي وحدة', [C.onTable({ outs: [C.whichText(TB)], find: ({ name }) => TB.find(p => p.name === name) }).L.length, C.pickOf('2', TB, { asked: true }).P[0]?.id, C.pickOf('بدي ياه', TB).P.length, C.optFrom('لارج', ['L', 'XL'])], [2, 2, 0, 'L']);
    is('ملخص', /المجموع: 42\$/.test(C.summary({ items: [{ name: 'x', opt: '', qty: 1, price: 40 }], total: 42, delivery: { fee: 2, carrier: 'شركة القدموس للشحن' }, customer: { name: 'أ ب ج', governorate: 'حلب' }, payment: { name: 'شام كاش قبل الشحن' } }, 0)), true);
  } catch (e) { no.push(e.message); }
  return no.join('، ');
}
