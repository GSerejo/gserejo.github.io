// GET /api/stats?site=landing|curriculo&dias=30 → números do painel (precisa do ADMIN_TOKEN)
import { json, authorized, authMsg, ensureSchema } from '../_lib.js';

const NO_STORE = { 'cache-control': 'no-store' };

export async function onRequestGet({ request, env }) {
  if (!env.ADMIN_TOKEN) return json({ erro: 'Configure o segredo ADMIN_TOKEN.' }, 503, NO_STORE);
  if (!authorized(request, env)) return json({ erro: authMsg(env) }, 401, NO_STORE);
  const db = env.DB;
  if (!db) return json({ erro: 'O banco de estatísticas (D1 "DB") ainda não está ligado ao site.' }, 503, NO_STORE);
  await ensureSchema(db);

  const q = new URL(request.url).searchParams;
  const site = q.get('site') === 'curriculo' ? 'curriculo' : 'landing';
  const dias = [7, 30, 90, 365].includes(+q.get('dias')) ? +q.get('dias') : 30;
  const now = Date.now(), from = now - dias * 864e5, prev = from - dias * 864e5;
  const V = 'FROM visitas WHERE site = ?1 AND ts >= ?2';
  const E = 'FROM eventos WHERE site = ?1 AND ts >= ?2';
  const all = (sql, a = from) => db.prepare(sql).bind(site, a).all().then((r) => r.results);
  const totals = (a, b) => db.prepare(`SELECT COUNT(*) paginas, COALESCE(SUM(entrada),0) visitas, COUNT(DISTINCT vid) visitantes,
      COALESCE(ROUND(AVG(CASE WHEN dur > 0 THEN dur END)),0) tempo, COALESCE(ROUND(AVG(CASE WHEN scroll > 0 THEN scroll END)),0) rolagem
      FROM visitas WHERE site = ?1 AND ts >= ?2 AND ts < ?3`).bind(site, a, b).first();
  // a "conversão" principal: WhatsApp no site, PDF/contato no currículo
  const conv = site === 'landing' ? "nome = 'WhatsApp'" : "(nome IN ('PDF','Contato','E-mail','LinkedIn','WhatsApp') OR detalhe LIKE '%.pdf%' OR detalhe LIKE '%mailto%' OR detalhe LIKE '%wa.me%')";
  const convs = (a, b) => db.prepare(`SELECT COUNT(*) n, COUNT(DISTINCT vid) pessoas FROM eventos WHERE site = ?1 AND ts >= ?2 AND ts < ?3 AND ${conv}`).bind(site, a, b).first();

  const [atual, anterior, cAtual, cAnterior, serie, origens, campanhas, paginas, cidades, disp, nav, so, horas, eventos, recentes] = await Promise.all([
    totals(from, now), totals(prev, from), convs(from, now), convs(prev, from),
    all(`SELECT dia, COUNT(*) paginas, COUNT(DISTINCT vid) visitantes, COALESCE(SUM(entrada),0) visitas ${V} GROUP BY dia ORDER BY dia`),
    all(`SELECT origem nome, COUNT(*) n, COUNT(DISTINCT vid) pessoas ${V} AND entrada = 1 GROUP BY origem ORDER BY n DESC LIMIT 12`),
    all(`SELECT utm_source fonte, COALESCE(utm_medium,'') meio, COALESCE(utm_campaign,'') campanha, COALESCE(utm_content,'') conteudo, COUNT(*) n, COUNT(DISTINCT vid) pessoas ${V} AND utm_source IS NOT NULL GROUP BY 1,2,3,4 ORDER BY n DESC LIMIT 20`),
    all(`SELECT path nome, COUNT(*) n ${V} GROUP BY path ORDER BY n DESC LIMIT 10`),
    all(`SELECT COALESCE(cidade,'?') || CASE WHEN uf IS NOT NULL THEN ' · ' || uf ELSE '' END || CASE WHEN pais IS NOT NULL AND pais <> 'BR' THEN ' (' || pais || ')' ELSE '' END nome, COUNT(DISTINCT vid) n ${V} GROUP BY 1 ORDER BY n DESC LIMIT 10`),
    all(`SELECT disp nome, COUNT(DISTINCT vid) n ${V} GROUP BY disp ORDER BY n DESC`),
    all(`SELECT nav nome, COUNT(DISTINCT vid) n ${V} GROUP BY nav ORDER BY n DESC LIMIT 8`),
    all(`SELECT so nome, COUNT(DISTINCT vid) n ${V} GROUP BY so ORDER BY n DESC LIMIT 8`),
    all(`SELECT CAST(((ts / 1000 - 10800) % 86400) / 3600 AS INTEGER) hora, COUNT(*) n ${V} GROUP BY hora ORDER BY hora`),
    all(`SELECT nome, COALESCE(detalhe,'') detalhe, COUNT(*) n, COUNT(DISTINCT vid) pessoas ${E} GROUP BY 1,2 ORDER BY n DESC LIMIT 15`),
    all(`SELECT ts, path, origem, utm_campaign campanha, cidade, uf, pais, disp, nav, dur ${V} AND entrada = 1 ORDER BY ts DESC LIMIT 25`)
  ]);
  return json({ site, dias, atual: { ...atual, conv: cAtual.n, convPessoas: cAtual.pessoas }, anterior: { ...anterior, conv: cAnterior.n, convPessoas: cAnterior.pessoas },
    serie, origens, campanhas, paginas, cidades, disp, nav, so, horas, eventos, recentes }, 200, NO_STORE);
}
