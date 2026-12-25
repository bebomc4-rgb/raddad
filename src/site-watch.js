// (25/12/2026) مراقبة موقع KO SPORT من سيرفر المجيب (شغّال 24 ساعة): إذا الموقع وقف، صاحب المتجر بيعرف خلال دقايق.
// - كل دقيقتين منفتح /sw.js و /ar (مهلة 15 ثانية، وبلا كاش). التنين لازم يردّو 200 ومحتواهن صح.
// - 3 فحوص فاشلة ورا بعض (4–6 دقايق) ← رسالة واتساب «🔴 الموقع واقف من الساعة …»، وتذكير كل نص ساعة، ولما يرجع «🟢 رجع الموقع».
//   الرفع العادي (دقيقة أو تنتين) ما بيوصل لـ 3 فحوص، فما بيبعت شي.
// - إذا النت مقطوع عند السيرفر نفسو (ولا غوغل ولا GitHub عم يردّو) ما منحسبها على الموقع.
// - الحالة محفوظة بالـ DB (site_watch): إعادة تشغيل البوت بنص التوقف ما بتكرّر الرسالة ولا بتنسّيها.
// - إذا الواتساب مو متصل وقت الإرسال، الرسالة بتضل ناطرة وبتنبعت أول ما يتصل.
// - آخر نتيجة بتبيّن بـ /api/whoami (site)، بلا أي معلومة خاصة.
import { getSetting, setSetting } from './db.js';
import { isActive } from './failover.js';

const SITE = (process.env.KO_WATCH_SITE || 'https://ko-sport.online').replace(/\/+$/, '');
const NET = (process.env.KO_WATCH_NET || 'https://www.google.com/generate_204,https://api.github.com/zen').split(',');
const EVERY = Number(process.env.KO_WATCH_EVERY) || 120_000;
const LIMIT = 15_000, NEED = 3, REMIND = 30 * 60_000;
const LASTS = EVERY * (NEED - 1) * 0.75; // أقل مدة توقف قبل أول رسالة (3 دقايق): إعادة تشغيل البوت ما بتقرّب الفحوص من بعض

// ===== الكلام =====
// ساعة دمشق (UTC+3 طول السنة)
export const clock = t => { const d = new Date(t + 3 * 3600_000), h = d.getUTCHours(); return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`; };
const count = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
export function span(ms) {
  const m = Math.max(1, Math.round(ms / 60_000)), h = Math.floor(m / 60), r = m % 60;
  const mm = count(r, 'دقيقة', 'دقيقتين', 'دقايق', 'دقيقة');
  return !h ? mm : count(h, 'ساعة', 'ساعتين', 'ساعات', 'ساعة') + (r ? ' و' + mm : '');
}

// ===== القرار (بلا نت ولا واتساب، فبينفحص لحالو) =====
// s: { fails, first, down, told, back }  ·  first: أول فحص فاشل، down: إيمت بلّش التوقف، told: آخر رسالة انبعتت عنو، back: إيمت رجع (والرسالة لسا ما انبعتت)
// بيرجّع { s, msg }: إذا في msg لازم تنبعت، وبعدها sent() بيسجّل إنها انبعتت
export function step(prev, ok, now) {
  const s = { fails: 0, first: 0, down: 0, told: 0, back: 0, why: '', ...prev };
  if (ok) {
    if (s.down && !s.back) s.back = now;
    s.fails = 0; s.first = 0; if (!s.down) s.why = '';
  } else {
    if (s.back) Object.assign(s, { down: 0, told: 0, back: 0 }); // توقف جديد قبل ما تنبعت رسالة الرجعة: منبلّش من جديد
    s.fails++; s.first ||= now;
    if (s.fails >= NEED && now - s.first >= LASTS && !s.down) s.down = s.first;
  }
  let msg = '';
  if (s.back) msg = `🟢 رجع الموقع، ضل واقف ${span(s.back - s.down)} (من ${clock(s.down)} لـ ${clock(s.back)}).`;
  else if (s.down && !s.told) msg = `🔴 الموقع واقف من الساعة ${clock(s.down)}${s.why ? ` (${s.why})` : ''}.\nرح خبّرك أول ما يرجع.`;
  else if (s.down && now - s.told >= REMIND) msg = `🔴 الموقع لسا واقف من الساعة ${clock(s.down)}، صرلو ${span(now - s.down)}${s.why ? ` (${s.why})` : ''}.\nإذا ما رجع لحالو، اكتب لـ Claude: «الموقع واقف، شوفو».`;
  return { s, msg };
}
export const sent = (s, now) => (s.back ? { ...s, down: 0, told: 0, back: 0, why: '' } : { ...s, told: now });

// ===== الفحص =====
const PAGES = [['/sw.js', /ko-v\d+/], ['/ar', /<html/i]];
async function open(path, want) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${SITE}${path}?x=${t0}`, { headers: { 'cache-control': 'no-cache', pragma: 'no-cache', 'user-agent': 'KO-SPORT-watch/1.0 (K FAST AI)' }, signal: AbortSignal.timeout(LIMIT) });
    const body = await r.text(), ms = Date.now() - t0;
    if (r.headers.get('cf-mitigated')) return { ok: true, ms, note: 'challenge' }; // حماية Cloudflare سألت السيرفر «إنت إنسان؟»: يعني الموقع شغّال، ونحنا الممنوعين
    if (r.status !== 200) return { ok: false, ms, why: `عم يرد خطأ ${r.status}`, code: r.status };
    if (!want.test(body)) return { ok: false, ms, why: 'الصفحة عم تطلع فاضية أو غلط', code: 200 };
    return { ok: true, ms, ver: (body.match(/ko-v(\d+)/) || [])[1] || '' };
  } catch (e) { return { ok: false, ms: Date.now() - t0, why: e.name === 'TimeoutError' ? 'ما عم يرد' : 'ما عم يفتح', code: e.cause?.code || e.name }; }
}
export async function look() {
  const [sw, ar] = await Promise.all(PAGES.map(([p, re]) => open(p, re)));
  const bad = [ar, sw].find(x => !x.ok);
  return { ok: !bad, why: bad?.why || '', code: bad?.code || '', ver: sw.ver || '', ms: Math.max(sw.ms, ar.ms), note: sw.note || ar.note || '' };
}
// في نت عند السيرفر نفسو؟ (أي موقع كبير مو على Cloudflare بيكفي)
const online = () => Promise.any(NET.map(u => fetch(u, { method: 'GET', headers: { 'user-agent': 'K-FAST-AI' }, signal: AbortSignal.timeout(10_000) }))).then(() => true, () => false);

// ===== الرسالة: لصاحب المتجر (نفس طريقة hetzner-watch: notifyOwner تبع متجر KO) =====
async function tell(text) {
  const [{ getTenant }, { notifyOwner }, N, W] = await Promise.all([import('./tenants.js'), import('./agent.js'), import('./notify.js'), import('./whatsapp/index.js')]);
  const t = getTenant(Number(process.env.KO_TENANT_ID || 1));
  if (!t || W.status(t)?.status !== 'open') return false; // الواتساب مو متصل هلق: منعيد بالفحص الجاي
  await notifyOwner(t, text);
  // رقم صاحب المتجر الشخصي لازم توصلو أكيد، حتى لو رقم الإشعارات بالإعدادات فاضي أو غيرو
  if (N.intl(t.settings.notify_number) !== N.intl(N.adminPhone())) await N.notifyAdmin(text);
  return true;
}

let last = null, busy = false, loud = 0;
export const siteWatchInfo = () => last;
export async function siteCheck({ see = look, net = online, say = tell, now = Date.now } = {}) {
  if (busy) return last; busy = true;
  try {
    const at = now(), r = await see();
    if (!r.ok && !(await net())) { last = { ...(last || {}), at, net: false }; console.log('[site-watch] this server has no internet, not counted'); return last; }
    const was = getSetting('site_watch', null) || {};
    let { s, msg } = step({ ...was, why: r.ok ? was.why || '' : r.why }, r.ok, at);
    if (msg && (await say(msg).catch(e => { console.error('[site-watch] send', e.message); return false; }))) { s = sent(s, now()); console.log('[site-watch] owner told:', msg.split('\n')[0]); }
    if (JSON.stringify(s) !== JSON.stringify(was)) setSetting('site_watch', s);
    if (!r.ok) console.log(`[site-watch] ${new Date(at).toISOString()} FAIL ${s.fails} ${r.code} ${r.ms}ms`);
    else if (at - loud > 6 * 3600_000 || was.fails) { loud = at; console.log(`[site-watch] ${new Date(at).toISOString()} ok v${r.ver} ${r.ms}ms${r.note ? ' ' + r.note : ''}`); }
    last = { ok: r.ok, at, ver: r.ver, ms: r.ms, fails: s.fails, ...(s.down ? { down: s.down } : {}), ...(r.note ? { note: r.note } : {}) };
    return last;
  } catch (e) { console.error('[site-watch]', e.message); return last; }
  finally { busy = false; }
}

if (!process.env.KO_WATCH_OFF) {
  const run = () => { if (isActive()) siteCheck().catch(() => {}); };
  setTimeout(run, 20_000).unref?.();
  setInterval(run, EVERY).unref?.();
}
