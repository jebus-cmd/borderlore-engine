// The director: reads the story and, at every instant, puts countries, faces, voices, props, captions, water,
// clouds and camera in their place.
// Everything is a function of time: any instant can be asked for, in any order.
import {
  THREE,
  shared,
  vec3,
  vec4,
  loadBin,
  loadTexture,
  project,
  toSphere,
  standAt,
  toMap,
  rotateOnSphere,
  clamp,
  mix,
  mixArray,
  ramp,
  noise1,
  rad,
  wobble,
  EARTH_R,
} from './base.js';
import { Earth, Water } from './earth.js';
import { Country } from './country.js';
import { World } from './worlds.js';
import { RoadSign, Board, Spray } from './signs.js';
import { Captions } from './captions.js';
import { expressionAt, smootherRamp } from './faces.js';
import { curve, combine, hop, travel } from './moves.js';

// whoever moves with hops() splashes by itself at every touch
const touchSplashes = move =>
  move?.touches ? move.touches.slice(1).map((t, index, all) => [t, index === all.length - 1 ? 1.5 : 0.9]) : [];

const scratch = new THREE.Matrix4();

// how long a camera whip lasts
const WHIP = 0.17;

const loadJson = async url => {
  const res = await fetch(url);
  return res.ok ? await res.json() : null;
};

export class Scene {
  constructor(three, job, story) {
    this.three = three;
    this.job = job;
    this.story = story;

    // cuts always fall between one frame and the next
    const fps = job.fps ?? 30;
    const snap = x => Math.round(x * fps) / fps;
    const shots = [...story.shots].sort((a, b) => a.start - b.start);
    this.renderOptions = story.renderOptions;
    this.shots = shots.map((shot, i) => ({
      ...shot,
      name: shot.name ?? 'shot' + (i + 1),
      start: snap(shot.start),
      end: snap(shots[i + 1]?.start ?? story.duration),
    }));
    if (this.shots[0].start > 0) throw new Error(`the first shot must start at 0, not at ${this.shots[0].start}`);
    const seen = new Set();
    for (const shot of this.shots) {
      if (seen.has(shot.name)) throw new Error(`two shots are called "${shot.name}"`);
      seen.add(shot.name);
      if (shot.end - shot.start < 0.2)
        throw new Error(`shot "${shot.name}" lasts only ${(shot.end - shot.start).toFixed(2)} seconds`);
      this.addJumps(shot);
    }
  }

  // jumps: { IS: [[second, height, strength]] } = it jumps and comes down exactly at that second, usually on a
  // word: spray, waves, and a camera shake if the jump is big. height: 0.06 a start, 0.15 a jump, 0.28 it stamps
  // its feet
  addJumps(shot) {
    const airTime = height => 0.2 + 0.45 * height;
    for (const [code, jumps] of Object.entries(shot.jumps ?? {})) {
      const move = shot.move?.[code];
      const existing = shot.splashes?.[code] ?? touchSplashes(move);
      shot.move = {
        ...shot.move,
        [code]: combine(
          typeof move === 'function' ? move : travel([]),
          ...jumps.map(([t, height = 0.15]) => hop(t - airTime(height), height, airTime(height))),
        ),
      };
      shot.splashes = {
        ...shot.splashes,
        [code]: [...existing, ...jumps.map(([t, height = 0.15, strength = 0.5 + 3 * height]) => [t, strength, 'jump'])],
      };
      shot.shakes = [
        ...(shot.shakes ?? []),
        ...jumps.filter(jump => (jump[1] ?? 0.15) >= 0.12).map(([t, height = 0.15]) => [t, 4 * height, 'jump']),
      ];
    }
    shot.rippleSources = [
      ...(shot.shocks ?? []),
      ...Object.entries(shot.jumps ?? {}).flatMap(([code, jumps]) =>
        jumps.filter(([, height = 0.15]) => height >= 0.12).map(([t, height = 0.15]) => [code, t, height]),
      ),
    ].map(([who, t, height = 0.2]) => ({ who, t, height }));
  }

  // ripples: 1 in a shot (or in the whole story) = when somebody jumps by 0.12 or more, the neighbours bob a moment
  // later, as if on a wave. Whoever is glued to another country already moves with it. shocks: [['IT', second,
  // 0.16]] = more of these, where something heavy lands. Off by default
  ripple(code, t, motion) {
    const amount = this.shot.ripples ?? this.story.ripples ?? 0;
    if (!amount || motion.lag?.sharedWith || motion.joined || motion.flying || motion.hidden) return;
    let lift = 0;
    let tiltX = 0;
    let tiltY = 0;
    for (const source of this.shot.rippleSources) {
      if (source.who === code || t <= source.t || t > source.t + 2) continue;
      const from = (source.at ??= this.motion(source.who, source.t, true).at);
      const dx = motion.at[0] - from[0];
      const dy = motion.at[1] - from[1];
      const distance = Math.hypot(dx, dy) || 1;
      const since = t - source.t - 0.16 * distance;
      if (since <= 0) continue;
      const strength = amount * Math.min(0.34, source.height) * Math.exp(-0.3 * distance);
      const push = 1.1 * strength * Math.sin(since * 13) * Math.exp(-since * 5);
      lift += 0.62 * strength * Math.sin(since * 11) * Math.exp(-since * 4.2);
      tiltX += (dx / distance) * push;
      tiltY += (dy / distance) * push;
    }
    if (!lift && !tiltX && !tiltY) return;
    const angle = Math.hypot(tiltX, tiltY);
    if (motion.matrix) {
      const frame = standAt(motion.at[0], motion.at[1], motion.height + lift);
      if (angle > 1e-5) frame.multiply(scratch.makeRotationAxis(vec3(-tiltY / angle, tiltX / angle, 0), angle));
      motion.matrix = frame
        .multiply(standAt(motion.at[0], motion.at[1], motion.height).invert())
        .multiply(motion.matrix);
    } else motion.lean = [motion.lean[0] + tiltX, motion.lean[1] + tiltY];
    motion.height += lift;
  }

  curve(t, keys) {
    return curve(t, keys);
  }

  shotAt(t) {
    let i = 0;
    while (i + 1 < this.shots.length && t >= this.shots[i + 1].start - 1e-6) i++;
    return this.shots[i];
  }

  codes(shot) {
    return Array.isArray(shot.countries) ? shot.countries : Object.keys(shot.countries ?? shot.move ?? {});
  }

  async load() {
    const story = this.story;
    const job = this.job;
    const noiseData = await loadBin('common/noise2d.bin', Uint8Array);
    const noise = new THREE.DataTexture(noiseData, 1024, 1024, THREE.RGBAFormat, THREE.UnsignedByteType);
    noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
    noise.generateMipmaps = true;
    noise.minFilter = THREE.LinearMipmapLinearFilter;
    noise.magFilter = THREE.LinearFilter;
    noise.anisotropy = 8;
    noise.needsUpdate = true;
    shared.uNoise.value = noise;
    this.noise = noise;
    const cloudData = await loadBin('common/clouds3d.bin', Uint8Array);
    const clouds = new THREE.Data3DTexture(cloudData, 96, 96, 96);
    clouds.format = THREE.RGFormat;
    clouds.type = THREE.UnsignedByteType;
    clouds.wrapS = clouds.wrapT = clouds.wrapR = THREE.RepeatWrapping;
    clouds.minFilter = THREE.LinearMipmapLinearFilter;
    clouds.magFilter = THREE.LinearFilter;
    clouds.generateMipmaps = true;
    clouds.unpackAlignment = 1;
    clouds.needsUpdate = true;
    shared.uCloudNoise.value = clouds;
    for (const [family, file] of [
      ['OverpassBlack', 'overpass-black.ttf'],
      ['OverpassBold', 'overpass-bold.ttf'],
    ]) {
      const font = new FontFace(family, `url(data/common/${file})`);
      await font.load();
      document.fonts.add(font);
    }
    this.timing = story.voice === false ? {} : (story.timing ?? (await loadJson('data/timing.json')) ?? {});
    this.lipSync = story.voice === false ? {} : (story.lipSync ?? (await loadJson('data/lips.json')) ?? {});

    // only what the requested seconds need gets loaded
    const times =
      job.mode === 'film'
        ? [...Array(job.end - job.start + 1).keys()].map(i => (job.start + i) / job.fps)
        : (job.times ?? this.shots.map(shot => shot.start));
    this.usedShots = [...new Set(times.map(t => this.shotAt(t)))];

    this.worlds = {};

    // like: { NO: 'NO_pieces' } in a shot: the same character has another body there (for example the one that
    // breaks into pieces)
    const pool = {};
    for (const shot of this.usedShots) {
      shot.countryObjects = {};
      for (const code of this.codes(shot)) {
        const config = {
          ...story.countries?.[code],
          ...(typeof shot.like?.[code] === 'string' ? { like: shot.like[code] } : shot.like?.[code]),
        };
        const key = code + JSON.stringify(config);
        shot.countryObjects[code] = pool[key] ??= new Country(config.like ?? code, config);
      }
    }
    this.allCountries = Object.values(pool);
    await Promise.all(this.allCountries.map(country => country.load(noise)));
    for (const shot of this.usedShots) {
      const worldName = shot.world ?? 'ocean';
      const key = (shot.key = worldName + '|' + (shot.detach ?? []).join() + '|' + JSON.stringify(shot.islands ?? []));
      if (!this.worlds[key]) {
        const world = (this.worlds[key] = await new World(worldName, shot.islands).load());
        for (const code of shot.detach ?? [])
          if (!shot.countryObjects[code])
            throw new Error(`"${code}" is in "detach" but not among the countries of shot ${shot.name}`);
        world.detach((shot.detach ?? []).map(code => shot.countryObjects[code]));
      }
    }
    this.earth = new Earth();
    this.water = new Water(job.water ?? 1024);
    for (const country of this.allCountries) this.water.scene.add(country.footprint);
    this.enamel = await Promise.all([
      loadTexture('common/enamel_gloss.png', { srgb: false }),
      loadImage('enamel.jpg'),
      loadImage('rust.png'),
    ]);
    this.digits = await loadTexture('common/digits.png');
    this.plate = await loadTexture('common/plate.png');

    // items: { solid, shadow, shot }
    this.signs = {};
    for (const [name, spec] of Object.entries(story.signs ?? {}))
      this.signs[name] = await new RoadSign(spec.front ?? spec, spec.back ?? spec.front ?? spec, spec.height).load(
        this.enamel,
      );
    this.props = [];
    for (const shot of this.usedShots) {
      shot.boardObjects = [];
      for (const spec of shot.boards ?? []) {
        spec.cells ??=
          Math.max(
            ...[spec.value, spec.countFrom ?? 0].map(v => (+v).toFixed(spec.decimals ?? 0).replace('.', '').length),
          ) +
          (spec.prefix ?? '').length +
          (spec.suffix ?? '').length;
        shot.boardObjects.push(
          Object.assign(await new Board(spec.cells, spec).load(this.digits, this.plate), { spec }),
        );
      }
    }
    this.captions = new Captions(job.w, job.h);
    this.captions.load({
      ...story.captions,
      timing: this.timing,
      lines: story.lines ?? {},
      voices: story.voices ?? {},
      cuts: this.shots.slice(1).map(shot => shot.start),
      under: [
        ...(story.captions?.under ?? []),
        ...this.shots.flatMap(shot =>
          (shot.boards ?? []).flatMap(spec =>
            (spec.under ?? []).map((s, i) => ({
              start: spec.start + 0.35 + 0.1 * i,
              end: spec.end,
              y: (spec.y ?? 278) + 176 + 51 * i,
              size: i ? 38 : 56,
              text: s,
            })),
          ),
        ),
      ],
    });
    for (const shot of this.usedShots) {
      this.enter(shot);
      await shot.prepare?.(this, shot);
    }
    this.sprays = {};
    for (const shot of this.usedShots) {
      this.enter(shot);
      this.buildSplashes(shot);
    }
    this.shot = null;
  }

  enter(shot) {
    this.shot = shot;
    this.countries = shot.countryObjects;
    this.world = this.worlds[shot.key];
    this.cast = this.codes(shot);
  }

  // an object (with .solid and .shadow) that is visible only in this shot
  add(prop) {
    prop.shot = this.shot;
    this.props.push(prop);
    return prop;
  }

  // --- where the countries are
  home(code) {
    const world = this.world;
    world.homes ??= {};
    return (world.homes[this.countries[code].code] ??=
      world.name === 'ocean' ? { at: [0, 0], rotation: new THREE.Matrix4() } : world.placeOf(this.countries[code]));
  }

  // latitude and longitude -> point of the map
  place(lat, lon) {
    const q = project(lat, lon, this.world.center);
    const z = this.world.zoom ?? 1;
    return [q[0] * z, q[1] * z];
  }

  // where the centre of the country ends up if its point A (lat, lon) goes to stand on B
  shift(code, from, to) {
    const home = this.home(code).at;
    const q = toMap(toSphere(home[0], home[1]).applyMatrix4(rotateOnSphere(this.place(...from), this.place(...to), 1)));
    return [q[0], q[1]];
  }

  // latitude and longitude -> point of the country (to plant a sign on it)
  localPoint(code, lat, lon) {
    const country = this.countries[code];
    if (country.data.home && country.data.world === this.world.name) {
      const w = this.place(lat, lon);
      const q = toMap(toSphere(w[0], w[1]).applyMatrix4(standAt(...country.data.home).invert()));
      return [q[0] / country.size, q[1] / country.size];
    }
    const q = project(lat, lon, [country.data.lat, country.data.lon]);
    const u = country.size / (country.data.home ? (country.data.zoom ?? 1) : 1);
    return [q[0] / u, q[1] / u];
  }

  // where to rest a prop: on a point of the map (or of the sea), or on a country at that latitude and longitude (it
  // moves with it). point and pointOn: the same places as points, for the ends of a rope
  ground(x, y, h = 0) {
    return standAt(x, y, h + (this.world.name === 'ocean' ? 0 : this.world.groundHeight([x, y])));
  }

  onTop(code, latLon, h = 0.004) {
    const country = this.countries[code];
    const local = this.localPoint(code, ...latLon);
    return country.frameAt(local[0], local[1], country.top + h);
  }

  point(x, y, h = 0) {
    return toSphere(x, y, h + (this.world.name === 'ocean' ? 0 : this.world.groundHeight([x, y])));
  }

  pointOn(code, latLon, h = 0.03) {
    const country = this.countries[code];
    const local = this.localPoint(code, ...latLon);
    return country.pointAt(local[0], local[1], country.top + h);
  }

  // on the real map scale = 1 is the real size; on the open sea scale is simply the size
  sizeOf(code, motion) {
    return (
      motion.size ??
      (this.world.name === 'ocean'
        ? (motion.scale ?? 0.9)
        : this.world.trueSize(this.countries[code]) * (motion.scale ?? 1))
    );
  }

  // emphasis: how much the body of whoever speaks moves with the voice (0 = still)
  motion(code, t, withoutRipples) {
    const move = this.shot.move?.[code];
    const home = this.home(code);
    const motion = typeof move === 'function' ? move(t, this, code) : { ...(move ?? {}) };
    motion.at ??= [...home.at];
    motion.height ??= 0;
    motion.lean ??= [0, 0];
    const talking = this.voice(code, t) * (this.shot.emphasis ?? this.story.emphasis ?? 1.8);
    const size = this.sizeOf(code, motion);
    const k = Math.min(1.2, 0.4 + 0.5 * size);
    motion.height += 0.012 * talking * k;
    motion.lean = [motion.lean[0], motion.lean[1] - 0.035 * talking];
    if (!motion.matrix) motion.scaleZ = (motion.scaleZ ?? 1) * (1 + 0.035 * talking);
    if (!withoutRipples && this.shot.rippleSources?.length) this.ripple(code, t, motion);
    return motion;
  }

  // a piece glued to another country: it moves, leans and grows with it as if they were one
  attachedMatrix(code, host, t) {
    const atRest = { height: 0, lean: [0, 0] };
    const hostHome = this.poseMatrix(host, { at: this.home(host).at, ...atRest });
    const pieceHome = this.poseMatrix(code, { at: this.home(code).at, ...atRest });
    return this.matrix(host, t).multiply(hostHome.invert()).multiply(pieceHome);
  }

  // the soft body of a piece follows the one of the country it is glued to: without this a crack opens along the
  // border whenever they jump
  sharedLag(code, host) {
    const atRest = { height: 0, lean: [0, 0] };
    const key = this.shot.name + '|' + code + '|' + host;
    return ((this.sharedLags ??= {})[key] ??= (() => {
      const lag = this.shot.lag?.[host] ?? {};
      const [x, y, z, w] = this.countries[host].lagAxis(lag);
      const e = this.poseMatrix(host, { at: this.home(host).at, ...atRest })
        .invert()
        .multiply(this.poseMatrix(code, { at: this.home(code).at, ...atRest })).elements;
      return {
        seconds: lag.seconds,
        axis: [e[0] * x + e[1] * y, e[4] * x + e[5] * y, (e[12] * x + e[13] * y) * w + z, w],
      };
    })());
  }

  // frame at the centre of the mouth: for whoever eats, spits or blows
  mouthFrame(code, t) {
    const country = this.countries[code];
    const face = country.face;
    const size = this.sizeOf(code, this.motion(code, t));
    return this.matrix(code, t).multiply(standAt(face[0], face[1] - face[2] * 1.72, country.top, EARTH_R / size));
  }

  poseMatrix(code, motion) {
    if (motion.matrix) return motion.matrix.clone();
    const home = this.home(code);
    const size = this.sizeOf(code, motion);
    const matrix = standAt(motion.at[0], motion.at[1], motion.height);
    const angle = Math.hypot(motion.lean[0], motion.lean[1]);
    if (angle > 1e-5)
      matrix.multiply(scratch.makeRotationAxis(vec3(-motion.lean[1] / angle, motion.lean[0] / angle, 0), angle));
    if (motion.turn) matrix.multiply(scratch.makeRotationZ(motion.turn));
    if (motion.roll) matrix.multiply(scratch.makeRotationY(motion.roll));
    if (!motion.upright) matrix.multiply(home.rotation);
    return matrix.multiply(
      scratch.makeScale(size * (motion.scaleXY ?? 1), size * (motion.scaleXY ?? 1), size * (motion.scaleZ ?? 1)),
    );
  }

  matrix(code, t) {
    return this.poseMatrix(code, this.motion(code, t));
  }

  placeCountries(t) {
    for (const code of this.cast) {
      const motion = this.motion(code, t);
      const country = this.countries[code];
      const shot = this.shot;
      country.eyeTilt = motion.eyeTilt ?? shot.eyeTilt ?? 40;
      if (country.skins.length > 1) country.wearSkin(motion.skin ?? 0);
      country.setScale(this.sizeOf(code, motion), {
        water: shot.water !== false && !motion.flying,
        flat: !!motion.flat,
        thick: motion.thick ?? 1,
      });
      if (!!motion.flying !== country.showsUnderside) country.showUnderside(!!motion.flying);
      const lag = motion.lag ?? shot.lag?.[code] ?? {};
      country.setBody(x => this.matrix(code, x), t, lag.sharedWith ? this.sharedLag(code, lag.sharedWith) : lag);
      if (country.visible !== !motion.hidden) country.show(!motion.hidden);
    }
  }

  // --- the voice moves the mouth: who speaks each line is written in story.voices
  voice(code, t, full) {
    let result = null;
    for (const [line, who] of Object.entries(this.story.voices ?? {})) {
      const timing = this.timing[line];
      if (who !== code || !timing || t < timing.start - 0.1 || t > timing.end + 0.14) continue;
      const lips = this.lipSync[line];
      let open = 0;
      let round = 0;
      let wide = 0;
      if (lips) {
        const x = (t - lips.start) / lips.step;
        const j = Math.floor(x);
        const f = x - j;
        const sample = k => (j < 0 || j + 1 >= lips[k].length ? 0 : mix(lips[k][j], lips[k][j + 1], f));
        lips.gain ??= Math.min(2, Math.max(1, 0.86 / Math.max(...lips.open)));
        open = Math.pow(lips.gain * Math.max(0, sample('open')), 0.6);
        round = sample('round');
        wide = sample('wide');
      } else {
        const word = timing.words.find(word => t >= word[1] && t <= word[2]);
        if (word) {
          const u = (t - word[1]) / Math.max(0.06, word[2] - word[1]);
          open = 0.75 * Math.abs(Math.sin(u * Math.PI * Math.max(1, Math.round(word[0].length / 3))));
          wide = 0.3 * Math.sin(t * 9);
        }
      }
      result = {
        open,
        round,
        wide,
        weight: ramp(t, timing.start - 0.08, timing.start + 0.02) * (1 - ramp(t, timing.end - 0.02, timing.end + 0.12)),
      };
    }
    if (full) return result;
    return result ? result.open * result.weight : 0;
  }

  face(code, t) {
    const face = expressionAt(this.shot.faces?.[code] ?? this.story.faces?.[code], t);
    const voice = this.voice(code, t, true);
    const seed = code.charCodeAt(0) * 7 + code.charCodeAt(1) * 13;
    let blink = 0;
    const blinks = this.shot.blinks?.[code] ?? this.story.blinks?.[code];
    const addBlink = b => {
      const d = t - b;
      if (d > 0 && d < 0.2) blink = Math.max(blink, d < 0.06 ? d / 0.06 : 1 - (d - 0.06) / 0.14);
    };
    if (blinks) blinks.forEach(addBlink);
    else {
      const i = Math.floor((t + (seed % 3)) / 2.9);
      for (const j of [i - 1, i]) addBlink(j * 2.9 - (seed % 3) + 1.3 * (0.5 + 0.5 * noise1(j * 3.7, seed)));
    }
    face.close = Math.max(face.close, blink);
    face.look = [face.look[0] + 0.05 * noise1(t * 2.3, seed), face.look[1] + 0.04 * noise1(t * 2.1, seed + 7)];
    if (voice) {
      const strength = this.story.mouthStrength?.[code] ?? 1.03;
      face.open = mix(face.open, strength * voice.open + 0.02, voice.weight);
      face.round = mix(face.round, Math.min(0.95, 1.05 * voice.round), voice.weight);
      face.mouthWidth = mix(face.mouthWidth, 1.1 * (1 + 0.14 * voice.wide - 0.06 * voice.round), voice.weight);
      face.smile += voice.weight * (0.22 * voice.wide - 0.1 * voice.round);
      face.brows = [face.brows[0] + 0.28 * voice.open * voice.weight, face.brows[1]];
      face.lidBottom += 0.1 * voice.open * voice.weight;
    }
    return face;
  }

  // --- splashing water
  shoreline(code, t, options = {}) {
    const country = this.countries[code];
    const matrix = this.matrix(code, t);
    const size = this.sizeOf(code, this.motion(code, t));
    const border = country.outline;
    const points = [];
    const A = vec3();
    const B = vec3();
    const radius = EARTH_R / size;
    const step = options.step ?? 3;
    for (let i = 0; i < border.length; i += 5 * step) {
      if (
        options.toward &&
        border[i + 2] * options.toward[0] + border[i + 3] * options.toward[1] < (options.min ?? 0.1)
      )
        continue;
      if (options.inside && !options.inside(border[i], border[i + 1])) continue;
      toSphere(border[i], border[i + 1], 0, A, radius).applyMatrix4(matrix);
      if (options.only !== false && this.world.shoreDistance(toMap(A)) < 0) continue;
      toSphere(border[i] + border[i + 2] * 0.02, border[i + 1] + border[i + 3] * 0.02, 0, B, radius).applyMatrix4(
        matrix,
      );
      const N = B.clone().sub(A).normalize();
      const q = toMap(A);
      points.push({ point: toSphere(q[0], q[1], 0.004), normal: N });
    }
    return points;
  }

  // a splash: a crown of water around a country at second t. strength: 1 normal, 2 huge
  splash(spray, code, t, strength = 1, options = {}) {
    const size = this.sizeOf(code, this.motion(code, t));
    const density = this.job.droplets ?? 1;
    const shoreline = this.shoreline(code, t + 0.001, options);
    if (!shoreline.length) return;
    spray.crown(shoreline, t, (900 + 2600 * size) * strength * strength * density, {
      jets: 60 + 45 * size,
      up: (1.05 + 0.55 * size) * Math.sqrt(strength),
      out: (0.45 + 0.3 * size) * Math.sqrt(strength),
      radius: (0.0045 + 0.0032 * size) * Math.sqrt(strength),
      mist: (18 + 45 * size) * strength,
      mistRadius: 0.022 + 0.023 * size,
      ...options,
    });
  }

  // the wake of a country running between seconds start and end
  wake(spray, code, start, end, strength = 1) {
    const density = this.job.droplets ?? 1;
    for (let t = start; t < end; t += 0.02) {
      const M = this.matrix(code, t);
      const M2 = this.matrix(code, t + 0.01);
      const velocity = vec3().setFromMatrixPosition(M2).sub(vec3().setFromMatrixPosition(M)).multiplyScalar(100);
      const speed = velocity.length();
      if (speed < 0.25) continue;
      const q = toMap(vec3().setFromMatrixPosition(M));
      const q2 = toMap(vec3().setFromMatrixPosition(M2));
      const d = [q2[0] - q[0], q2[1] - q[1]];
      const m = Math.hypot(...d) || 1;
      const shoreline = this.shoreline(code, t, { toward: [d[0] / m, d[1] / m], min: 0.35 });
      const size = this.sizeOf(code, this.motion(code, t));
      if (shoreline.length)
        spray.crown(shoreline, t, (15 + 45 * size) * strength * density * clamp(speed / 2), {
          jets: 22,
          up: (0.8 + 0.25 * size) * strength,
          out: 0.5 + 0.15 * size,
          radius: 0.0045 + 0.0024 * size,
          mist: 4 * strength,
          mistRadius: 0.022 + 0.015 * size,
          velocity: velocity.multiplyScalar(0.82),
        });
    }
  }

  buildSplashes(shot) {
    const spray = new Spray();
    shot.allHits = [...(shot.hits ?? [])];
    const addSplash = (code, t, strength) => {
      const prop = this.motion(code, t);
      const size = this.sizeOf(code, prop);
      this.splash(spray, code, t, strength);
      for (const [a, b, z] of [
        [-0.12, -0.85, 1.2],
        [0.68, 0.02, 1],
        [-0.68, 0.02, 1],
      ])
        shot.allHits.push({
          t,
          duration: 0.035,
          x: prop.at[0] + a * size,
          y: prop.at[1] + b * size,
          radius: 0.13 + 0.07 * size,
          force: -1.15 * strength * z * Math.min(1, 0.35 + 0.5 * size),
          foam: 0.09,
        });
    };
    for (const code of this.cast) {
      for (const t of shot.splashes?.[code] ?? touchSplashes(shot.move?.[code])) {
        const [x, z] = Array.isArray(t) ? t : [t, 1];
        if (x > shot.start - 0.8 && x < shot.end) addSplash(code, x, z);
      }
    }
    for (const [code, a, b, f] of shot.wakes ?? []) this.wake(spray, code, a, b, f);
    for (const f of [shot.spray].flat()) f?.(spray, this, shot);
    if (spray.births.length) this.sprays[shot.name] = spray.build();
  }

  // --- everything gets mounted in the renderer
  mount(renderer) {
    this.renderer = renderer;
    renderer.solidScene.add(this.earth.land);
    renderer.seaScene.add(this.earth.sea);
    const sea = this.earth.seaUniforms;
    sea.uOpaque.value = renderer.solidTarget.texture;
    sea.uDepth.value = renderer.solidTarget.depthTexture;
    sea.uReflection.value = renderer.reflection.texture;
    for (const country of this.allCountries) {
      renderer.solidScene.add(...country.solid);
      renderer.shadowScene.add(...country.shadow);
    }
    for (const object of [...Object.values(this.signs), ...this.props]) {
      for (const mesh of [object.solid].flat()) if (mesh) renderer.solidScene.add(mesh);
      for (const mesh of [object.shadow].flat()) if (mesh) renderer.shadowScene.add(mesh);
    }
    for (const shot of this.usedShots) for (const board of shot.boardObjects) renderer.solidScene.add(board.solid);
    for (const spray of Object.values(this.sprays)) {
      renderer.sprayScene.add(spray.solid);
      spray.uniforms.uDepth.value = renderer.solidTarget.depthTexture;
    }
  }

  light(t) {
    const options = { ...this.story.light, ...this.shotAt(t).light, ...this.job.light };
    const azimuth = rad(options.az ?? -106);
    const elevation = rad(options.el ?? 28);
    return {
      sun: vec3(Math.sin(azimuth) * Math.cos(elevation), -Math.cos(azimuth) * Math.cos(elevation), Math.sin(elevation)),
      radius: options.radius ?? 0.03,
      color: vec3(...(options.color ?? [4.1, 3.42, 2.55])),
      sky: options.sky ?? 1.28,
      bounce: vec3(...(options.bounce ?? [0.11, 0.12, 0.13])),
      air: options.air ?? 1,
      threshold: 1.25,
    };
  }

  // --- the camera
  // each row: second, point looked at (x, y, z), distance, how far from above (degrees), from which side (degrees)
  // and, optionally, the field of view
  camera(t) {
    const shot = this.shot;
    const view = typeof shot.camera === 'function' ? shot.camera(t, this) : curve(t, shot.camera);
    const handheld = shot.handheld ?? 1;
    const distance = view[3];
    const unit = distance / 5;
    const drift = [
      handheld * 0.01 * noise1(t * 1.1, 1),
      handheld * 0.01 * noise1(t * 1.3, 2),
      handheld * 0.35 * noise1(t * 0.9, 3),
      handheld * 0.45 * noise1(t * 0.8, 4),
    ];
    const offset = [0, 0, 0];
    const add = (w, k) => {
      for (let i = 0; i < 3; i++) offset[i] += (w[i] ?? 0) * k * unit;
    };
    if (shot.whipIn && t < shot.start + WHIP) add(shot.whipIn, Math.max(0, 1 - (t - shot.start) / WHIP) ** 2.6);
    if (shot.whipOut && t > shot.end - WHIP) add(shot.whipOut, Math.max(0, (t - shot.end + WHIP) / WHIP) ** 2.6);
    for (const [t0, f = 1] of shot.shakes ?? []) {
      const x = t - t0;
      if (x > 0 && x < 1.2) {
        offset[1] += 0.045 * f * unit * Math.exp(-x * 6.3) * Math.sin(x * 46);
        offset[0] += 0.028 * f * unit * Math.exp(-x * 6.3) * Math.sin(x * 40 + 1);
      }
    }
    return this.lookAt(
      [view[0] + offset[0] + drift[0] * unit, view[1] + offset[1] + drift[1] * unit, view[2] ?? 0],
      distance + offset[2],
      view[4] + drift[2],
      view[5] + drift[3],
      { fov: view[6], focus: shot.focus?.(t, this) },
    );
  }

  lookAt(point, distance, el, az, options = {}) {
    const frame = standAt(point[0], point[1], point[2] || 0);
    const azimuth = rad(az);
    const elevation = rad(el);
    const q = vec3(
      Math.sin(azimuth) * Math.cos(elevation),
      -Math.cos(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
    ).multiplyScalar(distance);
    const pos = q.applyMatrix4(frame);
    const target = vec3().setFromMatrixPosition(frame);
    const up = vec3().setFromMatrixColumn(frame, 2);
    shared.uGrid.value.set(point[0], point[1], 9, 3.4);
    let focus = distance * 0.985;
    if (options.focus) {
      const z = vec3().subVectors(target, pos).normalize();
      focus = toSphere(...options.focus)
        .sub(pos)
        .dot(z);
    }
    return {
      pos,
      target,
      up,
      fov: options.fov ?? 39.6,
      aperture: options.aperture ?? distance * (this.job.aperture ?? this.shot?.aperture ?? 0.0052),
      focus,
      center: target.clone(),
      radius: options.radius ?? Math.max(1.0, distance * 0.62),
    };
  }

  // low clouds, never in front of the countries
  updateSky(t) {
    const clouds = { ...this.story.clouds, ...this.shot.clouds, ...this.job.clouds };
    shared.uCloudParams.value.set(
      clouds.bottom ?? 0.07,
      clouds.top ?? 0.205,
      clouds.scale ?? 1.55,
      clouds.density ?? 34,
    );
    shared.uCloudBase.value.x = clouds.base ?? 0.4;
    const spots = [];
    for (const code of this.cast) {
      const motion = this.motion(code, t);
      spots.push([motion.at[0], motion.at[1], 0.95 * this.sizeOf(code, motion) + 0.35, -1]);
    }
    const view = typeof this.shot.camera === 'function' ? this.shot.camera(t, this) : curve(t, this.shot.camera);
    spots.push([view[0], view[1] - view[3] * 0.42, view[3] * 0.4, -1]);
    for (const spot of (typeof this.shot.clearSky === 'function' ? this.shot.clearSky(t) : this.shot.clearSky) ?? [])
      spots.unshift([spot[0], spot[1], spot[2], spot[3] ?? -1]);
    shared.uCloudSpots.value.forEach((v, i) => v.set(...(spots[i] ?? [0, 0, 1, 0])));
  }

  // --- what the renderer asks for at every pass
  poseAt(t) {
    const shot = this.shot;
    shared.uCrestSize.value.x = 0;
    shared.uCradlePlane.value.w = 0;
    shot.giantWave?.(t, this);
    this.placeCountries(t);
    for (const code of this.cast) {
      const country = this.countries[code];
      country.setFace(this.face(code, t));
      country.uniforms.uLocalTime.value = t;
    }
    this.placeSigns(t);
    shot.animate?.(t, this);
    for (const prop of this.props) if (prop.shot === shot) prop.move?.(t, this);
    this.placeBoards(t);
    this.updateSky(t);
    return this.camera(t);
  }

  // --- road signs
  // shot.signs = { name: { width, stops: [
  //   { on: 'IS', at: [lat, lon] },                                          planted on a country...
  //   { start, end, on: 'IS', at: [lat, lon], turns: 3, height: 0.3 },       ...jumps to another place on it...
  //   { start, end, point: [x, y] },                                         ...or on the map
  // ] } }
  // turns: half turns in the air (odd = it lands showing the back)
  signBase(stop, instant) {
    const code = stop.on;
    if (!code) {
      const p = stop.place
        ? this.place(...stop.place)
        : typeof stop.point === 'function'
          ? stop.point(this)
          : stop.point;
      return standAt(p[0], p[1], (stop.lift ?? 0.01) + (this.world.name === 'ocean' ? 0 : this.world.groundHeight(p)));
    }
    const country = this.countries[code];
    const local = stop.at ? this.localPoint(code, ...stop.at) : (stop.local ?? [0, 0]);
    const offset = stop.offset ?? [0, 0];
    const at = [local[0] + offset[0], local[1] + offset[1]];
    const z = country.top + 0.01;
    return instant === null
      ? country.frameAt(at[0], at[1], z)
      : this.matrix(code, instant).multiply(
          standAt(at[0], at[1], z, EARTH_R / this.sizeOf(code, this.motion(code, instant))),
        );
  }

  placeSigns(t) {
    for (const [name, spec] of Object.entries(this.shot.signs ?? {})) {
      const sign = this.signs[name];
      const stops = spec.stops ?? [spec];
      if (!sign) throw new Error(`sign "${name}" is not among the signs of the story`);
      const visible = t >= (spec.visible?.[0] ?? -9) && t < (spec.visible?.[1] ?? 1e9);
      sign.show(visible);
      if (!visible) continue;
      let i = 0;
      let halfTurns = 0;
      while (i + 1 < stops.length && t >= stops[i + 1].end) {
        i++;
        halfTurns += stops[i].turns ?? 0;
      }
      const stop = stops[i];
      const next = stops[i + 1];
      const width = spec.width ?? 0.5;
      const leaning = spec.lean ?? 0.26;
      const PI = Math.PI;
      if (next && t >= next.start) {
        const u = clamp((t - next.start) / (next.end - next.start));
        const A = toMap(vec3().setFromMatrixPosition(this.signBase(stop, next.start)));
        const B = toMap(vec3().setFromMatrixPosition(this.signBase(next, next.end)));
        const p = mixArray(A, B, u);
        p[1] -= (next.arc ?? (0.42 * width) / 0.76) * Math.sin(PI * u);
        sign.place(standAt(p[0], p[1], p[2] + (next.height ?? 0.3) * 4 * u * (1 - u)), width, {
          spin: PI * (halfTurns + (next.turns ?? 0) * smootherRamp(u, 0.18, 0.74)),
          lean: leaning - 0.28 * Math.sin(u * PI),
          roll: (i % 2 ? -0.15 : 0.15) * Math.sin(u * 6.28),
          squash: 1 + 0.12 * Math.exp(-u * 9),
          yaw: spec.yaw ?? 0,
        });
        continue;
      }
      const t0 = i ? stop.end : (spec.plantedAt ?? -9);
      const crouch = next ? 0.18 * ramp(t, next.start - 0.16, next.start - 0.02) : 0;
      const quiver = (a, f, m) =>
        wobble(t, t0, a, f, m) + (spec.shakes ?? []).reduce((x, y) => x + wobble(t, y, a * 0.5, f, m), 0);
      sign.place(this.signBase(stop, null), width, {
        spin: PI * halfTurns,
        lean: leaning,
        yaw: spec.yaw ?? 0,
        bend: [quiver(0.22, 25, 4.6), -quiver(0.27, 21, 4.6) + 0.3 * crouch],
        squash: 1 - quiver(0.23, 30, 8) - crouch,
        roll: quiver(0.11, 18, 4.6),
      });
    }
  }

  placeBoards(t) {
    for (const board of this.shot.boardObjects) {
      const spec = board.spec;
      const visible = t > spec.start && t < spec.end;
      board.show(visible);
      if (!visible) continue;
      const entering = t - spec.start > 0 ? 1 - Math.exp(-10 * (t - spec.start)) * Math.cos(16 * (t - spec.start)) : 0;
      const leaving = ramp(t, spec.end - 0.24, spec.end - 0.02);
      const away = 1 - entering;
      const [runStart, runEnd] = spec.run ?? [spec.start + 0.1, spec.end - 0.5];
      board.count(
        t,
        spec.value,
        spec.flips ?? [6, 18, 27, 36, 44, 50].slice(0, spec.cells),
        spec.progress ?? (x => clamp((x - runStart) / (runEnd - runStart)) ** 1.6),
        runStart,
        runEnd,
      );
      board.place(
        spec.x ?? 540,
        (spec.y ?? 278) - 520 * away - 720 * leaving * leaving,
        (spec.scale ?? 0.98) + 0.05 * clamp(1 - Math.abs(t - runEnd - 0.02) / 0.085),
        0.1 + 0.55 * away - 0.5 * leaving,
        0.05 * Math.sin(t * 2.3) + 0.1 * away,
        0.03 * Math.sin(t * 3.1) * (1 + 3 * Math.abs(away)) + wobble(t, runEnd, 0.03, 30, 7),
      );
    }
  }

  show(shot) {
    for (const country of this.allCountries) country.show(false);
    for (const code of this.cast) this.countries[code].show(true);
    for (const sign of Object.values(this.signs)) sign.show(false);
    for (const prop of this.props) prop.show(prop.shot === shot);
    for (const [name, spray] of Object.entries(this.sprays)) spray.solid.visible = name === shot.name;
    for (const other of this.usedShots) for (const board of other.boardObjects) board.show(false);
    this.world.use();
  }

  waterRect(shot) {
    if (Array.isArray(shot.water)) return shot.water;
    const view =
      typeof shot.camera === 'function'
        ? shot.camera((shot.start + shot.end) / 2, this)
        : curve((shot.start + shot.end) / 2, shot.camera);
    const side = shot.waterSize ?? Math.max(4.6, Math.min(8, view[3] * 1.05));
    return [view[0] - side / 2, view[1] - side * 0.52, side];
  }

  prepare(t) {
    const shot = this.shotAt(t);
    if (this.shot !== shot || t < this.water.time - 1e-4) {
      this.enter(shot);
      this.show(shot);
      const start = shot.start - (shot.preroll ?? 0.35);
      this.water.setRect(...this.waterRect(shot));
      shared.uCrestSize.value.x = 0;
      shot.giantWave?.(start, this);
      this.placeCountries(start);
      this.water.reset(this.three, start);
    }
    this.water.advanceTo(
      this.three,
      t,
      x => {
        shot.giantWave?.(x, this);
        this.placeCountries(x);
        const [push, foam] = shot.waterPush?.(x) ?? this.push(x);
        this.water.uniforms.uStep.value.z = push;
        this.water.uniforms.uFoamBirth.value = foam;
      },
      x => shot.allHits.filter(hit => x >= hit.t && x < hit.t + (hit.duration ?? 0.035)).slice(0, 6),
    );
  }

  // how much a country pushes the water and how much foam it makes: a fast one would make too much, a white sheet,
  // so it lowers itself. It can be set by hand in the shot: waterPush: t => [strength, foam]
  push(x) {
    let v = 0;
    for (const code of this.cast) {
      const a = this.motion(code, x - 0.015).at;
      const b = this.motion(code, x + 0.015).at;
      v = Math.max(v, Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.03);
    }
    const k = ramp(v, 0.4, 1.6);
    return [mix(0.42, 0.27, k), mix(1, 0.4, k)];
  }

  passes(t, count) {
    const shot = this.shotAt(t);
    const whipping = (shot.whipIn && t < shot.start + WHIP + 0.02) || (shot.whipOut && t > shot.end - WHIP - 0.02);
    const quick = (shot.fast ?? []).some(([a, b]) => t > a && t < b);
    return whipping ? count * 3 : quick ? Math.round(count * 1.6) : count;
  }

  text(t) {
    return this.captions.draw(t);
  }

  // --- layout check: where eyes and mouths fall on screen, in 1080 x 1920 points
  projector(view) {
    const z = vec3().subVectors(view.pos, view.target).normalize();
    const x = vec3().crossVectors(view.up, z).normalize();
    const y = vec3().crossVectors(z, x);
    const f = 960 / Math.tan((view.fov * Math.PI) / 360);
    return P => {
      const q = P.clone().sub(view.pos);
      const d = -q.dot(z);
      return [540 + (q.dot(x) / d) * f, 960 - (q.dot(y) / d) * f, f / d];
    };
  }

  facesOnScreen(t) {
    this.prepareWithoutWater(t);
    const view = this.poseAt(t);
    const project = this.projector(view);
    const out = {};
    for (const code of this.cast) {
      const country = this.countries[code];
      if (country.faceless) continue;
      const face = country.face;
      const top = country.top;
      const scale = country.scale;
      const locate = (x, y, z, r) => {
        const q = project(country.pointAt(x, y, z));
        return [q[0], q[1], r * scale * q[2]];
      };
      out[code] = {
        eyes: [-1, 1].map(l => locate(face[0] + l * face[3], face[1], top + face[2] * 0.7, face[2] * 1.05)),
        mouth: locate(face[0], face[1] - face[2] * 1.72, top, face[4] * 1.15),
      };
    }
    return out;
  }

  prepareWithoutWater(t) {
    const shot = this.shotAt(t);
    if (this.shot !== shot) {
      this.enter(shot);
      this.show(shot);
    }
  }
}

async function loadImage(name) {
  const blob = await (await fetch('data/common/' + name)).blob();
  return createImageBitmap(blob);
}
