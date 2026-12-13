// Volta do login no Mercado Livre: troca o código pelo acesso e guarda no D1 (vendas_config "ml").
import { ensureVendas, getConfig, setConfig, delConfig, mlSincronizar, mlRedirect } from '../../_vendas.js';

const volta = (request, q) => Response.redirect(new URL('/vendas/?' + new URLSearchParams(q), request.url).toString(), 302);

export async function onRequestGet({ request, env }) {
  const db = env.DB;
  const q = new URL(request.url).searchParams;
  if (!db || !env.ML_CLIENT_ID || !env.ML_CLIENT_SECRET) return volta(request, { ml: 'erro', msg: 'Integração não configurada no Cloudflare.' });
  await ensureVendas(db);
  const st = await getConfig(db, 'ml_state');
  await delConfig(db, 'ml_state');
  if (q.get('error')) return volta(request, { ml: 'erro', msg: 'Autorização cancelada no Mercado Livre.' });
  if (!st || st.s !== q.get('state') || Date.now() > st.exp || !q.get('code')) return volta(request, { ml: 'erro', msg: 'O pedido de conexão expirou. Tente de novo.' });

  const r = await fetch('https://api.mercadolibre.com/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: env.ML_CLIENT_ID, client_secret: env.ML_CLIENT_SECRET, code: q.get('code'), redirect_uri: mlRedirect(request) })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) return volta(request, { ml: 'erro', msg: j.message || 'O Mercado Livre recusou a conexão.' });

  let nickname = null;
  try {
    const me = await fetch('https://api.mercadolibre.com/users/me', { headers: { authorization: 'Bearer ' + j.access_token } }).then((x) => x.json());
    nickname = me.nickname || null;
  } catch {}
  await setConfig(db, 'ml', { access_token: j.access_token, refresh_token: j.refresh_token, user_id: j.user_id, nickname, expira: Date.now() + (j.expires_in || 21600) * 1000, conectado: Date.now() });
  try { await mlSincronizar(env, db, true); } catch {}
  return volta(request, { ml: 'ok' });
}
