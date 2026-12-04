/*
 * A dobra: o hero em 3D. Uma folha com o rascunho de um site flutua na tela; ao rolar a página ela
 * se dobra de verdade (vinco por vinco) num avião de papel, que decola deixando uma rota pontilhada.
 * O mouse dá profundidade (parallax). three.js via CDN; sem WebGL o hero continua só com o texto.
 */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const hero = document.querySelector('.hero');
const host = document.getElementById('ceu');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const span = (x, a, b) => clamp((x - a) / (b - a));
const ease = (x) => x * x * (3 - 2 * x);

// ---------- Mouse e rolagem viram variáveis CSS (o texto também tem profundidade) ----------
const input = { mx: 0, my: 0, tx: 0, ty: 0, p: 0, tp: 0 };
addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  input.tx = (e.clientX / innerWidth) * 2 - 1;
  input.ty = (e.clientY / innerHeight) * 2 - 1;
}, { passive: true });
const scrollP = () => {
  const r = hero.getBoundingClientRect();
  const run = r.height - innerHeight;
  return run > 1 ? clamp(-r.top / run) : 0;
};

let gl = null;
if (host) gl = init();
if (gl && !reduce) document.documentElement.classList.add('has-3d');

// Laço único: suaviza mouse e rolagem e repassa para o CSS e para a cena
let last = 0, visible = true;
const tick = (now) => {
  requestAnimationFrame(tick);
  if (!visible || document.hidden) { last = 0; return; }
  const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
  last = now;
  input.tp = scrollP();
  const k = 1 - Math.exp(-dt * (reduce ? 60 : 7));
  input.mx += (input.tx - input.mx) * k;
  input.my += (input.ty - input.my) * k;
  input.p += (input.tp - input.p) * (1 - Math.exp(-dt * (reduce ? 60 : 9)));
  hero.style.setProperty('--mx', input.mx.toFixed(4));
  hero.style.setProperty('--my', input.my.toFixed(4));
  hero.style.setProperty('--p', input.p.toFixed(4));
  hero.dataset.etapa = input.p < 0.06 ? '1' : input.p < 0.62 ? '2' : '3';
  if (gl) gl(now / 1000, dt, input);
};
new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(hero);
requestAnimationFrame(tick);

// ====================================================================================
function init() {
  let renderer;
  // Celular: a tela já tem alta densidade, então dispensa o antialias e limita a resolução (bateria e fluidez)
  const touch = matchMedia('(pointer: coarse)').matches;
  const dpr = Math.min(window.devicePixelRatio || 1, touch ? 1.75 : 2);
  try { renderer = new THREE.WebGLRenderer({ antialias: dpr < 1.5, alpha: true, powerPreference: touch ? 'low-power' : 'default' }); } catch (e) { return null; }
  renderer.setPixelRatio(dpr);
  renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  const CAM_Z = 12;
  camera.position.set(0, 0, CAM_Z);
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0x3a372f, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-4, 5, 8);
  scene.add(sun);

  // ---------- Modelo da dobra ----------
  // Folha A4 em pé, nariz em cima. Cada vinco é uma rotação em torno de uma reta; a folha é cortada
  // nos vincos em facetas rígidas e cada faceta guarda quais vincos a carregam.
  const W = 1, H = 1.414, EPS = 0.004;
  const v2 = (x, y) => new THREE.Vector2(x, y);
  const folds = [];
  const addFold = (name, a, b, angle, lift, side) => {
    const d = new THREE.Vector3(b.x - a.x, b.y - a.y, 0).normalize();
    folds.push({ name, a: new THREE.Vector3(a.x, a.y, 0), d, angle, lift, side, m: new THREE.Matrix4() });
    return folds.length - 1;
  };
  // lado de um ponto em relação à reta a→b (positivo = esquerda de quem vai de a para b)
  const sideOf = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

  let facets = [{ f: [v2(-W, -H), v2(W, -H), v2(W, H), v2(-W, H)], c: null, folds: [] }];
  facets.forEach((F) => { F.c = F.f.map((p) => new THREE.Vector3(p.x, p.y, 0)); });

  const splitBy = (a, b) => {
    const out = [];
    for (const F of facets) {
      const s = F.c.map((p) => sideOf(a, b, p));
      if (s.every((x) => x >= -1e-9) || s.every((x) => x <= 1e-9)) { out.push(F); continue; }
      const L = { f: [], c: [], folds: [...F.folds] }, R = { f: [], c: [], folds: [...F.folds] };
      for (let i = 0; i < F.c.length; i++) {
        const j = (i + 1) % F.c.length;
        const si = s[i], sj = s[j];
        if (si >= 0) { L.f.push(F.f[i].clone()); L.c.push(F.c[i].clone()); }
        if (si <= 0) { R.f.push(F.f[i].clone()); R.c.push(F.c[i].clone()); }
        if ((si > 0 && sj < 0) || (si < 0 && sj > 0)) {
          const t = si / (si - sj);
          const f = F.f[i].clone().lerp(F.f[j], t), c = F.c[i].clone().lerp(F.c[j], t);
          L.f.push(f.clone()); L.c.push(c.clone()); R.f.push(f); R.c.push(c);
        }
      }
      if (L.c.length > 2) out.push(L);
      if (R.c.length > 2) out.push(R);
    }
    facets = out;
  };
  const centroid = (F) => F.c.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(F.c.length);
  const foldMatrix = (fd, k, m) => {
    const rot = new THREE.Matrix4().makeRotationAxis(fd.d, fd.angle * k);
    return m.makeTranslation(fd.a.x, fd.a.y, fd.a.z + fd.lift * k).multiply(rot)
      .multiply(new THREE.Matrix4().makeTranslation(-fd.a.x, -fd.a.y, -fd.a.z));
  };
  // dobra uma região inteira (lado "sinal" da reta) e já aplica o vinco, para a próxima etapa
  const crease = (name, a, b, sign, angle, lift, apply = true) => {
    splitBy(a, b);
    const id = addFold(name, a, b, angle, lift);
    const m = foldMatrix(folds[id], 1, new THREE.Matrix4());
    for (const F of facets) {
      const c = centroid(F);
      if (Math.sign(sideOf(a, b, c)) !== sign) continue;
      F.folds.push(id);
      if (apply) F.c.forEach((p) => p.applyMatrix4(m));
    }
    return id;
  };
  // sentido de giro que leva a região para +z (a dobra vem "para cima" da folha)
  const upAngle = (a, b, sign, mag) => {
    const d = new THREE.Vector3(b.x - a.x, b.y - a.y, 0).normalize();
    const r = new THREE.Vector3(-d.y, d.x, 0).multiplyScalar(sign);   // aponta para a região
    return new THREE.Vector3().crossVectors(d, r).z > 0 ? mag : -mag;
  };

  // 1) cantos de cima até o meio
  const nose = v2(0, H);
  // (lado -1 = à direita de quem vai do nariz para baixo: a parte de fora, no lado esquerdo da folha)
  const s1 = [[nose, v2(-W, H - W), -1], [nose, v2(W, H - W), 1]];
  const s1ids = s1.map(([a, b, sg], i) => crease('s1' + i, a, b, sg, upAngle(a, b, sg, Math.PI), EPS));
  // 2) as bordas inclinadas até o meio de novo
  const t22 = Math.tan(Math.PI / 8);
  const s2 = [[nose, v2(-W, H - W / t22), -1], [nose, v2(W, H - W / t22), 1]];
  const s2ids = s2.map(([a, b, sg], i) => crease('s2' + i, a, b, sg, upAngle(a, b, sg, Math.PI), EPS * 3));
  // 3) asas (definidas antes da dobra do meio, viram junto com cada metade)
  const KEEL = 0.36;
  const wing = [[nose, v2(-KEEL, -H), -1], [nose, v2(KEEL, -H), 1]];
  const wids = wing.map(([a, b, sg], i) => crease('w' + i, a, b, sg, upAngle(a, b, sg, Math.PI / 2 * 0.94), 0, false));
  // 4) dobra do meio: cada metade gira 90° para trás e as duas viram a quilha
  const mids = [[v2(0, -H), v2(0, H), 1], [v2(0, -H), v2(0, H), -1]]
    .map(([a, b, sg], i) => crease('c' + i, a, b, sg, -upAngle(a, b, sg, Math.PI / 2 * 0.97), 0, false));
  // ordem em que os vincos se aplicam a um ponto (do mais "interno" para fora)
  const order = [...s1ids, ...s2ids, ...wids, ...mids];

  // ---------- Malha ----------
  const tris = [], edges = [];
  facets.forEach((F, fi) => {
    for (let i = 1; i < F.f.length - 1; i++) tris.push([fi, 0], [fi, i], [fi, i + 1]);
    for (let i = 0; i < F.f.length; i++) edges.push([fi, i], [fi, (i + 1) % F.f.length]);
  });
  const pos = new Float32Array(tris.length * 3), uv = new Float32Array(tris.length * 2);
  tris.forEach(([fi, vi], i) => {
    const p = facets[fi].f[vi];
    uv[i * 2] = (p.x + W) / (2 * W); uv[i * 2 + 1] = (p.y + H) / (2 * H);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const epos = new Float32Array(edges.length * 3);
  const egeo = new THREE.BufferGeometry();
  egeo.setAttribute('position', new THREE.BufferAttribute(epos, 3));

  const tex = new THREE.CanvasTexture(drawSketch());
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  document.fonts && document.fonts.ready.then(() => { drawSketch(tex.image); tex.needsUpdate = true; });
  const paper = new THREE.MeshStandardMaterial({
    map: tex, roughness: 0.9, side: THREE.DoubleSide, flatShading: true,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  const sheet = new THREE.Mesh(geo, paper);
  const lineMat = new THREE.LineBasicMaterial({ color: 0xa79d88, transparent: true, opacity: 0.55 });
  const lines = new THREE.LineSegments(egeo, lineMat);
  const model = new THREE.Group();   // orientação (folha → avião)
  model.add(sheet, lines);
  const rig = new THREE.Group();     // posição, escala e parallax
  rig.add(model);
  scene.add(rig);

  const facetM = facets.map(() => new THREE.Matrix4());
  const tmp = new THREE.Vector3();

  // ---------- Papéis soltos em várias profundidades (parallax de verdade) ----------
  const bits = [];
  const bitGeo = new THREE.BufferGeometry();
  bitGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.35, -0.5, 0, 0.35, -0.5, 0, 0.35, 0.5, 0, -0.35, -0.5, 0, 0.35, 0.5, 0, -0.35, 0.5, 0], 3));
  bitGeo.computeVertexNormals();
  [[-5.8, 2.6, -5, 0.3], [-1.6, -3.1, -3, 0.18], [6.6, 2.9, -7, 0.42], [3.4, -2.7, 1.5, 0.11], [-8, -1.6, -8, 0.5]]
    .forEach(([x, y, z, s], i) => {
      const m = new THREE.Mesh(bitGeo, new THREE.MeshStandardMaterial({
        color: i === 3 ? 0xe4472b : 0xf3efe6, roughness: 0.9, side: THREE.DoubleSide, flatShading: true,
        transparent: true, opacity: i === 3 ? 0.9 : 0.1 + 0.16 * (z + 8) / 6
      }));
      m.scale.setScalar(s);
      m.userData = { x, y, z, sp: 0.15 + (i % 3) * 0.08, ph: i * 1.7 };
      bits.push(m);
      scene.add(m);
    });

  // ---------- Rota pontilhada da decolagem ----------
  const TN = 70, tpos = new Float32Array(TN * 3);
  const tgeo = new THREE.BufferGeometry();
  tgeo.setAttribute('position', new THREE.BufferAttribute(tpos, 3));
  tgeo.setDrawRange(0, 0);
  const dot = document.createElement('canvas'); dot.width = dot.height = 32;
  { const x = dot.getContext('2d'); x.fillStyle = '#fff'; x.beginPath(); x.arc(16, 16, 13, 0, 7); x.fill(); }
  const trail = new THREE.Points(tgeo, new THREE.PointsMaterial({
    color: 0xe4472b, size: 5 * dpr, sizeAttenuation: false, map: new THREE.CanvasTexture(dot), alphaTest: 0.5, transparent: true
  }));
  scene.add(trail);

  // ---------- Tela ----------
  let halfW = 4, halfH = 3, wide = true;
  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    halfH = CAM_Z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    halfW = halfH * camera.aspect;
    wide = camera.aspect > 1.15;
  };
  new ResizeObserver(resize).observe(host);
  resize();

  // orientações: folha (de frente, levemente virada) e avião (nariz para cima e para a direita, asas à mostra)
  const qSheet = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.12, -0.32, 0.1));
  const fwd = new THREE.Vector3(0.85, 0.42, -0.32).normalize();
  const up = new THREE.Vector3(-0.2, 0.55, 0.81);
  up.addScaledVector(fwd, -up.dot(fwd)).normalize();
  const zAxis = up.clone().negate();                    // no modelo, "para cima" é -z
  const xAxis = new THREE.Vector3().crossVectors(fwd, zAxis);
  const qPlane = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, fwd, zAxis));
  const q = new THREE.Quaternion(), qLook = new THREE.Quaternion(), eul = new THREE.Euler();
  const anchor = new THREE.Vector3(), launch = new THREE.Vector3(), at = new THREE.Vector3();

  return (t, dt, inp) => {
    const p = reduce ? 0 : inp.p;
    const k1 = ease(span(p, 0.03, 0.17)), k2 = ease(span(p, 0.17, 0.31));
    const kc = ease(span(p, 0.31, 0.47)), kw = ease(span(p, 0.43, 0.6));
    for (const fd of folds) {
      const k = fd.name.startsWith('s1') ? k1 : fd.name.startsWith('s2') ? k2 : fd.name[0] === 'c' ? kc : kw;
      foldMatrix(fd, k, fd.m);
    }
    poseFrom();
    lineMat.opacity = 0.05 + 0.5 * k1;   // vincos quase invisíveis com a folha aberta

    // posição e tamanho
    const s = wide ? Math.min(1.22, (halfH * 0.66) / H) : Math.min(halfW * 0.6, (halfH * 0.27) / H);
    if (wide) { anchor.set(halfW * 0.5, 0.05, 0); launch.set(halfW * 0.3, -0.35, 0); }
    else { anchor.set(0, halfH * 0.53, 0); launch.set(-halfW * 0.25, halfH * 0.42, 0); }
    const kt = ease(span(p, 0.28, 0.62));
    at.lerpVectors(anchor, launch, kt);
    const idle = 1 - ease(span(p, 0, 0.12));
    at.y += Math.sin(t * 0.9) * 0.08 * (1 - kt * 0.5);

    // decolagem: acelera ao longo do nariz
    const kf = span(p, 0.66, 1);
    const fly = kf * kf * (halfW * 2.4);
    at.addScaledVector(fwd, fly);
    rig.position.copy(at);
    rig.scale.setScalar(s * (1 - 0.35 * kt) * (1 - 0.3 * kf));

    // orientação: folha → avião, com o mouse inclinando tudo
    q.copy(qSheet).slerp(qPlane, kt);
    eul.set(inp.my * 0.22 * (1 - kf), inp.mx * 0.4 * (1 - kf), Math.sin(t * 0.7) * 0.03 * idle);
    qLook.setFromEuler(eul);
    model.quaternion.copy(qLook).multiply(q);

    // rota pontilhada: do ponto de decolagem até o avião
    let n = 0;
    if (kf > 0) {
      const steps = Math.min(TN, Math.floor(fly / 0.22));
      for (let i = 0; i < steps; i++) {
        tmp.copy(launch).addScaledVector(fwd, i * 0.22 + 0.1);
        tmp.toArray(tpos, n * 3); n++;
      }
    }
    tgeo.setDrawRange(0, n);
    tgeo.attributes.position.needsUpdate = true;

    // câmera acompanha o mouse: objetos em profundidades diferentes andam diferente
    camera.position.x += (inp.mx * 0.7 - camera.position.x) * 0.08;
    camera.position.y += (-inp.my * 0.45 - camera.position.y) * 0.08;
    camera.lookAt(0, 0, 0);

    for (const b of bits) {
      const u = b.userData;
      b.position.set(u.x * (wide ? 1 : 0.45), u.y + Math.sin(t * u.sp + u.ph) * 0.25 - p * (3 + u.z * 0.4), u.z);
      b.rotation.set(t * u.sp * 0.7 + u.ph, t * u.sp + u.ph, u.ph);
    }
    renderer.render(scene, camera);
  };

  function poseFrom() {
    facets.forEach((F, fi) => {
      const m = facetM[fi].identity();
      for (const id of order) if (F.folds.includes(id)) m.premultiply(folds[id].m);
    });
    tris.forEach(([fi, vi], i) => {
      const p = facets[fi].f[vi];
      tmp.set(p.x, p.y, 0).applyMatrix4(facetM[fi]).toArray(pos, i * 3);
    });
    edges.forEach(([fi, vi], i) => {
      const p = facets[fi].f[vi];
      tmp.set(p.x, p.y, 0).applyMatrix4(facetM[fi]).toArray(epos, i * 3);
    });
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    egeo.attributes.position.needsUpdate = true;
  }
}

// ---------- O rascunho desenhado na folha (canvas) ----------
function drawSketch(canvas) {
  const c = canvas || document.createElement('canvas');
  const Wd = 1024, Hd = 1448;
  c.width = Wd; c.height = Hd;
  const x = c.getContext('2d');
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const INK = '#2b2923', SOFT = '#b9af9b', RED = '#e4472b';

  x.fillStyle = '#f3efe6'; x.fillRect(0, 0, Wd, Hd);
  // pontinhos de papel de rascunho
  x.fillStyle = '#ddd4c2';
  for (let yy = 40; yy < Hd; yy += 44) for (let xx = 40; xx < Wd; xx += 44) { x.beginPath(); x.arc(xx, yy, 2.2, 0, 7); x.fill(); }

  // traço a lápis: linhas levemente tortas
  const pencil = (pts, w = 4, col = INK) => {
    x.strokeStyle = col; x.lineWidth = w; x.lineCap = 'round'; x.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) {
      x.beginPath();
      pts.forEach(([px, py], i) => { const jx = px + rnd() * 3, jy = py + rnd() * 3; i ? x.lineTo(jx, jy) : x.moveTo(jx, jy); });
      x.globalAlpha = pass ? 0.35 : 0.9; x.stroke();
    }
    x.globalAlpha = 1;
  };
  const box = (x0, y0, w, h, lw, col) => pencil([[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h], [x0, y0]], lw, col);
  const scribble = (x0, y0, w, rows, gap = 30, lw = 5) => {
    for (let r = 0; r < rows; r++) {
      const ww = r === rows - 1 ? w * 0.6 : w * (0.88 + rnd() * 0.2);
      const pts = []; for (let k = 0; k <= 12; k++) pts.push([x0 + (ww * k) / 12, y0 + r * gap + Math.sin(k * 1.7 + r) * 2]);
      pencil(pts, lw, SOFT);
    }
  };

  // janela do navegador (fica na parte de baixo da folha, longe dos cantos que dobram)
  const M = 110, top = 470;
  box(M, top, Wd - M * 2, 880, 5);
  pencil([[M, top + 62], [Wd - M, top + 62]], 4);
  [0, 1, 2].forEach((i) => { x.beginPath(); x.arc(M + 34 + i * 30, top + 31, 9, 0, 7); x.strokeStyle = INK; x.lineWidth = 3.5; x.stroke(); });
  // menu
  x.fillStyle = RED; x.beginPath(); x.arc(M + 52, top + 118, 15, 0, 7); x.fill();
  [0, 1, 2].forEach((i) => pencil([[Wd - M - 300 + i * 80, top + 118], [Wd - M - 250 + i * 80, top + 118]], 5, SOFT));
  // título em contorno, como o do site
  x.font = '900 118px Archivo, Arial Black, sans-serif';
  x.lineWidth = 3.5; x.strokeStyle = INK;
  x.strokeText('SUA', M + 40, top + 290);
  x.strokeText('IDEIA', M + 40, top + 400);
  x.fillStyle = RED; x.fillRect(M + 40 + x.measureText('IDEIA').width + 12, top + 372, 26, 26);
  scribble(M + 44, top + 470, 380, 3);
  // botão
  x.fillStyle = RED;
  x.beginPath(); x.roundRect(M + 44, top + 590, 250, 64, 32); x.fill();
  x.fillStyle = '#fff'; x.font = '600 26px Archivo, Arial, sans-serif'; x.fillText('Começar →', M + 92, top + 631);
  // imagem
  const ix = Wd - M - 300, iy = top + 210;
  box(ix, iy, 250, 300, 4);
  pencil([[ix, iy], [ix + 250, iy + 300]], 2.5, SOFT); pencil([[ix + 250, iy], [ix, iy + 300]], 2.5, SOFT);
  // cards
  [0, 1, 2].forEach((i) => { const cx = M + 44 + i * 252; box(cx, top + 712, 224, 120, 3.5); scribble(cx + 24, top + 752, 150, 2, 28, 4); });

  // anotações de quem rabisca
  x.fillStyle = '#776f5f'; x.font = '500 24px "Martian Mono", monospace';
  x.fillText('v1 · rascunho', M, 420);
  x.fillStyle = RED; x.fillText('→ no ar em breve', Wd - M - 330, top + 590 + 40);
  pencil([[Wd - M - 345, top + 612], [Wd - M - 420, top + 622]], 3, RED);
  return c;
}
