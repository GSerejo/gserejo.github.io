// Vendas (página /vendas): banco D1 "DB", tabelas vendas_*. Valores em centavos.
// Estoque: "casa" (com você) e "clinica". Produzir entra em casa; levar para a clínica tira de casa e põe lá;
// venda na clínica sai da clínica; venda no Mercado Livre sai de casa.
import { diaBR } from './_lib.js';

let ready = null;
export function ensureVendas(db) {
  if (!ready) {
    ready = db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS vendas_produtos (id TEXT PRIMARY KEY, nome TEXT NOT NULL, preco_clinica INTEGER NOT NULL DEFAULT 0, ml_itens TEXT DEFAULT '', criado INTEGER)`),
      db.prepare(`INSERT OR IGNORE INTO vendas_produtos (id, nome, preco_clinica, ml_itens, criado) VALUES ('suporte-dialise', 'Suporte de diálise', 5000, '', ?1)`).bind(Date.now()),
      db.prepare(`CREATE TABLE IF NOT EXISTS vendas (id INTEGER PRIMARY KEY AUTOINCREMENT, produto TEXT NOT NULL, canal TEXT NOT NULL, dia TEXT NOT NULL, cliente TEXT, qtd INTEGER NOT NULL DEFAULT 1, valor INTEGER NOT NULL DEFAULT 0, taxa INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ok', ml_pedido TEXT UNIQUE, ml_item TEXT, obs TEXT, criado INTEGER, alterado INTEGER)`),
      db.prepare('CREATE INDEX IF NOT EXISTS vendas_dia ON vendas(produto, dia)'),
      db.prepare(`CREATE TABLE IF NOT EXISTS vendas_estoque (id INTEGER PRIMARY KEY AUTOINCREMENT, produto TEXT NOT NULL, dia TEXT NOT NULL, tipo TEXT NOT NULL, local TEXT, qtd INTEGER NOT NULL, obs TEXT, criado INTEGER)`),
      db.prepare('CREATE TABLE IF NOT EXISTS vendas_config (k TEXT PRIMARY KEY, v TEXT)')
    ]).then(() => db.prepare('ALTER TABLE vendas ADD COLUMN ml_titulo TEXT').run().catch(() => {}))
      .catch((e) => { ready = null; throw e; });
  }
  return ready;
}

export const hoje = () => diaBR(Date.now());

export async function getConfig(db, k) {
  const r = await db.prepare('SELECT v FROM vendas_config WHERE k = ?1').bind(k).first();
  if (!r) return null;
  try { return JSON.parse(r.v); } catch { return null; }
}
export const setConfig = (db, k, v) =>
  db.prepare('INSERT INTO vendas_config (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, JSON.stringify(v)).run();
export const delConfig = (db, k) => db.prepare('DELETE FROM vendas_config WHERE k = ?1').bind(k).run();

// ---------- Mercado Livre ----------
const ML_API = 'https://api.mercadolibre.com';
export const ML_AUTH = 'https://auth.mercadolivre.com.br/authorization';
export const mlRedirect = (request) => new URL('/api/ml/retorno', request.url).origin + '/api/ml/retorno';

// pedidos que contam como venda; os outros (cancelado, aguardando pagamento) ficam fora das contas
export const ML_CONTA = ['paid', 'partially_refunded'];

export async function mlToken(env, db, force = false) {
  const t = await getConfig(db, 'ml');
  if (!t || !t.refresh_token) return null;
  if (!force && t.access_token && Date.now() < t.expira - 5 * 60e3) return t;
  const r = await fetch(`${ML_API}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: env.ML_CLIENT_ID, client_secret: env.ML_CLIENT_SECRET, refresh_token: t.refresh_token })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    // outra requisição pode ter renovado ao mesmo tempo (o refresh_token só vale uma vez): relê antes de desistir
    const again = await getConfig(db, 'ml');
    if (again && again.access_token && again.refresh_token !== t.refresh_token && Date.now() < again.expira) return again;
    await setConfig(db, 'ml', { ...t, erro: j.message || j.error || 'Não foi possível renovar o acesso. Conecte de novo.' });
    return null;
  }
  const nt = { ...t, access_token: j.access_token, refresh_token: j.refresh_token || t.refresh_token, expira: Date.now() + (j.expires_in || 21600) * 1000, erro: null };
  await setConfig(db, 'ml', nt);
  return nt;
}

export async function mlGet(env, db, path) {
  let t = await mlToken(env, db);
  if (!t) throw new Error('Mercado Livre desconectado.');
  let r = await fetch(ML_API + path, { headers: { authorization: 'Bearer ' + t.access_token, accept: 'application/json' } });
  if (r.status === 401) {
    t = await mlToken(env, db, true);
    if (!t) throw new Error('Mercado Livre desconectado.');
    r = await fetch(ML_API + path, { headers: { authorization: 'Bearer ' + t.access_token, accept: 'application/json' } });
  }
  if (!r.ok) throw new Error(`Mercado Livre respondeu ${r.status} em ${path.split('?')[0]}`);
  return r.json();
}

// produto de um anúncio: o que tiver o anúncio na lista. Se nenhum produto tiver anúncios cadastrados, vai tudo
// para o primeiro (como era no começo); se algum tiver, anúncio fora das listas vira "outros" (não mexe no estoque).
export const OUTROS = 'outros-ml';
export function produtoDoItem(prods, id) {
  const lista = (p) => String(p.ml_itens || '').split(/[\s,]+/).filter(Boolean);
  const p = prods.find((x) => lista(x).includes(id));
  if (p) return p.id;
  return prods.some((x) => lista(x).length) ? OUTROS : (prods[0] || {}).id;
}

// grava (ou atualiza) um pedido do Mercado Livre como venda
export async function mlSalvarPedido(db, o) {
  const prods = (await db.prepare('SELECT id, ml_itens FROM vendas_produtos ORDER BY criado').all()).results;
  const itens = o.order_items || [];
  let qtd = 0, valor = 0, taxa = 0, itemId = null, produto = null, titulo = null;
  for (const it of itens) {
    const id = it.item && it.item.id;
    const p = produtoDoItem(prods, id);
    if (!produto) { produto = p; itemId = id; titulo = (it.item && it.item.title) || null; }
    if (p !== produto) continue;
    qtd += it.quantity || 0;
    valor += Math.round((it.unit_price || 0) * (it.quantity || 0) * 100);
    taxa += Math.round((it.sale_fee || 0) * (it.quantity || 0) * 100);
  }
  if (!produto) return null;
  const b = o.buyer || {};
  const cliente = [b.first_name, b.last_name].filter(Boolean).join(' ') || b.nickname || null;
  const dia = diaBR(Date.parse(o.date_closed || o.date_created) || Date.now());
  const status = ML_CONTA.includes(o.status) ? 'ok' : o.status === 'cancelled' || o.status === 'invalid' ? 'cancelada' : 'pendente';
  const now = Date.now();
  await db.prepare(`INSERT INTO vendas (produto, canal, dia, cliente, qtd, valor, taxa, status, ml_pedido, ml_item, ml_titulo, criado, alterado)
      VALUES (?1, 'ml', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?11, ?10, ?10)
      ON CONFLICT(ml_pedido) DO UPDATE SET produto = excluded.produto, qtd = excluded.qtd, valor = excluded.valor, taxa = excluded.taxa, status = excluded.status,
        ml_item = COALESCE(excluded.ml_item, vendas.ml_item), ml_titulo = COALESCE(excluded.ml_titulo, vendas.ml_titulo),
        cliente = COALESCE(excluded.cliente, vendas.cliente), alterado = excluded.alterado`)
    .bind(produto, dia, cliente, qtd, valor, taxa, status, String(o.id), itemId, now, titulo).run();
  return { id: o.id, status, qtd };
}

// refaz o produto das vendas do Mercado Livre já gravadas (depois de mudar a lista de anúncios)
export async function mlReclassificar(db) {
  const prods = (await db.prepare('SELECT id, ml_itens FROM vendas_produtos ORDER BY criado').all()).results;
  const vs = (await db.prepare(`SELECT id, produto, ml_item FROM vendas WHERE canal = 'ml' AND ml_item IS NOT NULL`).all()).results;
  const ups = vs.map((v) => [v, produtoDoItem(prods, v.ml_item)]).filter(([v, p]) => p && p !== v.produto)
    .map(([v, p]) => db.prepare('UPDATE vendas SET produto = ?1 WHERE id = ?2').bind(p, v.id));
  if (ups.length) await db.batch(ups);
}

// puxa pedidos recentes (ou todos, com historico = true)
export async function mlSincronizar(env, db, historico = false) {
  const t = await mlToken(env, db);
  if (!t) throw new Error('Mercado Livre desconectado.');
  let offset = 0, total = 0, salvos = 0;
  const max = historico ? 2000 : 50;
  do {
    const j = await mlGet(env, db, `/orders/search?seller=${t.user_id}&sort=date_desc&limit=50&offset=${offset}`);
    total = (j.paging && j.paging.total) || 0;
    for (const o of j.results || []) if (await mlSalvarPedido(db, o)) salvos++;
    offset += 50;
  } while (offset < Math.min(total, max));
  await setConfig(db, 'ml', { ...(await getConfig(db, 'ml')), sincronizado: Date.now() });
  return { salvos, total };
}
