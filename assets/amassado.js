/*
 * Papel amassado: o modal chega como uma bolinha de papel que desamassa na tela e, ao fechar,
 * amassa de novo e cai. O "motor" da dobra (createPaperPath, normais que respeitam os vincos e a
 * luz que só aparece quando o papel está amassado) vem do componente <PaperCrumple /> do React Bits
 * (reactbits.dev, licença MIT + Commons Clause), adaptado para JS puro e para abrir/fechar o modal.
 *
 * Uso:  preparar(w, h)                         → pré-calcula a dobra (pesado, rode em tempo ocioso)
 *       const papel = Papel(dialog)            → null se não houver WebGL
 *       const hide = await papel.open(sheet, { x, y })
 *       await papel.close(sheet)
 */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

// ajustes do React Bits para o nosso caso
const FOLDS = 7, SHARP = 0.6, DEPTH = 0.65, DETAIL = 72, SEED = 7, ROUGH = 0.92, GRAIN = 0.08;
const PAPER = '#ebe5d8';   // verso da folha (--paper-2)

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeOut = (x) => 1 - Math.pow(1 - x, 3);
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

// ---------- React Bits · PaperCrumple: gerador aleatório e simulação da folha ----------
function randomSource(seed) {
  let value = seed | 0;
  return () => {
    value |= 0;
    value = (value + 0x6d2b79f5) | 0;
    let n = Math.imul(value ^ (value >>> 15), 1 | value);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}
function createPaperPath(rest, triangles, shortSide, density, sharpness, depth, seed) {
  const count = rest.length / 3;
  const points = Float64Array.from(rest);
  const previous = Float64Array.from(rest);
  const before = Float64Array.from(rest);
  const edges = [];
  const hinges = [];
  const adjacency = new Map();
  const random = randomSource(seed);
  const guides = Array.from({ length: density }, () => {
    const angle = random() * Math.PI * 2;
    return { x: Math.cos(angle), y: Math.sin(angle), phase: random() * Math.PI * 2, weight: random() * 0.6 + 0.4 };
  });
  for (let t = 0; t < triangles.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = triangles[t + k], b = triangles[t + ((k + 1) % 3)], opposite = triangles[t + ((k + 2) % 3)];
      const key = Math.min(a, b) * count + Math.max(a, b);
      const other = adjacency.get(key);
      if (!other) {
        adjacency.set(key, { a, b, opposite });
        const length = Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1]);
        edges.push(a * 3, b * 3, length);
      } else {
        const c = other.opposite * 3, d = opposite * 3;
        const length = Math.hypot(rest[c] - rest[d], rest[c + 1] - rest[d + 1]);
        const mx = (rest[c] + rest[d]) * 0.5, my = (rest[c + 1] + rest[d + 1]) * 0.5;
        let weakness = 0;
        for (const guide of guides) {
          const distance = Math.abs(Math.sin(((mx * guide.x + my * guide.y) / shortSide) * 4 + guide.phase));
          weakness = Math.max(weakness, Math.exp(-distance * distance * 80) * guide.weight);
        }
        hinges.push(c, d, length, 0.12 + (1 - weakness) * 0.75);
      }
    }
  }
  const spacing = Math.sqrt((shortSide * shortSide) / count);
  const thickness = shortSide * 0.008;
  const samples = [rest.slice()];
  const frameCount = 64;
  const stepsPerFrame = 3;
  const totalSteps = frameCount * stepsPerFrame;
  let initialRadius = 0;
  for (let i = 0; i < rest.length; i += 3) initialRadius = Math.max(initialRadius, Math.hypot(rest[i] / 0.94, rest[i + 1] / 1.02));
  initialRadius *= 1.02;
  function constrain(list, stride, stiffness, reverse) {
    for (let n = 0; n < list.length; n += stride) {
      const edge = reverse ? list.length - stride - n : n;
      const a = list[edge], b = list[edge + 1];
      const dx = points[b] - points[a], dy = points[b + 1] - points[a + 1], dz = points[b + 2] - points[a + 2];
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (length < 0.000001) continue;
      const weight = stride === 4 ? list[edge + 3] : 1;
      const amount = (1 - list[edge + 2] / length) * 0.5 * stiffness * weight;
      points[a] += dx * amount; points[b] -= dx * amount;
      points[a + 1] += dy * amount; points[b + 1] -= dy * amount;
      points[a + 2] += dz * amount; points[b + 2] -= dz * amount;
    }
  }
  function separateLayers() {
    const margin = thickness * 2;
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3;
      const ax = points[a], ay = points[a + 1], az = points[a + 2];
      const bx = points[b] - ax, by = points[b + 1] - ay, bz = points[b + 2] - az;
      const cx = points[c] - ax, cy = points[c + 1] - ay, cz = points[c + 2] - az;
      let nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
      const length = Math.hypot(nx, ny, nz);
      if (length < 0.0000001) continue;
      nx /= length; ny /= length; nz /= length;
      const minX = Math.min(ax, points[b], points[c]) - margin, maxX = Math.max(ax, points[b], points[c]) + margin;
      const minY = Math.min(ay, points[b + 1], points[c + 1]) - margin, maxY = Math.max(ay, points[b + 1], points[c + 1]) + margin;
      const minZ = Math.min(az, points[b + 2], points[c + 2]) - margin, maxZ = Math.max(az, points[b + 2], points[c + 2]) + margin;
      const bb = bx * bx + by * by + bz * bz, cc = cx * cx + cy * cy + cz * cz;
      const bc = bx * cx + by * cy + bz * cz;
      const determinant = bb * cc - bc * bc;
      if (determinant < 0.0000000001) continue;
      for (let p = 0; p < points.length; p += 3) {
        if (p === a || p === b || p === c) continue;
        if (points[p] < minX || points[p] > maxX || points[p + 1] < minY || points[p + 1] > maxY || points[p + 2] < minZ || points[p + 2] > maxZ) continue;
        const rx = rest[p] - (rest[a] + rest[b] + rest[c]) / 3;
        const ry = rest[p + 1] - (rest[a + 1] + rest[b + 1] + rest[c + 1]) / 3;
        if (rx * rx + ry * ry < spacing * spacing * 6) continue;
        const dx = points[p] - ax, dy = points[p + 1] - ay, dz = points[p + 2] - az;
        const distance = dx * nx + dy * ny + dz * nz;
        const previousDistance = (before[p] - before[a]) * nx + (before[p + 1] - before[a + 1]) * ny + (before[p + 2] - before[a + 2]) * nz;
        const side = previousDistance >= 0 ? 1 : -1;
        if (distance * side >= thickness || Math.abs(distance) > margin) continue;
        const pb = dx * bx + dy * by + dz * bz, pc = dx * cx + dy * cy + dz * cz;
        const u = (cc * pb - bc * pc) / determinant;
        const v = (bb * pc - bc * pb) / determinant;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const w = 1 - u - v;
        const correction = (thickness * side - distance) / (1 + w * w + u * u + v * v);
        for (let axis = 0; axis < 3; axis++) {
          const normal = axis === 0 ? nx : axis === 1 ? ny : nz;
          const movement = normal * correction;
          points[p + axis] += movement;
          points[a + axis] -= movement * w;
          points[b + axis] -= movement * u;
          points[c + axis] -= movement * v;
        }
      }
    }
  }
  for (let step = 1; step <= totalSteps; step++) {
    const progress = step / totalSteps;
    const compression = progress * progress * (3 - 2 * progress);
    const radius = initialRadius * (1 - compression) + shortSide * (0.19 - depth * 0.025) * compression;
    before.set(points);
    for (let i = 0; i < points.length; i += 3) {
      const x = rest[i] / shortSide, y = rest[i + 1] / shortSide;
      let buckle = 0;
      for (const guide of guides) buckle += Math.sin((x * guide.x + y * guide.y) * 5 + guide.phase) * guide.weight;
      for (let axis = 0; axis < 3; axis++) {
        const velocity = (points[i + axis] - previous[i + axis]) * 0.55;
        previous[i + axis] = points[i + axis];
        points[i + axis] += clamp(velocity, -spacing * 0.15, spacing * 0.15);
      }
      points[i + 2] += (buckle / density) * shortSide * 0.0007 * Math.sin(progress * Math.PI);
    }
    for (let pass = 0; pass < 18; pass++) {
      constrain(hinges, 4, 0.45 * (1 - sharpness * 0.4), pass % 2 === 0);
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i] / 0.94, y = points[i + 1] / 1.02, z = points[i + 2] / 0.86;
        const distance = Math.hypot(x, y, z);
        if (distance > radius) {
          const push = (1 - radius / distance) * 0.55;
          points[i] -= points[i] * push; points[i + 1] -= points[i + 1] * push; points[i + 2] -= points[i + 2] * push;
        }
      }
      constrain(edges, 3, 1, pass % 2 !== 0);
      if (pass === 8 || pass === 17) separateLayers();
    }
    for (let h = 0; h < hinges.length; h += 4) {
      const a = hinges[h], b = hinges[h + 1];
      const length = Math.hypot(points[a] - points[b], points[a + 1] - points[b + 1], points[a + 2] - points[b + 2]);
      if (length < hinges[h + 2] * 0.86) hinges[h + 2] += (length - hinges[h + 2]) * 0.12;
    }
    if (step % stepsPerFrame === 0) samples.push(Float32Array.from(points));
  }
  return samples;   // (a versão original também calcula o estado "com vincos"; aqui o modal sempre volta liso)
}

// ---------- malha e dobra pré-calculadas, uma por proporção da folha ----------
const cache = new Map();
const keyOf = (w, h) => Math.round(clamp(h / w, 0.5, 3) * 10) / 10;
export function preparar(w, h) {
  const aspect = keyOf(w, h);
  if (cache.has(aspect)) return cache.get(aspect);
  const shortSide = Math.min(1, aspect);
  const resolution = Math.round(clamp(DETAIL / 4, 8, 24));
  const columns = Math.max(8, Math.round(resolution / Math.max(1, aspect)));
  const rows = Math.max(8, Math.round(resolution * Math.min(1, aspect)));
  const rng = randomSource(SEED);
  const count = (columns + 1) * (rows + 1);
  const original = new Float32Array(count * 3), uvs = new Float32Array(count * 2), indices = [];
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= columns; col++) {
      const index = row * (columns + 1) + col;
      const u = (col + (col > 0 && col < columns ? (rng() - 0.5) * 0.5 : 0)) / columns;
      const v = (row + (row > 0 && row < rows ? (rng() - 0.5) * 0.5 : 0)) / rows;
      original[index * 3] = u - 0.5;
      original[index * 3 + 1] = (v - 0.5) * aspect;
      uvs[index * 2] = u; uvs[index * 2 + 1] = v;
      if (col < columns && row < rows) {
        const a = index, b = index + 1, c = index + columns + 1, d = c + 1;
        if (rng() > 0.5) indices.push(a, b, d, a, d, c); else indices.push(a, b, c, b, d, c);
      }
    }
  }
  const data = { aspect, count, uvs, indices, samples: createPaperPath(original, indices, shortSide, FOLDS, SHARP, DEPTH, SEED) };
  cache.set(aspect, data);
  return data;
}

export function Papel(host) {
  let renderer;
  const touch = matchMedia('(pointer: coarse)').matches;
  const dpr = Math.min(window.devicePixelRatio || 1, touch ? 1.75 : 2);
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }); }
  catch (e) { return null; }
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.className = 'paper-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 10000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xa4a0b0, 1.35));
  const light = new THREE.DirectionalLight(0xfffaf0, 1.8);
  scene.add(light);

  // 1 unidade do mundo = 1 px da tela no plano z = 0
  let vw = 1, vh = 1;
  const resize = () => {
    vw = innerWidth; vh = innerHeight;
    renderer.setSize(vw, vh);
    camera.aspect = vw / vh;
    camera.position.set(0, 0, vh / (2 * Math.tan(THREE.MathUtils.degToRad(17.5))));
    camera.near = camera.position.z * 0.05; camera.far = camera.position.z * 4;
    camera.updateProjectionMatrix();
    const reach = Math.max(vw, vh), ang = THREE.MathUtils.degToRad(-35);
    light.position.set(Math.sin(ang) * reach, Math.cos(ang) * reach, reach * 4);
  };

  // textura de grão (relevo do papel), igual ao React Bits
  const rng = randomSource(SEED);
  const grainData = new Uint8Array(128 * 128 * 4);
  for (let i = 0; i < grainData.length; i += 4) { const v = 100 + Math.floor(rng() * 155); grainData[i] = grainData[i + 1] = grainData[i + 2] = v; grainData[i + 3] = 255; }
  const grain = new THREE.DataTexture(grainData, 128, 128);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.magFilter = grain.minFilter = THREE.LinearFilter;
  grain.needsUpdate = true;

  const texCanvas = document.createElement('canvas');
  const tex = new THREE.CanvasTexture(texCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // a luz só "aparece" conforme o papel amassa: lisa, a folha fica idêntica ao modal de verdade
  const lighting = { value: 0 };
  const base = { roughness: ROUGH, metalness: 0, bumpMap: grain, bumpScale: GRAIN * 0.32 };
  const front = new THREE.MeshStandardMaterial({ ...base, map: tex, side: THREE.FrontSide });
  const back = new THREE.MeshStandardMaterial({ ...base, color: PAPER, side: THREE.BackSide });
  for (const m of [front, back]) {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.paperLighting = lighting;
      shader.fragmentShader = 'uniform float paperLighting;\n' + shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        'outgoingLight = mix(diffuseColor.rgb, outgoingLight, paperLighting);\n#include <opaque_fragment>'
      );
    };
    m.customProgramCacheKey = () => 'paper-' + (m === back ? 'back' : 'front');
  }

  const sheetGroup = new THREE.Group();
  const rig = new THREE.Group();
  rig.add(sheetGroup);
  scene.add(rig);

  // geometria "achatada" (um vértice por canto de triângulo) para os vincos ficarem nítidos
  const meshes = new Map();
  const meshFor = (data) => {
    if (meshes.has(data.aspect)) return meshes.get(data.aspect);
    const { indices, count, uvs, samples } = data;
    const positions = new Float32Array(count * 3);
    const rPos = new Float32Array(indices.length * 3), rNor = new Float32Array(indices.length * 3), rUv = new Float32Array(indices.length * 2);
    const faceN = new Float32Array(indices.length);
    const incident = Array.from({ length: count }, () => []);
    for (let i = 0; i < indices.length; i++) {
      rUv[i * 2] = uvs[indices[i] * 2]; rUv[i * 2 + 1] = uvs[indices[i] * 2 + 1];
      incident[indices[i]].push(Math.floor(i / 3) * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(rPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(rNor, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(rUv, 2));
    const group = new THREE.Group();
    group.add(new THREE.Mesh(geo, front), new THREE.Mesh(geo, back));
    let last = -1;
    const deform = (fold) => {
      fold = clamp(fold, 0, 1);
      if (fold === last) return;
      last = fold;
      const f = fold * (samples.length - 1), lo = Math.floor(f), hi = Math.min(lo + 1, samples.length - 1), mix = f - lo;
      const A = samples[lo], B = samples[hi];
      for (let i = 0; i < positions.length; i++) positions[i] = A[i] + (B[i] - A[i]) * mix;
      for (let face = 0; face < indices.length; face += 3) {
        const a = indices[face] * 3, b = indices[face + 1] * 3, c = indices[face + 2] * 3;
        const bx = positions[b] - positions[a], by = positions[b + 1] - positions[a + 1], bz = positions[b + 2] - positions[a + 2];
        const cx = positions[c] - positions[a], cy = positions[c + 1] - positions[a + 1], cz = positions[c + 2] - positions[a + 2];
        const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
        const l = Math.hypot(nx, ny, nz) || 1;
        faceN[face] = nx / l; faceN[face + 1] = ny / l; faceN[face + 2] = nz / l;
      }
      for (let i = 0; i < indices.length; i++) {
        const s = indices[i] * 3, face = Math.floor(i / 3) * 3;
        let nx = 0, ny = 0, nz = 0;
        for (const nb of incident[indices[i]]) {
          const dot = faceN[face] * faceN[nb] + faceN[face + 1] * faceN[nb + 1] + faceN[face + 2] * faceN[nb + 2];
          const w = THREE.MathUtils.smoothstep(dot, 0.88 - (1 - SHARP) * 0.18, 0.98);
          nx += faceN[nb] * w; ny += faceN[nb + 1] * w; nz += faceN[nb + 2] * w;
        }
        const l = Math.hypot(nx, ny, nz) || 1;
        rPos[i * 3] = positions[s]; rPos[i * 3 + 1] = positions[s + 1]; rPos[i * 3 + 2] = positions[s + 2];
        rNor[i * 3] = nx / l; rNor[i * 3 + 1] = ny / l; rNor[i * 3 + 2] = nz / l;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.normal.needsUpdate = true;
      geo.computeBoundingSphere();
      lighting.value = THREE.MathUtils.smoothstep(fold, 0, 0.4);
    };
    const m = { group, deform };
    meshes.set(data.aspect, m);
    return m;
  };

  let current = null;
  const setup = (sheet) => {
    resize(); paint(sheet);
    const r = sheet.getBoundingClientRect();
    // usa a dobra já calculada mais parecida (a folha é esticada para caber); só calcula se não houver nenhuma
    const want = r.height / r.width;
    let data = null;
    for (const d of cache.values()) if (Math.abs(d.aspect - want) < 0.35 && (!data || Math.abs(d.aspect - want) < Math.abs(data.aspect - want))) data = d;
    if (!data) data = preparar(r.width, r.height);
    const m = meshFor(data);
    if (current !== m.group) { if (current) sheetGroup.remove(current); sheetGroup.add(m.group); current = m.group; }
    sheetGroup.scale.set(r.width, r.height / data.aspect, r.width);   // unidade → pixels
    grain.repeat.set(5, 5 * data.aspect);
    return { r, deform: m.deform };
  };

  // a "foto" do modal impressa no papel: fundo pontilhado, borda, título e linhas a lápis no lugar dos textos
  const paint = (sheet) => {
    const r = sheet.getBoundingClientRect();
    const S = Math.min(2, 1400 / Math.max(r.width, r.height)) * Math.min(dpr, 1.5);
    const tw = Math.round(r.width * S), th = Math.round(r.height * S);
    // tamanho novo = a GPU precisa de uma textura nova (senão sobra um pedaço do modal anterior)
    if (tw !== texCanvas.width || th !== texCanvas.height) tex.dispose();
    texCanvas.width = tw; texCanvas.height = th;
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
      const k = clamp((now - t0) / ms, 0, 1);
      step(k);
      renderer.render(scene, camera);
      if (k < 1) requestAnimationFrame(frame); else done();
    };
    requestAnimationFrame(frame);
  });
  const show = (on) => { canvas.style.display = on ? 'block' : 'none'; };
  // a bolinha da simulação tem ~35% da largura da folha; durante o voo ela fica menor
  const ballScale = (w) => clamp(110 / (w * 0.35), 0.25, 1);

  return {
    async open(sheet, from) {
      const { r, deform } = setup(sheet);
      const end = toWorld(r.left + r.width / 2, r.top + r.height / 2);
      const start = from ? toWorld(from.x, from.y) : end.clone().add(new THREE.Vector3(0, -vh * 0.25, 0));
      const s0 = ballScale(r.width), spin = (Math.random() < 0.5 ? -1 : 1) * (2.2 + Math.random());
      deform(1);
      show(true);
      // 1) a bolinha é jogada do clique até o centro
      await animate(420, (k) => {
        const e = easeOut(k);
        rig.position.lerpVectors(start, end, e);
        rig.position.y += Math.sin(Math.PI * k) * Math.min(150, vh * 0.16);
        rig.position.z = 140 * Math.sin(Math.PI * k);
        rig.rotation.set(spin * 0.5 * (1 - e), spin * (1 - e), spin * 0.8 * (1 - e));
        rig.scale.setScalar(s0 * (0.55 + 0.45 * e));
      });
      // 2) e desamassa até virar o modal, no lugar exato dele
      await animate(900, (k) => {
        const e = easeInOut(k);
        deform(1 - e);
        rig.position.copy(end);
        rig.position.z = 50 * Math.sin(Math.PI * e);
        rig.rotation.set(0.2 * (1 - e) * Math.sin(k * 6), -0.3 * (1 - e), 0.15 * (1 - e));
        rig.scale.setScalar(s0 + (1 - s0) * e);
      });
      return () => show(false);
    },

    async close(sheet) {
      const { r, deform } = setup(sheet);
      const at = toWorld(r.left + r.width / 2, r.top + r.height / 2);
      const s1 = ballScale(r.width), spin = Math.random() < 0.5 ? -1 : 1;
      rig.position.copy(at); rig.rotation.set(0, 0, 0); rig.scale.setScalar(1);
      deform(0);
      renderer.render(scene, camera);
      show(true);
      // 1) amassa
      await animate(700, (k) => {
        const e = easeInOut(k);
        deform(e);
        rig.scale.setScalar(1 + (s1 - 1) * e);
        rig.rotation.set(0.35 * e, 0.6 * e * spin, 0.45 * e * spin);
        rig.position.z = 60 * Math.sin(Math.PI * e);
      });
      // 2) a bolinha pula e cai para fora da tela
      const drift = spin * Math.min(220, vw * 0.25), fall = at.y + vh / 2 + 200;
      await animate(560, (k) => {
        rig.position.x = at.x + drift * k;
        rig.position.y = at.y + 90 * Math.sin(Math.PI * Math.min(1, k * 1.6)) * (1 - k) - fall * k * k;
        rig.rotation.x += 0.09; rig.rotation.z += 0.12 * spin;
      });
      show(false);
    }
  };
}
