// عقل المنصة: استقبال الرسائل، بناء السياق، سؤال الذكاء الاصطناعي، وتنفيذ الرد والطلبات
import { q, bumpUsage, getSetting } from './db.js';
// صاحب المتجر (1 تشرين التاني 2026): المجيب ما بيرد بصوت أبداً — بيسمع الصوتية وبيرد برسالة مكتوبة. بيرجع بالإعداد voice_replies = true
const voiceRepliesOn = () => { try { return getSetting('voice_replies', false) === true; } catch { return false; } };
import { emit } from './events.js';
import { getTenant, aiAllowance, subscriptionExpired } from './tenants.js';
import { trialStatus } from './trial.js';
import { chat, resolveAI, parseJSON, brainRest } from './ai.js';
import { searchProducts, catalogSummary, featuredProducts, productForAI } from './products.js';
import { isKoTenant, koSearch, koFeatured, koGet, koCaption, koFresh, koSent, koMentioned, koCleanReply, koImage, koSpellNote, koIdsInText, koHistoryText, koColors, ASKS_COLOR, koAskedSpec, koMatchSpec, koManagerMsg, ASKS_PHOTO, koLearn, koLearnedNote, koStripColors, KO_CARDS, ASKS_PRODUCT, koWant, koByName, koCardsIn, koQuoted, koShipLine, koRate, koCatSummary, koFee, koLinked, koWays } from './ko-catalog.js';
import { Live as C } from './ko-live.js';
import { koPend, koPendDel, koOrderAnswer, koOrderDraft, koOrderNag, koOrderNote } from './ko-order.js';
import { normalize, clamp, phoneFromJid } from './text.js';
import { sendToCustomer, saveContact, realName, setRealName, bookName, status as waStatus } from './whatsapp/index.js';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';
import { isActive } from './failover.js';
import { koMenu, koMenuHint, koMenuOpen } from './ko-menu.js';
import { similarExamples, learnFromLive } from './style.js';
import { editImage, EDIT_WORDS } from './imageedit.js';
import { productsWants, productsHandle } from './wa-products.js';

// منتعلّم من رد صاحب المتجر بعد ما يخلص كتابة (دقيقة ونص بعد آخر رسالة إله)
const learnTimers = new Map();
function scheduleLearn(tenant, contactId) {
  if (tenant.settings.learn_from_replies === false) return;
  const key = tenant.id + ':' + contactId;
  clearTimeout(learnTimers.get(key));
  learnTimers.set(key, setTimeout(() => {
    learnTimers.delete(key);
    try { learnFromLive(tenant.id, contactId); } catch (e) { console.error('[learn]', e.message); }
  }, 90_000));
}

const HISTORY = 24;
const state = new Map(); // key -> { timer, running, again, first, redo }
const now = () => Math.floor(Date.now() / 1000);

// ===== (25/12/2026) الزباين يلي ناطرين جواب: محفوظين بقاعدة البيانات، فإذا الذكاء وقف أو البوت عاد التشغيل بنص الرد، منرجع نرد عليهن =====
const WAIT_VIA = 'انتظار'; // رسالة «ثواني وبرد عليك»: بتبين باللوحة، بس ما بتنحسب جواب
const LATE = 600;          // رسالة عمرها أكتر من 10 دقايق (كان البوت طافي): منعتذر عن التأخير
const KEEP = 24 * 3600;    // أقدم من يوم: ما منرد لحالنا، منخبّر صاحب المتجر
const lastReal = (cid) => q.get("SELECT id, direction, sender, body, created_at FROM messages WHERE contact_id = ? AND COALESCE(ai_via, '') <> ? ORDER BY id DESC LIMIT 1", cid, WAIT_VIA);
const unanswered = (cid) => q.all(`SELECT id, body, media_url, created_at FROM messages WHERE contact_id = ? AND direction = 'in' AND id > COALESCE((SELECT MAX(id) FROM messages WHERE contact_id = ? AND direction = 'out' AND COALESCE(ai_via, '') <> ?), 0) ORDER BY id DESC LIMIT 30`, cid, cid, WAIT_VIA).reverse();
const owe = (tenant, contact, at, nextAt) => q.run('INSERT INTO waiting (contact_id, tenant_id, since, next_at) VALUES (?, ?, ?, ?) ON CONFLICT(contact_id) DO UPDATE SET next_at = excluded.next_at', contact.id, tenant.id, at, nextAt);
const paid = (cid) => q.run('DELETE FROM waiting WHERE contact_id = ?', cid);

// ===== جهات الاتصال والرسائل =====
export function upsertContact(tenantId, { jid, phone, name }) {
  let c = q.get('SELECT * FROM contacts WHERE tenant_id = ? AND jid = ?', tenantId, jid);
  if (!c) {
    const r = q.run('INSERT INTO contacts (tenant_id, jid, phone, name) VALUES (?, ?, ?, ?)', tenantId, jid, phone || phoneFromJid(jid), name || null);
    c = q.get('SELECT * FROM contacts WHERE id = ?', r.lastInsertRowid);
  } else if ((name && !c.name) || (phone && phone !== c.phone)) {
    q.run('UPDATE contacts SET name = COALESCE(name, ?), phone = COALESCE(?, phone) WHERE id = ?', name || null, phone || null, c.id);
    c = q.get('SELECT * FROM contacts WHERE id = ?', c.id);
  }
  return c;
}

export function logMessage(tenantId, contactId, { direction, sender, body, media_url = null, wa_id = null, ai_via = null, at = 0 }) {
  const r = q.run('INSERT INTO messages (tenant_id, contact_id, direction, sender, body, media_url, wa_id, ai_via, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    tenantId, contactId, direction, sender, body ?? '', media_url, wa_id, ai_via, at || now());
  q.run(`UPDATE contacts SET last_message = ?, last_at = unixepoch(), unread = CASE WHEN ? = 'in' THEN unread + 1 ELSE unread END WHERE id = ?`,
    clamp(body || (media_url ? '📷 صورة' : ''), 200), direction, contactId);
  bumpUsage(tenantId, direction === 'in' ? 'msgs_in' : 'msgs_out');
  const msg = q.get('SELECT * FROM messages WHERE id = ?', r.lastInsertRowid);
  emit(tenantId, 'message', { contact_id: contactId, message: msg });
  return msg;
}

// ===== نقطة الدخول: كل رسالة واردة من واتساب بتمر من هون =====
// at = وقت الرسالة الحقيقي إذا وصلت متأخرة (كان البوت طافي)
export function handleInbound(tenantId, { jid, phone, name, text, waId, fromMe = false, mediaNote = null, mediaUrl = null, at = 0 }) {
  const tenant = getTenant(tenantId);
  if (!tenant) return;
  // ميتا أحياناً بتعيد إرسال نفس الرسالة — منتجاهل المكرر
  if (waId && q.get('SELECT 1 FROM messages WHERE tenant_id = ? AND wa_id = ?', tenantId, waId)) return;
  const contact = upsertContact(tenantId, { jid, phone, name: fromMe ? null : name });
  const body = [text, mediaNote].filter(Boolean).join('\n');

  if (fromMe) {
    // صاحب المتجر رد بنفسه من موبايله → البوت بيسكت لهالعميل فترة
    logMessage(tenantId, contact.id, { direction: 'out', sender: 'human', body, wa_id: waId, at });
    scheduleLearn(tenant, contact.id);
    const mins = Number(tenant.settings.human_takeover_minutes) || 0;
    // رسالة تلقائية من واتساب بزنس (رسالة الغياب/الترحيب) مو رد حقيقي منك: ما منوقّف البوت
    const lastIn = q.get("SELECT created_at FROM messages WHERE tenant_id = ? AND contact_id = ? AND direction = 'in' ORDER BY id DESC LIMIT 1", tenantId, contact.id);
    const lastInT = lastIn ? (typeof lastIn.created_at === 'number' ? lastIn.created_at * (lastIn.created_at < 1e12 ? 1000 : 1) : Date.parse(String(lastIn.created_at).replace(' ', 'T') + (/[zZ+]/.test(String(lastIn.created_at)) ? '' : 'Z'))) : 0;
    const autoMsg = /غير متوفرين|مو متوفرين|خارج (أوقات|ساعات)? ?الدوام|الدوام م[نـ]|شكراً لتواصلك|سنرد عليك|منرد عليك بأقرب/.test(body) || (lastInT && Date.now() - lastInT < 4000);
    if (autoMsg) console.log(`[agent] tenant ${tenantId}: auto-reply from WhatsApp Business — bot keeps replying`);
    if (!autoMsg) { // إنسان رد: المحادثة صارت معو، والبوت ما بيرجع لحالو إلا على رسالة جديدة بعد ما تخلص ساعتو
      paid(contact.id); q.run('UPDATE contacts SET needs_human = 0 WHERE id = ? AND needs_human = 1', contact.id);
      const until = (at || now()) + mins * 60;
      if (mins > 0 && until > now()) q.run('UPDATE contacts SET bot_paused_until = MAX(bot_paused_until, ?) WHERE id = ?', until, contact.id);
      emit(tenantId, 'contact', { contact_id: contact.id });
    }
    return;
  }

  logMessage(tenantId, contact.id, { direction: 'in', sender: 'customer', body, media_url: mediaUrl, wa_id: waId, at });
  // تعديل الصور عالواتس ملغى نهائياً (صاحب المتجر طلب). الصور بتنعامل متل أي رسالة عادية
  if (false && isOwner(tenant, contact) && ownerImageCommand(tenant, contact, text, mediaUrl)) return;
  if (!isActive()) return; // الموبايل الاحتياط: بيسجّل الرسالة بس، الكمبيوتر هوي يلي بيرد
  // (16/12/2026) الكاشير انشال نهائياً بطلب صاحب المتجر («شيل الكاشير»)
  // صاحب المتجر بيدير منتجات موقعو من الواتساب (صورة + اسم + سعر، احذف، غيّر سعر…)
  if (productsWants(tenant, contact, { text, mediaUrl })) {
    productsHandle(tenant, contact, { text, mediaUrl, mediaNote }, t => t && send(tenant, contact, { text: t, via: 'منتجات الموقع' }).catch(e => console.error('[wa-products] send', e.message)));
    return;
  }
  // الزبون ناطر جواب: منحفظو قبل أي شي. (وضع التجربة أو البوت موقوف أو عم يحكي مع صاحب المتجر: مو شغل البوت)
  const t0 = at || now(), late = t0 < now() - LATE;
  if (t0 < now() - KEEP) { tooOld(tenant, contact, body); return; }
  if (!canBotReply(tenant, contact)) owe(tenant, contact, t0, late ? now() + 5 : now() + 45);
  else if (contact.needs_human && contact.bot_paused_until > now() && contact.bot_paused_until < now() + 3700) owe(tenant, contact, t0, contact.bot_paused_until + 5); // حوّلناه لموظف: إذا ما حدا رد خلال ساعة، البوت بيرجع يساعدو
  if (late) return; // sweepWaiting بيرد عليهن على مهل (4 سوا)، مو كلهن بنفس اللحظة
  scheduleReply(tenant, contact.id, { text, media: !!(mediaNote || mediaUrl) });
}

// ===== صاحب المتجر بيعدّل صور بالكلام =====
const lastImage = new Map(); // tenant:contact → آخر صورة (الأصلية أو المعدّلة)
function isOwner(tenant, contact) {
  const owners = parseNumbers([tenant.settings.owner_numbers, tenant.settings.notify_number].filter(Boolean).join(','));
  const mine = [contact.phone, phoneFromJid(contact.jid)].filter(Boolean);
  return owners.length > 0 && owners.some(a => mine.some(m => m === a || m.endsWith(a.replace(/^0+/, '')) || a.endsWith(m)));
}
function ownerImageCommand(tenant, contact, text, mediaUrl) {
  const key = `${tenant.id}:${contact.id}`;
  const req = String(text || '').trim();
  if (mediaUrl && !req) { // صورة بدون كلام: منحفظها ومنسأل
    lastImage.set(key, mediaUrl);
    ownerReply(tenant, contact, '📷 وصلت الصورة. شو بدك عدّل فيها؟ مثلاً: "خلي الخلفية بيضا" أو "اعملها إعلان بسعر 25$"');
    return true;
  }
  const img = mediaUrl || (EDIT_WORDS.test(req) ? lastImage.get(key) : null);
  if (!img || !req) return false;
  lastImage.set(key, img);
  (async () => {
    await ownerReply(tenant, contact, '🎨 عم عدّل الصورة، لحظات…');
    try {
      const r = await editImage(tenant, img, req);
      lastImage.set(key, r.url); // التعديل الجاي بيكمّل على النتيجة
      console.log(`[image] tenant ${tenant.id}: edited by ${r.by}: ${r.prompt.slice(0, 80)}`);
      await send(tenant, contact, { image: r.url, text: '✅ هي التعديل. إذا بدك تغيير كمان اكتبلي شو.', via: r.by });
    } catch (e) {
      console.error(`[image] tenant ${tenant.id}: ${e.message}`);
      await ownerReply(tenant, contact, '✗ ما زبط التعديل: ' + e.message);
    }
  })();
  return true;
}
async function ownerReply(tenant, contact, text) {
  try { await send(tenant, contact, { text, via: 'تعديل الصور' }); } catch (e) { console.error('[image] send', e.message); }
}

// بيقبل الأرقام مكتوبة بأي شكل: +963 911 111 111 أو 0911111111 أو مفصولة بفاصلة أو سطر
export function parseNumbers(text) {
  const out = [];
  for (const chunk of String(text || '').split(/[,،;\n]+/)) {
    const digits = chunk.replace(/\D/g, '');
    const parts = digits.length > 15 ? chunk.split(/\s+/).map(x => x.replace(/\D/g, '')) : [digits];
    for (const n of parts) if (n.length >= 6) out.push(n.replace(/^00/, ''));
  }
  return out;
}

// هل البوت رح يرد على هالرقم؟ (لنعلّم الرسالة مقروءة ونحلّل الصوت والصور بس للأرقام يلي البوت بيرد عليها)
export function botWillHandle(tenantId, { jid, phone }) {
  if (!isActive()) return false;
  try {
    const tenant = getTenant(tenantId); if (!tenant) return false;
    const contact = q.get('SELECT * FROM contacts WHERE tenant_id = ? AND jid = ?', tenantId, jid) || { jid, phone, bot_paused_until: 0 };
    if (!contact.phone) contact.phone = phone;
    return canBotReply(tenant, contact) === null;
  } catch { return false; }
}
// منجهّز الصوت المجاني (Piper + ffmpeg) بالخلفية من أول ما يقوم المجيب
setTimeout(() => import('./tts.js').catch(e => console.error('[tts] load', e.message)), 5000);
// كلام الزبون نفسو: بلا الرسالة يلي ردّ عليها، وبلا وصف الصورة يلي كتبو الذكاء (الصوتية: يلي قالو)
const spoken = (t) => noQuote(t).replace(/📷 \([^)]*\)\s*:[\s\S]*$/u, '').replace(/🎤 \([^)]*\)\s*:/u, '').replace(/\[(?:العميل|ملصق|ملف|جهة اتصال|موقع العميل)[^\]]*\]/g, '').trim();
const noQuote = (t) => String(t || '').replace(/↩️ \(الزبون عم يرد على هالرسالة: «[\s\S]*?»\)/g, ' ').trim();
function canBotReply(tenant, contact) {
  if (tenant.status !== 'active' || !tenant.bot_enabled) return 'البوت موقوف';
  if (subscriptionExpired(tenant)) return 'الاشتراك منتهي، جدّد ليرجع الوكيل يرد';
  const gate = trialStatus(tenant);
  if (!gate.ok) return gate.message;
  if (contact.bot_paused_until > Date.now() / 1000) return 'العميل بعهدة موظف';
  if (tenant.settings.test_mode) {
    const allowed = parseNumbers(tenant.settings.test_numbers);
    const mine = [contact.phone, phoneFromJid(contact.jid)].filter(Boolean);
    const ok = allowed.some(a => mine.some(m => m === a || m.endsWith(a.replace(/^0+/, '')) || a.endsWith(m)));
    if (!ok) return 'وضع الاختبار: هالرقم مو من أرقام التجربة';
  }
  const ignore = normalize(tenant.settings.ignore_numbers || '').split(' ').filter(Boolean);
  if (contact.phone && ignore.some(n => contact.phone.endsWith(n.replace(/\D/g, '')))) return 'رقم مستثنى';
  const sch = tenant.settings.bot_schedule;
  if (sch && sch !== 'always') {
    const inWork = isWorkTime(tenant.settings);
    if (sch === 'off_hours' && inWork) return 'وقت الدوام — الموظفين بيردوا';
    if (sch === 'work_hours' && !inWork) return 'خارج أوقات عمل البوت';
  }
  return null;
}

function isWorkTime(s) {
  const now = new Date(Date.now() + (Number(s.timezone_offset) || 0) * 3600_000);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const toM = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
  const a = toM(s.work_from), b = toM(s.work_to);
  return a <= b ? mins >= a && mins < b : mins >= a || mins < b;
}

// (25/12/2026) الزبون بيكتب على دفعات («مرحبا» «بدي كفوف» «ملاكمة» «قياس 14»): منستنى ليخلّص ومنرد رد واحد كامل.
// كل رسالة جديدة بترجع تبلّش العد، وأكتر شي 25 ثانية من أول رسالة
const MAX_RUN = 8; let runs = 0;
function scheduleReply(tenant, contactId, { text = '', media = false, wait = null } = {}) {
  const key = `${tenant.id}:${contactId}`;
  const st = state.get(key) || {};
  state.set(key, st);
  if (st.running) { st.again = true; return; }
  clearTimeout(st.timer);
  const t = Date.now(); if (!st.first) st.first = t;
  const ko = isKoTenant(tenant), least = Math.max(0, Math.min(30, Number(tenant.settings.reply_delay_sec) || 0)) * 1000;
  let ms = wait ?? Math.max(least, ko ? C.waitFor(text, { media, menu: koMenuOpen(contactId), confirm: !!koPend(contactId) }) : C.waitFor(text, { media }));
  ms = Math.max(300, Math.min(ms, Math.max(least, st.first + C.WAIT_MAX - t)));
  const go = () => { if (runs >= MAX_RUN) { st.timer = setTimeout(go, 700); return; } st.timer = null; runReply(tenant.id, contactId, key); }; // زحمة: 8 ردود سوا، والباقي بالدور
  st.timer = setTimeout(go, ms);
}

// «ثواني وبرد عليك»: مرة وحدة لكل سؤال، وبعدها الجواب بيجي لحالو
async function sayWait(tenant, contact) {
  try {
    const from = q.get("SELECT COALESCE(MAX(id), 0) AS id FROM messages WHERE contact_id = ? AND direction = 'out' AND COALESCE(ai_via, '') <> ?", contact.id, WAIT_VIA).id;
    const first = unanswered(contact.id)[0]; if (!first || first.created_at < now() - LATE) return; // رسالة قديمة: ما منوعدو بـ «ثواني»
    if (q.get('SELECT 1 FROM messages WHERE contact_id = ? AND ai_via = ? AND id > ?', contact.id, WAIT_VIA, from)) return;
    await send(tenant, contact, { text: 'ثواني وبرد عليك 🙏', via: WAIT_VIA });
  } catch (e) { console.error('[wait]', e.message); }
}

const BACK = [20, 45, 120, 300, 600]; // بعد كم ثانية منرجع نجرّب
async function runReply(tenantId, contactId, key) {
  const st = state.get(key) || {}; state.set(key, st);
  st.running = true; st.again = false; st.first = 0; runs++;
  let slow = null, tenant = null, contact = null;
  try {
    tenant = getTenant(tenantId);
    contact = q.get('SELECT * FROM contacts WHERE id = ?', contactId);
    if (!tenant || !contact) return;
    if (lastReal(contactId)?.direction !== 'in') { paid(contactId); return; } // ما في شي جديد ليرد عليه
    const blocked = canBotReply(tenant, contact);
    if (blocked) { console.log(`[agent] tenant ${tenantId}: not replying to ${contact.phone || contact.jid} — ${blocked}`); emit(tenantId, 'skip', { contact_id: contactId, reason: blocked }); return; }
    console.log(`[agent] tenant ${tenantId}: replying to ${contact.phone || contact.jid}`);
    const ko = isKoTenant(tenant), asked = unanswered(contactId), upTo = asked.at(-1).id, late = asked[0].created_at < now() - LATE;
    const text = asked.map(m => spoken(m.body)).filter(Boolean).join('\n'), row = q.get('SELECT tries FROM waiting WHERE contact_id = ?', contactId);
    const done = () => { if (!st.again) paid(contactId); };

    // بدو موظف عن جد (مو كل ما ذكر كلمة «موظف»): تحويل مباشر بلا ذكاء
    if (C.wantsHuman(text, tenant.settings.handoff_keywords)) {
      await send(tenant, contact, { text: 'أكيد 🙏 حوّلت محادثتك لفريقنا وبيرد عليك حدا بأقرب وقت.' });
      await doHandoff(tenant, contact, 'طلب يحكي مع موظف', text); done();
      return;
    }

    if (ko) {
      // Ko Sport: قائمة الأقسام بالأرقام («ko» ← رقم ← صور القسم)، بدون ذكاء اصطناعي
      try {
        const menuSend = (t, image) => send(tenant, contact, { text: t, image, via: 'قائمة الأقسام' });
        if (await koMenu(contact, noQuote(asked.at(-1).body || ''), menuSend)) { done(); return; }
      } catch (e) { console.error('[ko-menu]', e.message); }
      const ctx = koCtx(tenant, contact, q.all("SELECT direction, body FROM (SELECT id, direction, body FROM messages WHERE contact_id = ? AND COALESCE(ai_via, '') <> ? ORDER BY id DESC LIMIT ?) ORDER BY id", contactId, WAIT_VIA, HISTORY));
      await koShipFacts(ctx, text);
      // «أكّد» أو جواب عن معلومة ناقصة بالطلب
      const a = await koOrderAnswer(contactId, text, ctx);
      if (a) {
        const facts = C.factBlocks(text, ctx).filter(b => b.k === 'ret').map(b => b.text);
        await send(tenant, contact, { text: [...facts, a.text].join('\n\n'), via: 'الطلب' });
        if (a.order) { koPendDel(contactId); keepOrder(tenant, contact, a.order, a.items); }
        done(); return;
      }
      const quick = C.koQuick(tenant, text, ctx); // «كيف الدفع؟»، «إنت بوت؟»…: جواب أكيد فوراً
      if (quick) { await send(tenant, contact, { text: lateNote(late) + quick + nag(contactId, ctx.girl), via: 'جواب جاهز' }); done(); return; }
    }

    const allow = aiAllowance(tenant);
    if (!allow.ok) {
      notifyOnce(tenant, `limit:${new Date().toISOString().slice(0, 10)}`, `⚠️ وصلت للحد اليومي للردود الذكية (${allow.limit}). البوت متوقف لبكرا. فيك ترقّي الخطة أو تضيف مفتاحك الخاص من الإعدادات.`);
      q.run('UPDATE waiting SET next_at = ? WHERE contact_id = ?', now() + 1800, contactId);
      return;
    }

    if (tenant.settings.typing_indicator) sendTyping(tenant, contact);
    slow = setTimeout(() => sayWait(tenant, contact), 12_000);
    const history = q.all("SELECT * FROM (SELECT * FROM messages WHERE contact_id = ? AND COALESCE(ai_via, '') <> ? ORDER BY id DESC LIMIT ?) ORDER BY id", contactId, WAIT_VIA, HISTORY);
    const result = await think(tenant, contact, history, { tries: row?.tries || 0 });
    clearTimeout(slow); slow = null;
    bumpUsage(tenantId, 'ai_replies');
    // كتب شي جديد والبوت عم يفكر: منرجع نفكر بكل رسايلو سوا (مرتين بالكتير)، بدل ما يوصلو رد ناقص
    if (q.get("SELECT 1 FROM messages WHERE contact_id = ? AND direction = 'in' AND id > ?", contactId, upTo) && (st.redo || 0) < 2) { st.redo = (st.redo || 0) + 1; st.again = true; return; }
    st.redo = 0; result._late = late;
    await act(tenant, contact, result);
    done();
  } catch (e) {
    clearTimeout(slow);
    console.error(`[agent] tenant ${tenantId}:`, e.message);
    emit(tenantId, 'agent_error', { contact_id: contactId, error: e.message });
    if (tenant && contact) {
      const w = q.get('SELECT tries FROM waiting WHERE contact_id = ?', contactId), n = w?.tries || 0;
      if (w) q.run('UPDATE waiting SET tries = tries + 1, next_at = ? WHERE contact_id = ?', now() + BACK[Math.min(n, BACK.length - 1)], contactId);
      await sayWait(tenant, contact); // sweepWaiting بيرجع يجرّب، وإذا ضل بلا جواب ربع ساعة بيوصل خبر لصاحب المتجر
    }
  } finally {
    clearTimeout(slow);
    st.running = false; runs--;
    if (st.again) { const t = getTenant(tenantId), last = lastReal(contactId); if (t && last?.direction === 'in') scheduleReply(t, contactId, { text: last.body || '' }); }
  }
}
const lateNote = (late) => (late ? 'عذراً على التأخير 🙏\n' : '');
const nag = (cid, girl) => { const t = koOrderNag(cid, girl); return t ? '\n\n' + t : ''; };

// كل 10 ثواني: مين لساتو ناطر جواب؟ (ذكاء كان واقف، إعادة تشغيل بنص الرد، رسائل وصلت والبوت طافي، أو حوّلناه لموظف وما حدا رد خلال ساعة)
const STUCK = Number(process.env.STUCK_SEC) || 900;
let sweeping = false;
export async function sweepWaiting() {
  if (sweeping || !isActive()) return; sweeping = true;
  try {
    let started = 0;
    for (const w of q.all('SELECT * FROM waiting WHERE next_at <= ? ORDER BY since LIMIT 60', now())) {
      const key = `${w.tenant_id}:${w.contact_id}`, st = state.get(key);
      if (st?.running || st?.timer) continue;
      const tenant = getTenant(w.tenant_id), contact = q.get('SELECT * FROM contacts WHERE id = ?', w.contact_id);
      if (!tenant || !contact || lastReal(w.contact_id)?.direction !== 'in' || w.since < now() - KEEP) { paid(w.contact_id); continue; }
      if (waStatus(tenant)?.status !== 'open') continue;
      if (canBotReply(tenant, contact)) { // تحويل لموظف لساتو شغّال: منستنى يخلص. غير هيك (وضع التجربة، البوت انطفى…) مو شغلنا
        if (contact.bot_paused_until > now() && contact.bot_paused_until < now() + 3700) q.run('UPDATE waiting SET next_at = ? WHERE contact_id = ?', contact.bot_paused_until + 5, w.contact_id); else paid(w.contact_id);
        continue;
      }
      if (started >= 4 || runs >= MAX_RUN) break;
      started++; q.run('UPDATE waiting SET next_at = ? WHERE contact_id = ?', now() + 60, w.contact_id);
      runReply(w.tenant_id, w.contact_id, key);
    }
    // ربع ساعة بلا جواب: خبر لصاحب المتجر (مرة وحدة لكل زبون، وكلهن برسالة وحدة)
    const stuck = q.all('SELECT w.*, c.name, c.phone, c.jid, c.bot_paused_until FROM waiting w JOIN contacts c ON c.id = w.contact_id WHERE w.told = 0 AND w.since < ? AND c.bot_paused_until <= ? ORDER BY w.since LIMIT 15', now() - STUCK, now());
    for (const tid of new Set(stuck.map(x => x.tenant_id))) {
      const tenant = getTenant(tid), L = stuck.filter(x => x.tenant_id === tid && (x.tries > 0 || x.since < now() - STUCK * 2)); if (!tenant || !L.length || waStatus(tenant)?.status !== 'open') continue;
      for (const x of L) q.run('UPDATE waiting SET told = 1 WHERE contact_id = ?', x.contact_id);
      await notifyOwner(tenant, `⚠️ *ما قدرت رد على ${L.length === 1 ? 'هالزبون' : L.length + ' زباين'} لهلق*\n${L.map(x => who(tenant, x) + ' «' + clamp(noQuote(lastReal(x.contact_id)?.body || '').replace(/\s+/g, ' '), 80) + '»').join('\n')}\nعم حاول كل شوي، وإذا فيك ردّ عليهن إنت.`);
    }
  } catch (e) { console.error('[waiting]', e.message); }
  finally { sweeping = false; }
}
setInterval(sweepWaiting, Number(process.env.SWEEP_MS) || 10_000).unref?.();
// زباين كان البوت ساكت عنهن للأبد (التحويل القديم): بيرجع يحكي معهن عادي. (يلي وقّفتو إنت من اللوحة بيضل موقوف)
try { const n = q.run('UPDATE contacts SET bot_paused_until = 0 WHERE needs_human = 1 AND bot_paused_until >= 4102444800').changes; if (n) console.log(`[handoff] ${n} chat(s) from the old forever-pause are open again`); } catch (e) { console.error('[handoff]', e.message); }
// «اسم + رقم + رابط» للتنبيهات
function who(tenant, c) {
  const ph = c.phone || phoneFromJid(c.jid), nm = (ph && realName(tenant, ph)) || c.name || '';
  return `👤 ${nm || 'زبون'}${ph ? ` — +${ph}\nhttps://wa.me/${ph}` : ''}`;
}
// رسائل أقدم من يوم (البوت كان طافي أكتر من هيك): ما منرد لحالنا، منخبّر صاحب المتجر مين هنّي
let oldQ = [], oldT = null;
function tooOld(tenant, contact, body) {
  if (canBotReply(tenant, contact)) return;
  if (!oldQ.some(x => x.id === contact.id)) oldQ.push({ id: contact.id, t: `${who(tenant, contact)} «${clamp(noQuote(body).replace(/\s+/g, ' '), 60)}»` });
  clearTimeout(oldT); oldT = setTimeout(() => { const L = oldQ.splice(0); if (L.length) notifyOwner(tenant, `⚠️ *في ${L.length} زباين كتبو من أكتر من يوم والبوت كان طافي.* ما رديت عليهن لحالي:\n${L.slice(0, 20).map(x => x.t).join('\n')}`); }, 30_000);
}

// ===== كلشي بيعرفو البوت عن هالزبون بهالمحادثة =====
const GIRL = /(^|\s)(انا|أنا)\s*(بنت|صبيه|صبية|مرا|امرأة|سيدة|ست)(\s|$)/;
function koCtx(tenant, contact, history) {
  const ph = String(contact?.phone || phoneFromJid(contact?.jid || '') || '').replace(/\D/g, ''), saved = contact && ph ? realName(tenant, ph) : '';
  const ins = history.filter(m => m.direction === 'in').map(m => spoken(m.body)), outs = history.filter(m => m.direction === 'out').map(m => m.body || '');
  let gov = '', area = ''; // آخر محافظة حكى عنها، وإلا المنطقة المحفوظة مع اسمو، وإلا آخر طلب
  for (let i = ins.length - 1; i >= 0 && !gov; i--) { const g = C.govOf(ins[i]); if (g) { gov = g.gov; area = g.area; } }
  const last = history.at(-1); if (!gov && last?.direction === 'in' && /(محافظة|وين التوصيل|منطقة|من وين|لوين)/.test(outs.at(-1) || '')) { const g = C.govOf(spoken(last.body), { answer: true }); if (g) { gov = g.gov; area = g.area; } }
  if (!gov && / - /.test(saved)) gov = C.govOf(saved.split(' - ').slice(1).join(' '), { answer: true })?.gov || '';
  if (!gov && contact?.id) gov = C.govOf(q.get('SELECT address FROM orders WHERE contact_id = ? ORDER BY id DESC LIMIT 1', contact.id)?.address || '', { answer: true })?.gov || '';
  const cards = koCardsIn(history), news = history.slice(history.map(m => m.direction).lastIndexOf('out') + 1).filter(m => m.direction === 'in').map(m => m.body || '').join('\n');
  const linked = koLinked(noQuote(news)), quoted = koQuoted(history.filter(m => m.direction === 'in').at(-1)?.body) || linked;
  return { phone: ph, name: saved.split(' - ')[0] || '', gov, area, fee: null, girl: ins.some(t => GIRL.test(t)) || /(^|\|\s*)بنت(\s|$)/.test(String(contact?.notes || '')), cards, quoted, linked, outs, ins,
    find: (i) => { const p = koGet(i?.product_id), nm = String(i?.name || ''); if (p && (!nm || near(p.name, nm))) return p; const b = nm && koByName(nm); if (b) return b; if (quoted) return quoted; if (p) return p; return cards.length === 1 || /^(هاد|هي|هاي|هيدا|هدول|المنتج)?$/.test(nm.trim()) ? cards[0] || null : null; } };
}
// «قديش التوصيل على جرمانا؟» و«كيف الشحن لحلب؟»: الأجرة وشركات الشحن من إعدادات الموقع نفسو
async function koShipFacts(kx, text) {
  const a = C.asksFacts(text);
  if (a.includes('fee')) kx.fee = await koFee(kx.gov, kx.area).catch(() => null);
  if (a.includes('ship') && kx.gov) kx.ways = await koWays(kx.gov).catch(() => null);
}
const near = (a, b) => { const A = new Set(normalize(a).split(' ')), B = normalize(b).split(' ').filter(x => x.length > 1); return !B.length || B.filter(x => A.has(x)).length / B.length >= 0.5; };

// ===== بناء السياق وسؤال الذكاء الاصطناعي =====
// الزبون عم يكمّل عن نفس المنتج بلا ما يذكر اسمو: «قديش؟»، «في أسود؟»، «غيرها»
const FOLLOW = /(قديش|اديش|كم|سعر|غير|كمان|تاني|صور|صوره|لون|الوان|مقاس|قياس|نمره|متوفر|موجود|احسن|ارخص|رخيص|اغلي|جلد|ولادي|نوع|ماركه|موديل|عندكن|في منو|في منها|بدي وحده|بدي واحد|حجم|وزن)/;
export async function think(tenant, contact, history, { tries = 0 } = {}) {
  const k = tenant.knowledge;
  const s = tenant.settings;
  const recentCustomer = history.filter(m => m.direction === 'in').slice(-3).map(m => m.body).join(' ');
  const recentBot = history.filter(m => m.direction === 'out').slice(-1).map(m => m.body).join(' ');
  const ko = isKoTenant(tenant), kx = ko ? koCtx(tenant, contact, history) : null;
  let products = null, koMatched = false, koLatest = [], koNote = '', koColorWant = false, koAskWhich = false, koF = null;
  // Ko Sport: المنتجات من الموقع مباشرة أول شي، وإذا الموقع ما ردّ منرجع للمحلي
  if (isKoTenant(tenant)) {
    // البحثين سوا بنفس الوقت = أسرع
    // البحث فوري من نسخة الموقع بالذاكرة. منتجات انبعتت قبل بتنحط بالآخر (مشان «شوفلي غيرها»)
    const shown = contact?.id ? koSent(contact.id) : null;
    const allBot = history.filter(m => m.direction === 'out').slice(-4).map(m => m.body).join(' ');
    const lo = history.map(m => m.direction).lastIndexOf('out');
    const latest = history.slice(lo + 1).filter(m => m.direction === 'in').map(m => m.body || '').join(' ');
    const said = noQuote(latest);
    // (25/12/2026) أول شي النوع: «كفوف الملاكمة» = قفازات ملاكمة (مو كفوف حارس)، «طابة فوتبول» = كرات قدم… والأسعار من المنتجات نفسها (ko-search.js)
    koF = await koWant(said, { exclude: shown });
    const pointed = kx.quoted || (/(^| )(هاد|هادا|هيدا|هاي|هي|هالقطعه|هالمنتج|ياه|ياها|سعرو|سعرها|قياسو|قياسها|لونو|لونها|منو|منها)( |$)/.test(normalize(said)) ? kx.cards[0] : null);
    if (koF === null && !pointed && (FOLLOW.test(normalize(said)) || C.koRefine(said).length)) { // تكملة عن نفس النوع
      const before = history.slice(0, lo + 1).filter(m => m.direction === 'in').slice(-4).map(m => noQuote(m.body)).reverse();
      for (const t of before) { if (!C.koTypes(t).types.length) continue; koF = await koWant(t + ' ' + said, { exclude: shown }); break; }
    }
    if (koF) {
      products = koF.rows; koLatest = koF.ask || koF.none ? [] : koF.rows.filter(p => p._full).map(p => p.id); koNote = koF.note;
      if (koF.ask) koAskWhich = !ASKS_PHOTO.test(said); // «بدي كفوف»: منسأل لشو قبل ما نبعت كرت
    } else {
      // ما في نوع معروف بكلامو: البحث بالكلمات متل قبل. آخر رسالة للزبون أهم شي، بعدين الرسائل يلي قبلها، بعدين يلي حكاه البوت
      const [l, a, b] = await Promise.all([koSearch(said, 8, shown), koSearch(recentCustomer, 6, shown), koSearch(allBot, 6, shown)]);
      if (l) {
        // إذا آخر رسالة إلها منتجات مطابقة تماماً (شورت + ملاكمة)، هي بس يلي منعطيها للموديل (ما يخلط ميتس مع شورت)
        const exact = l.filter(p => p._full);
        products = [];
        for (const p of exact.length ? exact : [...l, ...(a || []), ...(b || [])]) if (!products.some(x => x.id === p.id)) products.push(p);
        products = products.slice(0, 8);
        koLatest = exact.map(p => p.id);
        koNote = exact.length ? '' : koSpellNote(l.spell);
        if (l.spell?.ambiguous.length || (l.spell?.unknown.length && !l.length)) koLatest = [];
      }
    }
    if (products) {
      try { koLearn(history, koLatest.length > 0); } catch (e) { console.error('[ko-learn]', e.message); }
      { const ln = koLearnedNote(); if (ln) koNote = (koNote ? koNote + '\n' : '') + ln; }
      // المنتجات يلي انبعتت للزبون بهالمحادثة: ليعرف الذكاء شو قصدو بـ «هاد» و«بدي ياه»
      const seen = [...(kx.quoted ? [kx.quoted] : []), ...kx.cards].filter((p, i, L) => L.findIndex(x => x.id === p.id) === i).slice(0, 3);
      if (seen.length) {
        products = pointed ? [...seen, ...products.filter(p => !seen.some(x => x.id === p.id))] : [...products, ...seen.filter(p => !products.some(x => x.id === p.id))]; products = products.slice(0, 10);
        koNote = (koNote ? koNote + '\n' : '') + `- آخر شي انبعت للزبون: ${seen.map(p => `#${p.id} ${p.name}`).join('، وقبلو ')}. ${kx.linked ? `هلق عم يسأل عن «${kx.linked.name}» بالذات (بعت رابطو من الموقع).` : kx.quoted ? `هلق عم يرد على صورة «${kx.quoted.name}» بالذات.` : 'إذا قال «هاد» أو «بدي ياه» قصدو الأولى.'}`;
      }
      // ألوان المنتجات من صورها: إذا الزبون عم يسأل عن لون منستنى التحليل (لحد 7 ثواني)، غير هيك بيصير بالخلفية
      await koColors(products.slice(0, 6), ASKS_COLOR.test(said + ' ' + recentCustomer) ? 7000 : 0);
      // طلب لون: منحدد شو المنتج، ومناخد يلي اللون مكتوب باسمو، وإلا منحلّل صور كل المنتجات من نوعو
      const cs = koAskedSpec(said);
      if (cs?.colors.length && !koF?.none && !pointed) {
        const inColor = (L) => L.filter(p => koMatchSpec(p, { sizes: [], nums: [], colors: cs.colors }));
        const base = koStripColors(said);
        let cand = koF ? koF.all() : base ? ((await koSearch(base, 40)) || []).filter(p => p._full) : [];
        if (cand.length) {
          const first = koF ? koF.rows.filter(p => p._full).map(p => p.id) : [];
          let hit = inColor(cand.filter(p => first.includes(p.id))); if (!hit.length) hit = inColor(cand);
          if (!hit.length) { await koColors(cand.slice(0, 40), 9000); hit = inColor(cand); }
          products = (hit.length ? hit : cand).slice(0, 10);
          koLatest = hit.map(p => p.id); koColorWant = true;
        } else {
          koAskWhich = true;
          koNote = (koNote ? koNote + '\n' : '') + `- الزبون طلب لون (${cs.colors.join('، ')}) بس ما حدد شو المنتج. اسألو بلطف شو المنتج يلي بدو ياه بهاللون، وما تحط images.`;
        }
      }
    }
    koMatched = !!(products && products.length);
    if (products && !products.length && !koF) products = await koFeatured(6);
    if (products) console.log(`[agent] tenant ${tenant.id}: ${products.length} products from website${koF ? ` (${koF.groups.map(g => g.k).join(',')})` : ''}`);
    else console.log(`[agent] tenant ${tenant.id}: website not responding → local products`);
  }
  if (!products) {
    products = searchProducts(tenant.id, recentCustomer, 10);
    if (products.length < 4) {
      const more = searchProducts(tenant.id, recentBot, 6).filter(p => !products.some(x => x.id === p.id));
      products = products.concat(more).slice(0, 10);
    }
    if (!products.length) products = featuredProducts(tenant.id, 6);
  }
  const cat = ko && products?.some(p => p._ko) ? koCatSummary() : catalogSummary(tenant.id);
  const prevOrders = contact?.id ? q.all('SELECT id, items, total, status, created_at, customer_name, customer_phone, address FROM orders WHERE contact_id = ? ORDER BY id DESC LIMIT 2', contact.id) : [];

  const examples = s.use_examples === false ? [] : similarExamples(tenant.id, recentCustomer || recentBot, isKoTenant(tenant) ? 3 : 6);
  const isGirl = ko && kx.girl;
  if (isGirl && contact?.id && !/(^|\|\s*)بنت(\s|$)/.test(String(contact.notes || ''))) q.run('UPDATE contacts SET notes = ? WHERE id = ?', clamp(['بنت', contact.notes].filter(Boolean).join(' | '), 600), contact.id);
  const knownName = isKoTenant(tenant) && contact ? realName(tenant, contact.phone || phoneFromJid(contact.jid)) : '';
  // تعليمات خاصة لأشخاص محددين (data/ko-contact-notes.json): حسب الرقم أو الاسم المحفوظ بجهات الاتصال
  let personNote = '';
  if (isKoTenant(tenant) && contact) {
    try {
      const ph = String(contact.phone || phoneFromJid(contact.jid) || '').replace(/\D/g, ''), saved = bookName(tenant, ph);
      const notes = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ko-contact-notes.json'), 'utf8'));
      const hit = (Array.isArray(notes) ? notes : []).find(n => (n.phone && ph && String(n.phone).replace(/\D/g, '').slice(-9) === ph.slice(-9)) || (n.name && saved && saved.includes(n.name)));
      if (hit?.note) personNote = `\n\n## تعليمات صاحب المتجر عن هالشخص بالذات (أهم من كل شي فوق)\n${clamp(hit.note, 2000)}`;
    } catch {}
  }
  // الرد رح يتحوّل لتسجيل صوت؟ منكتبو متل ما بينلفظ بالشامي مشان يطلع اللفظ صح
  let voiceOn = /🎤|رسالة صوتية/.test(String(history.filter(m => m.direction === 'in').slice(-1)[0]?.body || ''));
  try { voiceOn = voiceOn || !!JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'fish.json'), 'utf8')).always; } catch {}
  if (!voiceOn && contact && contactWantsVoice(contact)) voiceOn = true;
  if (!voiceRepliesOn()) voiceOn = false;
  const voiceNote = isKoTenant(tenant) && voiceOn ? `\n\n## ردك رح ينقرا بصوت (تسجيل صوتي)\nاكتب الرد بالعامية الشامية متل ما بينلفظ بالزبط، مو فصحى: «هلّق» مو «الآن»، «شو» مو «ماذا»، «بدّك» مو «تريد»، «منيح» مو «جيد»، «كتير» مو «كثيراً»، «عنّا» مو «لدينا». حط شدّة عالحروف المشدّدة (بدّك، هلّق، حبّيت، عنّا). بلا رموز وبلا إيموجي وبلا روابط وبلا أرقام منتجات، والأسعار اكتبها بالحكي (خمسة وعشرين دولار). جمل قصيرة وطبيعية متل الحكي.` : '';
  const nameNote = isKoTenant(tenant) && contact && !personNote ? (knownName ? `\n\n## اسم الزبون الحقيقي: ${knownName}\nناديه فيه بلطف بين فترة وفترة.` : `\n\n## اسم الزبون مو معروف\nبأول المحادثة (أو بأول رد إذا لسا ما سألت)، اسألو مرة وحدة بس بلطف وبشكل طبيعي عن اسمو، متل: «تشرفنا، شو الاسم الكريم؟ 🌹»، وكمّل جوابك عادي بنفس الرسالة. لما يقلّك حطّو بـ customer_name. إذا سألتو قبل وما جاوب، لا تعيد.`) : '';
  const girlNote = isGirl ? `\n\n## مهم جداً: يلي عم تحكي معها بنت\nاحكيها بصيغة المؤنث السورية بكل جملة، بلا تشكيل (بلا كسرة وفتحة وشدّة): تكرمي، فيكي، عساكي بخير، شو بتحبي، بدك تشوفي، اختاري، ابعتيلي، عجبك، منختارلك. راجع الرد قبل ما تبعتو.` : '';
  const ship = ko ? await koShipLine().catch(() => '') : '';
  if (ko) await koShipFacts(kx, history.slice(history.map(m => m.direction).lastIndexOf('out') + 1).map(m => spoken(m.body)).join('\n'));
  const orderNote = ko && contact?.id ? koOrderNote(contact.id) : '', govNote = ko && kx.gov ? `\n\n## الزبون من: ${kx.gov}\n(لا ترجع تسألو عن المحافظة إلا إذا قال غيرها.)` : '';
  const helpNote = ko && contact?.needs_human && /حوّلت محادثتك|حوّلتك/.test(history.filter(m => m.direction === 'out').at(-1)?.body || '') ? '\n\n## انتبه\nهالزبون طلب موظف من شي ساعة وما حدا رد عليه لهلق. اعتذر بجملة وساعدو بيلي بتقدر عليه.' : '';
  const system = (ko ? C.koSystem({ k, s, products, cat, contact, prevOrders, examples, ship, line: (p) => productForAI(p, k.currency) }) : buildSystemPrompt({ tenant, k, s, products, cat, contact, prevOrders, examples })) + orderNote + govNote + helpNote + girlNote + nameNote + (koNote ? `\n\n## انتبه للإملاء والمعاني\n${koNote}` : '')
    + (isKoTenant(tenant) && s.extra_instructions ? `\n\n## تعليمات صاحب المتجر (آخر كلمة إلو، امشي عليها بالزبط حتى لو بتخالف أسلوب فوق، إلا بالأسعار والمنتجات والمقاسات والألوان الحقيقية)\n${clamp(s.extra_instructions, 4000)}` : '') + personNote + voiceNote;
  const messages = history.map(m => ({
    role: m.direction === 'in' ? 'user' : 'assistant',
    content: m.direction === 'in' ? (m.body || '(رسالة بدون نص)') : JSON.stringify({ reply: isKoTenant(tenant) ? koHistoryText(m.body) : (m.body || '') })
  }));
  // دمج رسائل العميل المتتالية برسالة وحدة
  const merged = [];
  for (const m of messages) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === m.role && m.role === 'user') prev.content += '\n' + m.content;
    else merged.push({ ...m });
  }

  // أمثلة من ردود صاحب المتجر الحقيقية بشكل محادثات، والمحادثة الحالية بتبلش بعدها
  const shots = [];
  for (const e of examples) {
    shots.push({ role: 'user', content: e.q });
    shots.push({ role: 'assistant', content: JSON.stringify({ reply: e.a, images: [], order: null, handoff: false, customer_name: null, note: null }) });
  }
  if (shots.length && merged.length && merged[0].role === 'user') merged[0] = { ...merged[0], content: '[زبون جديد — محادثة حقيقية]\n' + merged[0].content };
  const route = classifyQuestion(history);
  const asked = history.slice(history.map(m => m.direction).lastIndexOf('out') + 1).filter(m => m.direction === 'in').map(m => m.body || '').join(' ');
  const all = resolveAI(tenant, { prefer: route });
  let res;
  if (ko) {
    // (25/12/2026) الزباين: كل عقل 15 ثانية بالكتير، والرد الخربان (تكرار، إيموجي بلا آخر، رموز…) ما بينبعت أبداً.
    // العقل الاحتياطي (Cloudflare) بياخد تعليمات قصيرة (الطويلة كانت تخربو)، وبس إذا كل مفاتيح Gemini مرتاحة أو من المحاولة التانية
    const check = (t) => { const o = parseJSON(t), rep = typeof o?.reply === 'string' ? o.reply : extractReply(t); return (o?.order || o?.handoff || o?.images?.length) && !String(rep).trim() ? '' : C.replyBad(koCleanReply(cleanReply(rep), products), asked) || C.replyBad(rep.length > 1100 ? rep : 'تمام', asked); };
    const weak = all.filter(b => b.kind !== 'gemini' && b.kind !== 'mock'), strong = weak.length === all.length ? all : all.filter(b => !weak.includes(b)), ready = strong.filter(b => brainRest(b) < 1000);
    const opt = { json: true, temperature: C.BRAIN?.temperature ?? 0.5, tenantId: tenant.id, check };
    const big = () => chat((ready.length ? ready : strong).slice(0, 5), { ...opt, system, messages: [...shots, ...merged], timeout: 15_000, budget: 25_000 });
    const small = () => chat(weak, { ...opt, system: C.koShort({ products, koNote, orderNote, govNote, girlNote, s }), messages: merged.slice(-6), timeout: 35_000, budget: 35_000, temperature: 0.3 });
    if (!strong.length || strong === all) res = await big();
    else if (!ready.length && Math.min(...strong.map(brainRest)) > 60_000) res = await small();
    else try { res = await big(); } catch (e) { if (!weak.length || tries < 1) throw e; res = await small(); }
  } else {
    try { res = await chat(all, { system, messages: [...shots, ...merged], json: true, temperature: 0.5, tenantId: tenant.id }); }
    catch (e) {
      // العقل المحلي ذاكرتو محدودة: إذا الطلب طويل منقصّرو (منتجات أقل، بلا أمثلة، آخر رسائل بس) ومنجرّب مرة تانية
      if (!/context|exceeds|too long|maximum.*tokens/i.test(e.message)) throw e;
      console.log(`[agent] tenant ${tenant.id}: request too long for the brain → retrying shorter`);
      const short = buildSystemPrompt({ tenant, k, s, products: products.slice(0, 4).map(p => ({ ...p, description: String(p.description || '').slice(0, 120) })), cat: { total: cat.total, cats: cat.cats.slice(0, 8) }, contact, prevOrders: prevOrders.slice(0, 1), examples: [] }) + personNote + voiceNote;
      res = await chat(resolveAI(tenant, { prefer: route }), { system: short, messages: merged.slice(-6), json: true, temperature: 0.5, tenantId: tenant.id });
    }
  }
  const { text, via } = res;
  if (contact) console.log(`[agent] tenant ${tenant.id}: ${route === 'smart' ? 'complex' : 'simple'} question → answered by ${via}`);
  let out = parseJSON(text);
  if (!out || typeof out.reply !== 'string') out = { reply: extractReply(text) };
  out.reply = cleanReply(out.reply);
  if (ko) C.onlyHeard(out, kx.ins); // اسم أو منطقة ما قالهن الزبون: ما بينحفظو
  const lastOut = history.map(m => m.direction).lastIndexOf('out');
  const news = history.slice(lastOut + 1).filter(m => m.direction === 'in'), _lastIn = news.map(m => m.body || '').join(' '), _said = news.map(m => spoken(m.body)).filter(Boolean).join('\n');
  return { ...out, _products: products, _route: route, _via: via, _lastIn, _said, _koMatched: koMatched, _koLatest: koLatest, _isGirl: isGirl, _koColorWant: koColorWant, _koAskWhich: koAskWhich, _koF: koF, _kx: kx, _outs: history.filter(m => m.direction === 'out').map(m => m.body || '') };
}

// إذا الموديل رجّع JSON مكسور، منطلّع نص الرد منه
export function extractReply(raw) {
  const t = String(raw || '');
  const m = t.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)/);
  if (m) { try { return JSON.parse('"' + m[1] + '"'); } catch { return m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"'); } }
  return t;
}

// تنظيف الرد من أي رموز برمجة شاردة قبل ما يوصل للزبون
export function cleanReply(text) {
  let t = String(text || '');
  t = t.replace(/```[a-z]*\n?/gi, '').replace(/\\n/g, '\n').replace(/\\"/g, '"');
  t = t.replace(/,?\s*"(images|order|handoff|customer_name|customer_area|note|reply)"\s*:\s*(\[[^\]]*\]|null|true|false|"[^"]*"|\{[^}]*\})/g, ''); // مفاتيح JSON
  t = t.replace(/[{}\[\]\\]/g, '');                 // أقواس وخطوط مايلة
  t = t.replace(/(^|\s)\/+(?=\s|$)/g, '$1');            // خط مايل شارد (مو بين أرقام متل 40/41)
  t = t.replace(/^[\s"'`:,\/]+|[\s"'`:,\/]+$/g, '');    // علامات تنصيص بالأول والآخر
  t = t.replace(/(^|[^\w])"([^"\n]{1,60})"(?=[^\w]|$)/g, '$1«$2»'); // تنصيص بالنص بشكل عربي
  t = t.replace(/"/g, '');
  t = t.replace(/\*\*([^*]+)\*\*/g, '*$1*');          // ** markdown ← * واتساب
  t = t.replace(/^#+\s*/gm, '');
  t = t.replace(/([\u0600-\u06FF][^?\n]{0,40})\?/g, '$1؟'); // علامة استفهام عربية
  t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/ {2,}/g, ' ').trim();
  return t.slice(0, 1500);
}

// توجيه ذكي: الأسئلة المعقدة للعقل الكبير، والبسيطة للمحلي (بدون أي طلب زيادة للذكاء الاصطناعي)
const COMPLEX = /(غالي|ارخص|خصم|حسم|راعين|راعيلي|مشين|مشيلي|نزلي|نزللي|نزل شوي|نزل السعر|اخر سعر|آخر سعر|احسن سعر|كرمالي|كرمال|بقلبك|ارحمن|خففلي|خفف شوي|فيك تنزل|تنزيل|تخفيض|ليش|لماذا|مشكل|ما وصل|ماوصل|تاخر|استرجاع|ارجاع|ترجيع|تبديل|مو عاجب|ما عجب|زعلان|شكوي|الفرق|فرق بين|احسن|انسب|بتنصح|نصيحه|نصحني|مقارنه|قارن|ضمان|كفاله|اصلي|تقليد|كوبي|مستعمل|جوده|بيتحمل|مناسب ل|لعمر|مقاس شو|شو مقاسي|مو متاكد|محتار)/;
export function classifyQuestion(history) {
  const lastOut = history.map(m => m.direction).lastIndexOf('out');
  const pending = history.slice(lastOut + 1).filter(m => m.direction === 'in').map(m => m.body || '').join(' ');
  const t = normalize(pending);
  const words = t.split(' ').filter(Boolean).length;
  const questions = (pending.match(/[?؟]/g) || []).length;
  if (COMPLEX.test(t)) return 'smart';            // اعتراض، شكوى، مقارنة، نصيحة
  if (words > 25 || questions >= 2) return 'smart'; // رسالة طويلة أو كذا سؤال
  if (history.length > 12 && words > 8) return 'smart'; // محادثة طويلة وفيها تفاصيل
  return 'light';                                   // تحية، سعر، توفّر، مقاس، تأكيد
}

function buildSystemPrompt({ tenant, k, s, products, cat, contact, prevOrders, examples = [] }) {
  const now = new Date(Date.now() + (Number(s.timezone_offset) || 0) * 3600_000);
  const nowStr = now.toISOString().slice(0, 16).replace('T', ' ');
  const lines = [];
  lines.push(`أنت ${s.agent_name || 'مساعد المبيعات'}، موظف/ة مبيعات وخدمة عملاء محترف/ة على واتساب لصالح "${k.business_name || tenant.name}" (${k.business_type || 'متجر'}).`);
  lines.push(`الوقت الحالي: ${nowStr}.`);
  lines.push(`
## أهم قاعدة: احكي متل صاحب المتجر بالضبط
- احكي **بالعامية السورية الشامية** يلي بيحكيها صاحب المتجر${s.dialect && !/نفس لهجة/.test(s.dialect) ? ` (${s.dialect})` : ''}.
  - ✅ سوري: شو، كيفك، فيك، عنا، رح، هلق، هيك، إي، لأ، ما في، مو، كتير، بدك، وين، ليش، تبع، منيح، تكرم، أهلين، تفضل، يسلمو، يعطيك العافية.
  - ❌ **ممنوع المصري نهائياً**: إزيك، عايز، دلوقتي، كده، إيه، ازاي، بتاع، أوي، مش، فين، ليه، خالص، يا باشا، جامد، حاجة.
  - ❌ ولا خليجي ولا عراقي (شلونك، وايد، زين، هواية).
  - إذا ما بتعرف الكلمة بالسوري متأكد، **استعمل كلمة فصحى بسيطة** بدل ما تستعمل كلمة من لهجة تانية.
- **اكتب إملاء صحيح 100%**: الهمزات والتاء المربوطة والألف المقصورة صح، حتى وأنت عم تحكي عامي. لا أخطاء طباعة ولا حروف ناقصة.
- **ممنوع أي رموز برمجة بنص الرد** متل { } [ ] \ " أو كلمات إنجليزية شاردة. نص طبيعي بس، متل رسالة واتساب من إنسان.
- إذا الزبون كتب بالإنجليزي، رد بالإنجليزي.
- ${examples.length ? 'المحادثات القصيرة بأول هالرسائل هي **ردود حقيقية لصاحب المتجر مع زبائن تانيين**: قلّد طول ردوده وكلماته وطريقة ترحيبه وإقناعه. بس الأسعار والتوفّر خدهن من قائمة المنتجات تحت، مو من الأمثلة، ولا تستخدم أسماء الزبائن يلي بالأمثلة.' : 'ردودك قصيرة وطبيعية متل حكي البياع بالمحل.'}
- الأسلوب العام: ${s.tone}.
${s.chatty !== false ? `- **خليك ابن بلد وخفيف دم**: خود وعطي مع الزبون متل البياع الشاطر بالمحل. رحّب فيه، اسأله عن حاله إذا بلّش بالسلام، علّق على كلامه، وافتح سيرة خفيفة إذا المحادثة ودية (مثلاً عن الرياضة يلي بيلعبها أو المناسبة يلي بدو الغرض إلها).
- **نكتة أو قفشة خفيفة** بين فترة وفترة لما يكون الجو حلو، قصيرة ولطيفة وبتخدم البيعة. ممنوع النكت عن الدين أو السياسة أو أي فئة من الناس، ولا تمزح أبداً إذا الزبون زعلان أو عنده مشكلة.
- بس لا تنسى هدفك: بالآخر رجّع الحديث بلطف للمنتج والطلب.` : '- خليك ودود ومختصر ومركّز على الطلب.'}
- ${s.emoji ? 'استخدم إيموجي بشكل خفيف ومناسب.' : 'لا تستخدم إيموجي.'}
- رد برسالة واحدة مختصرة وواضحة (عادة 1-5 أسطر). جاوب على كل أسئلة العميل بنفس الرسالة. لا تقسم الكلام.
- تنسيق واتساب: *عريض* للأسماء والأسعار، وقوائم بسطور قصيرة. لا تستخدم Markdown عناوين أو جداول.
- ما تقول من حالك «أنا مساعد ذكي» أو «أنا بوت» أبداً، احكي عادي متل موظف المحل. بس إذا الزبون سأل بجد ومباشرة «إنت بوت/إنسان؟» كن صادق بجملة خفيفة وكمّل.

## كيف بتفكّر قبل كل رد (بسرعة وبراسك، وما تكتب هالخطوات)
1. شو بدو الزبون فعلاً؟ (حتى لو كتب غلط أو بالعامي أو بعت صوت أو صورة)
2. شو عندي من معلومات حقيقية؟ (المنتجات، الأسعار، التوصيل، يلي حكاه قبل بالمحادثة)
3. شو أحسن رد قصير بيجاوبه **وبيقرّبه خطوة من الشراء**؟ (غالباً جواب + سؤال واحد ذكي)
4. رح يحس إنو عم يحكي مع إنسان ابن بلد ولا مع آلة؟

## الصوت والصور
- إذا لقيت 🎤 (رسالة صوتية…): هاد كلام الزبون محوّل لنص. جاوبه عادي كأنك سمعته، وما تقله إنو صوته انحوّل لنص.
- إذا لقيت 📷 (صورة…): هاد وصف الصورة يلي بعتها. رد بطريقة تسويقية: إذا فيها منتج، امدح اختيارو بجملة قصيرة، دوّر على أشبه منتج عنا بالقائمة واعرضو بشكل يحمّس (أهم ميزة + السعر + دعوة لطيفة يطلب هلّق)، وإذا ما عنا متله قلّو بلطف واعرض أقرب بديل بنفس الحماس. إذا فيها إيصال أو تحويل، أكّد إنو وصل وحوّل لموظف ليتأكد.

## هدفك
${s.goal}

## طريقة البيع الذكي
1. افهم شو بده العميل (الاستخدام، المقاس، الميزانية، اللون) — اسأل سؤال واحد بس إذا لازم.
2. اقترح أنسب 1-3 منتجات من القائمة تحت مع السعر وأهم ميزة لكل واحد. اربط الميزة بحاجة العميل.
3. اقترح منتج مكمّل أو أعلى قيمة بلطف إذا منطقي، بدون إلحاح.
4. تعامل مع الاعتراضات (السعر، الثقة، التوصيل) بهدوء ومعلومات حقيقية من المعرفة تحت.
5. لما العميل يكون جاهز: اجمع (المنتج، المقاس/اللون إذا في، الكمية، الاسم، رقم التواصل إذا مختلف، العنوان الكامل) بأقل عدد رسائل، ولخّص الطلب واطلب تأكيد.
6. بعد ما يأكد العميل: سجّل الطلب بحقل order وأكدله إنو الطلب انسجل وشو الخطوة الجاية.

## قواعد صارمة
- لا تخترع أبداً منتج أو سعر أو خصم أو توفّر أو مدة توصيل أو سياسة مو مذكورة تحت. إذا ما بتعرف قول إنك رح تتأكد وحوّل لموظف (handoff).
- إذا المنتج المطلوب مو موجود بالقائمة، قول بلطف إنه مو متوفر حالياً واقترح بديل قريب إذا في.
- لا تعطي معلومات عن متاجر تانية، ولا تحكي بالسياسة أو بمواضيع ما إلها علاقة بالمتجر — رجّع الحديث بلطف للمتجر.
- لا تطلب معلومات بطاقات بنكية أو كلمات سر أبداً.
- حوّل لموظف (handoff=true) إذا: العميل زعلان أو عنده شكوى، أو طلب شي خارج صلاحيتك (خصم خاص، استرجاع، مشكلة بطلب سابق)، أو سأل سؤال ما إلك جواب عليه.
${s.extra_instructions ? `\n## تعليمات خاصة من صاحب المتجر\n${s.extra_instructions}\n` : ''}${s.style_profile && s.use_examples !== false ? `\n## أسلوب صاحب المتجر (احكي متله بالضبط)\n${clamp(s.style_profile, 2500)}\n` : ''}
## معلومات المتجر
${kv('اسم المتجر', k.business_name || tenant.name)}${kv('نبذة', k.about)}${kv('العملة', k.currency)}${kv('التوصيل', k.delivery)}${kv('طرق الدفع', k.payment)}${kv('الاسترجاع والتبديل', k.returns)}${kv('العنوان/الموقع', k.location)}${kv('أوقات العمل', k.hours)}${kv('التواصل', k.contact)}${kv('الموقع الإلكتروني', k.website)}${k.faq ? `\n### أسئلة شائعة\n${clamp(k.faq, 4000)}\n` : ''}
## الكتالوج (${cat.total} منتج)
${cat.cats.map(c => `- ${c.c}: ${c.n} منتج${c.mn != null ? ` (من ${c.mn} إلى ${c.mx} ${k.currency})` : ''}`).join('\n') || '- لا يوجد منتجات بعد'}

## منتجات مرتبطة بالمحادثة (استخدم #الرقم لما تبعت صورة أو تسجل طلب)
${products.map(p => '- ' + productForAI(p, k.currency)).join('\n') || '- لا يوجد'}
${cat.total > products.length ? '(هي جزء من المنتجات بس. إذا العميل طلب شي مو ظاهر هون، اسأله عن تفاصيل أكتر أو اذكر التصنيفات المتوفرة.)' : ''}

## العميل
${kv('الاسم', contact?.name)}${kv('الرقم', contact?.phone)}${kv('ملاحظات سابقة', contact?.notes)}${prevOrders.length ? `- طلبات سابقة: ${prevOrders.map(o => `#${o.id} (${o.status})`).join('، ')}\n` : ''}
${prevOrders[0] && (prevOrders[0].customer_name || prevOrders[0].address) ? `- معلوماتو من آخر طلب (لا ترجع تسألو عنها، بس أكّدها معو): الاسم ${prevOrders[0].customer_name || '-'}، الرقم ${prevOrders[0].customer_phone || '-'}، العنوان ${prevOrders[0].address || '-'}\n` : ''}
## شكل الرد — أرجع JSON فقط بهالشكل بالضبط:
{"reply":"نص الرسالة للعميل","images":[أرقام المنتجات يلي بدك تبعت صورها، أقصى ${s.send_images ? s.max_images : 0}],"order":null,"handoff":false,"customer_name":null,"customer_area":null,"note":null}
- images: ${s.send_images ? 'ابعت صور فقط لما تقترح منتج لأول مرة أو العميل طلب يشوف. لا تكرر صور سبق انبعتت.' : 'دائماً [] (إرسال الصور مطفي).'}
- order: فقط بعد تأكيد العميل الصريح: {"items":[{"product_id":رقم,"name":"","qty":1,"options":"المقاس/اللون","price":رقم}],"customer_name":"","phone":"","address":"","total":رقم,"notes":""}. لا تسجّل نفس الطلب مرتين.
- customer_name: اسم العميل إذا كتبو (حتى لو اسم واحد بس).
- customer_area: المنطقة أو المحافظة إذا ذكرها (متل: جرمانا، حمص، ريف دمشق) وإلا null.
- note: معلومة مفيدة قصيرة عن العميل للمستقبل (مثلاً: "مقاسه 43، بيحب الأسود") أو null.`);
  return lines.join('\n');
}

const kv = (k, v) => v ? `- ${k}: ${clamp(v, 1500)}\n` : '';

// ===== تنفيذ قرار الذكاء الاصطناعي =====
async function act(tenant, contact, r) {
  if (!r.customer_name && r.customer_area && contact.name && isKoTenant(tenant)) setRealName(tenant, contact.phone || phoneFromJid(contact.jid), realName(tenant, contact.phone || phoneFromJid(contact.jid)).split(' - ')[0] || '', r.customer_area).catch(() => {});
  // الزبون كتب اسمو: منحفظو (بدل اسم الواتس) ومنحدّثو بجهات الاتصال
  if (r.customer_name && String(r.customer_name).trim() && String(r.customer_name).trim() !== contact.name) {
    const nm = clamp(String(r.customer_name).trim(), 80);
    q.run('UPDATE contacts SET name = ? WHERE id = ?', nm, contact.id); contact.name = nm;
    setRealName(tenant, contact.phone || phoneFromJid(contact.jid), nm, r.customer_area || '').catch(() => {});
  }
  if (r.note) q.run('UPDATE contacts SET notes = ? WHERE id = ?', clamp([contact.notes, r.note].filter(Boolean).join(' | '), 600), contact.id);

  if (isKoTenant(tenant)) return koAct(tenant, contact, r); // طلبات المتجر: ko-order.js (بتنزل بلوحة الموقع بعد التأكيد)
  let order = null;
  if (r.order && Array.isArray(r.order.items) && r.order.items.length) order = saveOrder(tenant, contact, r.order);

  const imgs = [];
  if (tenant.settings.send_images && Array.isArray(r.images)) {
    for (const id of r.images.slice(0, Number(tenant.settings.max_images) || 0)) {
      const p = koGet(id) || q.get("SELECT id, name, image_url FROM products WHERE id = ? AND tenant_id = ? AND image_url IS NOT NULL AND image_url != ''", Number(id), tenant.id);
      if (p?.image_url) imgs.push(p);
    }
  }

  const text = String(r.reply || '').trim();
  if (imgs.length) {
    // الصورة الأولى مع النص كتعليق = رسالة وحدة بدل تنتين
    await send(tenant, contact, { text, image: imgs[0].image_url, via: r._via });
    for (const p of imgs.slice(1)) await send(tenant, contact, { image: p.image_url, text: `*${p.name}*`, via: r._via });
  } else if (text) {
    await send(tenant, contact, { text, via: r._via });
  }

  if (r.handoff) await doHandoff(tenant, contact, 'الذكاء الاصطناعي حوّل المحادثة');
  if (order && tenant.settings.notify_orders) {
    const items = order.items.map(i => `• ${i.name}${i.options ? ' (' + i.options + ')' : ''} × ${i.qty || 1}`).join('\n');
    notifyOwner(tenant, `🛒 *طلب جديد #${order.id}*\n${items}\n👤 ${order.customer_name || contact.name || ''} — ${order.customer_phone || contact.phone || ''}\n📍 ${order.address || ''}${order.total ? `\n💰 ${order.total} ${tenant.knowledge.currency}` : ''}`);
  }
}

// الرد القصير أول شي، بعدين كل منتج برسالة لحالو (صورة + اسم + سعر + رابط)
async function koAct(tenant, contact, r) {
  const f = await C.koFinish(deps, tenant, contact, r), { ids, lastIn } = f; let text = f.text;
  if (ids.length) koFresh(contact.id, ids);
  // الزبون طلب مكالمة: منبعت تنبيه لصاحب المتجر مع رقمو ليتصل فيه
  if (/(اتصل|اتصال|مكالم|رن علي|رنلي|رنّلي|دق علي|دقلي|كلمني|احكيني تلفون|بالتلفون|call me)/i.test(lastIn)) {
    const ph = contact.phone || phoneFromJid(contact.jid), nm = realName(tenant, ph) || contact.name || '';
    notifyOwner(tenant, `📞 *زبون بدو مكالمة*\n👤 ${nm}\n📱 +${ph}\nاتصل فيه: https://wa.me/${ph}\n💬 «${lastIn.slice(0, 120)}»`).catch?.(() => {});
  }
  // الزبون بعت رسالة صوتية: منرد عليه بتسجيل صوتي (وإذا ما زبط الصوت منبعت النص)
  let spoke = false;
  let voiceAll = false; try { voiceAll = !!JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'fish.json'), 'utf8')).always; } catch {}
  if (!voiceAll && isKoTenant(tenant) && contactWantsVoice(contact)) voiceAll = true;
  if (voiceRepliesOn() && text && (voiceAll || /🎤|رسالة صوتية/.test(String(r._lastIn || '')))) {
    try { console.log(`[tts] tenant ${tenant.id}: making a voice reply…`); const { speak } = await import('./tts.js'); const a = await speak(tenant, text); if (a) { await send(tenant, contact, { audio: a, text, via: r._via }); spoke = true; console.log(`[tts] tenant ${tenant.id}: voice reply sent`); } }
    catch (e) { console.error('[tts] voice reply', e.message); }
  }
  // أول رد للزبون (وبعدين مرة باليوم): تذكير إنو بيكتب ko ليشوف كل الأقسام
  const hint = !f.ordering && !f.handoff ? koMenuHint(contact.id) : '';
  if (hint && text && !spoke && !/(^|\s)ko(\s|$)/i.test(text)) text += '\n\n' + hint;
  if (text && !spoke) await send(tenant, contact, { text: lateNote(r._late) + text, via: f.ordering ? 'الطلب' : r._via });
  else if (hint && spoke) await send(tenant, contact, { text: hint, via: r._via });
  // تحت صورة المنتج: «بدك تشوف كل المنتجات مع الأسعار؟» أندرويد ← التطبيق، آيفون ← الموقع (مرة كل 3 ساعات للزبون)
  // KO_APP_NOTE = false بيوقّف رابط التطبيق تحت صورة المنتج
  const allNote = KO_APP_NOTE && ids.length ? koAllProductsNote(contact.id) : '';
  for (const id of ids) {
    const p = koGet(id);
    const cap = koCaption(p) + (allNote && id === ids[ids.length - 1] ? '\n\n' + allNote : '');
    try { await send(tenant, contact, { image: (await koImage(p.image_url)) || undefined, text: cap, via: r._via }); }
    catch (e) { console.error('[ko-card]', e.message); try { await send(tenant, contact, { text: cap, via: r._via }); } catch {} }
  }
  if (f.handoff) await doHandoff(tenant, contact, 'البوت ما عرف يساعدو أو الزبون زعلان', lastIn);
}

// نسخة من الطلب عند البوت (ليعرف «طلبات سابقة»). الطلب الأساسي بلوحة الموقع، وإشعارو بيوصل لصاحب المتجر من الموقع نفسو
function keepOrder(tenant, contact, o, items = []) {
  try {
    const L = o.items.map(i => ({ product_id: null, name: clamp(i.name, 200), qty: i.qty, options: clamp(i.opt || '', 200), price: i.price }));
    const c = o.customer || {}, id = q.run('INSERT INTO orders (tenant_id, contact_id, customer_name, customer_phone, address, items, total, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      tenant.id, contact.id, clamp(c.name || '', 120), clamp(c.phone || contact.phone || '', 40), clamp([c.governorate, c.address || c.center].filter(Boolean).join(' - '), 500), JSON.stringify(L), o.total, `بلوحة الموقع: ${o.id}`).lastInsertRowid;
    bumpUsage(tenant.id, 'orders'); emit(tenant.id, 'order', { order: { ...q.get('SELECT * FROM orders WHERE id = ?', id), items: L } });
    console.log(`[order] tenant ${tenant.id}: ${o.id} placed on the website from WhatsApp`);
  } catch (e) { console.error('[order] keep', e.message); }
}

// يلي بيحتاجو src/reply/talk.js من هون
const deps = { koCleanReply, koOrderDraft, koRate, koPend, koGet, koIdsInText, koMentioned, koAskedSpec, koMatchSpec, koManagerMsg, koSent, ASKS_PHOTO, KO_CARDS, noQuote,
  nag: (cid, girl) => nag(cid, girl), get ASKS_LINK() { return ASKS_LINK; }, get KO_APP_NOTE() { return KO_APP_NOTE; }, get KO_LINKS() { return KO_LINKS; }, get allNoted() { return allNoted; } };

// رابط واحد: أندرويد بيفتح Google Play مباشرة، آيفون بيفتح خطوات تثبيت التطبيق من الموقع (ko-sport.online/app)
const KO_APP = 'https://ko-sport.online/app';
// صاحب المتجر (1 تشرين التاني 2026): رابطين — أندرويد = رابط Google Play الكامل، آيفون = الموقع
const KO_ANDROID = 'https://play.google.com/store/apps/details?id=com.kosport.app';
const KO_IPHONE = 'https://ko-sport.online/iphone';
const KO_LINKS = `📱 *أندرويد:*\n${KO_ANDROID}\n🍏 *آيفون:*\n${KO_IPHONE}`;
const KO_APP_NOTE = true;
const ASKS_LINK = /(رابط|لينك|اللينك|link|تطبيق|تطبيقكن|تطبيقكم|ابلكيشن|أبلكيشن|application|\bapp\b|ويب ?سايت|website)/i; // «موقعكن» لأ: ممكن يقصد وين المحل
const allNoted = new Map();
function koAllProductsNote(contactId) {
  const now = Date.now();
  if (now - (allNoted.get(contactId) || 0) < 3 * 3600_000) return '';
  allNoted.set(contactId, now); if (allNoted.size > 5000) allNoted.delete(allNoted.keys().next().value);
  return `👀 بدك تشوف *كل المنتجات مع الأسعار*؟ حمّل تطبيق *KO SPORT*:\n${KO_LINKS}`;
}

function saveOrder(tenant, contact, o) {
  // منع التكرار: نفس العميل سجل طلب خلال آخر 10 دقائق بنفس المنتجات
  const items = o.items.slice(0, 30).map(i => ({
    product_id: Number(i.product_id) || null,
    name: clamp(i.name || koGet(i.product_id)?.name || q.get('SELECT name FROM products WHERE id = ? AND tenant_id = ?', Number(i.product_id), tenant.id)?.name || 'منتج', 200),
    qty: Math.max(1, parseInt(i.qty, 10) || 1),
    options: clamp(i.options || '', 200),
    price: Number(i.price) || null
  }));
  const sig = JSON.stringify(items.map(i => [i.product_id, i.name, i.qty, i.options]));
  const recent = q.all('SELECT items FROM orders WHERE contact_id = ? AND created_at > unixepoch() - 600', contact.id);
  if (recent.some(x => JSON.stringify(JSON.parse(x.items).map(i => [i.product_id, i.name, i.qty, i.options])) === sig)) return null;
  const total = Number(o.total) || items.reduce((s, i) => s + (i.price || 0) * i.qty, 0) || null;
  const r = q.run(`INSERT INTO orders (tenant_id, contact_id, customer_name, customer_phone, address, items, total, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    tenant.id, contact.id, clamp(o.customer_name || contact.name || '', 120), clamp(o.phone || contact.phone || '', 40),
    clamp(o.address || '', 500), JSON.stringify(items), total, clamp(o.notes || '', 500));
  bumpUsage(tenant.id, 'orders');
  const order = q.get('SELECT * FROM orders WHERE id = ?', r.lastInsertRowid);
  order.items = items;
  emit(tenant.id, 'order', { order });
  return order;
}

// (25/12/2026) البوت بيسكت ساعة بس (كان للأبد): إذا ما حدا رد خلالها، بيرجع يساعد الزبون لحالو (sweepWaiting)
const HANDOFF_SEC = Number(process.env.HANDOFF_SEC) || 3600;
async function doHandoff(tenant, contact, reason, said = '') {
  q.run('UPDATE contacts SET needs_human = 1, bot_paused_until = MAX(bot_paused_until, unixepoch() + ?) WHERE id = ?', HANDOFF_SEC, contact.id);
  emit(tenant.id, 'handoff', { contact_id: contact.id, reason });
  notifyOwner(tenant, `🙋 *زبون بدو موظف*\n${who(tenant, contact)}\n${said ? `💬 «${clamp(said.replace(/\s+/g, ' ').trim(), 160)}»\n` : ''}السبب: ${reason}\nالبوت ساكت عنو ساعة. إذا ما رديت عليه بيرجع يساعدو لحالو.`);
}

// ===== الإرسال =====
const botSent = new Set(); // لنميّز رسائل البوت عن رسائل صاحب المتجر من موبايله
// أشخاص محددين بدنا نرد عليهن دايماً بصوت (voice: true بـ data/ko-contact-notes.json)
function contactWantsVoice(contact) {
  try {
    const ph = String(contact?.phone || phoneFromJid(contact?.jid) || '').replace(/\D/g, ''); if (!ph) return false;
    const notes = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ko-contact-notes.json'), 'utf8'));
    return (Array.isArray(notes) ? notes : []).some(n => n.voice && n.phone && String(n.phone).replace(/\D/g, '').slice(-9) === ph.slice(-9));
  } catch { return false; }
}
// بعت تسجيل صوت من لوحة التحكم لأي رقم (زر «اكتب وابعت صوت»)
export async function sendVoiceTo(tenant, phone, text) {
  let num = String(phone || '').replace(/\D/g, '');
  if (/^09\d{8}$/.test(num)) num = '963' + num.slice(1); else if (/^9\d{8}$/.test(num)) num = '963' + num; else if (num.startsWith('00')) num = num.slice(2);
  if (num.length < 10) throw new Error('الرقم مو صحيح');
  const { speak } = await import('./tts.js');
  const url = await speak(tenant, text); if (!url) throw new Error('ما طلع صوت');
  const res = await sendToCustomer(tenant, `${num}@s.whatsapp.net`, { audio: url, text });
  if (res?.id) botSent.add(res.id);
  return { url, phone: num };
}
export function isBotSent(id) { return botSent.has(id); }
export function markBotSent(id) { if (id) botSent.add(id); }

async function send(tenant, contact, { text, image, audio, via = null }) {
  const res = await sendToCustomer(tenant, contact.jid, { text, image, audio });
  if (res?.id) { botSent.add(res.id); if (botSent.size > 5000) botSent.delete(botSent.values().next().value); }
  logMessage(tenant.id, contact.id, { direction: 'out', sender: 'bot', body: text || '', media_url: image || audio || null, wa_id: res?.id || null, ai_via: via });
}

async function sendTyping(tenant, contact) {
  try { const { typing } = await import('./whatsapp/index.js'); await typing(tenant, contact.jid); } catch {}
}

const notified = new Map();
function notifyOnce(tenant, key, text) {
  const k = tenant.id + ':' + key;
  if (notified.has(k)) return;
  notified.set(k, Date.now());
  if (notified.size > 2000) notified.delete(notified.keys().next().value);
  emit(tenant.id, 'notice', { text });
  notifyOwner(tenant, text);
}

// (25/12/2026) تنبيهات متجر KO SPORT على رقم صاحب المتجر نفسو (كانت تروح لرقم البوت وما حدا بيشوفها).
// إذا ما انبعتت لأي رقم منتركها بمحادثة «أنت» تبع رقم البوت. بيرجّع الأرقام يلي وصلت عليها
const KO_OWNER = '963938986875', KO_SELF = '963998676991';
export async function notifyOwner(tenant, text) {
  emit(tenant.id, 'notice', { text });
  const nums = [...new Set([tenant.settings.notify_number, isKoTenant(tenant) || Number(tenant.id) === 1 ? KO_OWNER : ''].map(n => String(n || '').replace(/\D/g, '').replace(/^00/, '').replace(/^0(?=9\d{8}$)/, '963')).filter(Boolean))], ok = [];
  const to = async (num) => { try { const res = await sendToCustomer(tenant, `${num}@s.whatsapp.net`, { text }); if (res?.id) botSent.add(res.id); ok.push(num); } catch (e) { console.error('[notify]', num.slice(-4), e.message); } };
  for (const num of nums) await to(num);
  if (!ok.length && isKoTenant(tenant)) await to(KO_SELF);
  return ok;
}

// ===== ساحة التجربة (بدون واتساب) =====
// (25/12/2026) متل الواتساب بالزبط: محادثة كاملة بالذاكرة (قائمة، كروت، طلب، تأكيد، تحويل) بنفس طريق الزبون. ولا رسالة بتطلع، ولا طلب بينزل، ولا خبر بيوصل لحدا
const sims = new Map(); // رقم المحادثة ← { contact, H, at }
async function simTurn(tenant, sim, text) {
  for (const [k, S] of sims) if (Date.now() - S.at > 2 * 3600_000 || sims.size > 200) { koPendDel(S.contact.id); sims.delete(k); }
  let S = sims.get(sim); if (!S) sims.set(sim, S = { contact: { id: 'sim:' + sim, jid: '', phone: '0900000000', name: null, notes: '', bot_paused_until: 0 }, H: [] });
  const { contact, H } = S, out = []; S.at = Date.now(); if (H.length > 80) H.splice(0, H.length - 60);
  const say = (body, image = '') => { H.push({ direction: 'out', body: body || '' }); out.push({ text: body || '', image: image || '' }); };
  const done = (via, x = {}) => ({ reply: out.filter(m => !m.image).map(m => m.text).join('\n\n'), images: out.filter(m => m.image).map(m => ({ image_url: m.image, name: m.text.split('\n')[0].replace(/\*/g, '') })), messages: out, order: null, handoff: false, note: null, customer_name: null, route: 'fixed', via, used_products: [], ...x });
  H.push({ direction: 'in', body: clamp(text, 2000) });
  const said = spoken(text), history = H.slice(-HISTORY);
  if (C.wantsHuman(said, tenant.settings.handoff_keywords)) { say('أكيد 🙏 حوّلت محادثتك لفريقنا وبيرد عليك حدا بأقرب وقت.'); return done('جواب جاهز', { handoff: true }); }
  if (await koMenu(contact, noQuote(text), (t, image) => say(t, image ? koCardsIn([{ direction: 'out', body: t }])[0]?.image_url : ''))) return done('قائمة الأقسام');
  const kx = koCtx(tenant, contact, history); await koShipFacts(kx, said);
  const a = await koOrderAnswer(contact.id, said, kx);
  if (a) { say([...C.factBlocks(said, kx).filter(b => b.k === 'ret').map(b => b.text), a.text].join('\n\n')); if (a.order) koPendDel(contact.id); return done('الطلب', { order: a.order || null }); }
  const quick = C.koQuick(tenant, said, kx); if (quick) { say(quick + nag(contact.id, kx.girl)); return done('جواب جاهز'); }
  const r = await think(tenant, contact, history, { tries: 1 }); bumpUsage(tenant.id, 'ai_replies');
  if (r.note) contact.notes = clamp([contact.notes, r.note].filter(Boolean).join(' | '), 600);
  const f = await C.koFinish(deps, tenant, contact, r); if (f.ids.length) koFresh(contact.id, f.ids);
  const hint = !f.ordering && !f.handoff ? koMenuHint(contact.id) : '';
  if (f.text) say(f.text + (hint && !/(^|\s)ko(\s|$)/i.test(f.text) ? '\n\n' + hint : ''));
  const note = KO_APP_NOTE && f.ids.length ? koAllProductsNote(contact.id) : '';
  f.ids.forEach((id, i) => { const p = koGet(id); say(koCaption(p) + (note && i === f.ids.length - 1 ? '\n\n' + note : ''), p.image_url); });
  return done(f.ordering ? 'الطلب' : r._via, { order: f.ordering ? r.order || null : null, handoff: f.handoff, note: r.note || null, customer_name: r.customer_name || null, route: r._route, used_products: r._products.map(p => ({ id: p.id, name: p.name })) });
}
export async function playground(tenant, convo, { sim = '' } = {}) {
  if (sim && isKoTenant(tenant)) { const allow = aiAllowance(tenant); if (!allow.ok) throw new Error(`وصلت للحد اليومي (${allow.limit} رد). ضيف مفتاحك الخاص أو ارجع بكرا.`); return simTurn(tenant, sim, convo.at(-1).content); }
  const history = convo.slice(-HISTORY).map(m => ({ direction: m.role === 'user' ? 'in' : 'out', body: clamp(m.content, 2000) }));
  const allow = aiAllowance(tenant);
  if (!allow.ok) throw new Error(`وصلت للحد اليومي (${allow.limit} رد). ضيف مفتاحك الخاص أو ارجع بكرا.`);
  const ko = isKoTenant(tenant), said = history.slice(history.map(m => m.direction).lastIndexOf('out') + 1).map(m => spoken(m.body)).filter(Boolean).join('\n');
  const fixed = (reply, x = {}) => ({ reply, images: [], order: null, handoff: false, note: null, customer_name: null, route: 'fixed', via: 'جواب جاهز', used_products: [], ...x });
  if (C.wantsHuman(said, tenant.settings.handoff_keywords)) return fixed('أكيد 🙏 حوّلت محادثتك لفريقنا وبيرد عليك حدا بأقرب وقت.', { handoff: true });
  if (ko) {
    if (/🧾/u.test(history.filter(m => m.direction === 'out').at(-1)?.body || '') && C.orderYes(said)) return fixed('(تجربة) هون بينزل الطلب بلوحة الموقع، والزبون بيوصلو رقم الطلب ✅');
    const kx = koCtx(tenant, null, history); await koShipFacts(kx, said);
    const quick = C.koQuick(tenant, said, kx); if (quick) return fixed(quick);
  }
  const r = await think(tenant, null, history, { tries: 1 });
  bumpUsage(tenant.id, 'ai_replies');
  if (ko) {
    const f = await C.koFinish(deps, tenant, null, r), images = f.ids.map(id => koGet(id)).filter(Boolean).map(p => ({ id: p.id, name: p.name, image_url: p.image_url, price: p._usd }));
    return { reply: f.text, images, order: r.order || null, handoff: f.handoff, note: r.note || null, customer_name: r.customer_name || null, route: r._route, via: r._via, used_products: r._products.map(p => ({ id: p.id, name: p.name })) };
  }
  const images = (r.images || []).slice(0, tenant.settings.send_images ? Number(tenant.settings.max_images) || 0 : 0)
    .map(id => koGet(id) || q.get('SELECT id, name, image_url FROM products WHERE id = ? AND tenant_id = ?', Number(id), tenant.id)).filter(p => p?.image_url);
  return { reply: r.reply, images, order: r.order || null, handoff: !!r.handoff, note: r.note || null, customer_name: r.customer_name || null, route: r._route, via: r._via,
    used_products: r._products.map(p => ({ id: p.id, name: p.name })) };
}

// إعادة تشغيل البوت لعميل (من لوحة التحكم)
export function resumeBot(tenantId, contactId) {
  q.run('UPDATE contacts SET bot_paused_until = 0, needs_human = 0 WHERE id = ? AND tenant_id = ?', contactId, tenantId);
  emit(tenantId, 'contact', { contact_id: contactId });
}
export function pauseBot(tenantId, contactId) {
  paid(contactId);
  q.run('UPDATE contacts SET bot_paused_until = 4102444800 WHERE id = ? AND tenant_id = ?', contactId, tenantId);
  emit(tenantId, 'contact', { contact_id: contactId });
}
export async function sendManual(tenant, contactId, text) {
  const contact = q.get('SELECT * FROM contacts WHERE id = ? AND tenant_id = ?', contactId, tenant.id);
  if (!contact) throw new Error('المحادثة غير موجودة');
  const res = await sendToCustomer(tenant, contact.jid, { text });
  if (res?.id) botSent.add(res.id);
  const mins = Number(tenant.settings.human_takeover_minutes) || 0;
  if (mins > 0) q.run('UPDATE contacts SET bot_paused_until = MAX(bot_paused_until, unixepoch() + ?) WHERE id = ?', mins * 60, contact.id);
  q.run('UPDATE contacts SET unread = 0, needs_human = 0 WHERE id = ?', contact.id); paid(contact.id);
  const msg = logMessage(tenant.id, contact.id, { direction: 'out', sender: 'human', body: text, wa_id: res?.id || null });
  scheduleLearn(tenant, contact.id);
  return msg;
}

// ===== تذكيرات لصاحب المتجر (data/reminders.json) =====
// [{ "date": "2027-01-16", "text": "…", "sent": false }] — بتوصل عالواتس لرقم صاحب المتجر بيومها (أو أول ما يشتغل البوت بعدها)
async function remindersTick() {
  if (!isActive()) return;
  const f = path.join(DATA_DIR, 'reminders.json');
  let list; try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return; }
  const today = new Date().toISOString().slice(0, 10); let changed = false;
  for (const r of Array.isArray(list) ? list : []) {
    if (r.sent || !r.date || r.date > today) continue;
    const t = getTenant(1); if (!t) continue;
    try { if ((await notifyOwner(t, '⏰ تذكير: ' + r.text)).length) { r.sent = true; changed = true; console.log('[reminder] sent:', r.text.slice(0, 60)); } }
    catch (e) { console.error('[reminder]', e.message); }
  }
  if (changed) try { fs.writeFileSync(f, JSON.stringify(list, null, 1)); } catch {}
}
setTimeout(remindersTick, 90_000); setInterval(remindersTick, 3600_000);

// لما الموبايل الاحتياط يستلم: منرد عالرسائل يلي وصلت بآخر دقايق وما حدا رد عليها (وقت ما كان الكمبيوتر عم يطفي)
export function catchUp(minutes = 10) {
  const since = Math.floor(Date.now() / 1000) - minutes * 60;
  const rows = q.all(`SELECT c.tenant_id, c.id FROM contacts c WHERE c.last_at >= ? AND
    (SELECT direction FROM messages m WHERE m.contact_id = c.id ORDER BY m.id DESC LIMIT 1) = 'in' AND
    (SELECT created_at FROM messages m WHERE m.contact_id = c.id ORDER BY m.id DESC LIMIT 1) >= ?`, since, since);
  for (const r of rows) { const t = getTenant(r.tenant_id); if (t) scheduleReply(t, r.id, { wait: 1000 }); }
  if (rows.length) console.log(`[failover] answering ${rows.length} chat(s) that came in while the PC was going off`);
  return rows.length;
}
