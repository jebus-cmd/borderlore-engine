// Set pieces: enamel road sign on two legs, split-flap board attached to the camera, drops and mist of water.
import { THREE, shared, shaderMaterial, FS_SHADOW, vec3, vec4, clamp } from './base.js';
import { LIGHT, MIRROR } from './glsl.js';

const attribute = (array, size, instanced) =>
  instanced
    ? new THREE.InstancedBufferAttribute(new Float32Array(array), size)
    : new THREE.BufferAttribute(new Float32Array(array), size);

export function canvasTexture(canvas, srgb = true) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

// an enamel plate with any text: 'NAPLES' or ['WELCOME TO', 'NAPLES'] (small above, big below)
export function enamelPlate([, enamel, rust], text, { background = null, ink = 'rgb(13,16,31)' } = {}) {
  const W = 1980;
  const H = 720;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(enamel, 0, 0, W, H);
  if (background) {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.strokeStyle = ctx.fillStyle = ink;
  ctx.lineWidth = 17;
  ctx.beginPath();
  ctx.roundRect(38, 38, W - 76, H - 76, 42);
  ctx.stroke();
  const line = (text, size, cy, maxWidth, tracking) => {
    ctx.save();
    ctx.font = `${size}px OverpassBlack`;
    ctx.letterSpacing = (size * tracking).toFixed(1) + 'px';
    const measured = ctx.measureText(text);
    const fit = Math.min(1, maxWidth / measured.width);
    ctx.translate(W / 2 + (size * tracking * fit) / 2, cy);
    ctx.scale(fit, 1);
    ctx.textAlign = 'center';
    ctx.fillText(text, 0, size * 0.357);
    ctx.restore();
  };
  const rows = [text].flat();
  if (rows.length > 1) {
    line(rows[0], 132, 152, 1100, 0.1);
    line(rows[1], rows[1].length < 9 ? 420 : 400, 432, W - 230, -0.012);
  } else line(rows[0], rows[0].length < 9 ? 460 : 430, 366, W - 230, -0.012);
  ctx.drawImage(rust, 0, 0, W, H);
  return canvasTexture(canvas);
}

// --- road sign: 1 wide, feet at z = 0, facing -y; the back carries the other name
const VS_SIGN =
  MIRROR +
  /* glsl */ `
  // uBend: bend x, bend y, spin, squash
  in vec3 position, normal;
  in vec2 uv;
  in float kind;
  uniform mat4 uViewProj, uModel;
  uniform vec4 uBend;
  out vec3 vP, vN;
  out vec2 vu;
  out float vt;

  void main() {
    vec3 p = position;
    vec3 n = normal;
    float c = cos(uBend.z);
    float s = sin(uBend.z);
    mat2 g = mat2(c, s, -s, c);
    p.xy = g * p.xy;
    n.xy = g * n.xy;
    float k = 1.0 / sqrt(uBend.w);
    p *= vec3(k, k, uBend.w);
    float z = max(p.z, 0.0);
    p.x += uBend.x * z * z;
    p.y += uBend.y * z * z;
    vec3 P = mirror((uModel * vec4(p, 1.0)).xyz);
    vP = P;
    vN = mat3(uModel) * n;
    vu = uv;
    vt = kind;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_SIGN =
  LIGHT +
  /* glsl */ `
  uniform float uMirror;
  uniform sampler2D uFront, uBack, uGloss;
  in vec3 vP, vN;
  in vec2 vu;
  in float vt;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    vec3 V = normalize(uCamPos - vP);
    vec3 N = normalize(vN);
    vec3 c;
    float rough;
    float f0 = 0.05;
    float occ = 1.0;
    if (vt < 1.5) {
      vec2 u = vu;
      c = vt < 0.5 ? texture(uFront, u).rgb : texture(uBack, u).rgb;
      float s = texture(uGloss, u).r;
      float grime = smoothstep(0.1, 0.02, c.r - c.b * 0.55 + 0.02) * step(c.b, c.r);
      rough = mix(0.24, 0.85, smoothstep(0.35, 0.75, 1.0 - s) * 0.8);
      vec2 d = vec2(dFdx(c.g), dFdy(c.g));
      c = pow(c, vec3(0.92)) * 1.42;
      float b = min(min(u.x, 1.0 - u.x) * 2.75, min(u.y, 1.0 - u.y));
      N = normalize(N + normalize(cross(N, vec3(0.0, 1.0, 0.0))) * (u.x < 0.5 ? 1.0 : -1.0)
          * smoothstep(0.035, 0.0, min(u.x, 1.0 - u.x) * 2.75) * 0.5);
      occ = mix(0.75, 1.0, smoothstep(0.0, 0.03, b));
    } else if (vt < 2.5) {
      c = vec3(0.2, 0.17, 0.14);
      rough = 0.6;
    } else {
      float r = vnoise3(vP * vec3(140.0, 140.0, 60.0));
      c = mix(vec3(0.34, 0.35, 0.36), vec3(0.3, 0.16, 0.08), smoothstep(0.55, 0.85, r));
      rough = mix(0.32, 0.8, smoothstep(0.55, 0.85, r));
      f0 = 0.35;
    }
    if (dot(N, V) < 0.0) N = -N;
    o = vec4(shade(vP, N, V, vec3(0.0, 0.0, 1.0), c, rough, f0, vt < 1.5 ? 0.62 : 0.1, occ), 1.0);
  }
`;

export class RoadSign {
  constructor(a, b, height = 0.34, style) {
    this.texts = [a, b];
    this.height = height;
    this.style = style;
  }

  async load(enamel) {
    const [front, back] = this.texts.map(n => enamelPlate(enamel, n, this.style));
    const positions = [];
    const normals = [];
    const uvs = [];
    const kinds = [];
    const index = [];
    const w = 0.5;
    const h = 0.5 / 2.75;
    const z0 = this.height + h;
    const half = 0.016;
    const r = 0.03;
    const n = 9;
    const outline = [];
    for (let q = 0; q < 4; q++)
      for (let i = 0; i < n; i++) {
        const a = ((q + i / (n - 1)) * Math.PI) / 2;
        const cx = (q === 0 || q === 3 ? 1 : -1) * (w - r);
        const cz = (q < 2 ? 1 : -1) * (h - r);
        outline.push([cx + r * Math.cos(a), cz + r * Math.sin(a), Math.cos(a), Math.sin(a)]);
      }
    const vertex = (p, normal, uv, kind) => {
      positions.push(...p);
      normals.push(...normal);
      uvs.push(...uv);
      kinds.push(kind);
      return positions.length / 3 - 1;
    };
    for (const [y, ny, k] of [
      [-half, -1, 0],
      [half, 1, 1],
    ]) {
      const uu = x => (k ? 0.5 - x / (2 * w) : 0.5 + x / (2 * w));
      const c = vertex([0, y, z0], [0, ny, 0], [0.5, 0.5], k);
      const a = outline.map(q => vertex([q[0], y, z0 + q[1]], [0, ny, 0], [uu(q[0]), 0.5 + q[1] / (2 * h)], k));
      a.forEach((q, i) => index.push(c, q, a[(i + 1) % a.length]));
    }
    const s0 = outline.map(q => vertex([q[0], -half, z0 + q[1]], [q[2], 0, q[3]], [0, 0], 2));
    const s1 = outline.map(q => vertex([q[0], half, z0 + q[1]], [q[2], 0, q[3]], [0, 0], 2));
    outline.forEach((_, i) => {
      const j = (i + 1) % outline.length;
      index.push(s0[i], s1[i], s0[j], s0[j], s1[i], s1[j]);
    });
    const tube = (x, y, za, zb, radius) => {
      const m = 12;
      const rings = [];
      for (const [z, rr] of [
        [za, radius],
        [zb, radius],
        [zb + radius * 0.7, radius * 0.7],
        [zb + radius, 0],
      ])
        rings.push(
          [...Array(m)].map((_, i) => {
            const a = (i / m) * 6.28318;
            return vertex(
              [x + rr * Math.cos(a), y + rr * Math.sin(a), z],
              [Math.cos(a), Math.sin(a), rr < radius ? 0.8 : 0],
              [0, 0],
              3,
            );
          }),
        );
      for (let j = 0; j < 3; j++)
        for (let i = 0; i < m; i++) {
          const e = (i + 1) % m;
          index.push(rings[j][i], rings[j][e], rings[j + 1][i], rings[j][e], rings[j + 1][e], rings[j + 1][i]);
        }
    };
    for (const x of [-0.4, 0.4]) {
      tube(x, 0, -0.1, z0 - h - 0.004, 0.0185);
      tube(x, 0, z0 + h - 0.012, z0 + h + 0.03, 0.0185);
      for (const z of [z0 - h * 0.62, z0 + h * 0.62]) {
        for (const y of [-1, 1]) {
          const m = 10;
          const c = vertex([x, y * (half + 0.016), z], [0, y, 0], [0, 0], 3);
          const a = [...Array(m)].map((_, i) => {
            const q = (i / m) * 6.28318;
            return vertex(
              [x + 0.017 * Math.cos(q), y * (half + 0.002), z + 0.017 * Math.sin(q)],
              [Math.cos(q) * 0.8, y * 0.6, Math.sin(q) * 0.8],
              [0, 0],
              3,
            );
          });
          a.forEach((q, i) => index.push(c, q, a[(i + 1) % m]));
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', attribute(positions, 3));
    geometry.setAttribute('normal', attribute(normals, 3));
    geometry.setAttribute('uv', attribute(uvs, 2));
    geometry.setAttribute('kind', attribute(kinds, 1));
    geometry.setIndex(index);
    this.uniforms = {
      uModel: { value: new THREE.Matrix4() },
      uBend: { value: vec4(0, 0, 0, 1) },
      uFront: { value: front },
      uBack: { value: back },
      uGloss: { value: enamel[0] },
    };
    this.solid = new THREE.Mesh(geometry, shaderMaterial(VS_SIGN, FS_SIGN, this.uniforms));
    this.shadow = new THREE.Mesh(geometry, shaderMaterial(VS_SIGN, FS_SHADOW, this.uniforms, { colorWrite: false }));
    for (const o of [this.solid, this.shadow]) {
      o.frustumCulled = false;
      o.layers.enable(1);
    }
    return this;
  }

  show(s) {
    this.solid.visible = this.shadow.visible = s;
  }

  // frame: where the feet stand; width: how wide it is; pose: { bend: [x, y], spin, squash, lean (backwards), roll, yaw }
  place(frame, width, pose = {}) {
    this.uniforms.uModel.value
      .copy(frame)
      .multiply(new THREE.Matrix4().makeRotationZ(pose.yaw ?? 0))
      .multiply(new THREE.Matrix4().makeRotationX(-(pose.lean ?? 0.3)))
      .multiply(new THREE.Matrix4().makeRotationY(pose.roll ?? 0))
      .multiply(new THREE.Matrix4().makeScale(width, width, width));
    this.uniforms.uBend.value.set(pose.bend?.[0] ?? 0, pose.bend?.[1] ?? 0, pose.spin ?? 0, pose.squash ?? 1);
  }
}

// --- split-flap board: measured in screen points (1080 x 1920), with its own perspective and no blur
const CELL_W = 150;
const CELL_H = 212;
const GAP = 12;
const PADDING = 26;

const VS_BOARD = /* glsl */ `
  // uPlace: x, y, scale, -
  // uRotation: around x, y, z
  in vec3 position, normal;
  in vec2 uv;
  in vec2 kind;
  uniform vec4 uPlace, uRotation;
  uniform vec4 uCells[8];
  uniform vec2 uJitterAA;
  out vec3 vP, vN;
  out vec2 vu;
  out vec2 vt;
  out float vo;

  mat3 rotation(vec3 a) {
    vec3 c = cos(a);
    vec3 s = sin(a);
    return mat3(c.z, s.z, 0.0, -s.z, c.z, 0.0, 0.0, 0.0, 1.0) * mat3(c.y, 0.0, -s.y, 0.0, 1.0, 0.0, s.y, 0.0, c.y)
        * mat3(1.0, 0.0, 0.0, 0.0, c.x, s.x, 0.0, -s.x, c.x);
  }

  void main() {
    vec3 p = position;
    vec3 n = normal;
    vo = 0.0;
    if (kind.x > 2.5 && kind.x < 3.5) {
      vec4 q = uCells[int(kind.y + 0.5)];
      float a = q.z;
      float y = p.y;
      p.y = y * cos(a);
      p.z += y * sin(a) * 0.98;
      n = vec3(0.0, -sin(a), cos(a));
      vo = a;
    }
    mat3 R = rotation(uRotation.xyz);
    vec3 P = R * p * uPlace.z;
    vN = R * n;
    vP = P;
    vu = uv;
    vt = kind;
    vec2 S = P.xy + vec2(uPlace.x - 540.0, 960.0 - uPlace.y);
    float w = 1.0 - P.z / 2300.0;
    gl_Position = vec4((S / vec2(540.0, 960.0) / w + uJitterAA) * w, (-0.999 - P.z * 1.2e-6) * w, w);
  }
`;

// light of the boards attached to the camera: a fixed studio light, the same for every shot
export const BOARD_LIGHT = /* glsl */ `
  uniform vec3 uBoardLight;

  vec3 boardLight(vec3 a, vec3 N, float rough, float f0, float occ) {
    vec3 L = normalize(vec3(-0.46, 0.66, 0.6));
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 H = normalize(L + V);
    float nl = max(dot(N, L), 0.0);
    float nh = max(dot(N, H), 0.0);
    float k = rough * rough;
    float d = nh * nh * (k * k - 1.0) + 1.0;
    float sp = k * k / (3.14159 * d * d);
    vec3 ambient = mix(vec3(0.1, 0.115, 0.16), vec3(0.46, 0.56, 0.74), N.y * 0.5 + 0.5);
    vec3 R = reflect(-V, N);
    float fi = smoothstep(0.15, 0.95, R.y) * 0.8 + 0.12;
    return (a * (vec3(2.9, 2.55, 2.1) * nl + ambient)
        + f0 * (vec3(3.0, 2.7, 2.3) * sp * nl + vec3(0.55, 0.66, 0.86) * fi * 2.2)) * occ * uBoardLight;
  }
`;

export const ROUNDED_BOX = /* glsl */ `
  float roundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }
`;

const BOARD_HEAD = /* glsl */ `
  uniform sampler2D uDigits, uPlate;
  uniform vec4 uCells[8];
  uniform vec4 uCase;
  in vec3 vP, vN;
  in vec2 vu;
  in vec2 vt;
  in float vo;
  out vec4 o;
`;

// the split-flap board: grain = noise on the paint, guard = what to throw away first
const boardMain = ({ grain, guard = '' }) => /* glsl */ `
  vec4 digitAt(float d, vec2 u) {
    return texture(uDigits, vec2((d + clamp(u.x, 0.004, 0.996)) / 17.0, u.y));
  }

  void main() {
    ${guard}
    vec3 N = normalize(vN);
    vec3 c;
    float k = vt.x;
    float gr = ${grain};
    if (k < 0.5) {
      vec2 p = vu;
      float d = roundedBox(p, uCase.xy, 20.0);
      if (d > 0.0) discard;
      vec2 e = vec2(0.8, 0.0);
      vec2 g = vec2(roundedBox(p + e.xy, uCase.xy, 20.0) - roundedBox(p - e.xy, uCase.xy, 20.0),
          roundedBox(p + e.yx, uCase.xy, 20.0) - roundedBox(p - e.yx, uCase.xy, 20.0)) / 1.6;
      float bevel = smoothstep(-9.0, -1.0, d);
      N = normalize(N + vec3(g * bevel * 1.1, 0.0));
      float di = roundedBox(p, uCase.xy - vec2(19.0), 10.0);
      vec2 gi = vec2(roundedBox(p + e.xy, uCase.xy - 19.0, 10.0) - roundedBox(p - e.xy, uCase.xy - 19.0, 10.0),
          roundedBox(p + e.yx, uCase.xy - 19.0, 10.0) - roundedBox(p - e.yx, uCase.xy - 19.0, 10.0)) / 1.6;
      N = normalize(N - vec3(gi * smoothstep(5.0, 0.0, abs(di)) * 0.8, 0.0));
      c = mix(vec3(0.052, 0.055, 0.062), vec3(0.01, 0.011, 0.013), smoothstep(1.0, -3.0, di));
      float wear = smoothstep(0.62, 0.8, gr) * bevel;
      c = mix(c, vec3(0.26, 0.25, 0.24), wear * 0.6);
      o = vec4(boardLight(c, N, 0.38, 0.055, mix(1.0, 0.55, smoothstep(0.0, -14.0, di))), 1.0);
      return;
    }
    if (k > 5.5 && k < 6.5) {
      vec4 t = texture(uPlate, vu);
      if (t.a < 0.5) discard;
      vec2 q = vu;
      float b = min(min(q.x, 1.0 - q.x) * 6.8, min(q.y, 1.0 - q.y));
      N = normalize(N + vec3(q.x < 0.5 ? -1.0 : 1.0, 0.0, 0.0) * smoothstep(0.1, 0.0, min(q.x, 1.0 - q.x) * 6.8)
          * 0.6 + vec3(0.0, q.y < 0.5 ? -1.0 : 1.0, 0.0) * smoothstep(0.1, 0.0, min(q.y, 1.0 - q.y)) * 0.6);
      o = vec4(boardLight(t.rgb, N, 0.26, 0.05, 1.0), 1.0);
      return;
    }
    if (k > 6.5 && k < 7.5) {
      if (length(vu - 0.5) > 0.5) discard;
      N = normalize(N + vec3(vu - 0.5, 0.0) * 0.9);
      o = vec4(boardLight(vec3(0.9, 0.87, 0.78), N, 0.42, 0.04, 1.0), 1.0);
      return;
    }
    if (k > 3.5 && k < 5.5) {
      c = k < 4.5 ? vec3(0.2, 0.2, 0.21) : vec3(0.045, 0.047, 0.053);
      o = vec4(boardLight(c, N, 0.36, 0.12, 1.0), 1.0);
      return;
    }
    vec4 q = uCells[int(vt.y + 0.5)];
    float cx = (vu.x - 0.5) * ${CELL_W}.0;
    float cy = vu.y;
    float occ = 1.0;
    float symbol;
    vec2 u;
    float fromHinge;

    // upper half: new digit
    if (k < 1.5) {
      symbol = q.y;
      u = vec2(vu.x, 0.5 + 0.5 * cy);
      occ = mix(1.0, 0.45, smoothstep(1.57, 0.2, q.z) * step(0.001, q.z))
          * mix(0.78, 1.0, smoothstep(0.0, 0.25, cy));
      fromHinge = cy;
    } else if (k < 2.5) {
      // lower half: old digit
      symbol = q.x;
      u = vec2(vu.x, 0.5 - 0.5 * cy);
      float om = smoothstep(0.9, 2.6, q.z);
      occ = mix(1.0, 0.3, om * smoothstep(1.05, 0.2, cy - 0.0)) * mix(0.62, 1.0, smoothstep(0.0, 0.1, cy));
      fromHinge = cy;
    } else {
      float front = vo < 1.5708 ? 1.0 : 0.0;
      symbol = front > 0.5 ? q.x : q.y;
      u = front > 0.5 ? vec2(vu.x, 0.5 + 0.5 * cy) : vec2(vu.x, 0.5 - 0.5 * cy);
      if (front < 0.5) N = -N;
      occ = 1.0;
      fromHinge = cy;
    }
    float dr = roundedBox(vec2(cx, cy * ${CELL_H / 2}.0 - ${CELL_H / 4}.0), vec2(${CELL_W / 2}.0, ${CELL_H / 4}.0),
        9.0);
    if (dr > 0.0) discard;
    if (fromHinge < 0.022) discard;
    vec4 t = digitAt(symbol, u);
    N = normalize(N + vec3(0.0, (k < 1.5 || k > 2.5) ? 0.16 : -0.1, 0.0) * (1.0 - fromHinge)
        + vec3(cx / ${CELL_W}.0 * 0.1, 0.0, 0.0));
    o = vec4(boardLight(t.rgb * 1.06, N, 0.42, 0.04, occ), 1.0);
  }
`;

const FS_BOARD =
  BOARD_HEAD + BOARD_LIGHT + ROUNDED_BOX + boardMain({ grain: 'vnoise2(vP.xy*.9)*.5+vnoise2(vP.xy*.13)*.5' });

// decimals: how many flaps come after the decimal point
export function boardGeometry(cells, { legs = 0, plate = true, decimals = 0 } = {}) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const kinds = [];
  const index = [];
  const vertex = (p, normal, uv, kind) => {
    positions.push(...p);
    normals.push(...normal);
    uvs.push(...uv);
    kinds.push(...kind);
    return positions.length / 3 - 1;
  };
  const quad = (a, b, c, d, normal, ua, ub, uc, ud, kind) => {
    const i = vertex(a, normal, ua, kind);
    vertex(b, normal, ub, kind);
    vertex(c, normal, uc, kind);
    vertex(d, normal, ud, kind);
    index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  const W = (cells * CELL_W + (cells - 1) * GAP) / 2 + PADDING;
  const H = CELL_H / 2 + PADDING;
  quad([-W, -H, 0], [W, -H, 0], [W, H, 0], [-W, H, 0], [0, 0, 1], [-W, -H], [W, -H], [W, H], [-W, H], [0, 0]);
  const side = (x0, y0, x1, y1, normal) =>
    quad([x0, y0, 0], [x1, y1, 0], [x1, y1, -46], [x0, y0, -46], normal, [0, 0], [0, 0], [0, 0], [0, 0], [5, 0]);
  const q = 6;
  side(-W + q, H, W - q, H, [0, 1, 0]);
  side(-W + q, -H, W - q, -H, [0, -1, 0]);
  side(-W, -H + q, -W, H - q, [-1, 0, 0]);
  side(W, -H + q, W, H - q, [1, 0, 0]);
  for (let i = 0; i < cells; i++) {
    const x = -((cells * CELL_W + (cells - 1) * GAP) / 2) + i * (CELL_W + GAP);
    const a = [x, 0];
    const b = [x + CELL_W, 0];
    const h = CELL_H / 2;
    quad(
      [x, 0, 5],
      [x + CELL_W, 0, 5],
      [x + CELL_W, h, 5],
      [x, h, 5],
      [0, 0, 1],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [1, i],
    );
    quad(
      [x, 0, 5],
      [x + CELL_W, 0, 5],
      [x + CELL_W, -h, 5],
      [x, -h, 5],
      [0, 0, 1],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [2, i],
    );
    const m = 6;
    let previous = null;
    for (let j = 0; j <= m; j++) {
      const e = j / m;
      const l = vertex([x, h * e, 8], [0, 0, 1], [0, e], [3, i]);
      const r = vertex([x + CELL_W, h * e, 8], [0, 0, 1], [1, e], [3, i]);
      if (previous) index.push(previous[0], previous[1], r, previous[0], r, l);
      previous = [l, r];
    }
    for (const xx of [x - 4, x + CELL_W - 6]) {
      const b0 = [xx, -13];
      const b1 = [xx + 10, 13];
      quad(
        [b0[0], b0[1], 16],
        [b1[0], b0[1], 16],
        [b1[0], b1[1], 16],
        [b0[0], b1[1], 16],
        [0, 0, 1],
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
        [4, 0],
      );
      quad(
        [b0[0], b1[1], 16],
        [b1[0], b1[1], 16],
        [b1[0], b1[1], 4],
        [b0[0], b1[1], 4],
        [0, 1, 0],
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
        [4, 0],
      );
      quad(
        [b1[0], b0[1], 16],
        [b1[0], b1[1], 16],
        [b1[0], b1[1], 4],
        [b1[0], b0[1], 4],
        [1, 0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
        [4, 0],
      );
    }
  }
  if (decimals) {
    const x = -((cells * CELL_W + (cells - 1) * GAP) / 2) + (cells - decimals) * (CELL_W + GAP) - GAP / 2;
    const y = -CELL_H / 2 + 24;
    const r = 13;
    quad(
      [x - r, y - r, 19],
      [x + r, y - r, 19],
      [x + r, y + r, 19],
      [x - r, y + r, 19],
      [0, 0, 1],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [7, 0],
    );
  }
  if (plate) {
    const tw = 172;
    const th = (172 * 272) / 1856;
    const ty = H + 8;
    quad(
      [-tw, ty - th, 14],
      [tw, ty - th, 14],
      [tw, ty + th, 14],
      [-tw, ty + th, 14],
      [0, 0, 1],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [6, 0],
    );
  }
  if (legs)
    for (const x of [-W * 0.62, W * 0.62]) {
      const r = 9;
      const m = 10;
      const y0 = -H - legs;
      const y1 = -H + 6;
      const L = [y0, y1].map(y =>
        [...Array(m)].map((_, i) => {
          const a = (i / m) * 6.28318;
          return vertex([x + r * Math.cos(a), y, -23 + r * Math.sin(a)], [Math.cos(a), 0, Math.sin(a)], [0, 0], [4, 0]);
        }),
      );
      for (let i = 0; i < m; i++) {
        const e = (i + 1) % m;
        index.push(L[0][i], L[0][e], L[1][i], L[0][e], L[1][e], L[1][i]);
      }
    }
  if (legs)
    quad(
      [W - q, -H, -46],
      [-W + q, -H, -46],
      [-W + q, H, -46],
      [W - q, H, -46],
      [0, 0, -1],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [5, 0],
    );
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', attribute(positions, 3));
  geometry.setAttribute('normal', attribute(normals, 3));
  geometry.setAttribute('uv', attribute(uvs, 2));
  geometry.setAttribute('kind', attribute(kinds, 2));
  geometry.setIndex(index);
  return { geometry, halfW: W, halfH: H };
}

const SYMBOLS = '0123456789 #%?BM+';
const symbolIndex = c => Math.max(0, SYMBOLS.indexOf(c));

export class Board {
  // cells: total flaps. prefix '#', suffix '%' 'M' 'B' '+': fixed flaps before or after the number. decimals: 1 = one
  // decimal. countFrom: the number it starts from, if not zero (it may be larger: then it counts down)
  constructor(cells, { prefix = '', suffix = '', decimals = 0, countFrom } = {}) {
    Object.assign(this, { cells, prefix, suffix, decimals, countFrom });
  }

  async load(digits, plate) {
    const {
      geometry,
      halfW: W,
      halfH: H,
    } = boardGeometry(this.cells, { decimals: this.decimals && this.decimals + this.suffix.length });
    this.halfW = W;
    this.halfH = H;
    this.uniforms = {
      uPlace: { value: vec4(540, 330, 1, 0) },
      uRotation: { value: vec4() },
      uCells: { value: [...Array(8)].map(() => vec4(10, 10, 0, 0)) },
      uCase: { value: vec4(W, H, 0, 0) },
      uDigits: { value: digits },
      uPlate: { value: plate },
      uBoardLight: { value: vec3(0.5, 0.5, 0.5) },
    };
    this.solid = new THREE.Mesh(geometry, shaderMaterial(VS_BOARD, FS_BOARD, this.uniforms));
    this.solid.frustumCulled = false;
    this.solid.renderOrder = -5;
    return this;
  }

  show(s) {
    this.solid.visible = s;
  }

  // the number really climbs: progress(t) = how much of the way is done (0..1); flips = how many flaps turn in each
  // cell between t0 and t1
  count(t, value, flips, progress, t0, t1) {
    const before = this.prefix.length;
    const places = this.cells - before - this.suffix.length;
    const unit = 10 ** this.decimals;
    const cell = i => this.uniforms.uCells.value[before + i];
    value = Math.round(value * unit);
    [...this.prefix].forEach((symbol, i) =>
      this.uniforms.uCells.value[i].set(symbolIndex(symbol), symbolIndex(symbol), 0, 0),
    );
    [...this.suffix].forEach((symbol, i) =>
      this.uniforms.uCells.value[before + places + i].set(symbolIndex(symbol), symbolIndex(symbol), 0, 0),
    );

    // from one number to another, up or down
    if (!this.timeline && this.countFrom !== undefined) {
      const from = Math.round(this.countFrom * unit);
      const steps = Math.min(Math.abs(value - from), 40) || 1;
      const digitOf = (v, i) => {
        const place = 10 ** (places - 1 - i);
        return v >= place || i >= places - 1 - this.decimals ? Math.floor(v / place) % 10 : 10;
      };
      const timeOf = x => {
        let a = t0;
        let b = t1;
        for (let step = 0; step < 30; step++) {
          const m = (a + b) / 2;
          if (progress(m) < x) a = m;
          else b = m;
        }
        return b;
      };
      this.timeline = [...Array(places)].map((_, i) => {
        const list = [{ t: -1e9, digit: digitOf(from, i) }];
        for (let j = 1; j <= steps; j++) {
          const d = digitOf(Math.round(from + ((value - from) * j) / steps), i);
          if (d !== list[list.length - 1].digit) list.push({ t: timeOf(j / steps), digit: d });
        }
        return list;
      });
    }
    this.timeline ??= [...Array(places)].map((_, i) => {
      const place = 10 ** (places - 1 - i);
      const total = Math.floor(value / place);
      const n = Math.min(total, flips[i]);
      return [...Array(n)].map((_, j) => {
        const reach = j === n - 1 && n < total ? value : (j + 1) * (n < total ? value / n : place);
        const target = Math.min(value, reach);
        let a = t0;
        let b = t1;
        for (let step = 0; step < 30; step++) {
          const m = (a + b) / 2;
          if (progress(m) * value < target) a = m;
          else b = m;
        }
        return { t: b, digit: Math.floor(target / place + 1e-6) % 10 };
      });
    });
    for (let i = 0; i < places; i++) {
      const list = this.timeline[i];
      const uniform = cell(i);
      const n = list.length;
      const blank = i >= places - 1 - this.decimals && this.decimals ? 0 : 10;
      let j = 0;
      while (j < n && list[j].t <= t) j++;
      if (j === 0) {
        uniform.set(blank, blank, 0, 0);
        continue;
      }
      const a = list[j - 1].t;
      const span = j < n ? list[j].t - a : 0.11;
      const d = Math.min(0.11, Math.max(0.02, span * 0.98));
      const u = clamp((t - a) / d);
      const previous = j > 1 ? list[j - 2].digit : blank;
      let angle = Math.PI * u * u * (1.6 - 0.6 * u);
      if (u >= 1) {
        const after = t - a - d;
        angle = Math.PI - 0.16 * Math.exp(-after * 26) * Math.abs(Math.sin(after * 48));
      }
      uniform.set(previous, list[j - 1].digit, Math.min(angle, 3.1405), 0);
    }
  }

  place(x, y, scale, rx, ry, rz) {
    this.uniforms.uPlace.value.set(x, y, scale, 0);
    this.uniforms.uRotation.value.set(rx, ry, rz, 0);
  }
}

// --- the same board inside the world: it stands on two legs, takes light and casts a shadow
const VS_STANDING_BOARD =
  MIRROR +
  /* glsl */ `
  in vec3 position, normal;
  in vec2 uv;
  in vec2 kind;
  uniform mat4 uViewProj, uModel;
  uniform vec4 uCells[8];
  out vec3 vP, vN, vQ;
  out vec2 vu;
  out vec2 vt;
  out float vo;

  void main() {
    vec3 p = position;
    vec3 n = normal;
    vo = 0.0;
    if (kind.x > 2.5 && kind.x < 3.5) {
      vec4 q = uCells[int(kind.y + 0.5)];
      float a = q.z;
      float y = p.y;
      p.y = y * cos(a);
      p.z += y * sin(a) * 0.98;
      n = vec3(0.0, -sin(a), cos(a));
      vo = a;
    }
    vec3 P = mirror((uModel * vec4(p, 1.0)).xyz);
    vN = n;
    vP = P;
    vQ = p;
    vu = uv;
    vt = kind;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_STANDING_BOARD =
  LIGHT +
  /* glsl */ `
  uniform float uMirror;
  uniform mat4 uModel;
  in vec3 vQ;
` +
  BOARD_HEAD +
  /* glsl */ `
  vec3 boardLight(vec3 a, vec3 N, float rough, float f0, float occ) {
    vec3 V = normalize(uCamPos - vP);
    vec3 W = normalize(mat3(uModel) * N);
    if (dot(W, V) < 0.0) W = -W;
    return shade(vP, W, V, vec3(0.0, 0.0, 1.0), a * 0.92, rough, f0, 0.06, occ);
  }
` +
  ROUNDED_BOX +
  boardMain({
    grain: 'vnoise2(vQ.xy*.9)*.5+vnoise2(vQ.xy*.13)*.5',
    guard: /* glsl */ `if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;`,
  });

export class StandingBoard extends Board {
  constructor(cells, legs = 120, marks) {
    super(cells, marks);
    this.legs = legs;
  }

  async load(digits, plate) {
    const {
      geometry,
      halfW: W,
      halfH: H,
    } = boardGeometry(this.cells, {
      legs: this.legs,
      plate: false,
      decimals: this.decimals && this.decimals + this.suffix.length,
    });
    this.halfW = W;
    this.halfH = H;
    this.uniforms = {
      uModel: { value: new THREE.Matrix4() },
      uCells: { value: [...Array(8)].map(() => vec4(10, 10, 0, 0)) },
      uCase: { value: vec4(W, H, 0, 0) },
      uDigits: { value: digits },
      uPlate: { value: plate },
    };
    this.solid = new THREE.Mesh(geometry, shaderMaterial(VS_STANDING_BOARD, FS_STANDING_BOARD, this.uniforms));
    this.shadow = new THREE.Mesh(
      geometry,
      shaderMaterial(VS_STANDING_BOARD, FS_SHADOW, this.uniforms, { colorWrite: false }),
    );
    for (const o of [this.solid, this.shadow]) {
      o.frustumCulled = false;
      o.layers.enable(1);
    }
    return this;
  }

  show(s) {
    this.solid.visible = this.shadow.visible = s;
  }

  // frame: where the legs rest (z up, facing -y); width: how wide it is in the world
  place(frame, width, pose = {}) {
    const scale = width / (2 * this.halfW);
    this.uniforms.uModel.value
      .copy(frame)
      .multiply(new THREE.Matrix4().makeRotationZ(pose.yaw ?? 0))
      .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2 - (pose.lean ?? 0.12)))
      .multiply(new THREE.Matrix4().makeRotationZ(pose.roll ?? 0))
      .multiply(new THREE.Matrix4().makeScale(scale, scale * (pose.squash ?? 1), scale))
      .multiply(new THREE.Matrix4().makeTranslation(0, this.halfH + this.legs, 0));
  }

  // fixed text, or flaps turning at random: '?', '#1', '  42'. SYMBOLS: 0-9, space, # % ? B M +
  write(text, t = 0, speed = 0) {
    [...text.padStart(this.cells).slice(-this.cells)].forEach((symbol, i) => {
      const uniform = this.uniforms.uCells.value[i];
      const k = symbolIndex(symbol);
      if (!speed) return uniform.set(k, k, 0, 0);
      const x = t * speed + i * 0.37;
      const j = Math.floor(x);
      const u = Math.min(1, (x - j) * 1.5);
      const a = (j * 7 + i * 3) % 10;
      const b = ((j + 1) * 7 + i * 3) % 10;
      uniform.set(a, b, Math.min(3.1405, Math.PI * u * u), 0);
    });
  }
}

// --- drops and mist: born from impacts, they fly under gravity and are computed from time (no memory between one
// frame and the next)
const VS_SPRAY = /* glsl */ `
  // aBirth: point, birth; aVelocity: velocity, life; aKind: radius, kind (0 drop, 1 mist), random, drag
  in vec4 aBirth, aVelocity, aKind;
  uniform mat4 uViewProj;
  uniform float uWaveTime, uPixelScale;
  uniform vec2 uResolution;
  out float vK, vAl, vR, vRg, vE;
  out vec3 vP;

  void main() {
    float q = uWaveTime - aBirth.w;
    gl_PointSize = 1.0;
    gl_Position = vec4(3.0, 3.0, 3.0, 1.0);
    vK = aKind.y;
    vAl = 0.0;
    vR = aKind.z;
    vP = vec3(0.0);
    vE = 0.0;
    vRg = 0.01;
    if (q < 0.0 || q > aVelocity.w) return;
    vec3 up = normalize(aBirth.xyz + vec3(0.0, 0.0, EARTH_R));
    float kd = aKind.w;
    float e = (1.0 - exp(-kd * q)) / kd;
    float g = aKind.y < 0.5 ? 8.5 : 0.9;
    vec3 P = aBirth.xyz + aVelocity.xyz * e - up * g * (q - e) / kd;
    float h = length(P + vec3(0.0, 0.0, EARTH_R)) - EARTH_R;
    if (aKind.y < 0.5 && h < -0.012) return;
    float u = q / aVelocity.w;
    float R = aKind.y < 0.5 ? aKind.x * (1.0 - 0.45 * u)
        : aKind.x * (0.7 + 2.1 * (1.0 - exp(-3.8 * q))) * (1.0 + 0.35 * u);
    vec4 C = uViewProj * vec4(P, 1.0);
    if (C.w < 0.06) return;
    float px = 2.0 * R * uPixelScale / C.w;
    vAl = aKind.y < 0.5 ? smoothstep(1.0, 0.86, u) : smoothstep(0.0, 0.05, q) * pow(1.0 - u, 1.5);
    if (px < 1.6) {
      vAl *= px * px / 2.56;
      px = 1.6;
    }
    px = min(px, aKind.y < 0.5 ? 12.0 * uResolution.y / 1920.0 : 1000.0);
    vRg = px * C.w / (2.0 * uPixelScale);
    gl_PointSize = px;
    gl_Position = C;
    vP = P;
    vE = u;
  }
`;

const FS_SPRAY =
  LIGHT +
  /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uMistAlpha;
  uniform vec3 uCamX, uCamY, uCamZ;
  uniform sampler2D uDepth;
  uniform mat4 uInvViewProj;
  uniform vec2 uResolution;
  in float vK, vAl, vR, vRg, vE;
  in vec3 vP;
  out vec4 o;

  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    c.y = -c.y;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    vec3 n = uCamX * c.x + uCamY * c.y + uCamZ * sqrt(1.0 - r2);
    vec3 V = normalize(uCamPos - vP);
    float s = shadowAt(uSunShadow, uSunShadowMat, vP);
    if (vK < 0.5) {
      vec3 H = normalize(uSunDir + V);
      float sp = pow(saturate(dot(n, H)), 60.0) * 3.5;
      float nl = saturate(dot(n, uSunDir) * 0.6 + 0.4);
      vec3 k = vec3(0.8, 0.87, 0.91) * (uSunColor * nl * s * 0.72 + uSkyColor * 0.95 + uBounce) + uSunColor * sp * s;
      k *= mix(0.7, 1.0, smoothstep(1.0, 0.3, r2));
      o = vec4(k, 1.0) * vAl * smoothstep(1.0, 0.7, r2);
    } else {
      float an = vR * 37.0;
      vec2 cc = mat2(cos(an), sin(an), -sin(an), cos(an)) * c;
      float n1 = texture(uNoise, cc * 0.17 + vec2(vR * 7.3, vR * 3.1) + vE * 0.03).x;
      float n2 = texture(uNoise, cc * 0.52 + vec2(vR * 5.7, vR * 11.3) - vE * 0.05).a;
      float puff = n1 * 0.58 + n2 * 0.42;
      float al = pow(1.0 - r2, 1.1) * smoothstep(0.47, 0.88, puff + 0.22 * (1.0 - r2)) * vAl * uMistAlpha;
      vec3 Pf = vP + (uCamX * c.x + uCamY * c.y) * vRg;
      float h = length(Pf + vec3(0.0, 0.0, EARTH_R)) - EARTH_R;
      al *= smoothstep(-0.015, 0.03 + 0.35 * vRg, h);
      float zo = texture(uDepth, gl_FragCoord.xy / uResolution).r;
      if (zo < 1.0) {
        vec4 W = uInvViewProj * vec4(gl_FragCoord.xy / uResolution * 2.0 - 1.0, zo * 2.0 - 1.0, 1.0);
        al *= smoothstep(0.0, 0.95 * vRg, length(W.xyz / W.w - uCamPos) - length(vP - uCamPos));
      }
      vec3 k = vec3(0.86, 0.91, 0.95) * (uSunColor * (0.5 + 0.16 * (puff - 0.5)) * mix(0.58, 1.0, s) * 0.98
          + uSkyColor * 1.12 + uBounce);
      o = vec4(k, 1.0) * al;
    }
  }
`;

export class Spray {
  constructor() {
    this.births = [];
    this.velocities = [];
    this.kinds = [];
    this.seed = 4711;
  }

  random() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  drop(point, velocity, t, life, radius, kind = 0, drag = 0.9) {
    this.births.push(point.x, point.y, point.z, t);
    this.velocities.push(velocity.x, velocity.y, velocity.z, life);
    this.kinds.push(radius, kind, this.random(), drag);
  }

  // crown of water along an outline: L = [{ P, N (outwards) }], with upward and outward strength
  crown(outline, t, count, options = {}) {
    const random = () => this.random();
    const jets = Math.round(options.jets ?? 90);
    const up = vec3();
    const jetList = [...Array(jets)].map(() => {
      const spot = outline[Math.floor(random() * outline.length)];
      return {
        spot,
        up: (options.up ?? 2.2) * (0.45 + 0.85 * random() * random() + 0.15 * random()),
        out: (options.out ?? 1.0) * (0.55 + 0.8 * random()),
        side: (random() - 0.5) * 0.5,
      };
    });
    for (let i = 0; i < count; i++) {
      const jet = jetList[Math.floor(random() * jets)];
      const spot = jet.spot;
      const speed = Math.pow(random(), 0.7);
      const offset = (random() - 0.5) * (options.width ?? 0.05);
      up.copy(spot.point);
      up.z += 6.371;
      up.normalize();
      const side = vec3().crossVectors(up, spot.normal);
      const point = spot.point
        .clone()
        .addScaledVector(side, offset)
        .addScaledVector(spot.normal, 0.012 + 0.02 * random());
      const velocity = up
        .clone()
        .multiplyScalar(jet.up * (0.25 + 0.85 * speed) * (0.93 + 0.14 * random()))
        .addScaledVector(spot.normal, jet.out * (0.35 + 0.75 * speed) * (0.88 + 0.24 * random()))
        .addScaledVector(side, jet.side + (random() - 0.5) * 0.22);
      if (options.velocity) velocity.add(options.velocity);
      const c = random();
      this.drop(
        point,
        velocity,
        t + random() * (options.duration ?? 0.05),
        0.25 + 0.85 * random(),
        (options.radius ?? 0.0085) * 0.62 * (0.3 + 1.05 * c * c * c * c + 0.22 * random()),
        0,
        0.55 + 0.8 * random(),
      );
    }
    for (let i = 0; i < (options.mist ?? 60) * 0.42; i++) {
      const spot = outline[Math.floor(random() * outline.length)];
      up.copy(spot.point);
      up.z += 6.371;
      up.normalize();
      const point = spot.point
        .clone()
        .addScaledVector(spot.normal, 0.02 * random())
        .addScaledVector(up, 0.012);
      const velocity = up
        .clone()
        .multiplyScalar((options.up ?? 2.2) * (0.1 + 0.48 * random()))
        .addScaledVector(spot.normal, (options.out ?? 1) * (0.4 + 1.1 * random()));
      if (options.velocity) velocity.addScaledVector(options.velocity, 0.5);
      this.drop(
        point,
        velocity,
        t + random() * 0.06,
        (options.mistLife ?? 1) * (0.26 + 0.46 * random()),
        (options.mistRadius ?? 0.055) * (0.5 + 0.9 * random()),
        1,
        3.4 + 1.8 * random(),
      );
    }
  }

  build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('aBirth', attribute(this.births, 4));
    geometry.setAttribute('aVelocity', attribute(this.velocities, 4));
    geometry.setAttribute('aKind', attribute(this.kinds, 4));
    geometry.setAttribute('position', attribute(new Float32Array((this.births.length / 4) * 3), 3));
    this.count = this.births.length / 4;
    this.uniforms = { uMistAlpha: { value: 0.21 }, uDepth: { value: null } };
    this.solid = new THREE.Points(
      geometry,
      shaderMaterial(VS_SPRAY, FS_SPRAY, this.uniforms, {
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.solid.frustumCulled = false;
    return this;
  }
}
