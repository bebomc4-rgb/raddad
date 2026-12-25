// عين الذكاء لوصولات الشحن (ko-ship.js): صورة + سؤال ← JSON. نفس مفاتيح ردود البوت المجانية وبنفس ترتيبها (resolveAI)، ومعها gemma على Cloudflare بحد يومي.
// متل read.js: بيتحدّث بلا إعادة تشغيل. راحة المفاتيح هون لحالها، فما بتأثر على ردود الزباين.
// gemMark (بيوقّف المفتاح عن الردود كمان وبيبعت تنبيه) بس لموديل الردود نفسو: رفض موديل تاني ما بيعني إنو المفتاح خربان.
import { resolveAI, gemBlocked, gemMark, gemWhy, parseJSON } from '../ai.js';
import { cfRun, cloudflareSlots } from '../media.js';

const CF_MODEL = '@cf/google/gemma-4-26b-a4b-it', CF_DAY = 60, today = () => new Date().toISOString().slice(0, 10), nap = (ms) => new Promise((r) => setTimeout(r, ms));
// بيضل مع النسخة الجديدة. ko-ship.js بيعرض used (كم قراءة) وsec (كم ثانية) وwhy (آخر سبب رفض لكل موديل) على /api/whoami
const G = (globalThis.__koShipEyes ||= { cool: new Map(), cf: ['', 0], used: {} }); G.form2 ||= {}; G.sec ||= {}; G.why ||= {}; G.hedge ??= 12_000; // قديش منستنى غوغل قبل ما نسأل Cloudflare كمان
// HIGH = الكتابة الصغيرة بتنقرا. «التفكير» بالأقل. thinkingLevel لموديلات 3 وفوق، وthinkingBudget لـ 2.5.
// إذا الموديل ما قبل خيار (400) مننزل للشكل يلي بعدو، ومنتذكرو
const JS = { responseMimeType: 'application/json' }, HI = { ...JS, mediaResolution: 'MEDIA_RESOLUTION_HIGH' }, FORMS = [{ ...HI, thinkingConfig: { thinkingLevel: 'low' } }, { ...HI, thinkingConfig: { thinkingBudget: 0 } }, HI, JS, {}];
// عيل بنفس المفاتيح المجانية: lite (ثانيتين، ودقيق)، flash وgemma (20 لـ 45 ثانية بالمجاني). كل موديل إلو حصتو، فإذا خلص واحد منروح عاللي بعدو. واحد مو موجود (404) أو حصتو صفر بيرتاح 6 ساعات.
// (llama على Cloudflare انشال 25/12: غلط بـ 3 من 9 أرقام)
const FAM = { lite: ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite'], flash: ['gemini-flash-latest', 'gemini-3.5-flash', 'gemini-3.6-flash'], gemma: ['gemma-4-26b-a4b-it', 'gemma-4-31b-it'] };
const fam = (m) => (/gemma/.test(m) ? 'gemma' : /lite/.test(m) ? 'lite' : 'flash');

// موديلات عيلة وحدة ورا بعض، وكل موديل على كذا مفتاح ← { j, via }. off = عيلة تانية سبقت
async function tryAll(models, { B, own, data, prompt, until, off }) {
  let last = B.length ? 'busy' : 'no-key';
  for (const m of models) {
    let n = 0, down = 0;
    for (const p of B) {
      const ck = p.slot + '|' + m; if ((G.cool.get(ck) || 0) > Date.now()) continue;
      if (++n > 4 || Date.now() > until || off.aborted) break;
      const call = (extra) => fetch(`${(p.base_url || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '')}/models/${encodeURIComponent(m)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': p.key }, signal: AbortSignal.any([off, AbortSignal.timeout(50_000)]),
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'image/jpeg', data } }, { text: prompt }] }], generationConfig: { temperature: 0, maxOutputTokens: 8000, ...extra } }) });
      const t0 = Date.now(), sec = () => Math.round((Date.now() - t0) / 100) / 10, fail = (w) => { last = `${m} ${w}`; G.why[m] = `${w} ${sec()}s`; }, all = (ms) => { for (const x of B) G.cool.set(x.slot + '|' + m, Math.max(G.cool.get(x.slot + '|' + m) || 0, Date.now() + ms)); };
      try {
        let f = G.form2[m] || 0, r = await call(FORMS[f]);
        while (r.status === 400 && f < FORMS.length - 1) r = await call(FORMS[++f]);
        const d = await r.json().catch((e) => { if (off.aborted) throw e; return {}; });
        if (!r.ok) {
          const w = gemWhy(r.status, d?.error); fail(`${r.status} ${w.kind}`);
          G.cool.set(ck, Date.now() + (w.kind === 'other' && r.status !== 404 ? 20_000 : w.rest)); if (m === own) gemMark(p, w);
          if (r.status === 404 || r.status === 400) break; if (r.status >= 500 && ++down > 1) { all(120_000); break; } // غوغل مضغوط على هالموديل
          if (r.status === 429) await nap(700); continue;
        }
        G.form2[m] = f;
        const j = parseJSON((d?.candidates?.[0]?.content?.parts || []).filter((x) => !x.thought).map((x) => x.text || '').join(''));
        if (j && typeof j === 'object') { G.used[m] = (G.used[m] || 0) + 1; G.sec[m] = sec(); return { j: Array.isArray(j) ? j[0] || {} : j, via: m }; }
        fail('bad-json ' + (d?.candidates?.[0]?.finishReason || ''));
      } catch (e) {
        if (off.aborted) throw new Error('off'); // عيلة تانية جاوبت قبل: مو ذنب هالموديل
        G.cool.set(ck, Date.now() + 20_000); fail(String(e.message).slice(0, 40)); if (/timeout|abort/i.test(e.message)) { all(300_000); break; } // بطيء هلق: الموديل يلي بعدو، مو مفتاح تاني
      }
    }
  }
  throw new Error(last);
}

// نفس gemma بس على سيرفرات Cloudflare: ما بتعلّق لما غوغل يكون مضغوط. رخيصة كتير، وإلها حد يومي مشان نضل ضمن المجاني
async function cfGemma(tenant, { data, prompt, off }) {
  await nap(G.hedge); let last = 'no-key';
  for (const p of cloudflareSlots(tenant)) {
    if (off.aborted) throw new Error('off'); if (G.cf[0] !== today()) G.cf = [today(), 0]; if (G.cf[1] >= CF_DAY) throw new Error('cf cap');
    G.cf[1]++; const t0 = Date.now(), fail = (w) => { last = 'cf ' + w; G.why.cf = `${w} ${Math.round((Date.now() - t0) / 100) / 10}s`; };
    try {
      const r = await Promise.race([nap(60_000).then(() => { throw new Error('timeout'); }), cfRun(p, CF_MODEL, { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + data } }, { type: 'text', text: prompt }] }], max_tokens: 1500, temperature: 0, chat_template_kwargs: { enable_thinking: false } })]);
      const t = r?.choices?.[0]?.message?.content ?? r?.response, j = t && typeof t === 'object' ? t : parseJSON(String(t || ''));
      if (j && typeof j === 'object') { G.used.cf = (G.used.cf || 0) + 1; G.sec.cf = Math.round((Date.now() - t0) / 100) / 10; return { j: Array.isArray(j) ? j[0] || {} : j, via: CF_MODEL }; }
      fail('bad-json ' + String(r?.choices?.[0]?.finish_reason || ''));
    } catch (e) { fail(String(e.message).slice(0, 60)); if (/timeout|abort/i.test(e.message)) break; }
  }
  throw new Error(last);
}

// lane 0 = القراءة الأولى، 1 = التانية، 2 = التالتة. not = الموديلات يلي قرت قبل: لازم تكون من عيلة غيرهن (مشان ما يغلطو نفس الغلطة)
export async function look(tenant, prompt, jpg, lane = 0, { not = [] } = {}) {
  const no = [].concat(not).filter(Boolean).map(fam), last = [];
  const B = resolveAI(tenant).filter((p) => p.kind === 'gemini' && p.key && !/مدفوع|paid|\$/i.test(p.name || '') && !gemBlocked(p.slot)), own = B[0]?.model || FAM.lite[0];
  const o = { B, own, data: jpg.toString('base64'), prompt, until: Date.now() + 110_000 };
  // lite لحالها أول شي (سريعة)، وبعدها flash وgemma سوا ومناخد أول جواب
  for (const step of [['lite'], ['flash', 'gemma']]) {
    const F = step.filter((f) => !no.includes(f)); if (!F.length) continue;
    const ac = new AbortController(), run = { ...o, off: ac.signal };
    try { return await Promise.any([...F.map((f) => tryAll([...new Set([...(fam(own) === f ? [own] : []), ...FAM[f]])], run)), ...(F.includes('gemma') ? [cfGemma(tenant, run)] : [])]); }
    catch (e) { last.push(...(e.errors || [e]).map((x) => x.message)); } finally { ac.abort(); }
  }
  throw new Error('no eyes: ' + last.join(' / '));
}
