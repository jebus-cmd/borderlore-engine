// The Earth: land and sea floor from the satellite, and a sea that really moves (ambient waves + waves made by the
// countries).
import {
  THREE,
  shared,
  shaderMaterial,
  FS_SHADOW,
  fullscreenPass,
  vec3,
  vec4,
  renderTarget,
  QUAD,
  VS_QUAD,
} from './base.js';
import { LIGHT, MAPS, SEA, BODY } from './glsl.js';

function grid(n) {
  const points = new Float32Array((n + 1) * (n + 1) * 2);
  const index = new Uint32Array(n * n * 6);
  let k = 0;
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      points[k++] = (i / n) * 2 - 1;
      points[k++] = (j / n) * 2 - 1;
    }
  k = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      const b = a + 1;
      const c = a + n + 1;
      const d = c + 1;
      index[k++] = a;
      index[k++] = b;
      index[k++] = d;
      index[k++] = a;
      index[k++] = d;
      index[k++] = c;
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('aG', new THREE.BufferAttribute(points, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

const GRID = /* glsl */ `
  in vec2 aG;
  uniform vec4 uGrid;
  uniform mat4 uViewProj;

  vec2 gridPoint() {
    vec2 u = aG;
    vec2 p = uGrid.xy + sign(u) * uGrid.z * (exp(uGrid.w * abs(u)) - 1.0) / (exp(uGrid.w) - 1.0);
    float l = length(p);
    return l > 11.8 ? p * (11.8 / l) : p;
  }
`;

export const VS_LAND =
  MAPS +
  GRID +
  /* glsl */ `
  out vec3 vP;
  out vec2 vp;

  void main() {
    vec2 p = gridPoint();
    vec2 g = terrainAt(p);
    float h = g.y > 0.0 ? seabed(g.y) : g.x * 1.25 + 0.007 * (1.0 - exp(g.y / 0.012));
    vec3 P = toSphere(p, h);
    vP = P;
    vp = p;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

export const FS_LAND =
  LIGHT +
  MAPS +
  /* glsl */ `
  uniform sampler2D uColorWide, uColorFine, uNoise;
  uniform float uMirror;
  in vec3 vP;
  in vec2 vp;
  out vec4 o;

  void main() {
    if (uMirror > 0.5) discard;
    vec2 p = vp;
    vec2 g = terrainAt(p);
    vec3 n = sphereNormal(p);
    mat3 B = tangentFrame(n);
    vec3 V = normalize(uCamPos - vP);
    float dist = length(uCamPos - vP);
    vec2 a = (p - uRectWide.xy) / (uRectWide.zw - uRectWide.xy);
    vec2 b = (p - uRectFine.xy) / (uRectFine.zw - uRectFine.xy);
    vec3 c = texture(uColorWide, a).rgb;
    vec3 cf = texture(uColorFine, b).rgb;
    vec2 f = min(b, 1.0 - b) * (uRectFine.zw - uRectFine.xy);
    c = mix(c, cf, smoothstep(0.02, 0.16, min(f.x, f.y)));
    vec4 r = texture(uNoise, p * 1.9);
    vec4 r2 = texture(uNoise, p * 7.3);
    float e = 0.0042;
    vec2 sl = vec2(terrainAt(p + vec2(e, 0.0)).x - terrainAt(p - vec2(e, 0.0)).x,
        terrainAt(p + vec2(0.0, e)).x - terrainAt(p - vec2(0.0, e)).x) / (2.0 * e);
    float land = smoothstep(0.0, -0.004, g.y);
    vec3 albedo;
    float occ = 1.0;
    if (land > 0.0) {
      float l = dot(c, vec3(0.3, 0.6, 0.1));
      vec3 t = max(mix(vec3(l), c, 1.25) * 1.02, vec3(0.0));
      t = pow(t, vec3(1.1));
      float green = smoothstep(0.0, 0.05, t.g - t.r * 0.94);
      t *= mix(1.0, 0.8 + 0.45 * r2.x, 0.75);
      t = mix(t, t * vec3(0.86, 1.04, 0.8), green * 0.6);
      vec2 bu = (vec2(texture(uNoise, p * 7.3 + vec2(0.004, 0.0)).x, texture(uNoise, p * 7.3 + vec2(0.0, 0.004)).x)
          - r2.x) * mix(0.55, 0.95, green);
      sl = sl * 3.2 + bu;
      float shore = smoothstep(-0.022, -0.002, g.y);
      t = mix(t, vec3(0.58, 0.47, 0.3) * (0.8 + 0.4 * r2.x), shore * 0.75);
      t *= mix(1.0, 0.62, smoothstep(-0.006, -0.001, g.y));
      albedo = t;
    } else {
      float pr = -seabed(g.y);
      albedo = mix(vec3(0.6, 0.52, 0.35), vec3(0.07, 0.13, 0.13), smoothstep(0.02, 0.22, pr)) * (0.7 + 0.6 * r.x);
      sl = (vec2(texture(uNoise, p * 1.9 + vec2(0.004, 0.0)).x, texture(uNoise, p * 1.9 + vec2(0.0, 0.004)).x)
          - r.x) * 1.6;
    }
    vec3 N = normalize(B * vec3(-sl, 1.0));
    vec3 k = shade(vP, N, V, n, albedo, 0.92, 0.02 * land, 0.0, occ);
    o = vec4(k, 1.0);
  }
`;

export const VS_SEA =
  MAPS +
  SEA +
  GRID +
  /* glsl */ `
  out vec3 vP, vNb;
  out vec2 vp;
  out float vH, vOn;

  void main() {
    vec2 p = gridPoint();
    vec2 g = terrainAt(p);
    float calm = smoothstep(-0.02, 0.14, g.y) * smoothstep(9.0, 3.0, length(p - uGrid.xy));
    vec4 s = simAt(p);
    float h = ambientWaves(p, calm).x + s.x;
    h = max(h, -0.09);
    vH = h;
    float ks = smoothstep(0.02, 0.4, g.y);
    vec4 od = giantWave(p) * ks;
    vNb = mix(vec3(0.0, 0.0, 1.0), giantWaveNormal(p), ks);
    vOn = od.w * step(0.0001, uCrestSize.x);
    vec3 P = toSphere(p + od.xy, h + od.z);
    vP = P;
    vp = p;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

export const FS_SEA =
  LIGHT +
  MAPS +
  SEA +
  /* glsl */ `
  uniform sampler2D uOpaque, uDepth, uReflection, uNoise;
  uniform mat4 uInvViewProj;
  uniform vec2 uResolution;
  uniform vec3 uSeaColor;
  uniform float uFoam;
  in vec3 vP, vNb;
  in vec2 vp;
  in float vH, vOn;
  out vec4 o;

  void main() {
    if (simAt(vp).w > 0.046) discard;
    if (abs(texelFetch(uOpaque, ivec2(gl_FragCoord.xy), 0).a - 0.5) < 0.2) discard;
    vec2 g = terrainAt(vp);
    float b0 = texture(uNoise, vp * 1.15 + uTime * 0.004).x;
    float sw = 0.0055 * sin(uTime * 1.5 + b0 * 11.0 + vp.x * 3.0) + 0.004 * (b0 - 0.5);
    float sd = g.y + sw + vH * 0.35;
    if (sd < -0.0015) discard;
    vec3 n = sphereNormal(vp);
    mat3 B = tangentFrame(n);
    vec3 V = normalize(uCamPos - vP);
    float dist = length(uCamPos - vP);
    float calm = smoothstep(-0.02, 0.14, g.y);
    vec4 s = simAt(vp);
    vec3 on = ambientWaves(vp, calm * 0.9 + 0.1);
    vec2 sl = on.yz + simSlope(vp);
    float lon = smoothstep(2.2, 9.0, dist);
    vec2 q1 = vp * 3.1 + vec2(uTime * 0.021, uTime * 0.013);
    vec2 q2 = vp * 5.7 - vec2(uTime * 0.017, -uTime * 0.024);
    float e = 0.0035;
    vec2 mi = vec2(texture(uNoise, q1 + vec2(e, 0.0)).x - texture(uNoise, q1 - vec2(e, 0.0)).x,
        texture(uNoise, q1 + vec2(0.0, e)).x - texture(uNoise, q1 - vec2(0.0, e)).x)
        + vec2(texture(uNoise, q2 + vec2(e, 0.0)).x - texture(uNoise, q2 - vec2(e, 0.0)).x,
        texture(uNoise, q2 + vec2(0.0, e)).x - texture(uNoise, q2 - vec2(0.0, e)).x) * 0.8;
    sl += mi * 1.75 * uWaveAmp * (1.0 - 0.45 * lon);
    sl /= (1.0 + 0.55 * length(sl));
    vec3 N = normalize(B * (vNb / max(vNb.z, 0.35) + vec3(-sl, 0.0)));
    if (dot(N, V) < 0.02) N = normalize(N + V * (0.04 - dot(N, V)));

    // what lies below: the scene already drawn, displaced by the waves
    vec2 uv = gl_FragCoord.xy / uResolution;
    vec2 sp = (sl) * vec2(0.03, 0.03) * saturate(1.6 / dist);
    vec2 uq = clamp(uv + sp, 0.001, 0.999);
    float z = texture(uDepth, uq).r;
    if (z < gl_FragCoord.z) {
      uq = uv;
      z = texture(uDepth, uq).r;
    }
    vec4 W = uInvViewProj * vec4(uq * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
    vec3 Pf = W.xyz / W.w;
    float below = length(Pf - vP);
    vec3 bottom = texture(uOpaque, uq).rgb;
    vec3 Tr = exp(-vec3(11.5, 3.1, 2.15) * below * 1.45);
    float so = shadowAt(uSunShadow, uSunShadowMat, vP + n * 0.002) * cloudShadow(vP);
    vec3 L = uSunDir;
    float nl = saturate(mix(dot(n, L), dot(N, L), 0.62));
    vec3 inside = uSeaColor * (uSunColor * nl * so * 0.34
        + uSkyColor * 0.55 * shadowAt(uSkyShadow, uSkyShadowMat, vP + n * 0.003));
    float crest = saturate(vH * 7.0 + 0.1);
    float highWave = smoothstep(0.42, 1.0, vOn) * saturate(uCrestSize.x * 3.0);
    inside += vec3(0.012, 0.11, 0.1) * uSunColor * so * crest
        * (0.25 + 0.75 * pow(saturate(dot(V, -normalize(L - n * dot(L, n) * 0.6)) * 0.5 + 0.5), 2.0));
    inside += vec3(0.01, 0.15, 0.135) * uSunColor * highWave * (0.35 + 0.65 * vOn);
    vec3 c = bottom * Tr + inside * (1.0 - Tr);
    float nv = saturate(dot(N, V));
    float F = 0.021 + 0.979 * pow(1.0 - nv, 5.0);
    vec3 Rr = reflect(-V, N);
    Rr.z = abs(Rr.z);
    vec4 ri = textureLod(uReflection, clamp(uv + (B * vec3(sl, 0.0)).xy * vec2(0.05, 0.06) * saturate(2.0 / dist),
        0.001, 0.999), 0.0);
    vec3 rf = mix(skyColor(Rr) * 0.8, ri.rgb, ri.a);
    c = mix(c, rf, F);
    vec3 H = normalize(L + V);
    float a = 0.085 + 0.05 * lon;
    float nh = saturate(dot(N, H));
    c += uSunColor * so * saturate(dot(N, L)) * D_GGX(nh, a) * V_G(saturate(dot(N, L)) + 0.01, nv + 0.01, a)
        * (0.021 + 0.979 * pow(1.0 - saturate(dot(L, H)), 5.0)) * 1.15;

    // foam: on the shore, around the countries, where the wave breaks
    float t1 = 1.0 - texture(uNoise, vp * 4.1 + sl * 0.03).g;
    float t2 = 1.0 - texture(uNoise, vp * 11.7 + 0.31).g;
    float t3 = texture(uNoise, vp * 23.0).a;
    float tr = t1 * 0.55 + t2 * 0.33 + t3 * 0.18;
    float shore = smoothstep(0.03, 0.0, sd) * (0.55 + 0.45 * b0)
        + 0.55 * smoothstep(0.012, 0.0, abs(sd - 0.04 - 0.016 * sin(uTime * 1.1 + b0 * 9.0)))
        * smoothstep(0.35, 0.7, b0);
    vec2 qo = vp - uCrest.xy;
    float alongWave = dot(qo, uCrest.zw);
    float acrossWave = dot(qo, vec2(-uCrest.w, uCrest.z));
    float streaks = texture(uNoise, vec2(acrossWave * 1.7, alongWave * 0.3 - uTime * 0.35)).x;
    float so2 = vOn * saturate(uCrestSize.x * 4.0) * uCrestShape.z;
    float tufts = texture(uNoise, vec2(acrossWave * 0.9 + 3.0, alongWave * 0.8 - uTime * 0.12)).a;
    float waveFoam = smoothstep(0.9, 0.995, vOn + 0.1 * (tufts - 0.5)) * so2 * 0.92
        + smoothstep(0.34, 0.94, vOn) * so2 * (0.66 * smoothstep(0.52, 0.8, streaks))
        * (alongWave > 0.0 ? 1.0 : 0.7);
    waveFoam *= mix(1.0, 0.35, smoothstep(-0.3, -0.62, acrossWave) * step(0.0001, uCrestSize.x));
    float f = saturate(shore * 0.85 + s.z * mix(0.98, 0.55, highWave) + waveFoam
        + smoothstep(0.55, 1.05, length(sl)) * 0.35 * calm);
    float m = smoothstep(1.07 - f * 0.9, 1.33 - f * 0.9, tr + 0.18 * f) * saturate(f * 2.4) * uFoam;
    vec2 ps = vp * vec2(5.3, 5.3) + vec2(0.0, uTime * 0.05);
    float es = 0.01;
    float q0 = texture(uNoise, ps).x * 0.6 + texture(uNoise, ps * 2.7).x * 0.4;
    vec2 gs = (vec2(texture(uNoise, ps + vec2(es, 0.0)).x * 0.6 + texture(uNoise, (ps + vec2(es, 0.0)) * 2.7).x
        * 0.4, texture(uNoise, ps + vec2(0.0, es)).x * 0.6 + texture(uNoise, (ps + vec2(0.0, es)) * 2.7).x * 0.4)
        - q0) * mix(4.5, 9.0, highWave);
    vec3 Nf = normalize(N + B * vec3(-gs + vec2((t2 - 0.5) * 0.5, (t3 - 0.5) * 0.6), 0.0));
    float cavity = mix(1.0, 0.62 + 0.62 * smoothstep(0.25, 0.7, q0), 0.85);
    vec3 fs = vec3(0.74, 0.8, 0.83) * cavity
        * (uSunColor * saturate(dot(Nf, L) * 0.88 + 0.12) * so * 0.76 + uSkyColor * 1.0 + uBounce);
    c = mix(c, fs, saturate(m) * 0.96);
    o = vec4(c, 1.0);
  }
`;

export class Earth {
  constructor() {
    this.landGrid = grid(1100);
    this.seaGrid = grid(1300);
    this.land = new THREE.Mesh(this.landGrid, shaderMaterial(VS_LAND, FS_LAND));
    this.land.frustumCulled = false;
    this.seaUniforms = {
      uOpaque: { value: null },
      uDepth: { value: null },
      uReflection: { value: null },
      uSeaColor: { value: vec3(0.0045, 0.052, 0.132) },
      uFoam: { value: 1 },
    };
    this.sea = new THREE.Mesh(this.seaGrid, shaderMaterial(VS_SEA, FS_SEA, this.seaUniforms));
    this.sea.frustumCulled = false;

    // always the same waves
    let state = 7;
    const random = () => {
      state = (state * 16807) % 2147483647;
      return state / 2147483647;
    };
    shared.uWaves.value.forEach((o, i) => {
      const l = 0.74 * Math.pow(0.036 / 0.74, i / 17) * (1 + 0.12 * (random() - 0.5));
      const k = (2 * Math.PI) / l;
      const a = 3.75 + (random() - 0.5) * 2.1;
      o.set(Math.cos(a) * k, Math.sin(a) * k, 0.058 * (1 - (0.3 * i) / 17), random() * 6.28);
    });
  }
}

// --- water that responds: the wave equation on a grid, with land as shores and countries displacing it
const FS_WATER_STEP =
  MAPS +
  /* glsl */ `
  // uStep: dt, wave speed, push, 1/N
  in vec2 uv;
  layout(location = 0) out vec4 o;
  uniform sampler2D uState, uFootprint, uNoise;
  uniform vec4 uWaterRect;
  uniform vec4 uStep;
  uniform vec4 uHits[6];
  uniform vec4 uHitsB[6];
  uniform float uFoamBirth;

  float V(vec2 u) {
    vec2 e = vec2(uStep.w);
    float a = textureLod(uFootprint, u, 0.0).x * 0.25;
    a += (textureLod(uFootprint, u + vec2(e.x * 1.5, 0.0), 0.0).x
        + textureLod(uFootprint, u - vec2(e.x * 1.5, 0.0), 0.0).x
        + textureLod(uFootprint, u + vec2(0.0, e.y * 1.5), 0.0).x
        + textureLod(uFootprint, u - vec2(0.0, e.y * 1.5), 0.0).x) * 0.125;
    a += (textureLod(uFootprint, u + e * 1.5, 0.0).x + textureLod(uFootprint, u - e * 1.5, 0.0).x
        + textureLod(uFootprint, u + vec2(e.x, -e.y) * 1.5, 0.0).x
        + textureLod(uFootprint, u + vec2(-e.x, e.y) * 1.5, 0.0).x) * 0.0625;
    return a;
  }

  float shoreAt(vec2 p) {
    return terrainAt(p).y;
  }

  void main() {
    vec2 p = uv / uWaterRect.z + uWaterRect.xy;
    float e = uStep.w;
    float dx = e / uWaterRect.z;
    vec4 s = textureLod(uState, uv, 0.0);
    vec4 st = textureLod(uFootprint, uv, 0.0);
    float sd = shoreAt(p);
    if (sd < -0.012) {
      o = vec4(0.0, 0.0, s.z * 0.99, V(uv));
      return;
    }
    vec4 l = textureLod(uState, uv - vec2(e, 0.0), 0.0);
    vec4 r = textureLod(uState, uv + vec2(e, 0.0), 0.0);
    vec4 d = textureLod(uState, uv - vec2(0.0, e), 0.0);
    vec4 u = textureLod(uState, uv + vec2(0.0, e), 0.0);
    vec4 ld = textureLod(uState, uv + vec2(-e, -e), 0.0);
    vec4 rd = textureLod(uState, uv + vec2(e, -e), 0.0);
    vec4 lu = textureLod(uState, uv + vec2(-e, e), 0.0);
    vec4 ru = textureLod(uState, uv + vec2(e, e), 0.0);
    float shore = smoothstep(0.03, -0.004, sd);
    float lap = (4.0 * (l.x + r.x + d.x + u.x) + ld.x + rd.x + lu.x + ru.x - 20.0 * s.x) / 6.0;
    float c = uStep.y * mix(1.0, 0.55, shore);
    float k = c * c * uStep.x * uStep.x / (dx * dx);
    float vel = s.y + lap * k;
    float mean = (l.y + r.y + d.y + u.y) * 0.25;
    vel = mix(vel, mean, 0.018);
    vel *= 1.0 - uStep.x * (0.55 + 9.0 * shore);
    float h = s.x + vel;
    float v = V(uv);
    float dv = v - s.w;
    h += clamp(dv, -0.05, 0.05) * uStep.z;
    for (int i = 0; i < 6; i++) {
      vec4 q = uHits[i];
      if (q.w != 0.0) {
        vec2 w = (p - q.xy) / q.z;
        float g = exp(-dot(w, w));
        h += q.w * g * (1.0 - uHitsB[i].x * dot(w, w)) * uStep.x;
      }
    }
    vec2 b = min(uv, 1.0 - uv);
    float bo = smoothstep(0.0, 0.07, min(b.x, b.y));
    h *= mix(0.985, 1.0 - uStep.x * 0.2, bo);
    vel *= mix(0.97, 1.0, bo);
    h = clamp(h, -0.1, 0.17);
    float inside = smoothstep(0.015, 0.05, v);
    h = mix(h, h * 0.93, inside);
    vel *= 1.0 - 0.08 * inside;
    float cb = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7854;
      cb += textureLod(uFootprint, uv + vec2(cos(a), sin(a)) * e * 4.5, 0.0).y;
    }
    cb *= 0.125;
    float edge = smoothstep(0.03, 0.4, cb) * (1.0 - smoothstep(0.62, 0.98, cb));
    float speed = abs(vel) / uStep.x;
    float fo = max(s.z * exp(-uStep.x / 0.5), 0.0);
    fo = mix(fo, (l.z + r.z + d.z + u.z) * 0.25, 0.022);
    float birth = smoothstep(1.0, 2.8, speed) * 0.75 + smoothstep(0.055, 0.13, abs(h)) * 0.35
        + edge * (0.24 + (dv > 0.0 ? 0.8 : 0.18) * smoothstep(0.0002, 0.003, abs(dv)))
        + (dv > 0.0 ? 0.4 : 0.1) * smoothstep(0.0008, 0.005, abs(dv));
    birth *= (0.4 + 1.0 * smoothstep(0.34, 0.66,
        textureLod(uNoise, p * 2.3 + 0.2 * textureLod(uNoise, p * 0.9, 0.0).zx, 0.0).x * 0.55
        + textureLod(uNoise, p * 6.1, 0.0).x * 0.45)) * uFoamBirth;
    for (int i = 0; i < 6; i++) {
      vec4 q = uHits[i];
      if (q.w != 0.0) {
        vec2 w = (p - q.xy) / q.z;
        birth += uHitsB[i].y * exp(-dot(w, w) * 0.8);
      }
    }
    fo = max(fo, min(birth, 0.94) * smoothstep(-0.012, 0.01, sd));
    o = vec4(h, vel, fo, v);
  }
`;

export class Water {
  constructor(n = 1024) {
    this.size = n;
    const target = () => renderTarget(n, n, THREE.FloatType);
    this.ping = target();
    this.pong = target();
    this.footprint = renderTarget(n, n, THREE.HalfFloatType);
    this.scene = new THREE.Scene();
    this.camera = new THREE.Camera();
    this.uniforms = {
      uState: { value: null },
      uFootprint: { value: this.footprint.texture },
      uStep: { value: vec4(1 / 480, 1.15, 0.42, 1 / n) },
      uHits: { value: Array.from({ length: 6 }, () => vec4()) },
      uHitsB: { value: Array.from({ length: 6 }, () => vec4()) },
      uFoamBirth: { value: 1 },
    };
    this.pass = fullscreenPass(FS_WATER_STEP, this.uniforms);
    this.dt = 1 / 480;
    this.time = 0;
  }

  setRect(x0, y0, side) {
    shared.uWaterRect.value.set(x0, y0, 1 / side, side / this.size);
  }

  reset(three, t) {
    this.time = t;
    for (const target of [this.ping, this.pong, this.footprint]) {
      three.setRenderTarget(target);
      three.setClearColor(0, 0);
      three.clear();
    }
    shared.uWater.value = this.ping.texture;
    this.firstStep = true;
  }

  // advances the water to second t
  advanceTo(three, t, update, hitsAt) {
    while (this.time + this.dt * 0.5 < t) {
      this.time += this.dt;
      update(this.time);
      three.setRenderTarget(this.footprint);
      three.setClearColor(0, 0);
      three.clear();
      three.render(this.scene, this.camera);
      const hits = hitsAt(this.time);
      this.uniforms.uHits.value.forEach((q, i) => {
        const k = hits[i];
        if (k) {
          q.set(k.x, k.y, k.radius, k.force);
          this.uniforms.uHitsB.value[i].set(k.ring ?? 1, k.foam ?? 0, 0, 0);
        } else q.set(0, 0, 1, 0);
      });
      if (this.firstStep) {
        this.uniforms.uStep.value.z = 0;
      }
      this.uniforms.uState.value = this.ping.texture;
      three.setRenderTarget(this.pong);
      three.render(this.pass.scene, this.camera);
      [this.ping, this.pong] = [this.pong, this.ping];
      shared.uWater.value = this.ping.texture;
      if (this.firstStep) {
        this.firstStep = false;
        this.uniforms.uStep.value.z = this.push ?? 0.42;
      }
    }
  }
}

export const VS_FOOTPRINT =
  BODY +
  SEA +
  /* glsl */ `
  in vec3 aV;
  uniform vec4 uHeights;
  out float vV;

  void main() {
    vec2 q = aV.xy;
    mat4 M;
    skin(q, M);
    float draft = uHeights.w * uScale;
    vec3 w = toMap((M * vec4(bodyPoint(q, -uHeights.w), 1.0)).xyz);
    vV = clamp((giantWave(w.xy).z - w.z) / draft, 0.0, 1.25) * draft;
    vec2 u = (w.xy - uWaterRect.xy) * uWaterRect.z * 2.0 - 1.0;
    gl_Position = vec4(u, 0.0, 1.0);
  }
`;

export const FS_FOOTPRINT = /* glsl */ `
  in float vV;
  out vec4 o;

  void main() {
    o = vec4(vV, 1.0, 0.0, 1.0);
  }
`;
