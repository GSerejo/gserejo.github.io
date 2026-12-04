/*
 * Topography: terreno 3D desenhado em curvas de nível que sobe sob o cursor.
 * Adaptado do componente Topography do React Bits (reactbits.dev, licença MIT + Commons Clause)
 * para JavaScript puro, sem React. Mantido: relevo, curvas, "lift" no hover e pulso no clique.
 * Removido: marcadores, glitch, bloom e profundidade de campo. Novo: cor de destaque no rastro.
 *
 * Uso: Topography(elemento, { color, hot, lineCount, ... })  → { destroy() }
 */
(function () {
  const FOV = 0.32, ORBIT = 9, NEAR = 0.05, FAR = 160, HEIGHT = 1.7, FREQUENCY = 0.45;
  const INTRO_SECONDS = 2.8, MAX_PULSES = 4, SCULPT_SIZE = 256, SCULPT_SPAN = 48, MAX_CELLS = 200000;
  const SUN = [-0.81, 0.58, -0.02];

  const COMMON = `
precision highp float;
precision highp int;
uniform float uFrequency;
uniform vec2 uMorph;
uniform sampler2D uSculpt;
uniform float uSculptOn;
uniform vec4 uPulses[${MAX_PULSES}];
uniform vec3 uEye;
uniform vec3 uForward;
uniform vec3 uNear;

uint lattice(ivec2 p) {
  uvec2 q = uvec2(p + 1073741824);
  uint h = q.x * 2654435761u + q.y * 2246822519u;
  h = (h ^ (h >> 15u)) * 739982445u;
  h = (h ^ (h >> 12u)) * 695872825u;
  return h ^ (h >> 15u);
}
float corner(ivec2 c, vec2 f) {
  uint h = lattice(c);
  vec2 g = vec2(float(h & 65535u), float(h >> 16u)) / 32767.5 - 1.0;
  return dot(g, f);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  ivec2 c = ivec2(i);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = corner(c, f);
  float b = corner(c + ivec2(1, 0), f - vec2(1.0, 0.0));
  float d = corner(c + ivec2(0, 1), f - vec2(0.0, 1.0));
  float e = corner(c + ivec2(1, 1), f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(d, e, u.x), u.y);
}
vec2 octave(vec2 p, vec2 shift) {
  return vec2(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + shift;
}
float relief(vec2 t) {
  vec2 p = t * uFrequency;
  vec2 w = vec2(noise(p * 0.42 + uMorph), noise(p * 0.42 - uMorph.yx + vec2(5.2, 1.3)));
  p += w * 0.8;
  float n = noise(p) * 0.55;
  p = octave(p, vec2(7.1, 3.7));
  n += noise(p) * 0.15;
  p = octave(p, vec2(1.9, 8.3));
  n += noise(p) * 0.04;
  float s = log(1.0 + exp(7.0 * (3.0 * n + 0.05))) / 7.0;
  return s * s * 1.4 + 0.1 * n;
}
float swell(vec2 t) {
  float lift = 0.0;
  for (int i = 0; i < ${MAX_PULSES}; i++) {
    vec4 p = uPulses[i];
    if (p.w <= 0.0) continue;
    float x = (length(t - p.xy) - p.z) / (0.28 + p.z * 0.05);
    lift += exp(-x * x) * p.w;
  }
  return lift;
}
vec4 sculpted(vec2 t) {
  return uSculptOn > 0.5 ? textureLod(uSculpt, t / ${SCULPT_SPAN}.0, 0.0) : vec4(0.0);
}
float settle(vec2 world) {
  float depth = dot(vec3(world.x, 0.0, world.y) - uEye, uForward);
  float x = clamp((depth - uNear.x) / max(uNear.y - uNear.x, 1e-3), 0.0, 1.0);
  return mix(uNear.z, 1.0, x * x * x * (x * (x * 6.0 - 15.0) + 10.0));
}
`;

  const FIELD = `#version 300 es
${COMMON}
uniform ivec2 uBase;
uniform float uCell;
uniform float uDetail;
layout(location = 0) out vec4 outField;
layout(location = 1) out vec4 outHeight;
void main() {
  vec2 t = vec2(uBase + ivec2(gl_FragCoord.xy)) * uCell;
  vec4 carved = sculpted(t);
  float ring = swell(t);
  float ground = relief(t) + carved.r + ring * 0.14;
  vec2 dp = t * uFrequency * 5.0 + vec2(13.1, 4.7);
  float fine = noise(dp) * 0.6 + noise(octave(dp, vec2(2.3, 6.1))) * 0.3;
  outField = vec4(carved.g, ring, ground, carved.r);
  outHeight = vec4(ground + uDetail * 0.1 * fine, 0.0, 0.0, 1.0);
}`;

  const terrainVertex = (baked) => `#version 300 es
#define BAKED ${baked ? 1 : 0}
${COMMON}
uniform sampler2D uField;
uniform ivec2 uOrigin;
uniform ivec2 uCamCell;
uniform vec2 uCamFrac;
uniform float uCell;
uniform int uStride;
uniform float uHeight;
uniform mat4 uViewProj;
out vec2 vTexel;
out vec2 vTerrain;
out float vDepth;
out float vLift;
out vec3 vNormal;
float ground(vec2 t) { return relief(t) + swell(t) * 0.14; }
void main() {
  ivec2 step = ivec2(gl_VertexID >> 1, gl_InstanceID + (gl_VertexID & 1)) * uStride;
  ivec2 local = uOrigin + step;
  vec2 terrain = vec2(local + uCamCell) * uCell;
  vec2 world = vec2(local) * uCell - uCamFrac;
  float k = settle(world);
#if BAKED
  ivec2 texel = step + 2;
  vec4 c = texelFetch(uField, texel, 0);
  vec4 l = texelFetch(uField, texel - ivec2(1, 0), 0);
  vec4 r = texelFetch(uField, texel + ivec2(1, 0), 0);
  vec4 d = texelFetch(uField, texel - ivec2(0, 1), 0);
  vec4 u = texelFetch(uField, texel + ivec2(0, 1), 0);
  float h = (c.b - c.a) * k + c.a;
  float dx = (l.b - l.a - r.b + r.a) * k + l.a - r.a;
  float dz = (d.b - d.a - u.b + u.a) * k + d.a - u.a;
  vNormal = vec3(dx * uHeight / (2.0 * uCell), 1.0, dz * uHeight / (2.0 * uCell));
  vTexel = vec2(texel) + 0.5;
#else
  float h = ground(terrain) * k;
  float hx = ground(terrain + vec2(0.04, 0.0)) * k;
  float hz = ground(terrain + vec2(0.0, 0.04)) * k;
  vNormal = vec3((h - hx) * uHeight / 0.04, 1.0, (h - hz) * uHeight / 0.04);
  vTexel = vec2(0.0);
#endif
  vec4 clip = uViewProj * vec4(world.x, h * uHeight, world.y, 1.0);
  gl_Position = clip;
  vTerrain = terrain;
  vDepth = clip.w;
  vLift = h * uHeight;
}`;

  const terrainFragment = (baked) => `#version 300 es
#define BAKED ${baked ? 1 : 0}
${COMMON}
uniform sampler2D uField;
uniform highp sampler2D uHeightField;
uniform float uDetail;
uniform float uLines;
uniform float uLineWidth;
uniform float uMajor;
uniform vec3 uColor;
uniform vec3 uHot;
uniform float uBrightness;
uniform vec2 uFade;
uniform vec4 uHeat;
uniform vec4 uLamp;
uniform vec3 uSun;
uniform float uRefDepth;
uniform float uReveal;
uniform float uLightMode;
uniform float uOpacity;
in vec2 vTexel;
in vec2 vTerrain;
in float vDepth;
in float vLift;
in vec3 vNormal;
out vec4 outColor;

float smoother(float x) {
  x = clamp(x, 0.0, 1.0);
  return x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}
float stroke(float dist, float width, float soft, float density, float crowd) {
  float cover = max(0.0, min(min(width, soft), 0.5 * (width + soft) - dist)) / soft;
  return mix(cover, min(width * density, 1.0) * 0.6, crowd);
}
float sampleHeight(vec2 coord, out vec2 slope) {
  vec2 u = coord - 0.5;
  vec2 i = floor(u + 0.5);
  vec2 f = u - i;
  vec3 wx = vec3(0.5 * (0.5 - f.x) * (0.5 - f.x), 0.75 - f.x * f.x, 0.5 * (0.5 + f.x) * (0.5 + f.x));
  vec3 wy = vec3(0.5 * (0.5 - f.y) * (0.5 - f.y), 0.75 - f.y * f.y, 0.5 * (0.5 + f.y) * (0.5 + f.y));
  vec3 dx = vec3(f.x - 0.5, -2.0 * f.x, 0.5 + f.x);
  vec3 dy = vec3(f.y - 0.5, -2.0 * f.y, 0.5 + f.y);
  ivec2 base = ivec2(i) - 1;
  float total = 0.0;
  slope = vec2(0.0);
  for (int y = 0; y < 3; y++) {
    float a = texelFetch(uHeightField, base + ivec2(0, y), 0).r;
    float b = texelFetch(uHeightField, base + ivec2(1, y), 0).r;
    float c = texelFetch(uHeightField, base + ivec2(2, y), 0).r;
    float row = a * wx.x + b * wx.y + c * wx.z;
    total += row * wy[y];
    slope += vec2((a * dx.x + b * dx.y + c * dx.z) * wy[y], row * dy[y]);
  }
  return total;
}
void main() {
  vec2 spot = vTerrain;
#if BAKED
  vec2 ex = dFdx(vTexel);
  vec2 ey = dFdy(vTexel);
  vec2 slope;
  float h = sampleHeight(vTexel, slope);
  vec4 field = texture(uField, vTexel / vec2(textureSize(uField, 0)));
  float trail = field.r;
  float ring = field.g;
  float gx = dot(slope, ex) * uLines;
  float gy = dot(slope, ey) * uLines;
#else
  vec2 dp = spot * uFrequency * 5.0 + vec2(13.1, 4.7);
  float ring = swell(spot);
  float h = relief(spot) + ring * 0.14 + uDetail * 0.1 * (noise(dp) * 0.6 + noise(octave(dp, vec2(2.3, 6.1))) * 0.3);
  float trail = 0.0;
  float gx = dFdx(h) * uLines;
  float gy = dFdy(h) * uLines;
#endif
  float lc = h * uLines + 0.5;
  float density = max(sqrt(gx * gx + gy * gy), 1e-5);
  float dist = abs(fract(lc + 0.5) - 0.5) / density;
  float major = uMajor * (1.0 - step(0.5, mod(floor(lc + 0.5), 5.0)));

  vec2 hd = spot - uHeat.xy;
  float heat = exp(-dot(hd, hd) / (uHeat.z * uHeat.z)) * uHeat.w + trail * 0.6;
  float energy = heat + ring;

  float depth = max(vDepth, 0.01);
  float persp = clamp(sqrt(uRefDepth / depth), 0.6, 1.6);
  float width = uLineWidth * persp * (1.0 + 0.6 * major) * (1.0 + 0.45 * min(energy, 1.5));
  float soft = 1.0;
  float crowd = smoothstep(0.3, 0.75, density * max(width, soft));
  float cover = stroke(dist, width, soft, density, crowd);

  vec3 normal = normalize(vNormal);
  float sun = clamp(dot(normal, uSun), 0.0, 1.0);
  vec3 toLamp = uLamp.xyz - vec3(vTerrain.x, vLift, vTerrain.y);
  float lampDistance = length(toLamp);
  float lamp = clamp(dot(normal, toLamp / max(lampDistance, 1e-3)), 0.0, 1.0) * uLamp.w / (1.0 + lampDistance * lampDistance * 0.9);
  float level = mix(0.45, 1.05, smoothstep(0.0, 1.1, h)) * mix(0.35, 1.25, sun * sun) * (1.0 + 0.6 * major);
  level += heat * 1.4 + ring * 3.0 + lamp * 1.2;

  float fade = 1.0 - smoother((depth - uFade.x) / max(uFade.y - uFade.x, 1e-3));
  float light = cover * level * fade * uBrightness * uReveal;
  vec3 tint = mix(uColor, uHot, clamp(energy * 1.3, 0.0, 1.0));

  if (uLightMode > 0.5) {
    float ink = (1.0 - exp(-light * 1.8)) * 0.92 * uOpacity;
    outColor = vec4(tint * ink, ink);
    return;
  }
  vec3 color = 1.0 - exp(-tint * light * 1.8);
  outColor = vec4(color, max(max(color.r, color.g), color.b)) * uOpacity;
}`;

  const FULLSCREEN = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  const SCULPT = `#version 300 es
precision highp float;
uniform sampler2D uPrevious;
uniform vec4 uSegment;
uniform vec4 uBrush;
uniform vec4 uBurst;
uniform vec2 uDecay;
out vec4 outColor;
vec2 wrapped(vec2 d) { return d - ${SCULPT_SPAN}.0 * floor(d / ${SCULPT_SPAN}.0 + 0.5); }
void main() {
  vec4 previous = texelFetch(uPrevious, ivec2(gl_FragCoord.xy), 0);
  vec2 t = gl_FragCoord.xy / ${SCULPT_SIZE}.0 * ${SCULPT_SPAN}.0;
  vec2 a = wrapped(t - uSegment.xy);
  vec2 ab = uSegment.zw - uSegment.xy;
  float k = clamp(dot(a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  vec2 d = a - ab * k;
  float g = exp(-dot(d, d) / (uBrush.x * uBrush.x)) * uBrush.w;
  float height = previous.r * uDecay.x;
  height += (uBrush.y - height) * g * uBrush.z;
  float heat = previous.g * uDecay.y;
  heat += (1.0 - heat) * g * uBrush.z;
  vec2 b = wrapped(t - uBurst.xy);
  height += uBurst.w * exp(-dot(b, b) / (uBurst.z * uBurst.z));
  outColor = vec4(height, heat, 0.0, 1.0);
}`;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smoother = (x) => { const t = clamp(x, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };

  const lattice = (x, y) => {
    let h = (Math.imul(x + 1073741824, 2654435761) + Math.imul(y + 1073741824, 2246822519)) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 739982445) >>> 0;
    h = Math.imul(h ^ (h >>> 12), 695872825) >>> 0;
    return (h ^ (h >>> 15)) >>> 0;
  };
  const corner = (cx, cy, fx, fy) => {
    const h = lattice(cx, cy);
    return ((h & 65535) / 32767.5 - 1) * fx + ((h >>> 16) / 32767.5 - 1) * fy;
  };
  const noise = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = corner(ix, iy, fx, fy), b = corner(ix + 1, iy, fx - 1, fy);
    const d = corner(ix, iy + 1, fx, fy - 1), e = corner(ix + 1, iy + 1, fx - 1, fy - 1);
    const top = a + (b - a) * ux;
    return top + (d + (e - d) * ux - top) * uy;
  };
  const relief = (tx, tz, frequency, morphX, morphZ) => {
    let px = tx * frequency, pz = tz * frequency;
    const wx = noise(px * 0.42 + morphX, pz * 0.42 + morphZ);
    const wz = noise(px * 0.42 - morphZ + 5.2, pz * 0.42 - morphX + 1.3);
    px += wx * 0.8; pz += wz * 0.8;
    let n = noise(px, pz) * 0.55;
    const qx = 1.6 * px - 1.2 * pz + 7.1, qz = 1.2 * px + 1.6 * pz + 3.7;
    n += noise(qx, qz) * 0.15;
    n += noise(1.6 * qx - 1.2 * qz + 1.9, 1.2 * qx + 1.6 * qz + 8.3) * 0.04;
    const s = Math.log(1 + Math.exp(7 * (3 * n + 0.05))) / 7;
    return s * s * 1.4 + 0.1 * n;
  };

  const toRgb = (hex) => {
    let h = String(hex || '#ffffff').replace('#', '').trim();
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const num = parseInt(h.slice(0, 6), 16);
    return Number.isNaN(num) ? [1, 1, 1] : [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
  };
  const orient = (yaw, pitch) => {
    const cp = Math.cos(pitch);
    const f = [Math.sin(yaw) * cp, -Math.sin(pitch), Math.cos(yaw) * cp];
    const r = [Math.cos(yaw), 0, -Math.sin(yaw)];
    const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
    return { f, r, u };
  };
  const lens = (aspect) => clamp(0.4877 / aspect, FOV, 0.6);
  const viewProjection = ({ eye, f, r, u }, aspect, out) => {
    const t = 1 / lens(aspect), nf = 1 / (NEAR - FAR);
    const view = [
      r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0,
      -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]),
      -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]),
      f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2], 1
    ];
    const proj = [t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (FAR + NEAR) * nf, -1, 0, 0, 2 * FAR * NEAR * nf, 0];
    for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += proj[k * 4 + row] * view[c * 4 + k];
      out[c * 4 + row] = sum;
    }
    return out;
  };

  const DEFAULTS = {
    color: '#4f7cff', hot: null, lineCount: 22, lineWidth: 1.2, majorLines: true, elevation: 1,
    foreground: 0.2, scale: 1, detail: 0.35, tilt: 32, speed: 0.25, direction: [0, 1], morph: 0.2,
    fog: 0.35, brightness: 1, opacity: 1, mouseRadius: 1, mouseStrength: 0.6, trail: 0.3,
    parallax: 0.5, intro: true, lightMode: false, dpr: null
  };

  function Topography(container, options) {
    const s = Object.assign({}, DEFAULTS, options);
    s.hot = s.hot || s.color;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
    container.appendChild(canvas);

    const ratio0 = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
    const gl = canvas.getContext('webgl2', {
      alpha: true, premultipliedAlpha: true, antialias: ratio0 < 1.5, depth: true, stencil: false,
      powerPreference: 'high-performance'
    });
    if (!gl) { canvas.remove(); return null; }

    const compile = (type, src) => { const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
    const link = (vs, fs) => {
      const p = gl.createProgram();
      const v = compile(gl.VERTEX_SHADER, vs), f = compile(gl.FRAGMENT_SHADER, fs);
      gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
      gl.deleteShader(v); gl.deleteShader(f);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { gl.deleteProgram(p); return null; }
      const uniforms = {};
      const total = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < total; i++) {
        const info = gl.getActiveUniform(p, i);
        if (info) uniforms[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
      }
      return { program: p, uniforms };
    };

    let floatTargets = !!gl.getExtension('EXT_color_buffer_float');
    let terrain = link(terrainVertex(floatTargets), terrainFragment(floatTargets));
    let fieldProgram = floatTargets ? link(FULLSCREEN, FIELD) : null;
    let sculptProgram = floatTargets ? link(FULLSCREEN, SCULPT) : null;
    if (floatTargets && (!terrain || !fieldProgram)) {
      floatTargets = false; fieldProgram = null; sculptProgram = null;
      terrain = link(terrainVertex(false), terrainFragment(false));
    }
    if (!terrain) { canvas.remove(); return null; }

    const vao = gl.createVertexArray();
    const createTexture = (w, h, internal, wrap) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, internal, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      return tex;
    };
    const sculpt = sculptProgram ? [0, 1].map(() => {
      const texture = createTexture(SCULPT_SIZE, SCULPT_SIZE, gl.RG16F, gl.REPEAT);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { texture, framebuffer };
    }) : null;
    const blank = createTexture(1, 1, gl.RGBA8, gl.REPEAT);
    const field = { texture: null, heights: null, framebuffer: gl.createFramebuffer(), width: 0, height: 0 };
    let sculptIndex = 0;

    const reserveField = (w, h) => {
      if (field.texture && w <= field.width && h <= field.height) return;
      if (field.texture) gl.deleteTexture(field.texture);
      if (field.heights) gl.deleteTexture(field.heights);
      field.width = Math.max(w, Math.ceil(field.width * 1.25), 64);
      field.height = Math.max(h, Math.ceil(field.height * 1.25), 64);
      field.texture = createTexture(field.width, field.height, gl.RGBA16F, gl.CLAMP_TO_EDGE);
      field.heights = createTexture(field.width, field.height, gl.R32F, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, field.heights);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, field.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, field.texture, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, field.heights, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    };
    const bind = (unit, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); };

    const reduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)').matches : false;
    const color = toRgb(s.color), hot = toRgb(s.hot);
    const matrix = new Float32Array(16);
    const pulseData = new Float32Array(MAX_PULSES * 4);
    const pulses = [];
    const pointer = { x: 0, y: 0, inside: false };
    const view = { width: 1, height: 1, ratio: 1, cell: 0.05, cellKey: '' };
    const state = {
      intro: s.intro && !reduce ? 0 : 1, rise: 1, travelX: 0, travelZ: 0, morph: 0,
      yaw: 0, pitch: 0, yawVelocity: 0, pitchVelocity: 0, presence: 0,
      hit: null, brushFrom: null, sculptLife: 0, burst: null
    };
    state.rise = smoother(state.intro);
    let raf = 0, last = 0, visible = true, quiet = 0, disposed = false;

    const camera = () => {
      const pitch = Math.min((s.tilt * Math.PI) / 180 + state.pitch, Math.PI / 2 - 1e-4);
      const frame = orient(state.yaw, pitch);
      const lift = s.elevation * HEIGHT * state.rise * 0.18;
      const clearance = s.elevation * HEIGHT * state.rise * 1.3 + 0.9;
      const distance = Math.max(ORBIT, (clearance - lift) / Math.sin(pitch));
      return { ...frame, distance, eye: [-frame.f[0] * distance, lift - frame.f[1] * distance, -frame.f[2] * distance] };
    };
    const rayDirection = (cam, nx, ny) => {
      const aspect = view.width / view.height, t = lens(aspect);
      const d = [0, 1, 2].map((i) => cam.f[i] + cam.r[i] * nx * t * aspect + cam.u[i] * ny * t);
      const len = Math.hypot(d[0], d[1], d[2]);
      return d.map((v) => v / len);
    };
    const along = (cam, d) => d[0] * cam.f[0] + d[1] * cam.f[1] + d[2] * cam.f[2];
    const groundDepth = (cam, ny) => {
      const d = rayDirection(cam, 0, ny);
      if (d[1] > -1e-3) return Infinity;
      return (cam.eye[1] / -d[1]) * along(cam, d);
    };
    const nearRange = (cam) => [groundDepth(cam, -1) * 0.9, cam.distance, s.foreground];
    const settleAt = (cam, near, x, z) => {
      const depth = (x - cam.eye[0]) * cam.f[0] - cam.eye[1] * cam.f[1] + (z - cam.eye[2]) * cam.f[2];
      return near[2] + (1 - near[2]) * smoother((depth - near[0]) / Math.max(near[1] - near[0], 1e-3));
    };
    const pick = (cam, nx, ny) => {
      const d = rayDirection(cam, nx, ny);
      const height = s.elevation * HEIGHT * state.rise;
      const frequency = FREQUENCY / s.scale;
      const near = nearRange(cam);
      const above = (dist) => {
        const x = cam.eye[0] + d[0] * dist, z = cam.eye[2] + d[2] * dist;
        const g = relief(state.travelX + x, state.travelZ + z, frequency, state.morph * 0.37, state.morph * 0.23);
        return cam.eye[1] + d[1] * dist - g * height * settleAt(cam, near, x, z);
      };
      let dist = NEAR, gap = above(dist);
      for (let i = 0; i < 200 && dist < FAR * 0.5; i++) {
        const next = dist + Math.max(0.02, gap * 0.4);
        const value = above(next);
        if (value < 0) {
          let lo = dist, hi = next;
          for (let k = 0; k < 10; k++) { const mid = (lo + hi) * 0.5; if (above(mid) < 0) hi = mid; else lo = mid; }
          return { x: state.travelX + cam.eye[0] + d[0] * hi, y: cam.eye[1] + d[1] * hi, z: state.travelZ + cam.eye[2] + d[2] * hi };
        }
        dist = next; gap = value;
      }
      return null;
    };
    const footprint = (cam, fadeEnd) => {
      const ceiling = s.elevation * HEIGHT * state.rise * 1.7 + 0.2 + s.mouseStrength;
      const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, near: Infinity };
      const add = (d, dist) => {
        const x = cam.eye[0] + d[0] * dist, z = cam.eye[2] + d[2] * dist;
        box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
        box.minZ = Math.min(box.minZ, z); box.maxZ = Math.max(box.maxZ, z);
      };
      for (const nx of [-1.08, 0, 1.08]) for (const ny of [-1.08, 1.08]) {
        const d = rayDirection(cam, nx, ny);
        const forward = Math.max(along(cam, d), 1e-3);
        let near = NEAR, far = (fadeEnd * 1.05) / forward;
        if (d[1] < -1e-4) { near = Math.max(NEAR, (cam.eye[1] - ceiling) / -d[1]); far = Math.min(far, cam.eye[1] / -d[1]); }
        near = Math.min(near, far);
        add(d, near); add(d, far);
        box.near = Math.min(box.near, near * forward);
      }
      return box;
    };
    const grid = (box, cell) => {
      const camX = Math.floor(state.travelX / cell), camZ = Math.floor(state.travelZ / cell);
      const fracX = state.travelX - camX * cell, fracZ = state.travelZ - camZ * cell;
      const k0 = Math.floor((box.minX + fracX) / cell) - 2, m0 = Math.floor((box.minZ + fracZ) / cell) - 2;
      const columns = clamp(Math.ceil((box.maxX + fracX) / cell) + 2 - k0, 1, 4000);
      const rows = clamp(Math.ceil((box.maxZ + fracZ) / cell) + 2 - m0, 1, Math.floor((MAX_CELLS * 1.5) / columns));
      return { cell, camX, camZ, fracX, fracZ, k0, m0, columns, rows };
    };

    const render = () => {
      const cam = camera();
      viewProjection(cam, view.width / view.height, matrix);
      const bottom = groundDepth(cam, -1);
      const top = Math.min(groundDepth(cam, 1), cam.distance * 3.2);
      const horizon = Math.max(top, bottom * 1.6, cam.distance * 1.4);
      const fadeEnd = horizon + (bottom * 1.8 - horizon) * s.fog;
      const fadeStart = fadeEnd * 0.7 + (bottom * 0.7 - fadeEnd * 0.7) * s.fog;
      const box = footprint(cam, fadeEnd);

      const key = `${view.width}x${view.height}@${view.ratio}`;
      if (key !== view.cellKey) {
        view.cellKey = key;
        const focal = (view.height * view.ratio * 0.5) / lens(view.width / view.height);
        let cell = clamp((14 * Math.max(box.near, 0.5)) / focal, 0.02, 0.4);
        const cells = ((box.maxX - box.minX) * (box.maxZ - box.minZ)) / (cell * cell);
        if (cells > MAX_CELLS) cell *= Math.sqrt(cells / MAX_CELLS);
        view.cell = cell;
      }
      const height = s.elevation * HEIGHT * state.rise;
      const layout = grid(box, view.cell);
      const near = nearRange(cam);
      const heatStrength = state.hit ? state.presence * (0.35 + 0.5 * s.mouseStrength) : 0;
      const reveal = smoother(state.intro / 0.35);
      const hitX = state.hit ? state.hit.x : 0, hitZ = state.hit ? state.hit.z : 0;
      pulseData.fill(0);
      pulses.forEach((p, i) => pulseData.set([p.x, p.z, p.age * 4.2, Math.exp(-p.age * 1.1) * smoother(p.age / 0.08)], i * 4));

      gl.bindVertexArray(vao);
      if (fieldProgram) {
        const w = layout.columns + 7, h2 = layout.rows + 7;
        reserveField(w, h2);
        gl.bindFramebuffer(gl.FRAMEBUFFER, field.framebuffer);
        gl.viewport(0, 0, w, h2);
        gl.useProgram(fieldProgram.program);
        const f = fieldProgram.uniforms;
        bind(0, sculpt ? sculpt[sculptIndex].texture : blank);
        gl.uniform1i(f.uSculpt, 0);
        gl.uniform1f(f.uSculptOn, sculpt ? 1 : 0);
        gl.uniform1f(f.uFrequency, FREQUENCY / s.scale);
        gl.uniform2f(f.uMorph, state.morph * 0.37, state.morph * 0.23);
        gl.uniform4fv(f.uPulses, pulseData);
        gl.uniform2i(f.uBase, layout.k0 - 2 + layout.camX, layout.m0 - 2 + layout.camZ);
        gl.uniform1f(f.uCell, layout.cell);
        gl.uniform1f(f.uDetail, s.detail);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(terrain.program);
      const u = terrain.uniforms;
      bind(0, fieldProgram ? field.texture : blank);
      gl.uniform1i(u.uField, 0);
      bind(1, fieldProgram ? field.heights : blank);
      gl.uniform1i(u.uHeightField, 1);
      gl.uniform1f(u.uFrequency, FREQUENCY / s.scale);
      gl.uniform2f(u.uMorph, state.morph * 0.37, state.morph * 0.23);
      gl.uniform4fv(u.uPulses, pulseData);
      gl.uniform2i(u.uOrigin, layout.k0, layout.m0);
      gl.uniform2i(u.uCamCell, layout.camX, layout.camZ);
      gl.uniform2f(u.uCamFrac, layout.fracX, layout.fracZ);
      gl.uniform1f(u.uCell, layout.cell);
      gl.uniform1i(u.uStride, 1);
      gl.uniform1f(u.uHeight, height);
      gl.uniform3fv(u.uEye, cam.eye);
      gl.uniform3fv(u.uForward, cam.f);
      gl.uniform3fv(u.uNear, near);
      gl.uniform1f(u.uRefDepth, cam.distance);
      gl.uniformMatrix4fv(u.uViewProj, false, matrix);
      gl.uniform1f(u.uDetail, s.detail);
      gl.uniform1f(u.uLines, s.lineCount);
      gl.uniform1f(u.uLineWidth, s.lineWidth * view.ratio);
      gl.uniform1f(u.uMajor, s.majorLines ? 1 : 0);
      gl.uniform3fv(u.uColor, color);
      gl.uniform3fv(u.uHot, hot);
      gl.uniform1f(u.uBrightness, s.brightness);
      gl.uniform2f(u.uFade, fadeStart, fadeEnd);
      gl.uniform4f(u.uHeat, hitX, hitZ, 0.9 * s.mouseRadius, heatStrength);
      gl.uniform4f(u.uLamp, hitX, state.hit ? state.hit.y + 1.4 : 0, hitZ, heatStrength);
      gl.uniform3fv(u.uSun, SUN);
      gl.uniform1f(u.uReveal, reveal);
      gl.uniform1f(u.uLightMode, s.lightMode ? 1 : 0);
      gl.uniform1f(u.uOpacity, s.opacity);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (layout.columns + 1), layout.rows);
      gl.disable(gl.DEPTH_TEST);
      bind(1, null); bind(0, null);
    };

    const updateSculpt = (dt) => {
      if (!sculpt) return false;
      const brush = state.presence > 0.001 ? state.hit : null;
      const burst = state.burst;
      if (!brush && !burst && state.sculptLife <= 0) return false;
      const from = state.brushFrom || brush;
      const read = sculpt[sculptIndex], write = sculpt[1 - sculptIndex];
      gl.bindFramebuffer(gl.FRAMEBUFFER, write.framebuffer);
      gl.viewport(0, 0, SCULPT_SIZE, SCULPT_SIZE);
      gl.useProgram(sculptProgram.program);
      const u = sculptProgram.uniforms;
      bind(0, read.texture);
      gl.uniform1i(u.uPrevious, 0);
      if (brush && from) gl.uniform4f(u.uSegment, from.x, from.z, brush.x, brush.z);
      else gl.uniform4f(u.uSegment, 0, 0, 0, 0);
      gl.uniform4f(u.uBrush, 1.1 * s.mouseRadius, 0.9 * s.mouseStrength, 1 - Math.exp(-dt * 7), brush ? state.presence : 0);
      if (burst) {
        const before = smoother(burst.age / 0.7);
        burst.age += dt;
        const amount = (smoother(burst.age / 0.7) - before) * 0.9 * Math.max(s.mouseStrength, 0.3);
        gl.uniform4f(u.uBurst, burst.x, burst.z, 1.6 * s.mouseRadius, amount);
        if (burst.age >= 0.7) state.burst = null;
      } else gl.uniform4f(u.uBurst, 0, 0, 1, 0);
      const tau = 0.25 + 3 * s.trail * s.trail;
      gl.uniform2f(u.uDecay, Math.exp(-dt / tau), Math.exp(-dt / 0.7));
      gl.disable(gl.BLEND);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      sculptIndex = 1 - sculptIndex;
      state.brushFrom = brush ? { x: brush.x, z: brush.z } : null;
      if (brush || burst) state.sculptLife = tau * 6; else state.sculptLife -= dt;
      return true;
    };

    const resize = () => {
      view.width = Math.max(1, container.clientWidth);
      view.height = Math.max(1, container.clientHeight);
      view.ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(view.width * view.ratio));
      canvas.height = Math.max(1, Math.round(view.height * view.ratio));
      render();
      wake();
    };

    const frame = (now) => {
      raf = 0;
      if (disposed || !visible || document.hidden || gl.isContextLost()) return;
      const dt = last ? clamp((now - last) / 1000, 0, 1 / 20) : 1 / 60;
      last = now;
      if (state.intro < 1) state.intro = Math.min(1, state.intro + dt / INTRO_SECONDS);
      state.rise = smoother(state.intro);
      if (!reduce) {
        state.travelX += s.direction[0] * s.speed * 0.8 * dt;
        state.travelZ += s.direction[1] * s.speed * 0.8 * dt;
        state.morph += s.morph * 0.12 * dt;
      }
      const engaged = pointer.inside;
      state.presence += ((engaged ? 1 : 0) - state.presence) * (1 - Math.exp(-dt / (engaged ? 0.18 : 0.45)));
      const nx = (pointer.x / view.width) * 2 - 1;
      const ny = 1 - (pointer.y / view.height) * 2;
      const lean = reduce || !engaged ? 0 : s.parallax;
      const targetYaw = nx * lean * 0.09, targetPitch = -ny * lean * 0.045;
      state.yawVelocity += (38 * (targetYaw - state.yaw) - 11 * state.yawVelocity) * dt;
      state.pitchVelocity += (38 * (targetPitch - state.pitch) - 11 * state.pitchVelocity) * dt;
      state.yaw += state.yawVelocity * dt;
      state.pitch += state.pitchVelocity * dt;

      if (engaged) {
        state.hit = pick(camera(), nx, ny);
        if (state.hit && state.brushFrom &&
          Math.hypot(state.hit.x - state.brushFrom.x, state.hit.z - state.brushFrom.z) > 3 * s.mouseRadius) state.brushFrom = null;
      } else if (state.presence < 0.002) { state.hit = null; state.brushFrom = null; }

      for (let i = pulses.length - 1; i >= 0; i--) { pulses[i].age += dt; if (pulses[i].age > 4) pulses.splice(i, 1); }
      const sculpting = updateSculpt(dt);
      render();

      const settling = Math.abs(state.yaw - targetYaw) > 1e-4 || Math.abs(state.pitch - targetPitch) > 1e-4 ||
        Math.abs(state.yawVelocity) > 1e-4 || Math.abs(state.pitchVelocity) > 1e-4;
      const busy = (!reduce && (s.speed !== 0 || s.morph !== 0)) || state.intro < 1 || pulses.length > 0 ||
        sculpting || settling || (state.presence > 0.001 && state.presence < 0.999);
      quiet = busy ? 0 : quiet + dt;
      if (quiet < 0.5) raf = requestAnimationFrame(frame);
    };
    function wake() {
      quiet = 0;
      if (!raf && visible && !document.hidden && !disposed) { last = 0; raf = requestAnimationFrame(frame); }
    }

    // O canvas fica atrás do conteúdo, então os eventos são ouvidos na janela
    const locate = (e) => {
      const r = container.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      return { x, y, inside: x >= 0 && y >= 0 && x <= r.width && y <= r.height };
    };
    const onMove = (e) => {
      if (e.pointerType === 'touch') return;
      const p = locate(e);
      pointer.x = p.x; pointer.y = p.y; pointer.inside = p.inside;
      wake();
    };
    const onLeave = () => { pointer.inside = false; wake(); };
    const onDown = (e) => {
      if (e.target instanceof Element && e.target.closest('a,button,input,summary,label')) return;
      const p = locate(e);
      if (!p.inside) return;
      const hit = pick(camera(), (p.x / view.width) * 2 - 1, 1 - (p.y / view.height) * 2);
      if (!hit) return;
      pulses.push({ x: hit.x, z: hit.z, age: 0 });
      if (pulses.length > MAX_PULSES) pulses.shift();
      state.burst = { x: hit.x, z: hit.z, age: 0 };
      wake();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    window.addEventListener('pointerdown', onDown);

    const ro = new ResizeObserver(resize);
    ro.observe(container);
    const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) wake(); });
    io.observe(container);
    const onVis = () => wake();
    document.addEventListener('visibilitychange', onVis);
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());

    resize();

    return {
      pulse(x, y) { onDown({ target: container, clientX: x, clientY: y }); },
      destroy() {
        disposed = true;
        cancelAnimationFrame(raf);
        ro.disconnect(); io.disconnect();
        window.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerleave', onLeave);
        window.removeEventListener('pointerdown', onDown);
        document.removeEventListener('visibilitychange', onVis);
        canvas.remove();
      }
    };
  }

  window.Topography = Topography;
})();
