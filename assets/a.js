/*
 * Estatísticas próprias do gserejo.com.br (site e currículo). Sem cookies e sem dados pessoais:
 * conta a visita, de onde veio (UTM ou site anterior), cliques nos botões e o tempo de leitura.
 * Os números aparecem em gserejo.com.br/admin. Para não contar as próprias visitas, use o botão do painel.
 */
(function () {
  try { if (localStorage.getItem('gs-ignorar') === '1') return; } catch (e) {}
  if (navigator.webdriver) return;
  var host = location.hostname;
  var own = /(^|\.)gserejo\.com\.br$/.test(host);
  if (!own && !/github\.io$/.test(host)) return;            // não conta testes locais
  var END = own ? '/api/v' : 'https://gserejo.com.br/api/v';
  var me = document.currentScript;
  var site = (me && me.getAttribute('data-site')) || (location.pathname.indexOf('/curriculo') === 0 || /curriculo/i.test(location.pathname) ? 'curriculo' : 'landing');
  var pv = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  var path = function () { return location.pathname + (location.hash.indexOf('#servico-') === 0 ? location.hash : ''); };

  function send(data) {
    data.pv = pv; data.s = site; data.p = data.p || path();
    var body = JSON.stringify(data);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(END, new Blob([body], { type: 'text/plain' }))) return;
    } catch (e) {}
    try { fetch(END, { method: 'POST', body: body, keepalive: true, headers: { 'content-type': 'text/plain' } }); } catch (e) {}
  }

  // UTM: lê, guarda e tira do endereço (quem copiar o link não leva a campanha junto)
  var q = new URLSearchParams(location.search), u = {}, had = false;
  ['source', 'medium', 'campaign', 'content', 'term'].forEach(function (k) {
    var v = q.get('utm_' + k);
    if (v) { u[k] = v.slice(0, 80); had = true; }
    q.delete('utm_' + k);
  });
  if (had && history.replaceState) {
    var rest = q.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  }
  send({ t: 'pv', r: document.referrer, u: u, l: navigator.language });

  // cliques: botões marcados com data-umami-event e links para fora, PDF, e-mail e telefone
  function track(name, data) { send({ t: 'ev', n: String(name).slice(0, 60), d: data || null }); }
  window.umami = window.umami || { track: track };
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-umami-event], a[href]');
    if (!el) return;
    var ev = el.getAttribute('data-umami-event');
    if (ev) {
      var d = {};
      for (var i = 0; i < el.attributes.length; i++) {
        var a = el.attributes[i];
        if (a.name.indexOf('data-umami-event-') === 0) d[a.name.slice(17)] = a.value;
      }
      return track(ev, d);
    }
    var href = el.getAttribute('href') || '';
    if (/^mailto:/i.test(href)) return track('E-mail', { destino: href.slice(7, 80) });
    if (/^tel:/i.test(href)) return track('Telefone', { destino: href.slice(4, 40) });
    if (/wa\.me|whatsapp/i.test(href)) return track('WhatsApp', { origem: (el.textContent || '').trim().slice(0, 40) });
    if (/\.pdf(\?|#|$)/i.test(href)) return track('PDF', { arquivo: href.split('/').pop().slice(0, 60) });
    try {
      var to = new URL(href, location.href);
      if (to.hostname !== location.hostname) track('Link', { destino: to.hostname.replace(/^www\./, '') + to.pathname.replace(/\/$/, '').slice(0, 40) });
    } catch (e) {}
  }, true);

  // tempo com a página visível e até onde rolou
  var shown = document.visibilityState === 'visible' ? Date.now() : 0, total = 0, maxSc = 0;
  addEventListener('scroll', function () {
    var h = document.documentElement.scrollHeight - innerHeight;
    if (h > 0) maxSc = Math.max(maxSc, Math.min(100, Math.round(scrollY / h * 100)));
  }, { passive: true });
  function flush() {
    if (shown) { total += Date.now() - shown; shown = 0; }
    if (total > 1000) send({ t: 'fim', dur: Math.round(total / 1000), sc: maxSc });
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush(); else shown = Date.now();
  });
  addEventListener('pagehide', flush);
})();
