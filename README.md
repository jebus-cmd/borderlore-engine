# BorderLore Engine

**Countries as living characters on a real satellite Earth.** You write one story file. The engine gives back a finished vertical film, rendered frame by frame with Three.js.

<p align="center">
  <img src="docs/images/iceland-wave.jpg" width="24%" alt="Iceland, painted with its flag, laughs as it surfs a giant wave">
  <img src="docs/images/coastline-opening.jpg" width="24%" alt="Great Britain, France and Italy float under running numbers, first place is hidden under a red cloth">
  <img src="docs/images/iceland-france.jpg" width="24%" alt="France, offended, says: Excuse me?!">
  <img src="docs/images/coastline-cover.jpg" width="24%" alt="A split-flap billboard reads NOT FRANCE while Italy and Great Britain laugh at France">
</p>

It was built for [BorderLore](https://www.youtube.com/@BorderLoreMap), a channel where the map has feelings. Every picture on this page comes out of the three examples in this repository.

- **The map is real.** Outlines, mountains, colours from the satellite and the distance from every shore, on a curved Earth.
- **The countries act.** They have eyes, lids, brows and a mouth that opens in their own ground. They talk, sulk, hop, get bumped and push the water around them.
- **The light is rendered, not faked.** Each frame of the film is the average of 64 complete renders. Motion blur, depth of field, soft shadows and sky light all come from there.
- **Time hangs from the voice.** A gesture is tied to a word, not to a second. Record a line again and the film re-times itself.
- **No dependencies.** It runs on Node, Chrome and ffmpeg. There are no npm packages to install and no scene editor to learn.

## Ten seconds, one file

<img src="docs/images/iceland.webp" align="right" width="270" alt="The whole Iceland example, animated">

This is all of [`examples/iceland/story.js`](examples/iceland/story.js): five shots, three characters, 165 lines.

One of those shots, complete:

```js
{
  name: 'france',
  start: protests,
  world: 'eu',
  // lifted off the map: there is sea in their place
  detach: ['IS', 'FR'],
  countries: ['IS', 'FR'],
  move: {
    IS: travel([], { from: BEACH, tilt: 0.12 }),
    FR: travel([], { seed: 1, tilt: 0.06 }),
  },
  // comes down exactly on the word "me"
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
```

<br clear="right">

## Try it

You need [Node](https://nodejs.org) 18 or newer, Chrome (or Chromium), and [ffmpeg](https://ffmpeg.org) for the films.

```sh
git clone https://github.com/jebus-cmd/borderlore-engine.git
cd borderlore-engine
node render.js sheet examples/iceland
```

That draws the whole film as small frames, one every half second, in `examples/iceland/out/sheet.jpg`. When you like what you see:

```sh
node render.js film examples/iceland       # examples/iceland/out/film.mp4
node render.js film examples/coastline     # a ranking, with first place hidden under a cloth
node render.js cover examples/coastline    # its thumbnail
node render.js sheet examples/props        # suitcase, flags, rope, a pen, a treasure chest
```

A graphics card makes all the difference. Measured on an RTX 3080:

| | Time |
| --- | --- |
| Contact sheet of a ten-second film | 9 seconds |
| The same film, 1080 × 1920, 30 fps, 64 passes per frame | a little over 2 minutes |
| Cover, 2160 × 3840 | 6 seconds |

Without a graphics card it still works, slowly: the same contact sheet takes a few minutes on four CPU cores. The option `--draft` makes it lighter.

## Commands

`node render.js <command> [story folder]`, and everything lands in the `out` folder next to the story.

| Command | What you get |
| --- | --- |
| `check` | Finds captions and boards that cover a face, speakers out of frame or too small. Proposes how far to move each caption. Takes seconds |
| `sheet` | The film as a page of small frames. `sheet 2 5` draws only that piece |
| `stills` | Full frames at the seconds you ask for: `stills 0.5 3.2 7` |
| `preview` | The film small and quick, to judge how it moves |
| `film` | The film, one file per shot and then joined. `film france` redoes only that shot |
| `cover` | The thumbnail |
| `cues` | The second of every splash, jump, cut and running number, as JSON, for whoever does the sound |
| `join` | Lays the finished sound under the film: `join sound.wav` |

`node render.js --help` lists the options: passes, size, variants, draft mode, resume.

## What it can do

<img src="docs/images/coastline.webp" align="right" width="270" alt="The whole coastline example, animated: three countries under running numbers, the cloth flies off, Norway wins">

**Characters.** Fifteen expressions that blend into each other, with gaze, blinks and pupils on top. Mouths follow the recording or, without it, the timing of the words. Bodies are soft: they lag behind a movement, squash when they land and bob when they stop. A country can change flag, break into pieces, bite a neighbour or carry a piece away.

**The Earth.** A sea that answers: every country pushes the water, leaves a wake and lifts a splash when it lands. Foam on the shores, clouds with volume, the thin line of the atmosphere, and one giant wave to surf.

**Ready-made scenes.** A ranking that is already running in the first frame, the cloth that flies off first place, and the cover.

**Things.** Split-flap boards, enamel road signs, flags in the wind, ropes and dashed routes, a pen that signs a border, crumbs. Any other object is a list of shapes and materials: wood, brass, leather, marble, ice and a dozen more.

**Camera.** Whip pans, a hand that trembles a little, shakes on impact, focus on whoever is speaking.

<br clear="right"><br>

<p align="center">
  <img src="docs/images/coastline-reveal.jpg" width="24%" alt="Norway stands on a rock with a board that reads 83281 km of coast">
  <img src="docs/images/coastline-norway.jpg" width="24%" alt="Norway, proud, says that every fjord counts">
  <img src="docs/images/props-pen.jpg" width="24%" alt="A fountain pen signs along the border of France">
  <img src="docs/images/props-chest.jpg" width="24%" alt="Iceland looks into a treasure chest full of coins">
</p>

## Your first story

Two files. `my-story/data/timing.json` says when each word is spoken:

```json
{
  "a1": {
    "start": 0.9, "end": 2.1, "who": "IT",
    "words": [
      ["Best", 0.9, 1.15], ["seat", 1.15, 1.5],
      ["in", 1.5, 1.6], ["the", 1.6, 1.7], ["house", 1.7, 2.1]
    ]
  }
}
```

`my-story/story.js` says what happens:

```js
import { travel } from 'borderlore/moves.js';

export default {
  duration: 3,
  lines: { a1: 'Best seat|in the house.' },

  shots: [
    {
      name: 'italy',
      start: 0,
      world: 'eu',
      detach: ['IT'],
      countries: ['IT'],
      move: { IT: travel([]) },
      jumps: { IT: [[1.5, 0.12]] },
      // second, point looked at (x, y, z), distance, degrees above the horizon, degrees to the side
      camera: [
        [0, 0.1, -0.85, 0.08, 4.2, 39, -10],
        [3, 0.1, -0.85, 0.08, 3.5, 38, 6],
      ],
      faces: {
        IT: [[0, 'calm'], [0.8, 'proud', { look: [0.4, 0.1] }, 0.2], [2.2, 'wink', {}, 0.1]],
      },
    },
  ],
};
```

```sh
node render.js check my-story
node render.js sheet my-story --every 0.25
```

Everything a story can contain is in **[docs/story.md](docs/story.md)**.

## How it works

1. `render.js` starts a small local server and a headless Chrome, and hands it the story.
2. The scene is a pure function of time. Any instant can be asked for, in any order, and it always comes out the same.
3. For every frame the engine asks for 64 slightly different instants, each one with its own point on the lens, point on the sun and direction of the sky, and averages them.
4. The raw frames go straight into ffmpeg.

The sea, the soft bodies, the mouth that opens in the terrain and the rest are explained in **[docs/how-it-works.md](docs/how-it-works.md)**.

## What is in the box

| Folder | Contents |
| --- | --- |
| [`engine/`](engine) | The engine: plain JavaScript modules and shaders, about 9,400 lines, and a copy of Three.js |
| [`examples/`](examples) | Three stories to read and to take apart |
| [`data/`](data) | Iceland, Norway, Great Britain, France and Italy, their flags, a map centred on Europe, fonts and textures |
| [`docs/`](docs) | How to write a story, how the picture is made, the format of the data |

These five countries are enough for the examples and to try things out. The rest of BorderLore's library, every country and a map for each part of the world, weighs about a gigabyte and is not here. The format is open and described in **[docs/data.md](docs/data.md)**.

The engine makes pictures only. Voice, music and effects are up to you: `cues` tells you where they go and `join` puts them under the film.

**Tested on** Windows 11 with Chrome and an RTX 3080, and on Linux with software rendering. It has not been tried on a Mac or on Linux with a graphics card.

## Licence

The engine is under the [PolyForm Noncommercial License 1.0.0](LICENSE.md): read it, run it, change it, learn from it and share it, for anything that is not commercial. For commercial use, open an issue and ask.

The BorderLore name and logo are not part of the licence. The little red plate on the boards is one of them: if you publish something of yours, replace `data/common/plate.png`.

Three.js, the fonts, the flags and the map data belong to their authors and keep their own licences: they are all listed in [THIRD_PARTY.md](THIRD_PARTY.md). The numbers in the coastline example come from the CIA World Factbook.
