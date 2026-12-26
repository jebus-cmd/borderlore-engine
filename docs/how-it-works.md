# How it works

The engine is an offline renderer. It does not try to run in real time: it takes the time it needs, about half a second for each frame on a good graphics card, and in exchange the light behaves like light. It is written in plain JavaScript and GLSL on top of [Three.js](https://threejs.org), which is used for its maths, its geometry and its handle on WebGL 2. Every shader and the whole frame loop are its own.

- [From the story to the film](#from-the-story-to-the-film)
- [One frame is many renders](#one-frame-is-many-renders)
- [A curved Earth](#a-curved-earth)
- [A country](#a-country)
- [The sea](#the-sea)
- [Air and clouds](#air-and-clouds)
- [Cloth, boards, text](#cloth-boards-text)
- [Checking without drawing](#checking-without-drawing)
- [Where to find things](#where-to-find-things)

## From the story to the film

`render.js` opens a small HTTP server on your own machine and starts a headless Chrome with a throwaway profile. The page asks the server what to do, loads the story, the countries and the maps, and draws. The pixels go back to the server, which writes them to disk or pipes them raw into ffmpeg. Nothing leaves the computer.

A film is rendered one shot at a time, each into its own file, and the files are then joined without encoding them again. That is why a single shot can be redone in a few seconds.

Everything on screen is a function of time. There is no "previous frame": ask for second 4.6 and you get second 4.6, whether you come from 4.5 or from nowhere. The one thing with a memory is the sea, and it is computed again from the start of the shot, plus a short run-up, whenever time jumps. So a still, a contact sheet and the film show the same picture, and a film can be cut in pieces and rendered in any order.

## One frame is many renders

Real-time engines fake motion blur, depth of field and soft shadows with a filter each. Here there are no filters. A frame of the film is 64 complete renders added together, and each one is taken with:

| | What changes from one pass to the next | What comes out of the average |
| --- | --- | --- |
| **Instant** | a moment inside the time the shutter is open | motion blur, also on the water, on the shadows and inside reflections |
| **Lens** | a point on the aperture | depth of field |
| **Sun** | a point on the disc of the sun | shadows that get softer with distance |
| **Sky** | one direction of the sky, with its own shadow map | light in the open, darkness in the corners |
| **Pixel** | a point inside the pixel | smooth edges |

The points follow low-discrepancy sequences and are the same in every frame, so there is no noise and nothing flickers. Eight passes are enough for a contact sheet, 48 for a still, 128 for a cover. During a camera whip the number triples by itself.

Then comes the finish: glow from the brightest parts, a film-like curve (Minimal AgX), a little colour and vignette, grain, and the captions on top.

## A curved Earth

One unit is 1,000 km and the Earth has its real radius, 6.371. Points of a map are stored in flat coordinates and bent onto the sphere in the shader, with a mapping that keeps areas true (Lambert's azimuthal equal-area projection): a country that travels from Norway to Africa keeps its real size instead of shrinking like on a school map.

A map is two pictures of the same region, a wide one and a finer one in the middle, each with colour, height and distance from the coast. The sea floor, the turquoise of the shallows, the foam on the shore and the way waves slow down all read that distance.

When a story lifts a country off the map (`detach`), its outline is cut out of the land and the coast is computed again. That is why the hole it leaves behaves like real sea.

## A country

Each one is built from data: outline, triangles, relief, a position for every tree, and where the face goes.

- **The ground** is the real terrain with the flag painted on it. The edge is a cliff of layered rock that goes down into the water, and underneath there is a belly of earth and stone, for those who leave the sea.
- **The mouth** is not a drawing on the surface. The ground opens along a line, the lips are the ground rolled up at the edges, and behind them there is a real cavity, with teeth and a tongue that take light and shadow like everything else.
- **The eyes** are spheres with the iris set back under a cornea, so that the gaze has depth, with lids that have thickness and brows made of tufts.
- **The body is soft.** At every instant the engine computes where the rigid country was at twelve moments of the last hundredths of a second, and each point of the land follows its own delay along an axis. A jump, a stop or a bump run through the body as a wave, without simulating anything.

Everything that lies on a country, a sign, a flag, the rope tied to Rome, uses the same calculation and stays in its place.

## The sea

Three things added together:

1. Eighteen small waves that are always there.
2. The wave equation, on a grid of 1024 × 1024 that covers the shot, 480 steps for every second of film. Countries push the water away when they come down and call it back when they go up, land reflects it, and foam is born where the water moves fast and then dissolves.
3. When it is needed, one giant wave with a shape of its own, which breaks and carries whoever is riding it.

On top of the grid, drops and mist are thrown by every impact from the shoreline of whoever fell. They follow gravity, and since they too are computed from time they blur correctly.

The surface shows what is below it, bent by the waves and darker with depth, and mirrors what is above.

## Air and clouds

The air is marched along each ray, so haze grows towards the horizon and the planet has its thin bright edge. Clouds are a real volume between 70 and 205 km up, which is far too high for clouds and just right for a country a thousand kilometres wide. They cast light and shade on themselves, and they keep away from the countries in the shot.

## Cloth, boards, text

The cloth over first place was simulated once, falling, settling and being pulled away, and saved as 58 poses. The engine plays them at any speed and adds a breath and a sway.

The flaps of a board turn one by one and the counter really passes through the numbers. Boards fixed to the screen have their own light, so they look the same in every shot.

Captions are drawn on a canvas at the end, so they stay sharp. Words that have not been spoken yet are barely visible.

## Checking without drawing

`check` goes through the film ten times a second without rendering it. It projects eyes and mouths onto the screen, compares them with the rectangles of captions and boards, and lists what covers what, who speaks out of frame and who is too small. When a caption is in the way it looks for the smallest shift that frees every face.

`cues` reads the same story and writes the second of every cut, splash, jump, shake, sign and running number. Sound can be laid on the exact frame without looking for it by eye.

## Where to find things

| File | What it does |
| --- | --- |
| [`render.js`](../render.js) | The command line, the local server, ffmpeg |
| [`engine/main.js`](../engine/main.js) | What happens inside the browser |
| [`engine/story.js`](../engine/story.js) | Loads the story and the timing of the voice |
| [`engine/scene.js`](../engine/scene.js) | The director: at every instant puts everything in its place |
| [`engine/renderer.js`](../engine/renderer.js) | The frame loop, air, clouds, glow, film curve |
| [`engine/country.js`](../engine/country.js) | Ground, trees, cliffs, mouth, eyes, lids, brows |
| [`engine/faces.js`](../engine/faces.js) | Expressions and how they blend |
| [`engine/moves.js`](../engine/moves.js) | Journeys, hops, bumps, bites, pieces that fly off |
| [`engine/earth.js`](../engine/earth.js) | Land, sea, the simulation of the water |
| [`engine/worlds.js`](../engine/worlds.js) | Maps, coasts, countries lifted off the map |
| [`engine/effects.js`](../engine/effects.js) | The giant wave |
| [`engine/signs.js`](../engine/signs.js) | Boards, road signs, drops and mist |
| [`engine/cloth.js`](../engine/cloth.js) | The cloth, the eyes that peep out of it, the rock |
| [`engine/opening.js`](../engine/opening.js), [`cover.js`](../engine/cover.js) | Ready-made scenes |
| [`engine/props.js`](../engine/props.js), [`gestures.js`](../engine/gestures.js) | Objects, flags, ropes, the pen, crumbs |
| [`engine/captions.js`](../engine/captions.js) | Text |
| [`engine/check.js`](../engine/check.js), [`cues.js`](../engine/cues.js) | The layout check and the list of cues |
| [`engine/base.js`](../engine/base.js), [`glsl.js`](../engine/glsl.js) | The sphere, time curves, loading, shared shader code |
