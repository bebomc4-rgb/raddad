// الربط بمسح QR أو كود الربط (غير رسمي — مجاني، بس في خطر حظر الرقم)
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ROOT } from '../config.js';
import { q, getSetting } from '../db.js';
import { emit } from '../events.js';
import { phoneFromJid } from '../text.js';
import { getTenant } from '../tenants.js';
import { trialStatus } from '../trial.js';
import { isActive } from '../failover.js';
import { hasService, contactsOn, oldCutoff } from '../services.js';
import * as M from './mirror.js';
import './baileys-patch.js'; // (1/12/2026) لازم يشتغل قبل ما تنحمّل Baileys: offline="0" = رسالة حية

const sessions = new Map(); // tenantId -> state
// (14/12/2026) صاحب المتجر: «التأكيد كان بلمح البصر وصار يتأخر — حلّها من العمق وللأبد»: السبب كان هون.
// كل إعادة اتصال (start) بتعمل جلسة جديدة، والمؤقتات (أسماء مخفية كل 15 د، حفظ الكل كل 10 د، فحص كل 30 ث) كانت تنعمل
// على الجلسة الجديدة وما حدا يوقّف القديمة ← بعد ساعات بيتكدّسو بالمئات، والمعالج بيعلق، واتساب بيقطع (408)، ورسائل التأكيد بتستنّى.
// هلق المؤقتات محفوظة لكل مشترك برّا الجلسة: أي اتصال جديد بيوقّف القديمة أول شي، وكل مؤقت بيوقّف حالو إذا جلستو ما عادت الحالية.
const connTimers = new Map(); // tenantId -> [interval ids]
function clearConnTimers(tenantId) { for (const t of connTimers.get(tenantId) || []) clearInterval(t); connTimers.delete(tenantId); }
function connEvery(tenantId, s, ms, fn) {
  const t = setInterval(() => { if (sessions.get(tenantId) !== s || s.stopped) { clearInterval(t); return; } try { fn(); } catch (e) { console.error('[wa] timer', e.message); } }, ms);
  t.unref?.(); const a = connTimers.get(tenantId) || []; a.push(t); connTimers.set(tenantId, a); return t;
}
const lastPullAt = new Map(); // آخر سحب كامل لجهات الاتصال لكل مشترك (بيضل بعد إعادة الاتصال: ما منعيد السحب الثقيل مع كل اتصال)
const yieldNow = () => new Promise((r) => setImmediate(r));
// كاشف التعليق: إذا الحلقة الرئيسية وقفت أكتر من ثانية ونص منسجّل قديش ومين كان شغّال ([lag] بالسجل وبـ /api/diag)
globalThis.__waHeavy = '';
{ let lagLast = Date.now(); setInterval(() => { const now = Date.now(), d = now - lagLast - 500; lagLast = now; if (d > 1500) console.log(`[lag] event loop stalled ${(d / 1000).toFixed(1)}s${globalThis.__waHeavy ? ' during ' + globalThis.__waHeavy : ''}`); }, 500).unref(); }
async function heavy(label, fn) {
  const prev = globalThis.__waHeavy; globalThis.__waHeavy = label; const t0 = Date.now();
  try { return await fn(); } finally { globalThis.__waHeavy = prev; const d = Date.now() - t0; if (d > 5000) console.log(`[heavy] ${label} took ${(d / 1000).toFixed(1)}s`); }
}
// «وضع نشِط» بواتساب: بعد الدخول، الجهاز لازم يقول لواتساب «أنا نشِط» لحتى يبعتلو الرسائل الجديدة فوراً.
// Baileys بيبعتها مرة وحدة، وإذا فشلت (رفع المفاتيح علق) الجهاز بيضل «أطرش» لحد ما ينقطع. منبعتها كمان مرة نحنا
async function waActive(tenantId, why) {
  const s = sessions.get(tenantId); if (!s?.sock || s.status !== 'open' || typeof s.sock.query !== 'function') return false;
  try { await s.sock.query({ tag: 'iq', attrs: { to: '@s.whatsapp.net', xmlns: 'passive', type: 'set' }, content: [{ tag: 'active', attrs: {} }] }); if (why !== 'ko') console.log(`[wa] tenant ${tenantId}: active mode ok (${why})`); return true; }
  catch (e) { console.log(`[wa] tenant ${tenantId}: active mode failed (${why}): ${e.message}`); return false; }
}
// الموقع فتح رمز تأكيد (KO-XXXXXX): منتأكد فوراً إنو البوت «نشِط» ورح توصلو رسالة الزبون بلحظتها
export function koPoke() { waActive(KO_TENANT, 'ko').catch(() => {}); }
let B = null;               // مكتبة Baileys (بتنحمّل وقت الحاجة)

async function lib() {
  if (B) return B;
  let m;
  try { m = await import('baileys'); }
  catch { throw new Error('مكتبة baileys مو منصّبة. شغّل: npm install'); }
  const d = m.default && typeof m.default === 'object' ? m.default : m;
  const pick = n => m[n] ?? d[n];
  const makeWASocket = [m.default?.default, m.makeWASocket, d.makeWASocket, m.default].find(f => typeof f === 'function');
  B = {
    makeWASocket,
    useMultiFileAuthState: pick('useMultiFileAuthState'),
    DisconnectReason: pick('DisconnectReason') || { loggedOut: 401, restartRequired: 515, connectionReplaced: 440, timedOut: 408 },
    fetchLatestBaileysVersion: pick('fetchLatestBaileysVersion'),
    fetchLatestWaWebVersion: pick('fetchLatestWaWebVersion'),
    Browsers: pick('Browsers'),
    downloadMediaMessage: pick('downloadMediaMessage'),
    BufferJSON: pick('BufferJSON')
  };
  if (B.BufferJSON) M.useBufferJSON(B.BufferJSON);
  return B;
}

const silent = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };
const authDir = id => path.join(DATA_DIR, 'wa-sessions', String(id));
// الرقم مربوط فعلاً إذا ملف الاعتماد فيه هوية الحساب (me)
// 1 تشرين التاني 2026: إعادة تشغيل بنص الكتابة فضّت creds.json (0 بايت) وفصلت الواتس. هلق:
//  - بعد كل حفظ منعمل نسخة سليمة creds.json.bak
//  - إذا creds.json خربان والنسخة سليمة، منرجّعها لحالها قبل ما نفتح الواتس
//  - وقت الإيقاف منستنى آخر حفظ يخلص (stopAll)
const credsOk = f => { try { return !!JSON.parse(fs.readFileSync(f, 'utf8')).me; } catch { return false; } };
function repairCreds(id) {
  const f = path.join(authDir(id), 'creds.json'), b = f + '.bak';
  if (credsOk(f)) return true;
  if (credsOk(b)) { try { fs.copyFileSync(b, f); console.log(`[wa] tenant ${id}: creds.json was broken — restored from the last good copy`); return true; } catch (e) { console.error('[wa] repair creds', e.message); } }
  return false;
}
const hasAuth = id => repairCreds(id);
const pendingSaves = new Set();

export function status(tenantId) {
  const s = sessions.get(tenantId);
  if (!s) return { provider: 'qr', status: hasAuth(tenantId) ? 'connecting' : 'disconnected' };
  return { provider: 'qr', status: s.status, qr: s.qr || null, code: s.code || null, phone: s.phone || null, error: s.error || null };
}

// الإيقاف (تحديث/إعادة تشغيل): منستنى الحفظ يخلص، منسكّر الجلسات بهدوء (بلا ما نعمل logout)
export async function stopAll(ms = 4000) {
  for (const s of sessions.values()) s.stopped = true;
  await Promise.race([Promise.allSettled([...pendingSaves]), new Promise(r => setTimeout(r, ms))]);
  for (const s of sessions.values()) { try { s.sock?.end(undefined); } catch {} }
  await Promise.race([Promise.allSettled([...pendingSaves]), new Promise(r => setTimeout(r, 1500))]);
}

// كل الجلسات (للتشخيص)
export function statusAll() { const o = {}; for (const [id, s] of sessions) o[id] = { status: s.status, phone: s.phone || null, error: s.error || null }; return o; }

function setState(tenantId, patch) {
  const s = sessions.get(tenantId);
  if (!s) return;
  Object.assign(s, patch);
  emit(tenantId, 'wa', status(tenantId));
}

export async function start(tenantId, { pairPhone = null } = {}) {
  const { makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, fetchLatestWaWebVersion, Browsers } = await lib();
  const prev = sessions.get(tenantId);
  clearConnTimers(tenantId); // مؤقتات الجلسة القديمة بتوقف هون (قبل كانت تضل شغّالة للأبد وتتكدّس)
  if (prev?.sock) { try { prev.stopped = true; prev.sock.end(undefined); } catch {} }

  const s = { status: 'connecting', qr: null, code: null, phone: null, error: null, retries: prev?.retries || 0, stopped: false, pairPhone, everOpen: false, qrCount: 0 };
  sessions.set(tenantId, s);
  emit(tenantId, 'wa', status(tenantId));

  fs.mkdirSync(authDir(tenantId), { recursive: true });
  repairCreds(tenantId);
  const { state, saveCreds } = await useMultiFileAuthState(authDir(tenantId));
  let version;
  try {
    // جلب آخر نسخة من بروتوكول واتساب، بس ما منستنى أكتر من 6 ثواني
    // (1/12/2026) واتساب رفض النسخة يلي بتنشرها Baileys (خطأ 405): منجيب النسخة الحية من web.whatsapp.com أول شي
    const race = (p) => Promise.race([Promise.resolve(p).catch(() => null), new Promise(r => setTimeout(() => r(null), 8000))]);
    const live = await race(fetchLatestWaWebVersion?.());
    if (live?.isLatest !== false && live?.version) { version = live.version; globalThis.__waGoodVer = version; }
    else version = globalThis.__waGoodVer || [2, 3000, 1056491763]; // آخر نسخة معروفة إنها مقبولة (1/12/2026)
  } catch {}
  console.log(`[wa] tenant ${tenantId}: connecting${version ? ' (wa v' + version.join('.') + ')' : ''}${pairPhone ? ' with pairing code' : ' with QR'}`);

  const sock = makeWASocket({
    auth: state,
    logger: makeSyncLogger(tenantId), // بس رسائل مزامنة جهات الاتصال (لنعرف ليش الواتس ما بيطبّق الحفظ)
    printQRInTerminal: false,
    markOnlineOnConnect: false,   // حتى يضل موبايلك يوصله إشعارات
    syncFullHistory: true, // (5/12) رجّعناه لرقم صاحب المتجر كمان: بدونو Baileys بيفقد ربط الأرقام المخفية (LID)، ومنو منجيب آخر صور مجتمع الجملة        // لما تربط من جديد: الواتس بيبعت كل المحادثات القديمة (مشان نحفظ كل الأرقام)
    // (جرّبنا «macOS Desktop» مشان المحادثات القديمة: واتساب رفضو بخطأ 428. هاد يلي شغّال، ومع syncFullHistory بيجيب القديم)
    browser: Browsers?.ubuntu ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '22.04.4'],
    ...(version ? { version } : {}),
    getMessage: async () => undefined
  });
  trackSends(sock); // لنعرف أي رسالة طلعت من البوت نفسو
  s.sock = sock; s.saveCreds = saveCreds;
  sock.ev.on('creds.update', (...a) => {
    const p = (async () => {
      await saveCreds(...a);
      const f = path.join(authDir(tenantId), 'creds.json');
      try { const t = fs.readFileSync(f, 'utf8'); if (JSON.parse(t).me) { fs.writeFileSync(f + '.bak.tmp', t); fs.renameSync(f + '.bak.tmp', f + '.bak'); } } catch {}
    })().catch(e => console.error('[wa] save creds', e.message)).finally(() => pendingSaves.delete(p));
    pendingSaves.add(p);
  });
  sock.ev.on('contacts.upsert', (list) => noteContacts(tenantId, list));
  sock.ev.on('contacts.update', (list) => noteContacts(tenantId, (list || []).filter(c => c.name)));
  // نسخة واتساب ويب: الأسماء والمحادثات
  sock.ev.on('contacts.upsert', async list => { try { M.setNames(tenantId, list, await mirrorResolver(tenantId, sock, list)); } catch (e) { console.error('[mirror] names', e.message); } });
  sock.ev.on('contacts.update', async list => { try { M.setNames(tenantId, list, await mirrorResolver(tenantId, sock, list)); } catch {} });
  sock.ev.on('chats.upsert', async list => { try { M.setChats(tenantId, list, await mirrorResolver(tenantId, sock, list)); } catch (e) { console.error('[mirror] chats', e.message); } });
  sock.ev.on('chats.update', async list => { try { M.setChats(tenantId, list, await mirrorResolver(tenantId, sock, list)); emit(tenantId, 'wa_msg', {}); } catch {} });
  sock.ev.on('groups.update', list => { try { M.setGroups(tenantId, Object.fromEntries((list || []).filter(g => g.id && g.subject).map(g => [g.id, g]))); } catch {} });
  // مراقبة ردّ الواتس على حفظ جهات الاتصال: Baileys ما بيفحص الخطأ يلي بيجي جوّا <collection>، فمنفحصو نحنا
  sock.ws?.on?.('frame', (fr) => {
    try {
      if (fr?.tag !== 'iq' || !Array.isArray(fr.content)) return;
      const sync = fr.content.find(c => c?.tag === 'sync'); if (!sync || !Array.isArray(sync.content)) return;
      for (const col of sync.content) {
        if (col?.tag !== 'collection' || col.attrs?.name !== 'critical_unblock_low') continue;
        const kids = Array.isArray(col.content) ? col.content : [];
        const err = kids.find(c => c?.tag === 'error');
        if ((s.syncLog = (s.syncLog || 0) + 1) <= 15) console.log(`[wa] tenant ${tenantId}: contacts sync reply ${JSON.stringify(col.attrs)} [${kids.map(c => c?.tag).join(',')}]`);
        if (col.attrs.type === 'error' || err) {
          s.lastSyncErr = { code: err?.attrs?.code || '', text: err?.attrs?.text || 'error' };
          console.error(`[wa] tenant ${tenantId}: WhatsApp REJECTED a contacts change: ${s.lastSyncErr.code} ${s.lastSyncErr.text}`);
        }
        if (col.attrs.version && !kids.some(c => c?.tag === 'patches' || c?.tag === 'patch' || c?.tag === 'snapshot')) s.lastPatchV = Number(col.attrs.version) || s.lastPatchV; // ردّ الواتس على حفظنا
        const live = !s.pulling;
        s.npChain = (s.npChain || Promise.resolve()).then(() => notePatches(tenantId, s, sock, kids, live)).catch(() => {});
      }
    } catch {}
  });

  sock.ev.on('connection.update', async u => {
    if (s.stopped) return;
    const { connection, lastDisconnect, qr } = u;
    if (qr) {
      s.qrCount++;
      if (s.pairPhone && !sock.authState.creds.registered && !s.code) {
        try {
          const code = await sock.requestPairingCode(s.pairPhone.replace(/\D/g, ''));
          setState(tenantId, { status: 'pairing', code: code?.match(/.{1,4}/g)?.join('-') || code, qr: null });
        } catch (e) { setState(tenantId, { status: 'error', error: 'ما قدرنا نطلب كود الربط: ' + e.message }); }
      } else if (!s.pairPhone) {
        setState(tenantId, { status: 'qr', qr });
      }
    }
    if (connection === 'open') {
      const phone = phoneFromJid(sock.user?.id) || null;
      s.retries = 0; s.everOpen = true;
      setState(tenantId, { status: 'open', qr: null, code: null, phone, error: null });
      q.run("UPDATE tenants SET wa_phone = ?, wa_provider = 'qr' WHERE id = ?", phone, tenantId);
      console.log(`[wa] tenant ${tenantId} connected as ${phone}`);
      // (1/12/2026) صاحب المتجر: «بعتت وما وصلني رد من البوت». بعد إعادة الاتصال واتساب بيبعت الرسائل يلي تراكمت بدفعات (offline_batch)،
      // و Baileys بيطلب دفعة وحدة بس (100). إذا التراكم أكبر، واتساب ما بيبعت ولا رسالة جديدة لحد ما يخلص القديم، فالبوت بيصير أطرش.
      // منضل نطلب دفعات كل 3 ثواني لحد ما توصل <ib><offline/> (يعني خلص التراكم)، ومنعدّ الإطارات الواصلة لنشوف شو عم يوصل
      try {
        const st = { done: false, batches: 0, tags: {}, t0: Date.now() };
        s.offlineSt = st;
        const onFr = (fr) => {
          try {
            st.tags[fr.tag] = (st.tags[fr.tag] || 0) + 1;
            if (fr.tag === 'ib' && Array.isArray(fr.content)) for (const c of fr.content) {
              if (c.tag === 'offline') { if (!st.done) console.log(`[wa] tenant ${tenantId}: offline backlog done after ${Math.round((Date.now() - st.t0) / 1000)}s, ${st.batches} extra batch(es) ${JSON.stringify(c.attrs || {})}`); st.done = true; }
              if (c.tag === 'offline_preview') console.log(`[wa] tenant ${tenantId}: offline preview ${JSON.stringify(c.attrs || {})}`);
            }
          } catch {}
        };
        sock.ws.on('frame', onFr);
        const pump = setInterval(async () => {
          if (st.done || s.sock !== sock) { clearInterval(pump); return; }
          if (s.status !== 'open') return;
          if (Date.now() - st.t0 > 15 * 60_000) { console.log(`[wa] tenant ${tenantId}: offline backlog still not done after 15 min (${st.batches} batches)`); clearInterval(pump); return; }
          st.batches++;
          try { await sock.sendNode({ tag: 'ib', attrs: {}, content: [{ tag: 'offline_batch', attrs: { count: '100' } }] }); } catch {}
        }, 3000);
        let logs = 0;
        const fl = setInterval(() => { if (s.sock !== sock || ++logs > 10) { clearInterval(fl); sock.ws.off('frame', onFr); return; } console.log(`[wa] tenant ${tenantId}: frames in ${logs} min ${JSON.stringify(st.tags)} offlineDone=${st.done}`); }, 60_000);
      } catch (e) { console.error('[wa] offline pump', e.message); }
      // (2/12/2026) صاحب المتجر: «بدي ما يتأثر إرسال كود التأكيد أو فتح الحساب بأي شغل تاني، وللأبد، وبشكل صارم».
      // ساعة «آخر رسالة واصلة» (أي إطار message من واتساب)، والحارس (koWatchdog) بيعيد الاتصال إذا البوت صار أطرش
      s.lastMsgAt = Date.now(); s.openAt = Date.now();
      sock.ws.on('frame', (fr) => { if (fr && fr.tag === 'message') s.lastMsgAt = Date.now(); });
      setTimeout(() => sock.groupFetchAllParticipating().then(g => M.setGroups(tenantId, g)).catch(() => {}), 30000); // أسماء الكروبات
      clearConnTimers(tenantId);
      connEvery(tenantId, s, 15 * 60_000, () => { resolveLids(tenantId).catch(() => {}); });
      // كل 10 دقايق: أي رقم بقاعدة الزباين ما انحفظ بجهات الاتصال بيرجع ينضاف للطابور
      connEvery(tenantId, s, 10 * 60_000, () => queueAllKnown(tenantId));
      s.openAt = Date.now(); s.lastPull = lastPullAt.get(tenantId) || 0; s.stateDirty = false; // عامل جهات الاتصال بيسحب كل جهات الاتصال من الواتس بعد 25 ثانية، وبعدين بيحفظ
      connEvery(tenantId, s, 30_000, () => { auditContacts(tenantId).catch(e => console.error('[wa] audit', e.message)); resaveFromFile(tenantId); }); // ملفات الطلب بتتفحص كل 30 ثانية
      // «أنا نشِط» كمان مرة بعد الاتصال (ثانيتين) وبعد ما يخلص التراكم (15 ثانية): بلا هالشي الجهاز ممكن يضل أطرش
      setTimeout(() => { if (sessions.get(tenantId) === s) waActive(tenantId, 'open'); }, 2000);
      setTimeout(() => { if (sessions.get(tenantId) === s) waActive(tenantId, 'after backlog'); }, 15000);
      setTimeout(() => queueAllKnown(tenantId), 90000); // بعد ما يخلص مزامنة الواتس، منحفظ كل الأرقام يلي راسلت قبل
      if (Number(tenantId) === KO_TENANT) setTimeout(() => { try { learnCards(tenantId, M.myTexts(tenantId, selfJids(sock))); } catch (e) { console.error('[wa] cards', e.message); } }, 100000);
      { const tt = getTenant(tenantId); if (tt?.bot_enabled) trialStatus(tt); } // بيسجّل الرقم للتجربة بس إذا المجيب شغّال (يلي بدو حفظ الأرقام بس ما بتنحرق تجربتو)
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const why = lastDisconnect?.error?.message || '';
      console.log(`[wa] tenant ${tenantId}: closed code=${code ?? '-'} qrShown=${s.qrCount} ${why}`);
      if (code === DisconnectReason.loggedOut) {
        fs.rmSync(authDir(tenantId), { recursive: true, force: true });
        setState(tenantId, { status: 'disconnected', qr: null, code: null, phone: null, error: 'انقطع الربط من الموبايل — اربط من جديد' });
        q.run('UPDATE tenants SET wa_phone = NULL WHERE id = ?', tenantId);
        return;
      }
      if (code === DisconnectReason.connectionReplaced) {
        setState(tenantId, { status: 'disconnected', error: 'نفس الرقم انفتح بمكان تاني (سيرفر تاني؟)' });
        return;
      }
      // ما مسح الكود وانتهت مهلة الـ QR → منوقف وما منضل نعيد
      if (!s.everOpen && !state.creds?.me && code !== DisconnectReason.restartRequired) {
        let error = 'انتهت مهلة الربط، اضغط ربط من جديد';
        if (code === 405) error = 'واتساب رفض الاتصال (405). غالباً لازم تحديث مكتبة الربط.';
        else if (code === 403) error = 'واتساب رفض هالرقم (403). ممكن يكون محظور أو مقيّد.';
        else if (!s.qrCount) error = `ما قدرنا نوصل لسيرفرات واتساب${code ? ' (' + code + ')' : ''}. تأكد من النت وجرّب كمان مرة.${why ? ' [' + why.slice(0, 80) + ']' : ''}`;
        setState(tenantId, { status: 'disconnected', qr: null, code: null, error });
        return;
      }
      const wait = code === DisconnectReason.restartRequired ? 500 : Math.min(300_000, 3000 * 2 ** s.retries);
      s.retries++;
      setState(tenantId, { status: 'connecting', qr: null });
      setTimeout(() => { if (!s.stopped) start(tenantId, { pairPhone: null }).catch(e => setState(tenantId, { status: 'error', error: e.message })); }, wait);
    }
  });

  // لما يرتبط الرقم، واتساب بيبعت آخر المحادثات: منتعلّم منها أسلوب صاحب المتجر
  sock.ev.on('messaging-history.set', async ({ messages, chats, contacts }) => {
    // (5/12) صاحب المتجر: «جيب آخر صور المجموعة». أول ربط لرقمو: صور مجتمع الجملة من آخر 7 أيام (الأحدث أول، لحد 200) بتمرق على نفس الطريق (المكرر بيتخطّى)
    try {
      const selfPh = String(sock.user?.id || '').split(':')[0].split('@')[0];
      if (selfPh === '963938986875') {
        const now = Date.now() / 1000, tsOf = (m) => Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0);
        const imgs = (messages || []).filter(m => /@g\.us$/.test(m.key?.remoteJid || '') && m.message?.imageMessage && now - tsOf(m) < 7 * 86400).sort((a, b) => tsOf(b) - tsOf(a)).slice(0, 200);
        if (imgs.length) {
          console.log(`[ws-group] history: ${imgs.length} group photo(s) from the last 7 days`);
          const G = await import('../ko-wa-group.js'); const { downloadMediaMessage } = await lib(); const { sendFromPlatform } = await import('../notify.js');
          for (const m of imgs) G.onGroupMessage(sock, m, { downloadMediaMessage, silent, notifyOwner: (to, t) => sendFromPlatform(to, t), selfOwner: true });
        }
      }
    } catch (e) { console.error('[ws-group] history', e.message); }
    // نسخة واتساب ويب: كل المحادثات القديمة يلي بعتها واتساب
    try {
      const resolve = await mirrorResolver(tenantId, sock, [...(messages || []), ...(chats || []), ...(contacts || [])]);
      M.setNames(tenantId, contacts || [], resolve); M.setChats(tenantId, chats || [], resolve);
      const n = M.add(tenantId, messages || [], { resolve });
      if (n) { console.log(`[mirror] tenant ${tenantId}: saved ${n} old messages from ${(chats || []).length} chats`); emit(tenantId, 'wa_msg', {}); }
    } catch (e) { console.error('[mirror] history', e.message); }
    // كل أرقام المحادثات القديمة بتنحفظ بجهات الاتصال
    try {
      noteContacts(tenantId, (contacts || []).filter(c => c.name));
      const nm = new Map((contacts || []).map(c => [c.id, c.notify || c.name || c.verifiedName || '']));
      const list = [];
      const pnOf = (...ids) => { for (const x of ids) { const v = String(x || ''); if (/@s\.whatsapp\.net$/.test(v)) return phoneFromJid(v); } return ''; };
      const lidMap = sock.signalRepository?.lidMapping;
      const lidPn = async (lid) => { const pn = await lidToPn(lidMap, lid); return pn ? phoneFromJid(pn) : ''; };
      const phoneFor = async (...ids) => { const p = pnOf(...ids); if (p) return p; const lid = ids.find(x => /@lid$/.test(String(x || ''))); if (!lid) return ''; const r = await lidPn(lid); if (!r) rememberLid(tenantId, lid); return r; };
      let lidHits = 0;
      const tsOf = v => Number(v?.toNumber?.() ?? v?.low ?? v ?? 0);
      for (const c of [...(chats || []), ...(contacts || [])]) { if (/@g\.us$|@broadcast$|@newsletter$/.test(c.id || '')) continue; const p = await phoneFor(c.id, c.pnJid, c.phoneNumber, c.lidJid); if (p) { list.push({ phone: p }); seen(tenantId, p, tsOf(c.conversationTimestamp || c.lastMessageRecvTimestamp)); if (/@lid$/.test(c.id || '')) lidHits++; } }
      for (const m of messages || []) {
        const rj = m.key?.remoteJid || ''; if (/@g\.us$|@broadcast$|@newsletter$|^status@/.test(rj)) continue;
        if (m.key?.fromMe && Number(tenantId) === KO_TENANT && selfJids(sock).includes(rj.replace(/:\d+@/, '@'))) { const tx = m.message?.conversation || m.message?.extendedTextMessage?.text || ''; if (tx) learnCards(tenantId, [tx]); continue; }
        const p = await phoneFor(rj, m.key?.remoteJidAlt, m.key?.senderPn); if (!p) continue;
        list.push({ phone: p }); seen(tenantId, p, tsOf(m.messageTimestamp));
        if (m.key?.fromMe) continue;
        const t0 = m.message?.conversation || m.message?.extendedTextMessage?.text || m.message?.imageMessage?.caption || '';
        if (t0) { keepText(tenantId, p, t0); learnName(tenantId, p, t0); }
      }
      if (lidHits) console.log(`[wa] tenant ${tenantId}: ${lidHits} archived/hidden chats matched to numbers`);
      rememberHistory(tenantId, list);
      // (الأرقام القديمة صارت من النسخة الاحتياطية بس، قرار صاحب المنصة 30 تشرين الأول)
    } catch (e) { console.error('[wa] history contacts', e.message); }
    try {
      if (!messages?.length) return;
      const { getTenant } = await import('../tenants.js');
      const t = getTenant(tenantId);
      if (!t || t.settings.learn_from_history === false) return;
      const { buildPairs, savePairs } = await import('../style.js');
      const byChat = new Map();
      for (const m of messages) {
        const jid = m.key?.remoteJid || '';
        if (!m.message || !jid || /@g\.us$|@broadcast$|@newsletter$|^status@/.test(jid)) continue;
        const { text } = extract(m.message);
        if (!text) continue;
        const raw = m.messageTimestamp;
        const ts = Number(raw?.toNumber?.() ?? raw?.low ?? raw ?? 0);
        if (!byChat.has(jid)) byChat.set(jid, []);
        byChat.get(jid).push({ me: !!m.key.fromMe, text, ts });
      }
      let pairs = [];
      for (const list of byChat.values()) { list.sort((a, b) => a.ts - b.ts); pairs = pairs.concat(buildPairs(list)); }
      if (!pairs.length) return;
      const n = savePairs(tenantId, pairs, 'history');
      if (n) {
        console.log(`[wa] tenant ${tenantId}: learned ${n} reply examples from chat history`);
        emit(tenantId, 'notice', { text: `🧠 الوكيل تعلّم ${n} رد من محادثاتك القديمة` });
      }
    } catch (e) { console.error('[wa] history', e.message); }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    // (2/12/2026) المسار السريع لرموز KO: أول شي، قبل المرآة والتتبّع والذكاء وكل شي، وكل رمز لحالو بالتوازي.
    // ولا شغل تاني بالبوت (ردود، صور، جهات اتصال) بيقدر يأخّر تأكيد حساب. الرسالة بتتعلّم (koFast) فالباقي ما بيرجع يعالجها
    try { koFastLane(tenantId, sock, messages || []); } catch (e) { console.error('[ko-otp] fast lane', e.message); }
    // (5/12/2026) صور مجموعة الجملة → قسم الجملة بالموقع (ko-wa-group.js)
    // (5/12) «المجموعة حصراً على رقمي 0938986875»: الرقم بينربط كحساب لحالو بالمنصة (البوت عليه موقوف) وهالمسار بيشتغل عليه كمان
    const selfPh = String(sock.user?.id || '').split(':')[0].split('@')[0];
    if (Number(tenantId) === KO_TENANT || selfPh === '963938986875') for (const m of messages || []) if (/@g\.us$/.test(m.key?.remoteJid || '')) {
      const ts = Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0); if (Date.now() / 1000 - ts > 1800) continue;
      import('../ko-wa-group.js').then(async (G) => { const { downloadMediaMessage } = await lib(); const { sendFromPlatform } = await import('../notify.js');
        G.onGroupMessage(sock, m, { downloadMediaMessage, silent, notifyOwner: (to, t) => sendFromPlatform(to, t), selfOwner: selfPh === '963938986875' }); }).catch(e => console.error('[ws-group] load', e.message));
    }
    // (1/12/2026) تتبّع مؤقت: كل شي جاي من 0998474492 (رسالة، أو رسالة ما انفكّ تشفيرها)
    for (const m of messages || []) { const j = m.key?.remoteJid || '', a = m.key?.remoteJidAlt || m.key?.senderPn || ''; if (/268234280427638|963998474492/.test(j + a)) console.log(`[trace] ${type} from ${j} alt=${a} stub=${m.messageStubType || 0} params=${JSON.stringify(m.messageStubParameters || [])} keys=${Object.keys(m.message || {}).join(',')} text=${JSON.stringify(String(m.message?.extendedTextMessage?.text || m.message?.conversation || '').slice(0, 80))} age=${Math.round(Date.now() / 1000 - Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0))}s`); }
    // (1/12/2026) سطر لكل دفعة رسائل واصلة (بلا نصوص ولا أرقام)، قبل أي انتظار: لحتى نعرف إذا الرسائل عم توصل أصلاً
    try { const ins = (messages || []).filter(x => !x.key?.fromMe); if (ins.length) console.log(`[in] tenant ${tenantId}: ${type} ${ins.length} (${ins.map(x => (x.message ? Object.keys(x.message)[0] : 'stub' + (x.messageStubType || '')) + '@' + String(x.key?.remoteJid || '').split('@')[1]).join(',').slice(0, 160)})`); } catch {}
    // المرآة (نسخة المحادثات) بالخلفية: قبل كانت تستنّى ربط الأرقام، وإذا علق، ولا رسالة بتوصل للبوت ولا رمز تأكيد بينرد عليه
    mirrorResolver(tenantId, sock, messages || []).then(resolve => M.add(tenantId, messages || [], { resolve, live: true })).catch(e => console.error('[mirror] live', e.message));
    if (selfPh === '963938986875') return; // (5/12) رقم صاحب المتجر الشخصي: المحادثات الجديدة بتبيّن باللوحة (طلبو)، بس ولا رد ولا شي تاني
    // (1/12/2026) السبب الجذري لعطل رموز التأكيد والردود: من بعد تحديث واتساب، الرسائل الحية بتوصل مع offline="0"،
    // و Baileys (7.0.0-rc14، مشكلة #2810 / تصليح #2840) بيقرا "0" كأنو «أوفلاين» فبيعلّمها append بدل notify، والبوت كان يتجاهل كل append.
    // هلق: أي رسالة من زبون عمرها أقل من 10 دقايق منعاملها كرسالة حية (بيرد عليها، ورمز KO بينأكّد فوراً)، مهما كان نوعها.
    // رسائلنا نحنا (fromMe) ما منحسبها هون: append بيجي كمان كصدى للرسائل يلي البوت نفسو بعتها
    // (25/12/2026) متجر KO: كمان الرسائل يلي وصلت والبوت طافي أو النت قاطع (لحد 3 أيام) بتتسجّل، والبوت بيرد على يلي عمرها أقل من يوم وما حدا رد عليها.
    // وردودك إنت من الموبايل بهالوقت بتتسجّل كمان، لحتى ما يرد البوت على زبون إنت رديت عليه
    let fresh = []; const tsOf = (m) => Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0);
    if (type !== 'notify') {
      const nowS = Date.now() / 1000, keep = Number(tenantId) === KO_TENANT ? 3 * 86400 : 600;
      fresh = (messages || []).filter(m => { const ts = tsOf(m); return !m.key?.fromMe && m.message && ts && nowS - ts < keep; }).sort((a, b) => tsOf(a) - tsOf(b));
      if (fresh.length) console.log(`[wa] tenant ${tenantId}: ${fresh.length} live message(s) arrived as «${type}» — handling them as new`);
      if (Number(tenantId) === KO_TENANT) mineOffline(tenantId, (messages || []).filter(m => { const ts = tsOf(m); return m.key?.fromMe && m.message && ts && nowS - ts < 86400; }));
    }
    if (type !== 'notify' && !fresh.length) {
      // رسائل وصلت لما النت كان قاطع (append): البوت ما بيرد عليها، بس أرقامها لازم تنحفظ بجهات الاتصال
      const found = [];
      for (const m of messages || []) {
        try {
          const jid = m.key?.remoteJid || '';
          if (!jid || /@g\.us$|@broadcast$|@newsletter$|^status@/.test(jid)) continue;
          const alt = m.key.remoteJidAlt || m.key.senderPn || m.key.participantPn || null;
          let ph = phoneFromJid(jid.endsWith('@s.whatsapp.net') ? jid : alt || '');
          if (!ph && /@lid$/.test(jid)) {
            { const pn = await lidToPn(sock.signalRepository?.lidMapping, jid); if (pn) ph = phoneFromJid(pn); }
            if (!ph) rememberLid(tenantId, jid);
          }
          if (ph) { found.push({ phone: ph }); seen(tenantId, ph, Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0) || Math.floor(Date.now() / 1000)); }
          // (24/11/2026) رمز KO وصل والبوت عم يعيد التشغيل: منعالجو إذا عمرو أقل من نص ساعة. قبل كان يضيع، والزبون يضل ناطر ويبعت من جديد
          if (!m.key.fromMe && m.message && Number(tenantId) === KO_TENANT && isActive() && !koFast.has(m.key?.id)) {
            const tx = extract(m.message, true).text, ts = Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0);
            if (tx && /KO-[A-Z0-9]{6}/i.test(tx) && ts && Date.now() / 1000 - ts < 1800) koCode(tenantId, sock, m, jid, ph, tx, true).catch(e => console.error('[ko-otp] late code', e.message));
          }
          // الرسائل الأقدم من نص ساعة ما منرد عليها أبداً، والرمز يلي خلّص من قبل (جهاز تاني رد عليه) ما منرد عليه مرة تانية
        } catch {}
      }
      if (found.length && hasService(tenantId, 'contacts_new')) queueContacts(tenantId, found);
      return;
    }
    const { handleInbound, isBotSent, botWillHandle } = await import('../agent.js');
    for (const m of (type === 'notify' ? messages : fresh)) {
      try {
        // نفس الرسالة ممكن توصل مرتين (notify وبعدين append، أو إعادة إرسال من واتساب): منعالجها مرة وحدة
        const mid = tenantId + ':' + (m.key?.id || '');
        if (m.key?.id) { if (inSeen.has(mid)) continue; inSeen.set(mid, Date.now()); if (inSeen.size > 5000) for (const k of inSeen.keys()) { inSeen.delete(k); if (inSeen.size <= 4000) break; } }
        const jid = m.key?.remoteJid || '';
        if (!jid || /@g\.us$|@broadcast$|@newsletter$|^status@/.test(jid)) continue;
        if (!m.message) { if (m.messageStubType) console.log(`[wa] tenant ${tenantId}: could not decrypt a message from ${jid} (WhatsApp will resend it)`); continue; }
        const at = tsOf(m) || Math.floor(Date.now() / 1000), age = Date.now() / 1000 - at, old = type !== 'notify' && age >= 600; // وصلت متأخرة
        if (m.key.fromMe && isBotSent(m.key.id)) continue;
        let { text, mediaNote, quote } = extract(m.message, !m.key.fromMe);
        if (m.key.fromMe && Number(tenantId) === KO_TENANT && selfJids(sock).includes(jid.replace(/:\d+@/, '@'))) { if (text) learnCards(tenantId, [text]); continue; } // محادثة «أنت»
        const alt = m.key.remoteJidAlt || m.key.senderPn || m.key.participantPn || null;
        let phone = phoneFromJid(jid.endsWith('@s.whatsapp.net') ? jid : alt || '');
        if (phone) seen(tenantId, phone, Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0) || Math.floor(Date.now() / 1000));
        // رسالة جاية بمعرّف @lid وما وصل معا رقم: منحاول نحوّلو لرقم هون، وإذا ما قدرنا منحطّو بقائمة الانتظار لـ resolveLids
        if (!phone && /@lid$/.test(jid)) {
          { const pn = await lidToPn(sock.signalRepository?.lidMapping, jid); if (pn) phone = phoneFromJid(pn); }
          if (!phone) rememberLid(tenantId, jid);
        }
        // (2/12/2026) صاحب المتجر: «بدي الأرقام تنحفظ فوراً عند إرسال أي رسالة على رقم 0998676991»: الحفظ أول ما نعرف الرقم، قبل أي شغل تاني
        if (!m.key.fromMe && phone && hasService(tenantId, 'contacts_new')) enqueue(tenantId, phone, { why: 'msg' });
        // «سجّل بالواتساب» بموقع KO SPORT: الزبون بعت رمز التأكيد. منأكّد رقمو ومنردّ عليه، والبوت ما بيرد على هالرسالة
        if (!m.key.fromMe && text && /KO-[A-Z0-9]{6}/i.test(text)) console.log(`[ko-otp] tenant ${tenantId}: WhatsApp message with a code from ${phone || jid} (active=${isActive()}, koTenant=${Number(tenantId) === KO_TENANT})`);
        if (!m.key.fromMe && text && Number(tenantId) === KO_TENANT && /KO-[A-Z0-9]{6}/i.test(text)) {
          if (!isActive()) continue; // الجهاز التاني هوي يلي بيرد: هون ما منعمل شي
          if (koFast.has(m.key?.id)) continue; // المسار السريع أخدها
          if (old) { if (age < 1800) koCode(tenantId, sock, m, jid, phone, text, true).catch(e => console.error('[ko-otp] late code', e.message)); continue; } // رمز عمرو أكتر من نص ساعة: ما منرد عليه
          if (await koCode(tenantId, sock, m, jid, phone, text, false)) continue;
        }
        // (14/12/2026) صاحب المتجر بيبعت صور خاص لرقم البوت وبيقول «ارفعهن عالموقع» ← قسم الجملة (ko-owner-upload.js)
        if (old && phone === '963938986875') continue; // رسائل صاحب المتجر القديمة: ما منعيد تنفيذها
        if (!m.key.fromMe && Number(tenantId) === KO_TENANT && phone === '963938986875' && isActive()) {
          try { const O = await import('../ko-owner-upload.js'); const { downloadMediaMessage } = await lib(); if (O.onOwnerMessage(sock, m, jid, text, { downloadMediaMessage, silent })) { sock.readMessages([m.key]).catch(() => {}); continue; } }
          catch (e) { console.error('[owner-upload] load', e.message); }
        }
        // تفاعل (❤️👍) أو رسالة فاضية: البوت ما بيرد عليها، بس الرقم لازم ينحفظ
        if (!text && !mediaNote) { if (phone && hasService(tenantId, 'contacts_new')) enqueue(tenantId, phone, { why: 'msg' }); continue; }
        // بس الأرقام يلي البوت رح يرد عليها: منعلّمها مقروءة ومنحلّل صوتها وصورها. الباقي بيضل متل ما هو (مو مقروء) لترد إنت
        const mine = !m.key.fromMe && (botWillHandle(tenantId, { jid, phone }) || (await import('../wa-products.js')).productsOwner(tenantId, phone));
        if (mine) sock.readMessages([m.key]).catch(() => {});
        // الوكيل بيسمع الصوت وبيشوف الصور
        let mediaUrl = null;
        if (mine) {
          const r = await understandMedia(tenantId, sock, m).catch(e => { console.error('[wa] media', e.message); return null; });
          if (r) { mediaNote = (quote && !text ? quote + ' ' : '') + r.note; mediaUrl = r.url || null; }
        }
        // مع كل رسالة: الرقم بينحفظ، ومنفتّش بالمحادثة كلها عن اسمو. إذا لقينا اسم (أو أطول/أكمل) منحدّث جهة الاتصال فوراً
        if (!m.key.fromMe && phone) {
          const key = tenantId + ':' + phone, before = realNames[key] || '';
          if (Number(tenantId) === KO_TENANT) { learnInfo(tenantId, phone, chatInfo(tenantId, phone, text)); rescanChat(tenantId, phone); }
          const now = realNames[key] || '';
          if (now !== before) { keepNames(); console.log(`[wa] tenant ${tenantId}: name for ${phone}: «${now}»`); }
          if (hasService(tenantId, 'contacts_new')) { if (now && now !== before) enqueue(tenantId, phone, { name: now, force: 1, why: 'name' }); else enqueue(tenantId, phone, { why: 'msg' }); }
        }
        // إنت يلي بعتت أول (من الموبايل): الرقم لازم ينحفظ كمان
        if (m.key.fromMe && phone && hasService(tenantId, 'contacts_new')) enqueue(tenantId, phone, { why: 'you' });
        console.log(`[wa] tenant ${tenantId}: ${m.key.fromMe ? 'you replied to' : 'message from'} ${phone || jid}: ${(text || mediaNote || '').slice(0, 60).replace(/\n/g, ' ')}`);
        handleInbound(tenantId, { jid, phone, name: m.pushName || null, text, mediaNote, mediaUrl, waId: m.key.id, fromMe: !!m.key.fromMe, at: old ? at : 0 });
      } catch (e) { console.error('[wa] inbound', e.message); }
    }
  });
  return status(tenantId);
}

// ردود صاحب المتجر من الموبايل وصلت كـ append (البوت كان مقطوع). منستنى 3 ثواني لنتأكد إنها مو رسالة بعتها البوت نفسو (إلها نفس الشكل)
function mineOffline(tenantId, list) {
  if (!list.length) return;
  setTimeout(async () => {
    const { handleInbound, isBotSent } = await import('../agent.js');
    for (const m of list) try {
      const id = m.key?.id, jid = m.key?.remoteJid || ''; if (!id || ownSent.has(id) || isBotSent(id) || inSeen.has(tenantId + ':' + id)) continue;
      if (!jid || /@g\.us$|@broadcast$|@newsletter$|^status@/.test(jid) || selfJids(sessions.get(tenantId)?.sock || {}).includes(jid.replace(/:\d+@/, '@'))) continue;
      inSeen.set(tenantId + ':' + id, Date.now());
      const { text, mediaNote } = extract(m.message); if (!text && !mediaNote) continue;
      const alt = m.key.remoteJidAlt || m.key.recipientPn || null, phone = phoneFromJid(jid.endsWith('@s.whatsapp.net') ? jid : alt || '');
      handleInbound(tenantId, { jid, phone, text, mediaNote, waId: id, fromMe: true, at: Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0) });
      console.log(`[wa] tenant ${tenantId}: your reply to ${phone || jid} while the bot was offline is saved`);
    } catch (e) { console.error('[wa] offline reply', e.message); }
  }, 3000);
}
// أرقام كل الرسائل يلي بعتها البوت من أي مكان بالكود (رموز، إشعارات، ردود…)
const ownSent = new Set();
function trackSends(sock) {
  if (sock.__tracked) return; sock.__tracked = true;
  const add = (id) => { if (!id) return; ownSent.add(id); if (ownSent.size > 8000) ownSent.delete(ownSent.values().next().value); };
  for (const k of ['sendMessage', 'relayMessage']) { const f = sock[k]; if (typeof f !== 'function') continue; sock[k] = async (...a) => { if (k === 'relayMessage') add(a[2]?.messageId); const r = await f.apply(sock, a); add(typeof r === 'string' ? r : r?.key?.id); return r; }; }
}

async function understandMedia(tenantId, sock, m) {
  const { getTenant } = await import('../tenants.js');
  const t = getTenant(tenantId);
  if (!t || t.settings.understand_media === false) return null;
  let msg = m.message;
  for (let i = 0; i < 4; i++) { const inner = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message; if (!inner) break; msg = inner; }
  const audio = msg.audioMessage, image = msg.imageMessage;
  if (!audio && !image) return null;
  if (audio && Number(audio.seconds || 0) > 180) return { note: '[العميل بعت رسالة صوتية طويلة كتير، اطلب منه يكتب أو يختصر بلطف]' };
  const { downloadMediaMessage } = await lib();
  const buf = await downloadMediaMessage(m, 'buffer', {}, { logger: silent, reuploadRequest: sock.updateMediaMessage });
  if (!buf?.length) return null;
  if (audio) {
    const { transcribe } = await import('../voice.js');
    const text = await transcribe(t, buf, audio.mimetype || 'audio/ogg', 'ar').catch(e => { console.error('[wa] voice', e.message); return null; });
    if (!text) return null;
    console.log(`[wa] tenant ${tenantId}: voice note understood: ${text.slice(0, 60)}`);
    return { note: `🎤 (رسالة صوتية من العميل، هاد يلي قاله): ${text}` };
  }
  // صورة: منحفظها لتبين بالمحادثات، ومنوصف شو فيها
  const fsm = await import('node:fs'), pathm = await import('node:path'), cr = await import('node:crypto');
  const ext = (image.mimetype || '').includes('png') ? 'png' : (image.mimetype || '').includes('webp') ? 'webp' : 'jpg';
  const name = `${tenantId}-in-${cr.randomBytes(8).toString('hex')}.${ext}`;
  if (buf.length < 8 * 1024 * 1024) fsm.writeFileSync(pathm.join(DATA_DIR, 'uploads', name), buf);
  const { describeImage } = await import('../media.js');
  const desc = await describeImage(t, buf, image.mimetype).catch(e => { console.error('[wa] vision', e.message); return null; });
  if (desc) console.log(`[wa] tenant ${tenantId}: image understood: ${desc.slice(0, 60)}`);
  return { url: `/uploads/${name}`, note: desc ? `📷 (العميل بعت صورة، وهاد يلي فيها): ${desc}` : '[العميل بعت صورة، وما قدرنا نشوف شو فيها، اسأله عنها بلطف]' };
}

function extract(msg, incoming = false) {
  let m = msg;
  for (let i = 0; i < 4; i++) {
    const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.documentWithCaptionMessage?.message || m.editedMessage?.message;
    if (!inner) break;
    m = inner;
  }
  const text = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || m.documentMessage?.caption
    || m.buttonsResponseMessage?.selectedDisplayText || m.listResponseMessage?.title || m.templateButtonReplyMessage?.selectedDisplayText || '';
  let mediaNote = null;
  if (m.imageMessage && !m.imageMessage.caption) mediaNote = '[العميل بعت صورة بدون نص]';
  else if (m.audioMessage) mediaNote = '[العميل بعت رسالة صوتية — ما فيك تسمعها، اطلب منه يكتب طلبه بلطف]';
  else if (m.videoMessage && !m.videoMessage.caption) mediaNote = '[العميل بعت فيديو]';
  else if (m.stickerMessage) mediaNote = '[ملصق]';
  else if (m.locationMessage) mediaNote = `[موقع العميل: ${m.locationMessage.degreesLatitude},${m.locationMessage.degreesLongitude}${m.locationMessage.address ? ' — ' + m.locationMessage.address : ''}]`;
  else if (m.contactMessage) mediaNote = `[جهة اتصال: ${m.contactMessage.displayName || ''}]`;
  else if (m.documentMessage && !m.documentMessage.caption) mediaNote = '[ملف]';
  else if (m.reactionMessage) return { text: '', mediaNote: null }; // التفاعلات منتجاهلها
  // الزبون ردّ على رسالة معيّنة (سحبها لليمين): منضيف نص هديك الرسالة ليفهم البوت على شو عم يرد
  let out = text.trim(), quote = '';
  if (incoming) {
    const ci = (m.extendedTextMessage || m.imageMessage || m.videoMessage || m.audioMessage || m.documentMessage || m.stickerMessage || {}).contextInfo;
    const qm = ci && ci.quotedMessage;
    if (qm) {
      const qt = (qm.conversation || qm.extendedTextMessage?.text || qm.imageMessage?.caption || qm.videoMessage?.caption || (qm.imageMessage ? '[صورة]' : qm.audioMessage ? '[رسالة صوتية]' : '')).replace(/\s+/g, ' ').trim().slice(0, 300);
      if (qt) { quote = `↩️ (الزبون عم يرد على هالرسالة: «${qt}»)`; if (out) out = quote + ' ' + out; else mediaNote = quote + ' ' + (mediaNote || ''); }
    }
  }
  return { text: out, mediaNote, quote };
}

function mediaSource(url) {
  if (url.startsWith('/uploads/')) return { url: path.join(DATA_DIR, 'uploads', path.basename(url)) };
  return { url };
}

// حفظ رقم الزبون بجهات اتصال الواتس (بالموبايل كمان). مرة وحدة لكل رقم، ومنحدّث الاسم إذا الزبون كتب اسمو الحقيقي
// كتابة آمنة: منكتب بملف مؤقت وبعدين منبدّل (إعادة التشغيل بنص الكتابة كانت تخلّي الملف فاضي = كارثة الأسماء)،
// ومنحتفظ بالنسخة يلي قبلها (.prev). وما منكتب أبداً دفتر فاضي فوق دفتر مليان.
function writeJsonSafe(file, obj) {
  const txt = JSON.stringify(obj);
  try { const old = fs.statSync(file).size; if (txt.length < 50 && old > 1000) return; } catch {}
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, txt);
  try { if (fs.statSync(file).size > 2) fs.copyFileSync(file, file.replace(/\.json$/, '.prev.json')); } catch {}
  fs.renameSync(tmp, file);
}
function readJsonSafe(file) {
  for (const f of [file, file.replace(/\.json$/, '.prev.json')]) { try { const o = JSON.parse(fs.readFileSync(f, 'utf8')); if (o && typeof o === 'object' && Object.keys(o).length) return o; } catch {} }
  return {};
}
const SAVED_FILE = path.join(DATA_DIR, 'wa-saved-contacts.json');
let saved = readJsonSafe(SAVED_FILE);
let savedT = null;
// رمز «KO-XXXXXX» من زبون (سجّل / ادخل بموقع KO SPORT). صاحب المتجر (24/11/2026): «يلي بدو يسجّل فوراً افتحلو وسجّل الحساب، مشان ما يضل يبعت كود التأكيد».
// الرد صار بعد جواب الموقع: قبل كان يقول «حسابك جاهز» حتى لو الموقع ما لحق يعمل الحساب، فالزبون يرجع يلاقي «انتهى الوقت» ويبعت من جديد
const inSeen = new Map(); // رسائل واصلة انعالجت (id → وقت)
const koSeen = new Map(); // رمز → وقت: ما منعالج نفس الرمز مرتين
setInterval(() => { const n = Date.now(); for (const [k, t] of koSeen) if (n - t > 6 * 3600e3) koSeen.delete(k); }, 600e3).unref();
async function koSiteDone(t, phone) {
  await new Promise(r => setTimeout(r, 1200)); // الصفحة عم تبعت الرمز للموقع بنفس اللحظة
  for (let i = 0; i < 3; i++) {
    for (const h of ['https://ko-sport.pages.dev', 'https://ko-sport.online']) {
      try {
        // (2/12/2026) موقّع بمفتاح البوت: الموقع بيتأكد من التوقيع لحالو وبيعمل الحساب فوراً، بلا ما يرجع يسأل البوت (كانت هالسؤلة تفشل وقت الضغط فيرد «waiting/off»)
        const { botSignDone } = await import('../otp.js'); const sd = botSignDone(t, phone);
        const r = await fetch(h + '/api/acct/wa-done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t, ...sd }), signal: AbortSignal.timeout(15000) });
        const j = await r.json().catch(() => ({}));
        console.log(`[ko-otp] site account for ${phone}: ${JSON.stringify(j).slice(0, 100)}`);
        // (9/12) الاسم الحقيقي بيوصل مع الرد: منسمّي الرقم بجهات الاتصال فوراً بدل «زبون XXXX»
        if (j && j.name && (j.created || j.existed)) { try { const n = siteNames(KO_TENANT, [{ phone, name: String(j.name) }]); console.log(`[ko-contacts] ${phone} → «${String(j.name).slice(0, 40)}» (${n})`); } catch (e) { console.error('[ko-contacts] name', e.message); } }
        // (1/12/2026) «waiting/off» = الموقع ما قدر يسأل البوت هلق (مشغول، متل لحظة ما بيخلص التراكم): منرجع نحاول بدل ما نرد على الزبون بلا حساب
        if (r.status < 500 && !(j && j.waiting && i < 2)) return j;
        if (r.status < 500) break;
      } catch (e) { console.error('[ko-otp] wa-done', h, e.message); }
    }
    await new Promise(r => setTimeout(r, (i + 1) * 8000));
  }
  return null;
}
// (20/12/2026) صاحب المتجر: «مارد!» — رد «دخول لحسابي» (00:46) انسجّل عند البوت إنو انبعت، بس الواتساب ما وصّلو (ما طلع على موبايلو ولا عند الزبون).
// قبل: sendMessage مرة وحدة وبلا ما نعرف إذا الواتساب قبلها. هلق: منستنى ack السيرفر (بلا error) أو إيصال من جهاز الزبون لهالرسالة بالذات.
// إذا انرفضت (error) أو ما إجا شي خلال 10 ثواني: منعيد من الاتصال الشغّال هلق، ومرة على رقم الزبون العادي بدل @lid. لحد 3 محاولات، والنتيجة والسبب بالسجل [ko-otp].
// إذا التلاتة فشلو: إشعار لصاحب المتجر عالواتس ليرد بإيدو
async function koSendAcked(sock, to, txt, ms) {
  const { randomBytes } = await import('node:crypto');
  const id = '3EB0' + randomBytes(9).toString('hex').toUpperCase();
  let verdict = null, why = '';
  const hit = (v, w) => { if (verdict === 'rejected') return; if (v === 'rejected') { verdict = v; why = w || ''; } else if (!verdict) verdict = v; };
  const onFrame = (fr) => {
    try {
      if (fr.tag !== 'ack' && fr.tag !== 'receipt') return;
      const a = fr.attrs || {};
      if (fr.tag === 'ack' && a.class && a.class !== 'message') return;
      if (fr.tag === 'receipt' && /^(retry|server-error|enc_rekey_retry)$/.test(a.type || '')) return; // جهاز الزبون ما قدر يفك الرسالة: مو توصيل
      const list = [a.id];
      if (Array.isArray(fr.content)) for (const c of fr.content) if (c.tag === 'list' && Array.isArray(c.content)) for (const it of c.content) if (it.attrs?.id) list.push(it.attrs.id);
      if (!list.includes(id)) return;
      if (fr.tag === 'ack') hit(a.error ? 'rejected' : 'ok', a.error); else hit('delivered');
    } catch {}
  };
  const onUpd = (ups) => { for (const u of ups || []) if (u.key?.id === id && u.update?.status != null) { if (u.update.status === 0) hit('rejected', (u.update.messageStubParameters || []).join(',')); else if (u.update.status >= 2) hit(u.update.status >= 3 ? 'delivered' : 'ok'); } };
  sock.ws.on('frame', onFrame); sock.ev.on('messages.update', onUpd);
  try {
    await sock.sendMessage(to, typeof txt === 'string' ? { text: txt } : txt, { messageId: id });
    for (let i = 0; i < ms / 250 && !verdict; i++) await new Promise(r => setTimeout(r, 250));
    return { v: verdict || 'no-ack', why, id };
  } catch (e) { return { v: 'send-failed', why: e.message, id }; }
  finally { try { sock.ws.off('frame', onFrame); sock.ev.off('messages.update', onUpd); } catch {} }
}
// (25/12/2026) الاتصال الشغّال هلق (لـ ko-ship.js)، وصورة وصل الشحن للزبون: منستنى تأكيد الواتساب متل رد التأكيد.
// ← { ok, id } أو { ok: false, why }: nowa = الرقم ما عليه واتساب، off = البوت مو متصل، أو سبب الرفض
export const openSock = (tenantId) => { const s = sessions.get(tenantId); return s?.sock && s.status === 'open' ? s.sock : null; };
export async function sendSure(tenantId, phone, content, { tries = 2, ms = 20_000 } = {}) {
  const live = async () => { for (let w = 0; w < 30; w++) { const k = openSock(tenantId); if (k) return k; await new Promise(r => setTimeout(r, 1000)); } return null; };
  if (!(await live())) return { ok: false, why: 'off' };
  if ((await hasWhatsApp(tenantId, phone, 8000)) === false) return { ok: false, why: 'nowa' };
  const { markBotSent } = await import('../agent.js'); let r = null;
  for (let i = 0; i < tries; i++) {
    const sock = await live(); if (!sock) return { ok: false, why: 'off' };
    r = await koSendAcked(sock, `${phone}@s.whatsapp.net`, content, ms); if (r.id) markBotSent(r.id);
    if (r.v === 'ok' || r.v === 'delivered') return { ok: true, id: r.id };
    await new Promise(res => setTimeout(res, r.why === '463' ? 6000 : 2500)); // 463: Baileys عم يطلب رمز الخصوصية بالخلفية (أول رسالة لرقم جديد)
  }
  return { ok: false, why: `${r?.v || '-'}${r?.why ? ' ' + String(r.why).slice(0, 60) : ''}` };
}
async function koSendSure(tenantId, sock0, jid, phone, txt, markBotSent) {
  const pn = phone ? `${phone}@s.whatsapp.net` : '';
  const tries = [jid, pn && pn !== jid ? pn : jid, jid];
  let last = null;
  for (let i = 0; i < tries.length; i++) {
    // الاتصال الشغّال هلق (إذا انعاد الاتصال بالنص، القديم ما بيبعت شي)
    let sock = sock0;
    for (let w = 0; w < 30; w++) { const s = sessions.get(tenantId); if (s?.sock && s.status === 'open') { sock = s.sock; break; } await new Promise(r => setTimeout(r, 1000)); }
    const r = await koSendAcked(sock, tries[i], txt, 10_000);
    last = r;
    if (r.id && typeof markBotSent === 'function') markBotSent(r.id);
    console.log(`[ko-otp] reply to ${phone || jid} try ${i + 1} (${/@lid$/.test(tries[i]) ? 'lid' : 'pn'}): ${r.v}${r.why ? ' ' + r.why : ''}`);
    if (r.v === 'ok' || r.v === 'delivered') return true;
    await new Promise(res => setTimeout(res, r.why === '463' ? 5000 : 2500)); // 463: Baileys عم يطلب رمز الخصوصية بالخلفية، منعطيه وقت
  }
  try {
    const { sendFromPlatform } = await import('../notify.js'); const { getSetting } = await import('../db.js');
    const local = phone ? '0' + String(phone).replace(/^963/, '') : jid.split('@')[0];
    const nm = (phone && (realNames[tenantId + ':' + phone] || saved[tenantId + ':' + phone])) || '';
    const msg = `⚠️ البوت ما قدر يوصّل رد التأكيد لزبون بموقع KO SPORT\n\nالرقم: ${local}${nm ? `\nالاسم: ${nm}` : ''}\nالسبب: ${last?.v || '-'}${last?.why ? ' ' + last.why : ''}\n\nرد عليه بإيدك بهالرسالة:\n${txt}`;
    for (const o of (getSetting('ko_order_notify', ['963938986875']) || ['963938986875']).slice(0, 3)) await sendFromPlatform(o, msg).catch(() => false);
  } catch (e) { console.error('[ko-otp] owner alert', e.message); }
  return false;
}
// (1/12/2026) صاحب المتجر: «البوت يرد عليه إنو تأكّد حسابك، فيك ترجع أو تفوت من هالرابط»: الرابط /?w=<الرمز> بيفوّت على الحساب مرة وحدة
const koLink = (t) => `${String(getSetting('ko_site_url', 'https://ko-sport.online')).replace(/\/+$/, '')}/?w=${t}`;
const koReply = (j, late, t) => j?.blocked ? 'الحساب على هالرقم موقوف. إذا في شي، احكينا هون 🙏'
  // (24/12/2026) صاحب المتجر: «مالك اسم عندي، كيف بعتلو رسالة تأكيد؟»: الموقع (v829) بيقفل حساب الاسم الوهمي وبيرجّع needId (1 لازم يبعت الهوية، 2 بعت وناطر الموافقة)، فما منقلّو «دخلت على حسابك»
  : j?.needId === 2 ? '⏳ وصلنا اسمك وصورة الهوية، وعم نتأكّد منهن.\nحسابك بمتجر KO SPORT بيفتح أول ما نوافق، ومنبعتلك خبر هون.'
  : j?.needId ? `🔒 حسابك بمتجر KO SPORT مقفول، لأن الاسم المكتوب فيه مو اسم حقيقي.\n\nافتح الموقع، اكتب اسمك الثلاثي متل الهوية، وارفع صورة الهوية. أول ما نوافق بيفتح حسابك:\n${koLink(t)}`
  : j?.missing ? '✅ تأكّد رقمك، بس ما في حساب عليه لهلق.\nارجع لصفحة KO SPORT وكمّل اسمك والمحافظة، وبينعمل حسابك فوراً.'
  : j?.created ? `✅ تأكّد حسابك بمتجر KO SPORT 🎉\n\nارجع لصفحة الموقع وبتلاقي حسابك جاهز، أو فوت على حسابك من هالرابط:\n${koLink(t)}`
  : j?.existed || j?.done ? `✅ تأكّد رقمك ودخلت على حسابك بمتجر KO SPORT\n\nارجع لصفحة الموقع، أو فوت من هالرابط:\n${koLink(t)}`
  : late ? '⚠️ كان في تحديث على السيرفر لحظة ما وصل رمزك، وما وصّلناك رد. آسفين على الإزعاج 🙏\nارجع لصفحة KO SPORT وحاول مجدداً، أو ابعتلنا رمزك مرة تانية.'
  : `✅ تأكّد رقمك بمتجر KO SPORT\n\nارجع لصفحة الموقع، أو فوت من هالرابط:\n${koLink(t)}`;
// بيرجّع true إذا الرسالة كانت رمز تأكيد (البوت ما بيرد عليها كمحادثة). late: وصلت والبوت عم يعيد التشغيل
const koFast = new Map(); // id رسالة → وقت (رموز KO يلي أخدها المسار السريع)
function koFastLane(tenantId, sock, messages) {
  if (Number(tenantId) !== KO_TENANT || !isActive()) return;
  const nowS = Date.now() / 1000;
  for (const m of messages) {
    try {
      if (!m || m.key?.fromMe || !m.message || !m.key?.id || koFast.has(m.key.id)) continue;
      const jid = m.key.remoteJid || '';
      if (!jid || /@g\.us$|@broadcast$|@newsletter$|^status@/.test(jid)) continue;
      const text = extract(m.message, true).text || '';
      if (!/KO-[A-Z0-9]{6}/i.test(text)) continue;
      const ts = Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0);
      if (ts && nowS - ts > 1800) continue; // أقدم من نص ساعة: الصفحة انتهت
      koFast.set(m.key.id, Date.now()); if (koFast.size > 3000) for (const k of koFast.keys()) { koFast.delete(k); if (koFast.size <= 2000) break; }
      inSeen.set(tenantId + ':' + m.key.id, Date.now());
      const alt = m.key.remoteJidAlt || m.key.senderPn || m.key.participantPn || null;
      const phone = phoneFromJid(jid.endsWith('@s.whatsapp.net') ? jid : alt || '');
      const late = ts ? nowS - ts > 120 : false;
      console.log(`[ko-otp] fast lane: code message from ${phone || jid}${late ? ' (late)' : ''}`);
      (async () => {
        let ph = phone;
        if (!ph && /@lid$/.test(jid)) { const pn = await lidToPn(sock.signalRepository?.lidMapping, jid); if (pn) ph = phoneFromJid(pn); }
        if (ph) seen(tenantId, ph, ts || Math.floor(Date.now() / 1000));
        await koCode(tenantId, sock, m, jid, ph, text, late);
      })().catch(e => console.error('[ko-otp] fast lane code', e.message));
    } catch (e) { console.error('[ko-otp] fast lane item', e.message); }
  }
}
// الحارس: (أ) الموقع فتح رمز KO من أكتر من 50 ثانية، وما وصل للبوت ولا رسالة من وقتها → البوت أطرش: منعيد الاتصال فوراً
// (ب) بالنهار (9 الصبح لـ 12 بالليل بدمشق) ما وصل ولا رسالة من 30 دقيقة → منعيد الاتصال. إعادة الاتصال بتاخد ثواني، والتراكم بينسحب كلو (offline_batch)
let wdLast = 0;
setInterval(async () => {
  try {
    const s = sessions.get(KO_TENANT); if (!s?.sock || s.status !== 'open' || !s.lastMsgAt) return;
    const now = Date.now();
    const { koWaiting } = await import('../otp.js');
    const w = koWaiting ? koWaiting(s.lastMsgAt) : 0;
    // (14/12/2026) رمز تأكيد ناطر وما وصل شي: منعيد الاتصال خلال ~20 ثانية (قبل كان لحد 3 دقايق). باقي الحالات متل ما هي
    if (w ? now - wdLast < 60_000 || now - (s.openAt || 0) < 30_000 : now - wdLast < 3 * 60_000 || now - (s.openAt || 0) < 2 * 60_000) return;
    const h = Number(new Date(now + 3 * 3600_000).getUTCHours()); // دمشق UTC+3
    let why = '';
    if (w) why = `${w} KO code(s) opened >12s ago and no message reached the bot since ${Math.round((now - s.lastMsgAt) / 1000)}s`;
    else if (h >= 9 && now - s.lastMsgAt > 30 * 60_000) why = `no incoming message for ${Math.round((now - s.lastMsgAt) / 60_000)} min (daytime)`;
    if (!why) return;
    wdLast = now;
    console.log(`[ko-watchdog] reconnecting WhatsApp: ${why}`);
    s.sock.end(Object.assign(new Error('ko-watchdog: ' + why), { output: { statusCode: 515 } })); // 515 = restartRequired: بيرجع يتصل بعد نص ثانية
  } catch (e) { console.error('[ko-watchdog]', e.message); }
}, 15_000).unref?.();

async function koCode(tenantId, sock, m, jid, phone, text, late) {
  const { waClaim } = await import('../otp.js');
  // رقم مخفي (@lid): واتساب غالباً بيبعت ربط الرقم بعد ثواني، فمنضل نجرّب لحد 20 ثانية قبل ما نطلب من الزبون يكتب رقمو
  if (!phone && /@lid$/.test(jid)) {
    for (let i = 0; i < 20 && !phone; i++) {
      await new Promise(r => setTimeout(r, 1000));
      { const pn = await lidToPn(sock.signalRepository?.lidMapping, jid); if (pn) phone = phoneFromJid(pn); }
    }
    if (phone) console.log(`[ko-otp] hidden number matched after waiting: ${phone}`);
  }
  const { markBotSent } = await import('../agent.js').catch(() => ({}));
  const reply = (txt) => koSendSure(tenantId, sock, jid, phone, txt, markBotSent);
  // ما زبط: منعلّم الرمز، والموقع بيطلب من الزبون يكتب رقمو ومنبعتلو كود
  if (!phone && waClaim(text, '', true)) {
    sock.readMessages([m.key]).catch(() => {});
    reply('وصلتنا رسالتك 🙏 ارجع لموقع KO SPORT واكتب رقم موبايلك، ومنبعتلك كود التأكيد هون عالواتساب.').catch(e => console.error('[ko-otp] reply', e.message)); // بلا انتظار: التأكد من الوصول ما بيوقّف باقي الرسايل
    console.log(`[wa] tenant ${tenantId}: KO code from a hidden number (${jid}): the site asks for the number`);
    return true;
  }
  if (!phone || !waClaim(text, phone)) return false;
  sock.readMessages([m.key]).catch(() => {});
  if (hasService(tenantId, 'contacts_new')) enqueue(tenantId, phone, { why: 'ko-code' }); // فوراً؛ الاسم الحقيقي من الموقع بيوصل بعد ثواني وبيغيّر «زبون XXXX» فوراً
  const cm = String(text || '').toUpperCase().match(/KO-([A-Z0-9]{6})\b/), t = cm && cm[1];
  if (!t || koSeen.has(t)) return true;
  koSeen.set(t, Date.now());
  console.log(`[wa] tenant ${tenantId}: KO code ${t} confirmed by WhatsApp for ${phone}${late ? ' (arrived while restarting)' : ''}`);
  // منخبّر الموقع (بيعمل الحساب أو بيسجّل الدخول، حتى لو الزبون سكّر الصفحة)، وبعدين منرد حسب جوابو
  (async () => {
    const j = await koSiteDone(t, phone);
    if (late && j?.done) return; // جهاز تاني رد عليه من قبل
    await reply(koReply(j, late && !j, t));
  })().catch(e => console.error('[ko-otp] reply', e.message));
  return true;
}
const KO_TENANT = Number(process.env.KO_TENANT_ID || 1); // متجر Ko Sport: إلو تعلّم الأسماء الحقيقية من المحادثات
// الأسماء الحقيقية يلي الزبون كتبها بالمحادثة أو بطلب (مو اسم الواتس)
const NAMES_FILE = path.join(DATA_DIR, 'ko-names.json');
let realNames = {}; try { realNames = JSON.parse(fs.readFileSync(NAMES_FILE, 'utf8')); } catch {}
// تنضيف: أسماء غلط لقطناها قبل (مو أسماء ناس) منشيلها، ومنرجّع رقمها «زبون XXXX» إذا نحنا يلي سجلناه فيها
setTimeout(() => {
  try {
    let bad = 0;
    for (const [k, v] of Object.entries(realNames)) { if (!validName(v)) { const sv = saved[k]; if (sv && !isPlaceholder(sv) && validName(sv)) realNames[k] = sv; else delete realNames[k]; bad++; } }
    if (bad) { fs.writeFileSync(NAMES_FILE, JSON.stringify(realNames)); console.log(`[wa] cleaned ${bad} wrong names`); }
  } catch {}
}, 1000);
const BAD_NAME = /^(بدي|عندك|عندكن|شو|كيف|مرحبا|اهلا|أهلا|تمام|منيح|زبون|حاضر|اي|إي|لا|بس|هون|من|عم|رح|ما|مو|شوي|اليوم|هلق|هلا|بدنا|كان|يا|و|بالله|والله)$/;
const AREAS = ['ريف دمشق', 'دمشق', 'الشام', 'حلب', 'حمص', 'حماة', 'حماه', 'اللاذقية', 'اللادقية', 'طرطوس', 'إدلب', 'ادلب', 'درعا', 'السويداء', 'القنيطرة', 'دير الزور', 'ديرالزور', 'الرقة', 'الحسكة', 'القامشلي', 'جبلة', 'بانياس', 'السلمية', 'سلمية', 'منبج', 'تدمر', 'النبك', 'يبرود', 'الزبداني', 'جرمانا', 'صحنايا', 'قدسيا', 'التل', 'دوما', 'حرستا', 'المزة', 'معضمية', 'الكسوة', 'داريا', 'قطنا', 'مصياف', 'صافيتا', 'شهبا', 'إزرع', 'ازرع', 'الصنمين', 'نوى', 'جاسم', 'البوكمال', 'الميادين', 'عفرين', 'اعزاز', 'الباب'];
const FIRST_NAMES = new Set(["آدم", "آلاء", "آية", "أحمد", "أريج", "أسامة", "أسامه", "أسماء", "أكرم", "أماني", "أمجد", "أمل", "أنس", "أيمن", "أيهم", "أيوب", "إبراهيم", "إسراء", "إسماعيل", "إلياس", "إياد", "إيلي", "إيمان", "إيناس", "إيهاب", "ابراهيم", "احمد", "ادم", "اريج", "اسامة", "اسامه", "اسراء", "اسماء", "اسماعيل", "اكرم", "الاء", "الياس", "اليان", "اماني", "امجد", "امل", "انس", "اياد", "اية", "ايلي", "ايمان", "ايمن", "ايناس", "ايهاب", "ايهم", "ايوب", "باسل", "باسم", "بتول", "براءة", "بشار", "بشرى", "بشير", "بطرس", "بلال", "بنان", "بهاء", "بيان", "تالا", "تامر", "تسنيم", "تقى", "تماضر", "توفيق", "تيسير", "ثائر", "جابر", "جاد", "جبران", "جلال", "جمال", "جمانة", "جمانه", "جميل", "جنا", "جنى", "جهاد", "جواد", "جود", "جورج", "جوري", "جوزيف", "جوني", "حازم", "حافظ", "حامد", "حبيب", "حسام", "حسن", "حسين", "حكمت", "حلا", "حمدي", "حمزة", "حمزه", "حميد", "حنان", "حنين", "حياة", "حيان", "حيدر", "خالد", "خديجة", "خديجه", "خضر", "خطاب", "خلدون", "خليل", "دانا", "دانة", "دانه", "داود", "داوود", "ديانا", "ديب", "ديما", "دينا", "ذياب", "رأفت", "رائد", "راتب", "رافت", "راما", "رامز", "رامي", "رانيا", "رانيه", "ربا", "ربيع", "رجاء", "رحاب", "رزان", "رستم", "رشا", "رشيد", "رضا", "رعد", "رغد", "رنا", "رنيم", "رهف", "رواد", "روان", "رودي", "رولا", "روني", "رياض", "ريان", "ريم", "ريما", "زكريا", "زهراء", "زهرة", "زهره", "زهير", "زياد", "زيد", "زين", "زينب", "سارة", "ساره", "سالم", "سامح", "سامر", "سامي", "سراج", "سعد", "سعود", "سعيد", "سفيان", "سلمان", "سلمى", "سلوى", "سليم", "سليمان", "سماح", "سمر", "سمية", "سمير", "سميه", "سنان", "سهى", "سهيل", "سوسن", "سومر", "سيلا", "سيلين", "شادي", "شاكر", "شام", "شامل", "شربل", "شريف", "شفيق", "شهاب", "شهد", "شيماء", "صابر", "صادق", "صافي", "صالح", "صخر", "صفاء", "صفوان", "صلاح", "صهيب", "ضحى", "ضياء", "طارق", "طلال", "طه", "طوني", "عائشة", "عائشه", "عادل", "عاصم", "عامر", "عبد", "عبدالحميد", "عبدالرحمن", "عبدالرحيم", "عبدالسلام", "عبدالعزيز", "عبدالغني", "عبدالقادر", "عبدالكريم", "عبدالله", "عبود", "عبير", "عثمان", "عدنان", "عدي", "عرفان", "عزام", "عزت", "عزيز", "عزيزة", "عزيزه", "عصام", "عفاف", "علا", "علاء", "علي", "عماد", "عمار", "عمر", "عمران", "عوض", "عيسى", "غادة", "غاده", "غدير", "غزل", "غسان", "غنى", "غياث", "غيث", "فؤاد", "فاتن", "فادي", "فارس", "فاطمة", "فاطمه", "فايز", "فدوى", "فراس", "فرح", "فريد", "فهد", "فواد", "فيصل", "قاسم", "قتيبة", "قتيبه", "قصي", "قيس", "كامل", "كرم", "كريم", "كمال", "كنان", "كندة", "كنده", "كيفورك", "لؤاي", "لؤى", "لؤي", "لارا", "لانا", "لبنى", "لجين", "لما", "لمى", "لميس", "ليال", "ليث", "ليلا", "ليلى", "لين", "لينا", "ليندا", "ليون", "مأمون", "مؤمن", "مؤيد", "ماجد", "مارك", "ماري", "ماريا", "ماريو", "مازن", "مالك", "مامون", "ماهر", "مايا", "مجاهد", "مجد", "مجدولين", "مجدولينا", "مجدي", "محسن", "محمد", "محمدعلي", "محمود", "مدحت", "مراد", "مروان", "مروة", "مروه", "مريم", "مصطفى", "مصعب", "معاذ", "معاز", "معتز", "مفيد", "مقداد", "ملك", "منار", "منذر", "منى", "منير", "مها", "مهدي", "مهند", "مهيب", "موسى", "موفق", "مومن", "ميار", "ميرا", "ميرنا", "ميس", "ميساء", "ميسم", "ميسون", "ميشال", "ميشيل", "نادر", "نادية", "نادين", "ناديه", "نبيل", "نجلاء", "نجوى", "نديم", "نزار", "نزيه", "نسرين", "نسمة", "نسمه", "نصر", "نضال", "نعمان", "نغم", "نهى", "نوار", "نواف", "نوال", "نور", "نورا", "نورس", "نيرمين", "نيكولا", "هادي", "هالة", "هاله", "هاني", "هبة", "هبه", "هدى", "هشام", "هلال", "همام", "هنادي", "هند", "هيا", "هيام", "هيثم", "وئام", "وائل", "وجد", "وجيه", "وحيد", "وسام", "وسيم", "وعد", "وفاء", "ولاء", "وليد", "يارا", "ياسر", "ياسمين", "ياسين", "يامن", "يحيى", "يزن", "يسرى", "يعقوب", "يمان", "يمن", "يوسف", "يونس"]);
const NOT_NAME = /^(بدي|بدنا|عندك|عندكن|شو|كيف|كيفك|مرحبا|مرحباً|اهلا|أهلا|اهلين|السلام|سلام|عليكم|عليكن|تمام|منيح|زبون|حاضر|اي|إي|لا|بس|هون|من|عم|رح|ما|مو|شوي|اليوم|هلق|هلا|كان|يا|و|بالله|والله|الله|يعطيك|العافية|العافيه|شكرا|شكراً|مشكور|طلب|طلبية|الطلب|عنوان|العنوان|شارع|جانب|قرب|بجانب|حارة|حي|بناء|بناية|طابق|محل|المحل|محلنا|مقابل|خلف|جادة|ساحة|دوار|ابعتلي|ابعتو|بعتلي|بعات|ارسل|سعر|السعر|قديش|كم|وين|متى|ليش|حبيبي|اخي|أخي|خيي|استاذ|أستاذ|يسلمو|صباح|مساء|الخير|النور|رقم|الرقم|ورقم|والرقم|رقمي|رقمو|موبايل|هاتف|تلفون|تلفونو|جوال|المحافظة|محافظة|المنطقة|منطقة|المدينة|مدينة|قفاز|قفازات|كفوف|شورت|حزام|مقاس|لون|اسود|أسود|احمر|أحمر|ابيض|أبيض|ازرق|أزرق|دولار|ليرة|كاش|توصيل|شحن|الشحن|القدموس|الهرم|الكرنك|مكتب|فرع|كراج|ok|اوك|ياريت|لو|سمحت|اذا|إذا|ممكن|بليز|please|هاد|هيدا|هي|هو|هاي|مع|ثلاثي|الثلاثي|الكامل|الاسم|اسم|الشركة|شركة|الي|اللي|يلي|تبع|بالضبط|بالتحديد|الماركة|ماركة|سواء|بالطول|مسؤول|مسؤولة|مشتريات|والعنوان|وعنوانو|عنوانو|الصيانة|صيانة|عالم|بهل|هل|مشان|كرمال|كمان|برضو|ف|بعد|قبل|حتى|على|عالم|عند)$/i;
const norm1 = (w) => w.replace(/^أ|^إ|^آ/, 'ا').replace(/ة$/, 'ه');
const FIRST_N = new Set([...FIRST_NAMES].map(norm1)); // (14/12/2026) قبل كان يفرش كل الأسماء (400+) مع كل كلمة: تقيل كتير
const isFirst = (w) => FIRST_NAMES.has(w) || FIRST_N.has(norm1(w));
const nameWords = (line) => String(line || '').replace(/[ً-ْـ]/g, '').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
// الاسم: أول كلمة لازم تكون اسم معروف (أو «ابو/أم فلان»)، والباقي كنية/عيلة. منوقف عند أول كلمة مو اسم
function cleanName(ws) {
  ws = ws.filter(Boolean); if (!ws.length) return '';
  let i = 0, out = [];
  if (/^(ابو|أبو|ام|أم)$/.test(ws[0]) && ws[1] && /^\p{Script=Arabic}{3,15}$/u.test(ws[1]) && !NOT_NAME.test(ws[1])) { out = [ws[0], ws[1]]; i = 2; }
  else if (isFirst(ws[0])) { out = [ws[0]]; i = 1; }
  else return '';
  for (; i < ws.length && out.length < 3; i++) {
    const w = ws[i];
    if (!/^\p{Script=Arabic}{2,15}$/u.test(w) || NOT_NAME.test(w) || AREAS.includes(w)) break;
    if (isFirst(w) || w === 'عبد' || /^ال\p{Script=Arabic}{2,}$/u.test(w)) { out.push(w); continue; }
    if (/^(و|ب|ل|ف|ي|ت|ن)/.test(w) && !/^(بكري|بشير|بدر|تركي|تيم|يونس|نجيب|نصر|نوح|ناصر|نعمان|نمر|بيطار|بركات|برهان|بعكر|ترك|نحاس|نابلسي|لطفي|فخري|فاخوري|وهبة|وهبه|وردة)$/.test(w)) break;
    out.push(w);
  }
  if (out.length > 1 && out[out.length - 1] === 'عبد') out.pop();
  return out.join(' ');
}
const areaIn = (t) => { const x = String(t || ''); for (const a of AREAS) if (new RegExp(`(^|[\\s:،,\\-])${a}($|[\\s:،,\\-.])`, 'u').test(x)) return a.replace(/^الشام$/, 'دمشق').replace(/^ادلب$/, 'إدلب').replace(/^حماه$/, 'حماة').replace(/^اللادقية$/, 'اللاذقية').replace(/^ديرالزور$/, 'دير الزور').replace(/^سلمية$/, 'السلمية').replace(/^ازرع$/, 'إزرع'); return ''; };
export function validName(n) { const ws = String(n || '').split(' - ')[0].split(/\s+/); return !!ws[0] && cleanName(ws) === ws.join(' '); }
// اسم الشخص (تنائي أو تلاتي) والمحافظة من رسالتو: «اسمي…»، «الاسم: …»، أو رسالة طلب فيها اسم ورقم ومحافظة
export function infoFromText(t) {
  const x = String(t || '').replace(/[‎‏‪-‮]/g, '').trim(); if (!x || x.length > 600) return { name: '', area: '' };
  const area = areaIn(x); let name = '';
  const lab = x.match(/(?:^|\n)\s*(?:اسمي|إسمي|أسمي)\s*[:：\-]?\s*([^\n\d:]{3,60})/u) || x.match(/(?:^|\n)\s*(?:الاسم الثلاثي|الإسم الثلاثي|الاسم الكامل|الاسم|الإسم|الأسم|اسم)\s*[:：\-]\s*([^\n\d:]{3,60})/u) || x.match(/^(?:معك|معاك|معكم|معكن)\s+([^\n\d]{3,40})/u) || x.match(/(?:^|\n|\s)(?:انا|أنا)\s+([^\n\d]{3,40})/u);
  if (lab) name = cleanName(nameWords(lab[1]));
  if (!name && /(?:\+?963|0)?9\d{8}/.test(x.replace(/[\s\-]/g, ''))) { // رسالة طلب فيها رقم موبايل → سطر بيبلش باسم معروف
    for (const line of x.split(/\n|،|,|-/)) { const nm = cleanName(nameWords(line.replace(/(?:\+?963|0)?9[\d\s]{8,12}/g, ' '))); if (nm) { name = nm; break; } }
  }
  return { name, area };
}
export function nameFromText(t) { return infoFromText(t).name; }
export function realName(tenantId, phone) { return realNames[tenantId + ':' + String(phone || '').replace(/\D/g, '')] || ''; }
let namesT = null;
export async function setRealName(tenantId, phone, name, area = '') {
  const num = String(phone || '').replace(/\D/g, ''), ar = String(area || '').trim().slice(0, 30);
  let nm = String(name || '').trim().slice(0, 40); if (nm && ar && !nm.includes(ar)) nm = `${nm} - ${ar}`; // الاسم مع المنطقة/المحافظة
  if (num.length < 8 || !/[\p{L}]{2,}/u.test(nm)) return false;
  // الاسم من الذكاء (customer_name) لازم يكون اسم شخص (أول كلمة اسم معروف): مو «مسارات حلب الباب» ولا «القدموس حمص» ولا «لما سألتك»
  if (!validName(nm.split(' - ')[0])) { console.log(`[wa] tenant ${tenantId}: ignored a name that is not a person «${nm}» for ${num}`); return false; }
  const key = tenantId + ':' + num; if (realNames[key] === nm) return true;
  realNames[key] = nm; clearTimeout(namesT); namesT = setTimeout(() => { try { fs.writeFileSync(NAMES_FILE, JSON.stringify(realNames)); } catch {} }, 1500);
  return saveContact(tenantId, num, nm, true);
}
// ===== بطاقات الزباين بمحادثة «أنت» (صاحب المتجر، 11 تشرين التاني 2026) =====
// رسالة فيها سطر اسم ثلاثي + سطر رقم (+ محافظة أو طلب): الرقم بينحفظ بجهات الاتصال بهالاسم
const GOVS = /^(ال)?(دمشق|ريف دمشق|حلب|حمص|حماة|حماه|اللاذقية|لاذقية|طرطوس|إدلب|ادلب|درعا|السويداء|سويداء|القنيطرة|قنيطرة|دير الزور|الحسكة|حسكة|الرقة|رقة)$/;
const dig = (x) => String(x).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
export function parseCard(text) {
  const lines = String(text || '').split(/\n+/).map(l => dig(l).replace(/[\u200e\u200f\u202a-\u202e*_~]/g, '').trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > 25) return null;
  let pi = -1, phone = '';
  for (let i = 0; i < lines.length && pi < 0; i++) {
    const raw = lines[i].replace(/^(رقم(ه|و)?|الرقم|موبايل|الموبايل|هاتف|الهاتف|واتس(اب)?|phone|tel)\s*[:：-]?\s*/i, '');
    const d = raw.replace(/[\s\-().]/g, '');
    if (!/^(\+|00)?\d{9,15}$/.test(d)) continue;
    let n = d.replace(/^\+/, '').replace(/^00/, '');
    if (/^09\d{8}$/.test(n)) n = '963' + n.slice(1); else if (/^9\d{8}$/.test(n)) n = '963' + n; else if (/^9630\d{9}$/.test(n)) n = '963' + n.slice(4);
    if (n.length < 10) continue;
    pi = i; phone = n;
  }
  if (pi < 0) return null;
  const okName = (l) => { const t = l.replace(/^(الاسم( الثلاثي)?|اسم(ه|و)?|name)\s*[:：-]?\s*/i, '').replace(/[،,.:]+$/, '').replace(/\s+/g, ' ').trim(); const w = t.split(' ');
    return /\d/.test(t) || w.length < 2 || w.length > 5 || t.length > 45 || !/^[\p{L}\s'ـ-]+$/u.test(t) || GOVS.test(t) ? '' : t; };
  let name = '';
  for (let i = pi - 1; i >= 0 && !name; i--) name = okName(lines[i]); // السطر يلي فوق الرقم أول شي
  for (let i = 0; i < lines.length && !name; i++) if (i !== pi) name = okName(lines[i]);
  return name ? { phone, name } : null;
}
function learnCards(tenantId, texts) {
  const out = [];
  for (const t of texts || []) { const c = parseCard(t); if (!c) continue; realNames[tenantId + ':' + c.phone] = c.name; out.push(c); }
  if (!out.length) return 0;
  clearTimeout(namesT); namesT = setTimeout(() => { try { fs.writeFileSync(NAMES_FILE, JSON.stringify(realNames)); } catch {} }, 1500);
  queueContacts(tenantId, out);
  console.log(`[wa] tenant ${tenantId}: ${out.length} customer cards from your «You» chat`);
  return out.length;
}
const selfJids = (sock) => { const p = phoneFromJid(sock?.user?.id), l = String(sock?.user?.lid || '').replace(/:\d+@/, '@'); return [p ? p + '@s.whatsapp.net' : '', l].filter(Boolean); };

// أسماء زباين موقع KO SPORT (يلي سجّلو حساب): «الاسم المحافظة» متل ما بيكتبهن صاحب المتجر (مثلاً «مرهف سويداء»).
// بتنحفظ بس للرقم يلي ما إلو اسم أو اسمو «زبون XXXX» — أي اسم حقيقي محفوظ ما بيتغيّر أبداً
// فحص (23/11/2026: «زباين بيسجّلو بالموقع واسمن ما عم ينحفظ»): آخر 40 اسم وصلو من الموقع، لـ /api/diag
const siteLast = [];
export function contactsDiag(tenantId) {
  const pre = tenantId + ':', cnt = (o) => Object.keys(o).filter(k => k.startsWith(pre)).length, s = sessions.get(tenantId), now = Date.now();
  let svc = {}; try { svc = { contacts_new: hasService(tenantId, 'contacts_new'), contacts_old: hasService(tenantId, 'contacts_old'), on: contactsOn(tenantId) }; } catch (e) { svc = { err: e.message }; }
  const Q = Object.entries(cq).filter(([k]) => k.startsWith(pre));
  const queue = { total: Q.length, due: Q.filter(([, it]) => !it.s && !it.u && (it.nb || 0) <= now).length, later: Q.filter(([, it]) => !it.s && !it.u && (it.nb || 0) > now).length, sentWaiting: Q.filter(([, it]) => it.s).length, unconfirmed: Q.filter(([, it]) => it.u).length, errors: Q.filter(([, it]) => it.e).length,
    why: Q.reduce((o, [, it]) => { o[it.w || '?'] = (o[it.w || '?'] || 0) + 1; return o; }, {}), worst: Q.filter(([, it]) => it.e || it.u || (it.t || 0) >= 2).slice(0, 30).map(([k, it]) => ({ ph: k.slice(pre.length), ...it })) };
  let logT = ''; try { logT = fs.readFileSync(path.join(DATA_DIR, 'server.log'), 'utf8'); } catch {}
  const lines = logT ? logT.split('\n') : [];
  const probe = {}; for (const n of PROBE) { const k = pre + n; let db = null; try { db = q.all('SELECT jid, phone, name, last_at FROM contacts WHERE tenant_id = ? AND (phone = ? OR jid LIKE ?)', tenantId, n, '%' + n.slice(-8) + '%'); } catch {} probe[n] = { real: realNames[k] || '', book: book[k] || '', saved: saved[k] || '', lid: !!blid[k], queue: cq[k] || null, db, log: lines.filter(l => l.includes(n.slice(-9))).slice(-15).map(l => l.slice(0, 220)) }; }
  return { svc, active: (() => { try { return isActive(); } catch { return null; } })(), frozen: (() => { try { return frozen(); } catch { return null; } })(), bookReady: bookReady(tenantId), book: cnt(book), saved: cnt(saved), withLid: Object.keys(blid).filter(k => k.startsWith(pre) && blid[k]).length, latinBot: Object.keys(book).filter(k => k.startsWith(pre) && saved[k] === book[k] && /[A-Za-z@_]/.test(book[k])).length, botNoLid: Object.keys(book).filter(k => k.startsWith(pre) && saved[k] === book[k] && !blid[k]).length, realNames: cnt(realNames), queue, stateDirty: !!s?.stateDirty, lastPull: s?.lastPullInfo || null, wa: s?.status || null, lastSyncErr: s?.lastSyncErr || null,
    rejected24h: lines.filter(l => l.includes('REJECTED a contacts change') || l.includes('WhatsApp rejected «')).length, probe,
    phone: { refusing: refusing(s), probeAt: s?.probeAt || 0, variants: s?.var || null, ab: s?.ab || null, wo: s?.wo || null, waOnlyMode: waOnlyMode(s), refused: Object.keys(abNo).filter(k => k.startsWith(pre)).length, whatsappOnly: Object.keys(wa1).filter(k => k.startsWith(pre)).length, removedWo: Object.keys(woRm).filter(k => k.startsWith(pre)).length },
    keys: (() => { const out = { mine: String(s?.sock?.authState?.creds?.myAppStateKeyId || ''), phone: s?.phoneKey || '', phoneV: s?.phoneKeyV || 0, files: [] };
      try { for (const f of fs.readdirSync(authDir(tenantId))) { if (!f.startsWith('app-state-sync-key-')) continue; let j = {}; try { j = JSON.parse(fs.readFileSync(path.join(authDir(tenantId), f), 'utf8')); } catch {} const st = fs.statSync(path.join(authDir(tenantId), f));
        out.files.push({ id: f.slice(19, -5), mtime: st.mtime.toISOString(), ts: String(j.timestamp ?? ''), fp: j.fingerprint ? { raw: j.fingerprint.rawId, cur: j.fingerprint.currentIndex, dev: j.fingerprint.deviceIndexes } : null }); } } catch {}
      out.files.sort((a, b) => a.mtime < b.mtime ? -1 : 1); return out; })(),
    plog: (() => { const PL = s?.plog || [], want = new Set([...PROBE, ...(s?.recentSent || [])]); const sum = {}; for (const x of PL) { const k = 'd' + x.d + ':' + x.op + (x.l ? '+lid' : '') + (x.ex ? '!ex' : ''); sum[k] = (sum[k] || 0) + 1; }
      return { all: PL.slice(-2500), n: PL.length, vmin: PL.length ? Math.min(...PL.map(x => x.v)) : 0, vmax: PL.length ? Math.max(...PL.map(x => x.v)) : 0, me: String(s?.sock?.user?.id || ''), sum, ex: PL.filter(x => x.ex).slice(-20), hits: PL.filter(x => want.has(x.ph)).slice(-400), recentSent: s?.recentSent || [] }; })(),
    site: siteLast.filter(x => x.t === tenantId).map(x => { const k = pre + x.phone; return { at: x.at, ph: x.phone.slice(-4), name: x.name, real: realNames[k] || '', book: book[k] || '', saved: saved[k] || '' }; }) };
}
export function siteNames(tenantId, list, why) {
  const out = [], fixes = [];
  for (const x of list || []) {
    const num = String(x.phone || '').replace(/\D/g, ''), nm = String(x.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (num.length < 8 || !/[\p{L}]{2,}/u.test(nm)) continue;
    const key = tenantId + ':' + num; realNames[key] = nm;
    if (x.fix) { fixes.push({ phone: num, name: nm }); continue; } // صاحب المتجر أكّد الاسم من الهوية (بطاقة «تأكيد الاسم» بالموقع): بيكتب فوق الاسم الوهمي
    out.push({ phone: num, name: nm });
    if (list.length <= 5) { siteLast.push({ t: tenantId, at: new Date().toISOString(), phone: num, name: nm }); if (siteLast.length > 40) siteLast.shift(); }
  }
  if (!out.length && !fixes.length) return 0;
  clearTimeout(namesT); namesT = setTimeout(() => { try { fs.writeFileSync(NAMES_FILE, JSON.stringify(realNames)); } catch {} }, 1500);
  if (hasService(tenantId, 'contacts_new')) {
    if (out.length) queueContacts(tenantId, out, why);
    for (const f of fixes) { enqueue(tenantId, f.phone, { name: f.name, force: 2, why: 'id-confirmed' }); console.log(`[wa] tenant ${tenantId}: name confirmed from the ID card for ${f.phone}: «${f.name}»`); }
  }
  return out.length + fixes.length;
}
// ===== دفتر عناوين الواتس (الأسماء المحفوظة عندك) =====
// بيوصل من الواتس مع كل ربط. أي رقم إلو اسم محفوظ ما منقرّبلو أبداً، إلا إذا الاسم «زبون XXXX» يلي نحنا حطيناه
const BOOK_FILE = path.join(DATA_DIR, 'wa-addressbook.json');
let book = readJsonSafe(BOOK_FILE);
// دمج لمرة وحدة: إذا في ملف wa-contacts-merge.json منضيف يلي ناقص منو للمحفوظ ولدفتر العناوين (ما منغيّر شي موجود) ومنعلّمو خلص
try {
  const MF = path.join(DATA_DIR, 'wa-contacts-merge.json');
  if (fs.existsSync(MF)) {
    const mg = JSON.parse(fs.readFileSync(MF, 'utf8')); let a = 0, b = 0;
    for (const [k, v] of Object.entries(mg.saved || {})) if (!saved[k]) { saved[k] = v; a++; }
    for (const [k, v] of Object.entries(mg.book || {})) if (!book[k]) { book[k] = v; b++; }
    writeJsonSafe(SAVED_FILE, saved); writeJsonSafe(BOOK_FILE, book);
    fs.renameSync(MF, MF + '.done');
    console.log(`[wa] merged contacts: ${a} saved, ${b} address book`);
  }
} catch (e) { console.error('[wa] merge contacts', e.message); }
let bookT = null, bookSeen = 0;
// إعادة بناء دفتر العناوين من الصفر (صاحب المتجر حذف جهات اتصال أو رجّعها من ملف):
// منسجّل كل اسم بيوصل خلال المزامنة الكاملة، وبالآخر منشيل من نسخة البوت كل رقم ما عاد محفوظ عندك
const rebuilding = new Map(); // tenantId → Set(keys)
export function noteContacts(tenantId, list) {
  let n = 0, lidN = 0; const fresh = rebuilding.get(String(tenantId));
  for (const c of list || []) {
    const id = String(c.id || ''), pn = /@s\.whatsapp\.net$/.test(id) ? id : String(c.phoneNumber || '');
    const num = pn.split('@')[0].split(':')[0].replace(/\D/g, ''), nm = String(c.name || '').trim();
    if (num.length >= 8 && nm) { book[tenantId + ':' + num] = nm; n++; if (fresh) fresh.add(tenantId + ':' + num); if (c && 'lid' in c) { blid[tenantId + ':' + num] = !!c.lid; lidN++; } }
  }
  if (n) { bookSeen += n; clearTimeout(bookT); bookT = setTimeout(() => { try { writeJsonSafe(BOOK_FILE, book); } catch {} }, 2000); }
  if (lidN) keepBlid();
}
// الاسم المحفوظ بجهات اتصالك لهالرقم (أو '' إذا مو محفوظ)
export function bookName(tenantId, phone) {
  const num = String(phone || '').replace(/\D/g, ''); if (num.length < 8) return '';
  if (book[tenantId + ':' + num]) return book[tenantId + ':' + num];
  const k = Object.keys(book).find(x => x.startsWith(tenantId + ':') && x.slice(-9) === num.slice(-9));
  return k ? book[k] : '';
}
// منطلب من الواتس نسخة كاملة من جهات الاتصال (الأسماء المحفوظة عندك) مشان نعرف مين مسجّل ومين لأ
async function bookResync(tenantId, sock, state, rebuild = false) {
  if (!contactsOn(tenantId) || typeof sock.resyncAppState !== 'function') return;
  const flag = bookFlag(tenantId);
  if (!rebuild && bookReady(tenantId) && fs.existsSync(flag)) return;
  if (rebuild) { const st = new Set(); st.at = Date.now(); rebuilding.set(String(tenantId), st); }
  const before = Object.keys(book).filter(k => k.startsWith(tenantId + ':')).length;
  console.log(`[wa] tenant ${tenantId}: fetching your saved contact names from WhatsApp…`);
  // المزامنة أحياناً بتعلق وما بترجع أبداً: كان الحفظ يوقف للأبد (11 تشرين التاني، 4 أرقام ما انحفظت). هلق حد أقصى دقيقتين
  try {
    await state.keys.set({ 'app-state-sync-version': { critical_unblock_low: null } }); // من الصفر = نسخة كاملة
    await Promise.race([sock.resyncAppState(['critical_unblock_low'], true), new Promise((_, no) => setTimeout(() => no(new Error('resync took too long')), 120_000))]);
    await new Promise(r => setTimeout(r, 4000));
  } catch (e) {
    if (rebuild) rebuilding.delete(String(tenantId));
    console.error(`[wa] tenant ${tenantId}: address book sync failed (${e.message}) — saving goes on with the old list`);
    setTimeout(() => queueAllKnown(tenantId), 5000);
    return;
  }
  const fresh = rebuilding.get(String(tenantId));
  if (fresh) {
    rebuilding.delete(String(tenantId));
    // أمان: إذا وصل عدد قليل كتير (مزامنة ناقصة) ما منشيل شي
    if (fresh.size >= 50 && fresh.size >= before * 0.3) {
      let gone = 0; for (const k of Object.keys(book)) if (k.startsWith(tenantId + ':') && !fresh.has(k)) { delete book[k]; delete saved[k]; gone++; }
      try { writeJsonSafe(BOOK_FILE, book); writeJsonSafe(SAVED_FILE, saved); } catch {}
      console.log(`[wa] tenant ${tenantId}: address book rebuilt — ${fresh.size} saved on your phone, ${gone} not there any more (will be saved again)`);
    } else console.log(`[wa] tenant ${tenantId}: rebuild got only ${fresh.size} names — kept the old list`);
  }
  const after = Object.keys(book).filter(k => k.startsWith(tenantId + ':')).length;
  console.log(`[wa] tenant ${tenantId}: address book now has ${after} saved names (was ${before})`);
  try { fs.writeFileSync(flag, new Date().toISOString()); } catch {} // وصل دفتر العناوين (حتى لو فيه أسماء قليلة)
  setTimeout(() => queueAllKnown(tenantId), 5000);
}
// نصوص رسائل الزباين من المحادثات القديمة (مشان نرجع نفتش فيها عن أسماءهن بأي وقت)
const TEXTS_FILE = path.join(DATA_DIR, 'wa-history-texts.json');
let histTexts = {}; try { histTexts = JSON.parse(fs.readFileSync(TEXTS_FILE, 'utf8')); } catch {}
let textsT = null;
function keepText(tenantId, phone, t) {
  const k = tenantId + ':' + phone, a = histTexts[k] = histTexts[k] || [], v = String(t).slice(0, 400);
  if (a.includes(v) || a.length >= 60) return; a.push(v);
  clearTimeout(textsT); textsT = setTimeout(() => { try { fs.writeFileSync(TEXTS_FILE, JSON.stringify(histTexts)); } catch {} }, 4000);
}
// محادثات جاية برقم مخفي (LID) وما عرفنا رقمها لهلق: منرجع نجرّب بعدين (الواتس بيبعت الربط شوي شوي)
const LIDS_FILE = path.join(DATA_DIR, 'wa-history-lids.json');
let histLids = {}; try { histLids = JSON.parse(fs.readFileSync(LIDS_FILE, 'utf8')); } catch {}
let lidsT = null;
function rememberLid(tenantId, lid) {
  const a = histLids[tenantId] = histLids[tenantId] || []; if (a.includes(lid)) return; a.push(lid);
  clearTimeout(lidsT); lidsT = setTimeout(() => { try { fs.writeFileSync(LIDS_FILE, JSON.stringify(histLids)); } catch {} }, 3000);
}
const lidsBusy = new Map();
async function resolveLids(tenantId) {
  const lb = lidsBusy.get(tenantId) || 0; if (Date.now() - lb < 60_000) return 0; lidsBusy.set(tenantId, Date.now());
  const s = sessions.get(tenantId), map = s?.sock?.signalRepository?.lidMapping, a = histLids[tenantId] || [];
  if (!map?.getPNForLID || !a.length) return 0;
  const left = [], found = [];
  for (const lid of a) { let pn = await lidToPn(map, lid); if (pn && /@s\.whatsapp\.net$/.test(pn)) found.push({ phone: phoneFromJid(pn) }); else left.push(lid); }
  histLids[tenantId] = left; try { fs.writeFileSync(LIDS_FILE, JSON.stringify(histLids)); } catch {}
  if (found.length) { rememberHistory(tenantId, found); if (bookReady(tenantId) && contactsOn(tenantId)) { if (hasService(tenantId, 'contacts_new')) queueContacts(tenantId, found); } }
  console.log(`[wa] tenant ${tenantId}: hidden chats — ${found.length} matched now, ${left.length} still unknown`);
  return found.length;
}
// الاسم يلي كتبو الشخص بنفسو (الأطول/التلاتي بيغلب) + المحافظة
function learnName(tenantId, phone, t) { return learnInfo(tenantId, phone, infoFromText(t)); }
function learnInfo(tenantId, phone, { name, area } = {}) {
  if (!name) return false;
  const key = tenantId + ':' + phone, cur = String(realNames[key] || ''), curName = cur.split(' - ')[0];
  if (curName && curName.split(' ').length >= name.split(' ').length) { if (area && !cur.includes(' - ')) { realNames[key] = `${curName} - ${area}`; return true; } return false; }
  realNames[key] = area ? `${name} - ${area}` : (cur.includes(' - ') ? `${name} - ${cur.split(' - ')[1]}` : name);
  return true;
}
// الاسم من المحادثة كلها (مو بس من رسالة فيها «اسمي…»): جواب على «شو اسمك؟»، «أنا فلان»، ورسائلو القديمة
const ASK_NAME = /(اسمك|إسمك|الاسم|الإسم|اسم حضرتك|اسمكم|اسمكن)/;
function askedName(t) { const ws = nameWords(t); return ws.length && ws.length <= 4 ? cleanName(ws) : ''; }
function chatInfo(tenantId, phone, text) {
  const inf = infoFromText(text); if (inf.name) return inf;
  try {
    const prev = q.get("SELECT m.body FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE m.tenant_id = ? AND c.phone = ? AND m.direction = 'out' ORDER BY m.id DESC LIMIT 1", tenantId, phone);
    const nm = prev && ASK_NAME.test(prev.body || '') ? askedName(text) : '';
    if (nm) return { name: nm, area: inf.area };
  } catch {}
  return inf;
}
// أول رسالة من رقم ما منعرف اسمو (بهالتشغيلة): منقرا كل رسائلو القديمة مشان نلاقي إذا كتب اسمو قبل
const rescanned = new Set();
function rescanChat(tenantId, phone) {
  const key = tenantId + ':' + phone; if (realNames[key] || rescanned.has(key)) return false; rescanned.add(key);
  let got = false, asked = false;
  try {
    for (const m of q.all("SELECT m.direction d, m.body FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE m.tenant_id = ? AND c.phone = ? ORDER BY m.id", tenantId, phone)) {
      if (m.d === 'out') { asked = ASK_NAME.test(m.body || ''); continue; }
      if (learnName(tenantId, phone, m.body)) got = true;
      else if (asked && learnInfo(tenantId, phone, { name: askedName(m.body), area: areaIn(m.body) })) got = true;
      asked = false;
    }
  } catch {}
  for (const t of histTexts[key] || []) if (learnName(tenantId, phone, t)) got = true;
  return got;
}
function keepNames() { clearTimeout(namesT); namesT = setTimeout(() => { try { fs.writeFileSync(NAMES_FILE, JSON.stringify(realNames)); } catch {} }, 1500); }
// كل أرقام المحادثات القديمة يلي إجت من الواتس (منحفظها لحتى تصير جهات اتصالك جاهزة)
const HIST_FILE = path.join(DATA_DIR, 'wa-history-numbers.json');
let histNums = {}; try { histNums = JSON.parse(fs.readFileSync(HIST_FILE, 'utf8')); } catch {}
let histT = null;
function rememberHistory(tenantId, list) {
  const set = new Set(histNums[tenantId] || []), n0 = set.size;
  for (const x of list || []) { const p = String(x.phone || '').replace(/\D/g, ''); if (p.length >= 9) set.add(p); }
  if (set.size === n0) return;
  histNums[tenantId] = [...set];
  clearTimeout(histT); histT = setTimeout(() => { try { fs.writeFileSync(HIST_FILE, JSON.stringify(histNums)); } catch {} console.log(`[wa] tenant ${tenantId}: ${set.size} numbers from your old chats`); }, 3000);
}
const bookFlag = tenantId => path.join(DATA_DIR, `wa-book-synced-${tenantId}.txt`);
// الدفتر لازم يكون محمّل فعلاً (مو بس علامة إنو انمزامن مرة): إذا فاضي ما منلمس ولا رقم
const bookReady = (tenantId) => Object.keys(book).filter(k => k.startsWith(tenantId + ':')).length >= 50;
const isPlaceholder = (n) => /^زبون \d{4,}$/.test(String(n || '').trim());
// طلب إعادة بناء الدفتر: ملف deploy/contacts-rebuild بالمستودع (أي تغيير فيه = إعادة بناء مرة وحدة)، وكمان كل 24 ساعة لحالو
const REBUILD_REQ = path.join(process.cwd(), 'deploy', 'contacts-rebuild');
function maybeRebuild(tenantId) {
  if (Number(tenantId) !== KO_TENANT || rebuilding.size) return;
  const s = sessions.get(tenantId); if (!s?.sock || s.status !== 'open') return;
  let want = ''; try { want = fs.readFileSync(REBUILD_REQ, 'utf8').trim(); } catch {}
  const doneF = path.join(DATA_DIR, `wa-book-rebuilt-${tenantId}.txt`); let done = ''; try { done = fs.readFileSync(doneF, 'utf8').trim(); } catch {}
  const [doneReq, doneAt] = done.split('|'); const day = Date.now() - (Number(doneAt) || 0) > 24 * 3600_000;
  if (!(want && want !== doneReq) && !day) return;
  try { fs.writeFileSync(doneF, (want || doneReq || '') + '|' + Date.now()); } catch {}
  console.log(`[wa] tenant ${tenantId}: rebuilding the address book from WhatsApp${want && want !== doneReq ? ' (asked)' : ' (daily)'}`);
  bookResync(tenantId, s.sock, { keys: s.sock.authState.keys }, true).then(() => setTimeout(() => queueAllKnown(tenantId), 5000)).catch(e => { rebuilding.delete(String(tenantId)); console.error('[wa] rebuild', e.message); });
}
// الاسم يلي البوت بيحطو للرقم: «<البادئة> 1234». البادئة بيختارها الزبون (الافتراضي «زبون»)
const prefixOf = tenantId => { try { return String(getTenant(tenantId)?.settings?.contacts_prefix || 'زبون').replace(/[\d\n\r]/g, '').trim().slice(0, 24) || 'زبون'; } catch { return 'زبون'; } };
const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isPh = (tenantId, n) => isPlaceholder(n) || new RegExp('^' + escRe(prefixOf(tenantId)) + ' \\d{4,}$').test(String(n || '').trim());
// اسم ما بيتشابه مع ولا اسم تاني محفوظ (صاحب المتجر، 11 تشرين التاني 2026):
// «زبون 1234» إذا موجود لرقم تاني ← «زبون 51234» ← «زبون 651234»… واسم حقيقي مكرر لرقم تاني بينضافلو آخر 4 (أو 5، 6…) أرقام
function uniqueName(tenantId, base, num, placeholder) {
  const pre = tenantId + ':', taken = new Set();
  for (const [k, v] of Object.entries(book)) if (k.startsWith(pre) && k !== pre + num && v) taken.add(String(v).trim());
  if (!taken.has(base)) return base;
  for (let L = placeholder ? 5 : 4; L <= num.length; L++) {
    const m = placeholder ? prefixOf(tenantId) + ' ' + num.slice(-L) : base + ' ' + num.slice(-L);
    if (!taken.has(m)) return m;
  }
  return base + ' ' + num;
}
// سجل Baileys بس للرسائل يلي إلها علاقة بمزامنة جهات الاتصال (بحد أقصى 400 سطر لكل تشغيل)
let syncLogN = 0;
const SYNC_KW = /sync|app.?state|snapshot|critical_unblock_low|missing key|blocked|patch/i;
// لكل مشترك سجل خاص (بيبيّن رقم المشترك)، وكشف المفتاح الناقص بيشتغل دايماً
function makeSyncLogger(tenantId) {
  const fn = (lvl) => (o, m) => {
    try {
      const msg = typeof o === 'string' ? o : String(m || '');
      let extra = '';
      if (o && typeof o === 'object') extra = JSON.stringify(o, (k, v) => (k === 'error' && typeof v === 'string') ? v.split('\n').slice(0, 3).join(' | ') : (v && typeof v === 'object' && (v.type === 'Buffer' || v instanceof Uint8Array)) ? '[buf]' : v).slice(0, 700);
      const mk = /failed to find key \\?"([A-Za-z0-9+/=]+)\\?"/.exec(extra + ' ' + msg); if (mk) onMissingKey(tenantId, mk[1]); // دايماً، حتى لو السجل وقف
      if (!SYNC_KW.test(msg + ' ' + extra) || /^(resyncing |synced |.*has more patches)/.test(msg)) return; // الرسائل الروتينية ما منكتبها
      if (syncLogN >= 400) return;
      syncLogN++; console.log(`[baileys:${lvl}] t${tenantId} ${msg} ${extra}`);
    } catch {}
  };
  const L = { level: 'info', trace() {}, debug() {}, info: fn('info'), warn: fn('warn'), error: fn('error'), fatal: fn('fatal'), child() { return L; } };
  return L;
}
// مفتاح مزامنة ناقص: البوت ما معو المفتاح يلي الموبايل عم يشفّر فيه جهات الاتصال، فكل حفظ من البوت بينبني على نسخة غلط والموبايل بيتجاهلو.
// منطلب المفتاح من الموبايل متل ما بيعمل واتساب ويب (Baileys ما فيه هالشي)
const keyAsked = new Map();
const retryAt = new Map();
function onMissingKey(tenantId, keyId) {
  const k = tenantId + ':' + keyId, t = keyAsked.get(k) || 0; if (Date.now() - t < 10 * 60_000) return; keyAsked.set(k, Date.now());
  console.error(`[wa] tenant ${tenantId}: contacts-sync key ${keyId} is missing on the bot — asking the phone for it`);
  setTimeout(() => requestAppStateKeys(tenantId, [keyId]).catch(e => console.error('[wa] key request', e.message)), 3000);
}
export async function requestAppStateKeys(tenantId, ids) {
  const s = sessions.get(tenantId), sock = s?.sock; if (!sock?.relayMessage || s.status !== 'open') return false;
  const m = await import('baileys'); const proto = m.proto ?? m.default?.proto; const norm = m.jidNormalizedUser ?? m.default?.jidNormalizedUser;
  const T = proto?.Message?.ProtocolMessage?.Type?.APP_STATE_SYNC_KEY_REQUEST;
  if (T === undefined) { console.error('[wa] key request: this Baileys has no APP_STATE_SYNC_KEY_REQUEST'); return false; }
  const me = norm ? norm(sock.authState.creds.me.id) : phoneFromJid(sock.authState.creds.me.id) + '@s.whatsapp.net';
  await sock.relayMessage(me, { protocolMessage: { type: T, appStateSyncKeyRequest: { keyIds: ids.map(k => ({ keyId: Buffer.from(k, 'base64') })) } } },
    { additionalAttributes: { category: 'peer', push_priority: 'high_force' }, additionalNodes: [{ tag: 'meta', attrs: { appdata: 'default' } }] });
  console.log(`[wa] tenant ${tenantId}: asked your phone for the missing contacts-sync key ${ids.join(', ')}`);
  return true;
}
// ===== (2/12/2026) الحل الجذري لعطل حفظ الأرقام (صاحب المتجر: «كل مرة عم يصير عطل بحفظ الأرقام… حلّها جذرياً وللأبد») =====
// السبب: بنسخة جهات الاتصال عند واتساب في سجل قديم مشفّر بمفتاح (AAAAAPHT) الموبايل ما عاد عندو ليشاركنا ياه (طلبناه 4 مرات وما رد).
// Baileys كان يوقف كل المزامنة عند هالسجل («blocked on missing key»)، فما يعرف حالة جهات الاتصال، وكل حفظ كان يفشل.
// وكمان «مفتاحنا» (myAppStateKeyId) كان مأشّر على نفس المفتاح الناقص، فكل حفظ يرجع «myAppStateKey not present».
// الحل (متل واتساب ويب): (1) baileys-patch.js: السجل يلي مفتاحو ناقص بيدخل بالبصمة (LTHash) بالقيم المكشوفة (indexMac/valueMac)
//   وبيتخطّى فك تشفيرو بس، فالحالة بتطلع مطابقة للموبايل والحفظ بيتقبل. (2) هون: مفتاحنا بيصير دايماً أحدث مفتاح موجود فعلاً عنا.
const missSkipped = new Map(); // مفتاح ناقص → كم سجل تخطّينا
globalThis.__raddadMissingKey = (err) => {
  try {
    const id = (/failed to find key "([^"]+)"/.exec(String(err?.message || '')) || /key ([A-Za-z0-9+/=]+)$/.exec(String(err?.message || '')) || [])[1] || '?';
    const n = (missSkipped.get(id) || 0) + 1; missSkipped.set(id, n);
    if (n === 1 || n % 500 === 0) console.log(`[wa] contacts sync: record(s) with the unavailable key ${id} kept in the hash and skipped (${n}) — sync goes on`);
  } catch {}
  return true;
};
function heldKeys(tid) {
  const out = [];
  try { for (const f of fs.readdirSync(authDir(tid))) { if (!f.startsWith('app-state-sync-key-') || !f.endsWith('.json')) continue; let ts = 0; try { const j = JSON.parse(fs.readFileSync(path.join(authDir(tid), f), 'utf8')); ts = Number(j?.timestamp?.low ?? j?.timestamp ?? 0) || 0; if (j?.timestamp && typeof j.timestamp === 'string') ts = Number(j.timestamp); } catch {} out.push({ id: f.slice(19, -5).replace(/__/g, '/'), ts, mt: fs.statSync(path.join(authDir(tid), f)).mtimeMs }); } } catch {}
  return out.sort((a, b) => (b.ts - a.ts) || (b.mt - a.mt));
}
async function fixOwnKey(tid, why) {
  const s = sessions.get(tid), sock = s?.sock; if (!sock?.authState?.creds || s.status !== 'open') return false;
  const mine = String(sock.authState.creds.myAppStateKeyId || '');
  const have = mine ? (await sock.authState.keys.get('app-state-sync-key', [mine]))?.[mine] : null;
  if (have) { // المفتاح سليم: أي رقم لسا واقف بسبب المفتاح القديم بيرجع للطابور هلق (بدل ما يستنى ساعات)
    let n = 0; const now = Date.now(); for (const [k, it] of Object.entries(cq)) if (k.startsWith(tid + ':') && /AppStateKey|not present/i.test(it.e || '') && (it.nb || 0) > now) { it.e = ''; it.t = 0; it.nb = now; n++; }
    if (n) { keepQueue(); console.log(`[wa] tenant ${tid}: ${n} number(s) that waited on the old contacts key are retried now`); }
    return false;
  }
  const best = heldKeys(tid)[0]; if (!best) { console.error(`[wa] tenant ${tid}: no contacts key at all on the bot — relink needed`); return false; }
  const ok = (await sock.authState.keys.get('app-state-sync-key', [best.id]))?.[best.id]; if (!ok) { console.error(`[wa] tenant ${tid}: newest key file ${best.id} could not be read`); return false; }
  sock.authState.creds.myAppStateKeyId = best.id; try { await s.saveCreds?.(); } catch {}
  // كل رقم وقف بسبب المفتاح بيرجع للطابور هلق
  let n = 0; const now = Date.now(); for (const [k, it] of Object.entries(cq)) if (k.startsWith(tid + ':') && /AppStateKey|not present|missing key|could not refresh/i.test(it.e || '')) { it.e = ''; it.t = 0; it.nb = now; n++; }
  if (n) keepQueue();
  s.stateDirty = true; s.pullTry = 0;
  console.log(`[wa] tenant ${tid}: contacts key ${mine || '(none)'} is not on the bot — switched to ${best.id}, the newest one we hold (${why}); ${n} number(s) retried now`);
  return true;
}
setInterval(() => { for (const tid of sessions.keys()) fixOwnKey(tid, 'check').catch(e => console.error('[wa] fix key', e.message)); }, 60_000).unref?.();

// إذا الواتس رفض تغيير: منرجّع نسخة جهات الاتصال من الواتس من الصفر (مرة كل 5 دقايق بالأكتر) لتتصلّح نسخة البوت
async function fixContactsState(tenantId) { const s = sessions.get(tenantId); if (s) s.stateDirty = true; } // العامل بيسحب النسخة كاملة قبل الحفظ الجاي
// فحص: شو موجود فعلاً عند الواتس من جهات الاتصال. بيشتغل مرة وحدة بس إذا في ملف data/contacts-audit-request.txt
// إعادة حفظ أرقام معيّنة: إذا في ملف data/contacts-resave.txt (رقم بكل سطر) منعيد حفظهم بالدور. الأسماء يلي إنت حاططها ما منلمسها
function resaveFromFile(tenantId) {
  const f = path.join(DATA_DIR, 'contacts-resave.txt'); if (Number(tenantId) !== KO_TENANT || !fs.existsSync(f)) return;
  let nums = []; try { nums = fs.readFileSync(f, 'utf8').split(/\s+/).map(x => x.replace(/\D/g, '')).filter(x => x.length >= 8); fs.unlinkSync(f); } catch { return; }
  let n = 0;
  for (const num of nums) { const k = tenantId + ':' + num, bk = book[k], sv = saved[k]; if (bk && !isPlaceholder(bk) && bk !== sv) continue; delete saved[k]; delete book[k]; n++; }
  console.log(`[wa] tenant ${tenantId}: re-saving ${n} numbers from contacts-resave.txt`);
  queueContacts(tenantId, nums.map(p => ({ phone: p })));
}
// فحص عند الطلب: ملف data/contacts-audit-request.txt ← العامل بيسحب كل جهات الاتصال من الواتس وبيكتب النتيجة بـ data/contacts-audit.json
async function auditContacts(tenantId) {
  const req = path.join(DATA_DIR, 'contacts-audit-request.txt'); if (Number(tenantId) !== KO_TENANT || !fs.existsSync(req)) return;
  try { fs.unlinkSync(req); } catch {}
  const s = sessions.get(tenantId); if (s) s.lastPull = 0;
}
// طوارئ (31 تشرين الأول): حفظ/تعديل جهات الاتصال موقّف كلياً لحتى صاحب المنصة يرجّع يشغّلو بنفسو.
// ما في أي اسم بيتغيّر طول ما الملف data/contacts-frozen موجود (بينعمل لحالو هلق).
const FROZEN = path.join(DATA_DIR, 'contacts-frozen');
try { if (!fs.existsSync(path.join(DATA_DIR, 'contacts-unfrozen-by-owner'))) fs.writeFileSync(FROZEN, new Date().toISOString()); } catch {}
// صاحب المتجر (1 تشرين التاني 2026): رجّع حفظ الأرقام الجديدة. الملف deploy/contacts-on بـ GitHub بيفكّ التجميد
// (والقاعدة بتضل: اسم محفوظ عندك ما بيتغيّر أبداً، إلا «زبون XXXX» يلي نحنا حطيناه لما الزبون يكتب اسمو)
const CONTACTS_ON = path.join(ROOT, 'deploy', 'contacts-on');
const frozen = () => { try { return fs.existsSync(FROZEN) && !fs.existsSync(CONTACTS_ON); } catch { return true; } };
// إرجاع الأسماء يلي انغيّرت غلط: data/contacts-restore.json = { "1:9639…": "الاسم الأصلي" }.
// بيرجّع كل اسم لجهات الاتصال (حتى والحفظ مجمّد)، رقم كل 3 ثواني، وبعدين بيسمّي الملف .done
const RESTORE = path.join(DATA_DIR, 'contacts-restore.json');
let restoring = false;
// تراجع تلقائي: أي اسم حقيقي السجل بيقول إنو انقلب «زبون XXXX» بيرجع لاسمو (مرة وحدة، من سجل السيرفر نفسو)
try {
  const mark = path.join(DATA_DIR, 'contacts-undo-log.done');
  if (!fs.existsSync(mark)) {
    const log = fs.readFileSync(path.join(DATA_DIR, 'server.log'), 'utf8'), undo = {};
    for (const m of log.matchAll(/\[wa\] tenant (\d+): contact (\d+) «([^»]+)» → «([^»]+)»/g)) {
      const [, tid, num, from, to] = m;
      if (!/^\S+ \d{4}$/.test(from) && /^\S+ \d{4}$/.test(to)) undo[`${tid}:${num}`] = from;
    }
    if (Object.keys(undo).length) {
      let cur = {}; try { cur = JSON.parse(fs.readFileSync(RESTORE, 'utf8')); } catch {}
      fs.writeFileSync(RESTORE, JSON.stringify({ ...cur, ...undo }));
      console.log(`[wa] undo: ${Object.keys(undo).length} saved name(s) that were changed by mistake will be put back`);
    }
    fs.writeFileSync(mark, new Date().toISOString());
  }
} catch (e) { console.error('[wa] undo renames', e.message); }
setInterval(() => {
  if (restoring || !fs.existsSync(RESTORE) || !isActive()) return;
  restoring = true;
  try {
    const list = JSON.parse(fs.readFileSync(RESTORE, 'utf8')); let n = 0;
    for (const [k, name] of Object.entries(list)) { const [tid, num] = k.split(':'); if (num && name && enqueue(Number(tid), num, { name: String(name), force: 2, why: 'restore' })) n++; }
    fs.renameSync(RESTORE, RESTORE + '.done-' + Date.now());
    console.log(`[wa] restore: ${n} names queued`);
  } catch (e) { console.error('[wa] restore', e.message); }
  restoring = false;
}, 30_000).unref();

// =====================================================================================
// ===== حفظ جهات الاتصال المضمون (24/11/2026، صاحب المتجر: «ما بدي ولا رقم ما ينحفظ نهائياً») =====
// السبب الأساسي (من كود Baileys نفسو، appPatch بـ chats.ts): لما الواتس يرفض حفظ (409 conflict، بيصير إذا الموبايل رفع تغيير
// بنفس اللحظة)، Baileys ما بيفحص الرفض وبيسجّل عندو إنو الحفظ صار. من هديك اللحظة كل حفظ جاي بينبني على نسخة غلط من جهات
// الاتصال: السيرفر بيقبلو، بس الموبايل ما بيطبّقو. هيك غيث كان «محفوظ» عالسيرفر وما بيبيّن عالموبايل.
// وكمان الأرقام كانت بطابور بالذاكرة (ومؤقّت 20 دقيقة)، فكل إعادة تشغيل للبوت كانت تضيّعها.
// الحل:
//  1) طابور واحد محفوظ بملف (data/contacts-queue.json) لكل حفظ: ما بيضيع شي إذا البوت رجع اشتغل
//  2) حفظ واحد بالمرة، وأي رفض ← منرجّع نسخة جهات الاتصال كاملة من الواتس (من الصفر) ومنعيد (لحد 3 مرات)
//  3) التأكيد: الموبايل لما يطبّق الحفظ بيرجع يرفع جهة الاتصال ومعها معرّف lid. كل رقم منضل نعيدلو لحتى الموبايل يأكّدو،
//     وكل ساعة منسحب كل جهات الاتصال من الواتس: أي رقم راسلنا ومو محفوظ (أو محفوظ «زبون» ومنعرف اسمو) بيرجع للطابور لحالو
// القاعدة بتضل: أي اسم حقيقي محفوظ ما بيتغيّر أبداً. بيتغيّر بس «زبون XXXX» لما منعرف الاسم الحقيقي
// =====================================================================================
const LID_CHECK = true;
const PROBE = ['963991795623', '963965374561', '201012379611', '963987331027', '963946444567', '963943527267'];
const QUEUE_FILE = path.join(DATA_DIR, 'contacts-queue.json');
const LIDS_BOOK_FILE = path.join(DATA_DIR, 'wa-addressbook-lid.json');
let cq = {}; for (const f of [QUEUE_FILE, QUEUE_FILE + '.prev']) { try { const o = JSON.parse(fs.readFileSync(f, 'utf8')); if (o && typeof o === 'object') { cq = o; break; } } catch {} }
let blid = readJsonSafe(LIDS_BOOK_FILE); // «مشترك:رقم» → true إذا آخر نسخة لجهة الاتصال رفعها الموبايل (معها lid)
const LOST_FILE = path.join(DATA_DIR, 'contacts-lost.json');
let lost = readJsonSafe(LOST_FILE); // «مشترك:رقم» → { n: آخر اسم كان محفوظ، b: 1 إذا البوت حطّو } — رقم اختفى من الواتس: بيرجع بنفس الاسم
const tried = {}; // الاسم يلي عم نحاول نحطّو هلق (إذا الواتس رفضو، ما بيصير «اسم إنت حاطّو»)
// سجل التغييرات بجهات الاتصال (من ردود الواتس نفسها): مين غيّر (رقم الجهاز: 0 = الموبايل) وشو (حفظ/حذف). للتشخيص
// شو عمل الموبايل بجهة الاتصال يلي حطّها البوت (من 23/11/2026 الموبايل عم يمسح كل رقم جديد بيحطّو البوت بدفتر عناوينو)
const AB_NO_FILE = path.join(DATA_DIR, 'contacts-phone-refused.json'), WA1_FILE = path.join(DATA_DIR, 'contacts-whatsapp-only.json');
let abNo = readJsonSafe(AB_NO_FILE), wa1 = {}, woRm = {}; // (24/11: «بالواتس بس» جرّبناها والموبايل مسحها كمان، فما عاد منستعملها) // abNo: الموبايل رفض يحطّو بدفترو | wa1: انحفظ «بالواتس بس» | woRm: الموبايل مسحو حتى «بالواتس بس»
let abT = null; function keepAb() { clearTimeout(abT); abT = setTimeout(() => { try { writeJsonSafe(AB_NO_FILE, abNo); writeJsonSafe(WA1_FILE, wa1); } catch {} }, 2000); }
const lastOp = new Map(); // «مشترك:رقم» → آخر تغيير { v, d, op, sp, l }
const waOnlyMode = (s) => (s?.ab?.refused || 0) >= 3; // الموبايل رفض آخر 3 (أو أكتر) ورا بعض: الجديد بينحفظ «بالواتس بس»
function phoneReact(tid, s, ph, d, v, f, live) {
  const key = tid + ':' + ph, prev = lastOp.get(key);
  if (prev && v <= prev.v) return; // قديم (السحب الكامل بيرجّع كل التاريخ): شفناه قبل
  lastOp.set(key, { v, d, op: f.op, sp: f.sp, l: f.l, ins: f.op === 'SET' && (!prev || prev.op === 'RM') ? 1 : 0 }); // ins: جهة اتصال جديدة (مو تعديل)
  if (live && d >= 0) { if (f.op === 'RM') { delete book[key]; delete blid[key]; } else if (f.n) { book[key] = f.n; blid[key] = !!f.l; } keepBook(); keepBlid(); }
  if (d !== 0 || !prev || prev.d !== -1 || prev.op !== 'SET') return; // بس ردّ الموبايل على حفظ البوت
  s.ab ||= { refused: 0, ok: 0, okV: 0 }; s.wo ||= { kept: 0, removed: 0 };
  { const vk = (prev.sp ? 'book' : 'whatsapp') + (prev.lj ? '+lid' : '') + (prev.ins ? ':new' : ':edit'), r = f.op === 'RM' ? 'deleted' : f.l ? 'saved' : 'kept'; ((s.var ||= {})[vk] ||= { saved: 0, kept: 0, deleted: 0 })[r]++; }
  if (prev.sp) {
    if (f.op === 'SET' && f.l) {
      if (prev.ins) {
        const was = refusing(s); s.ab.refused = 0; s.ab.ok++; s.ab.okV = v;
        if (was && live) { const now = Date.now(); let n = 0; for (const [k2, it] of Object.entries(cq)) if (k2.startsWith(tid + ':') && !it.s) { it.nb = now; it.u = 0; it.t = 0; n++; } keepQueue(); console.log(`[wa] tenant ${tid}: your phone is taking new contacts again — saving all ${n} waiting numbers now`); }
      }
      delete abNo[key]; keepAb();
    }
    else {
      // (2/12/2026) رقم «رجّعناه» بعد ما اختفى (lost) والموبايل رجع مسحو: هاد قرار الموبايل/صاحبو لهالرقم بالذات، مو رفض لكل جديد.
      // ما منحسبو على قفل «الموبايل ما عم ياخد جديد» (كان يوقف حفظ كل الأرقام الجديدة بسبب كم رقم)، وبعد مرتين منتركو وما منعاند
      if (prev.ins && lost[key]) { lost[key].nx = (lost[key].nx || 0) + 1; if (lost[key].nx >= 2) { delete cq[key]; keepQueue(); if (live) console.log(`[wa] tenant ${tid}: your phone deleted ${ph} again after we put it back — left out (not fighting your phone)`); } }
      else if (prev.ins) s.ab.refused++;
      abNo[key] = 1; keepAb(); if (live && (s.refLog = (s.refLog || 0) + 1) <= 200) console.error(`[wa] tenant ${tid}: your phone did not take contact ${ph} into its address book (${f.op === 'RM' ? 'deleted it' : 'kept it without saving'}) — it waits in the queue until your phone takes new contacts (WhatsApp > Settings > Privacy > Contacts > WhatsApp contacts)`); }
  } else {
    if (f.op === 'RM') { s.wo.removed++; woRm[key] = Date.now(); if ((s.woLog = (s.woLog || 0) + 1) <= 100) console.error(`[wa] tenant ${tid}: your phone DELETED the WhatsApp contact ${ph} too (v${v})`); }
    else { s.wo.kept++; delete woRm[key]; }
  }
}
async function notePatches(tid, s, sock, kids, live) {
  try {
    const pn = kids.find(c => c?.tag === 'patches'), list = (pn && Array.isArray(pn.content) ? pn.content : kids).filter(c => c?.tag === 'patch' && c.content);
    if (!list.length) return;
    const m = await import('baileys'), B = m.default && typeof m.default === 'object' ? m.default : {};
    const proto = m.proto ?? B.proto, dec = m.decodeSyncdMutations ?? B.decodeSyncdMutations; if (!proto || typeof dec !== 'function') return;
    const getKey = async (id) => (await sock.authState.keys.get('app-state-sync-key', [id]))?.[id];
    const me = Number(String(sock.user?.id || '').split(':')[1]?.split('@')[0] ?? -1);
    for (const p of list) {
      let sd; try { sd = proto.SyncdPatch.decode(Buffer.isBuffer(p.content) ? p.content : Buffer.from(Object.values(p.content))); } catch { continue; }
      const k64 = (x) => { try { return x ? Buffer.from(x).toString('base64') : ''; } catch { return ''; } };
      const v = Number(sd.version?.version || 0), d = Object.prototype.hasOwnProperty.call(sd, 'deviceIndex') ? Number(sd.deviceIndex) : -1, pk = k64(sd.keyId?.id), ex = sd.exitCode?.code ? String(sd.exitCode.code) + ' ' + (sd.exitCode.text || '') : '';
      if (d === 0 && pk && v >= (s.phoneKeyV || 0)) { s.phoneKey = pk; s.phoneKeyV = v; }
      if (!(sd.mutations || []).length) { (s.plog ||= []).push({ v, d, op: sd.externalMutations ? 'EXT' : 'NONE', ex, pk: pk.slice(0, 12) }); continue; }
      const fin = new Map(); // آخر تغيير لكل رقم بهالدفعة
      for (const mu of sd.mutations) {
        let rec = null; try { await dec([mu], { version: 0, hash: Buffer.alloc(128), indexValueMap: {} }, getKey, (x) => { rec = x; }, false); } catch {}
        const idx = rec?.index; if (!Array.isArray(idx) || idx[0] !== 'contact') continue;
        const jid = String(idx[1] || ''), ca = rec.syncAction?.value?.contactAction || {};
        const ph = /@s\.whatsapp\.net$/.test(jid) ? jid.split('@')[0].split(':')[0] : String(ca.pnJid || '').split('@')[0] || jid;
        const op = mu.operation === 1 ? 'RM' : 'SET', e = { v, d, op, ph, n: String(ca.fullName || ca.firstName || ''), l: ca.lidJid ? 1 : 0, sp: ca.saveOnPrimaryAddressbook ? 1 : 0, pk: pk.slice(0, 12), rk: k64(mu.record?.keyId?.id).slice(0, 12) };
        if (ex) e.ex = ex;
        if (/^\d{8,15}$/.test(ph)) fin.set(ph, e);
        const sk = v + ':' + ph + ':' + op; if ((s.plogSeen ||= new Set()).has(sk)) continue; s.plogSeen.add(sk);
        (s.plog ||= []).push(e);
        if (op === 'RM' && d !== me && (saved[tid + ':' + ph] || (s.recentSent || []).includes(ph)) && (s.rmLog = (s.rmLog || 0) + 1) <= 300) console.error(`[wa] tenant ${tid}: device ${d} REMOVED contact ${ph} (v${v})`);
      }
      for (const [ph, e] of fin) phoneReact(tid, s, ph, d, v, e, live);
    }
    if (s.plog?.length > 4000) s.plog.splice(0, s.plog.length - 4000);
    // البوت لازم يشفّر بنفس المفتاح يلي عم يستعملو الموبايل هلق (Baileys بياخد آخر مفتاح بالرسالة، مو الأحدث)
    const mine = String(sock.authState?.creds?.myAppStateKeyId || '');
    if (s.phoneKey && mine && s.phoneKey !== mine && !s.keySwitching) {
      s.keySwitching = true;
      try {
        const have = (await sock.authState.keys.get('app-state-sync-key', [s.phoneKey]))?.[s.phoneKey];
        if (have) { sock.authState.creds.myAppStateKeyId = s.phoneKey; await s.saveCreds?.(); console.log(`[wa] tenant ${tid}: contacts key: ours was ${mine.slice(0, 12)}, your phone uses ${s.phoneKey.slice(0, 12)} (v${s.phoneKeyV}) — switched to the phone's key`); }
        else if ((s.keyMiss = (s.keyMiss || 0) + 1) <= 3) console.error(`[wa] tenant ${tid}: your phone uses contacts key ${s.phoneKey.slice(0, 12)} that we don't have (ours ${mine.slice(0, 12)})`);
      } finally { s.keySwitching = false; }
    }
  } catch (e) { console.error('[wa] patch log', e.message); }
}
let cqT = null, blidT = null;
function keepQueue() { clearTimeout(cqT); cqT = setTimeout(() => { try { const t = JSON.stringify(cq); fs.writeFileSync(QUEUE_FILE + '.tmp', t); try { fs.copyFileSync(QUEUE_FILE, QUEUE_FILE + '.prev'); } catch {} fs.renameSync(QUEUE_FILE + '.tmp', QUEUE_FILE); } catch (e) { console.error('[wa] contacts queue file', e.message); } }, 1000); }
function keepBlid() { clearTimeout(blidT); blidT = setTimeout(() => { try { writeJsonSafe(LIDS_BOOK_FILE, blid); } catch {} }, 3000); }
function keepBook() { clearTimeout(savedT); savedT = setTimeout(() => { try { writeJsonSafe(SAVED_FILE, saved); writeJsonSafe(BOOK_FILE, book); } catch {} }, 1500); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function within(p, ms, what) { let to; const t = new Promise(r => { to = setTimeout(() => r('timeout'), ms); }); const r = await Promise.race([Promise.resolve(p).then(() => 'ok'), t]); clearTimeout(to); if (r === 'timeout') throw new Error(what + ' took too long'); }

// الأسماء الإنكليزية (أو «@abdallah») بتتحوّل لعربي قبل الحفظ (صاحب المتجر 23/11/2026)
const AR_FILE = path.join(DATA_DIR, 'ar-names.json');
const arCache = new Map(Object.entries(readJsonSafe(AR_FILE))); let arT = null;
const latinRaw = (name) => String(name || '').replace(/[@_#.\d]+/g, ' ').replace(/\s+/g, ' ').trim();
async function arName(tenantId, name) {
  const raw = latinRaw(name); if (!/[A-Za-z]{2,}/.test(raw)) return /[\p{Script=Arabic}]{2,}/u.test(raw) ? raw : '';
  if (arCache.has(raw)) return arCache.get(raw);
  let out = '';
  try {
    const { chat, resolveAI } = await import('../ai.js');
    const { text } = await chat(resolveAI(getTenant(tenantId), { prefer: 'smart' }), { system: 'إنت بتحوّل أسماء أشخاص مكتوبة بالحروف الإنكليزية لنفس الاسم بالحروف العربية (متل ما بيكتبو السوري). رجّع الاسم بالعربي بس، بلا أي كلمة تانية. إذا مو اسم شخص رجّع كلمة: لا', messages: [{ role: 'user', content: raw }], json: false, temperature: 0, maxTokens: 40 });
    const t = String(text || '').replace(/["'«»\n]/g, ' ').replace(/\s+/g, ' ').trim();
    if (/^[\p{Script=Arabic}\s]{2,40}$/u.test(t) && t !== 'لا') out = t;
  } catch (e) { console.error('[wa] arName', e.message); return ''; } // خطأ بالاتصال: ما منحفظ النتيجة، منرجع نجرّب
  arCache.set(raw, out); if (out) console.log(`[wa] name «${raw}» → «${out}»`);
  clearTimeout(arT); arT = setTimeout(() => { try { writeJsonSafe(AR_FILE, Object.fromEntries(arCache)); } catch {} }, 2000);
  return out;
}
// الاسم الحقيقي يلي لازم ينحط (أو '' إذا ما منعرفو). الإنكليزي يلي ما زبط تحويلو منعاملو متل ما منعرفو
function realFor(key) {
  const rn = String(realNames[key] || '').replace(/[‎‏]/g, '').trim(); if (!/[\p{L}]{2,}/u.test(rn)) return '';
  if (!/[A-Za-z@_]/.test(rn)) return rn.slice(0, 60);
  const raw = latinRaw(rn); return arCache.has(raw) ? arCache.get(raw) : rn;
}
function isOwnerNum(tenantId, num) {
  try { const s = sessions.get(tenantId), t = getTenant(tenantId), own = [phoneFromJid(s?.sock?.user?.id), ...String(t?.settings?.owner_numbers || '').split(/[,،\s]+/), t?.settings?.notify_number].map(x => String(x || '').replace(/\D/g, '')).filter(x => x.length >= 8); return own.some(o => o.endsWith(num.slice(-9)) || num.endsWith(o.slice(-9))); } catch { return false; }
}
const isChatNum = (tenantId, num) => { try { return !!q.get('SELECT 1 FROM contacts WHERE tenant_id = ? AND phone = ? LIMIT 1', tenantId, num); } catch { return false; } };
// شو ناقص لهالرقم؟ ok | missing (مو محفوظ) | name (محفوظ «زبون» ومنعرف اسمو) | nolid (انحفظ بس الموبايل ما أكّدو)
function verdict(tenantId, num, name, lid, chat) {
  const key = tenantId + ':' + num;
  if (!name) return 'missing';
  if (!isPh(tenantId, name) && saved[key] === name && /[A-Za-z@_]/.test(name)) { const raw = latinRaw(realNames[key] && /[A-Za-z]/.test(realNames[key]) ? realNames[key] : name); if (/[A-Za-z]{2,}/.test(raw) && (!arCache.has(raw) || arCache.get(raw))) return 'name'; } // اسم إنكليزي حطّو البوت: بيتحوّل للعربي
  if (abNo[key] && !wa1[key] && (saved[key] === name || isPh(tenantId, name))) return 'nolid'; // الموبايل ما حطّو بدفترو: لازم ينحفظ «بالواتس بس»
  if (!isPh(tenantId, name)) return LID_CHECK && chat && !lid && saved[key] === name && !wa1[key] ? 'nolid' : 'ok'; // اسم حقيقي: ما منغيّرو، بس إذا نحنا حاطّينو منتأكد إنو الموبايل أخدو
  const real = realFor(key);
  if (real && !isPh(tenantId, real)) return 'name';
  return LID_CHECK && chat && !lid && !wa1[key] ? 'nolid' : 'ok';
}
// حط الرقم بالطابور. delay: بعد قديش (مثلاً لنستنّى اسمو من الموقع). force: 1 = الاسم من مصدر موثوق، 2 = تصليح مقصود لاسم غلط
// (9/12/2026) صاحب المتجر: «رقم جديد لا انحفظ زبون ولا باسمو… حل العطل من العمق». السبب: الطابور كان بالدور حسب الوقت بس،
// فشغل جماعي (مئات الأسماء من الموقع، كروت «أنت» بكل تشغيل، الفحوصات) كان يسبق الزبون الجديد ويخليه ناطر ربع ساعة وأكتر.
// هلق في أولوية: p=0 زبون حقيقي هلق (رسالة، رمز تأكيد، اسم من الموقع لرقم أو رقمين، رقم مو محفوظ أبداً) قبل أي شغل جماعي (p=1)
const BULK = /^(bulk|restore|check:|known:)/; // reconcile = زبون حكى بآخر 3 أيام وما انحفظ: هاد زبون حقيقي، مو شغل جماعي
function enqueue(tenantId, phone, { name = '', force = 0, delay = 0, why = '' } = {}) {
  const num = String(phone || '').replace(/\D/g, ''); if (num.length < 8 || num.length > 15) return false;
  const key = tenantId + ':' + num, now = Date.now(), it = cq[key], nb = now + Math.max(0, delay), pri = BULK.test(why) ? 1 : 0;
  if (!it && !name && !force && !needsWork(tenantId, num)) return true; // محفوظ أصلاً (التأكيد من الموبايل بيتفحص بالسحب)
  if (it) {
    const changed = !!name && name !== it.n;
    if (name) it.n = name;
    if (force > (it.f || 0)) it.f = force;
    if (changed || force === 2) { it.s = 0; it.u = 0; it.t = 0; it.e = ''; it.nb = now; } // اسم جديد: منبعتو هلق
    else if (!it.s && !it.u && nb < (it.nb || 0)) it.nb = nb;
    if (!pri) { it.p = 0; if (!it.s && it.u && /^(msg|ko-code|you|name|direct|site)$/.test(why)) { it.u = 0; it.nb = Math.min(it.nb || now, now); } } // زبون رجع حكى: بيصحى من أي انتظار طويل
  } else cq[key] = { n: name || '', f: force || 0, nb, t: 0, s: 0, e: '', a: now, w: why, p: pri };
  keepQueue(); return true;
}
// الرقم بحاجة شغل؟ (من غير تأكيد الموبايل، هاد بيتفحص بالسحب)
function needsWork(tenantId, num) { return verdict(tenantId, num, bookName(tenantId, num), true, false) !== 'ok'; }
export function queueContacts(tenantId, list, whyFor) {
  let n = 0;
  for (const { phone, name } of list || []) {
    const num = String(phone || '').replace(/\D/g, ''); if (num.length < 8 || isOwnerNum(tenantId, num)) continue;
    const nm = String(name || '').trim();
    const why = whyFor || ((list || []).length > 5 ? 'bulk' : 'site');
    if (nm) { if (enqueue(tenantId, num, { name: nm, force: 1, why })) n++; }
    else if (needsWork(tenantId, num) && !cq[tenantId + ':' + num]) { if (enqueue(tenantId, num, { why })) n++; }
  }
  if (n) console.log(`[wa] tenant ${tenantId}: ${n} numbers queued to save in contacts`);
  return n;
}
// (للتوافق مع الكود القديم) أي «احفظ هالرقم» بيروح عالطابور
export async function saveContact(tenantId, phone, name, force = false, force2 = false) {
  return enqueue(tenantId, phone, { name: force || force2 ? String(name || '') : '', force: force2 ? 2 : force ? 1 : 0, why: 'direct' });
}
// كل تغيير بجهات الاتصال بيمرق من هون: إذا الواتس رفض، منرجّع النسخة كاملة من الواتس ومنعيد (لحد 3 مرات)
async function contactPatch(tid, fn, label) {
  const s = sessions.get(tid);
  for (let i = 1; i <= 3; i++) {
    if (s.stateDirty && !(await pullContacts(tid, 'before ' + label))) throw new Error('could not refresh the contacts state from WhatsApp');
    s.lastSyncErr = null;
    await within(fn(s.sock), 60_000, label);
    await sleep(300);
    if (!s.lastSyncErr) return true;
    const e = s.lastSyncErr; s.lastSyncErr = null; s.stateDirty = true;
    console.error(`[wa] tenant ${tid}: WhatsApp rejected «${label}» (${e.code} ${e.text}) — refreshing the contacts state and trying again (${i}/3)`);
    await sleep(2000 * i);
  }
  throw new Error('WhatsApp rejected it 3 times');
}
// حفظ رقم واحد من الطابور: 'sent' (انبعت، ناطر تأكيد الموبايل) | 'skip' (ما في شي لازم ينعمل) | 'wait' (مو جاهز هلق)
async function saveCore(tid, num, it) {
  const s = sessions.get(tid);
  if (!s?.sock?.addOrEditContact || s.status !== 'open') return 'wait';
  if (isOwnerNum(tid, num)) return 'skip';
  const key = tid + ':' + num, have = bookName(tid, num), force2 = it.f === 2;
  if (it.r && have && verdict(tid, num, have, !!blid[key], isChatNum(tid, num)) === 'ok') return 'skip'; // الموبايل أكّدو بالنص: ما في داعي نعيد
  let real = String(realNames[key] || (it.f ? it.n : '') || '').replace(/[‎‏]/g, '').trim();
  real = /[\p{L}]{2,}/u.test(real) ? real.slice(0, 60) : '';
  if (real && /[A-Za-z@_]/.test(real)) { const ar = await arName(tid, real); if (ar) { real = ar; realNames[key] = ar; keepNames(); } else real = ''; }
  const sameReal = (x) => !!real && (x === real || (x.startsWith(real + ' ') && /^\d{4,}$/.test(x.slice(real.length + 1))));
  let full, ownerName = false;
  const botOwned = !!have && (saved[key] === have || isPh(tid, have)); // جهة الاتصال حطّها البوت (مو إنت)
  if (have && !isPh(tid, have) && botOwned && /[A-Za-z@_]/.test(have)) { // اسم إنكليزي حطّو البوت: منحوّلو للعربي
    if (!real) { const ar = await arName(tid, realNames[key] && /[A-Za-z]/.test(realNames[key]) ? realNames[key] : have); if (ar) real = ar; }
    if (real && !sameReal(have)) full = uniqueName(tid, real, num, false);
    else if (it.r) full = have;
    else return 'skip';
  } else if (have && !isPh(tid, have)) { // اسم حقيقي محفوظ: ما بيتغيّر أبداً، إلا تصليح مقصود
    if (force2 && real && !sameReal(have)) full = uniqueName(tid, real, num, false);
    else if (it.r && saved[key] === have) full = have; // نفس الاسم، منعيد بعتو لأنو الموبايل ما أكّدو
    else return 'skip';
  } else if (have) { // «زبون XXXX»
    if (real) full = sameReal(have) ? have : uniqueName(tid, real, num, false);
    else if (it.r) full = have;
    else return 'skip';
  } else if (lost[key]?.n && (lost[key].nx || 0) >= 2) return 'skip'; // الموبايل مسحو مرتين بعد ما رجّعناه: ما منعاند
  else if (lost[key]?.n && !(lost[key].b && real)) { full = lost[key].n; ownerName = !lost[key].b; } // كان محفوظ واختفى: بيرجع بنفس اسمو بالظبط
  else full = real ? uniqueName(tid, real, num, false) : uniqueName(tid, prefixOf(tid) + ' ' + num.slice(-4), num, true);
  if (full === have && !it.r) return 'skip';
  const jid = num + '@s.whatsapp.net';
  const rmFirst = false;
  // معرّف lid تبع الرقم: الموبايل بيحفظ جهات الاتصال معو، فمنبعتو متلو (24/11/2026)
  let lidJid = ''; try { const l = await Promise.race([s.sock.signalRepository?.lidMapping?.getLIDForPN?.(jid), sleep(15_000).then(() => null)]); if (typeof l === 'string' && /@lid$/.test(l)) lidJid = l.replace(/:\d+@/, '@'); } catch {}
  // (الشيل والحفظ من جديد انلغى: الموبايل عم يمسح كل جديد، والشيل بس بيزيد المسح)
  tried[key] = full;
  const ca = { fullName: full, firstName: full.split(' ')[0], saveOnPrimaryAddressbook: true }; if (lidJid) ca.lidJid = lidJid;
  try { await contactPatch(tid, (sock) => sock.addOrEditContact(jid, ca), 'save ' + num); }
  finally { delete tried[key]; }
  lastOp.set(key, { v: s.lastPatchV || 0, d: -1, op: 'SET', sp: 1, l: 0, lj: lidJid ? 1 : 0, ins: !have || rmFirst ? 1 : 0 });
  if (ownerName) delete saved[key]; else saved[key] = full; // اسم إنت حاطّو (رجّعناه): ما بيصير «تبع البوت»، فما منشيلو ولا منغيّرو أبداً
  book[key] = full; blid[key] = false; keepBook(); keepBlid();
  (s.recentSent ||= []).push(num); if (s.recentSent.length > 120) s.recentSent.shift();
  console.log(`[wa] tenant ${tid}: contact ${num} ${have ? `«${have}» → ` : 'new → '}«${full}»${lidJid ? ' [with lid]' : ' [no lid known]'}${it.r ? ' (again: your phone had not confirmed it)' : ''}`);
  return 'sent';
}
// قديش منستنّى تأكيد الموبايل قبل ما نعيد: 10 دقايق، وبعدين 20، 40… (لحد ساعتين) — الموبايل ممكن يكون مسكّر
const confirmWait = (it) => Math.min(2 * 3600_000, 10 * 60_000 * 2 ** Math.max(0, (it.t || 1) - 1));
function judge(tid, k, it, v, now) {
  if (v === 'ok') { delete cq[k]; return 'ok'; }
  if (v === 'nolid' && (it.t || 0) >= 4) {
    it.s = 0; it.u = (it.u || 0) + 1; it.t = 0; it.r = 1; it.nb = now + (it.u >= 3 ? 7 : 1) * 24 * 3600_000;
    console.error(`[wa] tenant ${tid}: contact ${k.slice(String(tid).length + 1)} sent 4 times but your phone has not confirmed it — trying again ${it.u >= 3 ? 'next week' : 'tomorrow'}`);
    return 'unconfirmed';
  }
  it.s = 0; it.r = v === 'name' ? 0 : 1; it.nb = now; return v;
}
// تأكيد مباشر (كل دقيقة): من الأحداث يلي بتوصل من الواتس لما الموبايل يرفع جهة الاتصال
function verifyLive(tid) {
  const pre = tid + ':', now = Date.now(); let ch = 0;
  for (const [k, it] of Object.entries(cq)) { if (!k.startsWith(pre) || !it.s || now - it.s < confirmWait(it)) continue; judge(tid, k, it, verdict(tid, k.slice(pre.length), book[k] || '', !!blid[k], isChatNum(tid, k.slice(pre.length))), now); ch++; }
  if (ch) keepQueue();
}
// سحب كل جهات الاتصال من الواتس (من الصفر): بيصلّح نسخة البوت، وبيتأكد إنو كل رقم محفوظ فعلاً
async function pullContacts(tid, why) { return heavy('contacts pull (' + why + ')', () => pullContactsRun(tid, why)); }
async function pullContactsRun(tid, why) {
  const s = sessions.get(tid); if (!s?.sock?.resyncAppState || s.status !== 'open') return false;
  s.pullTry = Date.now(); s.pulling = true;
  const cap = new Map(); let lidOnly = 0;
  const h = (list) => { for (const c of list || []) { const id = String(c?.id || ''); if (/@lid$/.test(id) && !c?.phoneNumber) { lidOnly++; continue; } const pn = /@s\.whatsapp\.net$/.test(id) ? id : String(c?.phoneNumber || ''); const num = pn.split('@')[0].split(':')[0].replace(/\D/g, ''); if (num.length >= 8) cap.set(num, { n: String(c?.name || '').trim(), l: !!c?.lid }); } };
  s.sock.ev.on('contacts.upsert', h);
  try {
    const keys = s.sock.authState.keys, tx = typeof keys.transaction === 'function' ? (w) => keys.transaction(w, s.sock.authState.creds?.me?.id || 'resync-app-state') : (w) => w();
    await within(tx(async () => { await keys.set({ 'app-state-sync-version': { critical_unblock_low: null } }); await s.sock.resyncAppState(['critical_unblock_low'], true); }), 150_000, 'contacts sync');
    // Baileys بيبعت جهات الاتصال دفعة وحدة بس يخلص أي شغل تاني عم يصير بنفس اللحظة (لحد 30 ثانية): منستنّاها
    const busy = () => { try { return typeof s.sock.ev.isBuffering === 'function' && s.sock.ev.isBuffering(); } catch { return false; } };
    for (let i = 0; i < 160 && (cap.size === 0 || busy()); i++) await sleep(250);
    await sleep(1000);
  } catch (e) { console.error(`[wa] tenant ${tid}: pulling contacts from WhatsApp failed (${e.message})`); return false; }
  finally { s.sock.ev.off('contacts.upsert', h); s.pulling = false; }
  const pre = tid + ':', now = Date.now(), n0 = Object.keys(book).filter(k => k.startsWith(pre)).length;
  if (cap.size < 20 && n0 > 100) { console.error(`[wa] tenant ${tid}: pull got only ${cap.size} contacts (have ${n0}) — ignored`); return false; }
  // نقص كبير فجأة (أكتر من 1% أو 50 رقم): ما منصدّقو إلا إذا تكرّر بالسحب الجاي، لحتى ما نكتب فوق اسم محفوظ عندك
  const goneKeys = Object.keys(book).filter(k => k.startsWith(pre) && !cap.get(k.slice(pre.length))?.n);
  if (goneKeys.length > Math.max(50, n0 * 0.01)) {
    const pv = s.bigDrop;
    if (!pv || Math.abs(pv.size - cap.size) > Math.max(20, cap.size * 0.002)) { s.bigDrop = { size: cap.size }; s.pullTry = Date.now() - 50_000; console.error(`[wa] tenant ${tid}: pull is missing ${goneKeys.length} contacts we had (${cap.size} of ${n0}) — pulling again before trusting it`); return false; }
    console.log(`[wa] tenant ${tid}: ${goneKeys.length} contacts are really gone from WhatsApp (seen twice)`);
  }
  s.bigDrop = null;
  // دفتر البوت = يلي فعلاً عالواتس
  let gone = 0;
  const goneList = [];
  for (const k of goneKeys) { if (book[k]) { lost[k] = { n: book[k], b: saved[k] === book[k] || tried[k] === book[k] || isPh(tid, book[k]) ? 1 : 0 }; if (goneList.length < 40) goneList.push({ ph: k.slice(pre.length), ...lost[k] }); } delete book[k]; delete saved[k]; delete blid[k]; gone++; }
  let withLid = 0, phs = 0;
  for (const [num, r] of cap) { if (!r.n) continue; book[pre + num] = r.n; blid[pre + num] = r.l; if (r.l) withLid++; if (isPh(tid, r.n)) phs++; if (lost[pre + num]) delete lost[pre + num]; }
  writeJsonSafe(LOST_FILE, lost);
  writeJsonSafe(BOOK_FILE, book); writeJsonSafe(SAVED_FILE, saved); keepBlid();
  try { fs.writeFileSync(bookFlag(tid), new Date().toISOString()); } catch {}
  s.stateDirty = false; s.lastPull = Date.now(); lastPullAt.set(tid, s.lastPull); s.sentSince = 0; s.pullOk = true;
  // 1) يلي انبعتو: اتأكّدو؟
  const chats = new Set(); try { for (const r of q.all('SELECT DISTINCT phone FROM contacts WHERE tenant_id = ? AND phone IS NOT NULL', tid)) { const d = String(r.phone).replace(/\D/g, ''); if (d.length >= 8) chats.add(d); } } catch {}
  const c = { ok: 0, missing: 0, name: 0, nolid: 0, unconfirmed: 0 }, add = { missing: 0, name: 0, nolid: 0 };
  for (const [k, it] of Object.entries(cq)) {
    if (!k.startsWith(pre)) continue;
    if (!it.s && it.u) { const num = k.slice(pre.length), r = cap.get(num); if (verdict(tid, num, r?.n || '', !!r?.l, chats.has(num)) === 'ok') { delete cq[k]; c.ok++; } continue; } // ناطر لبكرا بس الموبايل أكّدو
    if (!it.s || now - it.s < confirmWait(it) - 2 * 60_000) continue;
    const num = k.slice(pre.length), r = cap.get(num); c[judge(tid, k, it, verdict(tid, num, r?.n || '', !!r?.l, chats.has(num)), now)]++;
  }
  // 2) كل رقم راسلنا لازم يكون محفوظ (بالاسم الصح، ومأكّد من الموبايل)
  if (hasService(tid, 'contacts_new')) for (const num of chats) {
    const k = pre + num; if (cq[k] || isOwnerNum(tid, num)) continue;
    const r = cap.get(num), v = verdict(tid, num, r?.n || '', !!r?.l, true); if (v === 'ok') continue;
    cq[k] = { n: '', f: 0, nb: now, t: 0, s: 0, e: '', a: now, w: 'check:' + v, r: v === 'nolid' ? 1 : 0 }; add[v]++;
  }
  if (hasService(tid, 'contacts_new')) for (const k of Object.keys(realNames)) {
    if (!k.startsWith(pre) || cq[k]) continue; const num = k.slice(pre.length); if (num.length < 8 || num.length > 15 || chats.has(num) || isOwnerNum(tid, num) || !realFor(k)) continue;
    const r = cap.get(num), v = verdict(tid, num, r?.n || '', !!r?.l, false); if (v === 'ok') continue;
    cq[k] = { n: '', f: 0, nb: now, t: 0, s: 0, e: '', a: now, w: 'known:' + v, r: 0 }; add[v] = (add[v] || 0) + 1;
  }
  // 3) أي اسم إنكليزي حطّو البوت (حتى لو مو رقم محادثة): بيتحوّل للعربي
  if (contactsOn(tid)) for (const k of Object.keys(saved)) {
    if (!k.startsWith(pre) || cq[k] || saved[k] !== book[k] || !/[A-Za-z@_]/.test(book[k] || '')) continue; const num = k.slice(pre.length);
    if (verdict(tid, num, book[k], !!blid[k], false) !== 'name') continue;
    cq[k] = { n: '', f: 0, nb: now, t: 0, s: 0, e: '', a: now, w: 'latin', r: 0 }; add.name++;
  }
  keepQueue();
  const probe = {}; for (const n of PROBE) probe[n] = cap.get(n) || null;
  s.lastPullInfo = { at: new Date().toISOString(), why, records: cap.size, lidOnly, withLid, placeholders: phs, gone, goneList, lost: Object.keys(lost).filter(k => k.startsWith(pre)).length, chats: chats.size, checked: c, queued: add, queue: Object.keys(cq).filter(k => k.startsWith(pre)).length, probe };
  try { fs.writeFileSync(path.join(DATA_DIR, 'contacts-audit.json'), JSON.stringify(s.lastPullInfo, null, 1)); } catch {}
  console.log(`[wa] tenant ${tid}: contacts pulled from WhatsApp (${why}): ${cap.size} saved (${withLid} confirmed by your phone); checked ${JSON.stringify(c)}; queued ${JSON.stringify(add)}`);
  return true;
}
// الحفظ الجديد أول شي، وإعادة الإرسال (لرقم انحفظ بس الموبايل ما أكّدو) وحدة كل 10 ثواني بس، لحتى ما نضغط عالواتس
// الموبايل عم يمسح كل رقم جديد (إعداد «جهات اتصال واتساب» مسكّر عليه): ما منبعت غير رقم جديد واحد كل نص ساعة لنعرف إذا انفتح،
// والباقي بيستنّى بالطابور. التعديل على رقم موجود بدفتر الموبايل بيضل ماشي عادي
// (2/12/2026) صاحب المتجر: «شبك بطيء؟»: رقم بعت رسالة هلق (أو من الموقع/الاسم) ما بيستنى أبداً، حتى لو الموبايل رفض كم رقم قبل. القفل بس على الدفعات القديمة
const LIVE_WHY = /^(msg|you|name|ko-code|reconcile|direct|id-confirmed)$/;
const refusing = (s) => (s?.ab?.refused || 0) >= 3; // (2/12) بيرجع صفر مع كل تشغيل: الرفض القديم كان وقت المفتاح الخربان
const isInsert = (k) => !(book[k] && blid[k]); // مو موجود (مأكّد) بدفتر الموبايل
function nextDue(tid, now, allowR) {
  const pre = tid + ':', s = sessions.get(tid), gate = refusing(s), probeOk = !gate || now - (s?.probeAt || 0) > 30 * 60_000;
  let best = null, bt = Infinity, bestR = null, btR = Infinity;
  // أولوية: (1) زبون حقيقي هلق ومو محفوظ أو بدو اسم، (2) باقي الشغل. وجوّا كل وحدة: الأقدم أول
  let hot = null, ht = Infinity;
  for (const k in cq) { if (!k.startsWith(pre)) continue; const it = cq[k]; if (it.s || (it.nb || 0) > now) continue; if (!(it.p || BULK.test(it.w || '')) && !it.r && (it.nb || 0) < ht) { hot = k; ht = it.nb || 0; } }
  if (hot) return hot;
  for (const k in cq) { if (!k.startsWith(pre)) continue; const it = cq[k]; if (it.s) continue; const nb = it.nb || 0; if (nb > now) continue; /* (2/12/2026) القفل انشال: أرقام زباين الموقع (list) علقت وراه (547/492/578/026/753). كل رقم إلو مهلتو لحالو بس */ if (it.r) { if (nb < btR) { bestR = k; btR = nb; } } else if (nb < bt) { best = k; bt = nb; } }
  const k = best || (allowR ? bestR : null);
  if (k && gate && isInsert(k)) { s.probeAt = now; console.log(`[wa] tenant ${tid}: your phone is not taking new contacts — trying one (${k.slice(pre.length)}) to see if it does now`); }
  return k;
}
async function processKey(tid, k) {
  const it = cq[k], num = k.slice(String(tid).length + 1), s = sessions.get(tid), now = Date.now(); let last = 'error';
  if (it.r) s.lastResend = now;
  try {
    const r = await saveCore(tid, num, it); last = r;
    if (r === 'skip') delete cq[k];
    else if (r === 'wait') it.nb = now + 60_000;
    else if (r === 'later') it.nb = now + 6 * 3600_000;
    else { it.s = Date.now(); it.t = (it.t || 0) + 1; it.e = ''; it.r = 0; s.sentSince = (s.sentSince || 0) + 1; s.lastSent = Date.now(); }
  } catch (e) {
    it.t = (it.t || 0) + 1; it.e = String(e?.message || e).slice(0, 140); it.s = 0;
    it.nb = now + Math.min(6 * 3600_000, 30_000 * 2 ** Math.min(it.t, 9));
    console.error(`[wa] tenant ${tid}: contact ${num} not saved yet (try ${it.t}): ${it.e}`);
    if (/AppStateKey|not present/i.test(it.e)) fixOwnKey(tid, 'save failed').catch(() => {});
  }
  keepQueue(); return last;
}
// العامل: كل 3 ثواني حفظ واحد (لكل المشتركين بالدور)، وسحب كامل عند الحاجة
let cwBusy = false, cwTurn = 0;
async function contactsTick() {
  if (frozen() || !isActive()) return;
  const list = [...sessions.entries()]; if (!list.length) return;
  const now = Date.now();
  for (let j = 0; j < list.length; j++) {
    const [tid, s] = list[(cwTurn + j) % list.length];
    if (s.status !== 'open' || !s.sock?.addOrEditContact || !contactsOn(tid)) continue;
    if (!hasService(tid, 'contacts_new') && !hasService(tid, 'contacts_old')) continue;
    if (!s.openAt) s.openAt = now;
    if (now - s.openAt < 25_000) continue; // اتصال جديد: منستنّى يهدى
    const needPull = !s.lastPull || s.stateDirty || now - s.lastPull > 60 * 60_000 || (s.sentSince > 0 && now - (s.lastSent || 0) > 15 * 60_000 && now - s.lastPull > 15 * 60_000);
    if (needPull && now - (s.pullTry || 0) > 60_000) { cwTurn = (cwTurn + j + 1) % list.length; await pullContacts(tid, s.stateDirty ? 'after a rejection' : !s.lastPull ? 'start' : s.sentSince ? 'check after saving' : 'hourly check'); return; }
    if (!bookReady(tid) && !s.pullOk) continue; // ما منعرف شو محفوظ لهلق: ما منلمس شي
    if (now - (s.verAt || 0) > 60_000) { s.verAt = now; verifyLive(tid); }
    let k = nextDue(tid, now, now - (s.lastResend || 0) > 10_000); if (!k) continue;
    cwTurn = (cwTurn + j + 1) % list.length;
    // (9/12) الأرقام يلي ما بدها شي (skip) ما عادت تاكل دور 3 ثواني كل وحدة: منكمّل عليها بنفس الدورة (لحد ثانيتين)، والحفظ الحقيقي بيضل واحد كل 3 ثواني
    const t0 = Date.now();
    for (let n = 0; k && n < 40; n++) { const r = await processKey(tid, k); if (r !== 'skip' || Date.now() - t0 > 2000) break; k = nextDue(tid, Date.now(), false); }
    return;
  }
}
setInterval(() => { if (cwBusy) return; cwBusy = true; contactsTick().catch(e => console.error('[wa] contacts worker', e.message)).finally(() => { cwBusy = false; }); }, 3000).unref();

// ===== (2/12/2026) صاحب المتجر: «في أرقام ما حفظتها من 30 الشهر 11» =====
// شبكة أمان: كل رقم بعت رسالة (من نسخة المحادثات + جدول الزباين) من وقت معيّن، ومو محفوظ أو محفوظ «زبون» ومنعرف اسمو،
// بيرجع للطابور هلق، وأي انتظار طويل عليه (بكرا/الأسبوع الجاي) بينلغى. مرة عند التشغيل من 30/11، وبعدين كل 30 دقيقة لآخر 3 أيام
async function reconcileRecent(tid, sinceSec, why) {
  const s = sessions.get(tid); if (!s?.sock || s.status !== 'open' || !bookReady(tid) || !contactsOn(tid) || !hasService(tid, 'contacts_new')) return -1;
  const jids = new Set();
  try { for (const r of M.inboundSince(tid, sinceSec)) jids.add(r.jid); } catch (e) { console.error('[wa] reconcile mirror', e.message); }
  try { for (const r of q.all('SELECT jid, phone FROM contacts WHERE tenant_id = ? AND last_at >= ?', tid, sinceSec)) jids.add(r.phone ? r.phone + '@s.whatsapp.net' : r.jid); } catch (e) { console.error('[wa] reconcile db', e.message); }
  let queued = 0, woke = 0, lidLeft = 0, ok = 0; const now = Date.now();
  for (const jid of jids) {
    let num = '';
    if (/@s\.whatsapp\.net$/.test(jid)) num = phoneFromJid(jid);
    else if (/@lid$/.test(jid)) { const pn = await lidToPn(s.sock.signalRepository?.lidMapping, jid); if (pn) num = phoneFromJid(pn); else { rememberLid(tid, jid); lidLeft++; continue; } }
    num = String(num || '').replace(/\D/g, ''); if (num.length < 8 || isOwnerNum(tid, num)) continue;
    const k = tid + ':' + num, it = cq[k];
    if (it) { if ((it.nb || 0) > now + 60_000 && !it.s) { it.nb = now; it.u = 0; it.t = 0; woke++; } continue; }
    if (needsWork(tid, num)) { if (enqueue(tid, num, { why: 'reconcile' })) queued++; } else ok++;
  }
  if (woke) keepQueue();
  console.log(`[wa] tenant ${tid}: safety net (${why}): ${jids.size} chats since ${new Date(sinceSec * 1000).toISOString().slice(0, 16)} — ${ok} already saved, ${queued} queued now, ${woke} waiting ones woken up, ${lidLeft} hidden numbers (will be matched)`);
  return queued + woke;
}
const RECON_FLAG = path.join(DATA_DIR, 'contacts-reconcile-2026-11-30.done');
setInterval(async () => {
  try {
    const s = sessions.get(KO_TENANT); if (!s || s.status !== 'open' || !s.openAt || Date.now() - s.openAt < 90_000 || !isActive()) return;
    if (!fs.existsSync(RECON_FLAG)) { const r = await reconcileRecent(KO_TENANT, Date.UTC(2026, 10, 29, 21, 0) / 1000, 'since 30/11'); if (r >= 0) fs.writeFileSync(RECON_FLAG, new Date().toISOString()); s.reconAt = Date.now(); return; }
    if (Date.now() - (s.reconAt || 0) > 30 * 60_000) { s.reconAt = Date.now(); await reconcileRecent(KO_TENANT, Math.floor(Date.now() / 1000) - 3 * 86400, 'every 30 min'); }
  } catch (e) { console.error('[wa] reconcile', e.message); }
}, 60_000).unref?.();

// (11/12/2026) صاحب المتجر: «ناس بتسجّل بالموقع وبتضل "زبون" حتى بعد ما تكتب اسمها». شبكة أمان من العمق: ما منعتمد بس على إنو الموقع يبعت الاسم
// (كان في طرق تسجيل ما بتبعتو، وأي إرسال وقت إعادة تشغيل البوت كان يضيع). كل 10 دقايق منسحب من الموقع أسماء الحسابات الجديدة (آخر 3 أيام)،
// وأي رقم منها مو محفوظ أو محفوظ «زبون XXXX» بيتسمّى بأولوية زبون حقيقي
async function pullSiteNames(why) {
  const tid = KO_TENANT, s = sessions.get(tid);
  if (!s || s.status !== 'open' || !isActive() || !hasService(tid, 'contacts_new')) return;
  try {
    const { botSignAcctRecent } = await import('../otp.js'); const g = botSignAcctRecent(); let j = null;
    for (const h of ['https://ko-sport.pages.dev', 'https://ko-sport.online']) {
      try { const r = await fetch(`${h}/api/acct/recent-names?ts=${g.ts}&sig=${encodeURIComponent(g.sig)}`, { signal: AbortSignal.timeout(20_000) }); if (r.ok) { j = await r.json(); break; } } catch {}
    }
    if (!j || !Array.isArray(j.list)) { console.error(`[ko-contacts] could not pull recent names from the site (${why})`); return; }
    const { intl } = await import('../notify.js'); // الموقع بيحفظ 09xxxxxxxx، والبوت 9639xxxxxxxx
    j.list = j.list.map((x) => ({ ...x, phone: intl(x.phone || '') })).filter((x) => x.phone);
    const need = j.list.filter((x) => {
      const num = String(x.phone || '').replace(/\D/g, ''), nm = String(x.name || '').replace(/\s+/g, ' ').trim().slice(0, 40), have = String(bookName(tid, num) || '').trim();
      if (!nm || cq[tid + ':' + num]) return false; // بالدور أصلاً: إلو توقيتو وإعاداتو (ما منصحّيه كل 10 دقايق)
      if (x.fix) return have !== nm; // اسم أكّدو صاحب المتجر من الهوية ولسا مو بالدفتر
      return !have || isPh(tid, have); // مو محفوظ أو لسا «زبون XXXX» (الاسم الحقيقي المحفوظ ما بيتغيّر)
    });
    const n = need.length ? siteNames(tid, need, 'site') : 0;
    if (n || why === 'start') console.log(`[ko-contacts] safety net (${why}): ${j.list.length} recent site accounts, ${need.length} needed a name → ${n} queued`);
  } catch (e) { console.error('[ko-contacts] pull', e.message); }
}
setTimeout(() => pullSiteNames('start').catch(() => {}), 120_000).unref?.();
setInterval(() => pullSiteNames('every 10 min').catch(() => {}), 10 * 60_000).unref?.();
// (14/12/2026) ما بيشتغل مرتين بنفس الوقت، ولا أكتر من مرة كل دقيقة؛ وفحص الأسماء بالرسائل صار «من وين وقفنا» وعلى دفعات
// مع استراحة للحلقة الرئيسية كل 100 رسالة (قبل كان يقرا كل الرسائل من أول يوم، كل 10 دقايق، بضربة وحدة)
const qakBusy = new Map();
const NAMESCAN_FILE = path.join(DATA_DIR, 'ko-namescan.json');
let nameScan = {}; try { nameScan = JSON.parse(fs.readFileSync(NAMESCAN_FILE, 'utf8')) || {}; } catch {}
let histScanned = false;
function queueAllKnown(tenantId) {
  const b = qakBusy.get(tenantId); if (b && (b.run || Date.now() - b.at < 60_000)) return;
  const st = { run: true, at: Date.now() }; qakBusy.set(tenantId, st);
  heavy('save all known numbers', () => queueAllKnownRun(tenantId)).catch((e) => console.error('[wa] queue contacts', e.message)).finally(() => { st.run = false; st.at = Date.now(); });
}
async function queueAllKnownRun(tenantId) {
  const wantNew = hasService(tenantId, 'contacts_new'), wantOld = hasService(tenantId, 'contacts_old');
  if (!wantNew && !wantOld) return;
  resolveLids(tenantId).catch(() => {});
  if (!bookReady(tenantId)) { const s = sessions.get(tenantId); if (s) s.lastPull = 0; lastPullAt.delete(tenantId); return; } // ما وصل دفتر العناوين: العامل بيسحبو
  if (Number(tenantId) === KO_TENANT) {
    // 1) الأسماء من الطلبات ومن يلي كتبو الزبون بالمحادثات («اسمي…»، «معك…») — بس الرسائل الجديدة من آخر مرة
    let found = 0, n = 0;
    for (const o of q.all("SELECT c.phone, o.customer_name n FROM orders o JOIN contacts c ON c.id = o.contact_id WHERE o.tenant_id = ? AND o.customer_name IS NOT NULL AND o.customer_name != ''", tenantId)) {
      const key = tenantId + ':' + String(o.phone || '').replace(/\D/g, ''); if (o.phone && !realNames[key] && /[\p{L}]{2,}/u.test(o.n) && validName(String(o.n).split(' - ')[0].trim())) { realNames[key] = String(o.n).trim().slice(0, 60); found++; }
    }
    const k0 = String(tenantId);
    for (const m of q.all("SELECT m.id, c.phone, m.body FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE m.tenant_id = ? AND m.id > ? AND m.direction = 'in' AND c.phone IS NOT NULL ORDER BY m.id LIMIT 3000", tenantId, Number(nameScan[k0]) || 0)) {
      if (/اسمي|إسمي|معك |معاك |الاسم/.test(m.body || '')) { const nm = nameFromText(m.body), key = tenantId + ':' + String(m.phone || '').replace(/\D/g, ''); if (nm && !realNames[key]) { realNames[key] = nm; found++; } }
      if (learnName(tenantId, String(m.phone).replace(/\D/g, ''), m.body)) found++;
      nameScan[k0] = m.id;
      if (++n % 100 === 0) await yieldNow();
    }
    if (n) { try { fs.writeFileSync(NAMESCAN_FILE, JSON.stringify(nameScan)); } catch {} }
    if (!histScanned) { // نصوص المحادثات القديمة (من مزامنة الواتس): مرة وحدة بس لكل تشغيل
      histScanned = true;
      for (const [k, arr] of Object.entries(histTexts)) { if (!k.startsWith(tenantId + ':')) continue; const ph = k.slice(String(tenantId).length + 1); for (const t of arr) { if (learnName(tenantId, ph, t)) found++; if (++n % 100 === 0) await yieldNow(); } }
    }
    if (found) { try { fs.writeFileSync(NAMES_FILE, JSON.stringify(realNames)); } catch {} console.log(`[wa] tenant ${tenantId}: found ${found} real names in chats/orders`); }
  }
  await yieldNow();
  // 2) كل الأرقام يلي بحاجة شغل: بالاسم الحقيقي إذا منعرفو، وغير هيك «زبون XXXX»
  const list = (wantNew ? q.all('SELECT phone FROM contacts WHERE tenant_id = ? AND phone IS NOT NULL', tenantId).map(c => ({ phone: c.phone })) : [])
    .concat(wantOld ? (backupNums[tenantId] || []).filter(p => isOld(tenantId, p)).map(p => ({ phone: p })) : []);
  queueContacts(tenantId, list);
}

export async function send(tenantId, jid, { text, image, audio, document, fileName, mimetype }) {
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') throw new Error('واتساب مو مربوط حالياً');
  // document: ملف (متل PDF برنامج التمرين من موقع KO SPORT)، بينبعت كملف بينزل عند الزبون
  const content = document ? { document: mediaSource(document), mimetype: mimetype || 'application/pdf', fileName: fileName || 'file.pdf', caption: text || undefined }
    : audio ? { audio: mediaSource(audio), mimetype: 'audio/ogg; codecs=opus', ptt: true } : image ? { image: mediaSource(image), caption: text || undefined } : { text };
  try {
    const r = await s.sock.sendMessage(jid, content);
    return { id: r?.key?.id };
  } catch (e) {
    if ((image || audio || document) && text) { // إذا الصورة أو الصوت أو الملف فشل، منبعت النص لحاله
      const r = await s.sock.sendMessage(jid, { text });
      return { id: r?.key?.id };
    }
    throw e;
  }
}

// رسالة فيها زر «نسخ الكود» (cta_copy). مو رسمي على الرقم العادي، فبتنبعت بس للتجربة أو إذا انفعّلت
// زر «📋 نسخ الكود» (رسالة native flow). (1/12/2026) صاحب المتجر: «بدي رسالة فيها زر نسخ الكود إجباري، جرّبها وصلّحها».
// واتساب صار يرفض الشكل القديم (<biz><interactive/></biz> بلا خصائص: خطأ 479 وصح واحد). الشكل يلي عم يوصل (whatsmeow PR #1235، آب 2026):
// <biz actual_actors="2" host_storage="2" privacy_mode_ts> فيه <interactive type=native_flow v=1><native_flow v=9 name=mixed/></interactive>
// و<quality_control decision_id=<20 بايت عشوائية> source_type=third_party><decision_source value=df/></quality_control>.
// بيرجّع: 'ok' (واتساب قبلها)، 'rejected' (واتساب رجّع خطأ خلال ثواني)، أو false (ما انبعتت)
export async function sendCopyButton(tenantId, jid, text, code, label = '📋 نسخ الكود') {
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') return false;
  const m = await import('baileys'), d = m.default && typeof m.default === 'object' ? m.default : m;
  const gen = m.generateWAMessageFromContent ?? d.generateWAMessageFromContent;
  if (typeof gen !== 'function') return false;
  const { randomBytes } = await import('node:crypto');
  // (1/12/2026) صاحب المتجر: «زر نسخ الكود كان شغّال قبل ساعتين»: رجعنا الشكل القديم بالضبط (viewOnceMessage + biz بسيط)،
  // يلي كان شغّال لحد 18:45 UTC. التبديل يومها (abf670e) كان غلط: الكود ما وصل لأن البوت كان أطرش (التراكم، شوف offline_batch)، مو بسبب الزر
  const content = { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage: {
    body: { text }, footer: { text: 'KO SPORT' },
    nativeFlowMessage: { buttons: [{ name: 'cta_copy', buttonParamsJson: JSON.stringify({ display_text: label, id: String(code), copy_code: String(code) }) }], messageParamsJson: '' },
  } } } };
  const msg = gen(jid, content, { userJid: s.sock.user?.id });
  const id = msg.key.id;
  // منسمع لرد واتساب على هالرسالة: إذا رجّع خطأ (status 0 = ERROR) منعرف إنها ما رح توصل
  let verdict = null, why = '';
  const onUpd = (ups) => { for (const u of ups || []) if (u.key?.id === id && u.update && u.update.status != null) { if (u.update.status === 0) { verdict = 'rejected'; why = (u.update.messageStubParameters || []).join(','); } else if (!verdict) verdict = 'ok'; } };
  s.sock.ev.on('messages.update', onUpd);
  try {
    await s.sock.relayMessage(jid, msg.message, { messageId: id, additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }] });
    for (let i = 0; i < 16 && !verdict; i++) await new Promise(r => setTimeout(r, 250)); // لحد 4 ثواني
  } finally { s.sock.ev.off('messages.update', onUpd); }
  console.log(`[copy-btn] ${jid.split('@')[0]}: ${verdict || 'no answer (counted as ok)'}${why ? ' error ' + why : ''}`);
  return verdict === 'rejected' ? 'rejected' : 'ok';
}

// (1/12/2026) صاحب المتجر: «بمجرد وصول الرسالة عالواتس بيتأكّد»: منراقب إيصال التوصيل (صحّين) لرسالة الكود.
// أول إيصال من جهاز الزبون = الرسالة وصلت لموبايل صاحب الرقم. الموقع بيسأل عنو (/api/otp/ko-delivered) وبيعمل الحساب
const delivWatch = new Map();   // id الرسالة → { phone, at }
const delivByPhone = new Map(); // الرقم → { at, ok }
const delivSocks = new WeakSet();
const NOT_DELIV = new Set(['sender', 'retry', 'server-error', 'inactive', 'peer_msg', 'hist_sync', 'enc_rekey_retry', 'read-self', 'played-self']);
function delivHit(id, how) {
  const w = delivWatch.get(id); if (!w) return;
  delivWatch.delete(id);
  const p = delivByPhone.get(w.phone); if (p && !p.ok) p.ok = Date.now();
  console.log(`[ko-deliv] ${w.phone} delivered (${how}) after ${Math.round((Date.now() - w.at) / 1000)}s`);
}
setInterval(() => { const n = Date.now(); for (const [k, v] of delivWatch) if (n - v.at > 30 * 60_000) delivWatch.delete(k); for (const [k, v] of delivByPhone) if (n - v.at > 30 * 60_000) delivByPhone.delete(k); }, 5 * 60_000).unref?.();
export function watchDelivery(tenantId, id, phone) {
  const s = sessions.get(tenantId);
  if (!s?.sock || !id) return false;
  delivWatch.set(id, { phone, at: Date.now() }); delivByPhone.set(phone, { at: Date.now(), ok: 0 });
  if (!delivSocks.has(s.sock)) {
    delivSocks.add(s.sock);
    s.sock.ev.on('messages.update', (ups) => { for (const u of ups || []) { const st = u.update?.status; if (typeof st === 'number' && st >= 2 && u.key?.id) delivHit(u.key.id, 'status ' + st); } });
    s.sock.ws.on('frame', (fr) => {
      try {
        if (fr.tag !== 'receipt') return;
        const t = fr.attrs?.type || 'delivery'; if (NOT_DELIV.has(t)) return;
        const ids = [fr.attrs?.id];
        if (Array.isArray(fr.content)) for (const c of fr.content) if (c.tag === 'list' && Array.isArray(c.content)) for (const it of c.content) if (it.attrs?.id) ids.push(it.attrs.id);
        for (const id of ids) if (id) delivHit(id, 'receipt ' + t);
      } catch {}
    });
  }
  return true;
}
export function deliveredAt(phone) { const p = delivByPhone.get(phone); return p && p.ok ? p.ok : 0; }

// (1/12/2026) فحص توصيل عميق (مرة وحدة): صاحب المتجر «ما وصل، طلع من عندي بصح واحد، حلّها من العمق».
// منبعت لرقمو كذا شكل رسالة (نص، زر بالشكل القديم يلي كان يوصل لـ 30/11، الشكل الجديد، …) ومنسجّل رد واتساب الخام لكل وحدة:
// ack السيرفر (وإذا فيو error أو phash)، وإيصالات جهاز المستلم (delivery/read/retry/error) لدقيقتين. النتيجة بالسجل [dprobe]
export async function deliveryProbe(tenantId, phone) {
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') return 'not open';
  const sock = s.sock, pn = `${phone}@s.whatsapp.net`, L = (...a) => console.log('[dprobe]', ...a);
  const m = await import('baileys'), d = m.default && typeof m.default === 'object' ? m.default : m;
  const gen = m.generateWAMessageFromContent ?? d.generateWAMessageFromContent;
  const { randomBytes } = await import('node:crypto');
  try { L('me', JSON.stringify({ id: sock.user?.id, lid: sock.user?.lid, platform: sock.authState?.creds?.platform, business: !!sock.authState?.creds?.me?.verifiedName || undefined, serverProps: sock.serverProps })); } catch (e) { L('me err', e.message); }
  let lid = null; try { lid = await sock.signalRepository?.lidMapping?.getLIDForPN?.(pn); } catch {}
  let on = null; try { on = await sock.onWhatsApp(pn); } catch (e) { on = 'err ' + e.message; }
  L('target', phone, 'lid', lid, 'onWhatsApp', JSON.stringify(on));
  try { const tcj = lid || pn, tc = await sock.authState.keys.get('tctoken', [tcj]); const e = tc?.[tcj]; L('tctoken for', tcj, e ? `token ${e.token?.length || 0}B ts ${e.timestamp || '-'} sent ${e.senderTimestamp || '-'}` : 'none'); } catch (e) { L('tctoken err', e.message); }
  try { const devs = await sock.getUSyncDevices?.([pn], true, false); L('devices', JSON.stringify((devs || []).map(x => x.jid))); } catch (e) { L('devices err', e.message); }
  const ids = new Map(); // id → اسم التجربة
  const seen = new Map(); // id → [أحداث]
  const note = (id, ev) => { if (!ids.has(id)) return; if (!seen.has(id)) seen.set(id, []); seen.get(id).push(ev); L(ids.get(id), ev); };
  const onFrame = (fr) => {
    try {
      if (fr.tag !== 'ack' && fr.tag !== 'receipt') return;
      const a = fr.attrs || {}, list = [a.id];
      if (Array.isArray(fr.content)) for (const c of fr.content) if (c.tag === 'list' && Array.isArray(c.content)) for (const it of c.content) if (it.attrs?.id) list.push(it.attrs.id);
      for (const id of list) note(id, `${fr.tag}${a.class ? '.' + a.class : ''}${a.type ? ' type=' + a.type : ''}${a.error ? ' ERROR=' + a.error : ''}${a.phash ? ' phash=' + a.phash : ''}${a.from ? ' from=' + a.from : ''}${a.participant ? ' part=' + a.participant : ''}`);
    } catch {}
  };
  const onUpd = (ups) => { for (const u of ups || []) if (ids.has(u.key?.id) && u.update?.status != null) note(u.key.id, `status=${u.update.status}${u.update.messageStubParameters ? ' ' + u.update.messageStubParameters.join(',') : ''}`); };
  sock.ws.on('frame', onFrame); sock.ev.on('messages.update', onUpd);
  const biz0 = [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }];
  const biz1 = () => [{ tag: 'biz', attrs: { actual_actors: '2', host_storage: '2', privacy_mode_ts: String(Math.floor(Date.now() / 1000)) }, content: [
    { tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] },
    { tag: 'quality_control', attrs: { decision_id: randomBytes(20).toString('hex'), source_type: 'third_party' }, content: [{ tag: 'decision_source', attrs: { value: 'df' } }] }] }];
  const im = (n) => ({ body: { text: `🧪 تجربة ${n} (فحص زر النسخ، تجاهلها)` }, footer: { text: 'KO SPORT' }, nativeFlowMessage: { buttons: [{ name: 'cta_copy', buttonParamsJson: JSON.stringify({ display_text: '📋 نسخ', id: '123456', copy_code: '123456' }) }], messageParamsJson: '' } });
  const relay = async (name, jid, content, nodes) => {
    const msg = gen(jid, content, { userJid: sock.user?.id }); ids.set(msg.key.id, name);
    try { await sock.relayMessage(jid, msg.message, { messageId: msg.key.id, ...(nodes ? { additionalNodes: nodes } : {}) }); L(name, 'sent', msg.key.id, 'to', jid); } catch (e) { L(name, 'send error', e.message); }
  };
  const tests = [
    async () => { const r = await sock.sendMessage(pn, { text: '🧪 تجربة 1: نص عادي (فحص، تجاهلها)' }); ids.set(r.key.id, 'T1 text'); L('T1 text', 'sent', r.key.id); },
    () => relay('T2 old-shape', pn, { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage: im(2) } } }, biz0),
    () => relay('T3 new-shape', pn, { interactiveMessage: im(3) }, biz1()),
    () => relay('T4 new+secret', pn, { messageContextInfo: { messageSecret: randomBytes(32) }, interactiveMessage: im(4) }, biz1()),
    () => relay('T5 old+secret+bot', pn, { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2, messageSecret: randomBytes(32) }, interactiveMessage: im(5) } } }, [...biz0, { tag: 'bot', attrs: { biz_bot: '1' } }]),
    () => relay('T6 no-nodes', pn, { interactiveMessage: im(6) }, null),
  ];
  if (lid) tests.push(() => relay('T7 new-shape→lid', lid, { interactiveMessage: im(7) }, biz1()));
  for (const t of tests) { try { await t(); } catch (e) { L('test error', e.message); } await new Promise(r => setTimeout(r, 4000)); }
  await new Promise(r => setTimeout(r, 120_000));
  sock.ws.off('frame', onFrame); sock.ev.off('messages.update', onUpd);
  for (const [id, name] of ids) L('SUMMARY', name, '→', (seen.get(id) || ['nothing']).join(' | '));
  return 'done';
}

export async function typing(tenantId, jid) {
  const s = sessions.get(tenantId);
  if (s?.status !== 'open') return;
  try { await s.sock.presenceSubscribe(jid); await s.sock.sendPresenceUpdate('composing', jid); } catch {}
}

export async function logout(tenantId) {
  const s = sessions.get(tenantId);
  if (s) {
    s.stopped = true;
    try { if (s.status === 'open') await s.sock.logout(); else s.sock?.end(undefined); } catch {}
  }
  sessions.delete(tenantId);
  fs.rmSync(authDir(tenantId), { recursive: true, force: true });
  q.run('UPDATE tenants SET wa_phone = NULL WHERE id = ?', tenantId);
  emit(tenantId, 'wa', status(tenantId));
}

export const openCount = () => [...sessions.values()].filter(s => s.status === 'open').length;
export function stop(tenantId) {
  const s = sessions.get(tenantId);
  if (s) { s.stopped = true; try { s.sock?.end(undefined); } catch {} }
  sessions.delete(tenantId);
}

// عند تشغيل السيرفر: إعادة وصل كل الأرقام المربوطة سابقاً
export async function bootAll() {
  const rows = q.all("SELECT id FROM tenants WHERE wa_provider = 'qr' AND status = 'active'");
  let n = 0;
  for (const { id } of rows) {
    if (!hasAuth(id)) continue;
    n++;
    start(id).catch(e => console.error(`[wa] boot tenant ${id}:`, e.message));
    await new Promise(r => setTimeout(r, 1500)); // ما منفتح كل الأرقام بنفس اللحظة
  }
  if (n) console.log(`[wa] reconnecting ${n} WhatsApp session(s)`);
}

// ===== حفظ الأرقام كمنتج للمشتركين =====
// أرقام هالمشترك: قديش انحفظ، قديش ناطر بالطابور، قديش رقم قديم وصل من الربط
export function contactsStats(tenantId) {
  const pre = tenantId + ':'; let savedN = 0;
  for (const k in saved) if (k.startsWith(pre)) savedN++;
  return { saved: savedN, pending: contactsOn(tenantId) ? Object.entries(cq).filter(([k, it]) => k.startsWith(pre) && !it.u).length : 0, history: (backupNums[tenantId] || []).length, book_ready: bookReady(tenantId), hidden_unknown: (histLids[tenantId] || []).length };
}
// أرقام من النسخة الاحتياطية (انفكّت على جهاز الزبون وإجت الأرقام بس): منضيفها للقديمة ومنحطها بالطابور
export function importNumbers(tenantId, nums) {
  const map = new Map();
  for (const x of nums || []) {
    const [n, t] = Array.isArray(x) ? x : [x, 0];
    const p = String(n || '').replace(/\D/g, ''); if (p.length < 9 || p.length > 15) continue;
    map.set(p, t); if (t) seen(tenantId, p, t);
  }
  const list = [...map.keys()].map(p => ({ phone: p }));
  rememberBackup(tenantId, list);
  const open = sessions.get(tenantId)?.status === 'open';
  const queued = open && bookReady(tenantId) && hasService(tenantId, 'contacts_old') ? queueContacts(tenantId, list.filter(x => isOld(tenantId, x.phone))) : 0;
  return { found: list.length, queued, waiting: !open };
}
// «احفظ الأرقام القديمة هلق» (بعد ما يشترك، بدون ما يستنى الدورة الجاية)
export function queueHistoryNow(tenantId) { queueAllKnown(tenantId); return contactsStats(tenantId); }

// ===== إعدادات حساب الواتساب نفسو (من الجهاز المربوط): الاسم، النبذة، الصورة، الخصوصية، معلومات البزنس =====
function liveSock(tenantId) {
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') throw new Error('واتساب مو مربوط هلّق. اربطو أول.');
  return s.sock;
}
const selfJid = sock => String(sock.user?.id || '').replace(/:\d+@/, '@');
const PRIVACY = {
  last: ['updateLastSeenPrivacy', ['all', 'contacts', 'contact_blacklist', 'none']],
  online: ['updateOnlinePrivacy', ['all', 'match_last_seen']],
  profile: ['updateProfilePicturePrivacy', ['all', 'contacts', 'contact_blacklist', 'none']],
  status: ['updateStatusPrivacy', ['all', 'contacts', 'contact_blacklist', 'none']],
  readreceipts: ['updateReadReceiptsPrivacy', ['all', 'none']],
  groupadd: ['updateGroupsAddPrivacy', ['all', 'contacts', 'contact_blacklist']],
  calladd: ['updateCallPrivacy', ['all', 'known']]
};
export async function waProfile(tenantId) {
  const sock = liveSock(tenantId), jid = selfJid(sock);
  const [privacy, st, picture, biz] = await Promise.all([
    sock.fetchPrivacySettings(true).catch(() => ({})),
    sock.fetchStatus(jid).catch(() => null),
    sock.profilePictureUrl(jid, 'image').catch(() => null),
    sock.getBusinessProfile(jid).catch(() => null)
  ]);
  const about = st?.[0]?.status?.status ?? (typeof st?.[0]?.status === 'string' ? st[0].status : '');
  return {
    phone: jid.split('@')[0], name: sock.user?.name || sock.authState?.creds?.me?.name || '', about: about || '', picture: picture || null,
    privacy: Object.fromEntries(Object.keys(PRIVACY).map(k => [k, privacy?.[k] ?? null])),
    business: biz ? { description: biz.description || '', address: biz.address || '', email: biz.email || '', website: biz.website?.[0] || '', category: biz.category || '' } : null
  };
}
export async function waUpdate(tenantId, b = {}) {
  const sock = liveSock(tenantId), jid = selfJid(sock);
  if (typeof b.name === 'string' && b.name.trim()) await sock.updateProfileName(b.name.trim().slice(0, 25));
  if (typeof b.about === 'string') await sock.updateProfileStatus(b.about.slice(0, 139));
  if (b.remove_picture) await sock.removeProfilePicture(jid);
  else if (typeof b.picture === 'string' && b.picture.startsWith('data:image/')) await sock.updateProfilePicture(jid, Buffer.from(b.picture.split(',')[1] || '', 'base64'));
  for (const [k, v] of Object.entries(b.privacy || {})) {
    const p = PRIVACY[k]; if (!p || !p[1].includes(v)) continue;
    await sock[p[0]](v);
  }
  if (b.business && typeof sock.updateBussinesProfile === 'function') {
    const x = b.business, args = {};
    for (const f of ['description', 'address', 'email']) if (typeof x[f] === 'string') args[f] = x[f].slice(0, 500);
    if (typeof x.website === 'string') args.websites = x.website.trim() ? [x.website.trim().slice(0, 200)] : [];
    await sock.updateBussinesProfile(args);
  }
  return waProfile(tenantId);
}

// ===== نسخة واتساب ويب =====
// @lid → رقم (إذا عرفناه)، حتى ما تنقسم محادثة الشخص لاتنين
const lidCache = new Map();
// (1/12/2026) ربط @lid برقم ممكن يعلق (مخزن مفاتيح واتساب مقفول بعد عطل 405): كل طلب إلو مهلة، وإذا علق منكمّل بلا رقم بدل ما تعلق كل الرسائل
const LID_MS = 2500;
async function lidToPn(map, lid, ms = LID_MS) {
  if (!map?.getPNForLID || !lid) return '';
  let t; const pn = await Promise.race([Promise.resolve().then(() => map.getPNForLID(lid)).catch(() => ''), new Promise(r => { t = setTimeout(() => r(''), ms); })]);
  clearTimeout(t);
  return pn && /@s\.whatsapp\.net$/.test(pn) ? pn : '';
}
async function mirrorResolver(tenantId, sock, items) {
  const pnOf = v => { const x = String(v || ''); return /@s\.whatsapp\.net$/.test(x) ? x.replace(/:\d+@/, '@') : ''; };
  const note = (lid, pn) => { lid = String(lid || ''); pn = pnOf(pn); if (/@lid$/.test(lid) && pn) lidCache.set(tenantId + ':' + lid, pn); };
  const lids = new Set();
  for (const x of items || []) {
    const k = x?.key;
    if (k) { note(k.remoteJid, k.remoteJidAlt || k.senderPn); note(k.participant, k.participantAlt || k.participantPn); for (const v of [k.remoteJid, k.participant]) if (/@lid$/.test(v || '')) lids.add(v); }
    if (x?.id) { note(x.id, x.pnJid || x.phoneNumber); note(x.lidJid || x.lid, x.id); if (/@lid$/.test(x.id)) lids.add(x.id); }
  }
  const map = sock.signalRepository?.lidMapping;
  for (const lid of lids) {
    if (lidCache.has(tenantId + ':' + lid) || !map?.getPNForLID) continue;
    note(lid, await lidToPn(map, lid));
  }
  return jid => { jid = String(jid || ''); return /@lid$/.test(jid) ? (lidCache.get(tenantId + ':' + jid) || jid) : jid.replace(/:\d+@/, '@'); };
}
// تنزيل صورة/فيديو/صوت/ملف من رسالة محفوظة (بيحفظها بمجلد uploads باسم ما بينحزر)
export async function mirrorMedia(tenantId, jid, id) {
  const r = M.rawMessage(tenantId, jid, id);
  if (!r) throw new Error('ما في وسائط بهالرسالة');
  const crypto = await import('node:crypto');
  const extOf = mime => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'application/pdf': 'pdf' })[String(mime || '').split(';')[0].trim()] || (r.type === 'voice' ? 'ogg' : r.type === 'image' ? 'jpg' : r.type === 'video' || r.type === 'gif' ? 'mp4' : r.type === 'sticker' ? 'webp' : 'bin');
  const name = `${tenantId}-wa-${crypto.createHash('sha256').update(tenantId + '|' + jid + '|' + id + '|' + (process.env.SESSION_SECRET || 'kf')).digest('hex').slice(0, 24)}.${extOf(r.meta?.mime)}`;
  const file = path.join(DATA_DIR, 'uploads', name);
  if (fs.existsSync(file)) return '/uploads/' + name;
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') throw new Error('واتساب مو مربوط هلّق، فما فينا ننزّل الملف');
  const { downloadMediaMessage } = await lib();
  const buf = await downloadMediaMessage(r.msg, 'buffer', {}, { logger: silent, reuploadRequest: s.sock.updateMediaMessage });
  if (!buf?.length) throw new Error('ما قدرنا ننزّل الملف (يمكن انمسح من موبايل صاحبو)');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  return '/uploads/' + name;
}
export async function mirrorSend(tenantId, jid, { text, image }) {
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') throw new Error('واتساب مو مربوط هلّق');
  if (image) return s.sock.sendMessage(jid, { image: Buffer.from(String(image).split(',')[1] || '', 'base64'), caption: text || undefined });
  return s.sock.sendMessage(jid, { text });
}
export async function mirrorRead(tenantId, jid) {
  M.markRead(tenantId, jid);
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') return;
  const last = M.messages(tenantId, jid, { limit: 1 }).filter(m => !m.from_me);
  if (last.length) s.sock.readMessages([{ remoteJid: jid, id: last[0].id, fromMe: false, ...(jid.endsWith('@g.us') && last[0].sender ? { participant: last[0].sender } : {}) }]).catch(() => {});
}

// ===== أول مرة شفنا كل رقم (لتمييز القديم عن الجديد) =====
const FIRST_FILE = path.join(DATA_DIR, 'wa-first-seen.json');
let firstSeen = {}; try { firstSeen = JSON.parse(fs.readFileSync(FIRST_FILE, 'utf8')); } catch {}
let firstT = null;
function seen(tenantId, phone, ts) {
  phone = String(phone || '').replace(/\D/g, ''); ts = Number(ts) || 0;
  if (ts > 1e12) ts = Math.floor(ts / 1000);
  if (phone.length < 8 || ts < 1e9) return;
  const m = firstSeen[tenantId] ||= {};
  if (m[phone] && m[phone] <= ts) return;
  m[phone] = ts;
  clearTimeout(firstT); firstT = setTimeout(() => { try { fs.writeFileSync(FIRST_FILE, JSON.stringify(firstSeen)); } catch {} }, 5000);
}
// الرقم «قديم» إذا في محادثة معو قبل وقت تفعيل «الأرقام القديمة». يلي ما منعرف تاريخو ما بينحسب قديم
function isOld(tenantId, phone) {
  const cut = oldCutoff(tenantId);
  if (cut === Infinity) return true;
  const t = firstSeen[tenantId]?.[String(phone || '').replace(/\D/g, '')];
  return !!t && t < cut;
}
export const isOldNumber = isOld;

// أرقام النسخة الاحتياطية (المصدر الوحيد للأرقام القديمة)
const BACKUP_FILE = path.join(DATA_DIR, 'wa-backup-numbers.json');
let backupNums = {}; try { backupNums = JSON.parse(fs.readFileSync(BACKUP_FILE, 'utf8')); } catch {}
function rememberBackup(tenantId, list) {
  const set = new Set(backupNums[tenantId] || []);
  for (const x of list || []) set.add(String(x.phone));
  backupNums[tenantId] = [...set];
  try { fs.writeFileSync(BACKUP_FILE, JSON.stringify(backupNums)); } catch (e) { console.error('[wa] backup numbers', e.message); }
}

// ===== حالة واتساب (ستوري): بتبيّن لجهات اتصالك (أحدث 3000 زبون ورقم محفوظ) =====
export async function postStatus(tenantId, { image, caption }) {
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') throw new Error('واتساب مو مربوط هلّق');
  const set = new Set();
  for (const r of q.all('SELECT phone FROM contacts WHERE tenant_id = ? AND phone IS NOT NULL ORDER BY last_at DESC LIMIT 3000', tenantId)) { const d = String(r.phone).replace(/\D/g, ''); if (d.length >= 9) set.add(d + '@s.whatsapp.net'); }
  for (const k of Object.keys(book)) { if (set.size >= 3000) break; if (k.startsWith(tenantId + ':')) set.add(k.slice(String(tenantId).length + 1) + '@s.whatsapp.net'); }
  const me = String(s.sock.user?.id || '').replace(/:\d+@/, '@'); if (me) set.add(me);
  await s.sock.sendMessage('status@broadcast', { image, caption }, { statusJidList: [...set], broadcast: true });
  return set.size;
}

// الجهاز صار هوي الشغّال (الكمبيوتر وقف): رسائل «سجّل بالواتساب» يلي وصلت وهوي ساكت، منأكّدها ومنرد عليها هلق
export async function flushKoLater() { /* ملغى: ما منرد على رسائل قديمة */ }
// (1/12/2026) هل الرقم عليه واتساب؟ true/false، أو null إذا ما قدرنا نعرف (البوت مو متصل أو واتساب ما رد خلال 5 ثواني)
export async function hasWhatsApp(tenantId, phone, ms = 5000) {
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') return null;
  let t; const on = await Promise.race([Promise.resolve().then(() => s.sock.onWhatsApp(`${phone}@s.whatsapp.net`)).catch(() => null), new Promise(r => { t = setTimeout(() => r(null), ms); })]);
  clearTimeout(t);
  const rec = Array.isArray(on) ? on[0] : null;
  return rec ? !!rec.exists : Array.isArray(on) ? false : null;
}
// (1/12/2026) فحص لمرة وحدة: رسالة لرقم معيّن ما وصلت — هل الرقم عالواتس؟ ومنعيد الإرسال لمعرّفو الصحيح ومنسجّل الوصول
export async function probeSend(tenantId, phone, text) {
  const s = sessions.get(tenantId);
  if (!s?.sock || s.status !== 'open') return 'not open';
  const sock = s.sock, pn = `${phone}@s.whatsapp.net`;
  let on = null; try { on = await sock.onWhatsApp(pn); } catch (e) { on = 'err ' + e.message; }
  console.log(`[probe] ${phone} onWhatsApp: ${JSON.stringify(on)}`);
  const rec = Array.isArray(on) ? on[0] : null;
  if (!rec?.exists) return 'not on whatsapp';
  let lid = null; try { lid = await sock.signalRepository?.lidMapping?.getLIDForPN?.(rec.jid || pn); } catch {}
  const to = lid || rec.jid || pn;
  try { await sock.assertSessions?.([to], true); } catch (e) { console.log('[probe] assertSessions', e.message); }
  const r = await sock.sendMessage(to, { text }).catch(e => ({ err: e.message }));
  const id = r?.key?.id;
  console.log(`[probe] ${phone} sent to ${to}: ${id || r?.err}`);
  if (id) sock.ev.on('messages.update', (ups) => { for (const u of ups) if (u.key?.id === id) console.log(`[probe] ${phone} status ${u.update?.status}`); });
  return id ? 'sent ' + to : 'fail';
}
