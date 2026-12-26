// The renderer: every frame is the average of many passes, each one with a different instant, point on the lens,
// point on the sun and direction of the sky.
// Motion blur, depth of field, soft shadows, sky light and smooth edges all come out of that average, with no tricks.
import {
  THREE,
  shared,
  shaderMaterial,
  fullscreenPass,
  renderTarget,
  vec3,
  vec4,
  QUAD,
  clamp,
  mix,
  EARTH_R,
} from './base.js';
import { LIGHT, ATMOSPHERE } from './glsl.js';

const radicalInverse = (i, base) => {
  let f = 1;
  let r = 0;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
};

const FS_COPY = /* glsl */ `
  in vec2 uv;
  uniform sampler2D uSource, uDepth;
  out vec4 o;

  void main() {
    o = texture(uSource, uv);
    gl_FragDepth = texture(uDepth, uv).r;
  }
`;

// background: space and stars
const FS_SPACE = /* glsl */ `
  in vec2 uv;
  uniform mat4 uInvSky;
  out vec4 o;

  float stars(vec3 d, float n, float s) {
    vec3 q = d * n;
    vec3 i = floor(q);
    vec3 f = fract(q) - 0.5;
    float h = hash3(i + s);
    vec3 c = (vec3(hash3(i + 3.1 + s), hash3(i + 7.7 + s), hash3(i + 1.3 + s)) - 0.5) * 0.6;
    float r = length(f - c);
    return step(0.925, h) * smoothstep(0.11 * (0.4 + 0.6 * fract(h * 77.0)), 0.0, r)
        * (0.2 + 0.8 * pow(fract(h * 313.0), 2.0));
  }

  void main() {
    vec4 a = uInvSky * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec4 a0 = uInvSky * vec4(uv * 2.0 - 1.0, -1.0, 1.0);
    vec3 d = normalize(a.xyz / a.w - a0.xyz / a0.w);
    vec3 c = vec3(0.0022, 0.0036, 0.0088);
    c += vec3(1.0, 0.94, 0.86) * stars(d, 48.0, 0.0) * 3.2 + vec3(0.75, 0.86, 1.0) * stars(d, 92.0, 5.0) * 1.5;
    float milkyWay = vnoise3(d * 3.1 + 2.0) * 0.6 + vnoise3(d * 9.0) * 0.4;
    c += vec3(0.0045, 0.0065, 0.014) * smoothstep(0.3, 0.9, milkyWay);
    o = vec4(c, 0.0);
  }
`;

// air and clouds: marching along the view ray
const FS_AIR =
  LIGHT +
  ATMOSPHERE +
  /* glsl */ `
  in vec2 uv;
  uniform sampler2D uSource, uDepth;
  uniform mat4 uInvViewProj;
  uniform vec4 uJitter;
  uniform float uAirAmount;
  out vec4 o;

  void main() {
    vec4 col = texture(uSource, uv);
    float z = texture(uDepth, uv).r;
    vec4 w = uInvViewProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec3 far = w.xyz / w.w;
    vec4 w0 = uInvViewProj * vec4(uv * 2.0 - 1.0, -1.0, 1.0);
    vec3 ro = w0.xyz / w0.w;
    vec3 d = normalize(far - ro);
    float tm = 1e9;
    if (z < 1.0) {
      vec4 q = uInvViewProj * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
      tm = length(q.xyz / q.w - ro);
    }
    float ru = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uJitter.x);
    vec3 c = col.rgb;
    float H = 0.058;
    vec2 a = hitSphere(ro, d, EARTH_R + 0.42);
    float t0 = max(a.x, 0.0);
    float t1 = min(a.y, tm);
    vec3 Tr = vec3(1.0);
    vec3 In = vec3(0.0);
    float mu = dot(d, uSunDir);
    float fr = 0.75 * (1.0 + mu * mu) * 0.5;
    float fm = 0.3 * pow(max(0.0, 1.0 + 0.64 - 1.6 * mu * 0.8), -1.5) * 0.36;
    if (t1 > t0) {
      float ds = (t1 - t0) / 10.0;
      for (int i = 0; i < 10; i++) {
        float t = t0 + ds * (float(i) + ru);
        vec3 p = ro + d * t + vec3(0.0, 0.0, EARTH_R);
        float l = length(p);
        float h = l - EARTH_R;
        float de = exp(-max(h, 0.0) / H) * uAirAmount;
        float ms = dot(p / l, uSunDir);
        float lit = smoothstep(-0.16, 0.12, ms);
        vec3 sc = mix(vec3(1.0, 0.5, 0.22), vec3(1.0, 0.93, 0.82), smoothstep(-0.02, 0.42, ms));
        vec3 b = vec3(0.036, 0.11, 0.33) * 2.9;
        vec3 e = b * de * ds;
        vec3 s = (b * fr + vec3(0.16) * fm) * de * sc * lit * uSunColor * 0.52 + b * de * uSkyColor * 0.1;
        In += Tr * s * ds;
        Tr *= exp(-e * 0.55);
      }
    }

    // clouds
    if (uCloudParams.w > 0.0) {
      vec2 e0 = hitSphere(ro, d, EARTH_R + uCloudParams.y);
      vec2 i0 = hitSphere(ro, d, EARTH_R + uCloudParams.x);
      float s0 = max(e0.x, 0.0);
      float s1 = min(e0.y, tm);
      if (length(ro + vec3(0.0, 0.0, EARTH_R)) > EARTH_R + uCloudParams.x && i0.x > 0.0) s1 = min(s1, i0.x);
      if (s1 > s0 && s0 < 9.0) {
        float L = min(s1 - s0, 2.4);
        const int N = 16;
        float ds = L / float(N);
        float tt = 1.0;
        vec3 cc = vec3(0.0);
        float ph = mix(0.86, 2.0, pow(saturate(mu * 0.5 + 0.5), 5.0));
        for (int i = 0; i < N; i++) {
          vec3 p = ro + d * (s0 + ds * (float(i) + fract(ru + uJitter.y)));
          vec3 q = toMap(p);
          float de = cloudDensity(q, 0.0);
          if (de > 0.003) {
            float ol = 0.0;
            float pr = 0.0;
            for (int j = 0; j < 4; j++) {
              float s = 0.01 * pow(2.0, float(j)) * (0.6 + 0.8 * fract(ru * 7.3 + uJitter.z));
              pr += s;
              vec3 ql = toMap(p + uSunDir * pr);
              ol += cloudDensity(ql, 1.0) * s;
            }
            float be = exp(-ol * 0.75);
            float multi = 0.62 * exp(-ol * 0.16);
            float po = 1.0 - 0.55 * exp(-de * 0.09);
            float al = (q.z - uCloudParams.x) / (uCloudParams.y - uCloudParams.x);
            vec3 s = uSunColor * (be * ph + multi * 0.42) * po * 0.5 + uSkyColor * (0.3 + 0.7 * al) * 1.05
                + uBounce * 0.5;
            float ex = exp(-de * ds);
            cc += tt * (1.0 - ex) * s;
            tt *= ex;
            if (tt < 0.02) break;
          }
        }
        c = c * tt + cc;
      }
    }
    c = c * Tr + In;
    o = vec4(c, 1.0);
  }
`;

const FS_SUM = /* glsl */ `
  in vec2 uv;
  uniform sampler2D uSource;
  uniform float uGain;
  out vec4 o;

  void main() {
    vec3 c = texture(uSource, uv).rgb;
    c = min(c, vec3(60.0));
    if (any(isnan(c))) c = vec3(0.0);
    o = vec4(c * uGain, uGain);
  }
`;

const FS_DOWN = /* glsl */ `
  in vec2 uv;
  uniform sampler2D uSource;
  uniform vec2 uTexel;
  uniform float uThreshold;
  out vec4 o;

  vec3 f(vec2 d) {
    return texture(uSource, uv + d * uTexel).rgb;
  }

  void main() {
    vec3 c = f(vec2(0.0)) * 0.125;
    c += (f(vec2(-1, -1)) + f(vec2(1, -1)) + f(vec2(-1, 1)) + f(vec2(1, 1))) * 0.125;
    c += (f(vec2(-2, 0)) + f(vec2(2, 0)) + f(vec2(0, -2)) + f(vec2(0, 2))) * 0.0625;
    c += (f(vec2(-2, -2)) + f(vec2(2, -2)) + f(vec2(-2, 2)) + f(vec2(2, 2))) * 0.03125;
    if (uThreshold > 0.0) {
      float m = max(c.r, max(c.g, c.b));
      c *= smoothstep(uThreshold, uThreshold * 3.2, m);
      c = min(c, vec3(14.0));
    }
    o = vec4(c, 1.0);
  }
`;

const FS_UP = /* glsl */ `
  in vec2 uv;
  uniform sampler2D uSource, uBloom;
  uniform vec2 uTexel;
  uniform float uGain;
  out vec4 o;

  vec3 f(vec2 d) {
    return texture(uSource, uv + d * uTexel).rgb;
  }

  void main() {
    vec3 c = f(vec2(0.0)) * 0.25 + (f(vec2(-1, 0)) + f(vec2(1, 0)) + f(vec2(0, -1)) + f(vec2(0, 1))) * 0.125
        + (f(vec2(-1, -1)) + f(vec2(1, -1)) + f(vec2(-1, 1)) + f(vec2(1, 1))) * 0.0625;
    o = vec4(c * uGain + texture(uBloom, uv).rgb, 1.0);
  }
`;

// finish: glow, film curve, colour, vignette, grain, captions on top. The curve and its matrices are "Minimal AgX"
// by Benjamin Wrensch (MIT)
const FS_FINAL = /* glsl */ `
  in vec2 uv;
  uniform sampler2D uSource, uBloom, uText;
  uniform float uTime, uExposure, uTextAmount;
  uniform vec4 uGrade;
  uniform vec2 uResolution;
  uniform float uGrainSeed;
  out vec4 o;

  vec3 agxCurve(vec3 v) {
    const mat3 A = mat3(
        0.842479062253094, 0.0423282422610123, 0.0423756549057051,
        0.0784335999999992, 0.878468636469772, 0.0784336,
        0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    const float mi = -12.47393;
    const float ma = 4.026069;
    v = A * v;
    v = clamp(log2(max(v, 1e-10)), mi, ma);
    v = (v - mi) / (ma - mi);
    vec3 x2 = v * v;
    vec3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + 0.4298 * x2 + 0.1191 * v - 0.00232;
  }

  vec3 agxOut(vec3 v) {
    const mat3 A = mat3(
        1.19687900512017, -0.0528968517574562, -0.0529716355144438,
        -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
        -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
    return A * v;
  }

  void main() {
    vec3 c = texture(uSource, uv).rgb;
    vec3 b = texture(uBloom, uv).rgb;
    c = c + b * uGrade.w;
    c *= uExposure;
    vec2 q = (uv - 0.5) * vec2(uResolution.x / uResolution.y, 1.0);
    c *= 1.0 - 0.26 * smoothstep(0.18, 0.62, dot(q, q) * 1.9);
    c = agxCurve(c);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = pow(max(c, 0.0), vec3(uGrade.x));
    l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = l + (c - l) * uGrade.y;
    c = agxOut(c);
    c = clamp(c, 0.0, 1.0);
    float g = (hash1(gl_FragCoord.xy + vec2(uGrainSeed * 17.13, uGrainSeed * 7.7))
        + hash1(gl_FragCoord.xy * 1.31 + vec2(uGrainSeed * 3.1, uGrainSeed * 11.7)) - 1.0);
    c += g * uGrade.z * (0.35 + 0.9 * sqrt(max(l * (1.0 - l), 0.0)));
    c = clamp(c, 0.0, 1.0);
    if (uTextAmount > 0.0) {
      vec4 t = texture(uText, uv);
      c = c * (1.0 - t.a) + t.rgb;
    }
    o = vec4(c, 1.0);
  }
`;

// projection matrix of an off-centre view: left, right, bottom, top on the near plane
const frustum = (l, r, b, t, n, f) =>
  // prettier-ignore
  new THREE.Matrix4().set(
    (2 * n) / (r - l), 0, (r + l) / (r - l), 0,
    0, (2 * n) / (t - b), (t + b) / (t - b), 0,
    0, 0, -(f + n) / (f - n), (-2 * f * n) / (f - n),
    0, 0, -1, 0,
  );

export class Renderer {
  constructor(three, w, h, options = {}) {
    this.three = three;
    this.w = w;
    this.h = h;
    this.options = options;
    shared.uResolution.value.set(w, h);
    const sunSize = options.shadow ?? 4096;
    const skySize = options.skyShadow ?? 2048;
    const shadowTarget = size => {
      const target = new THREE.WebGLRenderTarget(size, size, {
        depthBuffer: true,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        generateMipmaps: false,
      });
      target.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
      target.depthTexture.compareFunction = THREE.LessEqualCompare;
      target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.LinearFilter;
      return target;
    };
    this.sunShadow = shadowTarget(sunSize);
    this.skyShadow = shadowTarget(skySize);
    shared.uSunShadow.value = this.sunShadow.depthTexture;
    shared.uSkyShadow.value = this.skyShadow.depthTexture;
    this.solidTarget = renderTarget(w, h, THREE.HalfFloatType, { depth: 'texture' });
    this.seaTarget = renderTarget(w, h, THREE.HalfFloatType, { depth: 'texture' });
    this.airTarget = renderTarget(w, h);
    this.reflection = renderTarget(w >> 1, h >> 1, THREE.HalfFloatType, { depth: true });
    this.sum = renderTarget(w, h, THREE.FloatType);
    this.output = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      depthBuffer: false,
    });
    this.output.texture.colorSpace = THREE.NoColorSpace;
    this.camera = new THREE.Camera();
    this.mirrorCam = new THREE.Camera();
    this.mirrorCam.layers.set(1);
    this.copyPass = fullscreenPass(
      FS_COPY,
      { uSource: { value: this.solidTarget.texture }, uDepth: { value: this.solidTarget.depthTexture } },
      { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth },
    );
    this.uInvSky = { value: new THREE.Matrix4() };
    this.spacePass = fullscreenPass(FS_SPACE, { uInvSky: this.uInvSky });
    this.airPass = fullscreenPass(FS_AIR, {
      uSource: { value: this.seaTarget.texture },
      uDepth: { value: this.seaTarget.depthTexture },
      uJitter: { value: vec4() },
      uAirAmount: { value: 1 },
    });
    this.sumPass = fullscreenPass(
      FS_SUM,
      { uSource: { value: this.airTarget.texture }, uGain: { value: 1 } },
      {
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        transparent: true,
      },
    );
    this.levels = [];
    let a = w >> 1;
    let b = h >> 1;
    for (let i = 0; i < 7; i++) {
      this.levels.push([renderTarget(a, b), renderTarget(a, b)]);
      a = Math.max(2, a >> 1);
      b = Math.max(2, b >> 1);
    }
    this.downPass = fullscreenPass(FS_DOWN, {
      uSource: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: 0 },
    });
    this.upPass = fullscreenPass(FS_UP, {
      uSource: { value: null },
      uBloom: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uGain: { value: 1 },
    });
    this.finalPass = fullscreenPass(FS_FINAL, {
      uSource: { value: this.sum.texture },
      uBloom: { value: this.levels[0][1].texture },
      uText: { value: null },
      uTextAmount: { value: 0 },
      uExposure: { value: options.exposure ?? 1 },
      uGrade: { value: vec4(...(options.grade ?? [1.12, 1.18, 0.035, 0.16])) },
      uGrainSeed: { value: 0 },
    });
    this.solidScene = new THREE.Scene();
    this.shadowScene = new THREE.Scene();
    this.seaScene = new THREE.Scene();
    this.sprayScene = new THREE.Scene();
    for (const s of [this.solidScene, this.shadowScene, this.seaScene, this.sprayScene]) {
      s.matrixAutoUpdate = false;
    }
  }

  // fixed samples, the same in every frame: no flicker
  samples(n) {
    if (this.sampleCount === n) return this.cachedSamples;
    const list = [];
    const order = [...Array(n).keys()]
      .map(i => [radicalInverse(i + 1, 2), i])
      .sort((a, b) => a[0] - b[0])
      .map(x => x[1]);
    const order3 = [...Array(n).keys()]
      .map(i => [radicalInverse(i + 1, 3), i])
      .sort((a, b) => a[0] - b[0])
      .map(x => x[1]);
    for (let i = 0; i < n; i++) {
      const g = 0.61803398875;
      const g1 = 0.7548776662;
      const g2 = 0.5698402909;
      const k = order[i];
      const k3 = order3[i];
      list.push({
        t: (i + 0.5) / n,
        aa: [(0.5 + g1 * (k + 1)) % 1, (0.5 + g2 * (k + 1)) % 1],
        lens: [(k3 + 0.5) / n, (k3 * g) % 1],
        sun: [(((i * 7 + 3) % n) + 0.5) / n, (0.37 + i * g) % 1],
        sky: [(k + 0.5) / n, (0.13 + k * g) % 1],
        jitter: [(i * g) % 1, (0.3 + i * g1) % 1, (0.7 + i * g2) % 1],
      });
    }
    this.sampleCount = n;
    this.cachedSamples = list;
    return list;
  }

  // view: { pos, target, up, fov, focus, aperture }; sample: one of samples()
  setView(view, sample) {
    const w = this.w;
    const h = this.h;
    const n = 0.02;
    const f = 60;
    const z = vec3().subVectors(view.pos, view.target).normalize();
    const x = vec3().crossVectors(view.up, z).normalize();
    const y = vec3().crossVectors(z, x);
    const focus = view.focus ?? view.pos.distanceTo(view.target);
    let lx = 0;
    let ly = 0;
    if (sample && view.aperture > 0) {
      const r = Math.sqrt(sample.lens[0]) * view.aperture;
      const q = sample.lens[1] * 6.28318;
      lx = r * Math.cos(q);
      ly = r * Math.sin(q);
    }
    const tent = u => (u < 0.5 ? Math.sqrt(2 * u) - 1 : 1 - Math.sqrt(2 - 2 * u));
    const jx = sample ? tent(sample.aa[0]) * 0.85 : 0;
    const jy = sample ? tent(sample.aa[1]) * 0.85 : 0;
    const t = Math.tan((view.fov * Math.PI) / 360) * n;
    const r = (t * w) / h;
    const sx = (-lx * n) / focus + (jx * 2 * r) / w;
    const sy = (-ly * n) / focus + (jy * 2 * t) / h;
    const projection = frustum(-r + sx, r + sx, -t + sy, t + sy, n, f);

    // the stars are infinitely far away: they see the shift of the pixel, not the shift on the lens
    const px = (jx * 2 * r) / w;
    const py = (jy * 2 * t) / h;
    this.uInvSky.value
      .multiplyMatrices(
        frustum(-r + px, r + px, -t + py, t + py, n, f),
        new THREE.Matrix4().makeBasis(x, y, z).setPosition(view.pos).invert(),
      )
      .invert();
    const pos = view.pos.clone().addScaledVector(x, lx).addScaledVector(y, ly);
    const V = new THREE.Matrix4().makeBasis(x, y, z).setPosition(pos).invert();
    shared.uViewProj.value.multiplyMatrices(projection, V);
    shared.uInvViewProj.value.copy(shared.uViewProj.value).invert();
    shared.uCamPos.value.copy(pos);
    shared.uCamX.value.copy(x);
    shared.uCamY.value.copy(y);
    shared.uCamZ.value.copy(z);
    shared.uJitterAA.value.set((-jx * 2) / w, (-jy * 2) / h);
    shared.uPixelScale.value = h / (2 * Math.tan((view.fov * Math.PI) / 360));
  }

  renderShadow(target, matrix, dir, center, radius, scene) {
    const z = dir.clone().normalize();
    const x = vec3(-z.y, z.x, 0);
    if (x.lengthSq() < 1e-4) x.set(1, 0, 0);
    x.normalize();
    const y = vec3().crossVectors(z, x);
    const view = new THREE.Matrix4().makeBasis(x, y, z).setPosition(center).invert();
    const projection = new THREE.Matrix4().makeOrthographic(
      -radius,
      radius,
      radius,
      -radius,
      -radius * 1.6,
      radius * 1.6,
    );
    matrix.value.multiplyMatrices(projection, view);
    const saved = shared.uViewProj.value.clone();
    shared.uViewProj.value.copy(matrix.value);
    this.three.setRenderTarget(target);
    this.three.clear();
    this.three.render(scene, this.camera);
    shared.uViewProj.value.copy(saved);
  }

  // one frame: poseAt(t) sets the scene at instant t and returns the camera
  frame(t, dt, passes, poseAt, light, text, index = 0) {
    const three = this.three;
    const samples = this.samples(passes);
    three.setRenderTarget(this.sum);
    three.setClearColor(0, 0);
    three.clear();
    const sun0 = light.sun.clone().normalize();
    const sx = vec3(-sun0.y, sun0.x, 0).normalize();
    const sy = vec3().crossVectors(sun0, sx);
    for (const sample of samples) {
      const instant = t + (sample.t - 0.5) * dt;
      const view = poseAt(instant);
      shared.uTime.value = instant;
      shared.uWaveTime.value = instant;

      // the sun: a point on its disc
      const r = Math.sqrt(sample.sun[0]) * light.radius;
      const q = sample.sun[1] * 6.28318;
      const sun = sun0
        .clone()
        .addScaledVector(sx, r * Math.cos(q))
        .addScaledVector(sy, r * Math.sin(q))
        .normalize();
      shared.uSunDir.value.copy(sun);
      shared.uSunColor.value.copy(light.color);

      // the sky: one direction for each pass, brighter near the sun and near the horizon
      const cz = Math.max(0.035, sample.sky[0]);
      const cr = Math.sqrt(1 - cz * cz);
      const cq = sample.sky[1] * 6.28318;
      const skyDir = vec3(cr * Math.cos(cq), cr * Math.sin(cq), cz);
      shared.uSkyDir.value.copy(skyDir);
      const k = Math.pow(cz, 0.55);
      const s = Math.max(0, skyDir.dot(sun0));
      shared.uSkyColor.value
        .set(mix(0.5, 0.1, k) + 0.55 * s ** 8, mix(0.66, 0.235, k) + 0.4 * s ** 8, mix(0.86, 0.52, k) + 0.25 * s ** 8)
        .multiplyScalar(light.sky);
      shared.uBounce.value.copy(light.bounce);

      // one shadow map for the sun, one for the sky
      shared.uMirror.value = 0;
      this.renderShadow(this.sunShadow, shared.uSunShadowMat, sun, view.center, view.radius, this.shadowScene);
      this.renderShadow(this.skyShadow, shared.uSkyShadowMat, skyDir, view.center, view.radius, this.shadowScene);
      this.setView(view, sample);

      // what mirrors in the sea
      shared.uMirror.value = 1;
      three.setRenderTarget(this.reflection);
      three.setClearColor(0, 0);
      three.clear();
      if (!this.options.noReflection) three.render(this.solidScene, this.mirrorCam);

      // space, land and everything solid
      shared.uMirror.value = 0;
      three.setRenderTarget(this.solidTarget);
      three.setClearColor(0, 0);
      three.clear();
      three.render(this.spacePass.scene, this.camera);
      three.render(this.solidScene, this.camera);

      // the sea is drawn over it and sees through itself; then drops and mist
      three.setRenderTarget(this.seaTarget);
      three.clear();
      three.render(this.copyPass.scene, this.camera);
      if (!this.options.solidOnly) {
        three.render(this.seaScene, this.camera);
        three.render(this.sprayScene, this.camera);
      }

      // air and clouds, then into the average
      this.airPass.uniforms.uJitter.value.set(sample.jitter[0], sample.jitter[1], sample.jitter[2], 0);
      this.airPass.uniforms.uAirAmount.value = light.air;
      three.setRenderTarget(this.airTarget);
      three.render(this.airPass.scene, this.camera);
      this.sumPass.uniforms.uGain.value = 1 / passes;
      three.setRenderTarget(this.sum);
      three.render(this.sumPass.scene, this.camera);
      three.getContext().flush();
    }

    // glow
    let previous = this.sum;
    this.levels.forEach((q, i) => {
      this.downPass.uniforms.uSource.value = previous.texture;
      this.downPass.uniforms.uTexel.value.set(1 / previous.width, 1 / previous.height);
      this.downPass.uniforms.uThreshold.value = i ? 0 : (light.threshold ?? 1.15);
      three.setRenderTarget(q[0]);
      three.render(this.downPass.scene, this.camera);
      previous = q[0];
    });
    for (let i = this.levels.length - 2, smaller = this.levels[this.levels.length - 1][0]; i >= 0; i--) {
      this.upPass.uniforms.uSource.value = smaller.texture;
      this.upPass.uniforms.uBloom.value = this.levels[i][0].texture;
      this.upPass.uniforms.uTexel.value.set(1 / smaller.width, 1 / smaller.height);
      this.upPass.uniforms.uGain.value = 0.72;
      three.setRenderTarget(this.levels[i][1]);
      three.render(this.upPass.scene, this.camera);
      smaller = this.levels[i][1];
    }

    // film curve, colour, grain and captions
    this.finalPass.uniforms.uText.value = text;
    this.finalPass.uniforms.uTextAmount.value = text ? 1 : 0;
    this.finalPass.uniforms.uGrainSeed.value = index % 97;
    three.setRenderTarget(this.output);
    three.render(this.finalPass.scene, this.camera);
  }

  // rows from the bottom
  readPixels() {
    const pixels = new Uint8Array(this.w * this.h * 4);
    this.three.readRenderTargetPixels(this.output, 0, 0, this.w, this.h, pixels);
    return pixels;
  }
}
