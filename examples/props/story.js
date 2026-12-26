// Things made by hand: a suitcase, two flags, a rope, a dashed route, a pen that signs a border and a treasure chest.
//   node render.js sheet examples/props --every 0.25
// A prop is a list of parts, each one with a shape and a material. Props are loaded in prepare() and placed at every
// frame in animate(), on the map, on a country (they move with it) or in the open sea.
import { Prop, Flag, Rope, box, cylinder, tube, sheet, place, textImage } from 'borderlore/props.js';
import { Signature } from 'borderlore/gestures.js';
import { afloat } from 'borderlore/moves.js';
import { clamp, ramp } from 'borderlore/base.js';

const ROME = [41.9, 12.5];
const LONDON = [51.5, -0.12];

function suitcase(label) {
  return new Prop([
    { shape: box(1, 0.34, 0.64, 0.07), material: 'leather' },
    // the straps, and their buckles
    ...[-0.28, 0.28].flatMap(x => [
      { shape: place(box(0.075, 0.365, 0.665, 0.02), { x, z: -0.012 }), material: 'leather', color: '#4a2917' },
      { shape: place(box(0.115, 0.03, 0.09, 0.012), { x, y: -0.186, z: 0.4 }), material: 'brass' },
    ]),
    {
      shape: tube(
        [
          [-0.16, 0, 0.6],
          [-0.15, 0, 0.72],
          [-0.08, 0, 0.765],
          [0.08, 0, 0.765],
          [0.15, 0, 0.72],
          [0.16, 0, 0.6],
        ],
        0.026,
      ),
      material: 'leather',
      color: '#3b2012',
    },
    {
      shape: place(sheet(0.34, 0.17), { y: -0.1735, z: 0.16 }),
      material: 'paper',
      image: textImage(label, { background: '#e9ddbd', ink: '#8c2a1e', size: 0.62 }),
    },
  ]);
}

// the parts called "lid" move together: chest.part('lid', { pivot, turn })
function chest() {
  const bands = [-0.46, 0, 0.46];
  return new Prop([
    { shape: box(1, 0.62, 0.42, 0.03), material: 'wood' },
    ...bands.map(x => ({ shape: place(box(0.075, 0.645, 0.435, 0.012), { x, z: -0.006 }), material: 'iron' })),
    { name: 'lid', shape: place(box(1.02, 0.64, 0.15, 0.03), { z: 0.42 }), material: 'wood' },
    ...bands.map(x => ({
      name: 'lid',
      shape: place(box(0.08, 0.665, 0.165, 0.012), { x, z: 0.415 }),
      material: 'iron',
    })),
    { name: 'lid', shape: place(box(0.13, 0.04, 0.16, 0.015), { y: -0.335, z: 0.36 }), material: 'brass' },
    // coins, scattered without a random number: every render has to be the same
    ...Array.from({ length: 26 }, (_, i) => ({
      shape: place(cylinder(0.075, 0.018, 0.005), {
        x: 0.4 * Math.sin(i * 2.4) * (0.3 + (0.7 * (i % 5)) / 4),
        y: 0.2 * Math.cos(i * 1.7),
        z: 0.405 + 0.012 * (i % 4),
        turn: i,
        lean: 0.35 * Math.sin(i * 3.1),
        roll: 0.35 * Math.cos(i * 2.3),
      }),
      material: 'brass',
    })),
  ]);
}

export default () => {
  const props = {};
  const signs = 2.2;
  const opens = 4.6;

  return {
    duration: 6.6,

    shots: [
      {
        name: 'journey',
        start: 0,
        world: 'eu',
        countries: ['IT', 'FR', 'GB'],
        light: { az: -80, el: 30 },
        camera: [
          [0, -0.35, -0.42, 0.1, 4.4, 38, -8],
          [signs, -0.35, -0.42, 0.1, 4.1, 37, -2],
        ],
        faces: {
          IT: [[0, 'happy', { look: [-0.6, 0.4] }]],
          FR: [[0, 'skeptical', { look: [0.5, -0.5] }]],
          GB: [[0, 'curious', { look: [0.5, -0.8] }]],
        },
        async prepare(scene) {
          props.french = scene.add(await new Flag('FR').load());
          props.british = scene.add(await new Flag('GB', { phase: 2 }).load());
          props.suitcase = scene.add(await suitcase('LONDON').load());
          props.rope = scene.add(await new Rope().load());
          props.route = scene.add(await new Rope({ radius: 0.01, color: '#f3efe2', twists: 0, dashes: 16 }).load());
        },
        animate(t, scene) {
          props.french.place(scene.onTop('FR', [47.4, -1.6]), 0.6, { turn: Math.PI, lean: -0.12 });
          props.british.place(scene.onTop('GB', [51.4, 0.6]), 0.9, { lean: 0.12 });
          props.suitcase.place(scene.onTop('IT', [41.2, 14.4]), 0.4, {
            turn: -0.25 + 0.05 * Math.sin(t * 9),
            lean: 0.06,
          });
          props.rope.stretch(scene.pointOn('IT', ROME), scene.pointOn('GB', LONDON), { lift: 0.3, tremble: 0.004 });
          props.route.stretch(scene.point(-1.75, -1.1, 0.02), scene.point(0.75, -1.5, 0.02), {
            lift: 0.05,
            amount: clamp(t / 1.6),
          });
        },
      },

      {
        name: 'signature',
        start: signs,
        world: 'eu',
        detach: ['FR'],
        countries: ['FR'],
        whipIn: [0, 2.6, 0],
        camera: [
          [signs, -0.62, -0.38, 0.1, 3.0, 40, -6],
          [opens, -0.62, -0.38, 0.1, 2.7, 39, 4],
        ],
        faces: {
          FR: [
            [0, 'curious', { look: [-0.7, 0.6] }],
            [signs + 1.0, 'surprised', { look: [0.6, 0.7] }, 0.2],
            [signs + 1.7, 'surprised', { look: [0.7, -0.6] }, 0.2],
          ],
        },
        async prepare(scene) {
          props.signature = scene.add(await new Signature().load());
        },
        animate(t, scene) {
          // from Brittany, clockwise, along nine tenths of the border
          props.signature.trace(t, scene, 'FR', {
            start: signs + 0.4,
            end: opens - 0.3,
            from: [-0.62, 0.3],
            direction: -1,
            amount: 0.9,
          });
        },
      },

      {
        name: 'treasure',
        start: opens,
        world: 'ocean',
        countries: ['IS'],
        move: { IS: afloat([0.1, 0.5], { tilt: 0.62, scale: 1.05 }) },
        whipIn: [3.4, 0, 0],
        light: { az: -80, el: 30 },
        camera: [
          [opens, 0, -0.1, 0.1, 5.4, 25, -6],
          [6.6, 0, -0.1, 0.1, 5.0, 24, 2],
        ],
        faces: {
          IS: [
            [0, 'curious', { look: [-0.6, -0.5] }],
            [opens + 0.75, 'surprised', { look: [-0.6, -0.5] }, 0.15],
            [opens + 1.4, 'happy', { look: [-0.4, -0.4] }, 0.2],
          ],
        },
        async prepare(scene) {
          props.chest = scene.add(await chest().load());
        },
        animate(t, scene) {
          const open = ramp(t, opens + 0.45, opens + 0.95);
          props.chest
            .place(scene.ground(-0.3, -1.15, -0.05), 0.95, {
              turn: 0.35,
              lean: 0.1 + 0.03 * Math.sin(t * 2),
              roll: 0.04 * Math.sin(t * 2.6),
            })
            .part('lid', { pivot: [0, 0.31, 0.42], turn: [-1.9 * open, 0, 0] });
        },
      },
    ],
  };
};
