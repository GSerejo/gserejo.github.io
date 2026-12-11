// Painel de moderação (/admin/). Precisa do segredo ADMIN_TOKEN no Cloudflare Pages.
// GET  → pendentes e aprovadas · POST { acao: 'aprovar' | 'recusar' | 'remover', id }
import { json, readList, writeList, authorized, authMsg } from '../_lib.js';

const NO_STORE = { 'cache-control': 'no-store' };

export async function onRequest({ request, env }) {
  const kv = env.AVALIACOES;
  if (!kv || !env.ADMIN_TOKEN) return json({ erro: 'Configure o KV AVALIACOES e o segredo ADMIN_TOKEN.' }, 503, NO_STORE);
  if (!authorized(request, env)) return json({ erro: authMsg(env) }, 401, NO_STORE);

  if (request.method === 'GET') {
    const [pendentes, aprovadas] = await Promise.all([readList(kv, 'pendentes'), readList(kv, 'aprovadas')]);
    return json({ pendentes, aprovadas }, 200, NO_STORE);
  }
  if (request.method !== 'POST') return json({ erro: 'Método não suportado.' }, 405, NO_STORE);

  let b;
  try { b = await request.json(); } catch { return json({ erro: 'Pedido inválido.' }, 400, NO_STORE); }
  const pend = await readList(kv, 'pendentes');
  const apr = await readList(kv, 'aprovadas');

  if (b.acao === 'aprovar' || b.acao === 'recusar') {
    const i = pend.findIndex((r) => r.id === b.id);
    if (i < 0) return json({ erro: 'Avaliação não encontrada.' }, 404, NO_STORE);
    const [r] = pend.splice(i, 1);
    if (b.acao === 'aprovar') { apr.unshift(r); await writeList(kv, 'aprovadas', apr); }
    await writeList(kv, 'pendentes', pend);
  } else if (b.acao === 'remover') {
    const i = apr.findIndex((r) => r.id === b.id);
    if (i < 0) return json({ erro: 'Avaliação não encontrada.' }, 404, NO_STORE);
    apr.splice(i, 1);
    await writeList(kv, 'aprovadas', apr);
  } else {
    return json({ erro: 'Ação desconhecida.' }, 400, NO_STORE);
  }
  return json({ ok: true, pendentes: pend, aprovadas: apr }, 200, NO_STORE);
}
