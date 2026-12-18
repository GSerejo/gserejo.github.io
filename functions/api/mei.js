// Aba "CDS · MEI" da página /vendas (precisa do ADMIN_TOKEN): horas extras e notas fiscais (NFS-e) do MEI.
// GET → { hoje, config, horas, notas, itens }  (horas extras são lançadas à mão, por dia)
// POST { acao: horas_salvar | horas_remover | nota_salvar | nota_remover | notas_importar
//              | item_salvar | item_remover | config_salvar, ... }
// Valores em centavos. O valor da hora é salário ÷ horas do mês (2.500 ÷ 168 = R$ 14,88).
import { json, authorized, authMsg, clean } from '../_lib.js';
import { ensureVendas, hoje, getConfig, setConfig } from '../_vendas.js';

const NO_STORE = { 'cache-control': 'no-store' };
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const MES = /^\d{4}-\d{2}$/;
const int = (v, min, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : null; };
const TIPOS_NOTA = ['servico', 'vt', 'outro'];

export const MEI_PADRAO = {
  salario: 250000,
  horas_mes: 168,
  vt: 0,
  tomador_nome: 'CDS SOLUTIONS LTDA',
  tomador_cnpj: '61.458.397/0001-54',
  descricao: 'Serviços prestados no mês de {mes}.',
  descricao_vt: 'Vale-transporte referente ao mês de {mes}.',
  ctrib: '170101',
  nbs: '114011900',
  limite: 8100000
};

let ready = null;
function ensureMei(db) {
  if (!ready) {
    ready = ensureVendas(db).then(() => db.batch([
      // horas extras lançadas por dia, em minutos (negativo = saiu mais cedo)
      db.prepare(`CREATE TABLE IF NOT EXISTS mei_horas (dia TEXT PRIMARY KEY, minutos INTEGER NOT NULL, obs TEXT, alterado INTEGER)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS mei_notas (id INTEGER PRIMARY KEY AUTOINCREMENT, competencia TEXT NOT NULL, tipo TEXT NOT NULL DEFAULT 'servico', numero INTEGER, emitida TEXT, valor INTEGER NOT NULL DEFAULT 0, descricao TEXT, chave TEXT UNIQUE, pago TEXT, obs TEXT, criado INTEGER)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS mei_itens (id INTEGER PRIMARY KEY AUTOINCREMENT, competencia TEXT NOT NULL, descricao TEXT NOT NULL, valor INTEGER NOT NULL DEFAULT 0, criado INTEGER)`)
    ])).catch((e) => { ready = null; throw e; });
  }
  return ready;
}


async function config(db) {
  return { ...MEI_PADRAO, ...((await getConfig(db, 'mei')) || {}) };
}

async function tudo(db) {
  const [horas, notas, itens] = await Promise.all([
    db.prepare('SELECT dia, minutos, obs FROM mei_horas ORDER BY dia DESC').all(),
    db.prepare('SELECT id, competencia, tipo, numero, emitida, valor, descricao, chave, pago, obs FROM mei_notas ORDER BY competencia DESC, emitida DESC, id DESC').all(),
    db.prepare('SELECT id, competencia, descricao, valor FROM mei_itens ORDER BY competencia DESC, id').all()
  ]);
  return { hoje: hoje(), config: await config(db), horas: horas.results, notas: notas.results, itens: itens.results };
}

function notaCampos(n) {
  const competencia = MES.test(n.competencia) ? n.competencia : null;
  const valor = int(n.valor, 0, 1e10);
  if (!competencia || valor === null) return null;
  const chave = String(n.chave || '').replace(/\D/g, '');
  return {
    competencia,
    tipo: TIPOS_NOTA.includes(n.tipo) ? n.tipo : 'servico',
    numero: int(n.numero, 1, 1e12),
    emitida: DIA.test(n.emitida) ? n.emitida : null,
    valor,
    descricao: clean(n.descricao, 500) || null,
    chave: chave.length >= 40 && chave.length <= 60 ? chave : null,
    pago: DIA.test(n.pago) ? n.pago : null,
    obs: clean(n.obs, 1500) || null
  };
}

export async function onRequest({ request, env }) {
  if (!env.ADMIN_TOKEN) return json({ erro: 'Configure o segredo ADMIN_TOKEN.' }, 503, NO_STORE);
  if (!authorized(request, env)) return json({ erro: authMsg(env) }, 401, NO_STORE);
  const db = env.DB;
  if (!db) return json({ erro: 'O banco D1 "DB" não está ligado ao site.' }, 503, NO_STORE);
  await ensureMei(db);

  if (request.method === 'GET') return json(await tudo(db), 200, NO_STORE);
  if (request.method !== 'POST') return json({ erro: 'Método não suportado.' }, 405, NO_STORE);

  let b;
  try { b = await request.json(); } catch { return json({ erro: 'Pedido inválido.' }, 400, NO_STORE); }
  const now = Date.now();
  const extra = {};

  if (b.acao === 'horas_salvar') {
    const dia = DIA.test(b.dia) ? b.dia : null, minutos = int(b.minutos, -1440, 1440);
    if (!dia || minutos === null) return json({ erro: 'Confira o dia e as horas.' }, 400, NO_STORE);
    if (minutos === 0) await db.prepare('DELETE FROM mei_horas WHERE dia = ?1').bind(dia).run();
    else await db.prepare(`INSERT INTO mei_horas (dia, minutos, obs, alterado) VALUES (?1,?2,?3,?4)
        ON CONFLICT(dia) DO UPDATE SET minutos=excluded.minutos, obs=excluded.obs, alterado=excluded.alterado`)
      .bind(dia, minutos, clean(b.obs, 200) || null, now).run();
  } else if (b.acao === 'horas_remover') {
    await db.prepare('DELETE FROM mei_horas WHERE dia = ?1').bind(String(b.dia || '')).run();
  } else if (b.acao === 'nota_salvar') {
    const n = notaCampos(b);
    if (!n) return json({ erro: 'Confira a competência e o valor.' }, 400, NO_STORE);
    try {
      if (b.id) {
        const r = await db.prepare('UPDATE mei_notas SET competencia=?1, tipo=?2, numero=?3, emitida=?4, valor=?5, descricao=?6, chave=?7, pago=?8, obs=?9 WHERE id=?10')
          .bind(n.competencia, n.tipo, n.numero, n.emitida, n.valor, n.descricao, n.chave, n.pago, n.obs, int(b.id, 1, 1e12)).run();
        if (!r.meta || !r.meta.changes) return json({ erro: 'Nota não encontrada.' }, 404, NO_STORE);
      } else {
        await db.prepare('INSERT INTO mei_notas (competencia, tipo, numero, emitida, valor, descricao, chave, pago, obs, criado) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)')
          .bind(n.competencia, n.tipo, n.numero, n.emitida, n.valor, n.descricao, n.chave, n.pago, n.obs, now).run();
      }
    } catch (e) {
      if (/UNIQUE/i.test(e.message)) return json({ erro: 'Essa nota (mesma chave de acesso) já está registrada.' }, 409, NO_STORE);
      throw e;
    }
  } else if (b.acao === 'nota_pago') {
    await db.prepare('UPDATE mei_notas SET pago=?1 WHERE id=?2').bind(DIA.test(b.pago) ? b.pago : null, int(b.id, 1, 1e12)).run();
  } else if (b.acao === 'nota_remover') {
    await db.prepare('DELETE FROM mei_notas WHERE id = ?1').bind(int(b.id, 1, 1e12)).run();
  } else if (b.acao === 'notas_importar') {
    const lista = Array.isArray(b.notas) ? b.notas.slice(0, 500) : [];
    let novas = 0, repetidas = 0;
    for (const x of lista) {
      const n = notaCampos(x);
      if (!n) continue;
      // mesma chave, ou mesma competência + valor + data (sem chave ainda: veio da lista colada)
      const dup = (n.chave && await db.prepare('SELECT id FROM mei_notas WHERE chave = ?1').bind(n.chave).first())
        || await db.prepare(`SELECT id FROM mei_notas WHERE competencia=?1 AND valor=?2 AND COALESCE(emitida,'')=?3 AND (chave IS NULL OR ?4 IS NULL)`)
          .bind(n.competencia, n.valor, n.emitida || '', n.chave).first();
      if (dup) {
        // completa o que faltava (ex.: importou da lista e depois mandou o XML)
        await db.prepare('UPDATE mei_notas SET numero=COALESCE(numero,?1), descricao=COALESCE(descricao,?2), chave=COALESCE(chave,?3), emitida=COALESCE(emitida,?4) WHERE id=?5')
          .bind(n.numero, n.descricao, n.chave, n.emitida, dup.id).run().catch(() => {});
        repetidas++; continue;
      }
      if (!n.chave) {
        const quase = await db.prepare('SELECT id FROM mei_notas WHERE competencia=?1 AND valor=?2 AND emitida IS NULL').bind(n.competencia, n.valor).first();
        if (quase) { await db.prepare('UPDATE mei_notas SET emitida=?1 WHERE id=?2').bind(n.emitida, quase.id).run(); repetidas++; continue; }
      }
      await db.prepare('INSERT INTO mei_notas (competencia, tipo, numero, emitida, valor, descricao, chave, pago, obs, criado) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)')
        .bind(n.competencia, n.tipo, n.numero, n.emitida, n.valor, n.descricao, n.chave, n.pago, n.obs, now).run();
      novas++;
    }
    extra.novas = novas; extra.repetidas = repetidas;
  } else if (b.acao === 'item_salvar') {
    const competencia = MES.test(b.competencia) ? b.competencia : null, descricao = clean(b.descricao, 160), valor = int(b.valor, -1e10, 1e10);
    if (!competencia || !descricao || valor === null) return json({ erro: 'Confira a descrição e o valor.' }, 400, NO_STORE);
    await db.prepare('INSERT INTO mei_itens (competencia, descricao, valor, criado) VALUES (?1,?2,?3,?4)').bind(competencia, descricao, valor, now).run();
  } else if (b.acao === 'item_remover') {
    await db.prepare('DELETE FROM mei_itens WHERE id = ?1').bind(int(b.id, 1, 1e12)).run();
  } else if (b.acao === 'config_salvar') {
    const c = b.config || {}, atual = await config(db);
    const novo = {
      salario: int(c.salario, 0, 1e10) ?? atual.salario,
      horas_mes: int(c.horas_mes, 1, 744) ?? atual.horas_mes,
      vt: int(c.vt, 0, 1e9) ?? atual.vt,
      tomador_nome: clean(c.tomador_nome, 120) || atual.tomador_nome,
      tomador_cnpj: clean(c.tomador_cnpj, 20) || atual.tomador_cnpj,
      descricao: clean(c.descricao, 300) || atual.descricao,
      descricao_vt: clean(c.descricao_vt, 300) || atual.descricao_vt,
      ctrib: clean(c.ctrib, 12) || atual.ctrib,
      nbs: clean(c.nbs, 12) || atual.nbs,
      limite: int(c.limite, 0, 1e11) ?? atual.limite
    };
    await setConfig(db, 'mei', novo);
  } else {
    return json({ erro: 'Ação desconhecida.' }, 400, NO_STORE);
  }
  return json({ ok: true, ...extra, ...(await tudo(db)) }, 200, NO_STORE);
}
