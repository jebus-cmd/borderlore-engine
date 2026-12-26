// Ready-made gestures with props: a pen that signs along a border and leaves its ink there, and the crumbs that fly
// when something is bitten.
//
//   async prepare(scene) {
//     signature = scene.add(await new Signature().load());
//     crumbs = scene.add(await new Crumbs(18).load());
//   },
//   animate(t, scene) {
//     // the pen runs along the border of Norway between two seconds, and the ink moves with the country
//     signature.trace(t, scene, 'NO', { start: 2.0, end: 3.8, from: [-0.6, 0.5], amount: 0.92 });
//     // Great Britain bites at second 4.5
//     crumbs.burst(t, [4.5], scene, (scene, t0) => scene.mouthFrame('GB', t0));
//   }
import { THREE, vec3, EARTH_R, clamp, mix, ramp, arc, wobble, standAt } from './base.js';
import { Prop, lathe, tube, ball } from './props.js';
import { smootherRamp } from './faces.js';

// steps along the ink, sides of its section, how much it bulges (1 = a rope)
const INK_STEPS = 460;
const INK_SIDES = 6;
const INK_BULGE = 0.24;

// --- the pen: the nib at (0, 0, 0), one unit tall
export function pen({ color = '#a51408' } = {}) {
  const nib = lathe([
    [0, 0],
    [0.0045, 0.004],
    [0.01, 0.03],
    [0.021, 0.085],
    [0.03, 0.135],
    [0.031, 0.165],
  ]);
  nib.scale(1, 0.55, 1);
  nib.computeVertexNormals();
  return [
    { shape: nib, material: 'brass', color: '#d9ab52', rough: 0.24, dirt: 0.12, bump: 0 },
    {
      shape: tube(
        [
          [0, -0.0045, 0.012],
          [0, -0.0118, 0.06],
          [0, -0.0165, 0.098],
        ],
        0.0016,
        20,
      ),
      material: 'rubber',
      color: '#0c0b0c',
    },
    { shape: ball(0.0052, 0, -0.015, 0.1), material: 'rubber', color: '#0c0b0c' },
    {
      shape: lathe([
        [0, 0.15],
        [0.03, 0.15],
        [0.034, 0.158],
        [0.036, 0.175],
        [0.0385, 0.24],
        [0.0425, 0.295],
        [0.0425, 0.305],
        [0, 0.305],
      ]),
      material: 'rubber',
      color: '#121216',
      rough: 0.16,
      gloss: 0.055,
      dirt: 0.05,
      bump: 0,
    },
    {
      shape: lathe([
        [0, 0.302],
        [0.0465, 0.302],
        [0.0485, 0.307],
        [0.0485, 0.32],
        [0.0465, 0.325],
        [0, 0.325],
      ]),
      material: 'brass',
      rough: 0.2,
      dirt: 0.1,
    },
    {
      shape: lathe([
        [0, 0.322],
        [0.0455, 0.322],
        [0.049, 0.38],
        [0.0515, 0.52],
        [0.0505, 0.68],
        [0.046, 0.84],
        [0.044, 0.872],
        [0, 0.872],
      ]),
      material: 'enamel',
      color,
      rough: 0.13,
      gloss: 0.06,
      dirt: 0.1,
      bump: 0,
    },
    {
      shape: lathe([
        [0, 0.868],
        [0.045, 0.868],
        [0.047, 0.873],
        [0.047, 0.886],
        [0.045, 0.891],
        [0, 0.891],
      ]),
      material: 'brass',
      rough: 0.2,
      dirt: 0.1,
    },
    {
      shape: lathe([
        [0, 0.888],
        [0.0425, 0.888],
        [0.0395, 0.93],
        [0.032, 0.968],
        [0.019, 0.992],
        [0.006, 1],
        [0, 1],
      ]),
      material: 'enamel',
      color,
      rough: 0.13,
      gloss: 0.06,
      dirt: 0.1,
      bump: 0,
    },
  ];
}

export class Signature {
  constructor({ width = 0.05, ink = '#0b0f26', color, size = 1.18 } = {}) {
    this.options = { width, ink, color, size };
  }

  async load() {
    const geometry = (this.geometry = new THREE.BufferGeometry());
    const count = (INK_STEPS + 1) * (INK_SIDES + 1);
    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    const index = [];
    for (let i = 0; i < INK_STEPS; i++)
      for (let j = 0; j < INK_SIDES; j++) {
        const a = i * (INK_SIDES + 1) + j;
        index.push(a, a + 1, a + INK_SIDES + 1, a + 1, a + INK_SIDES + 2, a + INK_SIDES + 1);
      }
    geometry.setIndex(index);
    this.ink = await new Prop([
      { shape: geometry, material: 'paint', color: this.options.ink, rough: 0.2, gloss: 0.06, dirt: 0.15, bump: 0 },
    ]).load();
    this.pen = await new Prop(pen({ color: this.options.color })).load();
    this.solid = [...this.ink.solid, ...this.pen.solid];
    this.shadow = [...this.ink.shadow, ...this.pen.shadow];
    return this;
  }

  show(on) {
    this.ink.show(on);
    this.pen.show(on);
  }

  // the path: the border of a country, starting near the point "from" (in country units), in the given direction,
  // for the fraction "amount"; slightly smoothed, like a hand that writes
  path(scene, code, { from = [-1, 0], direction = 1, amount = 1 }) {
    const country = scene.countries[code];
    const border = country.outline;
    const [offset, count] = country.data.rings[0];
    const points = [];
    for (let i = 0; i < count; i++) points.push([border[(offset + i) * 5], border[(offset + i) * 5 + 1]]);
    let nearest = 0;
    let best = 1e9;
    points.forEach((point, i) => {
      const d = Math.hypot(point[0] - from[0], point[1] - from[1]);
      if (d < best) {
        best = d;
        nearest = i;
      }
    });
    const smooth = [];
    for (let i = 0; i <= count * amount; i++) {
      const mean = [0, 0];
      const reach = 9;
      for (let e = -reach; e <= reach; e++) {
        const point = points[(((nearest + direction * i + e) % count) + count) % count];
        mean[0] += point[0] / (2 * reach + 1);
        mean[1] += point[1] / (2 * reach + 1);
      }
      smooth.push(mean);
    }
    const lengths = [0];
    for (let i = 1; i < smooth.length; i++)
      lengths.push(lengths[i - 1] + Math.hypot(smooth[i][0] - smooth[i - 1][0], smooth[i][1] - smooth[i - 1][1]));
    const total = lengths[lengths.length - 1];
    const path = [];
    let i = 0;
    for (let e = 0; e <= INK_STEPS; e++) {
      const target = (total * e) / INK_STEPS;
      while (i + 2 < lengths.length && lengths[i + 1] < target) i++;
      const u = clamp((target - lengths[i]) / (lengths[i + 1] - lengths[i] || 1));
      path.push([mix(smooth[i][0], smooth[i + 1][0], u), mix(smooth[i][1], smooth[i + 1][1], u)]);
    }
    return path;
  }

  // start, end: when it signs. arrive: how long before that it comes down. hiddenAt: when the ink disappears (it
  // stays by default). ease: how time runs along the path (x => x)
  trace(
    t,
    scene,
    code,
    {
      start,
      end,
      arrive = 0.34,
      hiddenAt = 1e9,
      from,
      direction,
      amount,
      ease = x => x,
      above = 0.02,
      enterFrom = [1.6, 0.6, 1.5],
      exitTo = [1.9, 0.8, 1.9],
    },
  ) {
    this.track ??= this.path(scene, code, { from, direction, amount });
    const country = scene.countries[code];
    const scale = country.scale;
    const u = ease(clamp((t - start) / (end - start)));
    const drawn = Math.min(INK_STEPS, Math.floor(u * INK_STEPS));
    const half = this.options.width / 2;
    const lift = above / scale;
    this.ink.show(t > start && t < hiddenAt);
    if (t > start && t < hiddenAt) {
      const points = this.track.map(p => country.pointAt(p[0], p[1], country.groundHeight(p[0], p[1]) + lift));
      const forward = vec3();
      const across = vec3();
      const up = vec3();
      for (let i = 0; i <= INK_STEPS; i++) {
        const point = points[i];
        forward.subVectors(points[Math.min(INK_STEPS, i + 2)], points[Math.max(0, i - 2)]).normalize();
        up.set(point.x, point.y, point.z + EARTH_R).normalize();
        across.crossVectors(forward, up).normalize();
        const width =
          half *
          (0.8 + 0.3 * Math.sin(i * 0.11 + 1.2 * Math.sin(i * 0.037))) *
          Math.min(1, i / 8 + 0.2) *
          (u >= 1 ? 1 : Math.min(1, (drawn - i) / 5 + 0.35));
        for (let j = 0; j <= INK_SIDES; j++) {
          const angle = (Math.PI * j) / INK_SIDES;
          const x = Math.cos(angle);
          const z = Math.sin(angle);
          const k = (i * (INK_SIDES + 1) + j) * 3;
          this.positions[k] = point.x + across.x * x * width + up.x * z * width * INK_BULGE;
          this.positions[k + 1] = point.y + across.y * x * width + up.y * z * width * INK_BULGE;
          this.positions[k + 2] = point.z + across.z * x * width + up.z * z * width * INK_BULGE;
          const nx = across.x * x * 0.5 + up.x * z;
          const ny = across.y * x * 0.5 + up.y * z;
          const nz = across.z * x * 0.5 + up.z * z;
          const norm = Math.hypot(nx, ny, nz) || 1;
          this.normals[k] = nx / norm;
          this.normals[k + 1] = ny / norm;
          this.normals[k + 2] = nz / norm;
        }
      }
      this.geometry.getAttribute('position').needsUpdate = this.geometry.getAttribute('normal').needsUpdate = true;
      this.geometry.setDrawRange(0, Math.max(0, drawn) * INK_SIDES * 6);
      this.ink.uModel.value.identity();
    }
    const visible = t > start - arrive && t < end + 0.5;
    this.pen.show(visible);
    if (!visible) return this;
    const here = this.track[Math.min(INK_STEPS, Math.max(0, Math.round(u * INK_STEPS)))];
    const next = this.track[Math.min(INK_STEPS, Math.round(u * INK_STEPS) + 6)];
    const point = country.pointAt(here[0], here[1], country.groundHeight(here[0], here[1]) + lift);
    const entering = 1 - ramp(t, start - arrive, start);
    const leaving = clamp((t - end) / 0.42) ** 1.5;
    const offset = [0, 1, 2].map(i => enterFrom[i] * entering + exitTo[i] * leaving);
    const normal = vec3(point.x, point.y, point.z + EARTH_R).normalize();
    const east = vec3(1, 0, -normal.x / normal.z).normalize();
    const north = vec3().crossVectors(normal, east);

    // which way it leans: always to the right and away from the country, so that it never covers the face; and it
    // follows the hand a little
    const heightOnMap = clamp(here[1] / (0.7 * (here[1] > 0 ? country.box[3] : -country.box[1])), -1, 1);
    const blend = (heightOnMap + 1) / 2;
    const writing = t > start && t < end ? 1 : 0;
    const axis = vec3(mix(0.8, 0.82, blend), mix(-0.52, 0.28, blend), mix(0.4, 0.52, blend))
      .normalize()
      .addScaledVector(vec3(next[0] - here[0], next[1] - here[1], 0).normalize(), 0.13 * writing)
      .normalize();
    const frame = new THREE.Matrix4()
      .makeBasis(east, north, normal)
      .setPosition(
        point.addScaledVector(east, offset[0]).addScaledVector(north, offset[1]).addScaledVector(normal, offset[2]),
      )
      .multiply(
        new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(vec3(0, 0, 1), axis)),
      );
    this.pen.place(frame, this.options.size, {
      lean: 0.05 * Math.sin(t * 31) * writing,
      roll: 0.05 * Math.sin(t * 27 + 1) * writing,
      turn: 0.25 * Math.sin(t * 2.1),
    });
    return this;
  }
}

// --- crumbs: stones, soil and grass that fly from a bite or a tear and fall back
export class Crumbs {
  constructor(
    count = 18,
    { colors = ['#6b5136', '#8a6b48', '#4d3a26', '#a08560', '#2f7a34', '#b3241c'], size = 0.034, seed = 5 } = {},
  ) {
    this.count = count;
    this.options = { colors, size };
    let state = seed * 7919 + 1;
    this.random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  }

  async load() {
    const random = this.random;
    const bits = (this.bits = []);
    const parts = [...Array(this.count)].map((_, i) => {
      const geometry = new THREE.IcosahedronGeometry(1, 1);
      const position = geometry.getAttribute('position');
      const phase = [random() * 9, random() * 9, random() * 9];
      for (let j = 0; j < position.count; j++) {
        const x = position.getX(j);
        const y = position.getY(j);
        const z = position.getZ(j);
        const bulge =
          1 + 0.34 * Math.sin(x * 3.1 + phase[0]) * Math.sin(y * 2.7 + phase[1]) + 0.22 * Math.sin(z * 4.3 + phase[2]);
        position.setXYZ(j, x * bulge, y * bulge * 0.8, z * bulge * 0.7);
      }
      geometry.computeVertexNormals();
      bits.push({
        dir: [random() * 2 - 1, random() * 2 - 1, random()],
        speed: 0.55 + 0.75 * random(),
        size: 0.45 + 1.1 * random() * random(),
        spin: [random() * 9 - 4.5, random() * 9 - 4.5],
        turn: random(),
      });
      return {
        name: 'b' + i,
        shape: geometry,
        material: 'earth',
        color: this.options.colors[i % this.options.colors.length],
        bump: 0.006,
      };
    });
    this.prop = await new Prop(parts).load();
    this.solid = this.prop.solid;
    this.shadow = this.prop.shadow;
    return this;
  }

  show(on) {
    this.prop.show(on);
  }

  // times: seconds of the bites; where(scene, t0) = frame (matrix) or point they start from; toward: [x, y] extra
  // push; up: how high they jump (1 = in front of the eyes, 0.4 = they drop from the lip); strength; duration
  burst(t, times, scene, where, { toward = [0, 0], up = 1, strength = 1, duration = 0.95, gravity = 5.2 } = {}) {
    let t0 = null;
    for (const time of times) if (t >= time && t < time + duration) t0 = time;
    this.show(t0 !== null);
    if (t0 === null) return this;
    const origin = where(scene, t0);
    const matrix = origin.isMatrix4 ? origin : new THREE.Matrix4().setPosition(origin);
    const since = t - t0;
    this.prop.uModel.value.copy(matrix);
    for (const mesh of this.prop.solid) mesh.uniforms.uBump.value = 0.004;
    this.bits.forEach((bit, i) => {
      const velocity = [
        (bit.dir[0] * 1.15 + toward[0]) * bit.speed * strength,
        (bit.dir[1] * 0.8 + toward[1]) * bit.speed * strength,
        (1.1 + 1.5 * bit.dir[2]) * bit.speed * strength * up,
      ];
      const height = velocity[2] * since - (gravity * since * since) / 2;
      const size =
        this.options.size * bit.size * Math.min(1, since / 0.03 + 0.2) * (1 - ramp(since, duration - 0.2, duration));
      this.prop.part('b' + i, {
        shift: [velocity[0] * since, velocity[1] * since, height],
        turn: [bit.spin[0] * since * 2, bit.spin[1] * since * 2, bit.turn * 6],
        scale: Math.max(1e-3, size),
      });
    });
    return this;
  }
}
