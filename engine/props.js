// Any prop, built from a few parts: suitcases, books, chests, coins, stamps, houses... plus flags in the wind and
// ropes (or routes) between two points.
// They take the same light as the countries, cast shadows and mirror in the sea. Measures: feet at z = 0, front =
// -y, up = +z; place(frame, scale) puts them where they belong.
//
//   async prepare(scene) {
//     suitcase = scene.add(await new Prop([
//       { shape: box(1, 0.36, 0.66, 0.07), material: 'leather' },
//       { name: 'handle', shape: tube([[-0.14, 0, 0.66], [-0.12, 0, 0.76], [0.12, 0, 0.76], [0.14, 0, 0.66]], 0.022), material: 'brass' },
//     ]).load());
//   },
//   animate(t, scene) {
//     suitcase.place(scene.ground(x, y, height), 0.4, { turn: 0.3 });   // on the sea or on the map, at point x, y
//     suitcase.place(scene.onTop('IS', [64.1, -21.9]), 0.3);            // on a country, at that latitude and longitude:
//   }                                                                   // it moves with it, and scale 1 = as wide as it
import {
  THREE,
  shared,
  shaderMaterial,
  FS_SHADOW,
  vec3,
  vec4,
  EARTH_R,
  loadTexture,
  standAt,
  toSphere,
  toMap,
  mix,
  clamp,
} from './base.js';
import { LIGHT, MIRROR } from './glsl.js';
import { canvasTexture } from './signs.js';

// --- what things are made of: colour, roughness (0 glossy, 1 matte), gloss, wrap (cloth and leaves let light
// through), dirt (how much the colour varies), grain (how fine it is, in the three directions), bump
export const MATERIALS = {
  wood: ['#a87a4a', 0.62, 0.04, 0.05, 0.85, [2.2, 26, 26], 0.01],
  darkwood: ['#5a3b24', 0.55, 0.045, 0.05, 0.8, [2.2, 26, 26], 0.01],
  iron: ['#8a8c8e', 0.42, 0.42, 0, 0.45, [14, 14, 14], 0.003],
  brass: ['#c79a45', 0.32, 0.48, 0, 0.4, [9, 9, 9], 0.002],
  rust: ['#8a4d2c', 0.85, 0.05, 0, 0.95, [12, 12, 12], 0.008],
  stone: ['#b0a591', 0.88, 0.03, 0, 0.7, [7, 7, 7], 0.014],
  marble: ['#dcd6ca', 0.34, 0.045, 0.1, 0.35, [3, 3, 6], 0.002],
  brick: ['#a0543a', 0.9, 0.03, 0, 0.75, [9, 9, 9], 0.01],
  earth: ['#6b5136', 0.95, 0.02, 0, 0.85, [10, 10, 10], 0.016],
  paper: ['#e8dfc8', 0.8, 0.03, 0.25, 0.22, [5, 5, 5], 0.002],
  cardboard: ['#b58d5f', 0.85, 0.03, 0.1, 0.35, [30, 30, 8], 0.003],
  leather: ['#7d4526', 0.48, 0.05, 0.04, 0.55, [26, 26, 26], 0.005],
  cloth: ['#b8b2a4', 0.92, 0.03, 0.35, 0.3, [70, 70, 70], 0.003],
  rubber: ['#2b2b2d', 0.6, 0.04, 0, 0.3, [20, 20, 20], 0.002],
  enamel: ['#e9e4d8', 0.22, 0.05, 0, 0.2, [5, 5, 5], 0.001],
  paint: ['#c23b2b', 0.3, 0.05, 0, 0.35, [8, 8, 8], 0.002],
  ice: ['#cfe6ee', 0.12, 0.06, 0.45, 0.25, [4, 4, 4], 0.006],
  bone: ['#e6dcc3', 0.55, 0.04, 0.15, 0.35, [14, 14, 14], 0.003],
};

// --- shapes with bevelled edges: a sharp edge looks fake at once
const shift = (geometry, x, y, z) => {
  geometry.translate(x, y, z);
  return geometry;
};

// points [x, y] -> silhouette to be thickened
export function silhouette(points, closed = true) {
  const shape = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  if (closed) shape.closePath();
  return shape;
}

export function roundedRect(w, h, r) {
  const shape = new THREE.Shape();
  const a = w / 2;
  const b = h / 2;
  r = Math.min(r, a - 1e-4, b - 1e-4);
  shape.moveTo(-a + r, -b);
  shape.lineTo(a - r, -b);
  shape.absarc(a - r, -b + r, r, -Math.PI / 2, 0);
  shape.lineTo(a, b - r);
  shape.absarc(a - r, b - r, r, 0, Math.PI / 2);
  shape.lineTo(-a + r, b);
  shape.absarc(-a + r, b - r, r, Math.PI / 2, Math.PI);
  shape.lineTo(-a, -b + r);
  shape.absarc(-a + r, -b + r, r, Math.PI, Math.PI * 1.5);
  return shape;
}

// smooth normals where the shape curves, crisp ones on the real edges
export function smoothNormals(geometry, maxAngle = 38) {
  if (geometry.index) geometry = geometry.toNonIndexed();
  const positions = geometry.getAttribute('position').array;
  const triangles = positions.length / 9;
  const faceNormals = new Float32Array(triangles * 3);
  const normals = new Float32Array(positions.length);
  const touching = new Map();
  const minCos = Math.cos((maxAngle * Math.PI) / 180);
  const keyOf = i =>
    Math.round(positions[i] * 1e4) +
    ',' +
    Math.round(positions[i + 1] * 1e4) +
    ',' +
    Math.round(positions[i + 2] * 1e4);
  for (let f = 0; f < triangles; f++) {
    const o = f * 9;
    const a = [
      positions[o + 3] - positions[o],
      positions[o + 4] - positions[o + 1],
      positions[o + 5] - positions[o + 2],
    ];
    const b = [
      positions[o + 6] - positions[o],
      positions[o + 7] - positions[o + 1],
      positions[o + 8] - positions[o + 2],
    ];
    faceNormals[f * 3] = a[1] * b[2] - a[2] * b[1];
    faceNormals[f * 3 + 1] = a[2] * b[0] - a[0] * b[2];
    faceNormals[f * 3 + 2] = a[0] * b[1] - a[1] * b[0];
    for (let v = 0; v < 3; v++) {
      const k = keyOf(o + v * 3);
      const list = touching.get(k);
      list ? list.push(f) : touching.set(k, [f]);
    }
  }
  for (let f = 0; f < triangles; f++) {
    const x = faceNormals[f * 3];
    const y = faceNormals[f * 3 + 1];
    const z = faceNormals[f * 3 + 2];
    const l = Math.hypot(x, y, z) || 1;
    for (let v = 0; v < 3; v++) {
      const o = f * 9 + v * 3;
      let X = 0;
      let Y = 0;
      let Z = 0;
      for (const h of touching.get(keyOf(o))) {
        const u = faceNormals[h * 3];
        const w = faceNormals[h * 3 + 1];
        const q = faceNormals[h * 3 + 2];
        const m = Math.hypot(u, w, q);
        if (m < 1e-14 || (u * x + w * y + q * z) / (m * l) < minCos) continue;
        X += u;
        Y += w;
        Z += q;
      }
      const m = Math.hypot(X, Y, Z) || 1;
      normals[o] = X / m;
      normals[o + 1] = Y / m;
      normals[o + 2] = Z / m;
    }
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geometry;
}

// a silhouette lying on the ground, "thickness" tall
export function slab(shape, thickness = 0.1, bevel = 0.02) {
  const edge = Math.min(bevel, thickness * 0.45);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness - 2 * edge,
    bevelEnabled: edge > 0,
    bevelSize: edge,
    bevelThickness: edge,
    bevelOffset: -edge,
    bevelSegments: 4,
    curveSegments: 14,
  });
  geometry.translate(0, 0, edge);
  return smoothNormals(geometry);
}

// the same one standing: x to the right, y of the silhouette up, front towards the viewer
export function upright(shape, thickness = 0.1, bevel = 0.02) {
  const geometry = slab(shape, thickness, bevel);
  geometry.translate(0, 0, -thickness / 2);
  geometry.rotateX(Math.PI / 2);
  return geometry;
}

// w wide, d deep, h tall
export const box = (w, d, h, r = 0.04) => slab(roundedRect(w, d, r), h, r * 0.8);

// profile [radius, height] turned around: vases, coins, bells, columns
export function lathe(profile, segments = 64) {
  const geometry = new THREE.LatheGeometry(
    profile.map(([r, z]) => new THREE.Vector2(Math.max(r, 1e-4), z)),
    segments,
  );
  geometry.rotateX(Math.PI / 2);
  return geometry;
}

export function cylinder(r, h, bevel = 0.02) {
  bevel = Math.min(bevel, r * 0.5, h * 0.45);
  const profile = [
    [0, 0],
    [r - bevel, 0],
  ];
  for (let i = 1; i <= 5; i++) {
    const a = ((i / 5) * Math.PI) / 2;
    profile.push([r - bevel + bevel * Math.sin(a), bevel - bevel * Math.cos(a)]);
  }
  for (let i = 0; i <= 5; i++) {
    const a = ((i / 5) * Math.PI) / 2;
    profile.push([r - bevel + bevel * Math.cos(a), h - bevel + bevel * Math.sin(a)]);
  }
  profile.push([0, h]);
  return lathe(profile);
}

export const ball = (r = 0.5, x = 0, y = 0, z = 0) => shift(new THREE.SphereGeometry(r, 48, 32), x, y, z);

export function tube(points, r = 0.02, n = 60) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => vec3(...p))), n, r, 12, false);
}

// a standing rectangle facing the viewer: for a picture or some text (image: ...)
export function sheet(w, h) {
  const geometry = new THREE.PlaneGeometry(w, h, 1, 1);
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, 0, h / 2);
  return geometry;
}

// moves a shape inside the prop
export const place = (geometry, { x = 0, y = 0, z = 0, turn = 0, lean = 0, roll = 0 } = {}) => {
  geometry.rotateX(-lean);
  geometry.rotateY(roll);
  geometry.rotateZ(turn);
  return shift(geometry, x, y, z);
};

// text on a transparent or coloured background, for "image": textImage('PASSPORT', { ink: '#d8b45a' })
export function textImage(
  text,
  {
    width = 1024,
    height = 512,
    ink = '#111',
    background = null,
    size = 0.5,
    rows = [text].flat(),
    font = 'OverpassBlack',
  } = {},
) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  const n = rows.length;
  rows.forEach((row, i) => {
    let px = (height * size) / n;
    ctx.font = `${px}px ${font}`;
    const measured = ctx.measureText(row).width;
    if (measured > width * 0.9) {
      px *= (width * 0.9) / measured;
      ctx.font = `${px}px ${font}`;
    }
    ctx.fillText(row, width / 2, (height * (i + 0.5)) / n + px * 0.357);
  });
  return canvas;
}

const VS_PROP =
  MIRROR +
  /* glsl */ `
  // uWind: amount, waves, speed, phase
  // uWindCloth: width of the cloth, droop
  in vec3 position, normal;
  in vec2 uv;
  uniform mat4 uViewProj, uModel, uLocal;
  uniform float uTime;
  uniform vec4 uWind, uWindCloth;
  out vec3 vP, vN, vL;
  out vec2 vu;

  vec3 windAt(vec3 p) {
    if (uWind.x <= 0.0) return p;
    float u = clamp(p.x / uWindCloth.x, 0.0, 1.0);
    float f = uWind.y * u * 6.2832 - uWind.z * uTime + uWind.w;
    p.y += uWind.x * uWindCloth.x * pow(u, 0.8) * (sin(f + p.z * 1.3) + 0.35 * sin(f * 2.3 + p.z * 2.7 + 1.0));
    p.z -= uWindCloth.x * uWindCloth.y * u * u * (1.0 + 0.25 * sin(f * 0.7));
    p.x -= uWind.x * uWindCloth.x * 0.35 * u * (1.0 + cos(f * 2.0)) * 0.5;
    return p;
  }

  void main() {
    vec3 p = windAt(position);
    vec3 n = normal;
    if (uWind.x > 0.0) {
      float e = 0.004;
      vec3 a = windAt(position + vec3(e, 0.0, 0.0)) - p;
      vec3 b = windAt(position + vec3(0.0, 0.0, e)) - p;
      n = normalize(cross(b, a)) * (dot(cross(b, a), normal) < 0.0 ? -1.0 : 1.0);
    }
    mat4 M = uModel * uLocal;
    vec3 P = mirror((M * vec4(p, 1.0)).xyz);
    vP = P;
    vN = transpose(inverse(mat3(M))) * n;
    vu = uv;
    vL = position;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_PROP =
  LIGHT +
  /* glsl */ `
  // uSurface: rough, gloss, wrap, dirt
  uniform float uMirror, uHasImage, uBump;
  uniform vec3 uColor, uGrain;
  uniform vec4 uSurface;
  uniform sampler2D uImage;
  in vec3 vP, vN, vL;
  in vec2 vu;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    vec3 V = normalize(uCamPos - vP);
    vec3 N = normalize(vN);
    if (dot(N, V) < 0.0) N = -N;
    vec3 c = uColor;
    if (uHasImage > 0.5) {
      vec4 t = texture(uImage, vu);
      if (t.a < 0.5) discard;
      c *= t.rgb;
    }
    vec3 q = vL * uGrain;
    float r = vnoise3(q) * 0.55 + vnoise3(q * 2.3 + 7.0) * 0.3 + vnoise3(q * 5.1 + 3.0) * 0.15;
    float g = vnoise3(vL * 2.1 + 5.0);
    c *= mix(1.0, (0.62 + 0.76 * r) * (0.8 + 0.4 * g), uSurface.w);
    float rough = clamp(uSurface.x + (r - 0.5) * 0.4 * uSurface.w, 0.06, 1.0);
    if (uBump > 0.0) {
      vec3 dx = dFdx(vP);
      vec3 dy = dFdy(vP);
      vec3 a = cross(dy, N);
      vec3 b = cross(N, dx);
      float de = dot(dx, a);
      vec3 gr = sign(de) * (dFdx(r) * a + dFdy(r) * b);
      N = normalize(abs(de) * N - uBump * gr);
    }
    o = vec4(shade(vP, N, V, vec3(0.0, 0.0, 1.0), c, rough, uSurface.y, uSurface.z, 1.0), 1.0);
  }
`;

const FS_CUTOUT_SHADOW = /* glsl */ `
  in vec2 vu;
  uniform sampler2D uImage;
  out vec4 o;

  void main() {
    if (texture(uImage, vu).a < 0.5) discard;
    o = vec4(1.0);
  }
`;

const linearColor = color => {
  if (Array.isArray(color)) return vec3(...color);
  const converted = new THREE.Color(color);
  return vec3(converted.r, converted.g, converted.b);
};

export class Prop {
  // parts: [{ shape, material: 'wood', color: '#a03020', rough, gloss, dirt, bump, image: 'name.jpg' (in data/) or
  // a textImage(...), name (if it moves on its own) }]
  constructor(parts) {
    this.parts = parts;
    this.uModel = { value: new THREE.Matrix4() };
    this.named = {};
  }

  async load() {
    this.solid = [];
    this.shadow = [];
    for (const part of this.parts) {
      const preset = MATERIALS[part.material ?? 'enamel'];
      if (!preset)
        throw new Error(`unknown material: ${part.material}. Available: ${Object.keys(MATERIALS).join(', ')}`);
      const image = part.image
        ? typeof part.image === 'string'
          ? await loadTexture(part.image)
          : part.image.isTexture
            ? part.image
            : canvasTexture(part.image)
        : null;
      const wind = part.wind ?? null;
      const uniforms = {
        uModel: this.uModel,
        uLocal: { value: new THREE.Matrix4() },
        uColor: { value: linearColor(part.color ?? (image ? '#ffffff' : preset[0])) },
        uSurface: {
          value: vec4(
            part.rough ?? preset[1],
            part.gloss ?? preset[2],
            part.wrap ?? preset[3],
            part.dirt ?? (image ? Math.min(0.3, preset[4]) : preset[4]),
          ),
        },
        uGrain: { value: vec3(...(part.grain ?? preset[5])) },
        uBump: { value: 0 },
        uImage: { value: image },
        uHasImage: { value: image ? 1 : 0 },
        uWind: { value: vec4(wind?.amount ?? 0, wind?.waves ?? 1.1, wind?.speed ?? 7, wind?.phase ?? 0) },
        uWindCloth: { value: vec4(wind?.width ?? 1, wind?.droop ?? 0.1, 0, 0) },
      };
      uniforms.bump = part.bump ?? preset[6];
      const geometry = part.shape;
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
      if (!geometry.getAttribute('uv'))
        geometry.setAttribute(
          'uv',
          new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 2), 2),
        );
      const shaderUniforms = { ...uniforms };
      delete shaderUniforms.bump;
      const solid = new THREE.Mesh(geometry, shaderMaterial(VS_PROP, FS_PROP, shaderUniforms));
      const shadow = new THREE.Mesh(
        geometry,
        shaderMaterial(VS_PROP, image ? FS_CUTOUT_SHADOW : FS_SHADOW, shaderUniforms, { colorWrite: false }),
      );
      for (const o of [solid, shadow]) {
        o.frustumCulled = false;
        o.layers.enable(1);
      }
      solid.uniforms = uniforms;
      this.solid.push(solid);
      this.shadow.push(shadow);
      if (part.name) this.named[part.name] = (this.named[part.name] ?? []).concat({ uniforms, solid, shadow });
    }
    return this;
  }

  show(s) {
    for (const mesh of [...this.solid, ...this.shadow]) mesh.visible = s && !mesh.hidden;
  }

  // frame: scene.ground(...), scene.onTop(...) or any matrix
  // pose: { turn (around the vertical), lean (backwards), roll (sideways), squash, up (lifted) }
  place(frame, scale = 1, pose = {}) {
    const squash = pose.squash ?? 1;
    const spread = 1 / Math.sqrt(squash);
    const matrix = this.uModel.value.copy(frame);
    if (pose.up) matrix.multiply(new THREE.Matrix4().makeTranslation(0, 0, pose.up));
    matrix
      .multiply(new THREE.Matrix4().makeRotationZ(pose.turn ?? 0))
      .multiply(new THREE.Matrix4().makeRotationX(-(pose.lean ?? 0)))
      .multiply(new THREE.Matrix4().makeRotationY(pose.roll ?? 0))
      .multiply(new THREE.Matrix4().makeScale(scale * spread, scale * spread, scale * squash));
    const worldScale = matrix.getMaxScaleOnAxis();
    for (const mesh of this.solid) mesh.uniforms.uBump.value = mesh.uniforms.bump * worldScale;
    return this;
  }

  // moves one part relative to the others: around pivot [x, y, z] it turns by [rx, ry, rz], shifts by [dx, dy, dz],
  // grows by k. hidden: true = not visible
  part(name, { pivot = [0, 0, 0], turn = [0, 0, 0], shift = [0, 0, 0], scale = 1, hidden = false } = {}) {
    const matrix = new THREE.Matrix4()
      .makeTranslation(pivot[0] + shift[0], pivot[1] + shift[1], pivot[2] + shift[2])
      .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)))
      .multiply(new THREE.Matrix4().makeScale(scale, scale, scale))
      .multiply(new THREE.Matrix4().makeTranslation(-pivot[0], -pivot[1], -pivot[2]));
    for (const part of this.named[name] ?? []) {
      part.uniforms.uLocal.value.copy(matrix);
      part.solid.hidden = part.shadow.hidden = hidden;
      if (hidden) part.solid.visible = part.shadow.visible = false;
      else part.solid.visible = part.shadow.visible = true;
    }
    return this;
  }
}

// --- a real flag on a pole, waving: new Flag('FR').load()
// 1 tall (the pole), cloth "width" wide
export class Flag extends Prop {
  constructor(country, { width = 0.62, wind = 0.1, pole = 'darkwood', phase = 0, droop = 0.1, image } = {}) {
    const h = width * 0.75;
    const geometry = new THREE.PlaneGeometry(width, h, 40, 16);
    geometry.rotateX(Math.PI / 2);
    geometry.translate(width / 2 + 0.014, 0, 1 - h / 2 - 0.035);
    super([
      { shape: cylinder(0.014, 1, 0.004), material: pole },
      { shape: ball(0.026, 0, 0, 1.012), material: 'brass' },
      {
        name: 'cloth',
        shape: geometry,
        material: 'cloth',
        image: image ?? `flags/${country}.jpg`,
        dirt: 0.12,
        wind: { amount: wind, width, phase, droop },
      },
    ]);
  }
}

// --- a rope (or a string, an arc, a route) between two points: stretch(A, B, { lift, amount, tremble })
// A, B: points of the world (scene.point(x, y, h) or scene.pointOn('IS', [lat, lon]))
const VS_ROPE =
  MIRROR +
  /* glsl */ `
  // uRope: lift, amount, tremble, twists
  in vec3 position;
  uniform mat4 uViewProj;
  uniform vec3 uFrom, uTo;
  uniform vec4 uRope;
  uniform float uTime, uTubeRadius, uDashes;
  out vec3 vP, vN;
  out vec2 vu;

  vec3 ropePoint(float s) {
    vec3 C = vec3(0.0, 0.0, -EARTH_R);
    vec3 a = uFrom - C;
    vec3 b = uTo - C;
    float la = length(a);
    float lb = length(b);
    float an = acos(clamp(dot(a / la, b / lb), -1.0, 1.0));
    float k = max(sin(an), 1e-5);
    vec3 d = an < 1e-4 ? mix(a / la, b / lb, s) : (sin((1.0 - s) * an) * a / la + sin(s * an) * b / lb) / k;
    float h = mix(la, lb, s) + uRope.x * 4.0 * s * (1.0 - s);
    vec3 P = normalize(d) * h + C;
    if (uRope.z > 0.0) P += normalize(d) * uRope.z * sin(s * 18.85 - uTime * 26.0) * sin(s * 3.1416);
    return P;
  }

  void main() {
    float s = position.x * uRope.y;
    vec3 P0 = ropePoint(s);
    vec3 P1 = ropePoint(s + 0.002);
    vec3 d = normalize(P1 - P0);
    vec3 up = normalize(P0 + vec3(0.0, 0.0, EARTH_R));
    vec3 l = normalize(cross(d, up));
    vec3 n = cross(l, d);
    float a = position.y * 6.2832;
    vec3 N = l * cos(a) + n * sin(a);
    float r = uTubeRadius;
    vec3 P = mirror(P0 + N * r);
    vP = P;
    vN = N;
    vu = vec2(s, position.y);
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_ROPE =
  LIGHT +
  /* glsl */ `
  uniform float uMirror, uDashes;
  uniform vec3 uColor;
  uniform vec4 uSurface, uRope;
  in vec3 vP, vN;
  in vec2 vu;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    if (uDashes > 0.0 && fract(vu.x * uDashes) > 0.58) discard;
    vec3 V = normalize(uCamPos - vP);
    vec3 N = normalize(vN);
    if (dot(N, V) < 0.0) N = -N;
    vec3 c = uColor;
    float occ = 1.0;
    if (uRope.w > 0.0) {
      float f = fract(vu.x * uRope.w + vu.y * 3.0);
      float g = abs(f - 0.5) * 2.0;
      c *= mix(1.08, 0.55, smoothstep(0.55, 1.0, g));
      N = normalize(N + normalize(cross(N, vec3(0.0, 0.0, 1.0)) + vec3(1e-4)) * (f - 0.5) * 0.9);
      occ = mix(1.0, 0.6, smoothstep(0.6, 1.0, g));
    }
    c *= 0.8 + 0.4 * vnoise3(vP * 90.0);
    o = vec4(shade(vP, N, V, vec3(0.0, 0.0, 1.0), c, uSurface.x, uSurface.y, uSurface.z, occ), 1.0);
  }
`;

export class Rope {
  // twists: how many times it is twisted (0 = smooth string); dashes: how many dashes (0 = solid), for routes on
  // the map
  constructor({ radius = 0.014, color = '#b99762', twists = 90, dashes = 0, rough = 0.85, gloss = 0.03 } = {}) {
    this.options = { radius, color, twists, dashes, rough, gloss };
  }

  async load() {
    const segments = 220;
    const sides = 12;
    const positions = [];
    const index = [];
    for (let i = 0; i <= segments; i++) for (let j = 0; j <= sides; j++) positions.push(i / segments, j / sides, 0);
    for (let i = 0; i < segments; i++)
      for (let j = 0; j < sides; j++) {
        const a = i * (sides + 1) + j;
        index.push(a, a + 1, a + sides + 1, a + 1, a + sides + 2, a + sides + 1);
      }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geometry.setIndex(index);
    const options = this.options;
    this.uniforms = {
      uFrom: { value: vec3() },
      uTo: { value: vec3() },
      uRope: { value: vec4(0, 1, 0, options.twists) },
      uTubeRadius: { value: options.radius },
      uDashes: { value: options.dashes },
      uColor: { value: linearColor(options.color) },
      uSurface: { value: vec4(options.rough, options.gloss, 0.15, 0) },
    };
    this.solid = new THREE.Mesh(geometry, shaderMaterial(VS_ROPE, FS_ROPE, this.uniforms));
    this.shadow = new THREE.Mesh(geometry, shaderMaterial(VS_ROPE, FS_SHADOW, this.uniforms, { colorWrite: false }));
    for (const q of [this.solid, this.shadow]) {
      q.frustumCulled = false;
      q.layers.enable(1);
    }
    return this;
  }

  show(s) {
    this.solid.visible = this.shadow.visible = s;
  }

  stretch(from, to, { lift = 0.15, amount = 1, tremble = 0, radius } = {}) {
    this.uniforms.uFrom.value.copy(from);
    this.uniforms.uTo.value.copy(to);
    this.uniforms.uRope.value.set(lift, clamp(amount, 1e-3, 1), tremble, this.options.twists);
    if (radius) this.uniforms.uTubeRadius.value = radius;
    const visible = amount > 0.002;
    this.solid.visible = this.shadow.visible = visible;
    return this;
  }
}
