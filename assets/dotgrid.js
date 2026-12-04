/*
 * DotGrid: papel pontilhado de rascunho que reage ao cursor.
 * Inspirado no Dot Grid do React Bits, escrito do zero em canvas 2D, sem dependências.
 * Perto do mouse os pontos se afastam, crescem e ganham a cor de destaque; o clique solta uma onda.
 *
 * Uso: DotGrid(elemento, { gap, size, alpha, radius, push }) → { ripple(x, y), destroy() }
 */
(function () {
  function DotGrid(el, options) {
    const o = Object.assign({
      gap: 28, size: 1.25, color: [21, 20, 15], alpha: 0.2, hot: [228, 71, 43],
      radius: 150, push: 16, grow: 2.6
    }, options);
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
    el.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mouse = { x: -1e4, y: -1e4, inside: false };
    const rings = [];
    let W = 1, H = 1, dots = [], raf = 0, last = 0, disposed = false;

    const build = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = el.clientWidth; H = el.clientHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dots = [];
      const g = o.gap, ox = (W % g) / 2, oy = (H % g) / 2;
      for (let y = oy; y <= H; y += g) for (let x = ox; x <= W; x += g) dots.push({ x, y, dx: 0, dy: 0, vx: 0, vy: 0, h: 0 });
      draw();
    };

    const step = (dt) => {
      let busy = mouse.inside;
      const R = o.radius;
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        r.r += dt * 560;
        r.a = Math.max(0, 1 - r.r / r.max);
        if (r.a <= 0) rings.splice(i, 1); else busy = true;
      }
      for (const d of dots) {
        let tx = 0, ty = 0, th = 0;
        if (mouse.inside) {
          const ex = d.x - mouse.x, ey = d.y - mouse.y, dist = Math.hypot(ex, ey);
          if (dist < R) {
            const f = (1 - dist / R) ** 2, n = dist || 1;
            th = f; tx = (ex / n) * o.push * f; ty = (ey / n) * o.push * f;
          }
        }
        for (const r of rings) {
          const ex = d.x - r.x, ey = d.y - r.y, dist = Math.hypot(ex, ey);
          const w = Math.exp(-(((dist - r.r) / 42) ** 2)) * r.a;
          if (w > 0.01) { const n = dist || 1; tx += (ex / n) * 26 * w; ty += (ey / n) * 26 * w; th = Math.max(th, w); }
        }
        d.vx += ((tx - d.dx) * 170 - d.vx * 16) * dt;
        d.vy += ((ty - d.dy) * 170 - d.vy * 16) * dt;
        d.dx += d.vx * dt; d.dy += d.vy * dt;
        d.h += (th - d.h) * Math.min(1, dt * 10);
        if (!busy && (Math.abs(d.dx) > 0.05 || Math.abs(d.dy) > 0.05 || d.h > 0.01 || Math.abs(d.vx) > 0.2)) busy = true;
      }
      return busy;
    };

    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      const [r, g, b] = o.color, [hr, hg, hb] = o.hot;
      // pontos em repouso num caminho só (rápido); os "quentes" um a um
      ctx.fillStyle = `rgba(${r},${g},${b},${o.alpha})`;
      ctx.beginPath();
      for (const d of dots) {
        if (d.h > 0.03) continue;
        ctx.moveTo(d.x + d.dx + o.size, d.y + d.dy);
        ctx.arc(d.x + d.dx, d.y + d.dy, o.size, 0, 6.2832);
      }
      ctx.fill();
      for (const d of dots) {
        const h = d.h;
        if (h <= 0.03) continue;
        ctx.fillStyle = `rgba(${(r + (hr - r) * h) | 0},${(g + (hg - g) * h) | 0},${(b + (hb - b) * h) | 0},${o.alpha + (0.9 - o.alpha) * h})`;
        ctx.beginPath();
        ctx.arc(d.x + d.dx, d.y + d.dy, o.size * (1 + (o.grow - 1) * h), 0, 6.2832);
        ctx.fill();
      }
    };

    const frame = (t) => {
      raf = 0;
      if (disposed) return;
      const dt = Math.min(0.05, last ? (t - last) / 1000 : 1 / 60);
      last = t;
      const busy = step(dt);
      draw();
      if (busy) raf = requestAnimationFrame(frame);
    };
    const wake = () => { if (!raf && !reduce && !disposed) { last = 0; raf = requestAnimationFrame(frame); } };

    const local = (e) => {
      const b = el.getBoundingClientRect();
      const x = e.clientX - b.left, y = e.clientY - b.top;
      return { x, y, inside: x >= 0 && y >= 0 && x <= b.width && y <= b.height };
    };
    const onMove = (e) => {
      if (e.pointerType !== 'mouse') return;
      const p = local(e);
      mouse.x = p.x; mouse.y = p.y; mouse.inside = p.inside;
      if (p.inside) wake();
    };
    const onLeave = () => { mouse.inside = false; wake(); };
    const ripple = (x, y) => { rings.push({ x, y, r: 0, a: 1, max: Math.hypot(W, H) * 0.55 }); if (rings.length > 4) rings.shift(); wake(); };
    const onDown = (e) => {
      if (e.target instanceof Element && e.target.closest('a,button,input,summary,label')) return;
      const p = local(e);
      if (p.inside) ripple(p.x, p.y);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    window.addEventListener('pointerdown', onDown);
    const ro = new ResizeObserver(build);
    ro.observe(el);
    build();

    return {
      ripple(clientX, clientY) { const p = local({ clientX, clientY }); ripple(p.x, p.y); },
      destroy() {
        disposed = true; cancelAnimationFrame(raf); ro.disconnect();
        window.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerleave', onLeave);
        window.removeEventListener('pointerdown', onDown);
        canvas.remove();
      }
    };
  }
  window.DotGrid = DotGrid;
})();
