// The cover: the big letter board ("NOT / NORWAY"), first place covered, the favourite who takes it badly and two
// rivals laughing.
// cover({ not: 'NORWAY', front: 'NO', laughing: ['IS', 'GB'] }) returns the piece to put in "cover" in the story.
import { THREE, shaderMaterial, vec3, vec4, loadTexture } from './base.js';
import { BOARD_LIGHT, ROUNDED_BOX } from './signs.js';
import { opening, merge } from './opening.js';

// data/common/letters.jpg: 44 glyphs on black, then the same ones on red
const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ?!#%+&'";
const ATLAS_COLS = 11;
const ATLAS_ROWS = 8;
const CELL_W = 128;
const CELL_H = 212;
const GAP = 12;
const ROW_GAP = 26;
const PADDING = 34;

const VS_BILLBOARD = /* glsl */ `
  in vec3 position, normal;
  in vec2 uv;
  in vec3 kind;
  uniform vec4 uPlace, uRotation;
  uniform vec2 uJitterAA;
  out vec3 vP, vN;
  out vec2 vu;
  out vec3 vt;

  mat3 rotation(vec3 a) {
    vec3 c = cos(a);
    vec3 s = sin(a);
    return mat3(c.z, s.z, 0.0, -s.z, c.z, 0.0, 0.0, 0.0, 1.0) * mat3(c.y, 0.0, -s.y, 0.0, 1.0, 0.0, s.y, 0.0, c.y)
        * mat3(1.0, 0.0, 0.0, 0.0, c.x, s.x, 0.0, -s.x, c.x);
  }

  void main() {
    mat3 R = rotation(uRotation.xyz);
    vec3 P = R * position * uPlace.z;
    vN = R * normal;
    vP = P;
    vu = uv;
    vt = kind;
    vec2 S = P.xy + vec2(uPlace.x - 540.0, 960.0 - uPlace.y);
    float w = 1.0 - P.z / 2300.0;
    gl_Position = vec4((S / vec2(540.0, 960.0) / w + uJitterAA) * w, (-0.999 - P.z * 1.2e-6) * w, w);
  }
`;

const FS_BILLBOARD =
  /* glsl */ `
  uniform sampler2D uLetters, uPlate;
  uniform vec4 uCase;
  in vec3 vP, vN;
  in vec2 vu;
  in vec3 vt;
  out vec4 o;
` +
  BOARD_LIGHT +
  ROUNDED_BOX +
  /* glsl */ `
  void main() {
    vec3 N = normalize(vN);
    vec3 c;
    float k = vt.x;
    float gr = vnoise2(vP.xy * 0.9) * 0.5 + vnoise2(vP.xy * 0.13) * 0.5;
    float stain = vnoise2(vP.xy * 0.021 + 7.0) * 0.6 + vnoise2(vP.xy * 0.055 + 3.0) * 0.4;
    if (k < 0.5) {
      vec2 p = vu;
      float d = roundedBox(p, uCase.xy, 16.0);
      if (d > 0.0) discard;
      vec2 e = vec2(0.8, 0.0);
      vec2 g = vec2(roundedBox(p + e.xy, uCase.xy, 16.0) - roundedBox(p - e.xy, uCase.xy, 16.0),
          roundedBox(p + e.yx, uCase.xy, 16.0) - roundedBox(p - e.yx, uCase.xy, 16.0)) / 1.6;
      float bevel = smoothstep(-7.0, -1.0, d);
      N = normalize(N + vec3(g * bevel * 1.1, 0.0));
      float di = roundedBox(p, uCase.xy - vec2(17.0), 6.0);
      vec2 gi = vec2(roundedBox(p + e.xy, uCase.xy - 17.0, 6.0) - roundedBox(p - e.xy, uCase.xy - 17.0, 6.0),
          roundedBox(p + e.yx, uCase.xy - 17.0, 6.0) - roundedBox(p - e.yx, uCase.xy - 17.0, 6.0)) / 1.6;
      N = normalize(N - vec3(gi * smoothstep(5.0, 0.0, abs(di)) * 0.8, 0.0));
      float inside = smoothstep(1.0, -2.0, di);
      vec3 rust = mix(vec3(0.052, 0.046, 0.042), vec3(0.15, 0.08, 0.045), smoothstep(0.46, 0.74, stain) * 0.75);
      c = mix(mix(vec3(0.3, 0.285, 0.265), vec3(0.16, 0.12, 0.09), smoothstep(0.55, 0.8, gr) * 0.7), rust, inside);
      o = vec4(boardLight(c, N, mix(0.34, 0.6, inside), mix(0.1, 0.035, inside),
          mix(1.0, 0.6, smoothstep(0.0, -14.0, di))), 1.0);
      return;
    }
    if (k > 5.5) {
      vec4 t = texture(uPlate, vu);
      if (t.a < 0.5) discard;
      vec2 q = vu;
      N = normalize(N + vec3(q.x < 0.5 ? -1.0 : 1.0, 0.0, 0.0) * smoothstep(0.1, 0.0, min(q.x, 1.0 - q.x) * 6.8)
          * 0.6 + vec3(0.0, q.y < 0.5 ? -1.0 : 1.0, 0.0) * smoothstep(0.1, 0.0, min(q.y, 1.0 - q.y)) * 0.6);
      o = vec4(boardLight(t.rgb, N, 0.26, 0.05, 1.0), 1.0);
      return;
    }
    if (k > 3.5) {
      c = k < 4.5 ? vec3(0.36, 0.35, 0.33) : vec3(0.16, 0.15, 0.14);
      o = vec4(boardLight(c, N, 0.36, 0.12, 1.0), 1.0);
      return;
    }

    // the two halves of each flap, each one hanging a little its own way
    float cx = (vu.x - 0.5) * ${CELL_W}.0;
    float cy = vu.y;
    float upper = k < 1.5 ? 1.0 : 0.0;
    float dr = roundedBox(vec2(cx, cy * ${CELL_H / 2}.0 - ${CELL_H / 4}.0), vec2(${CELL_W / 2}.0, ${CELL_H / 4}.0),
        8.0);
    if (dr > 0.0 || cy < 0.026) discard;
    float i = floor(vt.y + 0.5);
    vec2 g = vec2(mod(i, ${ATLAS_COLS}.0), floor(i / ${ATLAS_COLS}.0));
    vec2 u = vec2(0.015 + vu.x * 0.97, upper > 0.5 ? 0.5 + 0.5 * cy : 0.5 - 0.5 * cy);
    vec4 t = texture(uLetters, vec2((g.x + u.x) / ${ATLAS_COLS}.0,
        1.0 - (g.y + 1.0 - clamp(u.y, 0.006, 0.994)) / ${ATLAS_ROWS}.0));
    float ca = vt.z - 0.5;
    N = normalize(N + vec3(ca * 0.1, (upper > 0.5 ? 0.16 : -0.12) * (1.0 - cy) + ca * 0.16, 0.0));
    float bo = smoothstep(0.0, -3.5, dr);
    o = vec4(boardLight(t.rgb * 1.05, N, 0.42, 0.04,
        mix(0.72, 1.0, bo) * (upper > 0.5 ? mix(0.8, 1.0, smoothstep(0.0, 0.22, cy))
        : mix(0.7, 1.0, smoothstep(0.0, 0.14, cy)))), 1.0);
  }
`;

export class Billboard {
  constructor(
    rows,
    { x = 540, y = 528, width = 940, height = 458, rotation = [0.03, 0, 0.006], light = 0.62, seed = 3 } = {},
  ) {
    this.rows = rows.map(row =>
      Array.isArray(row) ? [String(row[0]).toUpperCase(), row[1]] : [String(row).toUpperCase(), 0],
    );
    this.options = { x, y, width, height, rotation, light, seed };
  }

  async load(plate) {
    const columns = Math.max(7, ...this.rows.map(r => r[0].length));
    const cellW = CELL_W * Math.min(1, 8.2 / columns);
    const rowCount = this.rows.length;
    const W = (columns * (cellW + GAP) - GAP) / 2 + PADDING;
    const H = (rowCount * CELL_H + (rowCount - 1) * ROW_GAP) / 2 + PADDING;
    const positions = [];
    const normals = [];
    const uvs = [];
    const kinds = [];
    const index = [];
    let state = this.options.seed * 7919 + 1;
    const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
    const vertex = (p, normal, uv, kind) => {
      positions.push(...p);
      normals.push(...normal);
      uvs.push(...uv);
      kinds.push(...kind);
      return positions.length / 3 - 1;
    };
    const quad = (a, b, c, d, normal, uv, kind) => {
      const i = vertex(a, normal, uv[0], kind);
      vertex(b, normal, uv[1], kind);
      vertex(c, normal, uv[2], kind);
      vertex(d, normal, uv[3], kind);
      index.push(i, i + 1, i + 2, i, i + 2, i + 3);
    };
    const NO_UV = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ];
    const FULL_UV = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    quad(
      [-W, -H, 0],
      [W, -H, 0],
      [W, H, 0],
      [-W, H, 0],
      [0, 0, 1],
      [
        [-W, -H],
        [W, -H],
        [W, H],
        [-W, H],
      ],
      [0, 0, 0],
    );
    const q = 5;
    for (const [a, b, normal] of [
      [
        [-W + q, H],
        [W - q, H],
        [0, 1, 0],
      ],
      [
        [-W + q, -H],
        [W - q, -H],
        [0, -1, 0],
      ],
      [
        [-W, -H + q],
        [-W, H - q],
        [-1, 0, 0],
      ],
      [
        [W, -H + q],
        [W, H - q],
        [1, 0, 0],
      ],
    ])
      quad([...a, 0], [...b, 0], [...b, -60], [...a, -60], normal, NO_UV, [5, 0, 0]);
    this.rows.forEach(([t, red], r) => {
      const m = (columns - t.length) % 2 && t.length < columns ? columns - 1 : columns;
      const pad = ' '.repeat((m - t.length) / 2);
      const padded = pad + t + pad;
      const y = ((rowCount - 1) / 2 - r) * (CELL_H + ROW_GAP);
      const x0 = -(m * (cellW + GAP) - GAP) / 2;
      [...padded].forEach((ch, i) => {
        const j = GLYPHS.indexOf(ch);
        if (j < 0) throw new Error(`cover: the glyph "${ch}" is not available. You can use ${GLYPHS}`);
        const k = j + (red && ch !== ' ' ? 44 : 0);
        const x = x0 + i * (cellW + GAP);
        const lean = random();
        quad([x, y, 5], [x + cellW, y, 5], [x + cellW, y + CELL_H / 2, 5], [x, y + CELL_H / 2, 5], [0, 0, 1], FULL_UV, [
          1,
          k,
          lean,
        ]);
        quad([x, y, 5], [x + cellW, y, 5], [x + cellW, y - CELL_H / 2, 5], [x, y - CELL_H / 2, 5], [0, 0, 1], FULL_UV, [
          2,
          k,
          random(),
        ]);
        for (const xx of i ? [x - GAP / 2] : [x - GAP / 2, x0 + m * (cellW + GAP) - GAP / 2]) {
          const a = xx - 8;
          const b = xx + 8;
          const c = y - 15;
          const d = y + 15;
          quad([a, c, 17], [b, c, 17], [b, d, 17], [a, d, 17], [0, 0, 1], NO_UV, [4, 0, 0]);
          quad([a, d, 17], [b, d, 17], [b, d, 3], [a, d, 3], [0, 1, 0], NO_UV, [4, 0, 0]);
          quad([b, c, 17], [b, d, 17], [b, d, 3], [b, c, 3], [1, 0, 0], NO_UV, [4, 0, 0]);
          quad([a, c, 17], [a, d, 17], [a, d, 3], [a, c, 3], [-1, 0, 0], NO_UV, [4, 0, 0]);
        }
      });
    });
    const tw = Math.min(W * 0.56, 300);
    const th = (tw * 272) / 1856;
    const ty = H + th * 0.3;
    quad([-tw, ty - th, 20], [tw, ty - th, 20], [tw, ty + th, 20], [-tw, ty + th, 20], [0, 0, 1], FULL_UV, [6, 0, 0]);
    const geometry = new THREE.BufferGeometry();
    const attribute = (a, k) => new THREE.BufferAttribute(new Float32Array(a), k);
    geometry.setAttribute('position', attribute(positions, 3));
    geometry.setAttribute('normal', attribute(normals, 3));
    geometry.setAttribute('uv', attribute(uvs, 2));
    geometry.setAttribute('kind', attribute(kinds, 3));
    geometry.setIndex(index);
    const options = this.options;
    const scale = Math.min(options.width / (2 * W), options.height / (2 * H));
    this.solid = new THREE.Mesh(
      geometry,
      shaderMaterial(VS_BILLBOARD, FS_BILLBOARD, {
        uPlace: { value: vec4(options.x, options.y, scale, 0) },
        uRotation: { value: vec4(...options.rotation, 0) },
        uCase: { value: vec4(W, H, 0, 0) },
        uLetters: { value: await loadTexture('common/letters.jpg') },
        uPlate: { value: plate },
        uBoardLight: { value: vec3(options.light, options.light, options.light) },
      }),
    );
    this.solid.frustumCulled = false;
    this.solid.renderOrder = -5;
    return this;
  }

  show(s) {
    this.solid.visible = s;
  }
}

// not: who did NOT win ('NORWAY', or ['NEW', 'ZEALAND']); above: the red word; front: the favourite who takes it
// badly; laughing: the two rivals [left, right]
// Everything sits in the middle 1440 points: the same picture works on YouTube, Instagram and TikTok, which crop
// top and bottom
export function cover({
  not,
  above = 'NOT',
  front,
  laughing = [],
  covered = {},
  billboard = {},
  spots = [
    [-0.82, 0.02, 0.88, 0.92],
    [0.82, 0.02, 0.88, 0.92],
    [0, -0.98, 1.06, 1.9],
  ],
  camera = [[0, 0, 0.1, 0.99, 8.05, 27, 0]],
  faces = {},
  ...rest
}) {
  const [LEFT, RIGHT, CENTER] = spots;
  const entries = [
    ...laughing.slice(0, 2).map((code, i) => {
      const spot = i ? RIGHT : LEFT;
      const side = i ? -1 : 1;
      return [code, null, { spot, faces: [[-1, 'laugh', { look: [0.7 * side, -0.3], open: 0.62, lidTop: 0.16 }]] }];
    }),
    [
      front,
      null,
      {
        spot: CENTER,
        faces: [
          [
            -1,
            'surprised',
            {
              look: [0, 0.8],
              lidTop: -0.3,
              lidBottom: -0.1,
              open: 0.95,
              round: 0.8,
              pupil: 0.62,
              smile: -0.3,
              brows: [1.0, -0.9],
            },
          ],
        ],
      },
    ],
  ].filter(q => q[0]);
  return merge(
    opening({
      name: 'cover',
      start: 0,
      end: 0.4,
      countries: entries,
      camera,
      whipOut: null,
      faces,
      covered: { y: 1.2, size: 0.5, height: 0.34, gaze: () => [0.35, -0.55], ...covered },
      ...rest,
    }),
    {
      async prepare(scene) {
        scene.add(await new Billboard([[above, 1], ...[not].flat().map(r => [r, 0])], billboard).load(scene.plate));
      },
    },
  );
}
