// GET  /api/avaliacoes → avaliações aprovadas do site + as do Google
// POST /api/avaliacoes → nova avaliação (fica pendente até ser aprovada em /admin/)
import { json, readList, writeList, clean, googleReviews, SERVICOS } from '../_lib.js';

export async function onRequestGet({ env }) {
  const [site, google] = await Promise.all([readList(env.AVALIACOES, 'aprovadas'), googleReviews(env)]);
  return json(
    { site: site.map(({ nome, nota, texto, servico, data }) => ({ nome, nota, texto, servico, data })), google },
    200,
    { 'cache-control': 'public, max-age=60' }
  );
}

export async function onRequestPost({ request, env }) {
  const kv = env.AVALIACOES;
  if (!kv) return json({ erro: 'As avaliações ainda não estão ativas. Tente de novo mais tarde.' }, 503);

  let b;
  try { b = await request.json(); } catch { return json({ erro: 'Formulário inválido.' }, 400); }
  // robôs: campo escondido preenchido ou envio rápido demais. Responde "ok" e descarta.
  if (b.site || !(b.ms > 2500)) return json({ ok: true });

  const nota = Math.round(+b.nota);
  const nome = clean(b.nome, 60);
  const texto = clean(b.texto, 800);
  const servico = SERVICOS.includes(b.servico) ? b.servico : '';
  if (!(nota >= 1 && nota <= 5)) return json({ erro: 'Escolha de 1 a 5 estrelas.' }, 400);
  if (nome.length < 2) return json({ erro: 'Escreva o seu nome.' }, 400);
  if (texto.length < 10) return json({ erro: 'Conte um pouco mais (pelo menos 10 letras).' }, 400);
  if (/https?:\/\/|www\./i.test(texto + nome)) return json({ erro: 'Sem links na avaliação, por favor.' }, 400);

  // até 3 avaliações por hora do mesmo endereço
  const ip = request.headers.get('cf-connecting-ip') || 'x';
  const rl = 'rl:' + ip;
  const n = +(await kv.get(rl)) || 0;
  if (n >= 3) return json({ erro: 'Você já enviou algumas avaliações agora há pouco. Tente mais tarde.' }, 429);
  await kv.put(rl, String(n + 1), { expirationTtl: 3600 });

  const pend = await readList(kv, 'pendentes');
  if (pend.length >= 200) return json({ erro: 'Muitas avaliações aguardando. Tente de novo amanhã.' }, 503);
  pend.push({ id: crypto.randomUUID(), nome, nota, texto, servico, data: new Date().toISOString() });
  await writeList(kv, 'pendentes', pend);
  return json({ ok: true }, 201);
}
