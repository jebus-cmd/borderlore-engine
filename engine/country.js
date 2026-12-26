// A country as a character: ground with its real relief and the flag, rocky edges, trees, eyes, lids, brows, and a
// mouth opened in the ground.
import {
  THREE,
  shared,
  BONES,
  EARTH_R,
  shaderMaterial,
  FS_SHADOW,
  vec3,
  vec4,
  loadBin,
  loadTexture,
  halfTexture,
  toSphere,
  standAt,
  rad,
  clamp,
  mix,
} from './base.js';
import { LIGHT, BODY, MOUTH, MIRROR } from './glsl.js';
import { VS_FOOTPRINT, FS_FOOTPRINT } from './earth.js';

const TERRAIN =
  BODY +
  MOUTH +
  /* glsl */ `
  // uHeights: top, relief, radius of the rim, draft
  // uFaceRelief: relief kept under the face
  uniform sampler2D uRelief, uNoise;
  uniform vec4 uRect, uHeights, uEyeSockets[2], uFaceRelief;

  float relief(vec2 p, float l) {
    vec2 u = (p - uRect.xy) / (uRect.zw - uRect.xy);
    return textureLod(uRelief, vec2(u.x, 1.0 - u.y), l).r;
  }

  float faceMask(vec2 p) {
    float k = 0.0;
    for (int i = 0; i < 2; i++) {
      float d = length(p - uEyeSockets[i].xy) / uEyeSockets[i].z;
      k = max(k, 1.0 - smoothstep(1.05, 1.75, d));
    }
    vec2 q = (p - uMouth.xy) / vec2(uMouth.z * 1.5, uMouth.z * 1.15);
    return max(k, 1.0 - smoothstep(0.75, 1.35, length(q)));
  }

  float groundHeight(vec2 p, float l) {
    float z = uHeights.x + uHeights.y * relief(p, l) * mix(1.0, uFaceRelief.x, faceMask(p));
    for (int i = 0; i < 2; i++) {
      float d = length(p - uEyeSockets[i].xy) / uEyeSockets[i].z;
      z += uEyeSockets[i].w * exp(-pow((d - 1.06) / 0.17, 2.0));
      if (d < 1.0) z -= uEyeSockets[i].z * 0.22 * (1.0 - d * d);
    }
    return z;
  }

  float edgeDrop(float d) {
    float r = uHeights.z;
    float e = saturate(1.0 - d / r);
    return r * (1.0 - sqrt(max(0.0, 1.0 - e * e)));
  }
`;

const VS_TOP =
  TERRAIN +
  /* glsl */ `
  in vec4 aV;
  in vec2 aN;
  uniform mat4 uViewProj;
  out vec3 vP, vA, vB, vN;
  out vec4 vq;
  out float vs;

  void main() {
    float s;
    vec2 q = openGround(aV.xy, s);
    float z = groundHeight(aV.xy, 0.0) - edgeDrop(aV.z);
    mat4 M;
    skin(q, M);
    vec3 n = bodyNormal(q);
    mat3 B = mat3(M) * tangentFrame(n);
    vA = B[0];
    vB = B[1];
    vN = B[2];
    vec3 P = (M * vec4(bodyPoint(q, z), 1.0)).xyz;
    P = mirror(P);
    vP = P;
    vq = vec4(aV.xy, q);
    vs = aV.z;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const MOUTH_HOLE = /* glsl */ `
  bool inMouthHole(vec2 q) {
    vec2 k = q - uMouth.xy;
    if (uMouth.z <= 0.0 || abs(k.x) >= mouthHalfWidth()) return false;
    vec2 A = mouthGap(k.x);
    float y = k.y - mouthLine(k.x);
    return y < A.x * 0.985 && y > -A.y * 0.985;
  }

  float lipBulge(float x) {
    float T = clamp(x / mouthHalfWidth(), -1.0, 1.0);
    return uLips.x * (0.3 + 0.7 * pow(max(0.0, 1.0 - T * T), 0.55));
  }

  // seen from the camera, is the point visible through the opening of the lips? The height of the lips follows the
  // relief
  uniform mat4 uMouthInv;

  float lipTop(float x) {
    float w = mouthHalfWidth();
    x = clamp(x, -w, w);
    return groundHeight(uMouth.xy + vec2(x, mouthLine(x)), 1.0) - uHeights.x - 0.004;
  }

  bool throughMouth(vec3 P, float margin, float lat, bool below) {
    vec3 a = (uMouthInv * vec4(uCamPos, 1.0)).xyz;
    vec3 b = (uMouthInv * vec4(P, 1.0)).xyz;
    if (uMouth.z <= 0.0 || a.z <= 0.0) return !below;
    float zl = lipTop(b.x) + uLips.x * 0.25;
    if (b.z >= zl) return !below;
    vec2 k = b.xy;
    for (int i = 0; i < 2; i++) {
      k = a.xy + (b.xy - a.xy) * ((a.z - zl) / (a.z - b.z));
      zl = min(lipTop(k.x) + uLips.x * 0.25, a.z * 0.9);
      if (b.z >= zl) return !below;
    }
    k = a.xy + (b.xy - a.xy) * ((a.z - zl) / (a.z - b.z));
    float w = mouthHalfWidth();
    if (abs(k.x) >= w * lat) return false;
    vec2 A = mouthGap(clamp(k.x, -w * 0.97, w * 0.97));
    float y = k.y - mouthLine(k.x);
    float m = lipBulge(k.x) * margin;
    return y < A.x + m && y > -A.y - m;
  }

  bool outsideMouth(vec3 P) {
    return !throughMouth(P, 1.75, 1.03, false);
  }

  bool insideMouth(vec3 P) {
    return throughMouth(P, 0.55, 0.99, true);
  }
`;

const FS_TOP =
  LIGHT +
  TERRAIN +
  MOUTH_HOLE +
  /* glsl */ `
  uniform sampler2D uSkin;
  uniform vec3 uLipColor;
  uniform float uSoil;
  uniform vec4 uTint;
  in vec3 vP, vA, vB, vN;
  in vec4 vq;
  in float vs;
  out vec4 o;

  float altoF(vec2 p, float l) {
    float s = (p.y - uMouth.y) - mouthLine(p.x - uMouth.x);
    return groundHeight(p, l);
  }

  void main() {
    if (inMouthHole(vq.zw)) discard;
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    vec2 p = vq.xy;
    {
      vec2 k = p - uMouth.xy;
      float T = abs(k.x) / mouthHalfWidth();
      if (T < 1.04 && abs(k.y - mouthLine(k.x)) < uLips.x * 1.05 * sqrt(max(0.0, 1.0 - T * T * 0.92))) discard;
    }
    vec3 V = normalize(uCamPos - vP);
    float dist = length(uCamPos - vP);
    float U = (uRect.z - uRect.x);
    float e = U * 0.0011;
    float z0 = altoF(p, 0.0);
    vec2 sl = vec2(altoF(p + vec2(e, 0.0), 0.0) - z0, altoF(p + vec2(0.0, e), 0.0) - z0) / e;
    vec2 u = (p - uRect.xy) / (uRect.zw - uRect.xy);
    vec3 c = texture(uSkin, u).rgb;
    float s = (p.y - uMouth.y) - mouthLine(p.x - uMouth.x);
    float lb = 0.0;
    float vk = faceMask(p);
    float f = 1.8 / uSoil;
    vec4 r = texture(uNoise, p * f);
    vec4 r2 = texture(uNoise, p * f * 4.7);
    float g = 0.0025 * uSoil;
    vec2 bu = (vec2(texture(uNoise, p * f * 4.7 + vec2(0.0045, 0.0)).x,
        texture(uNoise, p * f * 4.7 + vec2(0.0, 0.0045)).x) - r2.x) * mix(0.95, 0.22, lb);
    vec2 bg = (vec2(texture(uNoise, p * f + vec2(0.004, 0.0)).x, texture(uNoise, p * f + vec2(0.0, 0.004)).x) - r.x)
        * mix(0.9, 0.2, lb);
    sl = sl * mix(1.0, 0.9, lb) + bu + bg;
    float rr = uHeights.z;
    float ee = saturate(1.0 - vs / rr);
    vec3 nn = normalize(vN);
    vec3 aa = normalize(vA);
    vec3 bb = normalize(vB);
    vec3 N = normalize(-aa * sl.x - bb * sl.y + nn);
    float luma = dot(c, vec3(0.3, 0.6, 0.1));
    c = mix(vec3(luma), c, uTint.x) * uTint.y;
    c = mix(c, vec3(luma) * vec3(1.22, 1.0, 0.55), 0.2);
    c *= mix(0.62 + 0.66 * r2.x, 1.0, lb * 0.7) * (0.86 + 0.28 * r.x);
    float steep = smoothstep(0.55, 1.6, length(sl));
    c = mix(c, c * vec3(0.55, 0.46, 0.38) + vec3(0.02, 0.014, 0.008), steep * 0.65 * (1.0 - lb));
    c = mix(c, uLipColor * (0.88 + 0.24 * r2.x), lb * 0.86);
    c *= mix(1.0, 0.55, ee * ee * 0.8);
    float occ = 1.0;
    for (int i = 0; i < 2; i++) {
      float d = length(p - uEyeSockets[i].xy) / uEyeSockets[i].z;
      occ *= mix(0.35, 1.0, smoothstep(0.92, 1.3, d));
    }
    occ *= mix(1.0, 0.45, lb * exp(-abs(s) / (uLips.x * 0.35)));
    vec3 k = shade(vP, N, V, nn, c, mix(0.88, 0.42, lb), mix(0.02, 0.035, lb), lb * 0.35, occ);
    o = vec4(k, 1.0);
  }
`;

const FS_TOP_SHADOW =
  TERRAIN +
  /* glsl */ `uniform vec3 uCamPos;` +
  MOUTH_HOLE +
  /* glsl */ `
  in vec4 vq;
  out vec4 o;

  void main() {
    if (inMouthHole(vq.zw)) discard;
    o = vec4(1.0);
  }
`;

// --- lips: two rolls of ground that follow the opening and end inside the mouth
const VS_LIPS =
  TERRAIN +
  /* glsl */ `
  // aLip: along (-1..1), around (0..1), upper or lower
  in vec3 aLip;
  uniform mat4 uViewProj;
  out vec3 vP, vN;
  out vec4 vq;

  float lipThickness(float T) {
    return uLips.x * (0.3 + 0.7 * pow(max(0.0, 1.0 - T * T), 0.55));
  }

  vec3 pt(float T, float a, float lat, out vec2 root) {
    float w = mouthHalfWidth();
    float x = T * w * 1.05;
    float Ta = clamp(x / w, -1.0, 1.0);
    vec2 A = mouthGap(x);
    float li = mouthLine(x);
    float r = lipThickness(T) * (lat > 0.0 ? 0.9 : 1.12) * (1.0 - 0.22 * uMouthShape.y);
    float th = mix(-1.35, 3.05, a);
    float arch = lat > 0.0 ? 1.0 + 0.16 * exp(-T * T * 30.0) * -1.0 + 0.1 * exp(-pow((abs(T) - 0.3) / 0.16, 2.0))
        : 1.0;
    float ap = lat > 0.0 ? A.x : A.y;
    float inward = th < 0.0 ? 0.55 * (1.0 - cos(th)) : 1.0 - cos(th);
    float y = li + lat * (ap + r * inward * arch);
    float z = (th < 0.0 ? 1.5 : 1.0) * sin(th) * uLips.y * (r / uLips.x) * 1.05;
    root = vec2(x, li);
    return vec3(x, y, z);
  }

  void main() {
    vec2 f, g;
    vec3 a = pt(aLip.x, aLip.y, aLip.z, f);
    vec3 b = pt(aLip.x + 0.012, aLip.y, aLip.z, g);
    vec3 c = pt(aLip.x, aLip.y + 0.012, aLip.z, g);
    vec3 n = normalize(cross(b - a, c - a)) * aLip.z;
    if (aLip.z > 0.0) n = n;
    vec2 q = a.xy + uMouth.xy;
    float z = groundHeight(uMouth.xy + f, 1.0) + a.z - uHeights.x * 0.004;
    mat4 M;
    skin(q, M);
    mat3 B = mat3(M) * tangentFrame(bodyNormal(q));
    vec3 P = (M * vec4(bodyPoint(q, z), 1.0)).xyz;
    P = mirror(P);
    vP = P;
    vN = B * n;
    vq = vec4(aLip.xyz, 0.0);
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_LIPS =
  LIGHT +
  TERRAIN +
  /* glsl */ `
  uniform vec3 uLipColor;
  in vec3 vP, vN;
  in vec4 vq;
  out vec4 o;

  void main() {
    if (uMirror > 0.5) discard;
    vec3 V = normalize(uCamPos - vP);
    vec3 N = normalize(vN);
    vec2 u = vec2(vq.x * 0.9, vq.y * 0.16 + vq.z * 0.3);
    vec4 r = texture(uNoise, u * 0.55);
    vec4 r2 = texture(uNoise, u * vec2(2.2, 1.1));
    N = normalize(N + vec3(r2.x - 0.5, r2.z - 0.5, r2.a - 0.5) * 0.2 + vec3(r.x - 0.5, r.z - 0.5, 0.0) * 0.16);
    float inward = smoothstep(0.42, 0.28, vq.y);
    vec3 c = uLipColor * (0.74 + 0.36 * r2.x + 0.16 * r.x);
    c = mix(c, vec3(0.42, 0.075, 0.06), inward * 0.75);
    float folds = texture(uNoise, vec2(vq.x * 1.1, vq.z * 0.2 + 0.37)).a;
    c *= 0.92 + 0.16 * folds;
    o = vec4(shade(vP, N, V, normalize(vN), c, mix(0.5, 0.34, inward), 0.036, 0.32,
        mix(0.34, 1.0, smoothstep(0.2, 0.44, vq.y))), 1.0);
  }
`;

// --- cliffs: layers of rock going down into the water
const ROCK = /* glsl */ `
  float rock(float u, float z) {
    float k = uHeights.z;
    vec2 w = vec2(u, z) / k;
    float a = texture2DLodR(vec2(w.x * 0.021, w.y * 0.03));
    float st = floor(w.y * 1.15 + a * 2.4);
    float b = fract(sin(st * 91.7) * 4373.1);
    float c = texture2DLodR(vec2(w.x * 0.083 + b * 7.0, w.y * 0.11));
    float down = saturate((uHeights.x - k - z) / (k * 1.2));
    return k * down * ((b - 0.35) * 0.85 + (a - 0.5) * 1.7 + (c - 0.5) * 1.0 + 0.25 * down);
  }
`;

const VS_SIDE =
  TERRAIN +
  /* glsl */ `
  float texture2DLodR(vec2 u) {
    return textureLod(uNoise, u, 0.0).x;
  }
` +
  ROCK +
  /* glsl */ `
  in vec2 aB, aBn;
  in vec2 aU;
  uniform mat4 uViewProj;
  out vec3 vP, vA, vB, vN;
  out vec4 vq;

  void main() {
    float s;
    float top = groundHeight(aB, 0.0) - uHeights.z;
    float z = mix(top, -uHeights.w, aU.y);
    float of = rock(aU.x, z) * step(0.001, aU.y);
    vec2 q0 = aB + aBn * of;
    vec2 q = openGround(q0, s);
    mat4 M;
    skin(q, M);
    mat3 B = mat3(M) * tangentFrame(bodyNormal(q));
    vN = B * vec3(aBn, 0.0);
    vA = B * vec3(-aBn.y, aBn.x, 0.0);
    vB = B[2];
    vec3 P = (M * vec4(bodyPoint(q, z), 1.0)).xyz;
    P = mirror(P);
    vP = P;
    vq = vec4(aU.x, z, top, aU.y);
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_SIDE =
  LIGHT +
  TERRAIN +
  MOUTH_HOLE +
  /* glsl */ `
  float texture2DLodR(vec2 u) {
    return textureLod(uNoise, u, 0.0).x;
  }
` +
  ROCK +
  /* glsl */ `
  uniform sampler2D uSkin;
  uniform vec4 uTint;
  uniform vec3 uRimColor;
  in vec3 vP, vA, vB, vN;
  in vec4 vq;
  out vec4 o;

  void main() {
    if (insideMouth(vP)) discard;
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    float k = uHeights.z;
    float e = k * 0.05;
    float a = rock(vq.x, vq.y);
    float du = (rock(vq.x + e, vq.y) - a) / e;
    float dz = (rock(vq.x, vq.y + e) - a) / e;
    vec2 w = vec2(vq.x, vq.y) / k;
    vec4 r = texture(uNoise, w * vec2(0.35, 0.5));
    vec4 r2 = texture(uNoise, w * vec2(0.06, 0.55) + 0.3);
    vec3 V = normalize(uCamPos - vP);
    vec3 N = normalize(normalize(vN) - normalize(vA) * clamp(du, -1.6, 1.6) - normalize(vB) * clamp(dz, -1.4, 1.4)
        + normalize(vA) * (r.x - 0.5) * 0.7 + normalize(vB) * (r.z - 0.5) * 0.5);
    float st = fract(sin(floor(w.y * 1.15 + texture2DLodR(vec2(w.x * 0.021, w.y * 0.03)) * 2.4) * 47.3) * 917.0);
    vec3 c = mix(vec3(0.4, 0.27, 0.165), vec3(0.6, 0.46, 0.31), st);
    c = mix(c, vec3(0.33, 0.22, 0.15), smoothstep(0.55, 0.8, r2.x));
    c *= 0.62 + 0.72 * r.x;
    float occ = mix(0.42, 1.0, smoothstep(-k * 0.9, k * 0.7, a));
    float su = (vq.z - vq.y) / k;
    float rim = smoothstep(1.15 + 1.1 * r2.x, 0.35, su);
    c = mix(c, uRimColor * (0.7 + 0.6 * r.x), rim);
    float ba = step(1e-4, uScale);
    float um = smoothstep(0.03, 0.006, vq.y * uScale + (r.x - 0.5) * 0.012) * ba;
    c *= mix(1.0, 0.42, um);
    c = mix(c, vec3(0.1, 0.16, 0.07), smoothstep(0.004, -0.03, vq.y * uScale) * 0.6 * ba);
    vec3 kk = shade(vP, N, V, normalize(vB), c, mix(0.9, 0.35, um), mix(0.02, 0.04, um), 0.0, occ);
    o = vec4(kk, 1.0);
  }
`;

// --- trees
const VS_TREES =
  TERRAIN +
  /* glsl */ `
  in vec3 position;
  in vec3 aI, aR;
  uniform mat4 uViewProj;
  uniform sampler2D uSkin;
  uniform vec4 uTrees, uTreeWind;
  uniform float uLocalTime;
  out vec3 vP, vNo, vCo, vUp;
  out vec3 vL;

  void main() {
    float s;
    vec2 q = openGround(aI.xy, s);
    float d = 1e3;
    for (int i = 0; i < 2; i++) d = min(d, length(aI.xy - uEyeSockets[i].xy) / uEyeSockets[i].z);
    vec2 bq = aI.xy - uMouth.xy;
    float bo = max(abs(bq.x) / (uMouth.z * 1.42), abs(s + uMouth.z * 0.1) / (uLips.x * 3.4));
    vec2 u = (aI.xy - uRect.xy) / (uRect.zw - uRect.xy);
    vec3 c = textureLod(uSkin, u, 2.5).rgb;
    float blue = smoothstep(0.02, 0.1, c.b - max(c.r, c.g));
    float ri = relief(aI.xy, 1.0);
    float k = smoothstep(1.1, 1.24, d) * smoothstep(0.98, 1.12, bo) * (1.0 - 0.75 * blue) * uTrees.w;
    float gr = mix(0.55, 1.45, aR.x * aR.x) * mix(0.72, 1.0, smoothstep(1.2, 1.9, d))
        * (1.0 - 0.45 * smoothstep(0.16, 0.42, ri));
    float clump = textureLod(uNoise, aI.xy * uTrees.z, 0.0).x;
    k *= smoothstep(0.36, 0.47, clump + aR.z * 0.12 + 0.05);
    float R = uTrees.x * gr * k;
    float tall = aR.y < 0.22 ? 1.55 : 1.0;
    vec3 L = position;
    float lump = 1.0 + 0.24 * sin(L.x * 5.0 + aR.x * 30.0) * sin(L.y * 5.3 + aR.y * 20.0)
        * sin(L.z * 4.7 + aR.z * 10.0);
    L *= lump;
    if (aR.y < 0.22) L.xy *= mix(1.15, 0.42, saturate(L.z * 0.5 + 0.5));
    vec3 local = vec3(L.xy * R, (L.z * 0.92 * tall + 0.72 * tall) * R);
    float hh = saturate(local.z / (R * 2.0 + 1e-5));
    vec2 ve = uTreeWind.xy * (0.6 + 0.4 * sin(uLocalTime * 3.1 + aI.x * 9.0 / uHeights.z * 0.02 + aR.x * 3.0))
        + uTreeWind.zw;
    ve += 0.05 * vec2(sin(uLocalTime * 5.3 + aR.x * 17.0), cos(uLocalTime * 4.7 + aR.y * 19.0));
    local.xy += ve * hh * hh * R * 2.2;
    float z = groundHeight(aI.xy, 1.0) - edgeDrop(aI.z) - R * 0.25;
    mat4 M;
    skin(q, M);
    mat3 B = mat3(M) * tangentFrame(bodyNormal(q));
    vec3 P = (M * vec4(bodyPoint(q, z), 1.0)).xyz + B * local;
    P = mirror(P);
    if (k < 0.05) P = vec3(0.0, 0.0, -50.0);
    vP = P;
    vUp = normalize(B[2]);
    vNo = B * normalize(vec3(L.xy, L.z * 1.1 + 0.12));
    vL = vec3(position.xy * 1.7 + aR.xy * 13.0, position.z * 1.7);
    float v = aR.z;
    c *= mix(0.66, 1.26, v) * mix(vec3(1.0), mix(vec3(1.1, 0.98, 0.8), vec3(0.86, 1.03, 1.05), aR.x), 0.45);
    vCo = mix(c * 0.4, c * 1.1, smoothstep(0.0, 0.85, hh));
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_TREES =
  LIGHT +
  /* glsl */ `
  uniform float uMirror;
  uniform vec4 uTint;
  in vec3 vP, vNo, vCo, vUp, vL;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    float n = vnoise3(vL * 3.2);
    float n2 = vnoise3(vL * 7.1 + 4.0);
    vec3 N = normalize(normalize(vNo) + (vec3(n, n2, vnoise3(vL * 3.4 + 9.0)) - 0.5) * 1.25);
    vec3 V = normalize(uCamPos - vP);
    vec3 c = vCo;
    float l = dot(c, vec3(0.3, 0.6, 0.1));
    c = mix(vec3(l), c, uTint.z) * uTint.w * (0.66 + 0.68 * n2);
    c = mix(c, vec3(l) * vec3(1.25, 1.0, 0.5), 0.18 + 0.16 * n);
    o = vec4(shade(vP, N, V, normalize(vUp), c, 0.8, 0.02, 0.42, 1.0), 1.0);
  }
`;

// --- inside the mouth
const VS_CAVITY =
  TERRAIN +
  /* glsl */ `
  // aCavity: angle, depth (0 rim, 1 bottom)
  in vec3 aCavity;
  uniform mat4 uViewProj;
  uniform float uMouthDepth;
  out vec3 vP;
  out vec3 vC;

  void main() {
    float w = mouthHalfWidth();
    float a = aCavity.x;
    float T = cos(a);
    float x = T * w;
    vec2 A = mouthGap(x * 0.9995) * step(abs(T), 0.9999);
    float li = mouthLine(x);
    float y = li + (sin(a) >= 0.0 ? A.x : -A.y);
    vec2 c = vec2(0.0, mouthLine(0.0) + (mouthGap(0.0).x - mouthGap(0.0).y) * 0.5);
    vec2 q = vec2(x, y);
    float v = aCavity.y;
    q = mix(q, c, v * v);
    q = mix(q, c + (q - c) * 1.1, smoothstep(0.0, 0.25, v) * (1.0 - v));
    q += normalize(q - c + 1e-5) * vec2(0.3, 0.62) * uLips.x * (1.0 - smoothstep(0.0, 0.45, v));
    float z = groundHeight(uMouth.xy + vec2(x, li), 1.0) - uLips.x * 0.25 - uMouthDepth * (1.0 - pow(1.0 - v, 1.7));
    q += uMouth.xy;
    mat4 M;
    skin(q, M);
    vec3 P = (M * vec4(bodyPoint(q, z), 1.0)).xyz;
    P = mirror(P);
    vP = P;
    vC = vec3(a, v, uMouthShape.x);
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_CAVITY =
  LIGHT +
  TERRAIN +
  MOUTH_HOLE +
  /* glsl */ `
  in vec3 vP, vC;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 || outsideMouth(vP)) discard;
    vec3 c = mix(vec3(0.34, 0.045, 0.04), vec3(0.028, 0.004, 0.006), smoothstep(0.0, 0.75, vC.y));
    vec3 l = uSunColor * 0.16 + uSkyColor * 0.55;
    o = vec4(c * l * (1.05 - 0.55 * vC.y), 0.5);
  }
`;

const VS_TEETH =
  TERRAIN +
  /* glsl */ `
  in vec2 aD;
  uniform mat4 uViewProj;
  uniform float uTeethLength;
  out vec3 vP, vN;
  out vec2 vD;
  out float vK;

  void main() {
    float w = mouthHalfWidth();
    float T = aD.x * 0.9;
    float x = T * w;
    vec2 A = mouthGap(x);
    float su = mouthLine(x) + A.x;
    float tot = A.x + A.y;
    float lu = min(uTeethLength * uMouth.z * (1.0 - 0.45 * T * T), tot * 0.42);
    float y = su - aD.y * lu + uLips.x * 0.15;
    float hump = sin(aD.y * PI * 0.5 + 0.35);
    vec2 q = vec2(x * (1.0 - 0.03 * aD.y), y) + uMouth.xy;
    float z = groundHeight(uMouth.xy + vec2(x, mouthLine(x)), 1.0) - uLips.x * (0.62 - 0.34 * hump)
        - 0.02 * uMouth.z * T * T;
    mat4 M;
    skin(q, M);
    mat3 B = mat3(M) * tangentFrame(bodyNormal(q));
    vec3 P = (M * vec4(bodyPoint(q, z), 1.0)).xyz;
    P = mirror(P);
    vP = P;
    vN = B * normalize(vec3(T * 0.7, mix(0.35, -0.75, aD.y), 0.75));
    vD = aD;
    vK = smoothstep(0.02, 0.1, tot / uMouth.z);
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_TEETH =
  LIGHT +
  TERRAIN +
  MOUTH_HOLE +
  /* glsl */ `
  in vec3 vP, vN;
  in vec2 vD;
  in float vK;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 || vK < 0.5 || outsideMouth(vP)) discard;
    float g = abs(fract(vD.x * 4.0) - 0.5) * 2.0;
    float r = smoothstep(0.0, 0.13, 1.0 - g);
    vec3 c = vec3(0.9, 0.86, 0.76) * mix(0.55, 1.0, r);
    c *= mix(0.48, 1.0, smoothstep(0.0, 0.45, vD.y));
    vec3 V = normalize(uCamPos - vP);
    o = vec4(shade(vP, normalize(vN + vec3((fract(vD.x * 4.0) - 0.5) * 0.35, 0.0, 0.0)), V, normalize(vN), c, 0.25,
        0.05, 0.45, 0.85), 0.5);
  }
`;

const VS_TONGUE =
  TERRAIN +
  /* glsl */ `
  in vec3 position;
  uniform mat4 uViewProj;
  out vec3 vP, vN;
  out vec3 vL;

  void main() {
    float w = mouthHalfWidth();
    vec2 A = mouthGap(0.0);
    float lo = mouthLine(0.0) - A.y;
    float tot = A.x + A.y;
    vec3 s = position;
    float gr = smoothstep(0.2, 0.75, tot / uMouth.z);
    vec3 r = vec3(w * 0.6, tot * 0.36 + 0.02 * uMouth.z, uMouth.z * 0.3);
    vec3 l = s * r;
    l.z *= 1.0 - 0.34 * exp(-s.x * s.x * 22.0) * smoothstep(-0.4, 0.3, s.z);
    vec2 q = uMouth.xy + vec2(l.x, lo + tot * 0.2 + l.y);
    float z = groundHeight(uMouth.xy + vec2(0.0, mouthLine(0.0)), 1.0) - uLips.x * 1.15 - uMouth.z * 0.22 + l.z
        - (1.0 - gr) * uMouth.z * 0.35;
    mat4 M;
    skin(q, M);
    mat3 B = mat3(M) * tangentFrame(bodyNormal(q));
    vec3 P = (M * vec4(bodyPoint(q, z), 1.0)).xyz;
    P = mirror(P);
    vP = P;
    vN = B * normalize(s / r + vec3(-sign(s.x) * exp(-s.x * s.x * 22.0) * 0.0, 0.0, 0.0));
    vL = s;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_TONGUE =
  LIGHT +
  TERRAIN +
  MOUTH_HOLE +
  /* glsl */ `
  in vec3 vP, vN;
  in vec3 vL;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 || outsideMouth(vP)) discard;
    float n = vnoise3(vL * 24.0);
    vec3 c = mix(vec3(0.62, 0.13, 0.13), vec3(0.8, 0.24, 0.22), smoothstep(-0.6, 0.6, vL.y)) * (0.86 + 0.24 * n);
    c *= 1.0 - 0.35 * exp(-vL.x * vL.x * 60.0);
    vec3 V = normalize(uCamPos - vP);
    o = vec4(shade(vP, normalize(normalize(vN) + (n - 0.5) * 0.18), V, vec3(0.0, 0.0, 1.0), c, 0.34, 0.04, 0.5,
        0.62), 0.5);
  }
`;

// --- rigid pieces tied to the body: eyes, lids, brows
const VS_RIGID =
  MIRROR +
  /* glsl */ `
  in vec3 position;
  uniform mat4 uViewProj, uModel;
  out vec3 vP, vL;

  void main() {
    vec3 P = mirror((uModel * vec4(position, 1.0)).xyz);
    vP = P;
    vL = position;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

// eye: sphere of radius 1; z axis = towards the camera; the gaze moves the iris. The iris sits under the cornea, so
// it looks shifted (parallax) and catches light on the side opposite to the sun
const FS_EYE =
  LIGHT +
  /* glsl */ `
  uniform float uMirror;
  uniform mat4 uModel;
  uniform vec3 uGaze;
  uniform vec4 uIris;
  uniform vec3 uIrisInner, uIrisOuter;
  uniform vec4 uLids;
  in vec3 vP, vL;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    vec3 l = normalize(vL);
    mat3 R = mat3(uModel);
    float sc = length(R[0]);
    vec3 V = normalize(uCamPos - vP);
    vec3 vl = normalize(transpose(R) * V / sc);
    vec3 Ll = normalize(transpose(R) * uSunDir / sc);
    vec3 g = normalize(uGaze);
    vec3 ex = normalize(cross(vec3(0.0, 1.0, 0.0), g));
    vec3 ey = cross(g, ex);
    float co = dot(l, g);
    float angle = acos(clamp(co, -1.0, 1.0));
    float ri = uIris.x;
    float pu = uIris.x * uIris.y;

    // cornea: a lens that barely sticks out
    float cb = smoothstep(ri * 1.16, ri * 0.86, angle);
    vec3 Nl = normalize(mix(l, normalize(l - g * 0.42), cb * 0.55));
    vec3 N = normalize(R * Nl);
    vec3 c;
    float rough = 0.16;
    float vein = smoothstep(0.62, 0.98, vnoise3(l * vec3(9.0, 26.0, 9.0) + 3.0) * 0.6
        + vnoise3(l * vec3(22.0, 60.0, 22.0)) * 0.4) * smoothstep(ri * 1.3, 1.5, angle);
    vec3 sclera = mix(vec3(0.88, 0.865, 0.84), vec3(0.8, 0.52, 0.46), vein * 0.3);
    sclera = mix(sclera, vec3(0.8, 0.62, 0.56), smoothstep(0.95, 1.55, angle) * 0.55);
    vec3 rf = refract(-vl, Nl, 1.0 / 1.34);
    float dz = co - cos(ri) * 0.97;
    float t = max(0.0, (dot(l, g) - cos(ri) * 0.965) / max(0.15, -dot(rf, g)));
    vec3 pi = l + rf * t;
    vec2 q = vec2(dot(pi, ex), dot(pi, ey)) / sin(ri);
    float rq = length(q);
    float an = atan(q.y, q.x);
    float fi = vnoise2(vec2(an * 22.0, rq * 2.6)) * 0.55 + vnoise2(vec2(an * 47.0 + 9.0, rq * 5.0)) * 0.45;
    float pr = uIris.y;
    vec3 ir = mix(uIrisInner, uIrisOuter, smoothstep(0.25, 0.85, fi + 0.25 * (1.0 - rq)));
    ir *= mix(1.3, 0.62, smoothstep(pr, 1.0, rq));
    ir = mix(ir, uIrisOuter * 1.35, smoothstep(0.16, 0.0, abs(rq - pr - 0.13)) * 0.55 * fi);
    ir *= 1.0 - 0.72 * smoothstep(0.8, 1.02, rq);
    vec2 ld = vec2(dot(Ll, ex), dot(Ll, ey));
    ir *= 1.0 + 1.25 * saturate(-dot(q, normalize(ld + 1e-4))) * smoothstep(0.15, 0.9, rq);
    float pupil = smoothstep(pr + 0.045, pr - 0.015, rq);
    ir = mix(ir, vec3(0.006, 0.005, 0.006), pupil);
    float k = smoothstep(ri + 0.035, ri - 0.03, angle);
    c = mix(sclera * mix(1.0, 0.72, smoothstep(ri + 0.16, ri, angle)), ir, k);

    // shadow of the lids on the eye
    float el = atan(l.y, l.z);
    float os = smoothstep(uLids.x + 0.02, uLids.x - 0.42, el) * smoothstep(uLids.y - 0.04, uLids.y + 0.3, el);
    float occ = mix(0.36, 1.0, os);
    vec3 up = normalize(R[2]);
    vec3 kk = shade(vP, normalize(R * mix(l, g, k * 0.35)), V, up, c, rough + 0.25, 0.0, 0.32 * (1.0 - k) + 0.15,
        occ);
    vec3 Lh = uSunDir;
    vec3 H = normalize(Lh + V);
    float nh = saturate(dot(N, H));
    float so = shadowAt(uSunShadow, uSunShadowMat, vP + N * 0.004);
    kk += uSunColor * so * D_GGX(nh, 0.018) * 0.0105 * step(0.0, dot(N, Lh));
    vec3 Rr = reflect(-V, N);
    vec3 rl = transpose(R) * Rr / sc;
    float fin = smoothstep(0.1, 0.15, rl.x + 0.62) * smoothstep(0.6, 0.55, rl.x + 0.62)
        * smoothstep(0.36, 0.42, rl.y) * smoothstep(0.86, 0.8, rl.y);
    float F = 0.03 + 0.6 * pow(1.0 - saturate(dot(N, V)), 5.0);
    kk += skyColor(Rr) * F * occ + vec3(1.0, 0.98, 0.95) * fin * 0.62 * occ;
    o = vec4(kk, 1.0);
  }
`;

// eyelid: a shell turning on the horizontal axis; its edge has thickness and slants when the country is angry or sad
const VS_LID =
  MIRROR +
  /* glsl */ `
  // uLidEdge: angle of the edge, angle at the back, slant, curve
  in vec3 aL;
  uniform mat4 uViewProj, uModel;
  uniform vec4 uLidEdge;
  uniform float uCanthus;
  uniform sampler2D uNoise;
  out vec3 vP, vN, vL;

  void main() {
    float a = aL.x * 1.566;
    float bo = uLidEdge.x + uLidEdge.z * aL.x + uLidEdge.w * aL.x * aL.x;
    bo = mix(bo, uCanthus, 0.94 * pow(smoothstep(0.7, 1.0, abs(aL.x)), 1.4));
    float v = aL.y;
    float vv = max(v, 0.0);
    float fi = mix(bo, uLidEdge.y, vv);
    float r = 1.075;
    float sg = sign(uLidEdge.y - uLidEdge.x);
    if (v < 0.0) {
      float g = -v;
      fi = bo - sg * 0.055 * sin(g * PI * 0.5) * (1.0 - 0.55 * g);
      r = mix(1.075, 1.004, g);
    } else r = 1.075 - 0.03 * exp(-vv * 26.0);
    r += 0.022 * (textureLod(uNoise, vec2(aL.x * 0.35 + uLidEdge.y, vv * 0.5), 0.0).x - 0.5);
    vec3 d = vec3(sin(a), cos(a) * sin(fi), cos(a) * cos(fi));
    vec3 nn = v < 0.0
        ? normalize(mix(d, vec3(0.0, -sin(fi + 1.57 * sg) * -1.0, -cos(fi + 1.57 * sg) * -1.0), -v * 0.8)) : d;
    vec3 P = mirror((uModel * vec4(d * r, 1.0)).xyz);
    vP = P;
    vN = mat3(uModel) * nn;
    vL = vec3(aL.x, v, fi);
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_LID =
  LIGHT +
  /* glsl */ `
  uniform float uMirror;
  uniform vec3 uLidColor;
  uniform sampler2D uNoise;
  in vec3 vP, vN, vL;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    vec2 u = vec2(vL.x * 0.55, vL.z * 0.42);
    vec4 r = texture(uNoise, u * 1.3);
    vec4 r2 = texture(uNoise, u * 4.6);
    vec3 N = normalize(normalize(vN) + vec3(r2.x - 0.5, r2.z - 0.5, r2.a - 0.5) * 0.42
        + vec3(r.x - 0.5, r.z - 0.5, 0.0) * 0.45);
    vec3 V = normalize(uCamPos - vP);
    vec3 c = uLidColor * (0.6 + 0.75 * r2.x) * (0.82 + 0.36 * r.x);
    float pi = smoothstep(0.045, 0.0, abs(vL.y - 0.3 - 0.03 * r.x));
    c *= 1.0 - 0.45 * pi;
    c = mix(c, c * vec3(0.8, 0.52, 0.46), smoothstep(0.08, 0.0, vL.y));
    o = vec4(shade(vP, N, V, normalize(vN), c, 0.66, 0.03, 0.25, mix(0.6, 1.0, smoothstep(-0.8, 0.1, vL.y))), 1.0);
  }
`;

// brows: tufts of hair
const VS_BROW =
  MIRROR +
  /* glsl */ `
  // aHair: place along the arc (-1..1), across, random, random
  // uBrow: raised, slant, arc, side
  // uBrowShape: thickness, width, hair length, extra slant
  in vec3 position;
  in vec4 aHair;
  in vec3 aR;
  uniform mat4 uViewProj, uModel;
  uniform vec4 uBrow, uBrowShape;
  out vec3 vP, vN;
  out float vh, vr;

  void main() {
    float x = aHair.x;
    float xi = x * uBrow.w;
    float gr = 1.0 - 0.62 * x * x * (0.6 + 0.4 * xi) - 0.18 * max(0.0, -xi);
    float el = 1.02 + uBrow.x * 0.3 + uBrow.y * 0.3 * xi - uBrow.z * 0.2 * x * x + aHair.y * uBrowShape.x * gr;
    float az = x * uBrowShape.y;
    float rr = 1.13 + 0.05 * (1.0 - aHair.y * aHair.y);
    vec3 b = rr * vec3(sin(az) * cos(el * 0.8), sin(el), cos(az) * cos(el));
    b.y += max(0.0, uBrow.x) * 0.1;
    vec3 fu = normalize(b);
    vec3 along = normalize(vec3(cos(az), 0.0, -sin(az)));
    vec3 su = normalize(cross(fu, along));
    if (su.y < 0.0) su = -su;
    vec2 dir = normalize(vec2(uBrow.w * (0.85 + 0.15 * x), 0.42 + 0.45 * aHair.y + uBrowShape.w)
        + (aR.xy - 0.5) * 0.5);
    vec3 t = normalize(along * dir.x + su * dir.y + fu * (0.42 + 0.35 * aR.x));
    float L = uBrowShape.z * (0.62 + 0.7 * aR.z) * gr;
    float h = position.z;
    vec3 c = b + t * L * h - fu * L * h * h * 0.38;
    vec3 lat = normalize(cross(t, vec3(0.0, 0.0, 1.0)));
    vec3 fr = normalize(cross(lat, t));
    float w = 0.026 * (1.0 - h * 0.9) * (0.8 + 0.5 * aR.y);
    vec3 n = lat * position.x + fr * position.y;
    vec3 P = mirror((uModel * vec4(c + n * w, 1.0)).xyz);
    vP = P;
    vN = mat3(uModel) * normalize(n + t * 0.25);
    vh = h;
    vr = aR.z;
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_BROW =
  LIGHT +
  /* glsl */ `
  uniform float uMirror;
  uniform vec3 uBrowColor;
  in vec3 vP, vN;
  in float vh, vr;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    vec3 V = normalize(uCamPos - vP);
    vec3 c = uBrowColor * mix(0.55, 1.55, vh) * (0.7 + 0.6 * vr);
    o = vec4(shade(vP, normalize(vN), V, vec3(0.0, 0.0, 1.0), c, 0.42, 0.045, 0.3, mix(0.45, 1.0, vh)), 1.0);
  }
`;

const attribute = (array, size, instanced) =>
  instanced ? new THREE.InstancedBufferAttribute(array, size) : new THREE.BufferAttribute(array, size);

function sphereGeometry(n = 48, m = 32) {
  const geometry = new THREE.SphereGeometry(1, n, m);
  geometry.deleteAttribute('normal');
  geometry.deleteAttribute('uv');
  return geometry;
}

const icosphere = () => {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.getAttribute('position').array;
  const map = new Map();
  const V = [];
  const I = [];
  for (let i = 0; i < p.length; i += 3) {
    const k = [p[i], p[i + 1], p[i + 2]].map(x => x.toFixed(4)).join();
    if (!map.has(k)) {
      map.set(k, V.length / 3);
      V.push(p[i], p[i + 1], p[i + 2]);
    }
    I.push(map.get(k));
  }
  return { vertices: new Float32Array(V), index: I };
};

// --- the underside: visible only when the country flies or turns over
// the belly of an island torn from the sea: it goes down towards the middle, in lumps of rock and soil
const VS_UNDERSIDE =
  TERRAIN +
  /* glsl */ `
  in vec4 aV;
  uniform mat4 uViewProj;
  out vec3 vP, vN;
  out vec3 vp;

  float belly(vec2 p, float d) {
    float g = textureLod(uNoise, p * 0.83, 0.0).x * 0.55 + textureLod(uNoise, p * 2.1 + 0.3, 0.0).x * 0.45;
    return uHeights.w + (1.0 - exp(-max(d, 0.0) / 0.085)) * uHeights.w * (1.05 + 3.1 * (g - 0.3));
  }

  void main() {
    float s;
    vec2 q = openGround(aV.xy, s);
    mat4 M;
    skin(q, M);
    mat3 B = mat3(M) * tangentFrame(bodyNormal(q));
    vN = -B[2];
    float z = belly(aV.xy, aV.z);
    vec3 P = (M * vec4(bodyPoint(q, -z), 1.0)).xyz;
    P = mirror(P);
    vP = P;
    vp = vec3(aV.xy, aV.z);
    gl_Position = uViewProj * vec4(P, 1.0);
  }
`;

const FS_UNDERSIDE =
  LIGHT +
  TERRAIN +
  /* glsl */ `
  in vec3 vP, vN, vp;
  out vec4 o;

  void main() {
    if (uMirror > 0.5 && length(vP + vec3(0.0, 0.0, EARTH_R)) > EARTH_R) discard;
    vec3 V = normalize(uCamPos - vP);
    vec3 nn = normalize(vN);
    vec3 F = normalize(cross(dFdx(vP), dFdy(vP)));
    if (dot(F, V) < 0.0) F = -F;
    if (dot(F, nn) < 0.15) F = nn;
    vec4 r = texture(uNoise, vp.xy * 1.9);
    vec4 r2 = texture(uNoise, vp.xy * 7.3);
    vec4 r3 = texture(uNoise, vp.xy * 19.0);
    vec3 N = normalize(mix(nn, F, 0.85) + vec3(r2.x - 0.5, r2.z - 0.5, r3.x - 0.5) * 0.55);
    vec3 c = mix(vec3(0.36, 0.235, 0.145), vec3(0.62, 0.47, 0.31), smoothstep(0.3, 0.72, r.x));
    c = mix(c, vec3(0.25, 0.155, 0.095), smoothstep(0.52, 0.8, r.z) * 0.75);
    c = mix(c, vec3(0.6, 0.46, 0.31), smoothstep(0.05, 0.0, vp.z) * 0.6);
    c *= 0.62 + 0.72 * r2.x;
    c *= 0.8 + 0.4 * r3.x;
    float cr = smoothstep(0.06, 0.0, abs(r2.z - 0.5));
    c *= 1.0 - 0.35 * cr;
    o = vec4(shade(vP, N, V, nn, c, 0.86, 0.025, 0.12, mix(0.62, 1.0, smoothstep(0.25, 0.6, r2.x)))
        + c * uBounce * 0.9, 1.0);
  }
`;

export { VS_RIGID, FS_EYE, VS_LID, FS_LID, sphereGeometry };

// thickness, width, hair length, arc
export const BROWS = {
  bushy: [0.17, 0.98, 0.29, 0.75],
  thick: [0.205, 0.92, 0.27, 0.75],
  thin: [0.085, 1.02, 0.21, 0.8],
  straight: [0.14, 1.0, 0.25, 0.3],
  arched: [0.11, 1.04, 0.24, 1.05],
};

export const FACE_DEFAULTS = {
  lips: [0.175, 0.3, 0.95, 2.25],
  tint: [1.06, 1.02, 1.05, 1.0],
  bulge: 0.2,
  mouthDepth: 0.85,
  faceRelief: 0.35,
  irisSize: 0.6,
  soil: 0.65,
  crossEyed: 0.05,
};

export class Country {
  constructor(code, config = {}) {
    this.code = code;
    this.config = config;
    this.eyeTilt = 40;
  }

  // everything it needs is in data/countries/XX.json, .bin, .jpg: outline, relief, trees, face. config overrides
  // whatever you like
  async load(noise) {
    const code = this.code;
    const data = (this.data = await (await fetch(`data/countries/${code}.json`)).json());
    const style = (this.style = { ...FACE_DEFAULTS, ...this.config });
    const [bytes, skin, ...otherSkins] = await Promise.all([
      loadBin(`countries/${code}.bin`, Uint8Array),
      loadTexture(this.config.skin ?? `countries/${code}.jpg`),
      ...(this.config.skins ?? []).map(name => loadTexture(`countries/${code}_${name}.jpg`)),
    ]);
    // skins: [2] = the same land with another flag (XX_2.jpg)
    this.skins = [skin, ...otherSkins];
    const section = (name, Type) =>
      new Type(bytes.buffer, data.chunks[name][0], data.chunks[name][1] / Type.BYTES_PER_ELEMENT);
    const half = THREE.DataUtils.fromHalfFloat;
    this.size = data.size;
    this.box = data.box;
    const face = (this.face = [...(style.face ?? data.face)]);
    const eyeScale = style.eyeScale ?? data.eyeScale;
    face[2] *= 1 + ((eyeScale[0] + eyeScale[1]) / 2 - 1) * 0.6;
    const brow = BROWS[style.browType ?? data.browType];
    this.browArc = brow[3];
    this.lid = style.lid ?? data.lid;
    const lips = style.lips.map((x, i) => x * face[4] * (i ? 1 : (style.lipSize ?? data.lipSize)));
    const rim = style.rim ?? 0.12 * face[2];

    // faceless: a piece of land without a face
    const border = (this.outline = section('border', Float32Array));
    const triangles = section('triangles', data.t16 ? Uint16Array : Uint32Array);
    const treeRadius = data.treeRadius ?? 0.0075 * clamp((0.55 / data.size) ** 0.42, 0.6, 1.3);
    const faceless = (this.faceless = this.config.faceless ?? data.faceless ?? false);
    if (faceless) {
      face[0] = face[1] = 99;
    }
    this.uniforms = {
      uBones: { value: Array.from({ length: BONES }, () => new THREE.Matrix4()) },
      uRadius: { value: 1e6 },
      uScale: { value: 0 },
      uLag: { value: vec4(0, 1, 0.5, 0.3) },
      uRelief: { value: halfTexture((this.reliefData = section('relief', Uint16Array).slice()), data.rw, data.rh) },
      uNoise: { value: noise },
      uSkin: { value: skin },
      uRect: { value: vec4(...data.rect) },
      uHeights: { value: vec4(0.12, 0.1, 0.013, 0.085) },
      uEyeSockets: { value: [0, 1].map(i => vec4(face[0] + (i ? 1 : -1) * face[3], face[1], face[2], rim)) },
      uFaceRelief: { value: vec4(style.faceRelief, 0, 0, 0) },
      uMouth: { value: vec4(face[0], face[1] - face[2] * 1.66 + (style.mouthDrop || 0), face[4], 0.3) },
      uMouthShape: { value: vec4(0, 0, 0, face[4] * 0.1) },
      uLips: { value: vec4(...lips) },
      uLipColor: { value: vec3(...(style.lipColor ?? data.lipColor)) },
      uSoil: { value: style.soil },
      uTint: { value: vec4(...style.tint) },
      uRimColor: { value: vec3(...(style.rimColor ?? data.rimColor)) },
      uTrees: { value: vec4(treeRadius, 0, 0.8, style.forest ?? mix(0.55, 1, data.green)) },
      uTreeWind: { value: vec4(0.1, 0.05, 0, 0) },
      uLocalTime: { value: 0 },
      uMouthDepth: { value: face[4] * style.mouthDepth },
      uMouthInv: { value: new THREE.Matrix4() },
      uTeethLength: { value: 0.3 },
    };
    this.solid = [];
    this.shadow = [];
    const uniforms = this.uniforms;
    const add = (geometry, vertex, fragment, shadowFragment, extra = {}) => {
      const solid = new THREE.Mesh(geometry, shaderMaterial(vertex, fragment, { ...uniforms, ...extra }));
      solid.frustumCulled = false;
      solid.layers.enable(1);
      this.solid.push(solid);
      if (shadowFragment) {
        const shadow = new THREE.Mesh(
          geometry,
          shaderMaterial(
            vertex,
            shadowFragment === true ? FS_SHADOW : shadowFragment,
            { ...uniforms, ...extra },
            { colorWrite: false },
          ),
        );
        shadow.frustumCulled = false;
        this.shadow.push(shadow);
      }
      return solid;
    };

    // the top: flags painted on real relief, with the underside and the footprint in the water
    const nv = data.nv;
    const v2 = section('vertices', Uint16Array);
    const v1 = section('vertices', Int8Array);
    const A = new Float32Array(nv * 4);
    const N = new Float32Array(nv * 2);
    const dx = (data.q1[0] - data.q0[0]) / 65535;
    const dy = (data.q1[1] - data.q0[1]) / 65535;
    for (let i = 0; i < nv; i++) {
      A[i * 4] = data.q0[0] + v2[i * 4] * dx;
      A[i * 4 + 1] = data.q0[1] + v2[i * 4 + 1] * dy;
      A[i * 4 + 2] = half(v2[i * 4 + 2]);
      N[i * 2] = v1[i * 8 + 6] / 127;
      N[i * 2 + 1] = v1[i * 8 + 7] / 127;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('aV', attribute(A, 4));
    g.setAttribute('aN', attribute(N, 2));
    g.setIndex(attribute(triangles, 1));
    add(g, VS_TOP, FS_TOP, FS_TOP_SHADOW);
    this.underside = add(g, VS_UNDERSIDE, FS_UNDERSIDE, true);
    this.undersideShadow = this.shadow[this.shadow.length - 1];
    const gp = new THREE.BufferGeometry();
    const A3 = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) {
      A3[i * 3] = A[i * 4];
      A3[i * 3 + 1] = A[i * 4 + 1];
    }
    gp.setAttribute('aV', attribute(A3, 3));
    gp.setIndex(attribute(triangles, 1));
    this.footprint = new THREE.Mesh(
      gp,
      shaderMaterial(VS_FOOTPRINT, FS_FOOTPRINT, uniforms, { depthTest: false, depthWrite: false }),
    );
    this.footprint.frustumCulled = false;

    // rocky cliffs, one for each loop of coast (islands and lakes included)
    const L = 18;
    const P = [];
    const Pn = [];
    const Pu = [];
    const I = [];
    for (const [o, n, perimeter] of data.rings) {
      const z0 = P.length / 2;
      for (let j = 0; j <= L; j++)
        for (let i = 0; i <= n; i++) {
          const e = (o + (i % n)) * 5;
          P.push(border[e], border[e + 1]);
          Pn.push(border[e + 2], border[e + 3]);
          Pu.push(i === n ? perimeter : border[e + 4], j / L);
        }
      for (let j = 0; j < L; j++)
        for (let i = 0; i < n; i++) {
          const a0 = z0 + j * (n + 1) + i;
          I.push(a0, a0 + n + 1, a0 + 1, a0 + 1, a0 + n + 1, a0 + n + 2);
        }
    }
    const gb = new THREE.BufferGeometry();
    gb.setAttribute('aB', attribute(new Float32Array(P), 2));
    gb.setAttribute('aBn', attribute(new Float32Array(Pn), 2));
    gb.setAttribute('aU', attribute(new Float32Array(Pu), 2));
    gb.setIndex(I);
    add(gb, VS_SIDE, FS_SIDE, true);

    // trees
    const ic = icosphere();
    const ga = (this.treeGeometry = new THREE.InstancedBufferGeometry());
    ga.setAttribute('position', attribute(ic.vertices, 3));
    ga.setIndex(ic.index);
    const na = data.na;
    const a2 = section('trees', Uint16Array);
    const ai = new Float32Array(na * 3);
    const ar = new Float32Array(na * 3);
    for (let i = 0; i < na; i++) {
      const e = i * 5;
      ai[i * 3] = data.q0[0] + a2[e] * dx;
      ai[i * 3 + 1] = data.q0[1] + a2[e + 1] * dy;
      ai[i * 3 + 2] = half(a2[e + 2]);
      ar[i * 3] = (a2[e + 3] & 255) / 255;
      ar[i * 3 + 1] = (a2[e + 3] >> 8) / 255;
      ar[i * 3 + 2] = (a2[e + 4] & 255) / 255;
    }
    ga.setAttribute('aI', attribute(ai, 3, 1));
    ga.setAttribute('aR', attribute(ar, 3, 1));
    ga.instanceCount = na;
    this.trees = add(ga, VS_TREES, FS_TREES, true);
    this.treesShadow = this.shadow[this.shadow.length - 1];
    this.treeRadius = treeRadius;
    if (faceless) {
      this.uniforms.uEyeSockets.value.forEach(q => q.set(99, 99, 0.001, 0));
      this.uniforms.uMouth.value.set(99, 99, -0.001, 0.3);
      this.eyes = [];
      this.showUnderside(false);
      return this;
    }

    // mouth: the cavity...
    const nc = 72;
    const mc = 14;
    const C = [];
    const Ci = [];
    for (let j = 0; j <= mc; j++) for (let i = 0; i <= nc; i++) C.push((i / nc) * Math.PI * 2, j / mc, 0);
    for (let j = 0; j < mc; j++)
      for (let i = 0; i < nc; i++) {
        const a0 = j * (nc + 1) + i;
        Ci.push(a0, a0 + 1, a0 + nc + 1, a0 + 1, a0 + nc + 2, a0 + nc + 1);
      }
    const gc = new THREE.BufferGeometry();
    gc.setAttribute('aCavity', attribute(new Float32Array(C), 3));
    gc.setIndex(Ci);
    add(gc, VS_CAVITY, FS_CAVITY, false);

    // ...the teeth...
    const D = [];
    const Di = [];
    const nd = 48;
    const md = 8;
    for (let j = 0; j <= md; j++) for (let i = 0; i <= nd; i++) D.push((i / nd) * 2 - 1, j / md);
    for (let j = 0; j < md; j++)
      for (let i = 0; i < nd; i++) {
        const a0 = j * (nd + 1) + i;
        Di.push(a0, a0 + 1, a0 + nd + 1, a0 + 1, a0 + nd + 2, a0 + nd + 1);
      }
    const gd = new THREE.BufferGeometry();
    gd.setAttribute('aD', attribute(new Float32Array(D), 2));
    gd.setIndex(Di);
    add(gd, VS_TEETH, FS_TEETH, false);

    // ...the tongue...
    add(sphereGeometry(40, 24), VS_TONGUE, FS_TONGUE, false);

    // ...and the lips
    const W = [];
    const Wi = [];
    const nw = 80;
    const mw = 22;
    for (const lat of [1, -1]) {
      const o0 = W.length / 3;
      for (let j = 0; j <= mw; j++)
        for (let i = 0; i <= nw; i++) {
          const e = (i / nw) * 2 - 1;
          W.push(Math.sign(e) * (1 - Math.pow(1 - Math.abs(e), 1.5)), j / mw, lat);
        }
      for (let j = 0; j < mw; j++)
        for (let i = 0; i < nw; i++) {
          const a0 = o0 + j * (nw + 1) + i;
          Wi.push(a0, a0 + 1, a0 + nw + 1, a0 + 1, a0 + nw + 2, a0 + nw + 1);
        }
    }
    const gw = new THREE.BufferGeometry();
    gw.setAttribute('aLip', attribute(new Float32Array(W), 3));
    gw.setIndex(Wi);
    add(gw, VS_LIPS, FS_LIPS, true);

    // eyes
    this.eyes = [0, 1].map(i => {
      const uModel = { value: new THREE.Matrix4() };
      const eye = {
        uModel,
        uGaze: { value: vec3(0, 0, 1) },
        uIris: { value: vec4(style.irisSize, 0.5, 0, 0) },
        uIrisInner: { value: vec3(...(style.irisColor ?? data.irisColor)[0]) },
        uIrisOuter: { value: vec3(...(style.irisColor ?? data.irisColor)[1]) },
        uLids: { value: vec4(1.4, -1.4, 0, 0) },
      };
      add(sphereGeometry(64, 48), VS_RIGID, FS_EYE, true, eye);

      // eyelids
      const P = [];
      const Pi = [];
      const np = 40;
      const mp = 26;
      for (let j = -5; j <= mp; j++) for (let x = 0; x <= np; x++) P.push((x / np) * 2 - 1, j < 0 ? j / 5 : j / mp, 0);
      for (let j = 0; j < mp + 5; j++)
        for (let x = 0; x < np; x++) {
          const a0 = j * (np + 1) + x;
          Pi.push(a0, a0 + 1, a0 + np + 1, a0 + 1, a0 + np + 2, a0 + np + 1);
        }
      const gl = new THREE.BufferGeometry();
      gl.setAttribute('aL', attribute(new Float32Array(P), 3));
      gl.setIndex(Pi);
      const upper = {
        uModel,
        uLidEdge: { value: vec4(1, 2.6, 0, 0) },
        uCanthus: { value: 0 },
        uLidColor: { value: vec3(...(style.lidColor ?? data.lidColor)) },
      };
      const lower = {
        uModel,
        uLidEdge: { value: vec4(-1, -2.4, 0, 0) },
        uCanthus: upper.uCanthus,
        uLidColor: upper.uLidColor,
      };
      add(gl, VS_LID, FS_LID, true, upper);
      add(gl, VS_LID, FS_LID, true, lower);

      // brows
      const ns = style.hairs ?? 420;
      const S = new Float32Array(ns * 4);
      const R = new Float32Array(ns * 3);
      let state = 11 + i * 7;
      const random = () => {
        state = (state * 16807) % 2147483647;
        return state / 2147483647;
      };
      for (let j = 0; j < ns; j++) {
        S[j * 4] = random() * 2 - 1;
        S[j * 4 + 1] = random() * 2 - 1;
        S[j * 4 + 2] = random();
        S[j * 4 + 3] = random();
        for (let e = 0; e < 3; e++) R[j * 3 + e] = random();
      }
      const co = [];
      const ci = [];
      const nl = 5;
      const nr = 5;
      for (let j = 0; j <= nl; j++)
        for (let e = 0; e < nr; e++) co.push(Math.cos((e / nr) * 6.2832), Math.sin((e / nr) * 6.2832), j / nl);
      for (let j = 0; j < nl; j++)
        for (let e = 0; e < nr; e++) {
          const a0 = j * nr + e;
          const a1 = j * nr + ((e + 1) % nr);
          ci.push(a0, a1, a0 + nr, a1, a1 + nr, a0 + nr);
        }
      const gs = new THREE.InstancedBufferGeometry();
      gs.setAttribute('position', attribute(new Float32Array(co), 3));
      gs.setIndex(ci);
      gs.setAttribute('aHair', attribute(S, 4, 1));
      gs.setAttribute('aR', attribute(R, 3, 1));
      gs.instanceCount = ns;
      const browUniforms = {
        uModel,
        uBrow: { value: vec4(0, 0, 0.6, i ? 1 : -1) },
        uBrowShape: { value: vec4(brow[0] * (style.browSize ?? data.browSize), brow[1], brow[2], 0) },
        uBrowColor: { value: vec3(...(style.browColor ?? data.browColor)) },
      };
      add(gs, VS_BROW, FS_BROW, true, browUniforms);
      return { globe: eye, upper, lower, brow: browUniforms, uModel };
    });
    this.showUnderside(false);
    return this;
  }

  // changes flag: 0 = its own, 1 = the second one
  wearSkin(index) {
    this.uniforms.uSkin.value = this.skins[index] ?? this.skins[0];
  }

  // the underside is drawn only when needed
  showUnderside(on) {
    this.underside.visible = this.undersideShadow.visible = on && this.visible !== false;
    this.showsUnderside = on;
  }

  // fewer and bigger trees for distant countries
  setForest(density) {
    this.treeGeometry.instanceCount = Math.round(this.data.na * clamp(density));
    this.uniforms.uTrees.value.x = this.treeRadius / Math.sqrt(Math.max(density, 0.15));
  }

  show(on) {
    this.visible = on;
    for (const o of [...this.solid, ...this.shadow]) o.visible = on;
    this.underside.visible = this.undersideShadow.visible = on && this.showsUnderside;
    this.footprint.visible = on && this.uniforms.uScale.value > 0;
  }

  // size in the world (1 = 1000 km across): thickness, relief, rim and draft follow from it. water: does it float?
  // flat: it does not follow the curve of the Earth
  setScale(scale, { water = true, flat = false, thick = 1 } = {}) {
    const fit = (a, b) => (a + b * scale) / scale;
    this.uniforms.uHeights.value.set(
      fit(0.1, 0.022) * thick,
      fit(0.035, 0.065) * (this.style.relief ?? 1),
      fit(0.0053, 0.0083),
      fit(0.07, 0.015) * (water ? 1 : thick),
    );
    this.uniforms.uRadius.value = flat ? 1e6 : EARTH_R / scale;
    this.uniforms.uScale.value = water ? scale : 0;
    this.scale = scale;
    if (this.visible) this.footprint.visible = water;
  }

  // matrixAt(t): matrix of the rigid body (from the country, area 1, to the world). lag: { dir: [x, y], seconds }:
  // every point follows the path with a delay, so the body is soft
  lagAxis(lag = {}) {
    const dir = lag.dir ?? [0, 1];
    const box = this.box;
    const corners = [
      [box[0], box[1]],
      [box[2], box[1]],
      [box[0], box[3]],
      [box[2], box[3]],
    ].map(p => p[0] * dir[0] + p[1] * dir[1]);
    const from = lag.from ?? Math.min(...corners);
    const to = lag.to ?? Math.max(...corners);
    return [dir[0], dir[1], -from / (to - from), 1 / (to - from)];
  }

  setBody(matrixAt, t, lag = {}) {
    const seconds = lag.seconds ?? 0.06;
    const bones = this.uniforms.uBones.value;
    for (let i = 0; i < BONES; i++) bones[i].copy(matrixAt(t - (seconds * i) / (BONES - 1)));
    this.uniforms.uLag.value.set(...(lag.axis ?? this.lagAxis(lag)));
  }

  skinMatrix(x, y) {
    const lag = this.uniforms.uLag.value;
    const s = clamp((x * lag.x + y * lag.y) * lag.w + lag.z) * (BONES - 1);
    const i = Math.min(Math.floor(s), BONES - 2);
    const f = s - i;
    const a = this.uniforms.uBones.value[i].elements;
    const b = this.uniforms.uBones.value[i + 1].elements;
    const m = new THREE.Matrix4();
    for (let j = 0; j < 16; j++) m.elements[j] = a[j] * (1 - f) + b[j] * f;
    return m;
  }

  // a point of the country in the world
  pointAt(x, y, z = 0) {
    return toSphere(x, y, z, vec3(), this.uniforms.uRadius.value).applyMatrix4(this.skinMatrix(x, y));
  }

  // local frame on the body: to plant something on it
  frameAt(x, y, z = 0) {
    return this.skinMatrix(x, y).multiply(standAt(x, y, z, this.uniforms.uRadius.value));
  }

  get top() {
    return this.uniforms.uHeights.value.x;
  }

  // how high the ground is at that point, hills included
  groundHeight(x, y) {
    const data = this.data;
    const rect = data.rect;
    const column = clamp(Math.round(((x - rect[0]) / (rect[2] - rect[0])) * data.rw - 0.5), 0, data.rw - 1);
    const row = clamp(Math.round(((rect[3] - y) / (rect[3] - rect[1])) * data.rh - 0.5), 0, data.rh - 1);
    return (
      this.top + this.uniforms.uHeights.value.y * THREE.DataUtils.fromHalfFloat(this.reliefData[row * data.rw + column])
    );
  }

  // the face. look: where it looks (x right, y up); lidTop, lidBottom: lids; brows: [raised, angry]; lidTilt:
  // slanted lids
  setFace(pose) {
    if (this.faceless) return;
    const style = this.style;
    const face = this.face;
    const top = this.top;
    const mouthShape = this.uniforms.uMouthShape.value;
    const mouth = this.uniforms.uMouth.value;
    mouth.z = face[4] * (pose.mouthWidth ?? 1);
    mouth.w = pose.smile ?? 0.3;
    mouthShape.set(clamp(pose.open ?? 0, 0, 1.3), clamp(pose.round ?? 0, 0, 0.95), pose.skew ?? 0, face[4] * 0.085);
    this.uniforms.uMouthInv.value.copy(this.frameAt(mouth.x, mouth.y, top + 0.004)).invert();
    this.eyes.forEach((eye, i) => {
      const socket = this.uniforms.uEyeSockets.value[i];
      const radius = face[2] * (pose.eyeSize ?? 1);
      const M = this.frameAt(socket.x, socket.y, top + face[2] * style.bulge);
      M.multiply(new THREE.Matrix4().makeRotationX(rad(this.eyeTilt) + (pose.head ?? 0)));
      if (pose.turn) M.multiply(new THREE.Matrix4().makeRotationY(pose.turn));
      M.multiply(new THREE.Matrix4().makeScale(radius, radius, radius));
      eye.uModel.value.copy(M);
      const look = pose.look ?? [0, 0];
      const ax = look[0] * 0.52 + (i ? -1 : 1) * (pose.crossEyed ?? style.crossEyed);
      const ay = look[1] * 0.46;
      eye.globe.uGaze.value.set(Math.sin(ax) * Math.cos(ay), Math.sin(ay), Math.cos(ax) * Math.cos(ay));
      eye.globe.uIris.value.y = 0.5 * (pose.pupil ?? 1);
      const side = i ? 1 : -1;
      const closed = Math.max(pose.close ?? 0, (i ? pose.winkR : pose.winkL) ?? 0);
      const slant = (pose.brows?.[1] ?? 0) * 0.1 * side + (pose.lidTilt ?? 0) * 0.32 * side;
      const upper = mix(0.9 - ((pose.lidTop ?? 0) + this.lid) * 1.1, -0.4, closed);
      const lower = mix(-1.02 + (pose.lidBottom ?? 0) * 1.0, -0.44, closed);
      eye.upper.uLidEdge.value.set(upper, 2.75, slant, -0.1);
      eye.lower.uLidEdge.value.set(lower, -2.55, -slant * 0.3, 0.1);
      eye.upper.uCanthus.value = upper * 0.42 + lower * 0.58;
      eye.globe.uLids.value.set(upper, lower, 0, 0);
      const brows = pose.brows ?? [0, 0];
      eye.brow.uBrow.value.set(
        brows[0] + (pose.browL ?? 0) * side,
        brows[1],
        (pose.browArc ?? 0.75) + this.browArc - 0.75,
        side,
      );
      eye.brow.uBrowShape.value.w = pose.browR ?? 0;
    });
  }
}
