// (1/12/2026) اعتذار لمرة وحدة: يلي حاولو يسجّلو/يدخلو بموقع KO SPORT وقت عطل الواتساب العالمي (خطأ 405) وما وصلن كود
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';
import { q } from './db.js';
import { sendFromPlatform, intl } from './notify.js';
import { isActive } from './failover.js';

const FLAG = path.join(DATA_DIR, 'ko-apology-2026-12-01.done');
const FROM = Date.UTC(2026, 11, 1, 0, 0) / 1000;
const TEXT = 'مرحبا 👋 معك المساعد الآلي (بوت) تبع متجر KO SPORT 🤖\n' +
  'آسفين كتير 🙏 اليوم كان في عطل عالمي بالواتساب وقّف السيرفر لكم ساعة، فما وصلك كود التأكيد لما حاولت تسجّل أو تدخل لحسابك.\n' +
  'هلق انحلّت المشكلة ✅ ارجع سجّل من هون وبيوصلك الكود فوراً:\nhttps://ko-sport.online';

function phones() {
  const bad = new Set(), ok = new Set();
  for (const f of ['server.log.1', 'server.log']) {
    let t = ''; try { t = fs.readFileSync(path.join(DATA_DIR, f), 'utf8'); } catch { continue; }
    for (const l of t.split('\n')) {
      let m = l.match(/\[ko-otp\] code to (\d{9,15}) (NOT sent|with copy button|as text)/);
      if (m) { (m[2] === 'NOT sent' ? bad : ok).add(m[1]); continue; }
      m = l.match(/\[ko-otp\] number confirmed for code \S+ (\d{9,15})/); if (m) ok.add(m[1]);
    }
  }
  try {
    for (const r of q.all("SELECT c.phone FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE m.direction = 'in' AND m.created_at >= ? AND m.body LIKE '%KO-%' AND c.phone IS NOT NULL", FROM))
      bad.add(intl(r.phone));
  } catch (e) { console.error('[ko-apology] db', e.message); }
  for (const p of ok) bad.delete(p);
  bad.add('963998474492'); // صاحب المتجر طلبو بالاسم
  return [...bad].filter(p => p.length >= 9);
}

export function scheduleKoApology() {
  if (fs.existsSync(FLAG)) return;
  setTimeout(async () => {
    if (!isActive() || fs.existsSync(FLAG)) return;
    const list = phones();
    fs.writeFileSync(FLAG, JSON.stringify({ at: new Date().toISOString(), list }));
    console.log(`[ko-apology] sending to ${list.length} number(s)`);
    for (const p of list) {
      const ok = await sendFromPlatform(p, TEXT).catch(() => false);
      console.log(`[ko-apology] ${p}: ${ok ? 'sent' : 'NOT sent'}`);
      await new Promise(r => setTimeout(r, 5000));
    }
  }, 90_000).unref?.();
}

const FLAG2 = path.join(DATA_DIR, 'ko-apology-probe-998474492-v2.done');
export function scheduleProbe() {
  if (fs.existsSync(FLAG2)) return;
  setTimeout(async () => {
    if (fs.existsSync(FLAG2)) return;
    fs.writeFileSync(FLAG2, new Date().toISOString());
    const B = await import('./whatsapp/baileys.js');
    const r = await B.probeSend(Number(process.env.KO_TENANT_ID || 1), '963998474492', TEXT).catch(e => 'err ' + e.message);
    console.log('[probe] result', r);
  }, 60_000).unref?.();
}

// (1/12/2026) فحص توصيل زر «نسخ الكود» لرقم صاحب المتجر (مرة وحدة، بعد التشغيل بـ 75 ثانية). النتيجة بالسجل [dprobe]
const FLAG3 = path.join(DATA_DIR, 'dprobe-copybtn-2026-12-01-v1.done');
export function scheduleDeliveryProbe() {
  if (fs.existsSync(FLAG3)) return;
  setTimeout(async () => {
    if (fs.existsSync(FLAG3)) return;
    fs.writeFileSync(FLAG3, new Date().toISOString());
    const B = await import('./whatsapp/baileys.js');
    const r = await B.deliveryProbe(Number(process.env.KO_TENANT_ID || 1), '963938986875').catch(e => 'err ' + e.message);
    console.log('[dprobe] result', r);
  }, 75_000).unref?.();
}

// (1/12/2026 مسا) تجربة لمرة وحدة: كود تجريبي بزر «📋 نسخ الكود» (الشكل القديم) لرقم صاحب المتجر، بعد التشغيل بـ 60 ثانية. النتيجة بالسجل [copy-btn]
const FLAG4 = path.join(DATA_DIR, 'copybtn-test-2026-12-01-v2.done');
export function scheduleCopyBtnTest() {
  if (fs.existsSync(FLAG4)) return;
  setTimeout(async () => {
    if (fs.existsSync(FLAG4)) return;
    fs.writeFileSync(FLAG4, new Date().toISOString());
    const { sendCopyFromPlatform } = await import('./notify.js');
    const r = await sendCopyFromPlatform('963938986875', '🧪 تجربة زر النسخ\nبمتجر KO SPORT\n\n*TEST42*\n\nاكبس «📋 نسخ الكود».', 'TEST42').catch(e => 'err ' + e.message);
    console.log('[copy-btn] test result', r);
  }, 60_000).unref?.();
}

// (2/12/2026) صاحب المتجر: «فينا نستخدم مفاتيح جمني الـ 10 يلي بالعقول لتعديل الصور؟» فحص لمرة وحدة: كل عقل Gemini، هل بيقبل موديل الصور
// (طلب نصي صغير، تقريباً ببلاش). الطبقة المجانية بترجع 429 «limit: 0» فوراً. ما منسجّل المفاتيح، بس الاسم والنتيجة: [gkeys]
const FLAG5 = path.join(DATA_DIR, 'gkeys-image-tier-2026-12-02-v1.done');
export function scheduleGeminiTierProbe() {
  if (fs.existsSync(FLAG5)) return;
  setTimeout(async () => {
    if (fs.existsSync(FLAG5)) return;
    fs.writeFileSync(FLAG5, new Date().toISOString());
    try {
      const { resolveAI } = await import('./ai.js');
      const t = q.get('SELECT * FROM tenants WHERE id = ?', Number(process.env.KO_TENANT_ID || 1));
      const list = resolveAI(t).filter(p => p.kind === 'gemini' && p.key);
      const seen = new Set(); let i = 0;
      console.log(`[gkeys] ${list.length} Gemini brain(s)`);
      for (const p of list) {
        i++; if (seen.has(p.key)) { console.log(`[gkeys] #${i} ${p.name || ''}: same key as another`); continue; } seen.add(p.key);
        const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent', {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': p.key },
          body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with the word ok.' }] }], generationConfig: { responseModalities: ['TEXT'], maxOutputTokens: 5 } }),
          signal: AbortSignal.timeout(30000) }).catch(e => ({ status: 0, json: async () => ({ error: { message: e.message } }) }));
        const j = await res.json().catch(() => ({}));
        const m = String(j?.error?.message || '');
        const v = res.status === 200 ? 'PAID ✅ (image model works)' : /free_tier/i.test(m) ? 'free tier (no images)' : `${res.status} ${m.slice(0, 140)}`;
        console.log(`[gkeys] #${i} ${String(p.name || '').slice(0, 40)}: ${v}`);
      }
    } catch (e) { console.log('[gkeys] error', e.message); }
  }, 45_000).unref?.();
}
