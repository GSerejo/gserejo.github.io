// Avisos do Mercado Livre (tópico orders_v2): a cada venda nova ou mudança, busca o pedido e atualiza o contador.
// Precisa responder 200 rápido; o trabalho continua em segundo plano.
import { ensureVendas, getConfig, mlGet, mlSalvarPedido } from '../../_vendas.js';

export const onRequestGet = () => new Response('ok');

export async function onRequestPost({ request, env, waitUntil }) {
  let b = {};
  try { b = await request.json(); } catch {}
  const db = env.DB;
  if (db && env.ML_CLIENT_ID && /^orders/.test(b.topic || '') && /^\/orders\/\d+$/.test(b.resource || '')) {
    waitUntil((async () => {
      await ensureVendas(db);
      const t = await getConfig(db, 'ml');
      // só aceita avisos da conta conectada; o pedido é lido direto da API, então um aviso falso não grava nada
      if (!t || String(t.user_id) !== String(b.user_id)) return;
      const o = await mlGet(env, db, b.resource);
      await mlSalvarPedido(db, o);
    })().catch(() => {}));
  }
  return new Response('ok');
}
