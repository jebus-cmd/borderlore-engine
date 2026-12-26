// Ready-made expressions and soft transitions between them. They can be blended: [second, 'sly', { look: [.4, 0] },
// how long the transition takes]
import { mix, mixArray, clamp } from './base.js';

export const smootherRamp = (x, a = 0, b = 1) => {
  x = clamp((x - a) / (b - a));
  return x * x * x * (x * (6 * x - 15) + 10);
};

const NUMERIC = [
  'lidTop',
  'lidBottom',
  'smile',
  'open',
  'round',
  'skew',
  'close',
  'pupil',
  'eyeSize',
  'lidTilt',
  'browL',
  'browR',
  'browArc',
  'head',
  'mouthWidth',
  'winkL',
  'winkR',
  'turn',
];

// look: where it looks (x right, y up) · lidTop, lidBottom: eyelids (0 open) · brows: [raised, angry] · smile:
// corners of the mouth · open, round: mouth · lidTilt: slanted lids · winkL, winkR: wink · pupil: pupils
export const NEUTRAL = {
  look: [0, 0],
  brows: [0, 0],
  lidTop: 0.1,
  lidBottom: 0.05,
  smile: 0.3,
  open: 0,
  round: 0,
  skew: 0,
  close: 0,
  pupil: 1,
  eyeSize: 1,
  lidTilt: 0,
  browL: 0,
  browR: 0,
  browArc: 0.75,
  head: 0,
  mouthWidth: 1,
  winkL: 0,
  winkR: 0,
  turn: 0,
};

export const EXPRESSIONS = {
  calm: {},
  happy: { lidTop: 0.14, lidBottom: 0.22, brows: [0.42, 0], smile: 1.0, open: 0.1 },
  laugh: { lidTop: 0.3, lidBottom: 0.34, brows: [0.4, 0], smile: 1.05, open: 0.45 },
  proud: { lidTop: 0.32, lidBottom: 0.14, brows: [0.3, -0.1], smile: 0.85, look: [0, 0.06] },
  sly: { lidTop: 0.44, lidBottom: 0.2, brows: [0.14, 0.22], browL: 0.55, smile: 0.75, skew: 0.55 },
  surprised: {
    lidTop: -0.12,
    lidBottom: -0.03,
    brows: [0.95, -0.15],
    smile: 0.05,
    open: 0.42,
    round: 0.55,
    pupil: 0.8,
  },
  scared: { lidTop: -0.14, lidBottom: -0.05, brows: [0.92, -0.45], smile: -0.35, open: 0.5, round: 0.35, pupil: 0.7 },
  angry: { lidTop: 0.16, lidBottom: 0.1, brows: [0.05, 1.3], smile: -0.45, lidTilt: 0.7 },
  offended: { lidTop: 0.4, lidBottom: 0.16, brows: [0.0, 1.15], smile: -0.55, lidTilt: 0.6 },
  sad: { lidTop: 0.3, lidBottom: 0.05, brows: [0.45, -0.75], smile: -0.7, lidTilt: -0.45 },
  skeptical: { lidTop: 0.36, lidBottom: 0.16, brows: [0.15, 0.15], browL: 0.65, smile: -0.05, skew: -0.35 },
  tired: { lidTop: 0.62, lidBottom: 0.12, brows: [-0.05, -0.15], smile: -0.05 },
  curious: { lidTop: 0.02, brows: [0.6, 0], smile: 0.45 },
  wink: { lidTop: 0.3, lidBottom: 0.22, brows: [0.35, 0], browL: 0.5, smile: 1.0, skew: 0.4, winkR: 1 },
  squeeze: { lidTop: 0.3, lidBottom: 0.3, close: 1, brows: [-0.2, 0.6], smile: 0.1 },
};

const parse = key => {
  const [t, a, b, c] = key;
  const named = typeof a === 'string';
  if (named && !EXPRESSIONS[a])
    throw new Error(`unknown expression: ${a}. Available: ${Object.keys(EXPRESSIONS).join(', ')}`);
  return [
    t,
    { ...NEUTRAL, ...(named ? EXPRESSIONS[a] : a), ...(typeof b === 'object' ? b : {}) },
    typeof b === 'number' ? b : (c ?? 0.16),
  ];
};

const cache = new WeakMap();

export function expressionAt(list, t) {
  if (!list || !list.length) return { ...NEUTRAL, look: [0, 0], brows: [0, 0] };
  let keys = cache.get(list);
  if (!keys) cache.set(list, (keys = list.map(parse).sort((a, b) => a[0] - b[0])));
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1][0] <= t) i++;
  const to = keys[i][1];
  if (i === 0) return { ...to, look: [...to.look], brows: [...to.brows] };
  const from = keys[i - 1][1];
  const k = smootherRamp(t, keys[i][0], keys[i][0] + keys[i][2]);
  const out = {};
  for (const name of NUMERIC) out[name] = mix(from[name], to[name], k);
  out.look = mixArray(from.look, to.look, k);
  out.brows = mixArray(from.brows, to.brows, k);
  return out;
}
