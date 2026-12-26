// A ranking: the numbers are already running in the first frame, first place is hidden under a cloth, and then the
// cloth goes. It also has a cover.
//   node render.js film examples/coastline       the film: examples/coastline/out/film.mp4
//   node render.js cover examples/coastline      the thumbnail: examples/coastline/out/cover.jpg
// Coastlines in kilometres from the CIA World Factbook; Norway's includes its islands.
import { opening, reveal } from 'borderlore/opening.js';
import { cover } from 'borderlore/cover.js';
import { travel } from 'borderlore/moves.js';

// the same cloth in the opening, in the reveal and on the cover
const covered = { color: [0.62, 0.05, 0.03], ink: [0.96, 0.9, 0.78], liveliness: 1.6 };

export default voice => {
  const pulled = voice.start('a1') - 0.75;
  const uncovers = pulled - 0.5;
  const explains = voice.start('b1') - 0.12;
  const objects = voice.start('c1') - 0.12;

  return {
    duration: 10,

    voices: { a1: 'NO', b1: 'NO', c1: 'GB' },
    lines: { a1: 'Me!', b1: 'Every fjord|counts.', c1: "That's cheating!" },
    captions: { question: { rows: ['Who has the', 'longest coast?'], end: uncovers } },

    cover: cover({ not: 'FRANCE', front: 'FR', laughing: ['IT', 'GB'], covered }),

    shots: [
      opening({
        start: 0,
        end: uncovers,
        countries: [
          ['GB', 12429],
          ['FR', 4853],
          ['IT', 7600, { spot: [-0.62, -1.42, 0.95, 1.55] }],
        ],
        hopStrength: 2,
        covered,
        camera: [
          [0, 0, -0.26, 0.34, 7.8, 30, -4],
          [uncovers, 0, -0.2, 0.32, 7.3, 29, 3],
        ],
      }),

      reveal({
        start: uncovers,
        at: pulled,
        who: 'NO',
        // Norway is long: bigger than usual, so that the face stays large, and the camera makes room for the tail
        covered: { ...covered, grow: 1.5 },
        camera: [
          [uncovers, 0, 1.2, 0.72, 4.5, 15, -4],
          [pulled, 0, 1.2, 0.74, 4.1, 14, 0],
          [pulled + 1, -0.12, 1.2, 1.2, 4.5, 13, 3],
          [explains, -0.12, 1.2, 1.2, 4.2, 13, 7],
        ],
        whipIn: [0, 4.2, 0],
        boards: [
          {
            start: pulled + 0.55,
            end: explains - 0.05,
            value: 83281,
            cells: 5,
            run: [pulled + 0.65, pulled + 1.7],
            under: ['km of coast', 'islands included'],
          },
        ],
      }),

      {
        name: 'fjords',
        start: explains,
        world: 'eu',
        detach: ['NO', 'GB'],
        countries: ['NO', 'GB'],
        whipOut: [-3, -1, 0],
        move: { NO: travel([], { seed: 1 }), GB: travel([], { seed: 4 }) },
        jumps: { NO: [[voice.word('b1', 'counts'), 0.12]] },
        camera: [
          [explains, 0.0, 1.22, 0.08, 3.2, 39, -9],
          [objects, 0.0, 1.2, 0.08, 2.8, 38, 3],
        ],
        faces: {
          NO: [
            [0, 'sly'],
            [voice.word('b1', 'counts') - 0.1, 'proud', {}, 0.14],
          ],
          GB: [[0, 'offended', { look: [0.8, 0.5] }]],
        },
      },

      {
        name: 'cheating',
        start: objects,
        world: 'eu',
        detach: ['NO', 'GB'],
        countries: ['NO', 'GB'],
        whipIn: [-3, -1, 0],
        move: { NO: travel([], { seed: 1 }), GB: travel([], { seed: 4 }) },
        jumps: { GB: [[voice.word('c1', 'cheating') + 0.1, 0.14]] },
        camera: [
          [objects, -0.62, 0.66, 0.08, 3.1, 38, -10],
          [10, -0.62, 0.68, 0.08, 2.8, 37, -4],
        ],
        faces: {
          GB: [[0, 'angry', { look: [0.6, 0.3] }]],
          NO: [[0, 'laugh', { look: [-0.6, -0.4] }]],
        },
      },
    ],
  };
};
