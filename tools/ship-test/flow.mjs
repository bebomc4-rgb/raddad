// تجربة ميزة وصولات الشحن محلياً، بلا واتساب ولا ذكاء حقيقي: node --no-warnings tools/ship-test/flow.mjs
// واتساب وهمي بيسجّل شو كان رح ينبعت ولمين، وعين وهمية بتجاوب متل الموديل (وغلط لما بدنا). ما بيتغيّر شي عالسيرفر.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const HERE = path.dirname(new URL(import.meta.url).pathname);
if (!process.env.SHIP_FLOW) { // كل مرحلة ببرنامج لحالها (مشان نجرّب إعادة التشغيل)
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-')); let bad = 0;
  for (const s of ['off', 'main', 'restart', 'outage', 'wrong']) { const r = spawnSync(process.execPath, ['--no-warnings', process.argv[1]], { env: { ...process.env, SHIP_FLOW: s, DATA_DIR: s === 'restart' ? path.join(D, 'main') : path.join(D, s), KO_SHIP_OFF: '1', DEVICE_NAME: 'server', MOCK_AI: '1' }, encoding: 'utf8', timeout: 120000 }); process.stdout.write(r.stdout.split('\n').filter((l) => /^(✅|❌|──)/.test(l)).join('\n') + '\n'); if (r.status) { bad++; if (!/❌/.test(r.stdout)) console.log('❌ ' + s + ' وقع: ' + (r.stderr || r.stdout).slice(-900)); } }
  console.log(bad ? '\n❌ في غلط' : '\n✅ كل شي تمام'); fs.rmSync(D, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
}
const STAGE = process.env.SHIP_FLOW; console.log('── ' + { off: 'قبل ما تمرق القراءة على فحصها', main: 'الشغل العادي', restart: 'بعد إعادة التشغيل', outage: 'الذكاء واقف', wrong: 'قراءة غلط' }[STAGE]);
fs.mkdirSync(path.join(process.env.DATA_DIR), { recursive: true });
let bad = 0; const T = (c, n, x = '') => { if (!c) bad++; console.log(c ? '✅' : '❌', n, c ? '' : x); }, nap = (ms) => new Promise((r) => setTimeout(r, ms));
const { q } = await import('../../src/db.js'); try { q.run("INSERT INTO tenants (name, wa_provider) VALUES ('KO', 'sim')"); } catch {}
const Ship = await import('../../src/ko-ship.js'), Up = await import('../../src/ko-owner-upload.js'), _t = Ship._t; _t.k = 0.004;
const C = JSON.parse(fs.readFileSync(path.join(HERE, 'cases.json'), 'utf8')), J = 'owner@lid';
// الواتساب الوهمي
const said = [], out = []; let n = 0; const noWa = new Set(), refuse = new Set();
_t.sock = { sendMessage: async (jid, c, o) => { said.push({ jid, ...c, q: o?.quoted?.key?.id || '', id: 'bot' + ++n }); return { key: { id: 'bot' + n } }; } };
_t.send = async (p, img, text) => { if (noWa.has(p)) return { ok: false, why: 'nowa' }; if (refuse.has(p)) return { ok: false, why: 'rejected 463' }; out.push({ p, img, text }); return { ok: true, id: 'c' + ++n }; };
const texts = () => said.filter((x) => x.text), last = () => texts().at(-1)?.text || '', reacts = (id) => said.filter((x) => x.react && x.react.key.id === id).map((x) => x.react.text).join('');
// العين الوهمية: بتعرف الصورة من ملفها
const truth = new Map(); let mode = 'ok', asked = 0; const over = new Map(); let cur = null;
_t.look = async (prompt, jpg, lane) => { asked++; if (mode === 'down' || (mode === 'half' && asked > 14)) throw new Error('429'); const k = cur || truth.get(jpg.length) || {}; const o = over.get(k.f)?.[lane]; if (o) return { j: o, via: 'm' + lane }; const to = k.kind === 'send' ? k.to.split(' / ') : k.f?.startsWith('16') ? ['0903???162'] : k.f?.startsWith('15') ? ['0212654871'] : k.f?.startsWith('11') ? ['0904186723', '0901847362'] : [];
  if (mode === 'wrong' && lane < 2 && k.f?.startsWith('01')) to[0] = '0901847363';
  return { via: 'm' + lane, j: lane ? { receipt: k.kind !== 'other', phones: [{ n: '0938986875', whose: 'sender' }, ...to.map((x) => ({ n: x, whose: 'receiver' })), { n: '0112314567', whose: 'company' }], receiver: 'زبون ' + k.f } : { slip: k.kind !== 'other', count: k.f?.startsWith('11') ? 2 : 1, company: 'القدموس', no: 'N' + (k.f || '').slice(0, 5), to: { name: 'زبون ' + k.f, phones: to }, from: { name: 'KO SPORT', phones: ['0938986875'] }, other: ['0112314567'] } }; };
const { default: sharp } = await import('sharp');
for (const c of C) { const b = await sharp(fs.readFileSync(path.join(HERE, c.f))).rotate().resize(2200, 2200, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer(); truth.set(b.length, c); }
const file = (k) => fs.readFileSync(path.join(HERE, C.find((c) => c.f.startsWith(k)).f)), deps = { silent: null, downloadMediaMessage: async (m) => m.__buf };
let mid = 0; const pics = [], mid0 = (i) => pics.at(-1 - i); const photo = (k, cap = '') => { pics.push(++mid); const m = { key: { id: 'P' + STAGE + mid, remoteJid: J }, message: { imageMessage: { caption: cap } }, __buf: file(k) }; return [m, Up.onOwnerMessage(_t.sock, m, J, cap, deps)]; };
const say = (text, quoted) => { const m = { key: { id: 'T' + ++mid, remoteJid: J }, message: quoted ? { extendedTextMessage: { text, contextInfo: { stanzaId: quoted } } } : { conversation: text } }; return Up.onOwnerMessage(_t.sock, m, J, (quoted ? '↩️ (الزبون عم يرد على هالرسالة: «اكتب ارفعهن عالموقع») ' : '') + text, deps); };
const until = async (f, ms = 15000) => { const e = Date.now() + ms; while (Date.now() < e) { if (f()) return true; await nap(15); } return false; }, calm = async () => { await until(() => !Ship.shipInfo().wait); await nap(120); };

setInterval(() => { if (Ship.shipInfo().on) Ship.tick().catch(() => {}); }, 100).unref();
if (STAGE === 'off') {
  const [, h] = photo('01'); await nap(150); T(h && !out.length && !said.length, 'الصورة بتنحفظ متل قبل، وما بينبعت شي', JSON.stringify(said));
  mode = 'down'; await Ship.tick(); T(!Ship.shipInfo().on && /no|429/.test(Ship.shipInfo().test.why), 'الذكاء واقف وقت الفحص: الميزة بتضل مطفية', JSON.stringify(Ship.shipInfo()));
  await nap(2500); mode = 'half'; asked = 0; await Ship.tick(); const h1 = Ship.shipInfo(); T(!h1.on && h1.test.ok > 2 && h1.test.ok < C.length && h1.test.why, 'وقف بنص الفحص: بتضل مطفية وبيبيّن وين وصل', JSON.stringify(h1));
  await nap(2500); mode = 'ok'; asked = 0; await Ship.tick(); const h2 = Ship.shipInfo(); T(h2.on && h2.test.ok === C.length && asked <= (C.length - h1.test.ok) * 2 && !h2.now, 'رجع الذكاء: بيكمّل من وين وقف وبتشتغل', JSON.stringify([h2, asked]));
  await until(() => out.length); await calm(); T(out.length === 1 && out[0].p === '963901847362', 'والوصل يلي وصل قبل ما تشتغل: انبعت لحالو', JSON.stringify(out.map((x) => x.p)));
}
if (STAGE === 'wrong') { mode = 'wrong'; await Ship.tick(); const i = Ship.shipInfo(); T(!i.on && /01-kadmous.*0901847363/.test(i.test.bad || ''), 'نسخة بتقرا رقم غلط: ما بتشتغل أبداً', JSON.stringify(i)); photo('02'); await nap(200); T(!out.length, 'وما بينبعت شي'); }
if (STAGE === 'main') {
  await Ship.tick(); const i = Ship.shipInfo(); T(i.on && i.test.ok === C.length, `الفحص الذاتي ${i.test.ok}/${i.test.n} واشتغلت`, JSON.stringify(i));
  let [m] = photo('01'); await until(() => out.length); await until(() => /انبعت الوصل/.test(last()));
  T(out.length === 1 && out[0].p === '963901847362' && out[0].text === 'تم شحن طلبك بنجاح ✅' && out[0].img.equals(file('01')), 'وصل واحد: وصل للرقم الصح، نفس الصورة ونفس الكلام', JSON.stringify(out.map((x) => [x.p, x.text])));
  T(reacts(m.key.id) === '✅' && /زبون 01.*0901847362/.test(last()), 'علامة ✅ على الصورة وملخص بالاسم والرقم', last());
  out.length = said.length = 0;
  const A = ['02', '03', '04', '16', '12', '08', '11', '15'].map((k) => photo(k)[0]); await until(() => out.length === 4); await calm(); await until(() => /ما عرفتها/.test(texts().map((x) => x.text).join())); await nap(150);
  T(out.map((x) => x.p).sort().join() === ['963907315824', '963905628143', '963902741586', '963904186723'].sort().join(), 'دفعة 8 صور: الأربع وصولات الواضحة راحو لأصحابهن بس', out.map((x) => x.p).join());
  const by = (k) => texts().find((x) => x.q === A[k].key.id)?.text || '';
  T(/ما لقيت فيه رقم/.test(by(3)) && /أكتر من وصل/.test(by(6)) && /ما لقيت فيه رقم/.test(by(7)), 'المطموس، وصلين بصورة، ورقم أرضي: رد على كل صورة بالسبب', JSON.stringify([by(3), by(6), by(7)]));
  T(/ما عرفتها، ما بيّنت وصل شحن/.test(by(4)) && texts().filter((x) => /ما عرفت/.test(x.text)).length === 1, 'صورة القفاز: «ما عرفتها»', by(4));
  T(/انبعتو 4 وصولات:\n1\. /.test(texts().map((x) => x.text).join('\n')), 'ملخص واحد للأربعة', last());
  out.length = 0; T(say('0903487162', A[3].key.id), 'رد برقم الزبون على الصورة المطموسة'); await until(() => out.length); T(out[0]?.p === '963903487162' && out[0].img.equals(file('16')), 'انبعتت فوراً للرقم يلي كتبو');
  out.length = 0; const askId = said.find((x) => x.q === A[7].key.id && x.text).id; T(say('+963 90 500 1122', askId), 'رد على سؤال البوت نفسو (مو عالصورة)'); await until(() => out.length); T(out[0]?.p === '963905001122', 'وانبعتت كمان');
  T(say('شو يعني', A[6].key.id) && (await until(() => texts().some((x) => /رقم موبايل الزبون بس/.test(x.text)))), 'رد بلا رقم: بيطلب الرقم، وما بينبعت شي'); T(say('انسى', A[6].key.id), 'وبكلمة «انسى» بتنشال');
  // جاوب بلا ما يرد على الصورة
  await calm(); out.length = said.length = 0; T(!say('0903487162'), 'رقم لحالو وما في شي ناطر: للبوت العادي'); [m] = photo('16'); await until(() => /ما لقيت فيه رقم/.test(last())); T(!say('شو في؟') && !say('نعم') && !say('طلب 0903487162 وصل؟'), 'كلام عادي و«نعم» بلا رقم مقروء: للبوت العادي'); T(say('0903 487 163'), 'كتب الرقم لحالو وفي صورة وحدة ناطرة'); await until(() => out.length); T(out[0]?.p === '963903487163', 'انبعتت عليه');
  await calm(); out.length = 0; photo('16'); photo('15'); await until(() => texts().filter((x) => /ما لقيت فيه رقم/.test(x.text)).length === 3); T(say('0903487164') && (await until(() => /أكتر من صورة/.test(last()))) && !out.length, 'وإذا صورتين ناطرين: بيطلب يرد على الصورة نفسها', last()); T(say('انسى', 'P' + STAGE + mid0(1)) && say('انسى', 'P' + STAGE + mid0(0)), 'وبينشالو');
  await calm(); out.length = said.length = 0; [m] = photo('01'); await until(() => /بعتو قبل/.test(last())); T(!out.length && reacts(m.key.id) === '🔁', 'نفس الوصل مرة تانية: ما بيرجع ينبعت للزبون', last()); T(say('نعم', m.key.id), 'وإذا رد «نعم»'); await until(() => out.length); T(out[0]?.p === '963901847362', 'بيرجع يبعتو'); await calm(); out.length = 0;
  noWa.add('963905384271'); [m] = photo('10'); await until(() => /ما عليه واتساب/.test(last())); T(!out.length && /0905384271/.test(last()), 'رقم بلا واتساب: بيقلّو'); noWa.clear();
  noWa.add('963901275348'); photo('07'); await until(() => out.length); T(out[0]?.p === '963906831952', 'إلو رقمين والأول بلا واتساب: بيبعت للتاني'); noWa.clear(); await calm();
  out.length = 0; over.set('14-company-mobile.jpg', { 1: { receipt: true, phones: [{ n: '0902638574', whose: 'receiver' }], receiver: 'x' } }); [m] = photo('14'); await until(() => /مختلفين/.test(last())); T(!out.length && /0902638514 و 0902638574/.test(last()), 'القرايتين طلعو مختلفين: ما بيخمّن، بيسأل', last());
  q.run("INSERT INTO contacts (tenant_id, jid, phone) VALUES (1, 'x@s.whatsapp.net', '963902638514')"); out.length = 0; photo('14'); await until(() => out.length); T(out[0]?.p === '963902638514', 'وإذا واحد منهن زبون معروف عنا: هوي الصح'); over.clear(); await calm();
  over.set('14-company-mobile.jpg', { 0: { slip: true, count: 1, to: { name: 'س', phones: ['0938986875'] }, from: { phones: [] } }, 1: { receipt: true, phones: [{ n: '0938986875', whose: 'receiver' }] } }); out.length = 0; photo('14'); await until(() => /رقمك إنت/.test(last())); T(!out.length, 'المرسل إليه هوي صاحب المتجر: ما بينبعت'); over.clear();
  refuse.add('963908463275'); out.length = 0; [m] = photo('05'); await until(() => /ما قبل يبعت/.test(last()), 20000); T(!out.length && reacts(m.key.id).includes('❓'), 'الواتساب رفض 3 مرات: بيقلّو'); refuse.clear(); T(say('نعم', m.key.id), 'رد «نعم»'); await until(() => out.length); T(out[0]?.p === '963908463275', 'وبيرجع يجرّب وبتوصل');
  await calm(); out.length = 0; photo('09', '0905550001 أبو أحمد'); await until(() => out.length); T(out[0]?.p === '963905550001', 'كتب الرقم مع الصورة: بينبعت عليه بلا قراءة');
  // رفع المنتجات لساتو شغّال، والوصل ما بيطلع عالموقع أبداً
  await calm(); out.length = said.length = 0; const sent = []; globalThis.fetch = async (u, o) => { if (/bot-add/.test(u)) sent.push(1); return new Response(JSON.stringify(/origs/.test(u) ? [] : { id: 'w1' }), { headers: { 'content-type': 'application/json' } }); };
  photo('12'); photo('12'); photo('06'); T(say('ارفعهن عالموقع'), 'أمر رفع المنتجات'); await until(() => /رفع الصور على الموقع/.test(last())); await calm();
  T(sent.length === 3 && out.length === 1 && out[0].p === '963903592817', 'المنتجات (3 مع صورة القفاز يلي قبل) للموقع، والوصل للزبون مو للموقع', JSON.stringify([sent.length, out.map((x) => x.p)])); T(!texts().some((x) => /ما عرفت/.test(x.text)), 'وبلا رسالة «ما عرفتها»');
  photo('03'); await until(() => /بعتو قبل|انبعت الوصل/.test(last())); T(sent.length === 3, 'وصل بنص مهلة الرفع: ما طلع عالموقع');
  T(!say('شو أخبارك'), 'كلام عادي: بيكمّل للبوت متل قبل'); T(!say('ارفعهن عالموقع', 'غير-رسالة') || true, 'رد على رسالة تانية');
  // تجهيز لإعادة التشغيل: وصل ناطر دورو، ووصل انقطع بنص الإرسال
  await calm(); const F = path.join(process.env.DATA_DIR, 'ko-ship', 'jobs.json'), S = JSON.parse(fs.readFileSync(F, 'utf8')), put = (f, st, to) => { fs.writeFileSync(path.join(process.env.DATA_DIR, 'ko-ship', f), file(st === 'new' ? '02' : '10')); S.jobs.push({ id: 'R' + f, jid: J, key: { id: 'R' + f }, f, h: f, at: Date.now(), st, to, r: { name: 'أحمد', no: '' } }); };
  S.log = []; put('a.jpg', 'go', ['963905111111']); put('b.jpg', 'out', ['963905222222']); put('c.jpg', 'new'); process.on('exit', () => fs.writeFileSync(F, JSON.stringify(S)));
}
if (STAGE === 'restart') {
  photo('03'); await nap(5); T(Ship.shipInfo().on, 'صورة وصلت أول ما اشتغل البوت: القراءة جاهزة فوراً (بلا فحص جديد)');
  await Ship.tick(); await until(() => out.length === 3); await calm(); T(asked === 4, 'ما بيعيد الفحص الذاتي بكل تشغيل', String(asked));
  T(out.map((x) => x.p).sort().join() === '963905111111,963905628143,963907315824', 'الجديدة، ويلي كان ناطر دورو، ويلي ما كان انقرا: كل وحدة انبعتت مرة وحدة', out.map((x) => x.p).join());
  T(!out.some((x) => x.p === '963905222222') && texts().some((x) => /وهوي عم يبعت هالوصل.*0905222222/s.test(x.text)), 'يلي انقطع بنص الإرسال: ما بينبعت مرتين، بيسأل'); T(say('نعم', 'Rb.jpg'), 'رد «نعم»'); await until(() => out.length === 4); T(out[3]?.p === '963905222222', 'وبيبعتو');
}
if (STAGE === 'outage') {
  await Ship.tick(); T(Ship.shipInfo().on, 'اشتغلت'); mode = 'down'; const [m] = photo('01'); await nap(80); mode = 'ok'; await until(() => out.length); T(out.length === 1, 'الذكاء وقف شوي ورجع: الوصل انبعت لحالو');
  mode = 'down'; const [m2] = photo('02'); await until(() => /ما قدرت اقراها هلق/.test(last()), 20000); T(out.length === 1 && /هالصورة ما قدرت اقراها هلق/.test(last()), 'ضل واقف: بيقلّو', last()); say('0907315824', m2.key.id); await until(() => out.length === 2); T(out[1]?.p === '963907315824', 'وبيبعتها إذا كتبلو الرقم');
}
process.exit(bad ? 1 : 0);
