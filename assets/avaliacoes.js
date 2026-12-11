/*
 * Avaliações: junta as deixadas aqui no site (aprovadas por mim antes de aparecer) com as do
 * Perfil da Empresa no Google. Cada cartão mostra de onde veio. Dados em /api/avaliacoes
 * (Cloudflare Pages Functions, pasta functions/).
 */
(function () {
  const list = document.getElementById('lista-avaliacoes');
  if (!list) return;
  const empty = document.getElementById('sem-avaliacoes');
  const more = document.getElementById('mais-avaliacoes');
  const avg = document.getElementById('nota-media');
  const starsEl = document.getElementById('nota-estrelas');
  const total = document.getElementById('nota-total');
  const gBtn = document.getElementById('avaliar-google');
  const form = document.querySelector('.rform');
  const msg = form.querySelector('.rform__msg');
  const PAGE = 6;
  const G = '<svg class="g-logo" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7Z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1 .7-2.4 1.1-4 1.1-3.1 0-5.7-2.1-6.7-4.9H1.3v3.1A12 12 0 0 0 12 24Z"/><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1Z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8Z"/></svg>';
  const MARK = '<svg class="src__mark" aria-hidden="true"><use href="#marca"/></svg>';
  let all = [], shown = 0;

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const starRow = (n) => {
    const p = el('p', 'stars');
    p.setAttribute('role', 'img');
    p.setAttribute('aria-label', `${n} de 5 estrelas`);
    for (let i = 1; i <= 5; i++) p.appendChild(el('span', i <= Math.round(n) ? '' : 'off', '★'));
    return p;
  };
  const fmtDate = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  };

  function card(r) {
    const li = el('li', 'rcard');
    const top = el('div', 'rcard__top');
    const av = el('span', 'rcard__avatar');
    if (r.foto) { const img = el('img'); img.src = r.foto; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; av.appendChild(img); }
    else av.textContent = (r.nome || '?').trim().charAt(0).toUpperCase();
    const who = el('div', 'rcard__who');
    who.appendChild(el('p', 'rcard__name', r.nome));
    who.appendChild(el('p', 'rcard__when mono', r.quando || fmtDate(r.data)));
    top.append(av, who);
    li.append(top, starRow(r.nota));
    if (r.texto) {
      const t = el('p', 'rcard__text', r.texto);
      li.appendChild(t);
      if (r.texto.length > 320) {
        t.classList.add('is-clamped');
        const b = el('button', 'rcard__more', 'Ler tudo');
        b.type = 'button';
        b.addEventListener('click', () => { t.classList.remove('is-clamped'); b.remove(); });
        li.appendChild(b);
      }
    }
    const foot = el('div', 'rcard__foot');
    let tag;
    if (r.origem === 'google') {
      tag = el(r.link ? 'a' : 'span', 'src mono');
      if (r.link) { tag.href = r.link; tag.target = '_blank'; tag.rel = 'noopener'; }
      tag.innerHTML = G + '<span>Avaliação do Google</span>';
    } else {
      tag = el('span', 'src mono');
      tag.innerHTML = MARK + '<span>Avaliação pelo site</span>';
    }
    foot.appendChild(tag);
    if (r.servico) foot.appendChild(el('span', 'rcard__svc mono', r.servico));
    li.appendChild(foot);
    return li;
  }

  function page() {
    all.slice(shown, shown + PAGE).forEach((r) => list.appendChild(card(r)));
    shown = Math.min(all.length, shown + PAGE);
    more.hidden = shown >= all.length;
  }

  function summary(data) {
    const site = data.site || [], g = data.google || {};
    const gCount = g.total || 0, gRating = g.nota || 0;
    const sum = site.reduce((s, r) => s + r.nota, 0) + gRating * gCount;
    const n = site.length + gCount;
    starsEl.replaceChildren();
    if (!n) { avg.textContent = '–'; total.textContent = 'Nenhuma avaliação ainda'; return; }
    const m = sum / n;
    avg.textContent = m.toFixed(1).replace('.', ',');
    starsEl.appendChild(starRow(m));
    const parts = [];
    if (site.length) parts.push(`${site.length} pelo site`);
    if (gCount) parts.push(`${gCount} no Google`);
    total.textContent = `${n} ${n === 1 ? 'avaliação' : 'avaliações'} · ${parts.join(' · ')}`;
  }

  fetch('/api/avaliacoes', { headers: { accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((data) => {
      const site = (data.site || []).map((r) => ({ ...r, origem: 'site' }));
      const google = ((data.google && data.google.avaliacoes) || []).map((r) => ({ ...r, origem: 'google' }));
      all = [...site, ...google].sort((a, b) => (Date.parse(b.data) || 0) - (Date.parse(a.data) || 0));
      summary(data);
      if (data.google && data.google.avaliar) { gBtn.href = data.google.avaliar; gBtn.hidden = false; }
      empty.hidden = all.length > 0;
      page();
    })
    .catch(() => { summary({}); empty.hidden = false; });
  more.addEventListener('click', page);

  // envio: a avaliação fica guardada até eu aprovar
  const opened = Date.now();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const body = { nota: +f.get('nota'), nome: (f.get('nome') || '').trim(), servico: f.get('servico') || '', texto: (f.get('texto') || '').trim(), site: f.get('site') || '', ms: Date.now() - opened };
    msg.className = 'rform__msg';
    if (!body.nota) { msg.textContent = 'Escolha de 1 a 5 estrelas.'; msg.classList.add('is-err'); return; }
    if (body.nome.length < 2) { msg.textContent = 'Escreva o seu nome.'; msg.classList.add('is-err'); return; }
    if (body.texto.length < 10) { msg.textContent = 'Conte um pouco mais (pelo menos 10 letras).'; msg.classList.add('is-err'); return; }
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Enviando…';
    try {
      const r = await fetch('/api/avaliacoes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro || 'Não deu para enviar agora. Tente de novo em instantes.');
      form.reset();
      msg.textContent = 'Obrigado! Sua avaliação vai aparecer aqui assim que eu conferir.';
      msg.classList.add('is-ok');
      window.umami && umami.track('Avaliação enviada', { nota: body.nota });
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add('is-err');
    } finally {
      btn.disabled = false; btn.textContent = 'Enviar avaliação';
    }
  });
})();
