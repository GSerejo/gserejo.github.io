/*
 * Papel amassado: uma folha 3D que desamassa até virar o modal e, ao fechar, amassa de volta
 * numa bolinha que cai da tela. Feito sob medida para o site (sem React), com o mesmo three.js do hero.
 *
 * Uso:  const papel = Papel(dialog)            → null se não houver WebGL
 *       await papel.open(sheet, { x, y })      → desamassa saindo do ponto (x, y) até o lugar do sheet
 *       await papel.close(sheet)               → amassa a partir do sheet e joga a bolinha fora
 * Enquanto anima, quem chama esconde o sheet (opacity 0); a folha 3D ocupa exatamente o lugar dele.
 */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const SX = 30, SY = 40;                       // malha: quanto mais segmentos, mais vincos
const FOV = 30;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x) => x * x * (3 - 2 * x);
const easeOut = (x) => 1 - Math.pow(1 - x, 3);
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

// ruído de valor 2D (determinístico) e a versão "em crista", que dá vincos secos
const hash = (x, y) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const noise = (x, y) => {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};
const ridge = (x, y) => 1 - Math.abs(noise(x, y) * 2 - 1);

export function Papel(host) {
  let renderer;
  const touch = matchMedia('(pointer: coarse)').matches;
  const dpr = Math.min(window.devicePixelRatio || 1, touch ? 1.75 : 2);
  try { renderer = new THREE.WebGLRenderer({ antialias: dpr < 1.5, alpha: true, powerPreference: touch ? 'low-power' : 'default' }); }
  catch (e) { return null; }
  renderer.setPixelRatio(dpr);
  const canvas = renderer.domElement;
  canvas.className = 'paper-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 10000);
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0x6f6757, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 2.3);
  sun.position.set(-0.45, 0.75, 1);
  scene.add(sun);

  // a câmera fica numa distância em que 1 unidade do mundo = 1 px da tela (no plano z = 0)
  let vw = 1, vh = 1;
  const resize = () => {
    vw = innerWidth; vh = innerHeight;
    renderer.setSize(vw, vh);
    camera.aspect = vw / vh;
    camera.position.set(0, 0, (vh / 2) / Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    camera.near = camera.position.z * 0.05; camera.far = camera.position.z * 4;
    camera.updateProjectionMatrix();
  };

  const geo = new THREE.PlaneGeometry(1, 1, SX, SY);
  const pos = geo.attributes.position;
  const N = pos.count;
  const U = new Float32Array(N), V = new Float32Array(N);
  for (let i = 0; i < N; i++) { U[i] = pos.getX(i); V[i] = pos.getY(i); }
  const lump = new Float32Array(N), crink = new Float32Array(N), delay = new Float32Array(N);
  const dir = new Float32Array(N * 3);

  // cada vez que amassa, a bolinha sai diferente
  const shuffle = () => {
    const ox = Math.random() * 100, oy = Math.random() * 100, spin = Math.random() * Math.PI * 2;
    for (let i = 0; i < N; i++) {
      const u = U[i], v = V[i];
      lump[i] = 0.7 + 0.5 * noise(u * 3 + ox, v * 3 + oy) + 0.3 * ridge(u * 7 + ox, v * 7 + oy);
      crink[i] = (ridge(u * 5 + ox, v * 6.5 + oy) - 0.5) + 0.55 * (ridge(u * 12 + oy, v * 10 + ox) - 0.5);
      const d = Math.hypot(u * 2, v * 2) / Math.SQRT2;              // 0 no centro, 1 nos cantos
      delay[i] = (1 - d) * 0.38 + noise(u * 4 + oy, v * 4 + ox) * 0.08;   // as bordas amassam primeiro
      const th = u * Math.PI * 1.9 + spin, ph = (v + 0.5) * Math.PI * 0.94 + 0.03 * Math.PI;
      dir[i * 3] = Math.sin(ph) * Math.cos(th);
      dir[i * 3 + 1] = -Math.cos(ph);
      dir[i * 3 + 2] = Math.sin(ph) * Math.sin(th);
    }
  };

  // t = 0 folha lisa, t = 1 bolinha
  const pose = (t, w, h, R) => {
    const fold = Math.min(w, h) * 0.2;
    for (let i = 0; i < N; i++) {
      const e = smooth(clamp((t - delay[i]) / 0.55));
      const bx = dir[i * 3] * R * lump[i], by = dir[i * 3 + 1] * R * lump[i], bz = dir[i * 3 + 2] * R * lump[i];
      const wob = Math.sin(Math.PI * Math.min(1, e * 1.2)) * crink[i] * fold * (1 - e * 0.55);
      pos.setXYZ(i,
        U[i] * w * (1 - e) + bx * e + crink[i] * fold * 0.12 * e * (1 - e),
        V[i] * h * (1 - e) + by * e,
        bz * e + wob);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  };

  const texCanvas = document.createElement('canvas');
  const tex = new THREE.CanvasTexture(texCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0, side: THREE.DoubleSide, flatShading: true });
  const mesh = new THREE.Mesh(geo, mat);
  const rig = new THREE.Group();
  rig.add(mesh);
  scene.add(rig);

  // a "foto" do modal impressa no papel: fundo pontilhado, borda, título e linhas a lápis no lugar dos textos
  const paint = (sheet) => {
    const r = sheet.getBoundingClientRect();
    const S = Math.min(2, 1400 / Math.max(r.width, r.height)) * Math.min(dpr, 1.5);
    texCanvas.width = Math.round(r.width * S); texCanvas.height = Math.round(r.height * S);
    const x = texCanvas.getContext('2d');
    x.setTransform(S, 0, 0, S, 0, 0);
    x.fillStyle = '#f3efe6'; x.fillRect(0, 0, r.width, r.height);
    x.fillStyle = '#ddd4c2';
    for (let yy = 11; yy < r.height; yy += 22) for (let xx = 11; xx < r.width; xx += 22) { x.beginPath(); x.arc(xx, yy, 1.1, 0, 7); x.fill(); }
    x.strokeStyle = '#15140f'; x.lineWidth = 1.5; x.strokeRect(0.75, 0.75, r.width - 1.5, r.height - 1.5);
    const vis = (el) => { const b = el.getBoundingClientRect(); return b.width && b.bottom > r.top && b.top < r.bottom ? b : null; };
    const art = sheet.querySelector('.srv:not([hidden])');
    if (!art) return;
    const kick = art.querySelector('.kicker'), h2 = art.querySelector('h2');
    let b;
    if (kick && (b = vis(kick))) {
      x.fillStyle = '#e4472b'; x.beginPath(); x.arc(b.left - r.left + 4.5, b.top - r.top + b.height / 2, 4.5, 0, 7); x.fill();
      x.fillStyle = '#15140f'; x.font = '400 11.5px "Martian Mono", monospace'; x.textBaseline = 'middle';
      x.fillText(kick.textContent.trim().toUpperCase().replace(/\s+/g, '  '), b.left - r.left + 23, b.top - r.top + b.height / 2);
    }
    if (h2 && (b = vis(h2))) {
      const cs = getComputedStyle(h2), fs = parseFloat(cs.fontSize);
      x.fillStyle = '#15140f'; x.textBaseline = 'alphabetic';
      x.font = `800 ${fs}px Archivo, Arial, sans-serif`;
      if ('fontStretch' in x) x.fontStretch = 'semi-expanded';
      const words = h2.textContent.trim().split(/\s+/), lines = [];
      let line = '';
      for (const w of words) { const t = line ? line + ' ' + w : w; if (x.measureText(t).width > b.width && line) { lines.push(line); line = w; } else line = t; }
      lines.push(line);
      lines.forEach((l, i) => x.fillText(l, b.left - r.left, b.top - r.top + fs * (0.86 + i)));
    }
    // parágrafos e listas viram rabiscos a lápis (a tinta "aparece" quando o papel termina de abrir)
    x.strokeStyle = '#b9af9b'; x.lineCap = 'round';
    art.querySelectorAll('p:not(.kicker), li, h3').forEach((el) => {
      for (const rc of el.getClientRects()) {
        if (rc.bottom < r.top || rc.top > r.bottom) continue;
        const lh = parseFloat(getComputedStyle(el).lineHeight) || 24;
        x.lineWidth = el.tagName === 'H3' ? 3.4 : 2.2;
        for (let yy = rc.top; yy + lh * 0.5 < rc.bottom + 1; yy += lh) {
          const y0 = yy - r.top + lh * 0.55, last = yy + lh * 1.5 > rc.bottom;
          x.beginPath(); x.moveTo(rc.left - r.left, y0);
          x.lineTo(rc.left - r.left + rc.width * (last ? 0.55 : 0.97), y0 + (Math.random() - 0.5) * 1.5); x.stroke();
        }
      }
    });
    const foot = sheet.querySelector('.sheet__foot .btn');
    if (foot && (b = vis(foot))) { x.fillStyle = '#e4472b'; x.beginPath(); x.roundRect(b.left - r.left, b.top - r.top, b.width, b.height, b.height / 2); x.fill(); }
    tex.needsUpdate = true;
  };

  const toWorld = (px, py) => new THREE.Vector3(px - vw / 2, vh / 2 - py, 0);
  const animate = (ms, step) => new Promise((done) => {
    const t0 = performance.now();
    const frame = (now) => {
      const k = clamp((now - t0) / ms);
      step(k);
      renderer.render(scene, camera);
      if (k < 1) requestAnimationFrame(frame); else done();
    };
    requestAnimationFrame(frame);
  });
  const show = (on) => { canvas.style.display = on ? 'block' : 'none'; };

  return {
    async open(sheet, from) {
      resize(); paint(sheet); shuffle();
      const r = sheet.getBoundingClientRect();
      const w = r.width, h = r.height, R = clamp(Math.min(w, h) * 0.15, 38, 80);
      const end = toWorld(r.left + w / 2, r.top + h / 2);
      const start = from ? toWorld(from.x, from.y) : end.clone().add(new THREE.Vector3(0, -vh * 0.2, 0));
      const spin = (Math.random() < 0.5 ? -1 : 1) * (2 + Math.random());
      pose(1, w, h, R);
      show(true);
      // 1) a bolinha é jogada do botão até o centro da tela
      await animate(380, (k) => {
        const e = easeOut(k);
        rig.position.lerpVectors(start, end, e);
        rig.position.y += Math.sin(Math.PI * k) * Math.min(160, vh * 0.18);
        rig.position.z = 120 * Math.sin(Math.PI * k);
        rig.rotation.set(spin * 0.4 * (1 - e), spin * (1 - e), spin * 0.7 * (1 - e));
        rig.scale.setScalar(0.45 + 0.55 * e);
      });
      // 2) e desamassa até ficar lisa, exatamente no lugar do modal
      await animate(820, (k) => {
        const e = easeInOut(k);
        pose(1 - e, w, h, R);
        rig.position.copy(end);
        rig.position.z = 40 * Math.sin(Math.PI * e);
        rig.rotation.set(0.25 * (1 - e) * Math.sin(k * 7), -0.35 * (1 - e), 0.18 * (1 - e));
        rig.scale.setScalar(1);
      });
      return () => show(false);   // quem chama esconde a folha 3D quando o modal de verdade aparecer
    },

    async close(sheet) {
      resize(); paint(sheet); shuffle();
      const r = sheet.getBoundingClientRect();
      const w = r.width, h = r.height, R = clamp(Math.min(w, h) * 0.13, 34, 70);
      const at = toWorld(r.left + w / 2, r.top + h / 2);
      rig.position.copy(at); rig.rotation.set(0, 0, 0); rig.scale.setScalar(1);
      pose(0, w, h, R);
      renderer.render(scene, camera);
      show(true);
      const spin = (Math.random() < 0.5 ? -1 : 1);
      // 1) amassa
      await animate(640, (k) => {
        const e = easeInOut(k);
        pose(e, w, h, R);
        rig.rotation.set(0.3 * e, 0.5 * e * spin, 0.4 * e * spin);
        rig.position.z = 60 * Math.sin(Math.PI * e);
      });
      // 2) a bolinha pula um pouquinho e cai para fora da tela
      const drift = spin * Math.min(220, vw * 0.25);
      const fall = at.y + vh / 2 + R * 2 + 40;
      await animate(560, (k) => {
        rig.position.x = at.x + drift * k;
        rig.position.y = at.y + 90 * Math.sin(Math.PI * Math.min(1, k * 1.6)) * (1 - k) - fall * k * k;
        rig.rotation.x += 0.09; rig.rotation.z += 0.12 * spin;
      });
      show(false);
    }
  };
}
