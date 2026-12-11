// Links de campanha (UTM) salvos no painel, com link curto gserejo.com.br/l/<nome>
// GET → lista com visitas de cada um · POST { acao: 'criar', ... } | { acao: 'remover', slug }
import { json, authorized, authMsg, readList, writeList, ensureSchema, clean } from '../_lib.js';

const NO_STORE = { 'cache-control': 'no-store' };
const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;

async function withStats(env, links) {
  if (!env.DB || !links.length) return links;
  await ensureSchema(env.DB);
  const { results } = await env.DB.prepare(`SELECT site, utm_source s, COALESCE(utm_medium,'') m, COALESCE(utm_campaign,'') c, COALESCE(utm_content,'') ct,
      COUNT(*) visitas, COUNT(DISTINCT vid) pessoas, MAX(ts) ultima FROM visitas WHERE utm_source IS NOT NULL GROUP BY 1,2,3,4,5`).all();
  return links.map((l) => {
    const r = results.find((x) => x.site === l.site && x.s === l.fonte && x.m === (l.meio || '') && x.c === (l.campanha || '') && x.ct === (l.conteudo || ''));
    return { ...l, visitas: r ? r.visitas : 0, pessoas: r ? r.pessoas : 0, ultima: r ? r.ultima : null };
  });
}

export async function onRequest({ request, env }) {
  const kv = env.AVALIACOES;
  if (!kv || !env.ADMIN_TOKEN) return json({ erro: 'Configure o KV AVALIACOES e o segredo ADMIN_TOKEN.' }, 503, NO_STORE);
  if (!authorized(request, env)) return json({ erro: authMsg(env) }, 401, NO_STORE);
  let links = await readList(kv, 'links');
  if (request.method === 'GET') return json({ links: await withStats(env, links) }, 200, NO_STORE);
  if (request.method !== 'POST') return json({ erro: 'Método não suportado.' }, 405, NO_STORE);

  let b;
  try { b = await request.json(); } catch { return json({ erro: 'Pedido inválido.' }, 400, NO_STORE); }
  if (b.acao === 'remover') {
    links = links.filter((l) => l.id !== b.id);
  } else if (b.acao === 'criar') {
    let url;
    try { url = new URL(b.url); } catch { return json({ erro: 'Endereço inválido.' }, 400, NO_STORE); }
    if (!/(^|\.)gserejo\.com\.br$/.test(url.hostname)) return json({ erro: 'O destino precisa ser no gserejo.com.br.' }, 400, NO_STORE);
    const fonte = clean(url.searchParams.get('utm_source'), 80);
    if (!fonte) return json({ erro: 'Escolha de onde vem o link (origem).' }, 400, NO_STORE);
    const slug = String(b.slug || '').toLowerCase();
    if (slug && !SLUG.test(slug)) return json({ erro: 'O link curto só pode ter letras minúsculas, números e hífen (2 a 40).' }, 400, NO_STORE);
    if (slug && links.some((l) => l.slug === slug)) return json({ erro: 'Já existe um link curto com esse nome.' }, 409, NO_STORE);
    links.unshift({
      id: crypto.randomUUID(), slug: slug || null, nome: clean(b.nome, 80) || fonte, url: url.toString(),
      site: url.pathname.startsWith('/curriculo') ? 'curriculo' : 'landing',
      fonte, meio: clean(url.searchParams.get('utm_medium'), 80), campanha: clean(url.searchParams.get('utm_campaign'), 80), conteudo: clean(url.searchParams.get('utm_content'), 80),
      criado: new Date().toISOString()
    });
    links = links.slice(0, 300);
  } else {
    return json({ erro: 'Ação desconhecida.' }, 400, NO_STORE);
  }
  await writeList(kv, 'links', links);
  return json({ links: await withStats(env, links) }, 200, NO_STORE);
}
