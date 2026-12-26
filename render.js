#!/usr/bin/env node
// Turns a story into images and film. No dependencies: Node, Chrome (or Chromium) and ffmpeg.
const HELP = `
node render.js <command> [story folder] [...] [--options]

The story folder is the one that holds story.js. Leave it out when you are already in it.
Everything is written to the "out" folder next to story.js.

  check                      captions and boards over eyes or mouths, speakers out of frame or too small (a few seconds)
  cues                       the second of every gesture (splashes, signs, numbers, cuts), for the sound: out/cues.json
  stills 0.5 3.2 7           full frames at these seconds: out/still_0.50.jpg ...
  sheet [from to]            the film as small frames, one every half second: out/sheet.jpg
  preview [shot ...]         the whole film small and quick, to judge how it moves: out/preview.mp4
  film [shot ...]            the whole film, or only these shots, then joined: out/film.mp4 (no sound)
  join sound.wav [out.mp4]   lays the sound under the film that is already rendered: out/film_with_sound.mp4
  cover                      the thumbnail: out/cover.jpg, 2160 x 3840

  --passes 64       how many times each frame is drawn and averaged (8 for a look, 64 for the film)
  --width 1080      width of the picture, the shape is always 9:16
  --every 0.25      sheet: one frame every so many seconds. check: how closely to look
  --cols 8 --cell 270   sheet: frames per row, width of each one
  --name draft      another name for the output
  --variant NAME    a second version of the film: timing_NAME.json, lips_NAME.json and variants.NAME in the story
  --resume          film: keeps the shots that are already there
  --light           join: a copy under 25 MB
  --draft           smaller shadows and water: for a quick look, or for a machine without a graphics card
  --job FILE        more settings, as JSON: { "water": 512, "shadow": 1024, "shutter": 0.5 }
  --chrome PATH     which Chrome to use (or the CHROME_PATH variable)

Data is looked for in the story's own "data" folder, then in "data" next to this file, then in BORDERLORE_DATA.
`;

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WINDOWS = process.platform === 'win32';
const BT709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
const x264 = (crf = 8) => [
  ...['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p', ...BT709],
  ...['-vf', 'scale=out_color_matrix=bt709:out_range=tv'],
];
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.bin': 'application/octet-stream',
};

// --- command line
const FLAGS = new Set(['resume', 'light', 'draft', 'help']);
const words = [];
const options = {};
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (!arg.startsWith('--')) words.push(arg);
  else if (FLAGS.has(arg.slice(2))) options[arg.slice(2)] = true;
  else {
    const value = process.argv[++i];
    if (value === undefined) fail(`--${arg.slice(2)} needs a value`);
    options[arg.slice(2)] = value.trim() !== '' && !Number.isNaN(+value) ? +value : value;
  }
}
const command = words.shift();
const isStory = dir => fs.existsSync(path.join(dir, 'story.js'));
const STORY = path.resolve(words.length && isStory(words[0]) ? words.shift() : '.');
const OUT = path.join(STORY, 'out');
const DATA = [path.join(STORY, 'data'), path.join(ROOT, 'data'), process.env.BORDERLORE_DATA].filter(Boolean);
const variant = options.variant ? String(options.variant) : '';
const suffix = variant ? '_' + variant : '';

function fail(message) {
  console.error('\nFAILED: ' + message);
  process.exit(1);
}

function findChrome() {
  const places = {
    win32: [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
      .filter(Boolean)
      .map(dir => path.join(dir, 'Google/Chrome/Application/chrome.exe')),
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    linux: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].flatMap(name =>
      ['/usr/bin', '/usr/local/bin', '/snap/bin'].map(dir => path.join(dir, name)),
    ),
  };
  const all = [options.chrome, process.env.CHROME_PATH, ...(places[process.platform] ?? places.linux)];
  return all.find(file => file && fs.existsSync(file));
}

function ffmpeg(args) {
  const { status, error } = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  if (error) throw new Error('ffmpeg cannot start: ' + error.message);
  if (status) throw new Error('ffmpeg stopped');
}

// --- one job = one hidden Chrome that opens, draws and closes
// Chrome talks to a small local server: it reads the job, the engine, the story and the data, and posts back what it
// draws.
function render(job, { quiet = false } = {}) {
  if (options.job) job = { ...job, ...JSON.parse(fs.readFileSync(options.job, 'utf8')) };
  const chromePath = findChrome();
  if (!chromePath) throw new Error('Chrome not found: point to it with --chrome PATH');
  const { promise, resolve, reject } = Promise.withResolvers?.() ?? deferred();
  const started = Date.now();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'borderlore-'));
  const result = { list: null };
  const errors = [];
  let frames = 0;
  let encoder = null;
  let chrome = null;
  let closed = false;
  let done = false;

  const finish = error => {
    if (closed) return;
    closed = true;
    chrome?.kill();
    server.close();
    server.closeAllConnections?.();
    // Chrome lets go of its profile a moment after it closes
    setTimeout(() => {
      try {
        fs.rmSync(profile, { recursive: true, force: true });
      } catch {
        // a leftover temporary folder is harmless
      }
      if (error || errors.length) reject(new Error(error || errors.join('\n')));
      else resolve(result);
    }, 600);
  };

  const startEncoder = () => {
    const file = job.file + '.tmp.mp4';
    const size = `${job.w}x${job.h}`;
    const input = ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', size, '-r', String(job.fps), '-i', '-'];
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', ...input, ...x264(job.crf), file], {
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    ff.on('error', e => finish('ffmpeg cannot start: ' + e.message));
    ff.stdin.on('error', () => {}); // the reason arrives with "close"
    ff.on('close', code => {
      if (code) return finish('ffmpeg stopped');
      fs.renameSync(file, job.file);
      finish();
    });
    return ff;
  };

  const routes = {
    async '/job'(req, res) {
      res.setHeader('content-type', 'application/json');
      return JSON.stringify(job);
    },
    async '/log'(req) {
      const text = String(await readBody(req)).slice(0, 4000);
      if (text.startsWith('ERROR') || text.startsWith('console:')) errors.push(text);
      if (!quiet || errors.length) console.log(text);
    },
    async '/list'(req) {
      result.list = JSON.parse(String(await readBody(req)));
    },
    async '/image'(req, res, url) {
      const file = path.join(OUT, path.basename(url.searchParams.get('name')));
      fs.writeFileSync(file, await readBody(req));
      console.log(path.relative('.', file));
    },
    async '/frame'(req) {
      const pixels = await readBody(req);
      encoder ??= startEncoder();
      frames++;
      if (!encoder.stdin.write(pixels)) await new Promise(next => encoder.stdin.once('drain', next));
      if (frames % 60 === 0) {
        const seconds = ((Date.now() - started) / 1000).toFixed(0);
        console.log(`   ${frames} frames of ${job.end - job.start}, ${seconds} seconds`);
      }
    },
    async '/done'(req, res) {
      const text = String(await readBody(req));
      done = true;
      if (!quiet && text) console.log(text);
      res.on('finish', () => {
        if (encoder && text !== 'ERROR') encoder.stdin.end();
        else finish(text === 'ERROR' ? errors.join('\n') || 'something went wrong in the browser' : null);
      });
    },
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      res.setHeader('cache-control', 'no-store');
      if (routes[url.pathname]) return res.end((await routes[url.pathname](req, res, url)) ?? 'ok');
      const file = findFile(url.pathname);
      if (!file) {
        res.statusCode = 404;
        return res.end('missing ' + url.pathname);
      }
      res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      console.error('server error', e);
      res.statusCode = 500;
      res.end('error');
    }
  });

  server.listen(0, '127.0.0.1', () => {
    const flags = [
      '--headless=new',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-gpu-watchdog',
      '--ignore-gpu-blocklist',
      '--enable-gpu',
      '--force_high_performance_gpu',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
      '--mute-audio',
      '--window-size=600,600',
      ...graphicsFlags(),
      `http://127.0.0.1:${server.address().port}/`,
    ];
    chrome = spawn(chromePath, flags, { stdio: 'ignore' });
    chrome.on('error', e => finish('Chrome cannot start: ' + e.message));
    chrome.on('exit', code => {
      if (!done) finish(`Chrome closed before the end (code ${code})`);
    });
  });
  return promise;
}

// Linux machines without a graphics card draw on the processor: slow, but the picture is the same
function graphicsFlags() {
  if (process.env.BORDERLORE_CHROME_FLAGS) return process.env.BORDERLORE_CHROME_FLAGS.split(' ');
  if (WINDOWS) return ['--use-angle=d3d11'];
  if (process.platform === 'darwin') return ['--use-angle=metal'];
  const sandbox = process.getuid?.() === 0 ? ['--no-sandbox'] : [];
  const hasCard = fs.existsSync('/dev/dri/renderD128') || fs.existsSync('/dev/nvidia0');
  return [
    ...sandbox,
    ...(hasCard ? ['--use-angle=vulkan'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
  ];
}

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => Object.assign(d, { resolve, reject }));
  return d;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// /data/... from the first folder that has it, the engine from here, anything else from the story
function findFile(url) {
  const name = decodeURIComponent(url).replace(/^\/+/, '') || 'index.html';
  const places = name.startsWith('data/')
    ? DATA.map(dir => [dir, name.slice(5)])
    : [
        [ROOT, name],
        [STORY, name],
      ];
  const shared = name === 'index.html' || name.startsWith('engine/');
  for (const [dir, rest] of places) {
    if (dir === ROOT && !shared) continue;
    const file = path.join(dir, rest);
    if (file.startsWith(dir + path.sep) && fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
  }
  return null;
}

// --- commands
const common = {
  fps: 30,
  variant: variant || undefined,
  ...(options.draft ? { shadow: 1024, skyShadow: 512, water: 256 } : {}),
};
const size = w => ({ w, h: Math.round((w * 16) / 9 / 2) * 2 });
const seconds = () => words.map(Number).filter(n => !Number.isNaN(n));
const listOf = async v => (await render({ ...common, variant: v, mode: 'list', w: 64, h: 64 }, { quiet: true })).list;
const partName = (shot, i) => `${String(i + 1).padStart(2, '0')}_${shot.name}.mp4`;

const COMMANDS = {
  check: () => render({ ...common, mode: 'check', ...size(1080), step: options.every, only: words }),

  stills() {
    const times = seconds();
    if (!times.length) throw new Error('which seconds? For example: node render.js stills 0.5 3.2');
    return render({
      ...common,
      ...size(options.width ?? 1080),
      mode: 'stills',
      passes: options.passes ?? 48,
      times,
      name: options.name,
    });
  },

  sheet() {
    const [start, end] = seconds();
    return render({
      ...common,
      ...size(options.width ?? 432),
      mode: 'sheet',
      passes: options.passes ?? 8,
      ...(options.draft ? {} : { shadow: 2048, skyShadow: 1024 }),
      every: options.every ?? 0.5,
      start,
      end,
      name: options.name ?? 'sheet' + suffix,
      cols: options.cols,
      cell: options.cell,
    });
  },

  cover: () =>
    render({
      ...common,
      ...size(options.width ?? 2160),
      mode: 'cover',
      passes: options.passes ?? 128,
      name: options.name ?? 'cover' + suffix,
      quality: 0.95,
    }),

  async cues() {
    const { cues } = await listOf(common.variant);
    const file = path.join(OUT, `cues${suffix}.json`);
    fs.writeFileSync(file, '[\n' + cues.map(c => JSON.stringify(c)).join(',\n') + '\n]\n');
    for (const c of cues) {
      const notes = [
        c.end && 'until ' + c.end.toFixed(3),
        c.strength && 'strength ' + (+c.strength).toFixed(2),
        c.whip && 'camera whip',
      ];
      console.log(
        `${c.t.toFixed(3).padStart(8)}  ${[c.what + (c.who ? ' ' + c.who : ''), ...notes.filter(Boolean)].join(', ')}`,
      );
    }
    console.log(path.relative('.', file));
  },

  // small, few passes, light shadows: about a minute for a whole film
  async preview() {
    const list = await listOf(common.variant);
    const parts = path.join(OUT, 'preview' + suffix);
    const quick = {
      ...size(options.width ?? 432),
      passes: options.passes ?? 8,
      crf: 20,
      shadow: 2048,
      skyShadow: 1024,
    };
    await renderShots(list, parts, quick, shot => !words.length || words.includes(shot.name));
    joinParts(list, parts, path.join(OUT, `preview${suffix}.mp4`));
  },

  // one file per shot, so that a single shot can be done again
  async film() {
    const list = await listOf(common.variant);
    const parts = path.join(OUT, 'parts' + suffix);
    // a variant is rendered only where the voice changes: the other shots are copied from the main version, if it is
    // there
    const main = variant ? await listOf() : null;
    const full = { ...size(options.width ?? 1080), passes: options.passes ?? 64 };
    await renderShots(list, parts, full, (shot, i, file) => {
      if (words.length ? !words.includes(shot.name) : options.resume && fs.existsSync(file)) return false;
      const original = path.join(OUT, 'parts', partName(shot, i));
      if (!main || !sameShot(main.shots[i], shot) || !fs.existsSync(original)) return true;
      fs.copyFileSync(original, file);
      console.log(`${shot.name}: same as the main version, copied`);
      return false;
    });
    joinParts(list, parts, path.join(OUT, `film${suffix}.mp4`));
  },

  async join() {
    const list = await listOf(common.variant);
    const silent = path.join(OUT, `film${suffix}.mp4`);
    if (!joinParts(list, path.join(OUT, 'parts' + suffix), silent)) return;
    const [sound, target] = words;
    if (!sound) return;
    const file = target ? path.resolve(target) : path.join(OUT, `film${suffix}_with_sound.mp4`);
    if (fs.existsSync(file)) throw new Error(`${file} is already there: choose another name`);
    const cap = Math.max(1500, Math.floor((22.5 * 8000) / list.duration - 256));
    const video = options.light
      ? ['-crf', '24.5', '-maxrate', `${cap}k`, '-bufsize', `${cap * 2}k`, '-preset', 'slow']
      : ['-crf', '14', '-maxrate', '22M', '-bufsize', '44M', '-preset', 'slow', '-pix_fmt', 'yuv420p', ...BT709];
    ffmpeg([
      ...['-i', silent, '-i', sound, '-map', '0:v:0', '-map', '1:a:0'],
      ...['-c:v', 'libx264', ...video, '-c:a', 'aac', '-b:a', '256k', '-ar', '48000'],
      ...['-t', String(list.duration), '-movflags', '+faststart', file],
    ]);
    console.log('finished: ' + path.relative('.', file));
  },
};

// draws the shots for which wanted(shot, i, file) says yes, each one in its own file
async function renderShots(list, parts, settings, wanted) {
  for (const name of words)
    if (!list.shots.some(shot => shot.name === name))
      throw new Error(`there is no shot "${name}". Available: ${list.shots.map(shot => shot.name).join(', ')}`);
  fs.mkdirSync(parts, { recursive: true });
  const started = Date.now();
  const at = frame => (frame / common.fps).toFixed(2);
  for (const [i, shot] of list.shots.entries()) {
    const file = path.join(parts, partName(shot, i));
    if (!wanted(shot, i, file)) continue;
    console.log(`${shot.name}: seconds ${at(shot.start)}-${at(shot.end)}, ${shot.end - shot.start} frames`);
    await render({ ...settings, ...common, mode: 'film', start: shot.start, end: shot.end, file });
  }
  console.log(`rendered in ${((Date.now() - started) / 60000).toFixed(1)} minutes`);
}

function joinParts(list, parts, file) {
  const files = list.shots.map((shot, i) => path.join(parts, partName(shot, i)));
  const missing = files.filter(f => !fs.existsSync(f));
  if (missing.length) {
    console.log('still missing: ' + missing.map(f => path.basename(f)).join(', '));
    return false;
  }
  const index = path.join(parts, 'list.txt');
  fs.writeFileSync(index, files.map(f => `file '${path.basename(f)}'`).join('\n'));
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', index, '-c', 'copy', '-movflags', '+faststart', file]);
  console.log('joined: ' + path.relative('.', file));
  return true;
}

// the voice is measured, never identical to the last digit: times may differ by 12 ms, the shape of the lips by 0.08
function sameShot(a, b) {
  const same = (x, y, key = '') => {
    if (typeof x !== typeof y || (x === null) !== (y === null)) return false;
    if (typeof x === 'number') return Math.abs(x - y) <= (['open', 'round', 'wide'].includes(key) ? 0.08 : 0.012);
    if (Array.isArray(x)) return x.length === y.length && x.every((v, i) => same(v, y[i], key));
    if (x && typeof x === 'object')
      return (
        Object.keys(x).length === Object.keys(y).length &&
        Object.keys(x).every(k => k === 'gain' || same(x[k], y[k], k))
      );
    return x === y;
  };
  return a && a.name === b.name && a.start === b.start && a.end === b.end && same(a.voice, b.voice);
}

if (!command || options.help) console.log(HELP);
else if (!COMMANDS[command]) fail(`unknown command "${command}": node render.js with nothing else shows the list`);
else if (!isStory(STORY)) fail(`there is no story.js in ${STORY}`);
else {
  fs.mkdirSync(OUT, { recursive: true });
  try {
    await COMMANDS[command]();
  } catch (e) {
    fail(e.message);
  }
}
