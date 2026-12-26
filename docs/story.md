# Writing a story

A story is a folder with a `story.js` in it. Everything else is optional.

```
my-story/
  story.js            what happens
  data/timing.json    when each word is spoken
  data/lips.json      how far the mouths open, if you have measured the recording
  data/...            your own pictures, or countries that win over the ones in the shared data folder
  out/                what the engine writes
```

`story.js` exports an object, or a function that receives the voice and returns that object. The three folders in [`examples/`](../examples) are complete stories: reading them is the quickest way in.

- [The voice](#the-voice)
- [The story](#the-story)
- [Captions](#captions)
- [Shots](#shots)
- [Space and camera](#space-and-camera)
- [Faces](#faces)
- [Moves](#moves)
- [Water, clouds, light](#water-clouds-light)
- [Boards and signs](#boards-and-signs)
- [Ready-made scenes](#ready-made-scenes)
- [Props and gestures](#props-and-gestures)
- [What the scene can tell you](#what-the-scene-can-tell-you)
- [Two versions of the same film](#two-versions-of-the-same-film)

## The voice

`data/timing.json` has one entry per line, with the second at which each word starts and ends:

```json
{
  "i1": { "start": 7.0, "end": 7.9, "who": "IS", "words": [["Much", 7.0, 7.3], ["better", 7.3, 7.9]] },
  "total": 10
}
```

`who` is the code of the country that speaks. Leave it out, or write `"N"`, for a narrator nobody sees. Any tool that aligns words to a recording gives you these numbers.

A story written as a function receives the timing with a few helpers, so that nothing has to be written in seconds:

```js
export default voice => {
  const protests = voice.start('f1') - 0.12;        // a little before the line begins
  const hit = voice.word('f1', 'me');               // the start of a word
  const third = voice.word('i2', 2);                // or by its position, from zero
  const ask = voice.word('i2', 'subscribe|follow'); // whichever of the two is there
  return { duration: voice.total, shots: [/* ... */] };
};
```

Without `lips.json` the mouth moves with the words. With it, it follows the sound: one entry per line, sampled at a fixed step.

```json
{ "i1": { "start": 7.0, "step": 0.02, "open": [0, 0.2, 0.6], "round": [0, 0, 0.1], "wide": [0, 0.1, 0.2] } }
```

`open` is how loud the voice is (0 to 1), `round` how much it sounds like an "o", `wide` how much like an "e".

## The story

| Field | What it is |
| --- | --- |
| `duration` | Seconds. Left out, the film lasts as long as the voice |
| `shots` | The list of [shots](#shots). The first one starts at 0, each one ends where the next begins |
| `lines` | What is written on screen, line by line: `{ i1: 'Much better.' }` |
| `voices` | Who speaks each line, if `timing.json` does not say it: `{ i1: 'IS' }` |
| `captions` | The question at the top and other text. See [Captions](#captions) |
| `cover` | A shot for the thumbnail, usually made with `cover({...})` |
| `countries` | Changes to a country for the whole film: `{ FR: { browType: 'bushy', lipSize: 1.1 } }` |
| `signs` | Road signs used by the shots: `{ home: { front: 'ICELAND', back: ['WELCOME TO', 'FRANCE'] } }` |
| `faces`, `blinks` | Faces for shots that do not set their own |
| `light`, `clouds` | See [Water, clouds, light](#water-clouds-light) |
| `emphasis` | How much the body of whoever speaks moves with the voice. 1.8 by default, 0 = still |
| `ripples` | 1 = when somebody lands from a jump the neighbours bob on the wave. Off by default |
| `mouthStrength` | `{ FR: 1.2 }`: how wide a mouth opens |
| `renderOptions` | `{ exposure, grade }`: brightness and colour of the whole film |
| `variants` | See [Two versions of the same film](#two-versions-of-the-same-film) |

What you can change on a country: `eyeScale: [left, right]`, `browType` (`bushy`, `thick`, `thin`, `straight`, `arched`), `browColor`, `lidColor`, `irisColor`, `lipColor`, `lipSize`, `lid`, `face: [x, y, eye radius, half the distance between the eyes, half the width of the mouth]`, `forest` (0 to 1), `skin` (another picture), `like: 'XX'` (the body of another file).

## Captions

Lines appear word by word as they are spoken. Three things to know when writing them:

- `|` splits a line into screens: `'Every fjord|counts.'`
- `{n}` says that a written word stands for `n` spoken ones: `'I came|900{2} miles!'`
- the engine warns you when the words written and the words spoken do not match.

```js
captions: {
  // large, at the top, while the opening runs
  question: { rows: ['Who has the', 'longest coast?'], end: 2.7 },
  // points downwards, for a whole line or for one of its screens. "check" proposes these numbers
  nudge: { b1: 50, 'b1|2': 80 },
  // a stronger halo where the background is bright
  shadow: { b1: 1.8 },
  // any other text, in points of a 1080 x 1920 page
  free: [{ start: 3, end: 5, text: 'Two years later', y: 300, size: 64 }],
  // keeps a line on screen until this second
  ends: { c1: 9.4 },
}
```

## Shots

| Field | What it is |
| --- | --- |
| `name`, `start` | The name is used on the command line: `node render.js film my-story surf` |
| `world` | A map from `data/worlds`, such as `'eu'`, or `'ocean'`, the open sea. The sea is the default |
| `countries` | Codes of who is in the shot |
| `detach` | Those lifted off the map. In their place there is water, with a coast of its own |
| `islands` | Shallows in the open sea: `[[x, y, radius]]` |
| `move` | `{ IS: move }`. See [Moves](#moves). Without one, a country stays where it is on the map |
| `jumps` | `{ IS: [[second, height, strength]] }`: it lands exactly at that second. 0.06 is a start, 0.15 a jump, 0.28 a stamp of the feet. From 0.12 up the camera shakes too |
| `faces`, `blinks` | See [Faces](#faces). Blinks happen by themselves, or at the seconds you give |
| `camera` | See [Space and camera](#space-and-camera) |
| `whipIn`, `whipOut` | `[x, y, distance]`: the camera arrives from there, or leaves that way, in a blur |
| `shakes` | `[[second, strength]]` |
| `fast` | `[[start, end]]`: seconds with very quick movement, drawn with more passes |
| `splashes` | `{ IS: [second or [second, strength]] }`. `hops()` and `jumps` make their own |
| `wakes` | `[[code, start, end, strength]]`: spray at the bow of whoever is running |
| `shocks` | `[[code, second, height]]`: more waves for `ripples`, where something heavy lands |
| `lag` | `{ IS: { dir: [x, y], seconds } }`: which way, and how much, a soft body trails behind |
| `like` | `{ NO: 'NO_pieces' }`: another body for the same character, only in this shot |
| `boards`, `signs` | See [Boards and signs](#boards-and-signs) |
| `light`, `clouds`, `clearSky` | See [Water, clouds, light](#water-clouds-light) |
| `prepare(scene)`, `animate(t, scene)` | For props: the first loads them, the second places them at every instant |
| `cues` | `[[second, 'what', { who }]]`: extra lines for the `cues` command |

`merge(shot, extra, extra...)`, from `borderlore/opening.js`, joins a shot with ready-made pieces, such as a giant wave. Lists are added up, moves and faces are put together.

## Space and camera

One unit is 1,000 km. On a map, `x` goes east and `y` goes north from its centre, following the curve of the Earth, and `z` is the height above the sea. In the open sea you decide where things are, and a country with `scale: 1` is about one unit across whatever its real size.

A camera is a list of keyframes, joined by a smooth curve that never overshoots:

```js
camera: [
  // second, point looked at x, y, z, distance, degrees above the horizon, degrees to the side, field of view
  [0, -1.33, 1.85, 0.05, 1.75, 31, -12],
  [3, -1.33, 1.88, 0.05, 1.5, 30, -4],
],
```

The field of view is optional (39.6 degrees). To follow somebody, write a function and use the same curve inside:

```js
camera: (t, scene) => {
  const [x, y] = ride.pathAt(t, scene).at;
  const row = scene.curve(t, [[2, 0, 0, 0.1, 1.8, 33, -10], [5, 0.3, 0, 0.1, 2.9, 27, 0]]);
  return [x + row[0], y + row[1], ...row.slice(2)];
},
```

`handheld` is how much the hand trembles (1 by default, 0 = tripod), `aperture` how blurred the background is (0.0052), `focus: (t, scene) => [x, y, z]` a point to keep sharp when it is not the one being looked at.

**On screen**, keep faces between 260 and 1,560 points from the top: above there are boards and questions, below there are captions, and then the buttons of the phone. `check` measures it for you.

## Faces

A list of `[second, expression, changes, seconds the change takes]`:

```js
faces: {
  FR: [
    [0, 'calm', { look: [-0.3, 0.2] }],
    [4.6, 'surprised', { look: [-0.9, 0.5] }, 0.15],
    [5.9, 'angry', { look: [-0.9, 0.1] }, 0.12],
  ],
},
```

Expressions: `calm`, `happy`, `laugh`, `proud`, `sly`, `surprised`, `scared`, `angry`, `offended`, `sad`, `skeptical`, `tired`, `curious`, `wink`, `squeeze`.

Changes: `look: [right, up]`, `lidTop`, `lidBottom` (0 = open), `brows: [raised, angry]`, `browL`, `browR`, `lidTilt`, `smile`, `open`, `round`, `skew`, `mouthWidth`, `pupil`, `eyeSize`, `winkL`, `winkR`, `close`. An expression can also be just an object of changes.

Give the expression to the listener too: a scene comes alive when whoever is silent reacts.

## Moves

From `borderlore/moves.js`. A move is a function of time that returns `{ at: [x, y], height, lean, turn, roll, scale, scaleXY, scaleZ }`, so you can write your own.

| Move | What it does |
| --- | --- |
| `travel([[leaves, arrives, where, impact]...], { scale, tilt, from, seed })` | On a map: from home to other places and back. `where` is `'home'`, `[x, y]` or `scene => [x, y]`. `travel([])` just floats at home |
| `bumped(second, [dx, dy], { strength, returns, angry })` | It gets hit, jumps, ends up a little further and shakes |
| `afloat([x, y], { tilt, scale, turn, seed })` | In the open sea: it bobs. `tilt` makes it rear up towards the camera |
| `hops({ touches, spots, heights, scale })` | It hops from spot to spot and splashes at every touch |
| `slide({ points, start, end, impact })` | It slides on the water through some points |

`combine(move, extra, extra...)` adds small things on top: `hop(second, height)`, `push(second, dx, dy)`, `grow(start, end, from, to)`, `shake(start, end, amount)`, `lunge(second, [dx, dy])`.

Countries that come apart need a file for each piece (see [data.md](data.md)):

```js
move: {
  // the piece moves with Norway until second 4, then it flies off, turns over and lands in the sea
  NO_1: attached('NO', { until: 4, then: tornOff({ toward: [0.9, -0.2], height: 0.8, flips: 0.5 }) }),
  // or Great Britain bites it off
  NO_2: attached('NO', { until: 6, then: eaten('GB') }),
},
```

`surf(code, { start, end, path, height, hop })`, from `borderlore/effects.js`, returns a whole piece of shot, wave included, to be joined with `merge`. The Iceland example uses it.

## Water, clouds, light

The water needs no instructions: countries push it, and splashes and foam follow. If you want to change it: `water: [x, y, side]` is the square of sea that moves (`false` = countries leave it alone), `waterPush: t => [strength, foam]`, `hits: [{ t, duration, x, y, radius, force, foam }]`, `preroll` = seconds of water computed before the shot begins.

Clouds stay low and never pass in front of a country. `clouds: { bottom, top, scale, density, base }` changes them, `clearSky: [[x, y, radius]]` opens a hole.

`light: { az, el, radius, color, sky, bounce, air }`: `az` is the side the sun comes from (degrees, -106 by default), `el` its height (28), `radius` its size, and so how soft the shadows are, `sky` how bright the sky is, `air` how much haze there is.

## Boards and signs

A split-flap board, fixed to the screen, that really counts from one number to another:

```js
boards: [
  {
    start: 4.2, end: 7,
    value: 83281, cells: 5,
    run: [4.3, 5.4],                             // the seconds in which the number climbs
    under: ['km of coast', 'islands included'],  // two lines of text below it
  },
],
```

Also `prefix: '#'`, `suffix: '%'` (or `M`, `B`, `+`), `decimals: 1`, `countFrom`, `x`, `y`, `scale`.

Road signs are declared in the story and planted in a shot. They can jump from one place to another, turning in the air:

```js
signs: { home: { front: 'ICELAND', back: 'FRANCE' } },                   // in the story
signs: {                                                                 // in the shot
  home: {
    width: 0.5,
    stops: [
      { on: 'IS', at: [64.1, -21.9] },
      { start: 3, end: 3.8, on: 'FR', at: [47.2, -1.5], turns: 1 },      // an odd number of half turns shows the back
    ],
  },
},
```

A stop can be `on` a country, at a latitude and longitude, at a `place: [lat, lon]` of the map, or at a `point: [x, y]`.

## Ready-made scenes

<p align="center">
  <img src="images/coastline-opening.jpg" width="30%" alt="An opening: three countries under running numbers, first place under a cloth">
  <img src="images/coastline-reveal.jpg" width="30%" alt="A reveal: the winner on the rock, with its number on a board">
  <img src="images/coastline-cover.jpg" width="30%" alt="A cover: the billboard says who did not win">
</p>

From `borderlore/opening.js` and `borderlore/cover.js`. They return a shot: use it as it is, or spread it and change what you like.

```js
opening({
  start: 0, end: 3,
  countries: [['GB', 12429], ['FR', 4853], ['IT', 7600]],  // two to six; add { x, y, scale, faces } to place one by hand
  hopStrength: 2,
  covered: { color: [0.62, 0.05, 0.03], mark: '?', podium: '1' },
}),
reveal({ start: 3, at: 3.5, who: 'NO', covered }),         // the cloth flies off at second 3.5

cover: cover({ not: 'FRANCE', front: 'FR', laughing: ['IT', 'GB'], covered }),
```

The numbers of an opening are already running in the first frame. `prefix`, `suffix` and `decimals` work as on a board, and `covered: null` leaves nobody hidden. The cover keeps everything inside the middle 1,440 points, because every platform crops the top and the bottom its own way.

## Props and gestures

<p align="center">
  <img src="images/props-journey.jpg" width="30%" alt="Two flags, a rope from Rome to London, a suitcase on Italy and a dashed route on the sea">
  <img src="images/props-pen.jpg" width="30%" alt="A pen signs along the border of France">
  <img src="images/props-chest.jpg" width="30%" alt="A treasure chest full of coins">
</p>

From `borderlore/props.js`. A prop is a list of parts, each with a shape and a material:

```js
async prepare(scene) {
  props.trunk = scene.add(await new Prop([
    { shape: box(1, 0.36, 0.66, 0.07), material: 'leather' },
    { name: 'handle', shape: tube([[-0.14, 0, 0.66], [0, 0, 0.78], [0.14, 0, 0.66]], 0.022), material: 'brass' },
  ]).load());
},
animate(t, scene) {
  props.trunk.place(scene.onTop('IT', [41.2, 14.4]), 0.4, { turn: 0.3 }); // it moves with Italy
},
```

- **Shapes:** `box`, `cylinder`, `ball`, `tube`, `lathe`, `sheet`, `slab`, `upright`, moved with `place(shape, { x, y, z, turn, lean, roll })`.
- **Materials:** `wood`, `darkwood`, `iron`, `brass`, `rust`, `stone`, `marble`, `brick`, `earth`, `paper`, `cardboard`, `leather`, `cloth`, `rubber`, `enamel`, `paint`, `ice`, `bone`, each with its own `color` if you like.
- **Pictures:** `image: 'name.jpg'` from the data folder, or `image: textImage('LONDON', { ink, background })`.
- **Moving parts:** `trunk.part('handle', { pivot, turn, shift, scale })`.
- `new Flag('FR')` is a flag that waves on its pole. `new Rope().stretch(A, B, { lift, amount })` is a rope between two points, and with `dashes` a route on the map.

From `borderlore/gestures.js`: `new Signature()` is a pen that signs along a border and leaves its ink there, `new Crumbs(18)` the crumbs that fly from a bite. The props example uses most of these.

## What the scene can tell you

Inside `prepare`, `animate`, `camera` and moves:

| Call | Gives |
| --- | --- |
| `scene.home(code).at` | Where a country is on this map |
| `scene.place(lat, lon)` | A point of the map |
| `scene.shift(code, [lat, lon], [lat, lon])` | Where a country ends up if its first point goes to stand on the second. Good for `travel` |
| `scene.ground(x, y, height)`, `scene.onTop(code, [lat, lon])` | A place to put a prop, on the map or on a country |
| `scene.point(x, y, height)`, `scene.pointOn(code, [lat, lon])` | The same as points, for ropes |
| `scene.mouthFrame(code, t)` | The mouth, for whoever eats, spits or blows |
| `scene.curve(t, rows)` | The curve the camera uses, for anything else |

Keep everything a function of `t`: no counters, no `Math.random()`. The engine asks for instants in its own order, and more than once.

## Two versions of the same film

One film that ends with "subscribe" and one that ends with "follow" are the same story with two recordings:

```js
variants: { follow: { lines: { z1: 'Follow|for part two.' } } },
```

`node render.js film my-story --variant follow` reads `data/timing_follow.json` and `data/lips_follow.json` if they exist, replaces those lines and writes its own file.
