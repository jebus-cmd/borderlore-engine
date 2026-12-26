// Entry point inside the browser. It asks render.js for the job to do, loads the story, sets up the scene and sends
// back images, contact sheets, raw film frames or the results of the checks.
import { THREE } from './base.js';
import { Renderer } from './renderer.js';
import { Scene } from './scene.js';
import { loadStory } from './story.js';
import { listCues } from './cues.js';
import { checkLayout } from './check.js';

const send = (url, body) => fetch(url, { method: 'POST', body });
const log = text => send('/log', String(text));
const since = t => ((performance.now() - t) / 1000).toFixed(1);

// shader errors arrive through the console: they have to reach the terminal
const { error, warn } = console;
console.error = (...a) => {
  log('console: ' + a.map(String).join(' ').slice(0, 3500));
  error(...a);
};
console.warn = (...a) => {
  const s = a.map(String).join(' ');
  if (!s.includes('X4000') && !s.includes('GPU stall')) log('warning: ' + s.slice(0, 700));
};

// WebGL hands out its rows from the bottom up
function flipRows(pixels, w, h) {
  const row = w * 4;
  const out = new Uint8ClampedArray(pixels.length);
  for (let j = 0; j < h; j++) out.set(pixels.subarray((h - 1 - j) * row, (h - j) * row), j * row);
  return out;
}

async function saveCanvas(canvas, name, quality = 0.93) {
  const type = name.endsWith('png') ? 'image/png' : 'image/jpeg';
  await send('/image?name=' + encodeURIComponent(name), await canvas.convertToBlob({ type, quality }));
}

// the shots with their frame ranges, what is said in each one, and the second of every gesture
function listShots(scene, story, job) {
  const words = shot =>
    Object.entries(story.timing)
      .filter(([, q]) => q.words && q.end > shot.start - 0.6 && q.start < shot.end + 0.6)
      .map(([id, q]) => [id, { text: story.lines?.[id] ?? '', words: q.words, lips: story.lipSync?.[id] ?? null }]);
  const shots = scene.shots.map(shot => ({
    name: shot.name,
    start: Math.round(shot.start * job.fps),
    end: Math.round(shot.end * job.fps),
    voice: Object.fromEntries(words(shot)),
  }));
  return { duration: story.duration, shots, cues: listCues(scene) };
}

function createWebGL() {
  const three = new THREE.WebGLRenderer({
    canvas: document.createElement('canvas'),
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
    alpha: false,
  });
  three.autoClear = false;
  three.shadowMap.enabled = false;
  three.info.autoReset = false;
  three.debug.checkShaderErrors = true;
  three.outputColorSpace = THREE.LinearSRGBColorSpace;
  return three;
}

async function run() {
  const job = await (await fetch('/job')).json();
  const t0 = performance.now();
  const story = await loadStory(job);
  job.fps ??= 30;

  if (job.mode === 'list') {
    await send('/list', JSON.stringify(listShots(new Scene(null, job, story), story, job)));
    return send('/done', '');
  }

  if (job.mode === 'sheet' && !job.times) {
    const end = job.end ?? story.duration;
    job.times = [];
    for (let t = job.start ?? 0; t < end - 1e-3; t += job.every ?? 0.5) job.times.push(+t.toFixed(3));
  }
  if (job.mode === 'cover') job.times = [0.5];
  if (job.mode === 'check') job.times = null;
  if (job.mode === 'film') {
    job.start ??= 0;
    job.end ??= Math.round(story.duration * job.fps);
  }

  const three = createWebGL();
  const scene = new Scene(three, job, story);
  await scene.load();
  for (const warning of scene.captions.warnings) await log('WARNING ' + warning);
  if (job.mode === 'check') {
    await checkLayout(scene, story, job, log);
    return send('/done', `total ${since(t0)} s`);
  }

  const renderer = new Renderer(three, job.w, job.h, {
    shadow: job.shadow,
    skyShadow: job.skyShadow,
    ...scene.renderOptions,
    ...job.renderOptions,
  });
  scene.mount(renderer);
  await log(`loaded in ${since(t0)} s`);

  const draw = frame => {
    const t = frame / job.fps;
    scene.prepare(t, job);
    renderer.frame(
      t,
      (job.shutter ?? 0.5) / job.fps,
      scene.passes(t, job.passes),
      x => scene.poseAt(x),
      scene.light(t),
      scene.text(t, job),
      frame,
    );
    return flipRows(renderer.readPixels(), job.w, job.h);
  };
  const image = t => {
    const first = Math.round(scene.shotAt(t).start * job.fps);
    return new ImageData(draw(Math.max(first, Math.round(t * job.fps))), job.w, job.h);
  };

  if (job.mode === 'film') {
    for (let frame = job.start; frame < job.end; frame++) await send('/frame', draw(frame));
  } else if (job.mode === 'sheet') {
    await contactSheets(job, image);
  } else {
    const canvas = new OffscreenCanvas(job.w, job.h);
    const ctx = canvas.getContext('2d');
    for (const t of job.times) {
      const t1 = performance.now();
      ctx.putImageData(image(t), 0, 0);
      const name = job.mode === 'cover' ? `${job.name ?? 'cover'}.jpg` : `${job.name ?? 'still'}_${t.toFixed(2)}.jpg`;
      await saveCanvas(canvas, name, job.quality);
      await log(`second ${t} in ${since(t1)} s`);
    }
  }
  await send('/done', `total ${since(t0)} s`);
}

// many small frames on one page, each one with its second written in the corner
async function contactSheets(job, image) {
  const { times, cols = 8, cell: w = 270 } = job;
  const h = Math.round((w * job.h) / job.w);
  const perSheet = job.perSheet ?? cols * 4;
  const frame = new OffscreenCanvas(job.w, job.h);
  const frameCtx = frame.getContext('2d');
  let sheet = 0;
  for (let i = 0; i < times.length; i += perSheet) {
    const some = times.slice(i, i + perSheet);
    const canvas = new OffscreenCanvas(w * Math.min(cols, some.length), h * Math.ceil(some.length / cols));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    for (const [j, t] of some.entries()) {
      frameCtx.putImageData(image(t), 0, 0);
      const x = (j % cols) * w;
      const y = Math.floor(j / cols) * h;
      ctx.drawImage(frame, x, y, w, h);
      ctx.font = '700 15px sans-serif';
      ctx.fillStyle = '#000';
      ctx.fillRect(x, y, 50, 18);
      ctx.fillStyle = '#ff0';
      ctx.fillText(t.toFixed(2), x + 3, y + 14);
    }
    sheet++;
    await saveCanvas(canvas, (job.name ?? 'sheet') + (times.length > perSheet ? '_' + sheet : '') + '.jpg', 0.9);
  }
}

run().catch(async e => {
  await log('ERROR ' + (e.stack || e));
  await send('/done', 'ERROR');
});
