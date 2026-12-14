// كود تأكيد رقم الزبون لمتجر KO SPORT: الموقع بيطلب، والمنصة بتبعت الكود على الواتساب من رقمها.
// ما في أي مفتاح سري مشترك: الموقع بيوقّع الطلب بمفتاحه الخاص، ونحنا منتحقق بالمفتاح العام يلي بينشره الموقع نفسه.
import crypto from 'node:crypto';
import { getSetting } from './db.js';
import { sendFromPlatform, sendFromPlatformId, sendCopyFromPlatform, sendDocFromPlatform, platformHasWa, intl } from './notify.js';
import { rateLimit } from './security.js';
import { HttpError } from './http.js';

const need = (c, s, m) => { if (!c) throw new HttpError(s, m); };
// المفتاح العام تبع الموقع: منجيبو من أكتر من عنوان (ko-sport.pages.dev بيضل شغّال حتى لو DNS عالموبايل ما حلّ ko-sport.online)
// ومنحفظو بملف، فإذا النت أو DNS وقع لحظة، منكمّل بآخر مفتاح معروف. (المفتاح ما بيتغيّر إلا إذا انمسح من الموقع)
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';
const KEY_FILE = path.join(DATA_DIR, 'ko-otp-key.json');
const origins = () => [...new Set([String(getSetting('ko_otp_origin', '') || '').replace(/\/$/, ''), 'https://ko-sport.pages.dev', 'https://ko-sport.online'].filter(Boolean))];
let key = null, keyAt = 0, keyJwk = null;
try { keyJwk = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')); key = crypto.createPublicKey({ key: keyJwk, format: 'jwk' }); } catch {}
async function pubKey(force) {
  if (key && !force && Date.now() - keyAt < 3600_000) return key;
  let lastErr = null;
  for (const o of origins()) {
    try {
      const r = await fetch(o + '/api/acct/otp-key', { signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      key = crypto.createPublicKey({ key: j.jwk, format: 'jwk' }); keyAt = Date.now(); keyJwk = j.jwk;
      try { fs.writeFileSync(KEY_FILE, JSON.stringify(j.jwk)); } catch {}
      return key;
    } catch (e) { lastErr = o + ': ' + (e.cause?.code || e.message); }
  }
  if (key) { keyAt = Date.now() - 3000_000; console.log('[ko-otp] could not refresh the site key (' + lastErr + ') — using the saved one'); return key; }
  console.error('[ko-otp] cannot get the site key:', lastErr);
  throw new HttpError(503, 'ما قدرنا نجيب مفتاح الموقع');
}
const seen = new Map();
setInterval(() => { const n = Date.now(); for (const [k, t] of seen) if (n - t > 300_000) seen.delete(k); }, 300_000).unref();

async function verify(str, sig) {
  const data = Buffer.from(str), s = Buffer.from(String(sig || ''), 'base64url');
  const ok = async force => crypto.verify('sha256', data, { key: await pubKey(force), dsaEncoding: 'ieee-p1363' }, s);
  return (await ok(false)) || (await ok(true));
}
function fresh(ts, nonce) {
  need(/^[A-Za-z0-9_-]{8,40}$/.test(nonce || ''), 400, 'طلب ناقص');
  need(Math.abs(Date.now() - Number(ts)) < 600_000, 400, 'انتهى وقت الطلب'); // 10 دقايق: ساعة الموبايل ممكن تكون مزاحة شوي
  need(!seen.has(nonce), 409, 'مكرر');
}

// (2/12/2026) مفتاح توقيع البوت (ECDSA P-256): بيتولّد مرة وحدة عالسيرفر وما بيطلع منو. المفتاح العام منشور على /api/otp/bot-pub،
// والموقع بيتأكد فيه إنو «الرمز X تأكّد للرقم Y» جاي من البوت فعلاً، فما بيحتاج يرجع يسأل البوت (أقل نقطة فشل وحدة)
const BOT_KEY_FILE = path.join(DATA_DIR, 'ko-bot-sign.json');
let botPriv = null, botPubJwk = null;
try { const k = JSON.parse(fs.readFileSync(BOT_KEY_FILE, 'utf8')); botPriv = crypto.createPrivateKey({ key: k.priv, format: 'jwk' }); botPubJwk = k.pub; } catch {}
if (!botPriv) {
  const kp = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  botPriv = kp.privateKey; botPubJwk = kp.publicKey.export({ format: 'jwk' });
  try { fs.writeFileSync(BOT_KEY_FILE, JSON.stringify({ priv: kp.privateKey.export({ format: 'jwk' }), pub: botPubJwk }), { mode: 0o600 }); } catch (e) { console.error('[ko-otp] cannot save the bot key', e.message); }
}
export const botPub = () => ({ jwk: botPubJwk });
// (13/12/2026) الكاشير: أي طلب للموقع موقّع بمفتاح البوت (القائمة، تسجيل البيع/المخزون/الجرد، التراجع)
export const botSignStr = (str) => crypto.sign('sha256', Buffer.from(String(str)), { key: botPriv, dsaEncoding: 'ieee-p1363' }).toString('base64url');
// (2/12/2026) طلب «اشتغل على صورة جملة» للموقع: موقّع بنفس مفتاح البوت
export function botSignWork() {
  const ts = Date.now();
  return { ts, sig: crypto.sign('sha256', Buffer.from(`wswork|${ts}`), { key: botPriv, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
}
// (5/12/2026) صورة من مجموعة الجملة للموقع: التوقيع على بصمة الصورة نفسها (sha256) والـ dHash
export function botSignAcctRecent() {
  const ts = Date.now();
  return { ts, sig: crypto.sign('sha256', Buffer.from(`acctrecent|${ts}`), { key: botPriv, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
}
export function botSignWsList() {
  const ts = Date.now();
  return { ts, sig: crypto.sign('sha256', Buffer.from(`wsorigs|${ts}`), { key: botPriv, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
}
export function botSignWsAdd(hx, ph) {
  const ts = Date.now();
  return { ts, sig: crypto.sign('sha256', Buffer.from(`wsadd|${ts}|${hx}|${ph}`), { key: botPriv, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
}
export function botSignDone(t, phone) {
  const ts = Date.now(), p = String(phone || '').replace(/\D/g, '');
  const sig = crypto.sign('sha256', Buffer.from(`wadone|${t}|${p}|${ts}`), { key: botPriv, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return { phone: p, ts, sig };
}
// الحارس: كم رمز انفتح من أكتر من 50 ثانية (لحد 10 دقايق) ولسا ما وصلت رسالتو، وما وصل ولا رسالة للبوت من بعد ما انفتح
export function koWaiting(lastMsgAt) {
  const n = Date.now(); let c = 0;
  for (const v of open.values()) if (!v.phone && !v.hidden && n - v.at > 12_000 && n - v.at < 600_000 && lastMsgAt < v.at) c++; // (14/12/2026) 50 ← 12 ثانية: إعادة الاتصال بتاخد 3 ثواني والرسالة بتوصل مع التراكم
  return c;
}

// «سجّل بالواتساب»: الموقع بيفتح رمز (KO-XXXXXX)، الزبون بيبعتو من واتسابو لرقم المتجر، فمنعرف رقمو أكيد
const open = new Map(); // رمز → { at, phone }
const early = new Map(); // رمز وصل بالواتساب قبل ما الموقع يلحق يفتحو (ثواني) → { at, phone }
// (24/11/2026) الرمز بيضل 6 ساعات (كان 20 دقيقة): الزبون ممكن يبعت الرسالة بعد شوي، والموقع بيسأل عنو لما ترجع الصفحة
setInterval(() => { const n = Date.now(); for (const [k, v] of open) if (n - v.at > 6 * 3600_000) open.delete(k); for (const [k, v] of early) if (n - v.at > 6 * 3600_000) early.delete(k); }, 60_000).unref();
// طلب جديد بموقع KO SPORT: الموقع بيبعت نص الطلب موقّع، والمجيب بيبعتو واتساب لأرقام صاحب المتجر (صاحب المتجر، 5 تشرين التاني 2026)
export async function koNotify(body) {
  const { to, text, ts, nonce, sig } = body || {};
  const n = intl(to || '');
  need(n.length >= 9 && typeof text === 'string' && text.length > 0 && text.length < 6000, 400, 'ناقص'); fresh(ts, nonce);
  need(await verify(`notify|${n}|${text}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  // (2/12/2026) صاحب المتجر: «ابعت كل طلبات المفرق من الموقع لـ 0938061350، هاد مدير المبيعات»
  const allowed = [...(getSetting('ko_order_notify', ['963938986875']) || []), '963938061350'].map(x => intl(x));
  need(allowed.includes(n), 403, 'الرقم مو مسموح');
  const ok = await sendFromPlatform(n, text);
  console.log(`[ko-notify] order message to ${n}: ${ok ? 'sent' : 'NOT sent'}`);
  return { ok };
}
// (1/12/2026) الموقع بيسأل: رسالة الكود لهالرقم وصلت لموبايلو (صحّين)؟ موقّع متل باقي الطلبات
export async function koDelivered(body) {
  const { phone, ts, nonce, sig } = body || {};
  const n = intl(phone || '');
  need(n.length >= 9, 400, 'ناقص'); fresh(ts, nonce);
  need(await verify(`delivered|${n}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  const B = await import('./whatsapp/baileys.js');
  return { delivered: B.deliveredAt(n) };
}
// (1/12/2026) رسالة «تأكّد حسابك» للزبون بعد ما يسجّل بموقع KO SPORT ويكتب الكود (صاحب المتجر: «لما يسجّل ينبعت على رقمو الواتس رسالة التأكيد»).
// الموقع بيبعت النص موقّع؛ الرقم نفسو تأكّد بالكود قبل. حد: 3 رسائل باليوم لكل رقم
export async function koWelcome(body) {
  const { to, text, ts, nonce, sig } = body || {};
  const n = intl(to || '');
  need(n.length >= 9 && typeof text === 'string' && text.length > 0 && text.length < 800, 400, 'ناقص'); fresh(ts, nonce);
  need(await verify(`welcome|${n}|${text}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  need(rateLimit('koWelcome:' + n, 3, 86400_000), 429, 'كتير');
  const ok = await sendFromPlatform(n, text);
  console.log(`[ko-welcome] account confirmed message to ${n}: ${ok ? 'sent' : 'NOT sent'}`);
  return { ok };
}
// (6/12/2026) «خبّرني لما يرجع» بموقع KO SPORT: الموقع بيبعت نص الرسالة موقّع لرقم زبون كبس الزر على منتج خالص، ولما رجع توفّر.
// كل الروابط بالنص لازم تكون لموقع KO SPORT. الرسالة بتنحط بطابور (ko-stock.js) بيبعت على مهل، فالرد هون فوري
export async function koStock(body) {
  const { to, text, ts, nonce, sig } = body || {};
  const n = intl(to || '');
  need(n.length >= 9 && typeof text === 'string' && text.length > 0 && text.length < 2000, 400, 'ناقص'); fresh(ts, nonce);
  need(await verify(`stock|${n}|${text}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  const links = text.match(/https?:\/\/\S+/g) || [];
  need(links.length > 0 && links.every((u) => /^https:\/\/(ko-sport\.online|ko-sport\.pages\.dev)\//.test(u)), 400, 'رابط مو مسموح');
  const { enqueueStock } = await import('./ko-stock.js');
  const r = enqueueStock(n, text);
  console.log(`[ko-stock] ${n}: ${r}`);
  need(r !== 'error' && r !== 'full', 503, 'الطابور مليان');
  return { ok: true, r };
}
// ملف PDF برنامج التمرين («اعمل برنامجك» بموقع KO SPORT، 23/11/2026): الموقع بيبعت رقم الزبون (من حسابو المتأكد) ورابط الملف موقّعين،
// والمجيب بيبعت الملف كملف PDF عالواتساب. الرابط لازم يكون من موقع KO SPORT نفسو (/api/exlib/pdf/…).
export async function koPdf(body) {
  const { to, url, ts, nonce, sig } = body || {};
  const n = intl(to || '');
  need(n.length >= 9 && /^https:\/\/(ko-sport\.online|ko-sport\.pages\.dev)\/api\/exlib\/pdf\/[a-f0-9]{24}\/[\w.-]+\.pdf$/.test(url || ''), 400, 'ناقص'); fresh(ts, nonce);
  need(await verify(`pdf|${n}|${url}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  const ok = await sendDocFromPlatform(n, url, 'برنامجي-KO-SPORT.pdf', '📄 برنامجك التدريبي من KO SPORT 💪\nاكبس عالملف لتفتحو أو تحفظو.');
  console.log(`[ko-pdf] program pdf to ${n}: ${ok ? 'sent' : 'NOT sent'}`);
  return { ok };
}
// أسماء زباين الموقع (حساب جديد، أو كل الحسابات مرة وحدة): الموقع بيبعتها موقّعة، والمجيب بيحفظ الرقم باسمو بدل «زبون XXXX»
export async function koContacts(body) {
  const { text, ts, nonce, sig } = body || {};
  need(typeof text === 'string' && text.length > 2 && text.length < 200_000, 400, 'ناقص'); fresh(ts, nonce);
  need(await verify(`contacts|${text}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  let list = []; try { list = JSON.parse(text); } catch {} need(Array.isArray(list), 400, 'ناقص');
  const { siteNames } = await import('./whatsapp/baileys.js');
  const KO = Number(process.env.KO_TENANT_ID || 1);
  const n = siteNames(KO, list.slice(0, 3000).map(x => ({ phone: intl(x.phone || ''), name: x.name, fix: !!x.fix }))); // fix: اسم أكّدو صاحب المتجر من الهوية (بيكتب فوق الاسم الوهمي)
  console.log(`[ko-contacts] ${n} names from the site`);
  return { ok: true, n };
}
export async function koOpen(body) {
  try { return await koOpen_(body); } catch (e) { console.error('[ko-otp] open failed:', e.message, '| clock skew ms:', Date.now() - Number(body?.ts)); throw e; }
}
async function koOpen_(body) {
  const { t, ts, nonce, sig } = body || {};
  need(/^[A-Z0-9]{6}$/.test(t || ''), 400, 'رمز غلط'); fresh(ts, nonce);
  need(await verify(`open|${t}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  need(open.size < 20000, 429, 'كتير');
  if (!open.has(t)) open.set(t, { at: Date.now(), phone: early.get(t)?.phone || '', hidden: !!early.get(t)?.hidden });
  import('./whatsapp/baileys.js').then((B) => B.koPoke && B.koPoke()).catch(() => {}); // (14/12/2026) «أنا نشِط» لواتساب فوراً: رسالة الزبون بتوصل بلحظتها
  early.delete(t);
  return { ok: true };
}
export async function koClaim(body) {
  try { return await koClaim_(body); } catch (e) { console.error('[ko-otp] claim failed:', e.message, '| clock skew ms:', Date.now() - Number(body?.ts)); throw e; }
}
async function koClaim_(body) {
  const { t, ts, nonce, sig } = body || {};
  need(/^[A-Z0-9]{6}$/.test(t || ''), 400, 'رمز غلط'); fresh(ts, nonce);
  need(await verify(`claim|${t}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  const o = open.get(t) || early.get(t);
  return { ok: true, known: !!o, phone: o?.phone || '', hidden: !!(o && !o.phone && o.hidden) };
}
// من رسائل الواتساب الواصلة لرقم المتجر: إذا فيها رمز مفتوح، منسجّل رقم المرسل. بيرجع true إذا الرسالة كانت رمز تأكيد
export function waClaim(text, phone, hidden) {
  const m = String(text || '').toUpperCase().match(/KO-([A-Z0-9]{6})\b/);
  if (m && !phone && hidden) { // رقم مخفي: منعلّم الرمز «وصل بلا رقم»
    const o = open.get(m[1]) || (early.size < 10000 ? (early.set(m[1], { at: Date.now(), phone: '' }), early.get(m[1])) : null); // (1/12) بعد إعادة التشغيل الرمز بينسى، فمنعلّمو دايماً
    if (!o) return false;
    o.hidden = true; console.log('[ko-otp] code', m[1], 'came from a hidden number'); return true;
  }
  if (!m || !phone) { console.log('[ko-otp] message has a code but no usable number', !!m, phone || ''); return false; }
  const o = open.get(m[1]);
  if (!o) { if (early.size < 10000) { early.set(m[1], { at: Date.now(), phone }); console.log('[ko-otp] code', m[1], 'before the site opened it:', phone); return true; } return false; }
  if (!o.phone) o.phone = phone;
  console.log('[ko-otp] number confirmed for code', m[1], phone);
  return true;
}

export async function koOtp(body) {
  const { phone, code, ts, nonce, sig } = body || {};
  need(/^(09\d{8}|\+[1-9]\d{7,14})$/.test(phone || '') && /^\d{6}$/.test(code || '') && /^[A-Za-z0-9_-]{8,40}$/.test(nonce || '') && sig, 400, 'طلب ناقص');
  need(Math.abs(Date.now() - Number(ts)) < 120_000, 400, 'انتهى وقت الطلب');
  need(!seen.has(nonce), 409, 'مكرر');
  const data = Buffer.from(`${phone}|${code}|${ts}|${nonce}`), s = Buffer.from(String(sig), 'base64url');
  const ok = async force => crypto.verify('sha256', data, { key: await pubKey(force), dsaEncoding: 'ieee-p1363' }, s);
  need((await ok(false)) || (await ok(true)), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  need(rateLimit('koOtp:' + phone, 5, 3600_000), 429, 'كتير');
  // (1/12/2026) صاحب المتجر: «إذا غيّر رقم الواتس… هاد الرقم ما انسجّل بالموقع، ضع نفس رقم الواتساب»: الرقم يلي ما عليه واتساب منرفضو برسالة واضحة
  // (قبل كان الكود ما يوصل، والموقع يعمل الحساب بلا تأكيد على رقم ما عليه واتساب). null = ما منعرف (واتساب ما رد): منكمّل عادي
  if ((await platformHasWa(phone)) === false) { console.log('[ko-otp] no WhatsApp on', intl(phone)); need(false, 404, 'nowa'); }
  // ✅ رسالة وحدة فيها الكود وزر «📋 نسخ الكود» (صاحب المتجر، 9 تشرين التاني 2026)
  // إذا الزر ما انبعت: الرسالتين العاديتين
  // (1/12/2026، فحص [dprobe] لرقم صاحب المتجر) زر «📋 نسخ الكود» صار واتساب يوصّلو للموبايل بس ما يعرضو بأي شكل (القديم والجديد):
  // بدالو بيطلع «يستخدم هذا النشاط التجاري الآن خدمة محمية توفرها شركة Meta». الزر الرسمي من WhatsApp Business Platform بس، وسوريا ممنوعة منها.
  // فالكود صار نص عادي (بيوصل دايماً) ومعو **رابط تأكيد بكبسة وحدة** (?v=<رقم>-<كود>) بيأكّد الحساب أو الدخول بلا نسخ ولصق،
  // وبعدها الكود لحالو برسالة لينسخ بكبسة مطوّلة. الزر بيضل تجربة ورا الإعداد ko_copy_btn3 (مطفي)
  // (1/12/2026 مسا) جرّبنا الشكل القديم كمان لرقم صاحب المتجر: ضل «صح واحد» (ما وصل للموبايل). واتساب صار يمنع الأزرار من الأرقام العادية،
  // فالزر مطفي (ko_copy_btn4) والكود بيروح نص + رابط (بيوصل دايماً)
  const r1 = getSetting('ko_copy_btn4', false) ? await sendCopyFromPlatform(intl(phone), `✅ كود تأكيد حسابك\nبمتجر KO SPORT\n\n*${code}*\n\nاكبس «📋 نسخ الكود» والصقو بالموقع. صالح لـ 10 دقايق.`, code).catch(() => false) : false;
  const btn = r1 === 'ok' || r1 === true;
  let sent = btn;
  if (btn) {
    const site = String(getSetting('ko_site_url', 'https://ko-sport.online')).replace(/\/+$/, '');
    await sendFromPlatform(intl(phone), `👈 أو اكبس هالرابط وبيتأكّد لحالو:\n${site}/?v=${encodeURIComponent(phone)}-${code}`).catch(() => {});
  } else {
    const site = String(getSetting('ko_site_url', 'https://ko-sport.online')).replace(/\/+$/, '');
    const link = `${site}/?v=${encodeURIComponent(phone)}-${code}`;
    const r0 = await sendFromPlatformId(intl(phone), `✅ كود تأكيد حسابك بمتجر KO SPORT: *${code}*\n\n👈 اكبس هالرابط وبيتأكّد لحالو:\n${link}\n\nأو انسخ الكود من الرسالة الجاية والصقو بالموقع. صالح لـ 10 دقايق.`);
    sent = !!r0;
    if (r0?.id) { try { const B = await import('./whatsapp/baileys.js'); B.watchDelivery(r0.tid, r0.id, intl(phone)); } catch {} } // «بمجرد وصول الرسالة بيتأكّد»
    if (sent) await sendFromPlatform(intl(phone), code);
  }
  console.log('[ko-otp] code to', intl(phone), btn ? 'with copy button' : sent ? 'as text' + (r1 === 'rejected' ? ' (button rejected)' : '') : 'NOT sent');
  need(sent, 503, 'الواتساب مو متصل هلق');
  return { ok: true };
}

// الرسائل يلي وصلت والجهاز احتياط (ساكت): منحفظها، وأول ما يستلم منأكّدها ومنرد عليها
const later = [];
export function holdForLater(item) { if (later.length < 500) later.push({ ...item, at: Date.now() }); }
export function takeLater() { const n = Date.now(), out = later.filter(x => n - x.at < 24 * 3600_000); later.length = 0; return out; }

// (13/12/2026) الكاشير بصفحة الموقع: الموقع بيبعت صورة صاحب المتجر موقّعة، والبوت بيتعرّف عليها (Gemini المجاني) وبيرجّع المنتجات
export async function koCashScan(body) {
  const { img, mode, hint, ts, nonce, sig } = body || {};
  need(typeof img === 'string' && img.length > 1000 && img.length < 6_000_000, 400, 'الصورة ناقصة'); fresh(ts, nonce);
  const hx = crypto.createHash('sha256').update(img).digest('hex');
  need(await verify(`cashscan|${hx}|${String(mode ?? '')}|${String(hint ?? '')}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  const { cashScan } = await import('./ko-cashier.js');
  try { return await cashScan({ buf: Buffer.from(img, 'base64'), mode: ['sell', 'in', 'count'].includes(mode) ? mode : 'sell', hint: String(hint || '').slice(0, 200) }); }
  catch (e) { console.error('[cashier] scan', e.message); throw new HttpError(422, 'ما قدرت اتعرّف هلق: ' + String(e.message || '').slice(0, 120)); }
}
// صاحب المتجر أكّد من صفحة الموقع: الصورة المقصوصة بتصير مرجع للمنتج (البوت بيتعلّم)
export async function koCashLearn(body) {
  const { p, ts, nonce, sig } = body || {};
  need(typeof p === 'string' && p.length < 5000, 400, 'ناقص'); fresh(ts, nonce);
  need(await verify(`cashlearn|${p}|${ts}|${nonce}`, sig), 403, 'توقيع غلط');
  seen.set(nonce, Date.now());
  let x = {}; try { x = JSON.parse(p) || {}; } catch {}
  const { cashLearn } = await import('./ko-cashier.js');
  return { ok: true, n: await cashLearn(String(x.scan || ''), Array.isArray(x.picks) ? x.picks.slice(0, 12) : []) };
}
