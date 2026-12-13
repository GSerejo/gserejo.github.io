/*
 * Detalhes dos serviços: cada linha da "legenda" abre um modal que chega como papel amassado
 * e desamassa na tela; ao fechar, amassa de novo. O endereço ganha #servico-<nome>, então o
 * botão voltar do celular fecha o modal e dá para mandar o link direto de um serviço.
 */
import { Papel, preparar } from './amassado.js';

const dlg = document.getElementById('servico');
const sheet = dlg.querySelector('.sheet');
const arts = [...dlg.querySelectorAll('.srv')];
const wa = document.getElementById('servico-wa');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const MSG = {
  sites: 'site / landing page',
  sistemas: 'sistema web / SaaS',
  ia: 'projeto com inteligência artificial',
  apps: 'app mobile',
  automacoes: 'automação / integração',
  criativos: 'slides, convites ou edição de vídeo',
  impressao3d: 'impressão 3D',
  computadores: 'manutenção ou consultoria de computador / notebook'
};
const valid = (s) => Object.hasOwn(MSG, s);
const html = document.documentElement;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let papel;          // a folha 3D só é criada na primeira vez que alguém abre um serviço
let busy = false, wantClose = false, opener = null;

function fill(slug) {
  arts.forEach((a) => {
    const on = a.dataset.srv === slug;
    a.hidden = !on;
    const h = a.querySelector('h2');
    if (on) h.id = 'servico-titulo'; else h.removeAttribute('id');
  });
  wa.dataset.wa = `Olá, Gabriel! Vim pelo seu site e quero um orçamento de ${MSG[slug]}.`;
  wa.href = 'https://wa.me/5561993279914?text=' + encodeURIComponent(wa.dataset.wa);
  wa.target = '_blank'; wa.rel = 'noopener';
  wa.setAttribute('data-umami-event-origem', 'servico: ' + slug);
  sheet.scrollTop = 0;
  // ordem em que o texto "é escrito" quando o papel termina de abrir
  const art = arts.find((a) => a.dataset.srv === slug);
  art.querySelectorAll('.srv__lead, .srv__grid h3, .srv__list li, .srv__note').forEach((el, i) => el.style.setProperty('--i', Math.min(i, 16)));
}

async function open(slug, from, push = true) {
  if (busy || dlg.open || !valid(slug)) return;
  busy = true;
  fill(slug);
  if (push) history.pushState({ srv: slug }, '', '#servico-' + slug);
  html.classList.add('modal-open');
  dlg.classList.remove('is-ink');
  dlg.classList.add('is-anim');
  dlg.showModal();
  sheet.focus({ preventScroll: true });
  if (papel === undefined && !reduce) papel = Papel(dlg);
  let hide = null;
  if (papel && !reduce) {
    try { hide = await papel.open(sheet, from); } catch (e) { hide = null; }
  } else if (!reduce) {
    dlg.classList.add('is-pop');   // sem WebGL: a folha abre com uma animação simples em CSS
  }
  if (!reduce) dlg.classList.add('is-ink');
  dlg.classList.remove('is-anim');
  if (hide) { await wait(160); hide(); }
  busy = false;
  window.umami && umami.track('Serviço', { servico: slug });
  if (wantClose) { wantClose = false; close(); }
}

async function close(fromHistory = false) {
  if (!dlg.open) return;
  if (busy) { wantClose = true; return; }
  // fechou pelo X/Esc com o #servico no histórico: volta uma página e o popstate fecha
  if (!fromHistory && history.state && history.state.srv) { history.back(); return; }
  busy = true;
  dlg.classList.remove('is-pop');
  if (papel && !reduce) {
    const run = papel.close(sheet);
    dlg.classList.add('is-closing');
    await run;
  } else {
    dlg.classList.add('is-closing');
    await wait(reduce ? 0 : 220);
  }
  dlg.close();
  dlg.classList.remove('is-closing');
  html.classList.remove('modal-open');
  if (location.hash.startsWith('#servico-')) history.replaceState(null, '', location.pathname + location.search);
  busy = false;
  if (opener) opener.focus({ preventScroll: true });
}

document.querySelectorAll('[data-servico]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    opener = btn;
    const r = btn.getBoundingClientRect();
    const from = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    open(btn.dataset.servico, from);
  });
});
dlg.querySelectorAll('.sheet__close, .sheet__back').forEach((b) => b.addEventListener('click', () => close()));
dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });             // tecla Esc
dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });           // clique fora da folha
// se o navegador fechar o modal por conta própria (Esc repetido), limpa o estado
dlg.addEventListener('close', () => {
  html.classList.remove('modal-open');
  dlg.classList.remove('is-anim', 'is-pop', 'is-closing', 'is-ink');
  const c = dlg.querySelector('.paper-canvas');
  if (c) c.style.display = 'none';
});
addEventListener('popstate', () => {
  const s = history.state && history.state.srv;
  if (dlg.open && !s) close(true);
  else if (!dlg.open && s) open(s, null, false);
});

// a simulação da dobra leva alguns décimos de segundo: calcula quando o navegador estiver à toa
if (!reduce) {
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500));
  const warm = () => idle(() => preparar(Math.min(innerWidth - 32, 880), Math.min(innerHeight - 32, 880)), { timeout: 4000 });
  document.readyState === 'complete' ? warm() : addEventListener('load', warm, { once: true });
}

// link direto: gserejo.com.br/#servico-ia
const first = location.hash.replace('#servico-', '');
if (location.hash.startsWith('#servico-') && valid(first)) {
  history.replaceState(null, '', location.pathname + location.search);
  history.pushState({ srv: first }, '', '#servico-' + first);
  const go = () => open(first, null, false);
  document.readyState === 'complete' ? go() : addEventListener('load', go, { once: true });
}
