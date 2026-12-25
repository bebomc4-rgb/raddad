// عين الذكاء لوصولات الشحن (ko-ship.js): صورة + سؤال ← JSON. نفس مفاتيح ردود البوت المجانية وبنفس ترتيبها (resolveAI)، وبعدها Cloudflare بحد يومي.
// متل read.js: بيتحدّث بلا إعادة تشغيل. راحة المفاتيح هون لحالها، فما بتأثر على ردود الزباين (إلا إذا غوغل مسكّر المفتاح نهائياً: gemMark).
import { resolveAI, gemBlocked, gemMark, gemWhy, parseJSON } from '../ai.js';
import { cfRun, cloudflareSlots } from '../media.js';

const CF_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct', CF_DAY = 60, today = () => new Date().toISOString().slice(0, 10), nap = (ms) => new Promise((r) => setTimeout(r, ms));
const G = (globalThis.__koShipEyes ||= { cool: new Map(), cf: ['', 0], used: {} }); // بيضل مع النسخة الجديدة، وko-ship.js بيعرض used وerr وsec على /api/whoami
// HIGH = الكتابة الصغيرة بتنقرا. «التفكير» بالأقل: بلاه بياخد فوق 45 ثانية للصورة. thinkingLevel لموديلات 3 وفوق، وthinkingBudget لـ 2.5.
// إذا الموديل ما قبل خيار (400) مننزل للشكل يلي بعدو، ومنتذكرو
G.form2 ||= {}; const HI = { mediaResolution: 'MEDIA_RESOLUTION_HIGH' }, FORMS = [{ ...HI, thinkingConfig: { thinkingLevel: 'low' } }, { ...HI, thinkingConfig: { thinkingBudget: 0 } }, HI, {}];
// عيلتين: flash (أشطر) وlite. كل موديل إلو حصتو المجانية لحالو، فإذا خلص واحد منروح عاللي بعدو. واحد مو موجود (404) أو حصتو صفر بيرتاح 6 ساعات
const FLASH = ['gemini-flash-latest', 'gemini-3.5-flash', 'gemini-3.6-flash'], LITE = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite'], fam = (m) => (m.startsWith('@cf') ? 2 : /lite/.test(m) ? 1 : 0);

// lane 0 = القراءة الأولى، 1 = التانية. not = الموديل يلي قرا الأولى: التانية لازم تكون من عيلة غيرو (مشان ما يغلطو نفس الغلطة)
export async function look(tenant, prompt, jpg, lane = 0, { not = '' } = {}) {
  const data = jpg.toString('base64'), until = Date.now() + 80_000;
  const B = resolveAI(tenant).filter((p) => p.kind === 'gemini' && p.key && !/مدفوع|paid|\$/i.test(p.name || '') && !gemBlocked(p.slot)), own = B[0]?.model || 'gemini-flash-lite-latest';
  const M = [...new Set(lane ? [own, ...LITE, ...FLASH] : [...FLASH, own, ...LITE])].filter((m) => !not || fam(m) !== fam(not));
  let last = B.length ? 'busy' : 'no-key';
  for (const m of M) {
    let n = 0;
    for (const p of B) {
      const ck = p.slot + '|' + m; if ((G.cool.get(ck) || 0) > Date.now()) continue;
      if (++n > 4 || Date.now() > until) break;
      const call = (extra) => fetch(`${(p.base_url || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '')}/models/${encodeURIComponent(m)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': p.key }, signal: AbortSignal.timeout(25_000),
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'image/jpeg', data } }, { text: prompt }] }], generationConfig: { temperature: 0, maxOutputTokens: 8000, responseMimeType: 'application/json', ...extra } }) });
      const t0 = Date.now();
      try {
        let f = G.form2[m] || 0, r = await call(FORMS[f]);
        while (r.status === 400 && f < FORMS.length - 1) r = await call(FORMS[++f]);
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          const w = gemWhy(r.status, d?.error); G.err = last = `${m} ${r.status} ${w.kind}`;
          G.cool.set(ck, Date.now() + (w.kind === 'other' && r.status !== 404 ? 20_000 : w.rest)); gemMark(p, w);
          if (r.status === 404 || r.status === 400) break; if (r.status === 429) await nap(700); continue;
        }
        G.form2[m] = f;
        const j = parseJSON((d?.candidates?.[0]?.content?.parts || []).filter((x) => !x.thought).map((x) => x.text || '').join(''));
        if (j && typeof j === 'object') { G.used[m] = (G.used[m] || 0) + 1; G.sec = { ...(G.sec || {}), [m]: Math.round((Date.now() - t0) / 100) / 10 }; return { j: Array.isArray(j) ? j[0] || {} : j, via: m }; }
        G.err = last = m + ' bad-json';
      } catch (e) { G.cool.set(ck, Date.now() + 20_000); G.err = last = `${m} ${String(e.message).slice(0, 40)}`; if (/timeout|abort/i.test(e.message)) { for (const x of B) G.cool.set(x.slot + '|' + m, Date.now() + 180_000); break; } } // بطيء هلق: الموديل يلي بعدو، مو مفتاح تاني
    }
  }
  if (G.cf[0] !== today()) G.cf = [today(), 0];
  if (not !== CF_MODEL && G.cf[1] < CF_DAY) for (const p of cloudflareSlots(tenant)) {
    try {
      G.cf[1]++;
      const r = await Promise.race([nap(40_000).then(() => { throw new Error('timeout'); }), cfRun(p, CF_MODEL, { messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + data } }] }], max_tokens: 900, temperature: 0 })]);
      const j = typeof r.response === 'object' && r.response ? r.response : parseJSON(String(r.response || ''));
      if (j) { G.used.cf = (G.used.cf || 0) + 1; return { j, via: CF_MODEL }; }
      last += ' / cf bad-json';
    } catch (e) { last += ' / cf ' + String(e.message).slice(0, 50); G.err = last; if (/timeout|abort/i.test(e.message)) break; }
  }
  throw new Error('no eyes: ' + last);
}
