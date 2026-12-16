// ko-cashier.js — كاشير متجر KO SPORT بالكاميرا (صاحب المتجر 13/12/2026)
// «صوّر صورة المنتج واكتب كم وحدة بعنا… مخزون جديد… جرد… وصورة جماعية: هاد انباع منو 10 وهاد 5 وهاد 1»
// - التعرّف هون، بمفاتيح Gemini المجانية بس (صفحة العقول، ما في مدفوع):
//   1) Gemini بيشوف الصورة كلها مع أسماء كل المنتجات: وين كل منتج بالصورة (box_2d)، قسمو، وأقرب الأسماء.
//   2) لكل منتج: منقص صورتو ومنعرضها على Gemini مع لوحات صور منتجات المتجر (كل صورة عليها رقم) من نفس القسم،
//      ومع الصور يلي صوّرها صاحب المتجر قبل وأكّدها (refs: كل تأكيد بيعلّم البوت)، فبيختار الأقرب بالشكل واللون والماركة.
// - المخزون والسجل بالموقع (/api/cashier/bot-*، طلبات موقّعة بمفتاح البوت). الموقع هو يلي بيعرف الكميات.
// - الواتساب: صاحب المتجر بيبعت لرقم البوت صورة + «بيع 2» / «وصل 20» / «جرد 5» (أو «جرد خالصة»)، أو صورة جماعية
//   + «بيع من اليمين 10، 5، 1». البوت بيرد بشو عرف، وصاحب المتجر بيكتب «تم» (أو بيصحّح)، و«تراجع» لحد ساعة بعدها.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './config.js';
import { resolveAI, parseJSON, gemWhy, gemMark, gemBlocked } from './ai.js';
import { getTenant } from './tenants.js';
import { KO_STORE, KO_TENANT_ID } from './ko-catalog.js';
import { botSignStr } from './otp.js';
import { productsOwner } from './wa-products.js';

const DIR = path.join(DATA_DIR, 'cashier'), TH = path.join(DIR, 'th'), REFS = path.join(DIR, 'refs');
for (const d of [DIR, TH, REFS]) { try { fs.mkdirSync(d, { recursive: true }); } catch {} }
const REFS_FILE = path.join(DIR, 'refs.json');
let refs = {}; try { refs = JSON.parse(fs.readFileSync(REFS_FILE, 'utf8')) || {}; } catch {}
let refsT = null;
function saveRefs() { clearTimeout(refsT); refsT = setTimeout(() => { try { fs.writeFileSync(REFS_FILE + '.tmp', JSON.stringify(refs)); fs.renameSync(REFS_FILE + '.tmp', REFS_FILE); } catch (e) { console.error('[cashier] refs file', e.message); } }, 1000); }
const sharp = async () => (await import('sharp')).default;
const ORIGINS = [...new Set([KO_STORE, 'https://ko-sport.online'])];
const IMG_HOST = 'https://ko-sport.online'; // الصور من العنوان الأساسي (ko-sport.pages.dev بيحوّل الصور لهون)
const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const digitsAr = (s) => String(s || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const arN = (t) => digitsAr(t).toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// ===== منتجات الموقع (مع الكميات) =====
let L = null, LAt = 0, LP = null;
export async function cashList(force) {
  if (L && !force && Date.now() - LAt < 120_000) return L;
  if (!LP) LP = (async () => {
    let err = '';
    for (const o of ORIGINS) {
      try {
        const ts = Date.now(), sig = botSignStr(`cashlist|${ts}`);
        const r = await fetch(`${o}/api/cashier/bot-list?ts=${ts}&sig=${sig}`, { signal: AbortSignal.timeout(15000) });
        const j = await r.json().catch(() => null);
        if (r.ok && j && Array.isArray(j.list)) {
          L = j.list.filter((p) => p && p.id && p.n).map((p) => ({ ...p, id: String(p.id), _t: arN(p.n + ' ' + (p.c || '')) }));
          LAt = Date.now(); if (GEM_ON) warm(); warmEmb(); return L;
        }
        err = `${o} ${r.status} ${j?.error || ''}`;
      } catch (e) { err = `${o} ${e.message}`; }
    }
    console.error('[cashier] product list:', err);
    return L;
  })().finally(() => { LP = null; });
  return LP;
}

// بعد ما يشتغل البوت بدقيقة: منجيب المنتجات ومنجهّز موديل الصور وبصمات المنتجات بالخلفية، فأول صورة بتنعرف فوراً
setTimeout(async () => { try { const { isActive } = await import('./failover.js'); if (isActive()) await cashList(); } catch {} }, 60_000).unref?.();
// ===== صور المنتجات الصغيرة (للوحات) =====
const CELL = 150, COLS = 6, PER = 60, GAP = 4;
const imgUrl = (i) => /^\/img\/[A-Za-z0-9_-]+$/.test(i) ? `${IMG_HOST}/imgs/240q80/${i.slice(5)}` : /^https?:\/\//.test(i) ? i : i ? IMG_HOST + i : '';
const thFile = (i) => path.join(TH, crypto.createHash('sha1').update(i).digest('hex').slice(0, 20) + '.jpg');
const thBusy = new Map();
async function thumb(i) {
  if (!i) return null;
  const f = thFile(i);
  try { return fs.readFileSync(f); } catch {}
  if (thBusy.has(i)) return thBusy.get(i);
  const p = (async () => {
    try {
      const r = await fetch(imgUrl(i), { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const S = await sharp();
      const buf = await S(Buffer.from(await r.arrayBuffer())).rotate().resize(CELL, CELL, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();
      fs.writeFileSync(f, buf); return buf;
    } catch { return null; } finally { thBusy.delete(i); }
  })();
  thBusy.set(i, p); return p;
}
let warming = false;
async function warm() {
  if (warming || !L) return; warming = true;
  try {
    const need = L.filter((p) => p.i && !fs.existsSync(thFile(p.i)));
    for (let k = 0; k < need.length; k += 6) await Promise.all(need.slice(k, k + 6).map((p) => thumb(p.i)));
    if (need.length) console.log(`[cashier] ${need.length} product pictures ready for matching`);
  } finally { warming = false; }
}

// أرقام اللوحات مرسومة بخطوط (7 قطع) بلا خطوط كتابة: السيرفر ممكن ما يكون عليه خطوط
const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function digitsSvg(txt, x0, y0, h, color) {
  const w = Math.round(h * 0.56), t = Math.max(2, Math.round(h / 7)), hh = h / 2;
  let out = '', x = x0;
  for (const ch of String(txt)) {
    if (ch === '1') { out += `<rect x="${x}" y="${y0}" width="${t}" height="${h}" fill="${color}"/>`; x += t + Math.round(t * 1.6); continue; } // الواحد خط واحد (بلا فراغ قبلو)
    const s = SEG[ch] || '';
    const R = { a: [x + t, y0, w - 2 * t, t], b: [x + w - t, y0 + t, t, hh - 1.5 * t], c: [x + w - t, y0 + hh + 0.5 * t, t, hh - 1.5 * t], d: [x + t, y0 + h - t, w - 2 * t, t], e: [x, y0 + hh + 0.5 * t, t, hh - 1.5 * t], f: [x, y0 + t, t, hh - 1.5 * t], g: [x + t, y0 + hh - t / 2, w - 2 * t, t] };
    for (const k of s) { const [a, b, c, d] = R[k]; out += `<rect x="${a.toFixed(1)}" y="${b.toFixed(1)}" width="${c.toFixed(1)}" height="${d.toFixed(1)}" fill="${color}"/>`; }
    x += w + Math.round(t * 1.6);
  }
  return { svg: out, width: x - x0 };
}
function labelSvg(no, h = 26) {
  const d = digitsSvg(no, 7, 5, h, '#ffffff'), W = d.width + 12, H = h + 10;
  return { buf: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" rx="6" fill="#111111"/>${d.svg}</svg>`), W, H };
}
async function sheet(cells) { // cells: [{ no, buf }] ← لوحة صور، كل صورة برقمها
  const S = await sharp();
  const rows = Math.ceil(cells.length / COLS), cols = Math.min(COLS, cells.length);
  const W = cols * CELL + (cols + 1) * GAP, H = rows * CELL + (rows + 1) * GAP;
  const comps = [];
  cells.forEach((c, k) => {
    const x = GAP + (k % COLS) * (CELL + GAP), y = GAP + Math.floor(k / COLS) * (CELL + GAP);
    comps.push({ input: c.buf, left: x, top: y });
    comps.push({ input: labelSvg(c.no).buf, left: x + 2, top: y + 2 });
  });
  return S({ create: { width: W, height: H, channels: 3, background: '#8a8a8a' } }).composite(comps).jpeg({ quality: 80 }).toBuffer();
}

// ===== صور صاحب المتجر المؤكّدة (البوت بيتعلّم منها) =====
const refCache = new Map();
async function refCell(f) {
  if (refCache.has(f)) return refCache.get(f);
  try {
    const S = await sharp();
    const b = await S(fs.readFileSync(path.join(REFS, f))).resize(CELL, CELL, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).jpeg({ quality: 80 }).toBuffer();
    refCache.set(f, b); if (refCache.size > 400) refCache.delete(refCache.keys().next().value);
    return b;
  } catch { return null; }
}
async function addRef(id, buf) {
  try {
    const S = await sharp();
    const small = await S(buf).resize(320, 320, { fit: 'inside' }).jpeg({ quality: 80 }).toBuffer();
    const f = crypto.createHash('sha1').update(id).digest('hex').slice(0, 16) + '-' + Date.now().toString(36) + '.jpg';
    fs.writeFileSync(path.join(REFS, f), small);
    const a = (refs[id] ||= []); a.unshift(f);
    while (a.length > 5) { const old = a.pop(); try { fs.unlinkSync(path.join(REFS, old)); } catch {} EMB.delete('ref:' + old); }
    saveRefs();
    if (sess) { try { EMB.set('ref:' + f, await embed(small)); keepEmb(); } catch {} }
  } catch (e) { console.error('[cashier] ref', e.message); }
}
const scans = new Map(); // رقم المسح ← { at, crops } (نص ساعة): لما يتأكّد البيع، الصورة المقصوصة بتصير مرجع للمنتج
setInterval(() => { const n = Date.now(); for (const [k, v] of scans) if (n - v.at > 45 * 60_000) scans.delete(k); }, 5 * 60_000).unref?.();
export async function cashLearn(scan, picks) {
  const s = scans.get(String(scan || '')); if (!s) return 0;
  let n = 0;
  for (const x of picks || []) { const b = s.crops[Number(x?.k)]; if (b && x?.id) { await addRef(String(x.id), b); n++; } }
  if (n) console.log(`[cashier] learned ${n} picture(s) from your confirmation`);
  return n;
}

// ===== عين الكاشير المحلية (13/12/2026) =====
// Gemini المجاني مسكّر من أوروبا (السيرفر بفنلندا، وحتى عن طريق Cloudflare بأوروبا): كل المفاتيح 429 «per region» من أول طلب
// (شروط Google: المجاني مو لمستخدمين بالاتحاد الأوروبي). فالتعرّف صار عالسيرفر نفسو، ببلاش وبلا حدود:
// موديل صور CLIP (onnxruntime-node، بينزل مرة وحدة من HuggingFace) بيحوّل كل صورة لبصمة (512 رقم)، ومنقارن صورة صاحب المتجر
// ببصمات صور كل المنتجات (لحد 3 صور للمنتج) وبالصور يلي صوّرها هو وأكّدها قبل (refs: كل تأكيد بيعلّم الكاشير).
// الصورة الجماعية: الكميات بالترتيب («من اليمين 10، 5، 1») بتقول كم منتج، ومنقسم الصورة لأقسام عند الفراغات بين المنتجات.
const GEM_ON = true; // (14/12/2026) المفاتيح الجديدة بتشتغل من السيرفر // رجّعها true بس إذا صار Gemini المجاني يقبل طلبات السيرفر (شوف /api/diag ← cashier.errs)
const CLIPS = [
  { tag: 'clip16q', url: 'https://huggingface.co/Xenova/clip-vit-base-patch16/resolve/main/onnx/vision_model_quantized.onnx' },
  { tag: 'clip32q', url: 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model_quantized.onnx' },
];
const EMB_DIR = path.join(DIR, 'emb'); try { fs.mkdirSync(EMB_DIR, { recursive: true }); } catch {}
let ort = null, sess = null, sessP = null, clipTag = '', clipErr = '';
async function clipSession() {
  if (sess) return sess;
  if (!sessP) sessP = (async () => {
    ort = await import('onnxruntime-node');
    for (const m of CLIPS) {
      const f = path.join(DIR, m.tag + '.onnx');
      try {
        if (!fs.existsSync(f)) {
          const { Readable } = await import('node:stream'), { pipeline } = await import('node:stream/promises');
          const r = await fetch(m.url, { signal: AbortSignal.timeout(10 * 60_000) });
          if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
          await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(f + '.tmp'));
          if (fs.statSync(f + '.tmp').size < 1_000_000) throw new Error('الملف صغير كتير');
          fs.renameSync(f + '.tmp', f);
          console.log(`[cashier] picture model ${m.tag} downloaded (${Math.round(fs.statSync(f).size / 1048576)} MB)`);
        }
        const s = await ort.InferenceSession.create(f, { intraOpNumThreads: 1, interOpNumThreads: 1, graphOptimizationLevel: 'all' }); // نواة وحدة: التانية للبوت
        sess = s; clipTag = m.tag; clipErr = '';
        console.log(`[cashier] picture model ready: ${m.tag} (in: ${s.inputNames.join(',')} out: ${s.outputNames.join(',')})`);
        loadEmb(); return s;
      } catch (e) { clipErr = `${m.tag}: ${e.message}`; console.error('[cashier] picture model', clipErr); try { fs.unlinkSync(f + '.tmp'); } catch {} }
    }
    throw new Error('موديل الصور مو جاهز: ' + clipErr);
  })().catch((e) => { sessP = null; clipErr = clipErr || e.message; throw e; });
  return sessP;
}
let runQ = Promise.resolve(); // تشغيل وحدة ورا التانية (المعالج للبوت كمان)
const MEAN = [0.48145466, 0.4578275, 0.40821073], STD = [0.26862954, 0.26130258, 0.27577711];
async function embed(buf) {
  const s = await clipSession(), S = await sharp();
  const { data } = await S(buf).rotate().resize(224, 224, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const N = 224 * 224, x = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) x[c * N + i] = (data[i * 3 + c] / 255 - MEAN[c]) / STD[c];
  const job = runQ.then(async () => {
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, 224, 224]) });
    const nm = s.outputNames.includes('image_embeds') ? 'image_embeds' : s.outputNames[0], t = out[nm];
    let v = Float32Array.from(t.data);
    if (t.dims.length === 3) v = v.slice(0, t.dims[2]); // [1, رموز, عرض] ← أول رمز
    let n = 0; for (const a of v) n += a * a; n = Math.sqrt(n) || 1;
    for (let i = 0; i < v.length; i++) v[i] /= n;
    return v;
  });
  runQ = job.catch(() => {});
  return job;
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
// البصمات محفوظة بملف لكل موديل: «صورة» ← أرقام
const EMB = new Map(); let embDirty = false, embT = null, embLoaded = '';
const embFile = () => path.join(EMB_DIR, clipTag + '.json');
function loadEmb() { if (embLoaded === clipTag) return; embLoaded = clipTag; EMB.clear(); try { const o = JSON.parse(fs.readFileSync(embFile(), 'utf8')); for (const [k, b64] of Object.entries(o)) { const b = Buffer.from(b64, 'base64'); EMB.set(k, new Float32Array(b.buffer, b.byteOffset, b.length / 4)); } } catch {} }
function keepEmb() { embDirty = true; clearTimeout(embT); embT = setTimeout(() => { if (!embDirty) return; embDirty = false; try { const o = {}; for (const [k, v] of EMB) o[k] = Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64'); fs.writeFileSync(embFile() + '.tmp', JSON.stringify(o)); fs.renameSync(embFile() + '.tmp', embFile()); } catch (e) { console.error('[cashier] emb file', e.message); } }, 3000); }
const imgsOf = (p) => [...new Set([p.i, ...(Array.isArray(p.im) ? p.im : [])].filter(Boolean))].slice(0, 3);
const bigUrl = (i) => /^\/img\/[A-Za-z0-9_-]+$/.test(i) ? `${IMG_HOST}/imgs/320q80/${i.slice(5)}` : imgUrl(i);
let embWarm = { busy: false, done: 0, need: 0, at: null }, scanning = 0;
async function warmEmb() {
  if (embWarm.busy || !L) return; embWarm.busy = true;
  try {
    await clipSession();
    const keys = [...new Set(L.flatMap(imgsOf))].filter((k) => !EMB.has(k));
    for (const [id, a] of Object.entries(refs)) for (const f of a || []) if (!EMB.has('ref:' + f)) keys.push('ref:' + f);
    embWarm.need = keys.length; embWarm.done = 0;
    for (const k of keys) {
      while (scanning) await new Promise((r) => setTimeout(r, 300)); // صاحب المتجر عم يمسح: هو أول
      try {
        let buf;
        if (k.startsWith('ref:')) buf = fs.readFileSync(path.join(REFS, k.slice(4)));
        else { const r = await fetch(bigUrl(k), { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('HTTP ' + r.status); buf = Buffer.from(await r.arrayBuffer()); }
        EMB.set(k, await embed(buf)); keepEmb();
      } catch {}
      embWarm.done++;
    }
    if (keys.length) console.log(`[cashier] picture prints ready: ${EMB.size} (${clipTag})`);
    embWarm.at = new Date().toISOString();
  } catch (e) { clipErr = clipErr || e.message; } finally { embWarm.busy = false; }
}
// أقسام الصورة: منتج واحد = كل الصورة، أكتر = أقسام عند الفراغات بين المنتجات (أقل «حواف»).
// لكل قسم كذا قصّة (على حواف المنتج، القسم كلو، ونصّو) ومنآخد الأقرب: إذا وحدة ما زبطت، التانية بتزبط
async function regions(img, meta, n, ltr) {
  const S = await sharp(), W = 160, H = Math.max(8, Math.round((meta.height / meta.width) * W));
  const g = await S(img).resize(W, H, { fit: 'fill' }).greyscale().blur(1.2).raw().toBuffer();
  const E = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; E[i] = Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + W] - g[i - W]); }
  let em = 0; for (const v of E) em += v; em /= E.length;
  const on = (x, y) => (E[y * W + x] > Math.max(12, em * 2) ? 1 : 0); // حافة واضحة (مو نمش الخلفية)
  const col = new Float32Array(W); for (let x = 0; x < W; x++) { let c = 0; for (let y = 0; y < H; y++) c += on(x, y); col[x] = c / H; }
  const sm = Float32Array.from(col, (_, x) => { let a = 0, c = 0; for (let d = -3; d <= 3; d++) { const k = x + d; if (k >= 0 && k < W) { a += col[k]; c++; } } return a / c; });
  const cuts = [0];
  for (let k = 1; k < n; k++) { const t = Math.round((k * W) / n), r = Math.max(2, Math.round(W / (2.5 * n))); let best = t, bv = Infinity; for (let x = Math.max(cuts[cuts.length - 1] + 4, t - r); x <= Math.min(W - 4, t + r); x++) if (sm[x] < bv) { bv = sm[x]; best = x; } cuts.push(best); }
  cuts.push(W);
  const to1000 = (b) => [Math.round((b[0] / H) * 1000), Math.round((b[1] / W) * 1000), Math.round((b[2] / H) * 1000), Math.round((b[3] / W) * 1000)];
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = cuts[k], b = cuts[k + 1];
    const cd = [], rd = new Float32Array(H);
    for (let x = a; x < b; x++) { let c = 0; for (let y = 0; y < H; y++) { const f = on(x, y); c += f; rd[y] += f; } cd.push(c / H); }
    for (let y = 0; y < H; y++) rd[y] /= Math.max(1, b - a);
    const cm = Math.max(...cd, 0), rm = Math.max(...rd, 0);
    let x0 = -1, x1 = -1, y0 = -1, y1 = -1;
    cd.forEach((v, i) => { if (v > cm * 0.25 && v > 0.02) { if (x0 < 0) x0 = a + i; x1 = a + i; } });
    rd.forEach((v, i) => { if (v > rm * 0.25 && v > 0.02) { if (y0 < 0) y0 = i; y1 = i; } });
    const tight = x0 >= 0 && y0 >= 0 && x1 - x0 >= 4 && y1 - y0 >= 4 && (x1 - x0 + 1) * (y1 - y0 + 1) < (b - a) * H * 0.92 ? to1000([y0, x0, y1 + 1, x1 + 1]) : null;
    const whole = to1000([0, a, H, b]), dx = Math.round((b - a) * 0.15), dy = Math.round(H * 0.15);
    const mid = to1000([dy, a + dx, H - dy, b - dx]);
    const crops = []; if (tight) crops.push(await crop(img, meta, tight)); crops.push(await crop(img, meta, whole)); crops.push(await crop(img, meta, mid));
    out.push({ box: tight || mid, crops });
  }
  if (!ltr) out.reverse(); // من اليمين لليسار
  return out;
}
function rankVecs(vecs) {
  const res = [];
  for (const p of L || []) {
    let best = -2;
    for (const k of imgsOf(p)) { const e = EMB.get(k); if (e) for (const v of vecs) best = Math.max(best, dot(v, e)); }
    for (const f of refs[p.id] || []) { const e = EMB.get('ref:' + f); if (e) for (const v of vecs) best = Math.max(best, dot(v, e)); }
    if (best > -2) res.push([p.id, best]);
  }
  return res.sort((a, b) => b[1] - a[1]);
}
// ===== عقل Cloudflare (13/12/2026، صاحب المتجر: «اي زيد»): Gemini مسكّر، فموديل صور من Cloudflare (نفس حساب ردود البوت)
// بيرتّب أقرب 16 منتج من العين المحلية: صورة وحدة فيها صورة صاحب المتجر فوق ولوحة المرشّحين بأرقام تحت.
// ببلاش ضمن حصة Cloudflare اليومية، ومحدود بـ CF_DAY طلب باليوم لحتى ما ينصرف شي فوق المجاني.
const CF_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct', CF_DAY = 60;
const cfUse = { day: '', n: 0, ok: 0, err: '' };
function cfSlots() {
  const t = getTenant(KO_TENANT_ID); if (!t) return [];
  return resolveAI(t).filter((p) => p.provider === 'cloudflare' && p.key).map((p) => { const m = String(p.base_url || '').match(/^(https?:\/\/[^/]+\/client\/v4\/accounts\/[a-f0-9]{32})\//i); return m ? { key: p.key, run: m[1] + '/ai/run/' } : null; }).filter(Boolean);
}
async function cfRerank(cropBuf, ids) {
  const d = new Date().toISOString().slice(0, 10); if (cfUse.day !== d) { cfUse.day = d; cfUse.n = 0; }
  if (cfUse.n >= CF_DAY) return null;
  const slots = cfSlots(); if (!slots.length) return null;
  const S = await sharp(), byId = new Map(L.map((p) => [p.id, p]));
  const cells = []; for (let i = 0; i < ids.length; i++) { const p = byId.get(ids[i]); const b = p && (await thumb(p.i)); if (b) cells.push({ no: i + 1, id: ids[i], buf: b }); }
  if (cells.length < 2) return null;
  const sh = await sheet(cells), sm = await S(sh).metadata();
  const top = await S(cropBuf).resize(sm.width, 420, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).jpeg().toBuffer();
  const both = await S({ create: { width: sm.width, height: 420 + 8 + sm.height, channels: 3, background: '#8a8a8a' } }).composite([{ input: top, left: 0, top: 0 }, { input: sh, left: 0, top: 428 }]).jpeg({ quality: 82 }).toBuffer();
  const names = cells.map((c) => `${c.no}: ${byId.get(c.id).n}`).join('\n');
  const prompt = `بأعلى الصورة: منتج صوّرو صاحب متجر رياضي. تحت: صور منتجات المتجر وكل وحدة عليها رقم بالزاوية.\nأي رقم هو نفس المنتج يلي فوق؟ قارن النوع والشكل واللون والماركة والكتابة.\nالأسماء:\n${names}\nرجّع JSON بس: {"rank":[أقرب 3 أرقام],"sure":0-100}`;
  cfUse.n++;
  for (const sl of slots) {
    try {
      const r = await fetch(sl.run + CF_MODEL, { method: 'POST', headers: { Authorization: `Bearer ${sl.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + both.toString('base64') } }] }], max_tokens: 120, temperature: 0.1 }), signal: AbortSignal.timeout(40_000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.success === false) { cfUse.err = `${r.status} ${JSON.stringify(j.errors || j).slice(0, 160)}`; continue; }
      const out = j.result?.response; const o = typeof out === 'object' && out ? out : parseJSON(String(out || ''));
      if (!o) { cfUse.err = 'bad: ' + String(out).slice(0, 100); continue; }
      const rank = (Array.isArray(o.rank) ? o.rank : []).map(Number).filter((n) => n >= 1 && n <= cells.length).map((n) => cells[n - 1].id);
      if (!rank.length) continue;
      cfUse.ok++; cfUse.err = '';
      return { rank: [...new Set([...rank, ...ids])], sure: Math.max(0, Math.min(100, Math.round(+o.sure || 0))) };
    } catch (e) { cfUse.err = e.message; }
  }
  return null;
}
async function clipScan(Lst, img, meta, mode, hint, t0) {
  await clipSession();
  if (!embWarm.busy && Lst.some((p) => imgsOf(p).some((k) => !EMB.has(k)))) warmEmb();
  const h = arN(hint), nums = (h.match(/\d+/g) || []).map(Number);
  const iL = h.search(/(يسار|شمال)/), iR = h.search(/يمين/), ltr = iL >= 0 && (iR < 0 || iL < iR);
  const n = Math.min(8, nums.length >= 2 ? nums.length : 1);
  scanning++;
  try {
    const regs = await regions(img, meta, n, ltr);
    const items = [];
    for (const r of regs) {
      const vecs = []; for (const c of r.crops) vecs.push(await embed(c));
      const sc = rankVecs(vecs), s1 = sc[0]?.[1] ?? 0, s2 = sc[1]?.[1] ?? 0;
      const sure = Math.round(100 * Math.min(1, Math.max(0, (s1 - 0.72) / 0.16)) * Math.min(1, Math.max(0, (s1 - s2) / 0.035)));
      const it = { box: r.box, what: '', cats: [], cands: [], qty: null, rank: sc.slice(0, 6).map((x) => x[0]), sure, s: [Math.round(s1 * 1000) / 1000, Math.round(s2 * 1000) / 1000], crop: r.crops[0] };
      if (sure < 90) { const cf = await cfRerank(r.crops[0], sc.slice(0, 16).map((x) => x[0])).catch(() => null); if (cf) { it.rank = cf.rank.slice(0, 6); it.sure = Math.max(cf.sure, it.rank[0] === sc[0]?.[0] ? sure : 0); it.cf = 1; } }
      items.push(it);
    }
    assignQty(items, hint, mode);
    const scan = crypto.randomBytes(9).toString('base64url');
    scans.set(scan, { at: Date.now(), crops: items.map((x) => x.crop) });
    const warm = embWarm.need ? Math.round((100 * embWarm.done) / embWarm.need) : 100;
    console.log(`[cashier] ${mode}: ${items.length} product(s) in ${Date.now() - t0}ms (${clipTag}) — sure ${items.map((x) => x.sure + (x.cf ? 'cf' : '') + ' ' + x.s.join('/')).join(' | ')}${warm < 100 ? ` — prints ${warm}%` : ''}`);
    return { scan, items: items.map((x) => ({ box: x.box, what: '', qty: x.qty, sure: x.sure, rank: x.rank })), ms: Date.now() - t0, img, meta, ...(warm < 100 ? { warm } : {}) };
  } finally { scanning--; }
}

// ===== Gemini (المجاني بس) =====
function brains() {
  const t = getTenant(KO_TENANT_ID); if (!t) return [];
  return resolveAI(t).filter((b) => b.kind === 'gemini' && b.key && !/localhost|127\.0\.0\.1|\[::1\]/.test(b.base_url || '') && !/مدفوع|paid|\$/i.test(b.name || ''));
}
const MODELS = ['gemini-flash-latest', '']; // '' = موديل العقل نفسو (flash-lite)
const errs = []; // آخر 30 محاولة فشلت (للفحص بـ /api/diag)
const noteErr = (p, m, st, msg) => { errs.unshift({ at: new Date().toISOString().slice(5, 19), k: p.name || p.slot, m, st, msg: String(msg || '').slice(0, 400) }); if (errs.length > 30) errs.length = 30; };
const cool = new Map();
let rr = 0;
const img64 = (b) => ({ inline_data: { mime_type: 'image/jpeg', data: b.toString('base64') } });
// (13/12/2026) Gemini المجاني رافض طلبات سيرفر البوت مباشرة (كل المفاتيح: 429 «Request limit per minute for a region»)،
// فمنبعت الطلب عن طريق الموقع (Cloudflare، /api/cashier/gem موقّع بمفتاح البوت) وبيرجعلنا جواب Google متل ما هو.
const sha256hex = (s) => crypto.createHash('sha256').update(s).digest('hex');
async function relay(p, m, body) {
  const ts = Date.now(), sig = botSignStr(`cashgem|${ts}|${sha256hex(m + '|' + p.key + '|' + body)}`);
  for (const o of ORIGINS) {
    try {
      const r = await fetch(o + '/api/cashier/gem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ts, sig, m, k: p.key, b: body }), signal: AbortSignal.timeout(60_000) });
      const j = await r.json().catch(() => null);
      if (j && typeof j.st === 'number') return j;
    } catch {}
  }
  return null;
}
async function gem(parts, { maxTokens = 2048 } = {}) {
  const B = brains(); if (!B.length) throw new Error('ما في مفتاح Gemini مجاني');
  const s = rr++ % B.length, order = [...B.slice(s), ...B.slice(0, s)];
  let last = null; const until = Date.now() + 45_000;
  for (const model of MODELS) {
    let bad = 0;
    for (const p of order) {
      const m = model || p.model || 'gemini-flash-lite-latest', ck = p.slot + '|' + m;
      if ((cool.get(ck) || 0) > Date.now() || gemBlocked(p.slot)) continue;
      if (Date.now() > until) break;
      const url = `${(p.base_url || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '')}/models/${encodeURIComponent(m)}:generateContent`;
      const body = (think) => JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.1, maxOutputTokens: maxTokens, responseMimeType: 'application/json', ...(think ? { thinkingConfig: { thinkingBudget: 0 } } : {}) } });
      const call = async (think) => {
        const b = body(think);
        const rl = await relay(p, m, b); // أول شي عن طريق الموقع
        if (rl) { let d = {}; try { d = JSON.parse(rl.body); } catch { d = { error: { message: String(rl.body || '').slice(0, 200) } }; } return { status: rl.st, ok: rl.st >= 200 && rl.st < 300, d }; }
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': p.key }, body: b, signal: AbortSignal.timeout(45_000) });
        return { status: r.status, ok: r.ok, d: await r.json().catch(() => ({})) };
      };
      try {
        let res = await call(true);
        if (res.status === 400) res = await call(false);
        const d = res.d || {};
        if (!res.ok) {
          const msg = String(d?.error?.message || ''), det = msg + ' ' + JSON.stringify(d?.error?.details || ''), w = gemWhy(res.status, d?.error);
          noteErr(p, m, res.status, `[${w.kind}] ` + msg + ' ' + (det.match(/"quotaId":"[^"]+"|limit: \d+|"retryDelay":"[^"]+"/g) || []).join(' '));
          // (14/12/2026) نفس تصنيف الردود: الراحة قد ما بدها غوغل بالضبط، والمشروع المسكّر بيتسكّر للكل وبيجي تنبيه
          cool.set(ck, Date.now() + (w.kind === 'other' && res.status !== 404 ? 15e3 : w.rest));
          gemMark(p, w);
          if (res.status === 429) await new Promise((r) => setTimeout(r, 700)); // ما منضرب كل المفاتيح بنفس الثانية
          last = new Error(`${m} ${res.status} ${msg.slice(0, 100)}`);
          if (res.status === 400 && ++bad >= 2) break; // طلبنا نفسو مو مقبول لهالموديل: منجرّب الموديل التاني
          continue;
        }
        const text = (d?.candidates?.[0]?.content?.parts || []).filter((x) => !x.thought).map((x) => x.text || '').join('');
        const j = parseJSON(text);
        if (!j) { last = new Error('رد مو مفهوم من ' + m); noteErr(p, m, 200, 'bad json: ' + text.slice(0, 120)); continue; }
        return { j, via: `${p.name || p.slot}/${m}` };
      } catch (e) { last = e; cool.set(ck, Date.now() + 15e3); noteErr(p, m, 0, e.message); }
    }
  }
  throw last || new Error('Gemini ما ردّ');
}

// ===== التعرّف =====
const DETECT = (hint, mode, cats) => `إنت عين كاشير متجر أدوات رياضية (KO SPORT). صاحب المتجر صوّر منتج أو أكتر من منتجات متجرو${mode === 'sell' ? ' انباعو' : mode === 'in' ? ' وصلو جديد' : ' ليجردهن'}.
${hint ? `كلامو مع الصورة: «${hint}»\n` : ''}المطلوب: لاقي كل منتج مختلف ظاهر بالصورة (قطع متطابقة من نفس المنتج = منتج واحد، وما تحسب الإيد ولا الخلفية ولا الرفوف ولا الأكياس الفاضية).
لكل منتج رجّع:
- box_2d: [ymin, xmin, ymax, xmax] بين 0 و1000
- what: وصف قصير بالعربي (النوع، اللون، الماركة بالعربي والإنكليزي، وأي كتابة أو رقم موديل مقروء عليه)
- cats: اسم قسم أو قسمين من الأقسام تحت (حرفياً متل ما هن)، الأقرب أول
- qty: إذا صاحب المتجر حكى كمية لهالمنتج بالذات (بالترتيب من اليمين، أو بالوصف متل اللون)، حطها رقم${mode === 'count' ? '، و«خالص/خالصة» = 0' : ''}، وإلا null
رجّع JSON بس: {"items":[{"box_2d":[0,0,0,0],"what":"","cats":[""],"qty":null}]}
إذا ما في منتج واضح: {"items":[]}
الأقسام: ${cats.join('، ')}`;
const MATCH = (what, names, nSheets, hasRefs) => `أول صورة: منتج صوّرو صاحب متجر KO SPORT هلق${what ? ` (${what})` : ''}.
بعدها ${nSheets > 1 ? nSheets + ' لوحات' : 'لوحة'} فيها صور منتجات المتجر، وكل صورة عليها رقمها بالزاوية.${hasRefs ? '\nوآخر لوحة: صور حقيقية صوّرها صاحب المتجر قبل لنفس المنتجات (بنفس الأرقام)، وهي أقرب شي لشكل صورتو هلق.' : ''}
شو رقم المنتج يلي هو نفسو؟ قارن الشكل واللون والماركة والكتابة والتفاصيل الصغيرة. رتّب أقرب 5 أرقام (الأقرب أول)، و sure = قديش متأكد إنو الأول صح (0-100).
أسماء الأرقام:
${names}
رجّع JSON بس: {"rank":[0],"sure":0}`;

const validBox = (b) => Array.isArray(b) && b.length === 4 && b.every((v) => Number.isFinite(+v)) && +b[2] > +b[0] && +b[3] > +b[1] ? b.map((v) => Math.max(0, Math.min(1000, Math.round(+v)))) : null;
async function crop(img, meta, box) {
  const S = await sharp();
  if (!box) return S(img).resize(768, 768, { fit: 'inside' }).jpeg({ quality: 85 }).toBuffer();
  let [y0, x0, y1, x1] = box; const pw = (x1 - x0) * 0.07, ph = (y1 - y0) * 0.07;
  x0 = Math.max(0, x0 - pw); x1 = Math.min(1000, x1 + pw); y0 = Math.max(0, y0 - ph); y1 = Math.min(1000, y1 + ph);
  const W = meta.width, H = meta.height;
  const left = Math.min(W - 16, Math.round(x0 / 1000 * W)), top = Math.min(H - 16, Math.round(y0 / 1000 * H));
  const width = Math.max(16, Math.min(W - left, Math.round((x1 - x0) / 1000 * W))), height = Math.max(16, Math.min(H - top, Math.round((y1 - y0) / 1000 * H)));
  return S(img).extract({ left, top, width, height }).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 86 }).toBuffer();
}
function pool(Lst, it) {
  const out = [], add = (k) => { if (k >= 0 && k < Lst.length && Lst[k].i && !out.includes(k)) out.push(k); };
  for (const c of it.cands) add(c - 1);
  const w = [...new Set(arN(it.what).split(' ').filter((x) => x.length >= 3 || /^\d{2,}$/.test(x)))];
  if (w.length) Lst.map((p, k) => [k, w.filter((x) => p._t.includes(x)).length]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 16).forEach(([k]) => add(k));
  for (const c of it.cats) Lst.forEach((p, k) => { if (p.c === c) add(k); });
  return out.slice(0, 120);
}
async function match(Lst, it, cropBuf) {
  const P = pool(Lst, it);
  const cells = (await Promise.all(P.map(async (k) => ({ k, buf: await thumb(Lst[k].i) })))).filter((c) => c.buf);
  if (!cells.length) return { rank: it.cands.map((c) => c - 1).slice(0, 6), sure: 0 };
  const sheets = [];
  for (let a = 0; a < cells.length; a += PER) sheets.push(await sheet(cells.slice(a, a + PER).map((c) => ({ no: c.k + 1, buf: c.buf }))));
  const rc = [];
  for (const c of cells) { const f = (refs[Lst[c.k].id] || [])[0]; if (!f) continue; const b = await refCell(f); if (b) rc.push({ no: c.k + 1, buf: b }); if (rc.length >= PER) break; }
  const nS = sheets.length; if (rc.length) sheets.push(await sheet(rc));
  const names = cells.map((c) => `${c.k + 1}: ${Lst[c.k].n}`).join('\n');
  const r = await gem([{ text: MATCH(it.what, names, nS, rc.length > 0) }, img64(cropBuf), ...sheets.map(img64)], { maxTokens: 300 });
  const ok = new Set(cells.map((c) => c.k));
  const rank = [...new Set((Array.isArray(r.j.rank) ? r.j.rank : []).map((n) => Number(n) - 1).filter((k) => ok.has(k)))];
  for (const c of it.cands) if (ok.has(c - 1) && !rank.includes(c - 1)) rank.push(c - 1);
  return { rank: rank.slice(0, 6), sure: Math.max(0, Math.min(100, Math.round(+r.j.sure || 0))), via: r.via };
}
// الكمية من كلام صاحب المتجر: «10، 5، 1» بالترتيب (من اليمين إلا إذا قال من اليسار)، أو رقم واحد لمنتج واحد
const FILL = new Set(['من', 'اليمين', 'يمين', 'عاليمين', 'لليمين', 'اليسار', 'يسار', 'عاليسار', 'لليسار', 'الشمال', 'شمال', 'عالشمال', 'للشمال', 'بالترتيب', 'ترتيب', 'قطعه', 'قطع', 'قطعات', 'حبه', 'حبات', 'وحده', 'وحدات', 'كل', 'واحد', 'منو', 'منها', 'منن', 'هاد', 'هاي', 'هدول', 'بعدو', 'بعدها', 'والباقي', 'الباقي', 'انباع', 'بعت', 'بيع', 'وصل', 'جرد', 'عدد', 'العدد', 'كميه', 'الكميه', 'صوره', 'الصوره', 'جماعيه']);
function assignQty(items, hint, mode) {
  const h = arN(hint), nums = (h.match(/\d+/g) || []).map(Number);
  const iL = h.search(/(يسار|شمال)/), iR = h.search(/يمين/), ltr = iL >= 0 && (iR < 0 || iL < iR);
  const cx = (it) => (it.box ? (it.box[1] + it.box[3]) / 2 : 500);
  items.sort((a, b) => (ltr ? cx(a) - cx(b) : cx(b) - cx(a)));
  const zero = mode === 'count' && /خالص|خلص|صفر|ما في|مافي|نفد|نفذ/.test(h);
  const plain = !h.replace(/\d+/g, ' ').split(' ').map((w) => w.replace(/^و(?=..)/, '')).filter((w) => w && !FILL.has(w) && w !== 'و').length;
  if (items.length === 1) { if (nums.length === 1) items[0].qty = nums[0]; else if (!nums.length && zero) items[0].qty = 0; }
  else if (nums.length === items.length && plain) items.forEach((it, k) => { it.qty = nums[k]; });
  for (const it of items) if (it.qty != null) { const q = Math.round(+it.qty); it.qty = Number.isFinite(q) && q >= 0 && q <= 100000 ? q : null; }
}
const stat = { scans: 0, fails: 0, last: null, err: '' };
export function cashStatus() {
  const th = (() => { try { return fs.readdirSync(TH).length; } catch { return 0; } })();
  return { cf: cfUse, engine: GEM_ON ? 'gemini' : 'clip', clip: clipTag || null, clipErr, prints: EMB.size, warm: embWarm, list: L ? L.length : 0, listAt: LAt ? new Date(LAt).toISOString() : null, thumbs: th, refs: Object.keys(refs).length, keys: brains().length, cooled: [...cool].filter(([, t]) => t > Date.now()).length, waiting: OWN.size, ...stat, errs };
}
async function scanCore(a) {
  stat.scans++;
  try { const r = await scanCore_(a); stat.last = { at: new Date().toISOString(), mode: a.mode, n: r.items.length, ms: r.ms, sure: r.items.map((x) => x.sure) }; return r; }
  catch (e) { stat.fails++; stat.err = new Date().toISOString() + ' ' + String(e.message || e).slice(0, 160); throw e; }
}
async function scanCore_({ buf, mode, hint }) {
  const t0 = Date.now();
  const Lst = await cashList(); if (!Lst || !Lst.length) throw new Error('ما قدرت جيب منتجات الموقع');
  const S = await sharp();
  const img = await S(buf).rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 86 }).toBuffer();
  const meta = await S(img).metadata();
  const small = img.length > 700_000 ? await S(img).resize(1280, 1280, { fit: 'inside' }).jpeg({ quality: 80 }).toBuffer() : img;
  if (!GEM_ON) {
    try { return await clipScan(Lst, img, meta, mode, hint, t0); }
    catch (e) { // موديل الصور مو جاهز (لسا عم ينزل؟): منوصف الصورة ومندوّر بالأسماء، وصاحب المتجر بيختار
      console.error('[cashier] picture matcher:', e.message);
      const fb = await weakScan(Lst, img, meta, mode, hint, t0).catch(() => null);
      if (fb) return fb;
      throw e;
    }
  }
  const cats = [...new Set(Lst.map((p) => p.c).filter(Boolean))];
  let r1;
  try { r1 = await gem([{ text: DETECT(hint, mode, cats) }, img64(small)], { maxTokens: 1500 }); }
  catch (e) { // Gemini المجاني مو عم يرد هلق: منوصف الصورة بغيرو (Cloudflare أول شي) ومندوّر بالأسماء، وصاحب المتجر بيختار
    console.error(`[cashier] Gemini failed (${e.message.slice(0, 120)}) — using the local picture matcher`);
    try { return await clipScan(Lst, img, meta, mode, hint, t0); } catch {}
    const fb = await weakScan(Lst, img, meta, mode, hint, t0).catch(() => null);
    if (fb) return fb;
    throw e;
  }
  const items = (Array.isArray(r1.j.items) ? r1.j.items : []).slice(0, 8).map((x) => ({
    box: validBox(x?.box_2d), what: clip(x?.what, 160),
    cats: (Array.isArray(x?.cats) ? x.cats : [x?.cats]).map(String).filter((c) => cats.includes(c)).slice(0, 2),
    cands: (Array.isArray(x?.cands) ? x.cands : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= Lst.length).slice(0, 10),
    qty: x?.qty == null || x?.qty === '' ? null : +x.qty
  }));
  assignQty(items, hint, mode);
  const crops = await Promise.all(items.map((it) => crop(img, meta, it.box)));
  const res = await Promise.all(items.map((it, k) => match(Lst, it, crops[k]).catch((e) => { console.error('[cashier] match', e.message); return { rank: it.cands.map((c) => c - 1).slice(0, 6), sure: 0 }; })));
  const scan = crypto.randomBytes(9).toString('base64url');
  scans.set(scan, { at: Date.now(), crops });
  const out = items.map((it, k) => ({ box: it.box, what: it.what, qty: it.qty, sure: res[k].sure, rank: res[k].rank.map((i) => Lst[i].id) }));
  console.log(`[cashier] ${mode}: ${out.length} product(s) in ${Date.now() - t0}ms (${r1.via}${res[0]?.via ? ' + ' + res[0].via : ''}) — sure ${out.map((x) => x.sure).join('/')}`);
  return { scan, items: out, ms: Date.now() - t0, img, meta };
}
async function weakScan(Lst, img, meta, mode, hint, t0) {
  const { describeImage } = await import('./media.js');
  const desc = await describeImage(getTenant(KO_TENANT_ID), img, 'image/jpeg');
  if (!desc) return null;
  const w = [...new Set(arN(desc).split(' ').filter((x) => x.length >= 3))];
  const ranked = Lst.map((p, k) => [k, w.filter((x) => p._t.includes(x)).length]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 6).map((x) => x[0]);
  if (!ranked.length) return null;
  const items = [{ box: null, what: clip(desc, 160), cats: [], cands: ranked.map((k) => k + 1), qty: null }];
  assignQty(items, hint, mode);
  const crops = [await crop(img, meta, null)];
  const scan = crypto.randomBytes(9).toString('base64url');
  scans.set(scan, { at: Date.now(), crops });
  return { scan, items: [{ box: null, what: items[0].what, qty: items[0].qty, sure: 0, rank: ranked.map((k) => Lst[k].id) }], ms: Date.now() - t0, img, meta, weak: 1 };
}
// من الموقع (صفحة الكاشير): الصورة جاية موقّعة من الموقع (otp.js)
export async function cashScan({ buf, mode, hint }) {
  const r = await scanCore({ buf, mode, hint });
  return { scan: r.scan, items: r.items, ms: r.ms, ...(r.weak ? { weak: 1 } : {}), ...(r.warm != null ? { warm: r.warm } : {}) };
}

// ===== طلبات موقّعة للموقع =====
async function siteCall(p, kind, payload) {
  for (const o of ORIGINS) {
    try {
      const ts = Date.now(), sig = botSignStr(`${kind}|${ts}|${payload}`);
      const r = await fetch(o + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ts, sig, p: payload }), signal: AbortSignal.timeout(25_000) });
      const j = await r.json().catch(() => null);
      if (j && r.status < 500) return j;
    } catch {}
  }
  return null;
}

// ===== الواتساب =====
const MODE_RE = /^\s*(بيع|بعت|بعنا|انباع|انباعو|انباعت|مبيع|مبيعات|وصل|وصلني|وصلنا|وصلت|وارد|استلمت|استلام|جبنا|جبت|مخزون|جرد|جردة|الجرد)(?=[\s\d،,.:!؟?\-]|$)/u;
const modeOf = (w) => (/^(جرد|جردة|الجرد)$/.test(w) ? 'count' : /^(وصل|وصلني|وصلنا|وصلت|وارد|استلمت|استلام|جبنا|جبت|مخزون)$/.test(w) ? 'in' : 'sell');
const YES = /^(تم|تمام|تم التأكيد|اي|إي|ايه|إيه|أيوا|ايوا|اوكي|أوكي|ok|okay|اكيد|أكيد|أكد|اكد|أكّد|نعم|صح|✅|👍|👌)\s*[.!]*$/iu;
const NO = /^(الغي|إلغي|الغيها|الغاء|إلغاء|لا|كنسل|cancel)\s*[.!]*$/iu;
const UNDO = /^(تراجع|تراجع عنها|تراجع عن العملية|undo)\s*[.!]*$/iu;
const LET = ['ب', 'ج', 'د'];
const letIdx = (c) => LET.indexOf(String(c));
const NAME = { sell: '🛒 بيع', in: '📦 وصل مخزون', count: '📋 جرد' };
const OWN = new Map(), LAST = new Map(); // tenant:contact ← العملية يلي ناطرة «تم» | آخر عملية انسجّلت (للتراجع)
setInterval(() => { const n = Date.now(); for (const [k, v] of OWN) if (n - v.at > 60 * 60_000) OWN.delete(k); for (const [k, v] of LAST) if (n - v.at > 60 * 60_000) LAST.delete(k); }, 5 * 60_000).unref?.();
const isOwner = (tenant, contact) => { try { return productsOwner(tenant.id, contact.phone || String(contact.jid || '').split('@')[0]); } catch { return false; } };
function isReply(t, pd) {
  if (YES.test(t) || NO.test(t) || /^\d+$/.test(t)) return true;
  if (/^(\d+\s*[=:×x*]\s*\d+|\d+\s*[بجد]|شيل\s*\d+|\d+\s*شيل)$/u.test(t)) return true;
  if (pd.items.length === 1 && (/^[بجد]$/u.test(t) || (pd.mode === 'count' && /^(خالص|خالصة|خالصه|خلصت|صفر)$/.test(t)))) return true;
  return false;
}
export function cashWants(tenant, contact, { text, mediaUrl }) {
  if (Number(tenant?.id) !== KO_TENANT_ID || !isOwner(tenant, contact)) return false;
  const t = digitsAr(String(text || '').trim()), key = tenant.id + ':' + contact.id;
  if (mediaUrl && MODE_RE.test(t)) return true;
  const pd = OWN.get(key); if (pd && !mediaUrl && isReply(t, pd)) return true;
  const la = LAST.get(key); if (la && !mediaUrl && UNDO.test(t)) return true;
  return false;
}
const stockTxt = (mode, q, qty) => {
  if (mode === 'sell') return q == null ? 'المخزون مو محسوب' : `${q} ← ${qty == null ? '؟' : Math.max(0, q - qty)}`;
  if (mode === 'in') return q == null ? `بيصير ${qty ?? '؟'}` : `${q} ← ${qty == null ? '؟' : q + qty}`;
  return q == null ? 'كان مو محسوب' : `كان ${q}`;
};
function summary(pd, byId) {
  const live = pd.items.filter((x) => !x.gone), one = pd.items.length === 1;
  const nm = (id) => byId.get(id)?.n || 'منتج';
  const alts = (it) => it.rank.filter((_, j) => j !== it.pick).slice(0, 3);
  const out = [];
  if (one) {
    const it = pd.items[0], p = byId.get(it.rank[it.pick]);
    out.push(pd.mode === 'count' ? `${NAME.count}: ${nm(p?.id)} = ${it.qty ?? '؟'}` : `${NAME[pd.mode]}: ${it.qty ?? '؟'} × ${nm(p?.id)}`);
    out.push(`📦 ${stockTxt(pd.mode, p?.q ?? null, it.qty)}`);
    if (it.sure < 60) out.push('⚠️ مو متأكد كتير، قارن بالصورة');
    out.push(it.qty == null ? `✏️ ابعت ${pd.mode === 'count' ? 'العدد الحقيقي (أو «خالصة»)' : 'الكمية'} (رقم بس)` : '✅ رد «تم» للتأكيد');
    const A = alts(it);
    if (A.length) out.push('', 'مو هاد؟ رد بالحرف:', ...A.map((id, j) => `${LET[j]}) ${nm(id)}`));
    out.push('', it.qty != null ? '✏️ لتغيير الكمية ابعت الرقم بس · «الغي» للإلغاء' : '«الغي» للإلغاء');
  } else {
    out.push(`${NAME[pd.mode]} — ${live.length} منتجات (${pd.ltr ? 'من اليسار' : 'من اليمين'}، متل الأرقام عالصورة):`);
    for (const it of pd.items) {
      const n = it.k + 1;
      if (it.gone) { out.push(`${n}) ~انشال~`); continue; }
      const p = byId.get(it.rank[it.pick]);
      out.push(`${n}) ${nm(p?.id)} ${pd.mode === 'count' ? '= ' + (it.qty ?? '؟') : '× ' + (it.qty ?? '؟')} (${stockTxt(pd.mode, p?.q ?? null, it.qty)})${it.sure < 60 ? ' ⚠️' : ''}`);
      const A = alts(it); if (A.length) out.push(`    بدائل: ${A.map((id, j) => `${n}${LET[j]}) ${nm(id)}`).join(' · ')}`);
    }
    const miss = live.filter((x) => x.qty == null);
    if (miss.length) out.push(`⚠️ ناقص الكمية لـ ${miss.map((x) => x.k + 1).join('، ')}: ابعت «${miss[0].k + 1}=العدد»`);
    out.push('', '✅ «تم» للتأكيد · ✏️ «2=7» للكمية · «1ب» للبديل · «شيل 2» · «الغي»');
  }
  return out.join('\n');
}
async function annotate(img, meta, items) { // الصورة الجماعية مع رقم كل منتج
  const S = await sharp(), W = meta.width, H = meta.height, lw = Math.max(3, Math.round(Math.min(W, H) / 220));
  let svg = '';
  for (const it of items) {
    if (!it.box) continue;
    const [y0, x0, y1, x1] = it.box.map((v, j) => (v / 1000) * (j % 2 ? W : H));
    svg += `<rect x="${x0.toFixed(0)}" y="${y0.toFixed(0)}" width="${(x1 - x0).toFixed(0)}" height="${(y1 - y0).toFixed(0)}" rx="${lw * 3}" fill="none" stroke="#f2c230" stroke-width="${lw}"/>`;
    const hh = Math.max(28, Math.round(Math.min(W, H) / 14)), d = digitsSvg(String(it.k + 1), x0 + lw * 3, y0 + lw * 3, hh, '#111111');
    svg += `<rect x="${(x0 + lw).toFixed(0)}" y="${(y0 + lw).toFixed(0)}" width="${(d.width + lw * 4).toFixed(0)}" height="${(hh + lw * 4).toFixed(0)}" rx="${lw * 2}" fill="#f2c230"/>${d.svg}`;
  }
  const out = await S(img).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${svg}</svg>`), left: 0, top: 0 }]).jpeg({ quality: 82 }).toBuffer();
  const name = `cash-${crypto.randomBytes(6).toString('hex')}.jpg`;
  fs.writeFileSync(path.join(DATA_DIR, 'uploads', name), out);
  return '/uploads/' + name;
}
async function productPic(p) {
  if (!p?.i) return null;
  try { const { koImage } = await import('./ko-catalog.js'); const u = /^\/img\//.test(p.i) ? `${IMG_HOST}/imgs/640q80/${p.i.slice(5)}` : imgUrl(p.i); return await koImage(u); } catch { return null; }
}
async function doApply(key, pd, say) {
  const live = pd.items.filter((x) => !x.gone);
  if (!live.length) { OWN.delete(key); return say('ما ضل ولا منتج، لغيت.'); }
  const miss = live.filter((x) => x.qty == null || (pd.mode !== 'count' && !(x.qty > 0)));
  if (miss.length) return say(pd.items.length === 1 ? '✏️ ابعت الكمية (رقم) قبل «تم».' : `✏️ ناقص الكمية لـ ${miss.map((x) => x.k + 1).join('، ')}: ابعت «${miss[0].k + 1}=العدد».`);
  const op = pd.op || (pd.op = crypto.randomBytes(10).toString('base64url'));
  const r = await siteCall('/api/cashier/bot-apply', 'cashapply', JSON.stringify({ op, mode: pd.mode, items: live.map((x) => ({ id: x.rank[x.pick], qty: x.qty })) }));
  if (!r || r.error) return say('✗ ' + (r?.error || 'ما قدرت وصل للموقع. ابعت «تم» كمان مرة بعد شوي (ما رح تنحسب مرتين).'));
  OWN.delete(key); LAST.set(key, { op: r.op, at: Date.now() });
  cashLearn(pd.scan, live.map((x) => ({ k: x.ci, id: x.rank[x.pick] }))).catch(() => {});
  cashList(true);
  const lines = (r.items || []).map((x) => `• ${x.name}: ${x.a == null ? `${pd.mode === 'sell' ? 'انباع ' : ''}${x.q} (المخزون مو محسوب، ابعت صورتو مع «جرد العدد» ليصير محسوب)` : pd.mode === 'sell' ? `انباع ${x.q}، صفي بالمخزون ${x.a}` : pd.mode === 'in' ? `انضاف ${x.q}، صار بالمخزون ${x.a}` : `صار بالمخزون ${x.a}${x.b != null ? ` (كان ${x.b})` : ''}`}${x.over ? ' ⚠️ بعت أكتر من المسجّل' : ''}`);
  const fl = (r.flips || []).map((f) => `${f.s ? '🟢 رجع «متوفر» بالموقع' : '🔴 صار «خالص» بالموقع'}: ${f.name}`);
  const alt = pd.auto && pd.items.length === 1 ? (() => { const it = pd.items[0], A = it.rank.filter((_, j) => j !== it.pick).slice(0, 2); return A.length ? ['', 'مو هاد المنتج؟ ابعت «تراجع» وصوّرو مرة تانية.'] : []; })() : [];
  return say([`✅ انسجّل ${{ sell: 'البيع', in: 'المخزون الجديد', count: 'الجرد' }[pd.mode]}:`, ...lines, ...fl, ...alt, '', '↩️ غلط؟ ابعت «تراجع» خلال ساعة'].join('\n'));
}
// say(text, image) ← بيبعت لصاحب المتجر
export async function cashHandle(tenant, contact, { text, mediaUrl }, say, typing) {
  const key = tenant.id + ':' + contact.id, t = digitsAr(String(text || '').trim());
  try {
    const mm = mediaUrl && t.match(MODE_RE);
    if (mm) {
      const mode = modeOf(mm[1]), hint = t.slice(mm[0].length).replace(/^[\s:،,.\-]+/, '').slice(0, 200);
      let buf; try { buf = fs.readFileSync(path.join(DATA_DIR, 'uploads', path.basename(mediaUrl))); } catch { return say('✗ ما وصلتني الصورة منيح، ابعتها كمان مرة.'); }
      typing?.();
      const r = await scanCore({ buf, mode, hint });
      const Lst = await cashList(), byId = new Map((Lst || []).map((p) => [p.id, p]));
      const items = r.items.map((x, k) => ({ k, ci: k, rank: x.rank.filter((id) => byId.has(id)), pick: 0, qty: x.qty ?? (mode === 'sell' && r.items.length === 1 ? 1 : null), sure: x.sure, box: x.box })).filter((x) => x.rank.length);
      if (!items.length) { OWN.delete(key); return say('🤔 ما قدرت لاقي منتج من منتجات الموقع بالصورة. صوّرو من قريب وبضو منيح وابعت كمان مرة، أو استعمل صفحة «الكاشير» بالموقع ودوّر بالاسم.'); }
      items.forEach((x, k) => { x.k = k; });
      const iL = arN(hint).search(/(يسار|شمال)/), iR = arN(hint).search(/يمين/);
      const pd = { mode, at: Date.now(), scan: r.scan, items, ltr: iL >= 0 && (iR < 0 || iL < iR) };
      OWN.set(key, pd);
      // (14/12/2026) «بعت من هاد المنتج 2 قطعة» ← إذا منتج واحد ومتأكد والكمية واضحة: بيتسجّل فوراً وبيقلّك شو صفي
      if (items.length === 1 && items[0].qty != null && (mode === 'count' || items[0].qty > 0) && items[0].sure >= 75) { pd.auto = 1; return doApply(key, pd, say); }
      const msg = summary(pd, byId);
      if (items.length > 1) return say(msg, await annotate(r.img, r.meta, items).catch(() => null));
      return say(msg, await productPic(byId.get(items[0].rank[0])));
    }
    const la = LAST.get(key);
    if (UNDO.test(t) && la) {
      const r = await siteCall('/api/cashier/bot-undo', 'cashundo', JSON.stringify({ op: la.op }));
      if (!r || r.error) return say('✗ ' + (r?.error || 'ما قدرت وصل للموقع، جرّب «تراجع» كمان شوي'));
      LAST.delete(key); cashList(true);
      return say(`↩️ رجّعت العملية: المخزون رجع متل ما كان${r.flips?.length ? `\n${r.flips.map((f) => `${f.s ? '🟢 رجع «متوفر»' : '🔴 رجع «خالص»'}: ${f.name}`).join('\n')}` : ''}`);
    }
    const pd = OWN.get(key); if (!pd) return;
    const Lst = await cashList(), byId = new Map((Lst || []).map((p) => [p.id, p]));
    if (NO.test(t)) { OWN.delete(key); return say('تمام، لغيت. ما انسجّل شي.'); }
    if (YES.test(t)) return await doApply(key, pd, say);
    if (false) {
      const live = pd.items.filter((x) => !x.gone);
      if (!live.length) { OWN.delete(key); return say('ما ضل ولا منتج، لغيت.'); }
      const miss = live.filter((x) => x.qty == null || (pd.mode !== 'count' && !(x.qty > 0)));
      if (miss.length) return say(pd.items.length === 1 ? '✏️ ابعت الكمية (رقم) قبل «تم».' : `✏️ ناقص الكمية لـ ${miss.map((x) => x.k + 1).join('، ')}: ابعت «${miss[0].k + 1}=العدد».`);
      const op = pd.op || (pd.op = crypto.randomBytes(10).toString('base64url'));
      const r = await siteCall('/api/cashier/bot-apply', 'cashapply', JSON.stringify({ op, mode: pd.mode, items: live.map((x) => ({ id: x.rank[x.pick], qty: x.qty })) }));
      if (!r || r.error) return say('✗ ' + (r?.error || 'ما قدرت وصل للموقع. ابعت «تم» كمان مرة بعد شوي (ما رح تنحسب مرتين).'));
      OWN.delete(key); LAST.set(key, { op: r.op, at: Date.now() });
      cashLearn(pd.scan, live.map((x) => ({ k: x.ci, id: x.rank[x.pick] }))).catch(() => {});
      cashList(true);
      const lines = (r.items || []).map((x) => `• ${x.name}: ${x.a == null ? `${x.q} (المخزون مو محسوب، اعمل «جرد» لهالمنتج ليصير محسوب)` : pd.mode === 'count' ? `${x.b == null ? 'صار' : x.b + ' ←'} ${x.a}` : `${x.b == null ? 0 : x.b} ← ${x.a}`}${x.over ? ' ⚠️ بعت أكتر من المسجّل' : ''}`);
      const fl = (r.flips || []).map((f) => `${f.s ? '🟢 رجع «متوفر» بالموقع' : '🔴 صار «خالص» بالموقع'}: ${f.name}`);
      return say([`✅ انسجّل ${{ sell: 'البيع', in: 'المخزون الجديد', count: 'الجرد' }[pd.mode]}:`, ...lines, ...fl, '', '↩️ غلط؟ ابعت «تراجع» خلال ساعة'].join('\n'));
    }
    // تصحيح
    const one = pd.items.length === 1, it0 = pd.items[0];
    let m;
    if (one && /^\d+$/.test(t)) it0.qty = Math.min(100000, +t);
    else if (one && pd.mode === 'count' && /^(خالص|خالصة|خالصه|خلصت|صفر)$/.test(t)) it0.qty = 0;
    else if (one && /^[بجد]$/u.test(t)) { const A = it0.rank.map((_, j) => j).filter((j) => j !== it0.pick); const j = A[letIdx(t)]; if (j == null) return say('الحرف مو بالقائمة.'); it0.pick = j; it0.sure = 100; }
    else if ((m = t.match(/^(\d+)\s*[=:×x*]\s*(\d+)$/))) { const it = pd.items[+m[1] - 1]; if (!it || it.gone) return say('رقم المنتج مو بالقائمة.'); it.qty = Math.min(100000, +m[2]); }
    else if ((m = t.match(/^(\d+)\s*([بجد])$/u))) { const it = pd.items[+m[1] - 1]; if (!it || it.gone) return say('رقم المنتج مو بالقائمة.'); const A = it.rank.map((_, j) => j).filter((j) => j !== it.pick); const j = A[letIdx(m[2])]; if (j == null) return say('الحرف مو بالقائمة.'); it.pick = j; it.sure = 100; }
    else if ((m = t.match(/^(?:شيل\s*(\d+)|(\d+)\s*شيل)$/))) { const it = pd.items[+(m[1] || m[2]) - 1]; if (!it) return say('رقم المنتج مو بالقائمة.'); it.gone = true; }
    else if (/^\d+$/.test(t)) return say(`عندك ${pd.items.length} منتجات: ابعت «رقم المنتج=الكمية»، متل «1=${t}».`);
    else return;
    pd.at = Date.now();
    return say(summary(pd, byId));
  } catch (e) {
    console.error('[cashier]', e.message);
    return say('✗ ما قدرت كمّل: ' + e.message.slice(0, 160));
  }
}
