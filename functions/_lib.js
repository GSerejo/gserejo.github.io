// Utilidades das Functions (arquivos com "_" na frente não viram rota no Cloudflare Pages).
// Dados no KV "AVALIACOES": "aprovadas" e "pendentes" (listas JSON), "google" (cache) e "rl:<ip>".

export const SERVICOS = ['Site ou landing page', 'Sistema web / SaaS', 'Projeto com IA', 'App mobile', 'Automação', 'Slides, convites ou vídeo', 'Outro'];

export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', ...extra }
  });

export async function readList(kv, key) {
  if (!kv) return [];
  try { return (await kv.get(key, 'json')) || []; } catch { return []; }
}
export const writeList = (kv, key, list) => kv.put(key, JSON.stringify(list));

// texto limpo: sem caracteres de controle e sem espaços sobrando
export const clean = (s, max) =>
  String(s || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

// avaliações do Perfil da Empresa no Google (Places API). Fica 6 h em cache.
export async function googleReviews(env) {
  const id = env.GOOGLE_PLACE_ID, key = env.GOOGLE_PLACES_KEY;
  if (!id) return null;
  const base = { avaliar: `https://search.google.com/local/writereview?placeid=${encodeURIComponent(id)}`, nota: 0, total: 0, avaliacoes: [] };
  if (!key) return base;
  const kv = env.AVALIACOES;
  if (kv) {
    const hit = await kv.get('google', 'json').catch(() => null);
    if (hit && Date.now() - hit.t < 6 * 3600e3) return hit.data;
  }
  try {
    const r = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?languageCode=pt-BR`, {
      headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'rating,userRatingCount,reviews,googleMapsUri' }
    });
    if (!r.ok) throw new Error('places ' + r.status);
    const p = await r.json();
    const data = {
      ...base,
      nota: p.rating || 0,
      total: p.userRatingCount || 0,
      link: p.googleMapsUri || null,
      avaliacoes: (p.reviews || []).map((v) => ({
        nome: (v.authorAttribution && v.authorAttribution.displayName) || 'Cliente no Google',
        foto: (v.authorAttribution && v.authorAttribution.photoUri) || null,
        nota: v.rating || 0,
        texto: (v.text && v.text.text) || (v.originalText && v.originalText.text) || '',
        quando: v.relativePublishTimeDescription || '',
        data: v.publishTime || null,
        link: v.googleMapsUri || p.googleMapsUri || null
      }))
    };
    if (kv) await kv.put('google', JSON.stringify({ t: Date.now(), data }));
    return data;
  } catch (e) {
    return base;
  }
}

// compara o token do painel sem vazar o tamanho/tempo
export function authorized(request, env) {
  const want = env.ADMIN_TOKEN || '';
  const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!want || want.length < 12 || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
