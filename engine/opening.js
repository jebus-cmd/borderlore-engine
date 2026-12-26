// The opening: a ranking that is already running in the first frame, with first place hidden under a cloth.
// opening({...}) returns a shot ready to use: the question on top (you write it in captions.question), two to six
// countries with running numbers, first place covered on a rock.
// reveal({...}) returns the shot in which the cloth is pulled away and the winner jumps out.
// Everything can be overridden afterwards: { ...opening({...}), camera: [...] }.
import { THREE, vec3, standAt, clamp, ramp, arc, wobble, rad, mix, toMap } from './base.js';
import { StandingBoard } from './signs.js';
import { Cloth, Eyes, Podium } from './cloth.js';
import { afloat, combine, hop } from './moves.js';

// where the FACE of each country goes: x, y, size, and how wide it may be compared with half a frame. The ones at
// the back first, beside the covered winner, then the ones in front
const LAYOUTS = {
  1: [[0, -1.3, 1.05]],
  2: [
    [-0.66, -0.8, 0.98],
    [0.66, -0.8, 0.98],
  ],
  3: [
    [-0.66, 0.06, 0.98, 1.12],
    [0.62, -0.72, 1.0, 1.25],
    [-0.48, -1.84, 1.02, 1.55],
  ],
  4: [
    [-0.8, 0.02, 0.76],
    [0.8, 0.02, 0.76],
    [-0.58, -1.62, 0.8],
    [0.58, -1.62, 0.8],
  ],
  5: [
    [-0.86, 0.3, 0.62],
    [0.86, 0.3, 0.62],
    [-0.69, -0.84, 0.64],
    [0.69, -0.84, 0.64],
    [0, -1.98, 0.74],
  ],
  6: [
    [-0.88, 0.34, 0.6],
    [0.88, 0.34, 0.6],
    [-0.7, -0.84, 0.6],
    [0.7, -0.84, 0.6],
    [-0.55, -2.02, 0.6],
    [0.55, -2.02, 0.6],
  ],
};

// puts together a shot and one or more extras (islands, countries, moves, faces, props): merge({ name, start,
// camera... }, coveredWinner({...}))
export function merge(shot, ...extras) {
  const parts = [shot, ...extras].filter(Boolean);
  const all = k => parts.flatMap(part => part[k] ?? []);
  const out = Object.assign({}, ...parts);
  for (const k of ['islands', 'countries', 'shakes', 'wakes', 'hits', 'boards', 'fast', 'detach'])
    if (parts.some(part => part[k])) out[k] = all(k);
  for (const k of ['move', 'faces', 'splashes', 'blinks', 'signs'])
    if (parts.some(part => part[k])) out[k] = Object.assign({}, ...parts.map(part => part[k]));
  const prepares = parts.map(part => part.prepare).filter(Boolean);
  const animates = parts.map(part => part.animate).filter(Boolean);
  for (const k of ['spray', 'giantWave']) {
    const calls = parts.map(part => part[k]).filter(Boolean);
    if (calls.length)
      out[k] = (...a) => {
        for (const f of calls) f(...a);
      };
  }
  if (prepares.length)
    out.prepare = async (scene, shot) => {
      for (const f of prepares) await f(scene, shot);
    };
  if (animates.length)
    out.animate = (t, scene) => {
      for (const f of animates) f(t, scene);
    };
  return out;
}

// the covered first place. pulledAt: second in which the cloth is pulled away; winner: code of the country hiding
// under it (visible only once the cloth goes)
export function coveredWinner({
  x = 0,
  y = 1.5,
  size = 0.74,
  height = 0.42,
  podium = '1',
  color = [0.74, 0.7, 0.62],
  mark = '?',
  ink,
  rock,
  eyes = {},
  pulledAt = null,
  winner = null,
  faces,
  gaze,
  grow = 1.0,
  liveliness = 1,
} = {}) {
  const props = {};
  const baseFrame = () => standAt(x, y, podium === null ? 0 : height);
  const out = { islands: podium === null ? [] : [[x, y, size * 1.0]] };

  // the winner stands under the cloth, and when the cloth flies off it jumps up and grows
  if (winner) {
    const pulled = pulledAt ?? 1e9;
    out.countries = [winner];
    out.faces = {
      [winner]: faces ?? [
        [0, 'surprised'],
        [pulled + 0.4, 'happy', { look: [0, 0.05] }, 0.2],
        [pulled + 1.7, 'proud', {}, 0.25],
      ],
    };
    out.move = {
      [winner]: (t, scene) => {
        const box = scene.countries[winner].box;
        const w = box[2] - box[0];
        const h = box[3] - box[1];
        const small = size * Math.min(0.66 / w, 1.05 / h);
        const big = size * Math.min(2.15 / w, 1.95 / h) * grow;
        const u = clamp((t - pulled - 0.36) / 0.45);
        const k = u <= 0 ? 0 : u >= 1 ? 1 : 1 - Math.exp(-6 * u) * Math.cos(9 * u) * (1 - u);
        const scale = mix(small, big, k);
        const angle = 1.12;
        const jump = arc(t, pulled + 0.36, 0.4) * 0.36 * size;
        const quiver = wobble(t, pulled + 0.76, 0.16, 24, 7);
        return {
          at: [x - ((box[0] + box[2]) / 2) * scale, y + (u > 0 ? mix(0.12, -0.04, Math.min(1, u)) : 0.12) * size],
          height: (podium === null ? 0 : height) + 0.02 - box[1] * scale * Math.sin(angle) + jump,
          lean: [0.03 * Math.sin(t * 2.1), -angle + 0.03 * Math.sin(t * 1.7)],
          scale,
          scaleZ: 1 - quiver,
          scaleXY: 1 + quiver * 0.25,
          flying: true,
          eyeTilt: 18,
        };
      },
    };
  }
  out.prepare = async scene => {
    if (podium !== null)
      props.podium = scene.add(await new Podium({ height: height / size, mark: podium, rock }).load());
    props.cloth = scene.add(await new Cloth({ color, mark, ink }).load());
    if (eyes) props.eyes = scene.add(await new Eyes({ lid: color, ...eyes }).load());
  };
  out.animate = t => {
    const frame = baseFrame();
    const since = pulledAt === null ? -1 : t - pulledAt;
    const unrest = pulledAt === null ? 0 : ramp(t, pulledAt - 0.5, pulledAt - 0.05) * (since < 0 ? 1 : 0);
    const sway = [
      0.05 * liveliness * Math.sin(t * 1.9 * liveliness ** 0.7) + 0.06 * unrest * Math.sin(t * 34),
      0.02 * liveliness * Math.sin(t * 2.6 * liveliness ** 0.7 + 1),
    ];
    props.podium?.place(frame, size * 1.03);
    const fallTime = props.cloth.data.frames / props.cloth.data.fps;
    if (since > fallTime)
      frame.multiply(
        new THREE.Matrix4().makeTranslation((since - fallTime) * 3.2, (since - fallTime) * 2.4, (since - fallTime) * 5),
      );
    props.cloth.show(since < fallTime + 0.7);
    props.cloth.place(frame, size, t, { bend: sway, breath: 0.018 * liveliness * Math.sin(t * 3.4), pulled: since });
    if (props.eyes) {
      props.eyes.show(since < 0);
      if (since < 0) {
        const look = gaze?.(t) ?? [0.62 * Math.sin(t * 2.0 + 0.4), -0.38 + 0.1 * Math.sin(t * 3.1)];
        const blink = Math.max(arc(t % 2.7, 1.15, 0.17), 0);
        props.eyes.place(
          [-1, 1].map(side =>
            props.cloth.frameAt(side * 0.175, -0.315, 1.04).multiply(new THREE.Matrix4().makeRotationX(rad(78))),
          ),
          0.15,
          { look, close: blink, lidTop: 0.1, lidBottom: 0.1 },
        );
      }
    }
  };
  out.props = props;
  return out;
}

// hopStrength: how high the countries hop (1 = a little, 2.5 = a lot, with more spray)
// firstHop: second of a country's first hop (the biggest one first, so that the film already moves in the first
// frame)
// covered.liveliness: how much whoever stands under the cloth sways
// countries: [['FR', 10], ['US', 5, { faces, tilt, x, y, scale, boardWidth, until, cells }]...]
// cells: how many flaps each board has
// suffix: '%' (or 'M', 'B', '+'), prefix: '#', decimals: 1 = one decimal
// covered: like coveredWinner (null = nobody hidden)
export function opening({
  start = 0,
  end,
  countries,
  cells,
  prefix = '',
  suffix = '',
  decimals = 0,
  covered = {},
  camera,
  name = 'opening',
  whipOut = [0, -4.2, 0],
  tilt = 0.52,
  faces = {},
  beat = 0.46,
  hopStrength = 1,
  light = { az: -72, el: 31 },
  ...rest
}) {
  const duration = end - start;
  const entries = countries.map(([code, value, custom = {}], i) => {
    const spot = custom.spot ?? LAYOUTS[countries.length]?.[i];
    if (!spot && (custom.x === undefined || custom.y === undefined))
      throw new Error(`with ${countries.length} countries give x, y and scale to each one`);
    return {
      code,
      value,
      index: i,
      faceX: custom.x ?? spot[0],
      faceY: custom.y ?? spot[1],
      size: custom.scale ?? spot[2],
      room: spot?.[3],
      ...custom,
    };
  });

  // the country sizes itself: the face goes to its spot and the edges stay inside the frame
  const move = {};
  const autoFaces = {};
  const splashes = {};
  const boards = {};
  const create = (entry, scene) => {
    const country = scene.countries[entry.code];
    const box = country.box;
    const face = country.face;
    const centred = Math.abs(entry.faceX) < 0.2;
    const halfFrame = 1.4 + 0.185 * entry.faceY;
    const scale =
      entry.scale ??
      Math.min(
        entry.size,
        (entry.room
          ? entry.room * halfFrame
          : centred
            ? 1.75 * halfFrame
            : halfFrame - (entry.faceY > -0.3 ? 0.35 : 0.03)) /
          (box[2] - box[0]),
        (1.55 * Math.sqrt(entry.size / 0.78)) / (box[3] - box[1]),
      );
    const overflow = centred ? 0.1 * (box[2] - box[0]) * scale : 0;
    let x = entry.faceX - face[0] * scale;
    x += Math.max(0, -halfFrame - overflow - (x + box[0] * scale));
    x -= Math.max(0, x + box[2] * scale - halfFrame - overflow);
    if (entry.x !== undefined) x = entry.x - face[0] * scale;
    const angle = entry.tilt ?? tilt;
    const reach = Math.max(0.4, -box[1] * 0.92);
    const rise = Math.sin(angle) * (reach * scale + face[1] * scale - 0.5 * entry.size);
    entry.angle = angle;
    return combine(
      afloat([x, entry.faceY - face[1] * scale * Math.cos(angle) - rise * 1.7], {
        tilt: angle,
        scale,
        seed: entry.index * 2.3 + 1,
        turn: entry.turn ?? 0,
        length: reach,
      }),
      ...entry.hops.map(t => hop(t, (0.11 * scale + 0.02) * hopStrength, 0.28 + 0.06 * (hopStrength - 1))),
    );
  };
  entries.forEach((entry, i) => {
    entry.hops = [];
    for (let t = entry.firstHop ?? start + 0.18 + ((i * 0.37) % (beat * 2)); t < end - 0.45; t += beat * 2)
      entry.hops.push(t);
    move[entry.code] = (t, scene) => (entry.move ??= create(entry, scene))(t);
    splashes[entry.code] = entry.hops.map(t => [t + 0.28 + 0.06 * (hopStrength - 1), 0.42 * hopStrength ** 0.6]);
    const side = Math.sign(-entry.faceX) || 0.3;
    const towardsWinner = [0.55 * side, 0.45];
    autoFaces[entry.code] =
      entry.faces ??
      (i % 3 === 0
        ? [
            [start, 'proud', { look: towardsWinner }],
            [start + duration * 0.45, 'sly', { look: [0.2 * side, 0.05] }, 0.2],
          ]
        : i % 3 === 1
          ? [
              [start, 'skeptical', { look: [0.8 * side, -0.1] }],
              [start + duration * 0.5, 'offended', { look: towardsWinner }, 0.18],
            ]
          : [
              [start, 'happy', { look: [0.1, 0.1] }],
              [start + duration * 0.42, 'surprised', { look: towardsWinner }, 0.15],
            ]);
  });
  return merge(
    {
      name,
      start,
      world: 'ocean',
      countries: entries.map(entry => entry.code),
      move,
      splashes,
      faces: { ...autoFaces, ...faces },
      whipOut,
      light,
      eyeTilt: 40,
      aperture: 0.0036,
      camera: camera ?? [
        [start, 0, -0.25, 0.3, 7.5, 29.5, -3],
        [end, 0, -0.18, 0.28, 7.05, 28.5, 2],
      ],
      async prepare(scene) {
        for (const entry of entries)
          if (entry.value !== undefined && entry.value !== null) {
            const marks = {
              prefix: entry.prefix ?? prefix,
              suffix: entry.suffix ?? suffix,
              decimals: entry.decimals ?? decimals,
            };
            entry.cells =
              entry.cells ??
              cells ??
              Math.max(
                2,
                ...entries.map(
                  entry =>
                    (Number.isFinite(+entry.value) && entry.value !== ''
                      ? (+entry.value).toFixed(marks.decimals).replace('.', '')
                      : String(entry.value ?? '')
                    ).length +
                    marks.prefix.length +
                    marks.suffix.length,
                ),
              );
            boards[entry.code] = scene.add(
              await new StandingBoard(entry.cells, 70, marks).load(scene.digits, scene.plate),
            );
          }
      },
      animate(t, scene) {
        // the board is planted on the country, above the forehead, and hops with it; the number is already running
        // before the film starts
        for (const entry of entries) {
          const board = boards[entry.code];
          if (!board) continue;
          const country = scene.countries[entry.code];
          const x = entry.boardX ?? country.face[0];
          const y = entry.boardY ?? Math.min(country.box[3] - 0.05, country.face[1] + country.face[2] * 2.7);
          const value = +entry.value;
          const runEnd = entry.until ?? start + duration * 0.86;
          const headStart = clamp(1.3 / value, 0.3, 0.8);
          const runStart = start - (headStart / (1 - headStart)) * (runEnd - start);
          board.place(
            country.frameAt(x, y, country.top - 0.02),
            entry.boardWidth ?? (0.16 + 0.19 * entry.cells) * mix(0.8, 1, clamp((entry.faceY + 1.7) / 1.7)),
            { lean: entry.angle + 0.02, roll: 0.035 * Math.sin(t * 2.1 + entry.faceX * 5) + (entry.roll ?? 0) },
          );
          if (Number.isFinite(value))
            board.count(
              t,
              value,
              [6, 14, 24, 34, 40].slice(-entry.cells),
              since => clamp((since - runStart) / (runEnd - runStart)),
              runStart,
              runEnd,
            );
          else board.write(String(entry.value));
        }
      },
      ...rest,
    },
    covered && coveredWinner(covered),
  );
}

// the cloth goes away: at second "at" out jumps "who". The camera is closer; covered: as above (same colours as in
// the opening)
export function reveal({
  start,
  who,
  at,
  covered = {},
  camera,
  name = 'reveal',
  faces,
  light = { az: -72, el: 31 },
  ...rest
}) {
  const y = covered.y ?? 1.5;
  const height = covered.podium === null ? 0 : (covered.height ?? 0.42);
  return merge(
    {
      name,
      start,
      world: 'ocean',
      light,
      shakes: [[at + 0.76, 1]],
      camera: camera ?? [
        [start, 0, y - 0.3, height + 0.3, 4.5, 15, -4],
        [at, 0, y - 0.3, height + 0.32, 4.1, 14, 0],
        [at + 1.2, 0, y - 0.3, height + 0.42, 4.4, 13, 3],
        [at + 4, 0, y - 0.3, height + 0.42, 4.2, 13, 5],
      ],
      aperture: 0.0042,
      ...rest,
    },
    coveredWinner({ ...covered, pulledAt: at, winner: who, faces }),
  );
}
