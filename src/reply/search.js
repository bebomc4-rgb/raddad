// search.js — «شو بدو الزبون؟» من كلامو العادي لمنتجات الموقع (25/12/2026، رقم 6 بصفحة «اختار شو نصلّح»)
// قبل كان البحث بالكلمة: «سعر كفوف الملاكمة» يجيب كفوف حارس مرمى (الاسم فيه «كفوف»)، لأن كفوف الملاكمة بالموقع اسمها «قفاز ملاكمة».
// هلق: منعرف النوع أول شي (قفاز ملاكمة / كف جيم / كف حارس / MMA…) من الكلمة والسياق، وبعدين الماركة واللون والقياس جوّا هالنوع بس.
// بلا أي مكتبة ولا ملفات: بيتجرّب لحالو (tools/test-search.mjs).
export const arN = (t) => String(t || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();

const PRE = '(?:و|ف)?(?:ال|بال|لل|ب|ل|ك)?', SUF = '(?:ي|ك|و|ه|ها|نا|كن|كم|ين)?', RX = new Map();
// كلمة كاملة مع أحرف الوصل الشائعة: «للملاكمة»، «بالجيم»، «كفوفك»
const rx = (words) => { let r = RX.get(words); if (!r) RX.set(words, r = new RegExp(`(?:^|\\s)${PRE}(?:${words})${SUF}(?=\\s|$)`)); return r; };
const has = (t, words) => rx(words).test(t);
const inC = (c) => (p) => p._c.includes(c);
const inN = (re) => (p) => re.test(p._n);
const or = (...f) => (p) => f.some(x => x(p));
// القسم واسم المنتج سوا: بقسم «كفوف جيم» في كمان «مانع انزلاق»، وبقسم القصبات مشدات كاحل، فكان «من كم لكم» يطلع غلط (26/12/2026)
const inB = (c, re) => (p) => p._c.includes(c) && re.test(p._n);

const GLOVE = 'كف|كفه|كفوف|كفوفه|كلفوف|قفاز|قفازه|قفازات|جوانتي|جوانتيات|جونتي|غلوفز|كلوفز|غلافز|gloves|glove';
const BALL = 'طابه|طابات|طبه|كره|كوره|كرات|ball|balls';
const FOOT = 'قدم|القدم|فوتبول|فوتبال|فطبول|فوطبول|football|soccer|فيفا';
const KEEPER = 'حارس|حراسه|حراس|مرمي|مرما|غول|غولر|جول|كول|كيبر|goalkeeper|keeper';
const GYM = 'جيم|الجيم|نادي|حديد|اثقال|كمال اجسام|فتنس|لياقه|gym|fitness|رفع';
const MMA = 'mma|ام ام اي|قتال مختلط|مختلط|ufc|يو اف سي|غرابلينغ|grappling';
const BOX = 'ملاكمه|ملاكمي|ملاكم|بوكس|بوكسنغ|بوكسينغ|بوكسنج|بوكسينج|boxing|كيك|كيك بوكسينغ|كيك بوكسنغ|مواي|مواي تاي|muay|اونص|اونصه|oz|نزال|سبارينغ|فايت';

const SHIN = inB('واقيه قصبه', /قصبه|ساق/);
// كل نوع: [مفتاح، اسم للزبون، كلمات، أي منتج من هالنوع، شرط إضافي عالنص]
const TYPES = [
  ['wrap', 'باندج', 'باندج|باندجات|بانديج|بندج|لفافه|لفافات|رابر|رابرز|راب|رابز|ورابس|wrap|wraps', inC('باندج')],
  ['bag', 'أكياس ملاكمة', 'كيس|اكياس|دبل باغ|باغ|punching bag|bag', inN(/كيس ملاكمه|دبل باغ/)],
  ['short', 'شورتات', 'شورت|شورتات|شورتي|شورط|شورطات|short|shorts', inN(/شورت/)],
  ['head', 'واقيات راس', 'خوذه|خوذ|هيلميت|كاسك|هيد غارد|helmet|headgear', inC('واقيه راس')],
  ['tooth', 'واقيات أسنان', 'اسنان|سنان|سنانات|ماوث|ماوث غارد|mouthguard|mouth guard|mouthpiece', inC('واقيه اسنان')],
  ['shin', 'واقيات قصبة', 'قصبه|قصبات|شن|شين غارد|shin|shin guard|shin guards|واقي ساق|واقيه ساق|سيقان', SHIN],
  ['groin', 'واقي حوض', 'مقتل|محاشم|حوض|groin', inN(/مقتل|حوض/)],
  ['jump', 'حبال قفز', 'حبل|حبال|حبله|jump rope|skipping', inC('حبل قفز'), (t) => !has(t, 'trx|تي ار اكس|صاندو|ساندو')],
  ['trx', 'حبل TRX', 'trx|تي ار اكس', inN(/trx/)],
  ['band', 'مطاط مقاومة', 'مطاط|مطاطات|لستك|لاستيك|استيك|باند|بندات|ريزستنس|resistance|resistance band|resistance bands', inB('مطاط مقاومه', /مطاط/)],
  ['strap', 'سترابس', 'ستراب|سترابس|سترابات|strap|straps|هوك', inC('سترابس')],
  ['shaker', 'شيكرات', 'شيكر|شيكرات|شاكر|shaker', inN(/شيكر|خلاط بروتين/)],
  ['bottle', 'مطرات', 'مطره|مطرات|قنينه|قناني|قنينة مي|بوتل|bottle', inN(/مطره/)],
  ['grip', 'هاند غريب', 'هاند غريب|هاند غريبر|غريب|غريبر|hand grip|handgrip|تقويه القبضه|تقويه الساعد|ساعد', or(inC('هاند غريب'), inN(/ساعد|هاند غريب/))],
  ['mitt', 'ميتس وتيكت للمدرب', 'ميتس|ميتسات|ميت|بادات|باد مدرب|تيكت|تارغت|pads|mitts|focus mitts', or(inC('ادوات مدرب'), inN(/تيكت|ميتس/))],
  ['tennis', 'مضارب وكرات تنس', 'مضرب|مضارب|راكيت|تنس|بينغ|بونغ|بينج|بونج|ريشه طايره|بادمنتون|racket|tennis', or(inC('ادوات كره المضرب'), inN(/كرات تنس/))],
  ['swim', 'أدوات سباحة', 'سباحه|مسبح|نظارات سباحه|نظارات|نظاره|goggles|swim|swimming', inC('ادوات سباحه')],
  ['skate', 'باتيناج', 'باتيناج|بتيناج|سكيت|سكيتات|تزلج|رولر|skate|skates', inC('ادوات تزلج')],
  ['pullup', 'عقلات', 'عقله|عقلات|بار عقله|pull up bar|pullup', inN(/عقله/)],
  ['rings', 'حلقات جمباز', 'حلقات|رينغز|جمباز|rings', inN(/حلقات/)],
  ['cali', 'أدوات كالستنكس', 'كالستنكس|كالستنيكس|كاليستنكس|calisthenics', inC('ادوات كالستنكس')],
  ['dumbbell', 'دامبلز', 'دامبل|دامبلز|دمبل|دمبلز|دنبل|دمبيل|dumbbell|dumbbells', inN(/دامبل/)],
  ['plate', 'طارات حديد', 'طاره|طارات|ديسك|ديسكات|قرص حديد|اقراص|plates', inN(/طاره/)],
  ['bar', 'بارات حديد', 'بار|بارات|barbell', (p) => /(^|\s)بار\s/.test(p._n) && !/عقله|متوازي/.test(p._n), (t) => !has(t, 'عقله|عقلات|متوازي|كالستنكس')],
  ['weight', 'أوزان', 'اوزان|اثقال|weights', inC('اوزان'), (t) => !has(t, 'حزام|احزمه|قشاط|سترابس|ستراب|عقله|عقلات|حامل|' + GLOVE)],
  ['treadmill', 'أجهزة مشي', 'جهاز مشي|مشايه|سير كهربايي|سير كهربا|تريدميل|treadmill', inN(/مشايه|جهاز مشي|سير كهرباي/)],
  ['bike', 'دراجات', 'دراجه|دراجات|بسكليت|بسكليته|بايك|bike', inN(/دراجه|بسكليت/)],
  ['mat', 'سجادات يوغا', 'سجاده|سجادات|حصيره|فرشه يوغا|مات يوغا|yoga mat', inN(/سجاده|حصيره|فرشه/)],
  ['supp', 'مكملات غذائية', 'كرياتين|مكمل|مكملات|امينو|فيتامين|فيتامينات|حارق دهون|creatine|supplements', inN(/كرياتين|مكمل|امينو|فيتامين/)],
  ['table', 'طاولات بينغ بونغ', 'طاوله|طاولات', inN(/طاوله/)],
  ['antislip', 'مانع انزلاق', 'مانع انزلاق|مانع للانزلاق|ضد الانزلاق|انزلاق', inN(/^مانع انزلاق/), (t) => !has(t, GLOVE)],
  ['tape', 'لاصق رياضي', 'كينزيو|لاصق رياضي|شريط لاصق|tape', inN(/كينزيو|لاصق رياضي|شريط/)],
  ['backpack', 'حقائب', 'حقيبه|حقائب|شنطه|شنته|شنط|شناتي|باك باك|backpack', inN(/حقيبه/)],
  ['shoe', 'أحذية', 'حذاء|احذيه|بوط|بواط|سبادرين|صباط|كوتش|شوز|shoes|shoe', inN(/حذاء/)],
  ['jacket', 'جاكيتات', 'جاكيت|جاكيتات|جاكت|هودي|jacket|hoodie', inN(/جاكيت/)],
  ['tee', 'كنزات تمرين', 'كنزه|كنزات|كنز|تيشرت|تيشيرت|تي شيرت|تيشرتات|بلوزه|بلوز|قميص|t shirt|tshirt|shirt', inN(/كنزه/)],
  ['legging', 'فيزونات', 'فيزون|فيزونات|ليغنغ|ليغينغ|ليجن|ستريتش|كولون|بنطلون|بنطرون|بناطلين|leggings|legging', inN(/فيزون|بنطلون/)],
  ['tank', 'شيالات تمرين', 'شيال|شيالات|حفر|بروتيل|فانيله|tank|tank top', inN(/شيال/)],
  ['gi', 'بدلات', 'بدله|بدلات|كيمونو|kimono', inN(/بدله/)],
  ['set', 'أطقم', 'طقم|اطقم', inN(/طقم/)],
  ['wear', 'ملابس تمرين', 'ملابس|لبس|تياب|ثياب|اواعي|clothes', or(inC('ملابس تمرين'), inC('شورتات'))],
  ['pump', 'منافيخ', 'منفاخ|منافيخ|نفاخ|pump', inN(/منفاخ/)],
  ['protein', 'بروتين', 'بروتين|واي بروتين|whey|protein', inN(/شكله بروتين/), (t) => !has(t, 'شيكر|شيكرات|خلاط|مطره')],
  ['medal', 'ميداليات', 'ميداليه|ميداليات|مداليه|مداليات|medal|medals', inN(/ميداليه/)],
  ['chalk', 'مغنيزيوم', 'مغنيزيوم|مغنيزيا|ماغنيزيوم|طبشور|chalk', inN(/مغنيزيوم/)],
  ['salts', 'أمونيا', 'امونيا|املاح|salts', inN(/امونيا/)],
  ['neck', 'حزام رقبة', 'رقبه', inN(/رقبه/)],
  ['mask', 'أقنعة', 'قناع|اقنعه|ماسك|mask', inN(/قناع/)],
  ['nunchaku', 'نونشاكو', 'نونشاكو|ننشاكو|نانشاكو|nunchaku', inN(/نونشاكو/)],
  ['tactic', 'ألواح خطة', 'لوح خطه|لوح تكتيك|لوح', inN(/لوح خطه/)],
];
const JOINT = [['ركبه|ركب|ركبتي|ركبتو|ركبتين|knee', /ركبه/, 'مشدات ركبة'], ['معصم|معاصم|رسغ|wrist', /معصم/, 'مشدات معصم'], ['كاحل|كواحل|ankle', /كاحل/, 'مشدات كاحل'], ['كوع|اكواع|elbow', /كوع/, 'مشدات وواقيات كوع']];
const BRANDS = { venum: 'فينوم|فنوم|فانوم|venom|venum', hotzo: 'هوتزو|هوتزه|hotzo', fairtex: 'فايرتكس|فيرتكس|fairtex', twins: 'توينز|تونز|twins', everlast: 'ايفرلاست|ايفرلست|افرلاست|everlast', adidas: 'اديداس|اديدس|ادداس|adidas', nike: 'نايك|نايكي|nike', reebok: 'ريبوك|reebok', buka: 'بوكا|buka', reusch: 'ريوش|رويش|reusch', predator: 'بريداتور|بريديتور|predator', taipan: 'تايبان|taipan', kobo: 'كوبو|kobo', sbd: 'اس بي دي|sbd', leone: 'ليون|leone', yokkao: 'يوكاو|yokkao', mute: 'ميوت|mute', gorilla: 'غوريلا|gorilla', dunlop: 'دنلوب|dunlop', rdx: 'ار دي اكس|rdx' };
const COLORS = 'اسود|سودا|احمر|حمرا|ازرق|زرقا|ابيض|بيضا|اخضر|خضرا|اصفر|صفرا|وردي|زهري|رمادي|رصاصي|بني|كحلي|بنفسجي|موف|برتقالي|ذهبي|فضي|سماوي|تركواز|فسفوري|زيتي|خمري|مموه';
const COLOR_ROOT = { سودا: 'اسود', حمرا: 'احمر', زرقا: 'ازرق', بيضا: 'ابيض', خضرا: 'اخضر', صفرا: 'اصفر', وردي: 'زهري', رصاصي: 'رمادي', موف: 'بنفسجي' };
const KIDS = 'ولادي|ولاد|ولد|طفل|اطفال|لابني|ابني|لبنتي|بنتي|صغير|صغار|kids|kid|بيبي';
const EXTRA = 'جلد|طبيعي|قماش|سيليكون|معدن|باكستاني|رباط|اسطواني|احترافي|لامع|مزخرف|مطاطي|كاربون|كربون|شبك|جيلاتين|شامواه|دبل|سكوات|كبير|كبيره|صغير|صغيره|متر|تايكواندو|جودو|جوجيتسو|جوجوتسو|كاراتيه|مواي|تاي|هوك|ثابته|جداريه|مضيئه|كم طويل|بودي|نظارات|نظاره|سداده';

// النص ← أنواع. ask = الزبون ما حدّد (كفوف شو؟)، none = طلب شي ما منبيعو (بوط فوتبول، كرة طايرة)
export function koTypes(text) {
  const t = ' ' + arN(text) + ' ', out = [], push = (k, label, test, x = {}) => { if (!out.some(o => o.k === k)) out.push({ k, label, test, ...x }); };
  let ask = null;
  // «كفوف تنظيف»، «خوذة دراجة»: مو أدوات رياضية من عنا
  if (has(t, GLOVE) && has(t, 'تنظيف|جلي|شتوي|شتويه|صوف|طبي|طبيه|موتور|سباكه')) return { types: [{ k: 'noglove', label: 'هالنوع من الكفوف', test: () => false, none: 1 }], ask: null, none: true };
  if (has(t, 'خوذه|خوذ|كاسك|helmet') && has(t, 'دراجه|بسكليت|موتور|موتسيكل')) return { types: [{ k: 'nohelmet', label: 'خوذ دراجات', test: () => false, none: 1 }], ask: null, none: true };
  const glove = has(t, GLOVE), keeper = has(t, KEEPER), ball = has(t, BALL), foot = has(t, FOOT);
  if (glove) {
    const box = has(t, BOX), mma = has(t, MMA), gym = has(t, GYM);
    if (keeper || (foot && !box && !gym && !mma)) push('keeper', 'كفوف حراسة مرمى', inN(/(كف|كفوف) (حراسه|حارس)/));
    if (mma) push('mmaglove', 'قفازات MMA', inC('قفاز mma'));
    const two = gym && box && !mma && (t.match(new RegExp(`(?<=\\s)${PRE}(?:${GLOVE})(?=\\s)`, 'g')) || []).length > 1; // «كفوف جيم وكفوف ملاكمة»: نوعين
    if ((gym && !box && !mma) || two) push('gymglove', 'كفوف جيم', inB('كفوف جيم', /(^|\s)(كف|كفوف|قفاز|قفازات)(\s|$)/));
    if (box && !mma) push('boxglove', 'قفازات ملاكمة', inC('قفازات ملاكمه'));
    if (!out.length) { push('boxglove', 'قفازات ملاكمة', inC('قفازات ملاكمه')); ask = 'كفوف لشو: ملاكمة، ولا جيم، ولا MMA، ولا حارس مرمى'; }
  }
  const nets = has(t, 'مضرب|مضارب|تنس|بينغ|بونغ|بينج|بونج');
  if (ball && !(glove && (keeper || foot)) && !nets) {
    const bas = has(t, 'سله|باسكت|باسكيت|basket|basketball');
    if (bas) push('basket', 'كرات سلة', inN(/^كره سله/));
    if (foot) push('soccer', 'كرات قدم', inN(/^كره قدم/));
    if (bas || foot) { /* وحدة منهن أو التنتين */ }
    else if (has(t, 'طايره|طائره|فولي|volleyball|يد')) push('novolley', 'كرة طائرة', () => false, { none: 1 });
    else if (has(t, 'توازن|بوسو|بيلاتس|يوغا|مرتده|تاهيل')) push('gymball', 'كرات توازن وتمرين', inN(/كره (توازن|تمرين)/));
    else if (has(t, 'تركيز|رد الفعل|ريفلكس|reflex')) push('reflex', 'كرات تركيز', inN(/تركيز|رد الفعل/));
    else if (has(t, 'طابه|طابات|طبه|كره|كوره|ball')) { push('soccer', 'كرات قدم', inN(/^كره قدم/)); push('basket', 'كرات سلة', inN(/^كره سله/)); ask = 'كرة قدم ولا كرة سلة'; }
  }
  const guard = has(t, 'واقي|واقيه|واقيات|حمايه|حاميه');
  if (guard && has(t, 'راس|الراس|head')) push('head', 'واقيات راس', inC('واقيه راس'));
  if (guard && has(t, 'بطن|صدر')) push('belly', 'واقي بطن', inN(/واقي (البطن|بطن)/));
  if (guard && has(t, 'رجل|ساق|رجلين')) push('shin', 'واقيات قصبة', SHIN);
  const belt = has(t, 'حزام|احزمه|حزامات|قشاط|belt');
  if (belt) {
    if (has(t, 'رقبه')) push('neck', 'حزام رقبة', inN(/رقبه/));
    else if (has(t, 'تايكواندو|كاراتيه|كراتيه|جودو|جوجيتسو|جوجوتسو') || (has(t, COLORS) && !has(t, 'ظهر|ضهر|خصر|رفع|حديد|' + GYM))) push('rank', 'أحزمة ألعاب قتالية', inC('احزمه'));
    else if (has(t, 'ظهر|ضهر|خصر|رفع|اوزان|' + GYM)) push('backbelt', 'أحزمة ظهر ورفع', or(inC('حزام ظهر'), inN(/حزام رفع/)));
    else { push('backbelt', 'أحزمة ظهر ورفع', or(inC('حزام ظهر'), inN(/حزام رفع/))); push('rank', 'أحزمة ألعاب قتالية', inC('احزمه')); ask = 'حزام ظهر للحديد ولا حزام تايكواندو/جودو'; }
  }
  for (const [k, label, words, test, cond] of TYPES) {
    if (!has(t, words) || (cond && !cond(t))) continue;
    if (k === 'neck' && (belt || !has(t, 'حزام|تمرين|عضلات|جهاز'))) continue;
    if (k === 'mask' && has(t, 'وجه|كمامه')) continue;
    if (k === 'jump' && has(t, 'عقله|صاندو')) continue;
    if (k === 'bag' && glove && !has(t, 'كيس ملاكمه|كيس بوكس|كيس البوكس|كيس الملاكمه')) continue; // «كفوف للكيس» = كفوف
    if (k === 'shoe' && foot) { push('noshoe', 'أحذية كرة قدم', () => false, { none: 1 }); continue; }
    if (k === 'band' && has(t, 'باندج')) continue;
    if (k === 'grip' && has(t, 'مجموعه') === false && has(t, 'ساعد') && !has(t, 'تقويه|جهاز|تمرين|هاند|غريب')) continue;
    if (k === 'wear' && out.length) continue;
    if (k === 'gi' && has(t, 'رياضيه|رياضه|تمرين|نادي') && !has(t, 'تايكواندو|كاراتيه|كراتيه|جودو|جوجيتسو|جوجوتسو|كيمونو')) { push('wear', 'ملابس تمرين', or(inC('ملابس تمرين'), inC('شورتات'))); continue; } // «بدلة رياضية» مو بدلة جودو
    if (k === 'bike' && out.length) continue;
    push(k, label, test);
  }
  for (const [words, re, label] of JOINT) if (has(t, words) && !out.some(o => ['shin', 'head'].includes(o.k))) push('joint:' + label, label, (p) => re.test(p._n) && /مشد|واقي|رباط|حزام كاحل/.test(p._n));
  if (!out.length && has(t, 'ظهر|ضهر|ظهري|ضهري') && !has(t, 'شنطه|حقيبه')) push('backbelt', 'أحزمة ظهر ورفع', or(inC('حزام ظهر'), inN(/حزام رفع/)));
  // «ابني بدو يبلّش ملاكمة، شو بيلزمو؟»: عدة البداية
  if (!out.length && has(t, 'ملاكمه|بوكس|بوكسينغ|كيك بوكسينغ|مواي تاي') && has(t, 'بيلزم|بيلزمني|بيلزمو|بيلزمها|لازم|لازمني|يلعب|العب|بيلعب|بتلعب|بلش|ابلش|يبلش|مبتدي|بدايه|عده|معدات|غراض|ادوات|هديه|هدايا|بيحب|بتحب|بحب')) { push('boxglove', 'قفازات ملاكمة', inC('قفازات ملاكمه')); push('wrap', 'باندج', inC('باندج')); push('tooth', 'واقيات أسنان', inC('واقيه اسنان')); }
  if (out.some(o => o.none) && out.some(o => /^joint|shin|head|tooth/.test(o.k))) out.splice(0, out.length, ...out.filter(o => !o.none)); // «واقي ركبة للكرة الطايرة»
  if (guard && !out.length) { push('head', 'واقيات راس', inC('واقيه راس')); push('tooth', 'واقيات أسنان', inC('واقيه اسنان')); push('shin', 'واقيات قصبة', SHIN); ask = 'واقية لشو: راس، ولا أسنان، ولا قصبة'; }
  return { types: out, ask, none: out.length > 0 && out.every(o => o.none) };
}
// ميزانية الزبون: «بحدود 20 دولار»، «معي 3000 ليرة»
export function budgetOf(text) {
  const t = String(text || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/(\d),(?=\d{3})/g, '$1');
  const u = t.match(/(\d{1,4}(?:\.\d+)?)\s*(?:\$|دولار|usd)/i) || t.match(/\$\s*(\d{1,4}(?:\.\d+)?)/); if (u && +u[1] > 1) return { n: +u[1], syp: false };
  const s = t.match(/(\d{1,7})\s*(ألف|الف|آلاف|الاف)?\s*(?:ليرة|ليره|ل\.?\s?س)/) || t.match(/(\d{1,3})\s*(ألف|الف|آلاف|الاف)(?![\u0621-\u064A])/); if (s && +s[1] * (s[2] ? 1000 : 1) >= 300) return { n: +s[1] * (s[2] ? 1000 : 1), syp: true };
  return null;
}
// الماركة واللون والقياس والعمر… (كل واحد لازم ينلاقى بالمنتج نفسو)
export function koRefine(text) {
  const t = ' ' + arN(text) + ' ', R = [];
  for (const [b, w] of Object.entries(BRANDS)) if (has(t, w)) R.push({ w: b, test: (p) => p._n.includes(b) || (b === 'venum' && /فينوم/.test(p._n)) || (b === 'fairtex' && /فايرتكس/.test(p._n)) || (b === 'everlast' && /ايفرلاست/.test(p._n)) || (b === 'predator' && /بريداتور/.test(p._n)) });
  for (const m of t.matchAll(new RegExp(`(?<=\\s)(?:ال|بال|ب|لون )?(${COLORS})(?=\\s)`, 'g'))) { const c = COLOR_ROOT[m[1]] || m[1]; if (!R.some(r => r.w === c)) R.push({ w: c, color: 1, test: (p) => p._n.includes(c) || p._o.includes(c) || (c === 'زهري' && /وردي|pink|فوشي/.test(p._n)) }); }
  const oz = t.match(/(?:^|\s)(\d{1,2})\s*(?:oz|اونص|اونصه|اونز)(?=\s)/); if (oz) R.push({ w: oz[1] + 'oz', size: 1, test: (p) => new RegExp(`(^|\\s)${oz[1]}\\s*(oz|اونص|اونصه)?(\\s|$)`).test(p._o + ' ' + p._n) });
  const kg = t.match(/(?:^|\s)(\d{1,3}(?:\.\d)?)\s*(?:كيلو|كغ|kg)(?=\s)/); if (kg && !/(وزني|وزنو|وزنه|وزنها|وزن ابني)/.test(t)) R.push({ w: kg[1] + ' كيلو', size: 1, soft: 1, test: (p) => new RegExp(`(^|\\s)${kg[1].replace('.', ' ')}\\s*(كيلو|كغ|kg)`).test(p._n) });
  for (const c of ['ريال مدريد', 'الريال', 'برشلونه', 'ليفربول', 'مانشستر', 'باريس', 'ميسي', 'رونالدو', 'منتخب', 'يوفنتوس', 'ميلان']) if (has(t, c.replace(/^ال/, ''))) { R.push({ w: c, test: (p) => p._n.includes(c) }); break; }
  const money = budgetOf(text); if (money) R.push({ w: `بحدود ${money.n}${money.syp ? ' ل.س' : '$'}`, soft: 1, budget: 1, test: (p) => (money.syp ? Number(p.price_syp) || 1e12 : Number(p.price_usd)) <= money.n * 1.05 });
  const age = t.match(/ (?:عمرو|عمره|عمرها|عمر) (\d{1,2}) /) || t.match(/ (\d{1,2}) (?:سنين|سنوات|سنه) /);
  if (has(t, KIDS) || (age && +age[1] >= 3 && +age[1] <= 12)) R.push({ w: 'ولادي', soft: 1, test: (p) => /ولادي|(^|\s)(4|6)\s*oz/.test(p._n + ' ' + p._o) });
  for (const m of t.matchAll(new RegExp(`(?<=\\s)(?:ال)?(${EXTRA})(?=\\s)`, 'g'))) if (!R.some(r => r.w === m[1])) R.push({ w: m[1], soft: 1, test: (p) => p._n.includes(m[1].replace(/ه$/, '')) || p._d.includes(m[1]) });
  return R;
}
const shuffle = (L, rnd) => { for (let i = L.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [L[i], L[j]] = [L[j], L[i]]; } return L; };
// list: منتجات فيها _n _c _o _d (مطبّعة). بيرجّع null إذا ما انعرف النوع (منرجع للبحث بالكلمات)
export function koFind(list, text, rnd = Math.random) {
  const I = koTypes(text); if (!I.types.length) return null;
  const R = koRefine(text), inStock = list.filter(p => p.in_stock), price = (p) => Number(p.price_usd) || 0;
  const groups = I.types.map(ty => {
    const all = inStock.filter(ty.test), out = list.filter(p => !p.in_stock && ty.test(p));
    const use = R.filter(r => !r.soft || all.some(r.test));                       // «جلد» مثلاً: بتنحسب بس إذا في هيك شي بهالنوع
    const hit = all.filter(p => use.every(r => r.test(p)));
    const rest = all.filter(p => !hit.includes(p)).map(p => [use.filter(r => r.test(p)).length, p]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
    const pr = all.map(price).filter(Boolean), hp = hit.map(price).filter(Boolean);
    return { k: ty.k, label: ty.label, none: !!ty.none, total: all.length, soldOut: out.length, hit: shuffle([...hit], rnd), rest, want: use.map(r => r.w), miss: use.filter(r => !all.some(r.test)).map(r => r.w),
      min: pr.length ? Math.min(...pr) : 0, max: pr.length ? Math.max(...pr) : 0, hmin: hp.length ? Math.min(...hp) : 0, hmax: hp.length ? Math.max(...hp) : 0 };
  });
  // ماركة محددة ولقيناها: ما في داعي نسأل «لشو؟»
  const ask = I.ask && groups.length === 1 && groups[0].hit.length && R.some(r => BRANDS[r.w]) ? null : I.ask;
  return { groups, ask, none: I.none };
}
// ملاحظة للذكاء: شو طلب الزبون بالزبط، وكم موديل عنا، والأسعار الحقيقية
export function koFindNote(F) {
  if (!F) return '';
  const L = [], usd = (n) => (Math.round(n * 100) / 100) + '$';
  for (const g of F.groups) {
    if (g.none || (!g.total && !g.soldOut)) { L.push(`- «${g.label}»: ما منبيعها. قول هيك بلطف، وما تعرض شي ما إلو علاقة.`); continue; }
    if (!g.total) { L.push(`- «${g.label}»: كلها خالصة هلق. قول إنها خالصة وممكن ترجع، وما تقول إنو ما منبيعها.`); continue; }
    const many = g.want.length && g.hit.length ? g.hit.length : g.total, a = g.want.length && g.hit.length ? g.hmin : g.min, b = g.want.length && g.hit.length ? g.hmax : g.max;
    L.push(`- الزبون بدو: «${g.label}»${g.want.length ? ` (${g.want.join('، ')})` : ''}. المتوفر عنا هلق: ${many} موديل، ${a === b ? `السعر ${usd(a)}` : `الأسعار من ${usd(a)} لـ ${usd(b)}`}. إذا سأل عن السعر أو «من كم لكم» قول هالأرقام بالزبط، وممنوع أي رقم غيرهن. وما تقول إنها مو متوفرة.`);
    if (g.want.length && !g.hit.length) L.push(`  - ما في موديل فيه كل يلي طلبو (${g.want.join('، ')}) مكتوب باسمو. اعرض أقرب شي من القائمة وقول إنو أقرب شي، وما تقول إنو نفس المطلوب.`);
  }
  if (F.ask) L.push(`- الزبون ما حدّد. اسألو بنفس الرد سؤال قصير: ${F.ask}؟`);
  return L.join('\n');
}
