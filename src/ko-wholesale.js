// (2/12/2026) صاحب المتجر: «بدي رفع الصور من مجلد تضل شغّالة حتى لو سكّرت المتصفح أو التطبيق».
// اللوحة بترفع الصور بس، وكل منتج جملة بينحفظ ومعو job. هون السيرفر (دايماً شغّال) بيدق /api/wholesale/work بالموقع كل 20 ثانية،
// وطالما في شغل بيكمّل صورة ورا صورة: الموقع بيقرا المعلومات (Gemini) وبيعدّل الصورة بالسكربت وبيحفظها. الطلب موقّع بمفتاح البوت
import { isActive } from './failover.js';
const SITE = 'https://ko-sport.pages.dev';
let busy = false, errLog = 0, waitUntil = 0;
async function tick() {
  if (busy || !isActive() || Date.now() < waitUntil) return; busy = true;
  try {
    const { botSignWork } = await import('./otp.js');
    for (let i = 0; i < 300; i++) {
      const r = await fetch(SITE + '/api/wholesale/work', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(botSignWork()), signal: AbortSignal.timeout(300_000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { if (errLog++ < 20) console.error(`[ws-work] site answered ${r.status} ${JSON.stringify(j).slice(0, 160)}`); break; }
      if (j.did) console.log(`[ws-work] ${String(j.name || j.did).slice(0, 60)}${j.err ? ' — ' + String(j.err).slice(0, 160) : ''} (left ${j.left})`);
      if (j.pause) { waitUntil = Date.now() + Math.min(600, +j.pause || 60) * 1000; break; } // رصيد خلص أو حد مؤقت: منرتاح شوي
      if (!j.left || j.busy || !j.did) break;
    }
  } catch (e) { if (errLog++ < 20) console.error('[ws-work]', e.message); }
  finally { busy = false; }
}
setInterval(() => { tick(); }, 20_000).unref?.();
