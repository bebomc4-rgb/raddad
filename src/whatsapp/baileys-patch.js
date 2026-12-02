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

// ===== (2/12/2026) مفتاح جهات الاتصال الناقص (Utils/chat-utils.js) =====
// سجل واحد قديم مشفّر بمفتاح الموبايل ما عاد عندو كان يوقف مزامنة جهات الاتصال كلها، فكل حفظ أرقام يفشل.
// التصليح: (1) بـ decodeSyncdMutations: السجل يلي مفتاحو ناقص بيدخل بالبصمة (LTHash) بقيمو المكشوفة (indexMac + valueMac، ما بدها مفتاح)
// وبيتخطّى فك تشفيرو بس، فالبصمة بتضل مطابقة للموبايل والحفظ بيتقبل. (2) بـ decodeSyncdSnapshot: إذا مفتاح فحص النسخة ناقص، منكمّل بلا الفحص.
// الاتنين بيشتغلو بس إذا البوت ركّب globalThis.__raddadMissingKey (بـ baileys.js)، وغير هيك Baileys بيضل متل ما هو.
export function patchMissingKeys() {
  let file;
  try { const req = createRequire(import.meta.url); file = path.join(path.dirname(req.resolve('baileys/package.json')), 'lib', 'Utils', 'chat-utils.js'); }
  catch (e) { console.error('[baileys-patch] chat-utils not found:', e.message); return; }
  try {
    let s = fs.readFileSync(file, 'utf8'); const MARK = '/*raddad-missing-key*/'; let n = 0;
    if (s.includes(MARK)) { console.log('[baileys-patch] missing-key fix already applied'); return; }
    const r1 = /(key\s*=\s*await\s+getKey\(record\.keyId\.id\);?\s*\}\s*catch\s*\((\w+)\)\s*\{)([\s\S]{0,600}?)if\s*\(isMissingKeyError\(\2\)\)\s*(?:\{\s*)?throw\s+\2;?(?:\s*\})?/;
    if (r1.test(s)) { s = s.replace(r1, (all, head, e, mid) => `${head}${mid}if (isMissingKeyError(${e})) { ${MARK} if (globalThis.__raddadMissingKey && globalThis.__raddadMissingKey(${e})) { ltGenerator.mix({ indexMac: record.index.blob, valueMac: record.value.blob.subarray(-32), operation: operation }); continue; } throw ${e}; }`); n++; }
    else console.error('[baileys-patch] missing-key fix: mutation code not found');
    const a = s.indexOf('decodeSyncdSnapshot'), b = a >= 0 ? s.indexOf('decodePatches', a) : -1;
    if (a >= 0 && b > a) {
      let part = s.slice(a, b);
      const r2 = /if\s*\(!keyEnc\)\s*\{\s*throw\s+new\s+([\w.]+)\(([^;]*?isMissingKey[^;]*?)\);?\s*\}\s*const\s+result\s*=\s*mutationKeys\(keyEnc\.keyData\);?/;
      if (r2.test(part)) { part = part.replace(r2, (all, B, args) => `if (!keyEnc && !(globalThis.__raddadMissingKey && globalThis.__raddadMissingKey({ message: 'snapshot mac key ' + base64Key }))) { throw new ${B}(${args}); } const result = keyEnc ? mutationKeys(keyEnc.keyData) : { snapshotMacKey: Buffer.alloc(32) };`); s = s.slice(0, a) + part + s.slice(b); n++; }
      else console.error('[baileys-patch] missing-key fix: snapshot code not found');
    }
    if (n) { fs.writeFileSync(file, s); console.log(`[baileys-patch] missing contacts key no longer blocks the sync (${n} fix(es))`); }
  } catch (e) { console.error('[baileys-patch] missing-key', e.message); }
}
patchMissingKeys();
