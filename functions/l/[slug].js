// gserejo.com.br/l/<nome> → redireciona para o link de campanha completo (com UTM) criado no painel
import { readList } from '../_lib.js';

export async function onRequestGet({ params, env }) {
  const slug = String(params.slug || '').toLowerCase();
  const links = await readList(env.AVALIACOES, 'links');
  const l = links.find((x) => x.slug === slug);
  return Response.redirect(l ? l.url : 'https://gserejo.com.br/', 302);
}
