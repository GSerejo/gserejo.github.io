// Aba "Notebook" da página /vendas (precisa do ADMIN_TOKEN): parcelas da compra do notebook no cartão
// e o cofrinho que paga parte de cada parcela. Tudo fica num registro só em vendas_config (chave 'notebook').
// Nenhum valor fica no código: o plano é cadastrado na própria aba.
// GET → { hoje, plano }   (plano = null até ser cadastrado)
// POST { acao: plano_salvar | parcela_pagar | parcela_desfazer, ... }
// Valores em centavos.
import { json, authorized, authMsg, clean } from '../_lib.js';
import { ensureVendas, hoje, getConfig, setConfig } from '../_vendas.js';

const NO_STORE = { 'cache-control': 'no-store' };
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const MES = /^\d{4}-\d{2}$/;
const int = (v, min, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : null; };

const plano = async (db) => (await getConfig(db, 'notebook')) || null;
const resposta = async (db) => json({ hoje: hoje(), plano: await plano(db) }, 200, NO_STORE);

export async function onRequestGet({ request, env }) {
  if (!authorized(request, env)) return json({ erro: authMsg(env) }, 401, NO_STORE);
  if (!env.DB) return json({ erro: 'Banco de dados não configurado.' }, 503, NO_STORE);
  await ensureVendas(env.DB);
  return resposta(env.DB);
}

export async function onRequestPost({ request, env }) {
  if (!authorized(request, env)) return json({ erro: authMsg(env) }, 401, NO_STORE);
  if (!env.DB) return json({ erro: 'Banco de dados não configurado.' }, 503, NO_STORE);
  const db = env.DB;
  await ensureVendas(db);
  const b = await request.json().catch(() => ({}));
  const atual = await plano(db);

  if (b.acao === 'plano_salvar') {
    const p = b.plano || {};
    const novo = {
      nome: clean(p.nome, 60) || 'Notebook',
      parcelas: int(p.parcelas, 1, 48),
      valor: int(p.valor, 1, 1e9),
      cofrinho: int(p.cofrinho ?? 0, 0, 1e10),
      por_parcela: int(p.por_parcela ?? 0, 0, 1e9),
      fechamento: int(p.fechamento, 1, 31),
      vence: p.vence ? int(p.vence, 1, 31) : null,
      compra: DIA.test(p.compra || '') ? p.compra : null,
      primeira: MES.test(p.primeira || '') ? p.primeira : null
    };
    if (!novo.parcelas || !novo.valor) return json({ erro: 'Informe o número de parcelas e o valor de cada uma.' }, 400, NO_STORE);
    if (!novo.fechamento) return json({ erro: 'Informe o dia em que a fatura fecha.' }, 400, NO_STORE);
    if (!novo.primeira) return json({ erro: 'Informe em qual fatura caiu a 1ª parcela.' }, 400, NO_STORE);
    if (novo.cofrinho === null || novo.por_parcela === null) return json({ erro: 'Valor do cofrinho inválido.' }, 400, NO_STORE);
    // parcelas já marcadas como pagas continuam; as que passaram do novo total saem
    const pagas = {};
    for (const [n, v] of Object.entries(atual?.pagas || {})) if (+n <= novo.parcelas) pagas[n] = v;
    await setConfig(db, 'notebook', { ...novo, pagas });
    return resposta(db);
  }

  if (!atual) return json({ erro: 'Cadastre a compra primeiro.' }, 400, NO_STORE);

  if (b.acao === 'parcela_pagar') {
    const n = int(b.n, 1, atual.parcelas);
    const dia = DIA.test(b.dia || '') ? b.dia : hoje();
    const cofrinho = int(b.cofrinho ?? 0, 0, 1e9), bolso = int(b.bolso ?? 0, 0, 1e9);
    if (!n) return json({ erro: 'Parcela inválida.' }, 400, NO_STORE);
    if (cofrinho === null || bolso === null) return json({ erro: 'Valores inválidos.' }, 400, NO_STORE);
    const usado = Object.entries(atual.pagas || {}).reduce((a, [k, v]) => a + (+k === n ? 0 : v.cofrinho || 0), 0);
    if (usado + cofrinho > atual.cofrinho) return json({ erro: 'O cofrinho não tem esse valor. Diminua a parte do cofrinho.' }, 400, NO_STORE);
    await setConfig(db, 'notebook', { ...atual, pagas: { ...(atual.pagas || {}), [n]: { dia, cofrinho, bolso } } });
    return resposta(db);
  }

  if (b.acao === 'parcela_desfazer') {
    const n = int(b.n, 1, atual.parcelas);
    if (!n) return json({ erro: 'Parcela inválida.' }, 400, NO_STORE);
    const pagas = { ...(atual.pagas || {}) }; delete pagas[n];
    await setConfig(db, 'notebook', { ...atual, pagas });
    return resposta(db);
  }

  return json({ erro: 'Ação desconhecida.' }, 400, NO_STORE);
}
