// A complete little film: ten seconds, one map, three characters, nobody's voice.
//   node render.js sheet examples/iceland        a contact sheet of the whole film
//   node render.js film examples/iceland         the film: examples/iceland/out/film.mp4
// The seconds come from the words in data/timing.json: move a word there and everything here moves with it.
import { travel, bumped, combine, shake } from 'borderlore/moves.js';
import { merge } from 'borderlore/opening.js';
import { surf } from 'borderlore/effects.js';

const BEACH = [-1.4, -0.34];

export default voice => {
  const leaves = voice.start('n1') - 0.12;
  const launch = voice.word('n1', 'wave') + 0.1;
  const lands = voice.start('i1') - 0.7;
  const rests = voice.start('i1') - 0.15;
  const protests = voice.start('f1') - 0.12;
  const asks = voice.start('i2') - 0.12;

  // from its place in the Atlantic down to the Bay of Biscay, passing west of Ireland
  const ride = surf('IS', {
    start: launch,
    end: lands,
    hop: launch + 1.5,
    path: scene => {
      const home = scene.home('IS').at;
      return [home, [home[0] - 0.9, home[1] - 0.75], [-2.45, 0.05], BEACH];
    },
  });

  return {
    duration: 10,

    voices: { i1: 'IS', f1: 'FR', i2: 'IS' },
    lines: { n1: 'So it caught|a wave.', i1: 'Much better.', f1: 'Excuse me?!', i2: 'Got a towel?' },
    captions: { question: { rows: ['Iceland was tired', 'of the cold.'], end: leaves } },

    shots: [
      {
        name: 'home',
        start: 0,
        world: 'eu',
        detach: ['IS'],
        countries: ['IS'],
        move: { IS: combine(travel([], { tilt: 0.12 }), shake(0.1, 1.3, 0.0035)) },
        jumps: { IS: [[1.55, 0.13]] },
        camera: [
          [0, -1.33, 1.85, 0.05, 1.75, 31, -12],
          [leaves, -1.33, 1.88, 0.05, 1.5, 30, -4],
        ],
        faces: {
          IS: [
            [0, 'sad', { look: [0.1, -0.1] }],
            [1.35, 'squeeze', {}, 0.12],
            [1.72, 'skeptical', { look: [-0.2, -0.7] }, 0.16],
          ],
        },
      },

      merge(
        {
          name: 'surf',
          start: leaves,
          world: 'eu',
          detach: ['IS', 'GB', 'FR'],
          countries: ['IS', 'GB', 'FR'],
          whipIn: [0, 2.4, 0],
          move: {
            GB: travel([], { seed: 3 }),
            FR: bumped(lands, [0.07, -0.03], { returns: [lands + 0.35, lands + 0.75, 1] }),
          },
          camera: (t, scene) => {
            const at = ride.pathAt(t, scene).at;
            const row = scene.curve(t, [
              [leaves, 0.03, -0.03, 0.1, 1.8, 33, -10],
              [launch, 0.03, -0.03, 0.1, 1.85, 31, -8],
              [launch + 0.7, 0.08, -0.05, 0.14, 2.25, 25, -6],
              [launch + 1.7, 0.12, -0.05, 0.14, 2.45, 24, 6],
              [lands - 0.6, 0.28, -0.02, 0.12, 2.95, 27, 0],
              [lands + 0.3, 0.36, 0.02, 0.08, 2.9, 33, -5],
            ]);
            return [at[0] + row[0], at[1] + row[1], ...row.slice(2)];
          },
          shakes: [[lands, 0.8]],
          faces: {
            IS: [
              [0, 'sly', { look: [0.2, -0.5] }],
              [launch - 0.05, 'surprised', { look: [0, -0.5] }, 0.1],
              [launch + 0.6, 'laugh', {}, 0.2],
            ],
            GB: [
              [0, 'curious', { look: [-0.8, 0.5] }],
              [launch + 1.3, 'offended', { look: [-0.9, -0.1] }, 0.2],
            ],
            FR: [
              [0, 'calm', { look: [-0.3, 0.2] }],
              [lands - 1.0, 'surprised', { look: [-0.9, 0.5] }, 0.15],
              [lands - 0.1, 'squeeze', {}, 0.08],
              [lands + 0.3, 'angry', { look: [-0.9, 0.1] }, 0.12],
            ],
          },
        },
        ride,
      ),

      {
        name: 'beach',
        start: rests,
        world: 'eu',
        detach: ['IS', 'FR'],
        countries: ['IS', 'FR'],
        move: { IS: travel([], { from: BEACH, tilt: 0.12 }), FR: travel([], { seed: 1 }) },
        camera: [
          [rests, -1.3, -0.42, 0.06, 1.75, 36, -10],
          [protests, -1.31, -0.4, 0.06, 1.5, 35, -3],
        ],
        faces: {
          IS: [
            [0, 'happy', { look: [0, 0.1] }],
            [voice.word('i1', 'better'), 'proud', {}, 0.12],
          ],
          FR: [[0, 'offended', { look: [-0.9, -0.1] }]],
        },
      },

      {
        name: 'france',
        start: protests,
        world: 'eu',
        detach: ['IS', 'FR'],
        countries: ['IS', 'FR'],
        move: { IS: travel([], { from: BEACH, tilt: 0.12 }), FR: travel([], { seed: 1, tilt: 0.06 }) },
        jumps: { FR: [[voice.word('f1', 'me'), 0.1]] },
        camera: [
          [protests, -0.76, -0.42, 0.08, 2.5, 37, 8],
          [asks, -0.72, -0.4, 0.08, 2.2, 36, 3],
        ],
        faces: {
          IS: [[0, 'curious', { look: [0.9, 0.1] }]],
          FR: [[0, 'angry', { look: [-0.7, -0.1] }]],
        },
      },

      {
        name: 'towel',
        start: asks,
        world: 'eu',
        detach: ['IS', 'FR'],
        countries: ['IS', 'FR'],
        move: { IS: travel([], { from: BEACH, tilt: 0.12 }), FR: travel([], { seed: 1, tilt: 0.06 }) },
        jumps: { IS: [[voice.word('i2', 'towel'), 0.08]] },
        camera: [
          [asks, -0.93, -0.42, 0.06, 3.1, 38, -8],
          [10, -0.95, -0.42, 0.06, 2.85, 37, -3],
        ],
        faces: {
          IS: [[0, 'sly', { look: [0.8, 0] }]],
          FR: [
            [0, 'offended', { look: [-0.9, 0] }],
            [voice.word('i2', 'towel') + 0.15, 'surprised', { look: [-0.9, 0] }, 0.12],
          ],
        },
      },
    ],
  };
};
