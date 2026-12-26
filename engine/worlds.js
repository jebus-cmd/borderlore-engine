// Worlds: pieces of the real Earth (colour, height, distance from the coast) around a point. A country can be
// detached from the map: in its place there is sea.
import {
  THREE,
  shared,
  vec3,
  vec4,
  EARTH_R,
  loadBin,
  loadTexture,
  halfTexture,
  geoFrame,
  toSphere,
  toMap,
  standAt,
  clamp,
  mix,
  ramp,
} from './base.js';

const toHalf = THREE.DataUtils.toHalfFloat;
const fromHalf = THREE.DataUtils.fromHalfFloat;

// exact distance (in cells) from the nearest lit cell
function distanceTransform(mask, W, H) {
  const INF = 1e12;
  const D = new Float64Array(W * H);
  for (let i = 0; i < D.length; i++) D[i] = mask[i] ? 0 : INF;
  const n = Math.max(W, H);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const parabolas = new Int32Array(n);
  const bounds = new Float64Array(n + 1);
  const pass = (offset, stride, count) => {
    for (let i = 0; i < count; i++) f[i] = D[offset + i * stride];
    let k = 0;
    parabolas[0] = 0;
    bounds[0] = -INF;
    bounds[1] = INF;
    for (let q = 1; q < count; q++) {
      let cross;
      for (;;) {
        const p = parabolas[k];
        cross = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
        if (cross <= bounds[k] && k > 0) k--;
        else break;
      }
      if (cross <= bounds[k]) {
        parabolas[k] = q;
        bounds[k] = -INF;
        bounds[k + 1] = INF;
      } else {
        k++;
        parabolas[k] = q;
        bounds[k] = cross;
        bounds[k + 1] = INF;
      }
    }
    k = 0;
    for (let q = 0; q < count; q++) {
      while (bounds[k + 1] < q) k++;
      const e = q - parabolas[k];
      d[q] = e * e + f[parabolas[k]];
    }
    for (let i = 0; i < count; i++) D[offset + i * stride] = d[i];
  };
  for (let x = 0; x < W; x++) pass(x, W, H);
  for (let y = 0; y < H; y++) pass(y * W, 1, W);
  const o = new Float32Array(W * H);
  for (let i = 0; i < o.length; i++) o[i] = Math.sqrt(Math.min(D[i], 1e9));
  return o;
}

function blur(a, W, H, rounds = 2) {
  const b = new Float32Array(a.length);
  for (let g = 0; g < rounds; g++) {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        b[i] = (a[i - (x > 0)] + 2 * a[i] + a[i + (x < W - 1)]) * 0.25;
      }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        a[i] = (b[y > 0 ? i - W : i] + 2 * b[i] + b[y < H - 1 ? i + W : i]) * 0.25;
      }
  }
  return a;
}

// the coast loops of a country as lines on the map of the world
export function outlineOnMap(country, home) {
  const border = country.outline;
  const radius = EARTH_R / country.size;
  const A = vec3();
  return country.data.rings.map(([o, n]) => {
    const L = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const e = (o + i) * 5;
      const q = toMap(toSphere(border[e], border[e + 1], 0, A, radius).applyMatrix4(home));
      L[i * 2] = q[0];
      L[i * 2 + 1] = q[1];
    }
    return L;
  });
}

export class World {
  constructor(name, islands = []) {
    this.name = name;
    this.islands = islands;
  }

  async load() {
    this.zoom = 1;
    this.shelf = 0.42;
    if (this.name === 'ocean') {
      this.center = [0, -140];
      const g = new Uint16Array([0, toHalf(0.6), 0, toHalf(0.6), 0, toHalf(0.6), 0, toHalf(0.6)]);
      const t = new THREE.DataTexture(
        new Uint8Array([40, 60, 60, 255, 40, 60, 60, 255, 40, 60, 60, 255, 40, 60, 60, 255]),
        2,
        2,
      );
      t.needsUpdate = true;
      this.layers = [[g, 2, 2, [-1, -1, 1, 1]], this.buildIslands(g)];
      this.colorWide = this.colorFine = t;
    } else {
      const info = (this.data = await (await fetch(`data/worlds/${this.name}.json`)).json());
      this.center = info.center;
      this.zoom = info.zoom ?? 1;
      this.shelf = info.shelf ?? 0.42;
      const [a, b, gl, gf] = await Promise.all([
        loadTexture(`worlds/${this.name}_wide.jpg`),
        loadTexture(`worlds/${this.name}_fine.jpg`),
        loadBin(`worlds/${this.name}_wide.bin`, Uint16Array),
        loadBin(`worlds/${this.name}_fine.bin`, Uint16Array),
      ]);
      this.colorWide = a;
      this.colorFine = b;
      this.layers = [
        [gl, info.wide.w, info.wide.h, info.wide.rect],
        [gf, info.fine.w, info.fine.h, info.fine.rect],
      ];
    }
    this.base = geoFrame(...this.center);
    this.inverseBase = this.base.clone().invert();
    this.upload();
    return this;
  }

  // open sea: round shoals [x, y, radius] around rocks and podiums, with shallow water and foam on the shore
  buildIslands(data) {
    const islands = this.islands;
    if (!islands.length) return [data, 2, 2, [-0.5, -0.5, 0.5, 0.5]];
    const margin = 0.75;
    const rect = [
      Math.min(...islands.map(q => q[0] - q[2])) - margin,
      Math.min(...islands.map(q => q[1] - q[2])) - margin,
      Math.max(...islands.map(q => q[0] + q[2])) + margin,
      Math.max(...islands.map(q => q[1] + q[2])) + margin,
    ];
    const W = 384;
    const H = 384;
    const d = new Uint16Array(W * H * 2);
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const x = rect[0] + ((i + 0.5) / W) * (rect[2] - rect[0]);
        const y = rect[3] - ((j + 0.5) / H) * (rect[3] - rect[1]);
        let v = 0.6;
        islands.forEach((q, k) => {
          const dx = x - q[0];
          const dy = y - q[1];
          const a = Math.atan2(dy, dx);
          v = Math.min(
            v,
            Math.hypot(dx, dy) -
              q[2] *
                (1 + 0.035 * Math.sin(3 * a + k) + 0.03 * Math.sin(5 * a + 2 * k + 1) + 0.02 * Math.sin(9 * a + 4)),
          );
        });
        d[(j * W + i) * 2 + 1] = toHalf(clamp(v, -0.6, 0.6));
      }
    return [d, W, H, rect];
  }

  upload() {
    this.terrainWide?.dispose();
    this.terrainFine?.dispose();
    this.terrainWide = halfTexture(this.layers[0][0], this.layers[0][1], this.layers[0][2], 2);
    this.terrainFine = halfTexture(this.layers[1][0], this.layers[1][1], this.layers[1][2], 2);
  }

  // where a country really is on this map: at = the point, rotation = how it is turned. Pieces cut out of a country
  // carry their own place; on enlarged maps everything moves away from the centre
  placeOf(country) {
    if (country.data.home && country.data.world === this.name)
      return { at: [...country.data.home], rotation: new THREE.Matrix4() };
    const frame = new THREE.Matrix4().multiplyMatrices(this.inverseBase, geoFrame(country.data.lat, country.data.lon));
    const at = toMap(vec3().setFromMatrixPosition(frame));
    return { at: [at[0] * this.zoom, at[1] * this.zoom], rotation: standAt(at[0], at[1]).invert().multiply(frame) };
  }

  // its true size on this map
  trueSize(country) {
    return country.data.home && country.data.world === this.name
      ? country.size
      : (country.size * this.zoom) / (country.data.home ? (country.data.zoom ?? 1) : 1);
  }

  use() {
    shared.uColorWide.value = this.colorWide;
    shared.uColorFine.value = this.colorFine;
    shared.uTerrainWide.value = this.terrainWide;
    shared.uTerrainFine.value = this.terrainFine;
    shared.uRectWide.value.set(...this.layers[0][3]);
    shared.uRectFine.value.set(...this.layers[1][3]);
    shared.uShelf.value = this.shelf;
  }

  // in place of these countries there is sea: the coasts are computed again
  detach(countries) {
    if (this.name === 'ocean' || !countries.length) return;
    const outlines = countries.map(country => {
      const home = this.placeOf(country);
      const size = this.trueSize(country);
      return outlineOnMap(
        country,
        standAt(...home.at)
          .multiply(home.rotation)
          .multiply(new THREE.Matrix4().makeScale(size, size, size)),
      );
    });
    this.layers = this.layers.map(([original, W, H, rect]) => {
      const data = original.slice();
      const cell = (rect[2] - rect[0]) / W;
      const land = new Uint8Array(W * H);
      for (let i = 0; i < land.length; i++) land[i] = fromHalf(data[i * 2 + 1]) < 0 ? 1 : 0;
      const canvas = new OffscreenCanvas(W, H);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      let touched = false;
      for (const f of outlines)
        for (const q of f) {
          for (let i = 0; i < q.length; i += 2) {
            const X = (q[i] - rect[0]) / cell;
            const Y = ((rect[3] - q[i + 1]) / (rect[3] - rect[1])) * H;
            if (X > 0 && X < W && Y > 0 && Y < H) touched = true;
            i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
          }
          ctx.closePath();
        }
      if (!touched) return [original, W, H, rect];
      ctx.fill('evenodd');
      ctx.stroke();
      const pixels = ctx.getImageData(0, 0, W, H).data;
      const removed = new Uint8Array(W * H);
      for (let i = 0; i < land.length; i++)
        if (pixels[i * 4 + 3] > 100) {
          removed[i] = 1;
          land[i] = 0;
        }

      // splinters of coast left around the silhouette: the small ones go
      const labels = new Int32Array(W * H);
      const stack = [];
      let n = 0;
      const near = 5;
      for (let i = 0; i < land.length; i++) {
        if (!land[i] || labels[i]) continue;
        const X = i % W;
        const Y = (i / W) | 0;
        let a = 0;
        let touches = false;
        n++;
        stack.push(i);
        labels[i] = n;
        const members = [];
        while (stack.length) {
          const j = stack.pop();
          a++;
          if (members.length < 4000) members.push(j);
          const u = j % W;
          const v = (j / W) | 0;
          if (!touches)
            for (const [dx, dy] of [
              [near, 0],
              [-near, 0],
              [0, near],
              [0, -near],
            ]) {
              const X1 = u + dx;
              const Y1 = v + dy;
              if (X1 >= 0 && X1 < W && Y1 >= 0 && Y1 < H && removed[Y1 * W + X1]) touches = true;
            }
          for (const [k, ok] of [
            [j - 1, u > 0],
            [j + 1, u < W - 1],
            [j - W, v > 0],
            [j + W, v < H - 1],
          ])
            if (ok && land[k] && !labels[k]) {
              labels[k] = n;
              stack.push(k);
            }
        }
        if (touches && a < 2600) for (const j of members) land[j] = 0;
      }
      const water = new Uint8Array(land.length);
      for (let i = 0; i < land.length; i++) water[i] = 1 - land[i];
      const a = distanceTransform(land, W, H);
      const b = distanceTransform(water, W, H);
      const d = new Float32Array(land.length);
      for (let i = 0; i < d.length; i++) d[i] = (a[i] - b[i]) * cell;
      blur(d, W, H, 3);
      for (let i = 0; i < d.length; i++) data[i * 2 + 1] = toHalf(clamp(d[i], -0.6, 0.6));
      return [data, W, H, rect];
    });
    this.upload();
  }

  // distance from the shore (+ sea, - land), the same way the graphics card reads it
  shoreDistance(point) {
    const f = ([d, W, H, r]) => {
      const x = clamp((point[0] - r[0]) / (r[2] - r[0])) * W - 0.5;
      const y = (1 - clamp((point[1] - r[1]) / (r[3] - r[1]))) * H - 0.5;
      const i = Math.max(0, Math.min(W - 2, Math.floor(x)));
      const j = Math.max(0, Math.min(H - 2, Math.floor(y)));
      const u = clamp(x - i);
      const v = clamp(y - j);
      const q = (a, b) => fromHalf(d[(b * W + a) * 2 + 1]);
      return mix(mix(q(i, j), q(i + 1, j), u), mix(q(i, j + 1), q(i + 1, j + 1), u), v);
    };
    const [L, F] = this.layers;
    const r = F[3];
    const k = ramp(Math.min(point[0] - r[0], r[2] - point[0], point[1] - r[1], r[3] - point[1]), 0.02, 0.16);
    return k > 0 ? mix(f(L), f(F), k) : f(L);
  }

  // height of the ground
  groundHeight(point) {
    const [d, W, H, r] = this.layers[1];
    const q = this.layers[1][3];
    const inside = point[0] > q[0] && point[0] < q[2] && point[1] > q[1] && point[1] < q[3];
    const [D, w, h, R] = inside ? this.layers[1] : this.layers[0];
    const i = Math.round(clamp((point[0] - R[0]) / (R[2] - R[0])) * (w - 1));
    const j = Math.round((1 - clamp((point[1] - R[1]) / (R[3] - R[1]))) * (h - 1));
    const e = (j * w + i) * 2;
    return fromHalf(D[e + 1]) < 0 ? fromHalf(D[e]) * 1.25 : 0;
  }
}
