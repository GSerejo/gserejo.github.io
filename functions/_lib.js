// Utilidades das Functions (arquivos com "_" na frente não viram rota no Cloudflare Pages).
// Dados no KV "AVALIACOES": "aprovadas" e "pendentes" (listas JSON), "google" (cache) e "rl:<ip>".

export const SERVICOS = ['Site ou landing page', 'Sistema web / SaaS', 'Projeto com IA', 'App mobile', 'Automação', 'Slides, convites ou vídeo', 'Impressão 3D', 'Computadores e notebooks', 'Outro'];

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

// mensagem de erro do login: avisa se a senha cadastrada no Cloudflare for curta demais
export const authMsg = (env) => (String(env.ADMIN_TOKEN || '').trim().length < 6 ? 'A senha cadastrada no Cloudflare (ADMIN_TOKEN) precisa ter pelo menos 6 caracteres.' : 'Senha incorreta.');

// compara o token do painel em tempo constante
export function authorized(request, env) {
  const want = String(env.ADMIN_TOKEN || '').trim();
  const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (want.length < 6 || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

// ---------- Estatísticas de acesso (D1 "DB") ----------
// Sem cookies e sem guardar IP: o visitante vira um código que muda todo dia (hash de IP + navegador + dia).
let schemaReady = null;
export function ensureSchema(db) {
  if (!schemaReady) {
    schemaReady = db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS visitas (pv TEXT PRIMARY KEY, ts INTEGER NOT NULL, dia TEXT NOT NULL, site TEXT NOT NULL, path TEXT, entrada INTEGER DEFAULT 0, origem TEXT, ref TEXT, utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_content TEXT, pais TEXT, cidade TEXT, uf TEXT, disp TEXT, nav TEXT, so TEXT, idioma TEXT, vid TEXT, dur INTEGER DEFAULT 0, scroll INTEGER DEFAULT 0)`),
      db.prepare('CREATE INDEX IF NOT EXISTS visitas_site_ts ON visitas(site, ts)'),
      db.prepare('CREATE TABLE IF NOT EXISTS eventos (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, dia TEXT NOT NULL, site TEXT NOT NULL, path TEXT, pv TEXT, nome TEXT, detalhe TEXT, vid TEXT)'),
      db.prepare('CREATE INDEX IF NOT EXISTS eventos_site_ts ON eventos(site, ts)')
    ]).catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

// dia no horário de Brasília (UTC-3)
export const diaBR = (ts) => new Date(ts - 3 * 3600e3).toISOString().slice(0, 10);

export async function visitorId(env, ip, ua, dia) {
  const salt = env.ANALYTICS_SALT || env.ADMIN_TOKEN || 'gserejo';
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${dia}|${ip}|${ua}`));
  return [...new Uint8Array(buf).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|whatsapp\/|telegrambot|python|curl|wget|axios|node-fetch|phantom|selenium|puppeteer|playwright/i;

export function device(ua) {
  const disp = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? 'Tablet' : /Mobi|iPhone|Android/i.test(ua) ? 'Celular' : 'Computador';
  const nav = /Instagram/i.test(ua) ? 'Instagram (app)' : /FBAN|FBAV|FB_IAB/i.test(ua) ? 'Facebook (app)' : /LinkedInApp/i.test(ua) ? 'LinkedIn (app)'
    : /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Outro';
  const so = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Outro';
  return { disp, nav, so };
}

const SOURCES = [
  [/google/, 'Google'], [/bing/, 'Bing'], [/duckduckgo/, 'DuckDuckGo'], [/yahoo/, 'Yahoo'],
  [/instagram|^ig$/, 'Instagram'], [/facebook|^fb$|fb\.me/, 'Facebook'], [/linkedin|lnkd/, 'LinkedIn'],
  [/whatsapp|wa\.me|^wa$|^zap$/, 'WhatsApp'], [/^t\.co$|twitter|^x$|^x\.com$/, 'X / Twitter'], [/youtube|youtu\.be/, 'YouTube'],
  [/tiktok/, 'TikTok'], [/github/, 'GitHub'], [/chatgpt|openai/, 'ChatGPT'], [/perplexity/, 'Perplexity'], [/claude\.ai/, 'Claude'],
  [/gmail|mail\.|outlook|^e-?mail$/, 'E-mail'], [/^qr/, 'QR Code'], [/telegram|^t\.me$/, 'Telegram']
];
const label = (s) => { for (const [re, l] of SOURCES) if (re.test(s)) return l; return null; };

// de onde a pessoa veio: UTM manda; senão o site anterior; sem nada = "Direto"
export function origin(utmSource, ref, site) {
  if (utmSource) { const s = utmSource.toLowerCase(); return label(s) || s.charAt(0).toUpperCase() + s.slice(1); }
  if (!ref) return 'Direto';
  let u;
  try { u = new URL(ref); } catch { return 'Direto'; }
  const host = u.hostname.replace(/^www\./, '').replace(/^(l|m|lm)\./, '');
  if (/gserejo\.com\.br$|gserejo\.github\.io$/.test(host)) return site === 'curriculo' && !u.pathname.startsWith('/curriculo') ? 'Site gserejo.com.br' : 'Currículo';
  return label(host) || host;
}
