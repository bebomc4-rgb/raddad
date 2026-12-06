// (6/12/2026) «خبّرني لما يرجع» بموقع KO SPORT: الزبون بيكبس الزر على منتج خالص، ولما صاحب المتجر يرجّعو «متوفر»
// الموقع بيبعت لهون رسالة موقّعة لكل زبون طلب (/api/otp/ko-stock ← koStock بـ otp.js ← enqueueStock).
// - الطابور محفوظ بملف (data/ko-stock-queue.json)، فما بيضيع مع إعادة التشغيل.
// - منبعت رسالة وحدة كل 8–14 ثانية (مو دفعة وحدة، مشان ما ينحظر رقم المتجر).
// - ما منبعت بالليل (من 11 بالليل لـ 9 الصبح بتوقيت دمشق): الرسائل بتستنى للصبح.
// - نفس الرسالة لنفس الرقم ما بتنبعت مرتين خلال 24 ساعة، وأكتر شي 4 رسائل «رجع توفّر» لكل رقم باليوم (الزايد بيتأجّل).
// - أي غلط هون ما بيوقّف البوت ولا بيأثّر على ردودو: كلشي جوّا try/catch.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './config.js';
import { isActive } from './failover.js';

const FILE = path.join(DATA_DIR, 'ko-stock-queue.json');
const DAY = 86400_000, PER_DAY = 4, MAX_Q = 5000, MAX_AGE = 4 * DAY;
let S = { q: [], done: {} }; // q: [{ k, n, text, at, tries, nb }]، done: { k: وقت الإرسال } (للتكرار والحد اليومي)
try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (j && Array.isArray(j.q)) S = { q: j.q, done: j.done && typeof j.done === 'object' ? j.done : {} }; } catch {}
function save() {
  try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(S)); fs.renameSync(FILE + '.tmp', FILE); }
  catch (e) { console.error('[ko-stock] save failed:', e.message); }
}
function prune() { const n = Date.now(); for (const [k, t] of Object.entries(S.done)) if (n - t > DAY) delete S.done[k]; }
const keyOf = (n, text) => n + '|' + crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
const sentToday = (n) => Object.keys(S.done).filter((k) => k.startsWith(n + '|')).length;
// ساعة دمشق (UTC+3 طول السنة)
const damHour = () => new Date(Date.now() + 3 * 3600_000).getUTCHours();
const quiet = () => { const h = damHour(); return h >= 23 || h < 9; };

export function enqueueStock(n, text) {
  try {
    prune();
    const k = keyOf(n, text);
    if (S.done[k] || S.q.some((x) => x.k === k)) return 'dup';
    if (S.q.length >= MAX_Q) return 'full';
    S.q.push({ k, n, text, at: Date.now(), tries: 0, nb: 0 });
    save();
    return 'queued';
  } catch (e) { console.error('[ko-stock] enqueue:', e.message); return 'error'; }
}
export const stockQueueInfo = () => ({ queued: S.q.length, sent24h: Object.keys(S.done).length, quiet: quiet() });

let busy = false, next = 0;
async function step() {
  if (busy || !S.q.length || Date.now() < next || !isActive() || quiet()) return;
  busy = true;
  try {
    prune();
    const now = Date.now();
    // أول رسالة جاهزة (مو مأجّلة)
    const i = S.q.findIndex((x) => !(x.nb > now));
    if (i < 0) return;
    const it = S.q[i];
    if (now - it.at > MAX_AGE || it.tries >= 6) { S.q.splice(i, 1); save(); console.log(`[ko-stock] dropped ${it.n} (${it.tries >= 6 ? 'failed 6 times' : 'too old'})`); return; }
    if (S.done[it.k]) { S.q.splice(i, 1); save(); return; }
    if (sentToday(it.n) >= PER_DAY) { it.nb = now + 6 * 3600_000; save(); console.log(`[ko-stock] ${it.n}: ${PER_DAY} today already, later`); return; }
    const N = await import('./notify.js');
    // الواتساب مو متصل هلق (إعادة تشغيل/ربط): منستنى بلا ما نحسبها محاولة فاشلة
    let open = false; try { const t = N.platformTenant(), W = await import('./whatsapp/index.js'); open = !!t && W.status(t)?.status === 'open'; } catch {}
    if (!open) { next = Date.now() + 30_000; return; }
    const ok = await N.sendFromPlatform(it.n, it.text);
    if (ok) {
      S.q.splice(S.q.indexOf(it), 1); S.done[it.k] = Date.now(); save();
      console.log(`[ko-stock] sent to ${it.n} (left ${S.q.length})`);
      next = Date.now() + 8000 + Math.floor(Math.random() * 6000);
    } else {
      it.tries++; it.nb = Date.now() + Math.min(30 * 60_000, 60_000 * it.tries); save();
      console.log(`[ko-stock] NOT sent to ${it.n} (try ${it.tries}), later`);
      next = Date.now() + 15_000;
    }
  } catch (e) { console.error('[ko-stock] step:', e.message); next = Date.now() + 60_000; }
  finally { busy = false; }
}
setInterval(() => { step(); }, 2000).unref?.();
if (S.q.length) console.log(`[ko-stock] ${S.q.length} message(s) waiting from before the restart`);
