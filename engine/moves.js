// Ready-made moves for countries. Each one is a function of time returning { at: [x, y], height, lean: [x, y],
// turn, scale, scaleXY, scaleZ }: where it is, how high, how tilted, how big and how squashed.
import { THREE, vec3, clamp, mix, mixArray, ramp, arc, wobble, standAt, toMap, rad } from './base.js';
import { smootherRamp } from './faces.js';

// the rocking of something afloat
export const bob = (t, seed = 0) => [
  0.007 * Math.sin(t * 2.3 + seed),
  0.012 * Math.sin(t * 1.7 + seed * 2),
  0.01 * Math.sin(t * 2.05 + seed * 3),
];

// floats in one place. tilt: how much it rears up towards the camera (radians: 0 = lying down, 1.4 = almost standing)
export const afloat =
  (at, { tilt = 0.06, scale = 1, turn = 0, seed = 0, height = 0, roll = 0, length = 0.5 } = {}) =>
  t => {
    const sway = bob(t, seed);
    return {
      at: [at[0], at[1]],
      height: height + sway[0] + Math.sin(Math.max(0, tilt)) * length * scale,
      lean: [roll + sway[1], -tilt + sway[2]],
      turn,
      scale,
    };
  };

// smooth curve through points [[second, v1, v2...]], without overshoot
export function curve(t, keys) {
  if (t <= keys[0][0]) return keys[0].slice(1);
  const count = keys.length;
  if (t >= keys[count - 1][0]) return keys[count - 1].slice(1);
  let i = 0;
  while (i + 2 < count && keys[i + 1][0] <= t) i++;
  const h = keys[i + 1][0] - keys[i][0];
  const u = (t - keys[i][0]) / h;
  const out = [];
  for (let j = 1; j < keys[0].length; j++) {
    const d = q => (keys[q + 1][j] - keys[q][j]) / (keys[q + 1][0] - keys[q][0]);
    const m = q => {
      if (q === 0 || q === count - 1) return 0;
      const a = d(q - 1);
      const b = d(q);
      if (a * b <= 0) return 0;
      const w1 = 2 * (keys[q + 1][0] - keys[q][0]) + keys[q][0] - keys[q - 1][0];
      const w2 = keys[q + 1][0] - keys[q][0] + 2 * (keys[q][0] - keys[q - 1][0]);
      return (w1 + w2) / (w1 / a + w2 / b);
    };
    const a = keys[i][j];
    const b = keys[i + 1][j];
    const ma = m(i) * h;
    const mb = m(i + 1) * h;
    const u2 = u * u;
    const u3 = u2 * u;
    out.push(a * (2 * u3 - 3 * u2 + 1) + ma * (u3 - 2 * u2 + u) + b * (3 * u2 - 2 * u3) + mb * (u3 - u2));
  }
  return out;
}

// hops: touches = seconds in which it touches the water, spots = where, heights = height of each hop. Returns a
// move with .touches (used for the splashes)
export function hops({ touches, spots, heights, scale = 1, contact = 0.09, seed = 0, tilt = 0.06, bounce = 1 }) {
  const move = t => {
    let k = 0;
    while (k + 1 < touches.length && touches[k + 1] <= t) k++;
    const since = t - touches[k];
    const last = k === touches.length - 1;
    const u = last ? 0 : clamp((t - touches[k] - contact) / (touches[k + 1] - touches[k] - contact));
    const airborne = u > 0;
    const at = last ? spots[k] : mixArray(spots[k], spots[k + 1], u);
    const lift = last ? 0 : (Array.isArray(heights) ? heights[k] : heights) * 4 * u * (1 - u);
    const sway = bob(t, seed);
    const squash = Math.exp(-Math.max(since, 0) * 10) * Math.cos(since * 24) * bounce * (t >= touches[0] ? 1 : 0);
    const stretch = airborne ? Math.abs(0.5 - u) * 2 * bounce : 0;
    const pitch = airborne
      ? mix(0.05, 0.3, u)
      : last
        ? 0.055 + 0.245 * Math.exp(-Math.max(since, 0) * 9) * Math.cos(since * 12)
        : mix(0.3, 0.05, clamp(since / 0.09));
    return {
      at,
      height: lift + sway[0] + Math.max(0, pitch) * 0.6 * scale + Math.sin(Math.max(0, tilt)) * 0.5 * scale,
      lean: [0.04 * Math.sin(k * 3.1) + sway[1], -pitch * 0.8 - tilt],
      turn: 0.05 * Math.sin(k * 2.4 + 1),
      scale,
      scaleZ: 1 - 0.2 * squash + 0.16 * stretch,
      scaleXY: 1 + 0.045 * squash - 0.02 * stretch,
    };
  };
  move.touches = touches;
  return move;
}

// slides on the water through a list of points between seconds start and end; impact: it stops dead and shakes
export function slide({ points, start, end, scale = 1, seed = 0, tilt = 0.05, impact = 1, ease = 1.6 }) {
  return t => {
    const x = clamp((t - start) / (end - start));
    const u = impact ? x ** ease : smootherRamp(x);
    const n = points.length - 1;
    const i = Math.min(n - 1, Math.floor(u * n));
    const k = u * n - i;
    const at = mixArray(points[i], points[i + 1], k);
    const sway = bob(t, seed);
    const launch = arc(t, start - 0.1, 0.34);
    const delta = [points[n][0] - points[0][0], points[n][1] - points[0][1]];
    const distance = Math.hypot(...delta) || 1;
    const rebound = t > end && impact ? 0.055 * Math.exp(-(t - end) * 7) * Math.sin((t - end) * 15) * scale : 0;
    const run = ramp(t, start, start + 0.2) * (1 - ramp(t, end - 0.05, end + 0.2));
    return {
      at: [at[0] - (delta[0] / distance) * rebound, at[1] - (delta[1] / distance) * rebound],
      height: sway[0] + 0.05 * launch * scale + Math.sin(Math.max(0, tilt)) * 0.5 * scale,
      lean: [
        sway[1] + (delta[0] / distance) * (0.1 * run - 0.14 * launch) * impact,
        -tilt +
          sway[2] +
          (delta[1] / distance) * (0.1 * run - 0.14 * launch) * impact +
          wobble(t, end, 0.085 * impact, 17, 5.5),
      ],
      turn: wobble(t, end, 0.035 * impact, 14, 5),
      scale,
      scaleZ: 1 - wobble(t, end, 0.16 * impact, 22, 7),
      scaleXY: 1 + wobble(t, end, 0.035 * impact, 22, 7),
    };
  };
}

// extras to add to a move: combine(move, hop(3.2), ...)
export const hop =
  (t0, height = 0.12, duration = 0.3) =>
  (t, motion) => {
    const a = arc(t, t0, duration);
    motion.height += height * a;
    motion.scaleZ = (motion.scaleZ ?? 1) * (1 + 0.1 * a - wobble(t, t0 + duration, 0.14, 26, 9));
    return motion;
  };

export const push =
  (t0, dx, dy, strength = 0.18) =>
  (t, motion) => {
    const e = t > t0 ? Math.exp(-(t - t0) * 5) * Math.sin((t - t0) * 16) : 0;
    motion.at = [
      motion.at[0] + dx * (t > t0 ? 1 - Math.exp(-(t - t0) * 9) : 0),
      motion.at[1] + dy * (t > t0 ? 1 - Math.exp(-(t - t0) * 9) : 0),
    ];
    motion.lean = [motion.lean[0] + strength * e, motion.lean[1] + strength * 0.6 * e];
    return motion;
  };

export const grow = (t0, t1, from, to) => (t, motion) => {
  const x = clamp((t - t0) / (t1 - t0));
  const k = x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.exp(-6 * x) * Math.cos(9 * x) * (1 - x);
  motion.scale = (motion.scale ?? 1) * mix(from, to, k);
  return motion;
};

export const shake =
  (t0, t1, amount = 0.01) =>
  (t, motion) => {
    if (t > t0 && t < t1) {
      motion.at = [motion.at[0] + amount * Math.sin(t * 61), motion.at[1] + amount * 0.6 * Math.sin(t * 53 + 1)];
    }
    return motion;
  };

export const combine = (move, ...extras) => {
  const combined = (t, scene, code) =>
    extras.reduce((motion, extra) => extra(t, motion, scene, code), move(t, scene, code));
  combined.touches = move.touches;
  return combined;
};

// journeys of a country on the real map: stops = [[leaves, arrives, where, impact]...]; where = 'home', [x, y] or
// (scene, code) => [x, y], for example scene => scene.shift('IS', REYKJAVIK, NAPLES).
// impact: 1 = stops dead, 0 = settles gently
export function travel(stops, { scale = 1, seed = 0, tilt = 0.03, from = 'home', ease = 1.9 } = {}) {
  const resolve = (where, scene, code) =>
    where === 'home' ? scene.home(code).at : typeof where === 'function' ? where(scene, code) : where;
  let legs = null;
  return (t, scene, code) => {
    if (!legs) {
      let at = resolve(from, scene, code);
      legs = stops.map(([start, end, where, impact = 1]) => {
        const origin = at;
        const target = resolve(where, scene, code);
        const delta = [target[0] - origin[0], target[1] - origin[1]];
        const distance = Math.hypot(...delta) || 1;
        at = target;
        return { start, end, from: origin, to: target, dir: [delta[0] / distance, delta[1] / distance], impact };
      });
      legs.origin = resolve(from, scene, code);
    }
    const sway = bob(t, seed);
    const size = scene.sizeOf(code, { scale });
    const motion = {
      at: [...legs.origin],
      height: sway[0] + Math.sin(Math.max(0, tilt)) * 0.4 * size,
      lean: [sway[1], -tilt + sway[2]],
      turn: 0,
      scale,
      scaleZ: 1,
      scaleXY: 1,
    };
    for (const leg of legs) {
      if (t < leg.start - 0.15) break;
      const u = clamp((t - leg.start) / (leg.end - leg.start));
      const w = leg.impact ? u ** ease : u < 0.5 ? 0.5 * (2 * u) ** ease : 1 - 0.5 * (2 - 2 * u) ** ease;
      const since = t - leg.end;
      const rebound =
        since > 0 ? 0.055 * leg.impact * Math.exp(-since * 7) * Math.sin(since * 15) * Math.min(1, size) : 0;
      const launch = arc(t, leg.start - 0.1, 0.34);
      const run = ramp(t, leg.start + 0.05, leg.start + 0.25) * (1 - ramp(t, leg.end - 0.05, leg.end + 0.2));
      const tremor = wobble(t, leg.end, 0.03 + 0.055 * leg.impact, 17, 5.5);
      const pitch = 0.13 * launch - 0.07 * run + tremor;
      if (t >= leg.start)
        motion.at = [
          mix(leg.from[0], leg.to[0], w) - leg.dir[0] * rebound,
          mix(leg.from[1], leg.to[1], w) - leg.dir[1] * rebound,
        ];
      motion.lean = [motion.lean[0] - leg.dir[0] * pitch, motion.lean[1] - leg.dir[1] * pitch];
      motion.height += (0.03 * launch + 0.035 * arc(t, leg.end, 0.24)) * Math.min(1.2, size);
      motion.turn += wobble(t, leg.end, 0.035 * leg.impact, 14, 5);
      motion.scaleZ -= wobble(t, leg.end, 0.06 + 0.1 * leg.impact, 22, 7);
      motion.scaleXY += wobble(t, leg.end, 0.035 * leg.impact, 22, 7);
    }
    return motion;
  };
}

// whoever gets hit at second t0: jumps, tilts, ends up moved by [dx, dy] and shakes. returns: [t1, t2, amount] goes
// back by that share. angry: [t3, t4] shakes with rage
export function bumped(
  t0,
  shift,
  { scale = 1, seed = 4, tilt = 0.1, strength = 1, returns = null, angry = null } = {},
) {
  const distance = Math.hypot(...shift) || 1;
  const dir = [shift[0] / distance, shift[1] / distance];
  return (t, scene, code) => {
    const sway = bob(t * 1.25, seed);
    const home = scene.home(code).at;
    const moved =
      ramp(t, t0 - 0.1, t0 + 0.1) *
      (1 - (returns ? (returns[2] ?? 0.7) : 0) * (returns ? ramp(t, returns[0], returns[1]) : 0));
    const jolt = arc(t, t0 - 0.06, 0.33) * strength;
    const size = Math.max(0.35, scene.sizeOf(code, { scale }));
    const aftershock = (amp, freq, decay) => wobble(t, t0 + 0.26, amp * strength, freq, decay);
    const squash = Math.max(0, 1 - Math.abs(t - t0 + 0.03) / 0.085);
    return {
      at: [
        home[0] + shift[0] * moved + (angry && t > angry[0] && t < angry[1] ? 0.018 * size * Math.sin(t * 61) : 0),
        home[1] + shift[1] * moved,
      ],
      height:
        sway[0] +
        0.55 * size * jolt +
        0.1 * size * arc(t, t0 + 0.3, 0.16) +
        (returns ? 0.14 * size * arc(t, returns[0] + 0.06, 0.26) : 0) +
        Math.sin(tilt) * 0.4 * size,
      lean: [
        sway[1] * 1.5 + dir[0] * 0.42 * jolt + aftershock(0.2, 19, 5),
        -tilt + sway[2] + dir[1] * 0.3 * jolt + aftershock(0.13, 17, 5),
      ],
      turn: 0.3 * jolt * (dir[0] < 0 ? -1 : 1) + aftershock(0.14, 13, 4.5),
      scale,
      scaleZ: 1 - 0.3 * squash - wobble(t, t0 + 0.27, 0.3, 27, 8),
      scaleXY: 1 + 0.12 * squash + wobble(t, t0 + 0.27, 0.08, 27, 8),
    };
  };
}

// --- countries that break: the pieces stay glued to their country until somebody takes them away
// attached('NO'): follows NO as if they were one. attached('NO', { until: 12.7, then: tornOff({...}) }): at second
// 12.7 it comes off and does something else
export const attached =
  (host, { until = 1e9, then = null } = {}) =>
  (t, scene, code) => {
    if (t >= until && then) return then(t, scene, code, until, host);
    const matrix = scene.attachedMatrix(code, host, Math.min(t, until));
    const at = toMap(vec3().setFromMatrixPosition(matrix));
    const motion = scene.motion(host, Math.min(t, until));
    return {
      matrix,
      at: [at[0], at[1]],
      height: at[2],
      lean: [0, 0],
      scale: motion.scale ?? 1,
      lag: { sharedWith: host },
    };
  };

// whoever bites it carries it off in its mouth: attached('NO', { until: 13.4, then: eaten('GB') })
export const eaten =
  (eater, { duration = 0.15, height = 0.16 } = {}) =>
  (t, scene, code, t0, host) => {
    const start = scene.attachedMatrix(code, host, t0);
    const u = clamp((t - t0) / duration);
    const from = vec3().setFromMatrixPosition(start);
    const mouth = scene.mouthFrame(eater, t);
    const to = vec3().setFromMatrixPosition(mouth).addScaledVector(vec3().setFromMatrixColumn(mouth, 2), -0.02);
    const fall = u * u;
    const point = from.clone().lerp(to, fall);
    point.addScaledVector(vec3().setFromMatrixColumn(mouth, 2), height * 4 * u * (1 - u));
    const shrink = u >= 1 ? 1e-4 : mix(1, 0.16, fall);
    const matrix = new THREE.Matrix4()
      .makeRotationZ(1.2 * u)
      .multiply(start.clone().setPosition(0, 0, 0))
      .scale(vec3(shrink, shrink, shrink))
      .setPosition(point);
    const at = toMap(point);
    return {
      matrix,
      at: [at[0], at[1]],
      height: at[2],
      lean: [0, 0],
      scale: Math.max(1e-3, shrink * (scene.motion(host, t0).scale ?? 1)),
      lag: { seconds: 0 },
      hidden: u >= 1,
      flying: true,
    };
  };

// the lunge of the one who bites: it crouches, jumps on the other, closes its mouth at second t0 and goes back.
// step: [x, y] how far it moves; height: how far above the other it is when it bites. To be added with combine(...)
export const lunge =
  (t0, step, { height = 0.15, jump = 0.2, hold = 0.12, back = 0.3, lean = 0.34 } = {}) =>
  (t, motion) => {
    const length = Math.hypot(...step) || 1;
    const dir = [step[0] / length, step[1] / length];
    const crouch = ramp(t, t0 - 0.4, t0 - 0.24) * (1 - ramp(t, t0 - 0.24, t0 - 0.12));
    const reach = clamp((t - t0 + 0.22) / 0.22) ** 1.5 * (1 - smootherRamp(t, t0 + hold, t0 + hold + back));
    const leap = arc(t, t0 - 0.22, 0.26);
    const quiver = wobble(t, t0, 0.1, 30, 9);
    const press = clamp(1 - Math.abs(t - t0 - 0.02) / 0.09);
    motion.at = [
      motion.at[0] + step[0] * reach - dir[0] * 0.11 * crouch,
      motion.at[1] + step[1] * reach - dir[1] * 0.11 * crouch,
    ];
    motion.height += height * reach + jump * leap + 0.05 * crouch;
    motion.lean = [
      motion.lean[0] + dir[0] * (lean * leap - 0.16 * crouch + 0.1 * reach) + quiver * 0.5,
      motion.lean[1] + dir[1] * (lean * leap - 0.16 * crouch + 0.1 * reach) - quiver,
    ];
    motion.scaleZ = (motion.scaleZ ?? 1) * (1 + 0.16 * leap - 0.16 * press - 0.12 * crouch);
    motion.scaleXY = (motion.scaleXY ?? 1) * (1 + 0.05 * press + 0.03 * crouch);
    return motion;
  };

// direction from the target towards the camera
const towardCamera = (scene, t) => {
  const view = typeof scene.shot.camera === 'function' ? scene.shot.camera(t, scene) : curve(t, scene.shot.camera);
  const elevation = rad(view[4]);
  const azimuth = rad(view[5]);
  return vec3(Math.sin(azimuth) * Math.cos(elevation), -Math.cos(azimuth) * Math.cos(elevation), Math.sin(elevation));
};

// a piece of land that flies off, to be used in attached('NO', { until, then: tornOff({...}) })
//   toward   [x, y] where it goes; [0, 0] together with lands = it falls back where it was
//   height   how high it rises
//   flips    how many somersaults. With an extra half (0.5, 1.5) it turns over like a tile, the old flag on top and the
//            new owner's flag underneath: the clearest gesture, and the rock below never shows. With whole flips the
//            flag changes halfway through the first somersault
//   axis     what it turns around: by default as if its path pushed it; [-1, 0] = backwards, the near side goes up
//   spin     turns like a top (radians)
//   lands    true = it squashes, wobbles and floats at the arrival point; false = it leaves the frame
//   drift    [x, y] = once it has landed it slowly moves that way, slower and slower
//   joins    'GB' = once it has landed it moves together with that country
export const tornOff =
  ({
    duration = 0.7,
    toward = [1, 0],
    height = 0.8,
    flips = 0.5,
    axis,
    spin = 0,
    grow: growth = 1,
    lands = false,
    drift = null,
    skin = 1,
    joins = null,
    seed = 3,
  }) =>
  (t, scene, code, t0, host) => {
    const start = scene.attachedMatrix(code, host, t0);
    const from = toMap(vec3().setFromMatrixPosition(start));
    const scale0 = scene.motion(host, t0).scale ?? 1;
    const u = Math.max(0, (t - t0) / duration);
    const progress = lands ? Math.min(u, 1) : u;
    const length = Math.hypot(...toward);
    const axisXY = axis ?? (length < 1e-6 ? [-1, 0] : [-toward[1] / length, toward[0] / length]);
    const travelled = lands ? progress : progress * (0.55 + 0.45 * progress);
    const lift = lands
      ? 4 * height * progress * (1 - progress)
      : height * (2.1 * progress - 0.62 * progress * progress);

    // the side facing the camera is always the one that shows, and it is drawn straight, so that the piece matches
    // when it lands
    const axis3 = vec3(axisXY[0], axisXY[1], 0).normalize();
    const tile = Math.abs(flips % 1) > 0.25;
    const temp = new THREE.Matrix4();
    let angle = flips * 2 * Math.PI * (lands ? smootherRamp(progress, 0.05, 0.95) : progress);
    let worn = angle > Math.PI * 0.5 ? skin : 0;
    if (tile) {
      const eye = towardCamera(scene, t);
      const faceUp = eye.z * Math.cos(angle) + (axis3.y * eye.x - axis3.x * eye.y) * Math.sin(angle) > 0;
      worn = faceUp ? 0 : skin;
      if (!faceUp) angle += Math.PI;
    }
    const since = lands && u >= 1 ? t - t0 - duration : -1;
    const settle = (amp, freq, decay) => (since >= 0 ? amp * Math.exp(-decay * since) * Math.sin(freq * since) : 0);
    const scale = scale0 * mix(1, growth, Math.min(1, progress));
    const rotation = scene.home(code).rotation;
    const size = scene.sizeOf(code, { scale });
    const common = { lean: [0, 0], scale, lag: { seconds: 0 }, skin: worn };
    const scaling = temp
      .makeScale(size * (1 + settle(0.05, 27, 8)), size * (1 + settle(0.05, 27, 8)), size * (1 - settle(0.3, 27, 8)))
      .clone();
    if (since >= 0 && joins) {
      const matrix = scene
        .attachedMatrix(code, joins, t)
        .multiply(temp.makeScale(1 + settle(0.03, 27, 8), 1 + settle(0.03, 27, 8), 1 - settle(0.3, 27, 8)));
      const at = toMap(vec3().setFromMatrixPosition(matrix));
      return { ...common, matrix, joined: joins, at: [at[0], at[1]], height: at[2] };
    }
    const sway = since >= 0 ? bob(t, seed + code.charCodeAt(0)) : [0, 0, 0];
    const drifted = drift && since > 0 ? 1 - Math.exp(-since / 1.5) : 0;
    const at = [
      from[0] + toward[0] * travelled + (drift?.[0] ?? 0) * drifted,
      from[1] + toward[1] * travelled + (drift?.[1] ?? 0) * drifted,
    ];
    const height3 = from[2] + lift + sway[0] * Math.min(1, since * 2);
    const frame = standAt(at[0], at[1], height3);
    if (since >= 0)
      frame
        .multiply(temp.makeRotationX(-sway[2] * Math.min(1, since * 2) + settle(0.1, 17, 5)))
        .multiply(temp.makeRotationY(sway[1] * Math.min(1, since * 2) + settle(0.07, 15, 5)));
    frame.multiply(temp.makeRotationAxis(axis3, angle));
    if (spin) frame.multiply(temp.makeRotationZ(spin * progress));
    return {
      ...common,
      matrix: frame.multiply(rotation).multiply(scaling),
      at,
      height: height3,
      flying: progress < 1 || !lands,
    };
  };
