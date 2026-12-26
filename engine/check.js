// Looks at the layout of the whole film without drawing it: captions and boards over eyes or mouths, speakers out of
// the frame, speakers too small to read. At the end it proposes how far to move each caption.
const WIDTH = 1080;
const HEIGHT = 1920;

// how many points of an eye [x, y, radius] are under the rectangle r, moved by dy
function overEye(r, eye, dy = 0) {
  const x = Math.max(r.x0 - eye[0], 0, eye[0] - r.x1);
  const y = Math.max(r.y0 + dy - eye[1], 0, eye[1] - r.y1 - dy);
  const depth = eye[2] - Math.hypot(x, y);
  return depth > eye[2] * 0.18 && eye[2] > 14 ? depth : 0;
}

// the same for a mouth [x, y, half width]
function overMouth(r, mouth, dy = 0) {
  const rx = mouth[2];
  const ry = mouth[2] * 0.55;
  const x = Math.min(r.x1, mouth[0] + rx) - Math.max(r.x0, mouth[0] - rx);
  const y = Math.min(r.y1 + dy, mouth[1] + ry) - Math.max(r.y0 + dy, mouth[1] - ry);
  return x > rx * 0.3 && y > 4 && mouth[2] > 14 ? y : 0;
}

const point = (p, sep = ',') =>
  p
    .slice(0, 2)
    .map(v => v.toFixed(0))
    .join(sep);

function boardRects(scene, t) {
  const rects = [];
  for (const { spec, halfW, halfH } of scene.shot.boardObjects) {
    if (t <= spec.start + 0.25 || t >= spec.end - 0.25) continue;
    const { x = 540, y = 278, scale = 0.98 } = spec;
    rects.push({
      x0: x - halfW * scale,
      x1: x + halfW * scale,
      y0: y - halfH * scale,
      y1: y + halfH * scale,
      what: 'the board',
    });
  }
  return rects;
}

export async function checkLayout(scene, story, job, log) {
  const problems = new Map();
  const screens = new Map(); // every caption screen, with the faces it lives with
  const guilty = new Set(); // the ones that cover something
  const idOf = r => `${r.line}|${r.screen}`;
  const flag = (message, t, size, detail) => {
    const p = problems.get(message) ?? { start: t, end: t, size: 0, detail };
    p.end = t;
    if (size > p.size) Object.assign(p, { size, detail });
    problems.set(message, p);
  };

  let count = 0;
  for (const shot of scene.shots) {
    if (job.only?.length && !job.only.includes(shot.name)) continue;
    for (let t = shot.start + 0.05; t < shot.end - 0.02; t += job.step ?? 0.1) {
      if ((shot.whipIn && t < shot.start + 0.16) || (shot.whipOut && t > shot.end - 0.16)) continue;
      count++;
      const faces = scene.facesOnScreen(t);
      const rects = [...scene.captions.rects(t), ...boardRects(scene, t)];
      const inFrame = eye => eye[0] > 0 && eye[0] < WIDTH && eye[1] > 0 && eye[1] < HEIGHT && eye[2] > 0;
      const speaks = code => scene.voice(code, t) > 0.12;
      const seen = Object.entries(faces)
        .filter(([, face]) => face.eyes.some(inFrame))
        .map(([code, face]) => ({ code, face, speaking: speaks(code) }));
      for (const code of Object.keys(faces))
        if (speaks(code) && !seen.some(s => s.code === code))
          flag(`${shot.name}: ${code} speaks but cannot be seen`, t, 1, '');
      for (const r of rects) {
        if (!r.line) continue;
        if (!screens.has(idOf(r))) screens.set(idOf(r), []);
        screens.get(idOf(r)).push({ r, seen });
      }

      for (const { code, face, speaking } of seen) {
        for (const r of rects) {
          for (const eye of face.eyes) {
            const depth = overEye(r, eye);
            if (!depth) continue;
            flag(`${shot.name}: ${r.what} covers an eye of ${code}`, t, depth, `${depth.toFixed(0)} points`);
            if (r.line) guilty.add(idOf(r));
          }
          const depth = overMouth(r, face.mouth);
          if (!depth) continue;
          const when = speaking ? ' while it speaks' : '';
          flag(`${shot.name}: ${r.what} covers the mouth of ${code}${when}`, t, depth, `${depth.toFixed(0)} points`);
          if (r.line) guilty.add(idOf(r));
        }
        if (!speaking) continue;
        const [a, b] = face.eyes;
        const radius = (a[2] + b[2]) / 2;
        if (radius < 46) {
          const size = `eyes of ${radius.toFixed(0)} points, better from 60 up: bring the camera closer`;
          flag(`${shot.name}: ${code} speaks but is small (${size})`, t, 46 - radius, '');
        }
        const atSides = Math.min(a[0], b[0]) < 60 || Math.max(a[0], b[0]) > 1020;
        const atEnds = Math.min(a[1], b[1]) < 260 || face.mouth[1] > 1560;
        if (atSides || atEnds) {
          const where = `eyes ${point(a)} ${point(b)}  mouth ${point(face.mouth)}`;
          flag(`${shot.name}: the face of ${code}, who is speaking, is too close to the edge`, t, 1, where);
        }
      }
    }
  }

  const list = [...problems]
    .sort((a, b) => a[1].start - b[1].start)
    .filter(([, p]) => p.end - p.start >= 0.08 || p.size > 8);
  await log(`CHECK: ${count} instants. ${list.length ? list.length + ' things to look at' : 'Nothing to fix.'}`);
  for (const [message, p] of list) await log(`  ${p.start.toFixed(1)}-${p.end.toFixed(1)} s  ${message}  ${p.detail}`);
  if (guilty.size) await proposeNudges(story.captions?.nudge ?? {}, guilty, screens, log);
}

// tries to move each caption, as little as possible, until it covers nobody
async function proposeNudges(current, guilty, screens, log) {
  const nudge = { ...current };
  const hopeless = [];
  for (const id of guilty) {
    const from = current[id] ?? current[id.split('|')[0]] ?? 0;
    const faceCost = (r, { face, speaking }, dy) =>
      face.eyes.reduce((s, eye) => s + overEye(r, eye, dy), 0) + overMouth(r, face.mouth, dy) * (speaking ? 3 : 1);
    const cost = dy =>
      screens.get(id).reduce((s, { r, seen }) => s + seen.reduce((x, f) => x + faceCost(r, f, dy), 0), 0);
    let best = null;
    for (let by = 0; by <= 200; by += 10) {
      for (const dy of by ? [by, -by] : [0]) {
        const to = from + dy;
        if (to > 150 || to < -260) continue;
        const c = cost(dy) + by * 0.02;
        if (!best || c < best.c - 1e-6) best = { c, to, by };
      }
    }
    nudge[id] = best.to;
    if (best.c - best.by * 0.02 > 6) hopeless.push(id);
  }
  const entries = Object.entries(nudge).filter(([, v]) => v);
  await log(
    `  To put in captions (it moves them, in points): nudge: { ${entries.map(([k, v]) => `'${k}': ${v}`).join(', ')} }`,
  );
  if (hopeless.length) await log(`  Moving ${hopeless.join(', ')} is not enough: change the camera in those seconds.`);
}
