// ko-live.js — كلام البوت مع الزباين (src/reply/) بيتحدّث بلا إعادة تشغيل (صاحب المتجر: «التعديلات تنزل بلا ما يوقف البوت»).
// كل 10 ثواني: إذا تغيّر أي ملف بـ src/reply/، منحمّل نسخة جديدة من مجلد لحالو ومنفحصها (selfTest). مرقت = بتستلم فوراً، وإلا القديمة بتضل شغّالة.
// النسخة الشغّالة بتبيّن بـ /api/whoami ← reply
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DATA_DIR, ROOT } from './config.js';
import * as first from './reply/index.js';

const DIR = path.join(ROOT, 'src', 'reply'), OUT = path.join(DATA_DIR, 'reply-live');
const files = () => fs.readdirSync(DIR).filter(f => f.endsWith('.js')).sort();
const sigOf = () => { const h = crypto.createHash('sha1'); for (const f of files()) h.update(f).update(fs.readFileSync(path.join(DIR, f))); return h.digest('hex').slice(0, 8); };
let cur = first, sig = '', tried = '', busy = false, info = { ver: '', ok: true };
try { sig = tried = sigOf(); info = { ver: sig, ok: !first.selfTest(), at: Date.now() }; const w = first.selfTest(); if (w) console.error('[reply] self test:', w); } catch (e) { console.error('[reply]', e.message); }
// Live.x = آخر نسخة شغّالة
export const Live = new Proxy({}, { get: (_, k) => cur[k], has: (_, k) => k in cur });
export const replyInfo = () => info;
export async function reloadReply() {
  if (busy) return info; busy = true;
  try {
    const now = sigOf(); if (now === tried) return info; tried = now;
    const dir = path.join(OUT, now); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}'); for (const f of files()) fs.copyFileSync(path.join(DIR, f), path.join(dir, f));
    const next = await import(pathToFileURL(path.join(dir, 'index.js')).href), why = next.selfTest();
    if (why) throw new Error('ما مرقت الفحص: ' + why);
    cur = next; sig = now; info = { ver: now, ok: true, at: Date.now() }; console.log('[reply] new version is live without a restart:', now);
    for (const d of fs.readdirSync(OUT)) if (d !== now) fs.rmSync(path.join(OUT, d), { recursive: true, force: true });
  } catch (e) { info = { ...info, bad: tried, err: String(e.message).slice(0, 200) }; console.error('[reply] new version refused, keeping', sig || 'the old one', '—', e.message); }
  finally { busy = false; }
  return info;
}
setInterval(() => reloadReply().catch(() => {}), Number(process.env.REPLY_MS) || 10_000).unref?.();
