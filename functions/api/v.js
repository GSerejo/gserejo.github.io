// POST /api/v → registra uma visita, um clique ou o tempo que a pessoa ficou (vem de assets/a.js)
import { ensureSchema, diaBR, visitorId, BOT, device, origin } from '../_lib.js';

const CORS = { 'access-control-allow-origin': '*' };
const ok = () => new Response(null, { status: 204, headers: CORS });
const str = (v, n) => (typeof v === 'string' && v ? v.slice(0, n) : null);

export const onRequestOptions = () => new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type' } });

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const ua = request.headers.get('user-agent') || '';
  if (!db || BOT.test(ua)) return ok();
  let b;
  try { b = JSON.parse(await request.text()); } catch { return ok(); }
  const site = b.s === 'curriculo' ? 'curriculo' : b.s === 'landing' ? 'landing' : null;
  const pv = str(b.pv, 24);
  if (!site || !pv || !/^[a-z0-9]+$/i.test(pv)) return ok();
  await ensureSchema(db);
  const ts = Date.now(), dia = diaBR(ts);

  if (b.t === 'fim') {
    const dur = Math.max(0, Math.min(3600, Math.round(+b.dur || 0)));
    const sc = Math.max(0, Math.min(100, Math.round(+b.sc || 0)));
    await db.prepare('UPDATE visitas SET dur = MAX(dur, ?1), scroll = MAX(scroll, ?2) WHERE pv = ?3').bind(dur, sc, pv).run();
    return ok();
  }

  const ip = request.headers.get('cf-connecting-ip') || '';
  const vid = await visitorId(env, ip, ua, dia);
  const path = str(b.p, 200) || '/';

  if (b.t === 'ev') {
    const nome = str(b.n, 60);
    if (!nome) return ok();
    let det = null;
    if (b.d && typeof b.d === 'object') det = Object.values(b.d).filter((x) => typeof x === 'string' || typeof x === 'number').map(String).join(' · ').slice(0, 120) || null;
    await db.prepare('INSERT INTO eventos (ts, dia, site, path, pv, nome, detalhe, vid) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)').bind(ts, dia, site, path, pv, nome, det, vid).run();
    return ok();
  }

  if (b.t !== 'pv') return ok();
  const u = b.u && typeof b.u === 'object' ? b.u : {};
  const utm = { s: str(u.source, 80), m: str(u.medium, 80), c: str(u.campaign, 80), ct: str(u.content, 80) };
  let ref = null;
  try { if (b.r) { const r = new URL(b.r); ref = (r.hostname + r.pathname).slice(0, 200); } } catch {}
  const org = origin(utm.s, b.r, site);
  // entrada = começo de uma visita (veio de fora ou de campanha); navegar dentro do próprio site não conta
  const internal = (org === 'Currículo' && site === 'curriculo') || (ref && /^(www\.)?gserejo\.com\.br\/(?!curriculo)/.test(ref) && site === 'landing');
  const entrada = utm.s || !internal ? 1 : 0;
  const cf = request.cf || {};
  const { disp, nav, so } = device(ua);
  await db.prepare(`INSERT OR IGNORE INTO visitas (pv, ts, dia, site, path, entrada, origem, ref, utm_source, utm_medium, utm_campaign, utm_content, pais, cidade, uf, disp, nav, so, idioma, vid)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)`)
    .bind(pv, ts, dia, site, path, entrada, internal ? null : org, ref, utm.s, utm.m, utm.c, utm.ct, cf.country || null, cf.city || null, cf.regionCode || null, disp, nav, so, str(b.l, 12), vid).run();
  return ok();
}
