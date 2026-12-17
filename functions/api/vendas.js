// Página /vendas (precisa do ADMIN_TOKEN). GET → produtos, vendas, estoque e status do Mercado Livre.
// POST { acao: venda_salvar | venda_remover | importar | estoque_mov | estoque_contagem | estoque_remover
//              | produto_salvar | ml_conectar | ml_sincronizar | ml_desconectar, ... }
import { json, authorized, authMsg, clean } from '../_lib.js';
import { ensureVendas, hoje, getConfig, setConfig, delConfig, mlSincronizar, mlReclassificar, mlRedirect, ML_AUTH } from '../_vendas.js';

const NO_STORE = { 'cache-control': 'no-store' };
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const int = (v, min, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : null; };
const TIPOS = ['producao', 'envio', 'retorno'];

async function estoque(db, produto) {
  const m = await db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN tipo='producao' THEN qtd WHEN tipo='retorno' THEN qtd WHEN tipo='envio' THEN -qtd WHEN tipo='ajuste' AND local='casa' THEN qtd END),0) casa,
      COALESCE(SUM(CASE WHEN tipo='envio' THEN qtd WHEN tipo='retorno' THEN -qtd WHEN tipo='ajuste' AND local='clinica' THEN qtd END),0) clinica
    FROM vendas_estoque WHERE produto = ?1`).bind(produto).first();
  const v = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN canal='ml' THEN qtd END),0) ml, COALESCE(SUM(CASE WHEN canal='clinica' THEN qtd END),0) clinica
    FROM vendas WHERE produto = ?1 AND status = 'ok'`).bind(produto).first();
  return { casa: m.casa - v.ml, clinica: m.clinica - v.clinica };
}

async function mlStatus(env, db) {
  const configurado = !!(env.ML_CLIENT_ID && env.ML_CLIENT_SECRET);
  const t = await getConfig(db, 'ml');
  return {
    configurado,
    retorno: null,
    conectado: !!(t && t.refresh_token),
    conta: t ? t.nickname || null : null,
    sincronizado: t ? t.sincronizado || null : null,
    erro: t ? t.erro || null : null
  };
}

async function tudo(env, db, request) {
  const produtos = (await db.prepare('SELECT id, nome, preco_clinica, ml_itens FROM vendas_produtos ORDER BY criado').all()).results;
  const vendas = (await db.prepare('SELECT id, produto, canal, dia, cliente, qtd, valor, taxa, status, ml_pedido, ml_item, ml_titulo, obs FROM vendas ORDER BY dia DESC, id DESC').all()).results;
  const movs = (await db.prepare('SELECT id, produto, dia, tipo, local, qtd, obs FROM vendas_estoque ORDER BY dia DESC, id DESC').all()).results;
  const est = {};
  for (const p of produtos) est[p.id] = await estoque(db, p.id);
  const ml = await mlStatus(env, db);
  ml.retorno = mlRedirect(request);
  return { hoje: hoje(), produtos, vendas, movs, estoque: est, ml };
}

export async function onRequest({ request, env }) {
  if (!env.ADMIN_TOKEN) return json({ erro: 'Configure o segredo ADMIN_TOKEN.' }, 503, NO_STORE);
  if (!authorized(request, env)) return json({ erro: authMsg(env) }, 401, NO_STORE);
  const db = env.DB;
  if (!db) return json({ erro: 'O banco D1 "DB" não está ligado ao site.' }, 503, NO_STORE);
  await ensureVendas(db);

  if (request.method === 'GET') {
    // sincroniza sozinho ao abrir a página (se passou mais de 10 min), além dos avisos do Mercado Livre
    const t = await getConfig(db, 'ml');
    if (t && t.refresh_token && env.ML_CLIENT_ID && (!t.sincronizado || Date.now() - t.sincronizado > 10 * 60e3)) {
      try { await mlSincronizar(env, db); } catch (e) { await setConfig(db, 'ml', { ...(await getConfig(db, 'ml')), erro: e.message, sincronizado: Date.now() }); }
    }
    return json(await tudo(env, db, request), 200, NO_STORE);
  }
  if (request.method !== 'POST') return json({ erro: 'Método não suportado.' }, 405, NO_STORE);

  let b;
  try { b = await request.json(); } catch { return json({ erro: 'Pedido inválido.' }, 400, NO_STORE); }
  const now = Date.now();
  const prod = await db.prepare('SELECT id FROM vendas_produtos WHERE id = ?1').bind(String(b.produto || '')).first();
  const precisaProduto = ['venda_salvar', 'importar', 'estoque_mov', 'estoque_contagem'].includes(b.acao);
  if (precisaProduto && !prod) return json({ erro: 'Produto não encontrado.' }, 400, NO_STORE);

  if (b.acao === 'venda_salvar') {
    const dia = DIA.test(b.dia) ? b.dia : null, qtd = int(b.qtd, 0, 10000), valor = int(b.valor, 0, 1e9);
    if (!dia || qtd === null || valor === null) return json({ erro: 'Confira a data, a quantidade e o valor.' }, 400, NO_STORE);
    const cliente = clean(b.cliente, 120) || null, obs = clean(b.obs, 300) || null;
    if (b.id) {
      const r = await db.prepare(`UPDATE vendas SET dia=?1, cliente=?2, qtd=?3, valor=?4, obs=?5, alterado=?6 WHERE id=?7 AND canal='clinica'`)
        .bind(dia, cliente, qtd, valor, obs, now, int(b.id, 1, 1e12)).run();
      if (!r.meta || !r.meta.changes) return json({ erro: 'Venda não encontrada.' }, 404, NO_STORE);
    } else {
      await db.prepare(`INSERT INTO vendas (produto, canal, dia, cliente, qtd, valor, status, obs, criado, alterado) VALUES (?1,'clinica',?2,?3,?4,?5,'ok',?6,?7,?7)`)
        .bind(prod.id, dia, cliente, qtd, valor, obs, now).run();
    }
  } else if (b.acao === 'venda_remover') {
    await db.prepare(`DELETE FROM vendas WHERE id = ?1 AND canal = 'clinica'`).bind(int(b.id, 1, 1e12)).run();
  } else if (b.acao === 'importar') {
    const linhas = Array.isArray(b.linhas) ? b.linhas.slice(0, 2000) : [];
    let novas = 0, repetidas = 0;
    for (const l of linhas) {
      const dia = DIA.test(l.dia) ? l.dia : null, qtd = int(l.qtd, 0, 10000), valor = int(l.valor, 0, 1e9);
      if (!dia || qtd === null || valor === null) continue;
      const cliente = clean(l.cliente, 120) || null;
      const dup = await db.prepare(`SELECT id FROM vendas WHERE produto=?1 AND canal='clinica' AND dia=?2 AND COALESCE(cliente,'')=?3 AND qtd=?4 AND valor=?5`)
        .bind(prod.id, dia, cliente || '', qtd, valor).first();
      if (dup) { repetidas++; continue; }
      await db.prepare(`INSERT INTO vendas (produto, canal, dia, cliente, qtd, valor, status, criado, alterado) VALUES (?1,'clinica',?2,?3,?4,?5,'ok',?6,?6)`)
        .bind(prod.id, dia, cliente, qtd, valor, now).run();
      novas++;
    }
    return json({ ok: true, novas, repetidas, ...(await tudo(env, db, request)) }, 200, NO_STORE);
  } else if (b.acao === 'estoque_mov') {
    const dia = DIA.test(b.dia) ? b.dia : hoje(), qtd = int(b.qtd, 1, 100000);
    if (!TIPOS.includes(b.tipo) || !qtd) return json({ erro: 'Confira o tipo e a quantidade.' }, 400, NO_STORE);
    await db.prepare('INSERT INTO vendas_estoque (produto, dia, tipo, qtd, obs, criado) VALUES (?1,?2,?3,?4,?5,?6)')
      .bind(prod.id, dia, b.tipo, qtd, clean(b.obs, 200) || null, now).run();
  } else if (b.acao === 'estoque_contagem') {
    const local = b.local === 'clinica' ? 'clinica' : 'casa', alvo = int(b.qtd, 0, 100000);
    if (alvo === null) return json({ erro: 'Informe quantas peças você contou.' }, 400, NO_STORE);
    const atual = (await estoque(db, prod.id))[local];
    if (alvo !== atual) {
      await db.prepare(`INSERT INTO vendas_estoque (produto, dia, tipo, local, qtd, obs, criado) VALUES (?1,?2,'ajuste',?3,?4,?5,?6)`)
        .bind(prod.id, hoje(), local, alvo - atual, `Contagem: ${alvo} (antes ${atual})`, now).run();
    }
  } else if (b.acao === 'estoque_remover') {
    await db.prepare('DELETE FROM vendas_estoque WHERE id = ?1').bind(int(b.id, 1, 1e12)).run();
  } else if (b.acao === 'produto_salvar') {
    const id = String(b.id || ''), nome = clean(b.nome, 80), preco = int(b.preco_clinica, 0, 1e9);
    const itens = clean(b.ml_itens, 400).toUpperCase().split(/[\s,;]+/).filter((x) => /^MLB\d+$/.test(x)).join(',');
    if (!nome || preco === null) return json({ erro: 'Confira o nome e o preço.' }, 400, NO_STORE);
    const r = await db.prepare('UPDATE vendas_produtos SET nome=?1, preco_clinica=?2, ml_itens=?3 WHERE id=?4').bind(nome, preco, itens, id).run();
    if (!r.meta || !r.meta.changes) return json({ erro: 'Produto não encontrado.' }, 404, NO_STORE);
    await mlReclassificar(db);
  } else if (b.acao === 'ml_conectar') {
    if (!env.ML_CLIENT_ID || !env.ML_CLIENT_SECRET) return json({ erro: 'Cadastre ML_CLIENT_ID e ML_CLIENT_SECRET no Cloudflare primeiro.' }, 400, NO_STORE);
    const state = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
    await setConfig(db, 'ml_state', { s: state, exp: now + 15 * 60e3 });
    const u = new URL(ML_AUTH);
    u.search = new URLSearchParams({ response_type: 'code', client_id: env.ML_CLIENT_ID, redirect_uri: mlRedirect(request), state }).toString();
    return json({ ok: true, url: u.toString() }, 200, NO_STORE);
  } else if (b.acao === 'ml_sincronizar') {
    try {
      const r = await mlSincronizar(env, db, !!b.historico);
      return json({ ok: true, ...r, ...(await tudo(env, db, request)) }, 200, NO_STORE);
    } catch (e) {
      return json({ erro: e.message }, 502, NO_STORE);
    }
  } else if (b.acao === 'ml_desconectar') {
    await delConfig(db, 'ml');
  } else {
    return json({ erro: 'Ação desconhecida.' }, 400, NO_STORE);
  }
  return json({ ok: true, ...(await tudo(env, db, request)) }, 200, NO_STORE);
}
