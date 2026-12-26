// Big effects, ready to be added to a shot with merge(shot, surf(...)).
import { THREE, shared, vec3, EARTH_R, clamp, mix, ramp, arc, wobble, toSphere, sphereNormal, toMap } from './base.js';
import { bob } from './moves.js';

// A country rides a huge wave between seconds start and end.
// path: four points of the map [x, y] (start, two points that pull the curve, arrival), or scene => [...]
// height: height of the wave; hop: second of a little jump on the crest. Sizes adapt to the size of the country
export function surf(code, { start, end, path, height = 0.56, seed = 2, hop = null, scale = 1 }) {
  let points = null;
  let size = 1;
  const setup = scene => {
    if (points) return;
    points = typeof path === 'function' ? path(scene) : path;
    size = scene.sizeOf(code, { scale }) / 0.556;
  };
  const duration = end - start;
  const pathAt = (t, scene) => {
    setup(scene);
    const x = clamp((t - start) / duration);
    const u = x * x * (3 - 2 * x) * 0.82 + 0.18 * x;
    const bezier = v =>
      [0, 1].map(
        j =>
          (1 - v) ** 3 * points[0][j] +
          3 * v * (1 - v) ** 2 * points[1][j] +
          3 * v * v * (1 - v) * points[2][j] +
          v ** 3 * points[3][j],
      );
    const at = bezier(u);
    const behind = bezier(Math.max(0, u - 0.02));
    const ahead = bezier(Math.min(1, u + 0.02));
    const delta = [ahead[0] - behind[0], ahead[1] - behind[1]];
    const length = Math.hypot(...delta) || 1;
    const far = bezier(Math.max(0, u - 0.1));
    const farAhead = bezier(Math.min(1, u + 0.1));
    let turn =
      Math.atan2(farAhead[1] - behind[1], farAhead[0] - behind[0]) - Math.atan2(ahead[1] - far[1], ahead[0] - far[0]);
    if (turn > Math.PI) turn -= 2 * Math.PI;
    if (turn < -Math.PI) turn += 2 * Math.PI;
    return { at, dir: [delta[0] / length, delta[1] / length], x, u, turn: clamp(turn, -0.5, 0.5) };
  };
  const waveAt = (t, scene) => {
    const path = pathAt(t, scene);
    const crestHeight = height * size * ramp(t, start - 0.16, start + 0.42) * (1 - ramp(t, end - 0.34, end + 0.34));
    const lead = (mix(0.16, 0.56, ramp(t, start - 0.1, start + 0.4)) - 0.71 * ramp(t, end - 0.15, end + 0.5)) * size;
    return {
      height: crestHeight,
      dir: path.dir,
      crest: [path.at[0] - path.dir[0] * lead, path.at[1] - path.dir[1] * lead],
      back: 0.74 * size,
      front: 0.6 * size,
      widthR: 1.22 * size,
      widthL: 0.8 * size,
    };
  };
  const heightAt = (wave, point, scene) => {
    const offset = [point[0] - wave.crest[0], point[1] - wave.crest[1]];
    const across = -offset[0] * wave.dir[1] + offset[1] * wave.dir[0];
    const along = offset[0] * wave.dir[0] + offset[1] * wave.dir[1] + (0.22 / size) * across * across;
    const length = along < 0 ? wave.back : wave.front;
    const h =
      wave.height *
      Math.exp((-along * along) / (length * length)) *
      Math.exp(-((across / (across < 0 ? wave.widthL : wave.widthR)) ** 4));
    return h < 0.002 ? 0 : h * ramp(scene.world.shoreDistance(point), 0.02, 0.4);
  };
  const move = (t, scene) => {
    const sway = bob(t * 1.1, seed);
    const path = pathAt(t, scene);
    const wave = waveAt(t, scene);
    const reach = 0.16 * size;
    const front = heightAt(wave, [path.at[0] + path.dir[0] * reach, path.at[1] + path.dir[1] * reach], scene);
    const back = heightAt(wave, [path.at[0] - path.dir[0] * reach, path.at[1] - path.dir[1] * reach], scene);
    const pitch = Math.atan2(back - front, 2 * reach) * 0.92;
    const speed = path.x * (1 - path.x) * 4;
    const landing = end - 0.02;
    const dip = wobble(t, landing, 0.11, 15, 5);
    return {
      at: path.at,
      height:
        (front + back) / 2 +
        sway[0] +
        (hop ? 0.05 * size * arc(t, hop, 0.26) : 0) +
        0.02 +
        0.03 * speed * Math.sin(t * 11) -
        (t > landing ? 0.05 * Math.exp(-(t - landing) * 6) * Math.sin((t - landing) * 16) : 0),
      lean: [
        path.dir[0] * pitch - path.dir[1] * path.turn * 1.3 * speed + sway[1] * 1.4 + 0.05 * Math.sin(t * 9) * speed,
        path.dir[1] * pitch + path.dir[0] * path.turn * 1.3 * speed - 0.13 * (1 - speed) + sway[2] * 1.4 - dip,
      ],
      turn: path.turn * -0.8 * speed + 0.05 * Math.sin(t * 5) * speed,
      scale,
      scaleZ: 1 - wobble(t, landing, 0.2, 24, 8) + 0.08 * speed,
      scaleXY: 1 + wobble(t, landing, 0.05, 24, 8),
    };
  };
  return {
    pathAt,
    waveAt,
    heightAt,
    waterPush: () => [0.42, 1],
    move: { [code]: move },
    splashes: {
      [code]: [
        [start, 0.7],
        [end - 0.02, 1.5],
      ],
    },
    lag: { [code]: { seconds: 0.055 } },
    giantWave(t, scene) {
      const wave = waveAt(t, scene);
      shared.uCrest.value.set(wave.crest[0], wave.crest[1], wave.dir[0], wave.dir[1]);
      shared.uCrestSize.value.set(wave.height < 0.004 ? 0 : wave.height, wave.back, wave.front, wave.widthR);
      shared.uCrestShape.value.set(0.62, 0.22 / size, 1, wave.widthL);
      const M = scene.matrix(code, t);
      const face = scene.countries[code].face;
      const radius = EARTH_R / scene.sizeOf(code, { scale });
      const corners = [
        [face[0], face[1]],
        [face[0] + 0.5, face[1]],
        [face[0], face[1] + 0.5],
      ].map(q => toMap(toSphere(q[0], q[1], 0.052, vec3(), radius).applyMatrix4(M)));
      const ex = [corners[1][0] - corners[0][0], corners[1][1] - corners[0][1], corners[1][2] - corners[0][2]];
      const ey = [corners[2][0] - corners[0][0], corners[2][1] - corners[0][1], corners[2][2] - corners[0][2]];
      const det = ex[0] * ey[1] - ex[1] * ey[0];
      shared.uCradle.value.set(corners[0][0], corners[0][1], 0.6 * size, 1.02 * size);
      shared.uCradlePlane.value.set(
        corners[0][2],
        (ex[2] * ey[1] - ex[1] * ey[2]) / det,
        (ex[0] * ey[2] - ex[2] * ey[0]) / det,
        1,
      );
    },
    spray(spray, scene) {
      const up = vec3();
      const density = scene.job.droplets ?? 1;
      for (let t = start + 0.1; t < end + 0.12; t += 0.0125) {
        const wave = waveAt(t, scene);
        const next = waveAt(t + 0.01, scene);
        const velocity = [(next.crest[0] - wave.crest[0]) * 100, (next.crest[1] - wave.crest[1]) * 100];
        const strength = clamp(wave.height / (0.9 * height * size));
        for (let i = 0; i < 30 * density * strength; i++) {
          const across = (spray.random() * 2 - 1) * 1.05 * size;
          const along = (-0.22 / size) * across * across + (spray.random() - 0.3) * 0.07 * size;
          const point = [
            wave.crest[0] - wave.dir[1] * across + wave.dir[0] * (along + 0.5 * wave.height),
            wave.crest[1] + wave.dir[0] * across + wave.dir[1] * (along + 0.5 * wave.height),
          ];
          const offshore = ramp(scene.world.shoreDistance(point), 0.02, 0.4);
          if (offshore < 0.25) continue;
          const crestHeight =
            offshore * wave.height * Math.exp(-((across / (across < 0 ? wave.widthL : wave.widthR)) ** 4));
          sphereNormal(point[0], point[1], up);
          const f = 0.55 + 0.5 * spray.random();
          const origin = toSphere(point[0], point[1], crestHeight * (0.95 + 0.08 * spray.random()));
          spray.drop(
            origin,
            vec3(velocity[0] * f, velocity[1] * f, 0)
              .addScaledVector(up, (0.25 + 1.05 * spray.random() ** 2) * strength)
              .add(vec3((spray.random() - 0.5) * 0.35, (spray.random() - 0.5) * 0.35, 0)),
            t,
            0.22 + 0.55 * spray.random(),
            0.0016 + 0.0058 * spray.random() ** 4,
            0,
            0.8,
          );
          if (i % 60 === 7)
            spray.drop(
              origin,
              vec3(velocity[0] * 0.8, velocity[1] * 0.8, 0).addScaledVector(up, 0.1 + 0.22 * spray.random()),
              t,
              0.2 + 0.26 * spray.random(),
              0.02 + 0.028 * spray.random(),
              1,
              2.4,
            );
        }
        const M = scene.matrix(code, t);
        const M2 = scene.matrix(code, t + 0.01);
        const drift = vec3().setFromMatrixPosition(M2).sub(vec3().setFromMatrixPosition(M)).multiplyScalar(100);
        const speed = clamp(drift.length() / 2.4);
        if (speed > 0.15) {
          const shoreline = scene.shoreline(code, t, { toward: wave.dir, min: 0.25, step: 4 });
          for (const spot of shoreline) {
            const map = toMap(spot.point);
            const h = heightAt(wave, map, scene);
            spot.point = toSphere(map[0], map[1], h + 0.004, vec3());
          }
          if (shoreline.length)
            spray.crown(shoreline, t, 42 * speed * density, {
              jets: 12,
              up: 1.0 * speed,
              out: 0.8 * speed,
              radius: 0.0066,
              mist: 2,
              mistRadius: 0.034,
              velocity: drift.multiplyScalar(0.8),
            });
        }
      }
    },
  };
}
