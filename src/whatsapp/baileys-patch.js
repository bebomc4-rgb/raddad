// (1/12/2026) تصليح لمكتبة Baileys قبل ما تنحمّل (بيشتغل لحالو مع كل تشغيل، وبعد أي npm install).
// المشكلة (Baileys #2810، التصليح الرسمي #2840 لسا ما نزل): واتساب صار يبعت الرسائل الحية مع offline="0".
// Baileys بيعتبر أي قيمة (حتى "0") «أوفلاين»، فبيحط كل رسالة وإشعار بطابور أوفلاين بيشتغل وحدة وحدة،
// وإذا علقت وحدة (متل مزامنة جهات الاتصال يلي ناقصها مفتاح) الطابور كلو بيوقف: ولا رسالة زبون بتوصل للبوت، ولا رمز تأكيد KO.
// التصليح: offline="0" = رسالة حية (متل ما واتساب قاصد). أي قيمة تانية بتضل أوفلاين متل قبل.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const OFF = v => `(!!${v} && ${v} !== '0')`;
// المطابقة مرنة (مسافات، نوع علامات الاقتباس، فاصلة منقوطة) لأن الملف المبني ممكن يختلف شوي عن المصدر
const FIXES = [
  [/const isOffline\s*=\s*!!node\.attrs\.offline\b/, `const isOffline = ${OFF('node.attrs.offline')}`],
  [/node\.attrs\.offline\s*\?\s*(['"])append\1\s*:\s*(['"])notify\2/, `${OFF('node.attrs.offline')} ? 'append' : 'notify'`],
  [/offline:\s*!!attrs\.offline\b/, `offline: ${OFF('attrs.offline')}`]
];

export function patchBaileys() {
  let file;
  try {
    const req = createRequire(import.meta.url);
    file = path.join(path.dirname(req.resolve('baileys/package.json')), 'lib', 'Socket', 'messages-recv.js');
  } catch (e) { console.error('[baileys-patch] baileys not found:', e.message); return; }
  try {
    let s = fs.readFileSync(file, 'utf8'), n = 0, done = 0;
    for (const [re, to] of FIXES) {
      if (s.includes(to)) { done++; continue; }
      if (re.test(s)) { s = s.replace(re, to); n++; }
    }
    if (n) { fs.writeFileSync(file, s); console.log(`[baileys-patch] offline="0" is now treated as live (${n} fix(es) applied)`); }
    else if (done === FIXES.length) console.log('[baileys-patch] already applied');
    else console.error(`[baileys-patch] could not find the code to fix (${done}/${FIXES.length} already ok) — Baileys changed?`);
  } catch (e) { console.error('[baileys-patch]', e.message); }
}
patchBaileys();
