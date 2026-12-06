// (7/12/2026) صاحب المتجر: «كل يوم دوّر مرة وحدة إذا سيرفر CX33 توفّر بـ Hetzner، وابعتلي واتس إذا لقيت».
// تكبير السيرفر لـ CX33 (4 نوى، 8 غيغا، 9.99$) كان «Not available» بهلسنكي. هون منسأل Hetzner (API، مفتاح قراءة بس)
// مرة وحدة باليوم (وفوراً لما ينحفظ المفتاح) إذا صار متوفّر للتكبير (available_for_migration) أو لسيرفر جديد، وإذا آه منبعت لصاحب المتجر واتساب مرة وحدة باليوم بالأكتر.
// - المفتاح (Read only) بيحطو صاحب المتجر بإيدو بـ «إعدادات المنصة» (hetzner_token)، ما بيرجع للواجهة ولا بينكتب بالسجل.
// - ما في أي تغيير على السيرفر من هون: بس قراءة. التكبير بيصير بعد موافقة صاحب المتجر.
import { getSetting, setSetting } from './db.js';
import { isActive } from './failover.js';

const API = 'https://api.hetzner.cloud/v1';
const WANT = 'cx33', HOME = 'hel1', EVERY = 24 * 3600_000, NOTIFY_GAP = 23 * 3600_000; // (7/12/2026) صاحب المتجر: «مو كل ساعة، بس مرة وحدة باليوم»
let busy = false;

async function hz(token, p) {
  const r = await fetch(API + p, { headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(20_000) });
  if (r.status === 401 || r.status === 403) throw new Error('المفتاح مرفوض (' + r.status + ')');
  if (!r.ok) throw new Error('Hetzner ' + r.status);
  return r.json();
}

export async function hzCheckNow(force = false) {
  const token = String(getSetting('hetzner_token', '') || '').trim();
  const st = getSetting('hetzner_watch', null) || {};
  if (!token) return st;
  if (busy) return st;
  if (!force && Date.now() - (st.at || 0) < EVERY - 60_000) return st;
  busy = true;
  try {
    const t = await hz(token, '/server_types?name=' + WANT);
    const id = t?.server_types?.[0]?.id;
    if (!id) throw new Error('ما لقينا ' + WANT);
    const d = await hz(token, '/datacenters');
    const where = {};
    for (const dc of d?.datacenters || []) {
      const loc = dc?.location?.name || dc?.name, s = dc?.server_types || {};
      const rescale = (s.available_for_migration || []).includes(id), fresh = (s.available || []).includes(id);
      if (!where[loc]) where[loc] = { rescale: false, fresh: false };
      where[loc].rescale ||= rescale; where[loc].fresh ||= fresh;
    }
    const home = where[HOME] || { rescale: false, fresh: false };
    const others = Object.entries(where).filter(([l, v]) => l !== HOME && v.fresh).map(([l]) => l);
    const out = { ...st, at: Date.now(), ok: true, err: '', home, others };
    console.log(`[hz-watch] ${WANT} at ${HOME}: rescale=${home.rescale} new=${home.fresh}; new elsewhere: ${others.join(',') || '-'}`);
    if (home.rescale && Date.now() - (st.notifiedAt || 0) > NOTIFY_GAP) {
      const { getTenant } = await import('./tenants.js');
      const { notifyOwner } = await import('./agent.js');
      const tenant = getTenant(Number(process.env.KO_TENANT_ID || 1));
      if (tenant) {
        await notifyOwner(tenant, `🖥️ خبر حلو: سيرفر *CX33* (4 نوى، 8 غيغا رام، 9.99$ بالشهر) صار متوفّر بهلسنكي.\nإذا بدك نكبّر سيرفر المجيب هلق (قبل ما يخلص)، قول لـ Claude: «كبّر السيرفر لـ CX33». بيطفي السيرفر كم دقيقة وبيرجع.`);
        out.notifiedAt = Date.now();
        console.log('[hz-watch] owner notified');
      }
    }
    setSetting('hetzner_watch', out);
    return out;
  } catch (e) {
    const out = { ...st, at: Date.now(), ok: false, err: String(e.message || e).slice(0, 120) };
    setSetting('hetzner_watch', out);
    console.error('[hz-watch]', out.err);
    return out;
  } finally { busy = false; }
}

setTimeout(() => { if (isActive()) hzCheckNow().catch(() => {}); }, 3 * 60_000).unref?.();
setInterval(() => { if (isActive()) hzCheckNow().catch(() => {}); }, 10 * 60_000).unref?.();
