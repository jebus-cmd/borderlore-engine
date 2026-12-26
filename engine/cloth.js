// First place under cover: a cloth that was really simulated (it falls, settles, gets pulled away), two peeping
// eyes, and the rock of the podium.
import {
  THREE,
  shared,
  shaderMaterial,
  FS_SHADOW,
  vec3,
  vec4,
  loadBin,
  clamp,
  mix,
  ramp,
  noise1,
  rad,
} from './base.js';
import { LIGHT, MIRROR } from './glsl.js';
import { VS_RIGID, FS_EYE, VS_LID, FS_LID, sphereGeometry } from './country.js';
import { canvasTexture } from './signs.js';

const attribute = (a, n) => new THREE.BufferAttribute(a, n);

const withShadow = (target, geometry, vertex, fragment, uniforms, shadowFragment = FS_SHADOW) => {
  target.solid = new THREE.Mesh(geometry, shaderMaterial(vertex, fragment, uniforms));
  target.shadow = new THREE.Mesh(geometry, shaderMaterial(vertex, shadowFragment, uniforms, { colorWrite: false }));
  for (const mesh of [target.solid, target.shadow]) {
    mesh.frustumCulled = false;
    mesh.layers.enable(1);
  }
  return target;
};

// --- cloth. Its own measures: 1.41 tall, about 1.9 wide at the bottom, feet at z = 0, facing -y
const VS_CLOTH =
  MIRROR +
  /* glsl */ `
  // uClothInfo: frame, points per side, number of frames
  // uSway: bend x, bend y, breath, time
  precision highp sampler2DArray;
  in vec2 aT;
  uniform sampler2DArray uCloth;
  uniform vec4 uClothInfo, uSway;
  uniform mat4 uViewProj, uModel;
  out vec3 vP, vN;
  out vec2 vT;

  vec3 q(ivec2 c) {
    int n = int(uClothInfo.y);
    c = clamp(c, ivec2(0), ivec2(n - 1));
    int a = int(floor(uClothInfo.x));
    int m = int(uClothInfo.z) - 1;
    vec3 p = mix(texelFetch(uCloth, ivec3(c, min(a, m)), 0).xyz, texelFetch(uCloth, ivec3(c, min(a + 1, m)), 0).xyz,
        fract(uClothInfo.x));
    float z = clamp(p.z / 1.4, 0.0, 1.6);
    float alive = 1.0 - smoothstep(0.0, 9.0, uClothInfo.x);
    p.z += 0.15 * alive * max(0.0, 1.0 - (p.x * p.x / 0.17 + p.y * p.y / 0.085) * 0.72) * smoothstep(1.05, 1.4, p.z);
    p.xy *= 1.0 + uSway.z * (0.35 + 0.65 * sin(3.14159 * min(z, 1.0))) * alive;
    p.xy += uSway.xy * z * z * alive;
    float g = 1.0 - smoothstep(0.05, 0.55, z);
    p.xy += alive * g * step(0.02, p.z) * 0.012
        * vec2(sin(uSway.w * 3.1 + p.y * 7.0 + p.x * 3.0), cos(uSway.w * 2.7 + p.x * 8.0));
    return p;
  }

  void main() {
    ivec2 c = ivec2(aT + 0.5);
    vec3 p = q(c);
    vec3 dx = q(c + ivec2(1, 0)) - q(c - ivec2(1, 0)) + 0.5 * (q(c + ivec2(2, 0)) - q(c - ivec2(2, 0)));
    vec3 dy = q(c + ivec2(0, 1)) - q(c - ivec2(0, 1)) + 0.5 * (q(c + ivec2(0, 2)) - q(c - ivec2(0, 2)));
    vec3 n = normalize(cross(dx, dy) + 1e-7);
    vec3 P = mirror((uModel * vec4(p, 1.0)).xyz);
    vP = P;
    vN = mat3(uModel) * n;
    vT = aT / (uClothInfo.y - 1.0) * 2.0 - 1.0;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_CLOTH =
  LIGHT +
  /* glsl */ `
  uniform float uMirror;
  uniform sampler2D uNoise, uMark;
  uniform vec3 uClothColor, uInk;
  in vec3 vP, vN;
  in vec2 vT;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    vec3 V = normalize(uCamPos - vP);
    vec3 N = normalize(vN);
    float fr = gl_FrontFacing ? 1.0 : 0.0;
    if (dot(N, V) < 0.0) N = -N;
    vec2 u = vec2(vT.x * sqrt(1.0 - vT.y * vT.y * 0.5), 1.04 * vT.y * sqrt(1.0 - vT.x * vT.x * 0.5));
    vec4 r = texture(uNoise, u * 1.4);
    vec4 r2 = texture(uNoise, u * 9.0);
    vec2 f = u * 430.0;
    float tr = sin(f.x) * sin(f.y);
    vec3 t1 = normalize(cross(N, vec3(0.0, 0.3, 1.0)));
    vec3 t2 = cross(N, t1);
    N = normalize(N + t1 * ((r2.x - 0.5) * 0.22 + (r.x - 0.5) * 0.16)
        + t2 * ((r2.z - 0.5) * 0.22 + (r.z - 0.5) * 0.16));
    vec3 c = uClothColor * (0.9 + 0.16 * r.x) * (0.94 + 0.1 * r2.x) * (1.0 + 0.05 * tr);
    float s = texture(uMark, u / 1.08 * 0.5 + 0.5).a;
    c = mix(c, uInk * (0.8 + 0.5 * r2.x), s * 0.93);
    float d = min(1.0 - abs(vT.x), 1.0 - abs(vT.y));
    c *= 1.0 - 0.22 * smoothstep(0.006, 0.0, abs(d - 0.036));
    c *= mix(0.8, 1.0, smoothstep(0.0, 0.05, d));
    o = vec4(shade(vP, N, V, normalize(vN), c, 0.86, 0.022, 0.42, 1.0), 1.0);
  }
`;

export class Cloth {
  constructor({ color = [0.74, 0.7, 0.62], mark = '?', ink = [0.055, 0.05, 0.055], markHeight = 0.47 } = {}) {
    this.color = color;
    this.mark = mark;
    this.ink = ink;
    this.markHeight = markHeight;
  }

  async load() {
    const m = await (await fetch('data/common/cloth.json')).json();
    const b = await loadBin('common/cloth.bin', Uint16Array);
    const n = m.n;
    const F = m.frames;
    const d = new Float32Array(n * n * F * 4);
    const k = m.hi.map((h, i) => (h - m.lo[i]) / 65535);
    for (let i = 0, j = 0; i < b.length; i += 3, j += 4) {
      d[j] = m.lo[0] + b[i] * k[0];
      d[j + 1] = m.lo[1] + b[i + 1] * k[1];
      d[j + 2] = m.lo[2] + b[i + 2] * k[2];
    }
    this.data = m;
    const t = new THREE.DataArrayTexture(d, n, n, F);
    t.format = THREE.RGBAFormat;
    t.type = THREE.FloatType;
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    const g = new THREE.BufferGeometry();
    const A = new Float32Array(n * n * 2);
    const I = new Uint32Array((n - 1) * (n - 1) * 6);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        A[(j * n + i) * 2] = i;
        A[(j * n + i) * 2 + 1] = j;
      }
    let e = 0;
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i;
        I[e++] = a;
        I[e++] = a + 1;
        I[e++] = a + n + 1;
        I[e++] = a;
        I[e++] = a + n + 1;
        I[e++] = a + n;
      }

    // markHeight: how high the mark sits (0 = at the feet, 1 = at the eyes)
    g.setAttribute('aT', attribute(A, 2));
    g.setAttribute('position', attribute(new Float32Array(n * n * 3), 3));
    g.setIndex(attribute(I, 1));
    const W = 1024;
    const c = new OffscreenCanvas(W, W);
    const x = c.getContext('2d');
    x.fillStyle = '#000';
    const z = this.mark.length > 1 ? 170 : 250;
    x.font = `${z}px OverpassBlack`;
    x.textAlign = 'center';
    x.fillText(this.mark, W / 2, W * (0.5 + (0.5 * (1.06 - this.markHeight)) / 1.75 / 1.08 + 0.165) + z * 0.357);
    this.uniforms = {
      uModel: { value: new THREE.Matrix4() },
      uCloth: { value: t },
      uClothInfo: { value: vec4(0, n, F, 0) },
      uSway: { value: vec4() },
      uClothColor: { value: vec3(...this.color) },
      uInk: { value: vec3(...this.ink) },
      uMark: { value: canvasTexture(c, false) },
    };
    return withShadow(this, g, VS_CLOTH, FS_CLOTH, this.uniforms);
  }

  show(s) {
    this.solid.visible = this.shadow.visible = s;
  }

  // frame: where the feet stand; scale: size; bend: [x, y] how much it bends at the top; pulled: seconds since somebody pulled
  // it away (negative = still)
  place(frame, scale, t, { bend = [0, 0], breath = 0, pulled = -1 } = {}) {
    this.base = frame.clone().multiply(new THREE.Matrix4().makeScale(scale, scale, scale));
    this.bend = bend;
    this.uniforms.uModel.value.copy(this.base);
    this.uniforms.uClothInfo.value.x = clamp(pulled * this.data.fps, 0, this.data.frames - 1.001);
    this.uniforms.uSway.value.set(bend[0], bend[1], breath, t);
  }

  // frame of a point attached to the cloth
  frameAt(x, y, z) {
    const bend = clamp(z / 1.4, 0, 1.6) ** 2;
    return new THREE.Matrix4()
      .copy(this.base)
      .multiply(new THREE.Matrix4().makeTranslation(x + this.bend[0] * bend, y + this.bend[1] * bend, z));
  }
}

// --- two eyes on their own, with lids of any colour: they peep from under the cloth, from a chest, from the rock
export class Eyes {
  constructor({
    iris = [
      [0.3, 0.155, 0.055],
      [0.62, 0.4, 0.16],
    ],
    lid = [0.74, 0.7, 0.62],
  } = {}) {
    this.iris = iris;
    this.lidColor = lid;
  }

  async load() {
    this.solid = [];
    this.shadow = [];
    const P = [];
    const Pi = [];
    const np = 40;
    const mp = 26;
    for (let j = -5; j <= mp; j++) for (let x = 0; x <= np; x++) P.push((x / np) * 2 - 1, j < 0 ? j / 5 : j / mp, 0);
    for (let j = 0; j < mp + 5; j++)
      for (let x = 0; x < np; x++) {
        const a = j * (np + 1) + x;
        Pi.push(a, a + 1, a + np + 1, a + 1, a + np + 2, a + np + 1);
      }
    const lidGeometry = new THREE.BufferGeometry();
    lidGeometry.setAttribute('aL', attribute(new Float32Array(P), 3));
    lidGeometry.setAttribute('position', attribute(new Float32Array(P.length), 3));
    lidGeometry.setIndex(Pi);
    const add = (geometry, vertex, fragment, uniforms) => {
      const pair = withShadow({}, geometry, vertex, fragment, uniforms);
      this.solid.push(pair.solid);
      this.shadow.push(pair.shadow);
    };
    this.items = [0, 1].map(() => {
      const uModel = { value: new THREE.Matrix4() };
      const eye = {
        uModel,
        uGaze: { value: vec3(0, 0, 1) },
        uIris: { value: vec4(0.6, 0.5, 0, 0) },
        uIrisInner: { value: vec3(...this.iris[0]) },
        uIrisOuter: { value: vec3(...this.iris[1]) },
        uLids: { value: vec4(1.4, -1.4, 0, 0) },
      };
      const upper = {
        uModel,
        uLidEdge: { value: vec4(1, 2.6, 0, 0) },
        uCanthus: { value: 0 },
        uLidColor: { value: vec3(...this.lidColor) },
      };
      const lower = {
        uModel,
        uLidEdge: { value: vec4(-1, -2.4, 0, 0) },
        uCanthus: upper.uCanthus,
        uLidColor: upper.uLidColor,
      };
      add(sphereGeometry(64, 48), VS_RIGID, FS_EYE, eye);
      add(lidGeometry, VS_LID, FS_LID, upper);
      add(lidGeometry, VS_LID, FS_LID, lower);
      return { uModel, globe: eye, upper, lower };
    });
    return this;
  }

  show(s) {
    for (const m of [...this.solid, ...this.shadow]) m.visible = s;
  }

  // M: two matrices (z axis = where they look at rest, y up); r: radius; f: { look, lidTop, lidBottom, close,
  // lidTilt, pupil }
  place(frames, radius, face = {}) {
    this.items.forEach((eye, i) => {
      eye.uModel.value.copy(frames[i]).multiply(new THREE.Matrix4().makeScale(radius, radius, radius));
      const look = face.look ?? [0, 0];
      const ax = look[0] * 0.52 + (i ? -0.05 : 0.05);
      const ay = look[1] * 0.46;
      const side = i ? 1 : -1;
      const closed = face.close ?? 0;
      const slant = (face.lidTilt ?? 0) * 0.32 * side;
      eye.globe.uGaze.value.set(Math.sin(ax) * Math.cos(ay), Math.sin(ay), Math.cos(ax) * Math.cos(ay));
      eye.globe.uIris.value.y = 0.5 * (face.pupil ?? 1);
      const upper = mix(0.9 - ((face.lidTop ?? 0) + 0.1) * 1.1, -0.4, closed);
      const lower = mix(-1.02 + (face.lidBottom ?? 0), -0.44, closed);
      eye.upper.uLidEdge.value.set(upper, 2.75, slant, -0.1);
      eye.lower.uLidEdge.value.set(lower, -2.55, -slant * 0.3, 0.1);
      eye.upper.uCanthus.value = upper * 0.42 + lower * 0.58;
      eye.globe.uLids.value.set(upper, lower, 0, 0);
    });
  }
}

// --- the rock of the podium: pale layered stone, flat on top, with the number carved in front. Its own measures:
// radius 1 at the top, h tall, the plane you stand on is z = 0
const VS_PODIUM =
  MIRROR +
  /* glsl */ `
  in vec3 position, normal;
  uniform mat4 uViewProj, uModel;
  out vec3 vP, vN, vQ;

  void main() {
    vec3 P = mirror((uModel * vec4(position, 1.0)).xyz);
    vP = P;
    vN = mat3(uModel) * normal;
    vQ = position;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_PODIUM =
  LIGHT +
  /* glsl */ `
  uniform float uMirror, uPodiumHeight;
  uniform sampler2D uNoise, uMark;
  uniform vec3 uRock;
  in vec3 vP, vN, vQ;
  out vec4 o;

  float fb(vec3 p) {
    return vnoise3(p) * 0.5 + vnoise3(p * 2.03 + 7.1) * 0.25 + vnoise3(p * 4.1 + 3.3) * 0.125
        + vnoise3(p * 8.3 + 1.7) * 0.0625;
  }

  float rockHeight(vec3 q, out float st, out float crack) {
    float w = fb(q * 1.7);
    float z = q.z * 9.5 + w * 2.2 + q.x * 0.35;
    float k = floor(z);
    float f = z - k;
    float du = hash1(vec2(k, 3.7));
    st = mix(du, hash1(vec2(k + 1.0, 3.7)), smoothstep(0.8, 1.0, f));
    crack = smoothstep(0.045, 0.0, abs(vnoise3(q * vec3(2.1, 2.1, 1.1) + w * 1.3) - 0.5))
        * smoothstep(0.35, 0.6, vnoise3(q * 1.3 + 4.0));
    return st * 0.03 + fb(q * 5.0) * 0.05 + vnoise3(q * 34.0) * 0.0045 - crack * 0.03;
  }

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    vec3 V = normalize(uCamPos - vP);
    vec3 Ng = normalize(vN);
    vec3 N = Ng;
    float st, crack, a, b;
    float h0 = rockHeight(vQ, st, crack);
    float e = 0.006;
    vec3 t1 = normalize(cross(vec3(0.0, 0.02, 1.0), Ng));
    vec3 t2 = cross(Ng, t1);
    float s1, c1;
    float hx = rockHeight(vQ + t1 * e, s1, c1);
    float hy = rockHeight(vQ + t2 * e, s1, c1);
    vec2 s = vec2(vQ.x / 0.62 + 0.5, (vQ.z + uPodiumHeight * 0.9) / 0.62);
    float k = 0.0;
    if (vQ.y < 0.0 && s.x > 0.0 && s.x < 1.0 && s.y > 0.0 && s.y < 1.0) {
      float d = 0.01;
      k = texture(uMark, s).a;
      hx += -(texture(uMark, s + vec2(d, 0.0) * sign(t1.x)).a - k) * 0.012;
      hy += -(texture(uMark, s + vec2(0.0, d) * sign(t2.z)).a - k) * 0.012;
    }
    N = normalize(Ng - t1 * (hx - h0) / e * 0.62 - t2 * (hy - h0) / e * 0.62);
    float r = fb(vQ * 2.6 + 11.0);
    float r2 = fb(vQ * 11.0);
    vec3 c = uRock * mix(0.7, 1.12, st) * (0.7 + 0.62 * r) * (0.8 + 0.42 * r2);
    c = mix(c, c * vec3(1.05, 0.8, 0.58), smoothstep(0.5, 0.66, fb(vQ * vec3(1.5, 1.5, 5.0) + 2.0)) * 0.65);
    c *= 1.0 - 0.55 * crack;
    c = mix(c, c * vec3(0.2, 0.18, 0.17), k);
    float top = smoothstep(0.75, 0.95, Ng.z);
    c = mix(c, c * 1.1 + 0.02, top);
    float h = length(vP + vec3(0.0, 0.0, EARTH_R)) - EARTH_R;
    float um = smoothstep(0.05, 0.012, h + (r - 0.45) * 0.05);
    c *= mix(1.0, 0.42, um);
    c = mix(c, vec3(0.075, 0.115, 0.045), smoothstep(0.01, -0.02, h + (r2 - 0.45) * 0.03) * 0.65);
    o = vec4(shade(vP, N, V, Ng, c, mix(0.92, 0.36, um), mix(0.02, 0.04, um), 0.0,
        (1.0 - 0.35 * k) * (1.0 - 0.4 * crack)), 1.0);
  }
`;

export class Podium {
  constructor({ height = 0.52, mark = '1', rock = [0.6, 0.53, 0.43], seed = 3 } = {}) {
    this.height = height;
    this.mark = mark;
    this.color = rock;
    this.seed = seed;
  }

  async load() {
    const n = 260;
    const P = [];
    const I = [];
    const profile = [];
    const h = this.height;
    const lower = 0.42;
    for (let i = 0; i <= 14; i++) profile.push([(i / 14) * 0.94, 0]);
    for (let i = 1; i <= 8; i++) {
      const a = ((i / 8) * Math.PI) / 2;
      profile.push([0.94 + 0.06 * Math.sin(a), -0.06 * (1 - Math.cos(a))]);
    }
    for (let i = 1; i <= 60; i++) {
      const u = i / 60;
      profile.push([1 + 0.07 * u, -0.06 - (h + lower - 0.06) * u]);
    }
    const s = this.seed;
    profile.forEach(([r, z], j) => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const C = Math.sin(a);
        const D = Math.cos(a);
        const e = 5;
        const sq = (Math.abs(C) ** e + Math.abs(D / 0.86) ** e) ** (-1 / e);
        const lat = clamp(-z / 0.1);
        const k = clamp((r - 0.6) / 0.4);
        const st = Math.floor((z + 0.015 * Math.sin(3 * a + s)) * 13);
        const sp = 0.5 + 0.5 * noise1(st * 3.7, s + 1);
        const ragged = noise1(a * 9 + st * 2.1, s + 5);
        const q =
          r *
          sq *
          (1 +
            k *
              (0.018 * Math.sin(3 * a + s) +
                0.014 * Math.sin(7 * a + 2 * s) +
                lat * (0.03 * sp + 0.022 * ragged) +
                (1 - lat) * 0.012 * noise1(a * 14, s + 9)));
        P.push(q * C, -q * D, z + 0.008 * k * (1 - lat) * noise1(a * 8, s));
      }
      if (j)
        for (let i = 0; i < n; i++) {
          const e = (i + 1) % n;
          const a = (j - 1) * n;
          I.push(a + i, a + n + i, a + e, a + e, a + n + i, a + n + e);
        }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', attribute(new Float32Array(P), 3));
    g.setIndex(I);
    g.computeVertexNormals();
    {
      const N = g.getAttribute('normal');
      let f = 0;
      for (let i = n * 50; i < n * 51; i++) f += N.getX(i) * P[i * 3] + N.getY(i) * P[i * 3 + 1];
      if (f < 0) for (let i = 0; i < N.array.length; i++) N.array[i] *= -1;
    }
    const c = new OffscreenCanvas(512, 512);
    const x = c.getContext('2d');
    x.fillStyle = '#000';
    x.font = `${this.mark?.length > 1 ? 330 : 430}px OverpassBlack`;
    x.textAlign = 'center';
    if (this.mark) x.fillText(this.mark, 256, 410);
    this.uniforms = {
      uModel: { value: new THREE.Matrix4() },
      uPodiumHeight: { value: h },
      uMark: { value: canvasTexture(c, false) },
      uRock: { value: vec3(...this.color) },
    };
    return withShadow(this, g, VS_PODIUM, FS_PODIUM, this.uniforms);
  }

  show(s) {
    this.solid.visible = this.shadow.visible = s;
  }

  // frame: on the top of the rock (z = 0 is where you stand)
  place(frame, scale) {
    this.uniforms.uModel.value.copy(frame).multiply(new THREE.Matrix4().makeScale(scale, scale, scale));
  }
}
