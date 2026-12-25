// order.js — كلام الطلب بالواتساب: الأسئلة عن الناقص، الملخص، والتأكيد. (نص وفهم بس، الحفظ والموقع بـ src/ko-order.js)
import { arN, koTypes } from './search.js';
import { govOf, govLabel, isDam, orderYes, orderNo, timeText } from './care.js';

export const usd = (n) => (Math.round(n * 100) / 100) + '$', num = (n) => Number(n).toLocaleString('en-US');
const g = (girl, a, b) => (girl ? b : a);
// خيارات المنتج بالموقع أوقات مكررة أو ألوان، مو قياسات: السؤال بينكتب حسبها
const COL = /^(ال)?(اسود|سودا|احمر|حمرا|ازرق|زرقا|ابيض|بيضا|اخضر|خضرا|اصفر|صفرا|زهري|وردي|رمادي|رصاصي|بني|كحلي|بنفسجي|موف|برتقالي|ذهبي|فضي|سماوي|تركواز|فسفوري|زيتي|خمري|مموه)( |$)/;
const optList = (L) => [...new Map((L || []).map(o => [arN(optShort(o)), optShort(o)])).values()].filter(Boolean);
const optAsk = (L) => (L.length && L.every(o => COL.test(arN(o))) ? 'شو اللون' : L.some(o => COL.test(arN(o))) ? 'شو اللون والقياس' : 'شو القياس');
const optShort = (o) => String(o || '').replace(/^\s*(ال)?قياس\s*:?\s*/, '');
const way = (d) => (d.method === 'door' || /يلا/.test(d.carrier || '') ? 'لباب البيت مع يلا غو' : 'مع ' + String(d.carrier || 'شركة الشحن').replace(/^شركة\s+/, '').replace(/\s+للشحن$/, ''));
export function summary(o, syp, girl = false) {
  const d = o.delivery || {}, L = ['🧾 *ملخص طلبك*'];
  for (const i of o.items) L.push(`• ${i.name}${i.opt ? ` (${i.opt})` : ''} × ${i.qty} = ${usd(i.price * i.qty)}`);
  if (o.discount && o.discount.amount) L.push(`الحسم: −${usd(o.discount.amount)}`);
  if (o.bundle && o.bundle.amount) L.push(`${o.bundle.name || 'عرض'}: −${usd(o.bundle.amount)}`);
  const where = d.branch || (d.yg && d.yg.area) || o.customer.center || o.customer.address || '';
  L.push(`التوصيل: ${way(d)}${where ? ` (${where})` : ''}: ${d.fee === null || d.fee === undefined ? d.feeText || 'الأجرة منأكدها معك' : d.fee ? usd(d.fee) : 'مجاني'}`);
  L.push(`*المجموع: ${usd(o.total)}*${syp ? ` (${num(syp)} ل.س)` : ''}${d.fee === null || d.fee === undefined ? ' + أجرة التوصيل' : ''}`);
  L.push(`الدفع: ${isDam(o.customer.governorate) || /دمشق/.test(o.customer.governorate) ? 'عند الاستلام' : (o.payment && o.payment.name) || 'شام كاش قبل الشحن'}`);
  L.push(`الاسم: ${o.customer.name}، ${o.customer.governorate}`);
  // توصيل لباب البيت: العنوان يلي رح يروحلو المندوب، وإذا كتب المنطقة بس منطلب منو علامة قريبة (مو شرط)
  const door = d.method === 'door' || /يلا/.test(d.carrier || ''), addr = String(o.customer.address || '').trim(), short = !addr || arN(addr) === arN((d.yg && d.yg.area) || '') || arN(addr).split(' ').length < 2;
  if (door && addr && !short) L.push(`العنوان: ${addr}`);
  if (o.customer.notes) L.push(`ملاحظة: ${o.customer.notes}`);
  return L.join('\n') + `\n\n${g(girl, 'إذا كلو تمام اكتبلي *أكّد* وبينزل طلبك، وإذا بدك تغيّر شي قلّي.', 'إذا كلو تمام اكتبيلي *أكّد* وبينزل طلبك، وإذا بدك تغيري شي قوليلي.')}${door && short ? `\n📍 ${g(girl, 'وإذا فيك اكتبلي', 'وإذا فيكي اكتبيلي')} أقرب علامة لبيتك (شارع، مدرسة…) ليوصلك المندوب أسرع.` : ''}`;
}
export function placed(o, syp, girl = false) {
  const dam = /دمشق/.test(o.customer.governorate), fee = (o.delivery || {}).fee;
  return `✅ *نزل طلبك*، ورقمو *${o.id}*\nالمجموع ${usd(o.total)}${syp ? ` (${num(syp)} ل.س)` : ''}${fee === null || fee === undefined ? ' + أجرة التوصيل' : ''}. `
    + (dam ? 'الدفع عند الاستلام.' : 'منبعتلك رقم حساب شام كاش هون، وأول ما يوصل المبلغ منشحن طلبك.')
    + `\n${timeText(dam ? 'دمشق' : o.customer.governorate)}\nشكراً إلك 🙏`;
}

export function askFor(P, r, girl) {
  const it = P.items.find(i => i.name === r.item) || P.items[0] || {};
  if (r.need === 'governorate') return P.governorate && r.govs ? `التوصيل لـ${P.governorate} مو متوفر هلق 🙏 عنا توصيل لـ: ${r.govs.join('، ')}.` : `لوين التوصيل؟ ${g(girl, 'اكتبلي', 'اكتبيلي')} المحافظة والمنطقة.`;
  if (r.need === 'address') return r.type === 'branch' && r.branches?.length ? `لأي فرع منبعتلك الطلب بـ${P.governorate}؟\n${r.branches.map(b => '• ' + b.replace(/^فرع /, '')).join('\n')}` : r.type === 'branch' ? `${g(girl, 'اكتبلي', 'اكتبيلي')} المدينة أو المنطقة بالزبط بـ${P.governorate}.` : `${g(girl, 'اكتبلي', 'اكتبيلي')} المنطقة بالزبط (متل: المزة، جرمانا، قدسيا) لنحسبلك أجرة التوصيل.`;
  if (r.need === 'name') return P.name ? `بدنا الاسم الثلاثي لو سمحت${g(girl, '', 'ي')} (الاسم واسم الأب والعيلة).` : `شو الاسم الثلاثي لنكتبو عالطلب؟ (الاسم واسم الأب والعيلة)`;
  if (r.need === 'opt') { const L = optList(r.options); return `${optAsk(L)} يلي بدك ياه لـ*${it.name || r.item}*؟\nالموجود: ${L.join('، ')}`; }
  if (r.need === 'phone') return `${g(girl, 'اكتبلي', 'اكتبيلي')} رقم موبايلك لننزل الطلب عليه.`;
  if (r.need === 'stock') return `*${r.item}* خلص هلق 🙏 بدك شوفلك شي قريب منو؟`;
  return `أي منتج بدك تطلب${g(girl, '', 'ي')}؟ ${g(girl, 'رد على صورتو أو ابعتلي اسمو', 'ردي على صورتو أو ابعتيلي اسمو')} 🙏`;
}

const NAMEBAD = /( |^)(بدي|شو|كم|قديش|كيف|وين|ليش|لا|اي|تمام|طلب|توصيل|سعر|قياس|لون|حلب|حمص|دمشق|الشام|مرحبا|شكرا|عند|من|على|عندكن|هلق|بس|موظف|مدير)( |$)/;
export const nameWord = (t) => !NAMEBAD.test(arN(t));
export function nameFrom(text) {
  const t = String(text || '').replace(/^\s*(أنا اسمي|انا اسمي|اسمي|الاسم الثلاثي|الاسم|أنا|انا|باسم)\s*:?\s*/, '').replace(/[.،,!]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/[؟?\d]/.test(t) || !/^[\p{L}\s'-]+$/u.test(t) || NAMEBAD.test(arN(t))) return '';
  const w = t.split(' '); return w.length >= 2 && w.length <= 6 ? w.slice(0, 5).join(' ') : '';
}
const SZ = { سمول: 's', صغير: 's', ميديوم: 'm', وسط: 'm', لارج: 'l', كبير: 'l', 'اكس لارج': 'xl', 'دبل اكس لارج': 'xxl', 'اكس اكس لارج': 'xxl' };
export function optFrom(text, options) {
  let t = ' ' + arN(text) + ' '; for (const [k, v] of Object.entries(SZ).sort((a, b) => b[0].length - a[0].length)) t = t.replace(` ${k} `, ` ${v} `);
  const hit = (options || []).filter(o => { const k = arN(optShort(o)).replace(/ ?(oz|اونصه|اونص)$/, ''); return k && t.includes(` ${k} `) || t.includes(` ${k}oz `); });
  return hit.length === 1 ? hit[0] : '';
}
const NOTADDR = /( |^)(قديش|كم|شو|كيف|ايمت|امتي|متي|ليش|هل|عندكن|عندكم|سعر|سعرو|لون|قياس|بدي|بدنا|غير|غيرها|صور|صوره|شكرا|مرحبا|طيب|تمام|اي|لا|موظف|مدير|الدفع|التوصيل|تبديل)( |$)/;
const ANY = /(ما بعرف|مابعرف|اي فرع|اي واحد|عادي|مو مهم|ما بتفرق|ما بيفرق|اختارو|اختار|اقرب|انتو حددو|لا فرق)/;

// جواب الزبون عن السؤال يلي سألناه. strict = بس إذا رسالتو كلها هي الجواب (قبل الذكاء)، وإلا منطلّع منها يلي منقدر عليه (بعد الذكاء)
export function fillFrom(P, text, strict) {
  const t = arN(text), w = t ? t.split(' ').length : 0; if (!t) return false;
  const q0 = /[؟?]/.test(text);
  if (P.need === 'governorate') { const G = govOf(text, { answer: true }); if (!G || (strict && (w > 5 || q0))) return false; P.governorate = G.gov === 'ريف دمشق' ? 'دمشق وريفها' : G.gov; if (G.area) P.address = P.address || G.area; else if (strict && w >= 2 && w <= 5) { const rest = t.split(' ').filter(x => !arN(G.gov).includes(x.replace(/^(ب|ل|من|ال)/, '')) && !/^(من|انا|محافظه|ب|ساكن|ساكنه|مدينه)$/.test(x)).join(' '); if (rest.length > 2) P.address = P.address || rest; } return true; }
  if (P.need === 'address') {
    const G = govOf(text); if (G && govLabel(G.gov) !== govLabel(P.governorate) && !(isDam(G.gov) && /دمشق/.test(P.governorate))) { P.governorate = isDam(G.gov) ? 'دمشق وريفها' : G.gov; P.address = G.area || ''; return true; }
    if (ANY.test(t) && w <= 6) { P.any = 1; return true; }
    const b = (P.branches || []).find(x => { const k = arN(x).replace(/^فرع /, '').replace(/^ال/, ''); return k.length > 2 && t.includes(k); }); if (b) { P.address = b; return true; }
    if (strict && w <= 6 && !q0 && !NOTADDR.test(t) && !koTypes(text).types.length) { P.address = String(text).trim().slice(0, 120); return true; }
    return false;
  }
  if (P.need === 'name') { const nm = nameFrom(text); if (!nm) return false; P.name = nm; return true; }
  if (P.need === 'opt') { const o = optFrom(text, P.options); if (!o || (strict && w > 5)) return false; const it = P.items.find(i => i.name === P.needItem) || P.items.find(i => !i.opt) || P.items[0]; if (it) it.opt = o; return true; }
  if (P.need === 'phone') { const d = String(text).replace(/[٠-٩]/g, x => '٠١٢٣٤٥٦٧٨٩'.indexOf(x)).replace(/\D/g, ''); if (d.length < 9 || d.length > 15) return false; P.phone = d; return true; }
  return false;
}
// الزبون سأل شي تاني والطلب لسا ناطر: جملة تذكير
export const nagText = (P, girl = false) => (P.quoted ? g(girl, `طلبك (${usd(P.quoted.total)}) ناطر تأكيدك، اكتبلي *أكّد* لنزلو.`, `طلبك (${usd(P.quoted.total)}) ناطر تأكيدك، اكتبيلي *أكّد* لنزلو.`)
  : { governorate: 'ولنكمل طلبك: لوين التوصيل؟', address: 'ولنكمل طلبك: لأي منطقة أو فرع؟', name: 'ولنكمل طلبك: شو الاسم الثلاثي؟', opt: 'ولنكمل طلبك: شو القياس؟', phone: 'ولنكمل طلبك: شو رقم موبايلك؟' }[P.need] || '');
// ملاحظة للذكاء عن الطلب يلي عم يتجهّز
export function orderNote(P) {
  return `\n\n## طلب عم يتجهّز لهالزبون\n${P.items.map(i => `- ${i.name}${i.opt ? ` (${i.opt})` : ''} × ${i.qty}`).join('\n')}\nالمحافظة: ${P.governorate || '؟'}، المنطقة أو الفرع: ${P.address || '؟'}، الاسم: ${P.name || '؟'}\n${P.quoted ? `الملخص انبعت لو (المجموع ${usd(P.quoted.total)}) وناطر يكتب «أكّد».` : `ناطرين منو: ${{ governorate: 'المحافظة', address: 'المنطقة أو الفرع', name: 'الاسم الثلاثي', opt: 'القياس', phone: 'رقم الموبايل' }[P.need] || 'معلومة'}.`}\nإذا بدو يغيّر شي (منتج، عدد، قياس، محافظة، اسم) أو جاوب عن شي ناقص: رجّع order كامل بكل المعلومات بعد التعديل. إذا سأل سؤال بس: جاوبو و order = null.`;
}

// دمج يلي رجّعو الذكاء (order) مع الطلب المحفوظ. find(i) = المنتج الحقيقي، أو null
export function mergeDraft(P, d, ctx) {
  const str = (x) => String(x ?? '').trim();
  const good = (Array.isArray(d.items) ? d.items : []).slice(0, 20).map(i => { const p = ctx.find(i); return p ? { id: p.sku, name: p.name, qty: Math.max(1, Math.min(99, parseInt(i.qty, 10) || 1)), opt: str(i.options || i.opt).slice(0, 60) } : null; }).filter(Boolean);
  if (!good.length && !P) return null;
  P = P || { items: [], at: Date.now() };
  // نفس المنتج: منحدّث العدد والقياس وما منضيّع القياس يلي اختارو قبل
  // «وبدي كمان حبل»: بينضاف عاللي قبلو (الذكاء أوقات بيرجّع الجديد بس)
  const more = P.items.length && / (كمان|زيد|زيدلي|ضيف|ضيفلي|وبدي|معو|معها) /.test(' ' + arN(ctx.text || '') + ' ');
  if (good.length) P.items = [...(more ? P.items.filter(x => !good.some(i => i.id === x.id)) : []), ...good.map(i => { const was = P.items.find(x => x.id === i.id); return { ...i, opt: i.opt || (was ? was.opt : '') }; })];
  const nm = str(d.name || d.customer_name), gv = str(d.governorate), ad = str(d.address);
  if (nm && nm.split(/\s+/).length >= (P.name ? 3 : 1)) P.name = nm.slice(0, 80);
  const one = (x) => (isDam(x) ? 'دمشق وريفها' : x), G = gv ? govOf(gv, { answer: true }) : null;
  if (G && G.gov !== 'برّا سوريا') { const v = one(G.gov); if (P.governorate && P.governorate !== v && !ad) P.address = ''; P.governorate = v; if (G.area && !ad) P.address = P.address || G.area; }
  if (ad && !/^(null|غير محدد|-)$/.test(ad)) { const A = govOf(ad, { answer: true }); if (A && !P.governorate && A.gov !== 'برّا سوريا') P.governorate = one(A.gov); const v = P.governorate || ''; if (arN(ad) !== arN(v) && arN(ad) !== arN(govLabel(v)) && !(A && !A.area && arN(ad) === arN(A.gov))) P.address = ad.slice(0, 200); }
  if (str(d.notes)) P.notes = str(d.notes).slice(0, 300);
  const other = str(d.phone).replace(/\D/g, '');
  if (ctx.phone) { P.phone = ctx.phone; if (other.length >= 9 && other.slice(-9) !== ctx.phone.slice(-9)) P.notes = [P.notes, `رقم تاني للتواصل: ${other}`].filter(Boolean).join(' · ').slice(0, 300); } else if (other.length >= 9) P.phone = other;
  P.any = ad ? 0 : P.any;
  return P;
}
export const damGov = (gov) => (isDam(gov) ? 'دمشق وريفها' : gov);
