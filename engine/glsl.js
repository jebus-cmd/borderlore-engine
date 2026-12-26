// Shared pieces of shader: the sphere of the Earth, light (sun + sampled sky), noise, sea, clouds.
export const PRELUDE = /* glsl */ `
  precision highp float;
  precision highp int;
  precision highp sampler2D;
  precision highp sampler3D;
  precision highp sampler2DShadow;
  #define saturate(x) clamp(x, 0.0, 1.0)
  const float EARTH_R = 6.371;
  const float PI = 3.14159265;

  float remap(float x, float a, float b) {
    return clamp((x - a) / (b - a), 0.0, 1.0);
  }

  vec3 sphereNormal(vec2 p) {
    float k = dot(p, p) / (4.0 * EARTH_R * EARTH_R);
    float s = sqrt(max(0.0, 1.0 - k)) / EARTH_R;
    return vec3(p * s, 1.0 - 2.0 * k);
  }

  vec3 toSphere(vec2 p, float h) {
    return sphereNormal(p) * (EARTH_R + h) - vec3(0.0, 0.0, EARTH_R);
  }

  vec3 toMap(vec3 P) {
    vec3 d = P + vec3(0.0, 0.0, EARTH_R);
    float l = length(d);
    vec3 n = d / l;
    return vec3(n.xy * EARTH_R * sqrt(2.0 / (1.0 + n.z)), l - EARTH_R);
  }

  mat3 tangentFrame(vec3 n) {
    vec3 e = normalize(vec3(1.0, 0.0, -n.x / max(n.z, 0.05)));
    return mat3(e, cross(n, e), n);
  }

  float hash1(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float hash3(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float vnoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x),
        f.y);
  }

  float vnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x),
        mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
        mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x),
        mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
`;

// --- light: the sun (one direction, moved at every pass) and one sky direction per pass
export const LIGHT = /* glsl */ `
  uniform vec3 uSunDir, uSunColor, uSkyDir, uSkyColor, uBounce;
  uniform mat4 uSunShadowMat, uSkyShadowMat;
  uniform sampler2DShadow uSunShadow, uSkyShadow;
  uniform sampler3D uCloudNoise;
  uniform vec4 uCloudParams;
  uniform vec3 uCamPos;
  uniform float uTime;

  vec3 skyColor(vec3 d) {
    float z = d.z;
    vec3 c = mix(vec3(0.5, 0.66, 0.86), vec3(0.1, 0.235, 0.52), pow(saturate(z), 0.55));
    c = mix(vec3(0.085, 0.12, 0.15), c, smoothstep(-0.12, 0.06, z));
    float s = saturate(dot(d, uSunDir));
    return c + vec3(1.0, 0.72, 0.45) * (0.55 * pow(s, 8.0) + 1.6 * pow(s, 48.0));
  }

  float shadowAt(sampler2DShadow s, mat4 m, vec3 P) {
    vec3 q = (m * vec4(P, 1.0)).xyz * 0.5 + 0.5;
    if (any(lessThan(q, vec3(0.001))) || any(greaterThan(q, vec3(0.999)))) return 1.0;
    return texture(s, q);
  }

  // where there are clouds (w > 0) and where there must not be any (w < 0)
  uniform vec4 uCloudSpots[8];
  uniform vec4 uCloudBase;

  float cloudCover(vec2 p) {
    float c = uCloudBase.x;
    for (int i = 0; i < 8; i++) {
      vec4 k = uCloudSpots[i];
      if (k.w != 0.0) {
        float d = length((p - k.xy) / k.z);
        c += k.w * (1.0 - smoothstep(0.55, 1.0, d));
      }
    }
    return c;
  }

  float cloudDensity(vec3 q, float lod) {
    float a = (q.z - uCloudParams.x) / (uCloudParams.y - uCloudParams.x);
    if (a <= 0.0 || a >= 1.0) return 0.0;
    float cover = cloudCover(q.xy);
    if (cover <= 0.01) return 0.0;
    vec3 u = vec3(q.xy * uCloudParams.z + uTime * vec2(0.01, 0.004), q.z * uCloudParams.z * 1.25);
    vec2 n = textureLod(uCloudNoise, u, lod).rg;
    float broad = textureLod(uCloudNoise, u * 0.27 + 0.37, 0.0).r;
    float pr = smoothstep(0.0, 0.16, a) * (1.0 - smoothstep(0.35, 1.0, a));
    float d = n.r * 0.72 + broad * 0.62;
    d = saturate((d * pr - (1.0 - cover)) / max(cover, 0.05));
    if (lod < 1.5 && d > 0.0) {
      d = saturate(d - (1.0 - textureLod(uCloudNoise, u * 3.1 + 0.13, 0.0).g) * 0.3 * (1.0 - d));
    }
    return d * uCloudParams.w;
  }

  float cloudShadow(vec3 P) {
    if (uCloudParams.w <= 0.0) return 1.0;
    vec3 q = toMap(P);
    float k = 0.0;
    for (int i = 0; i < 3; i++) {
      float h = mix(uCloudParams.x, uCloudParams.y, (float(i) + 0.5) / 3.0);
      float s = max(h - q.z, 0.0) / max(uSunDir.z, 0.12);
      vec3 Q = toMap(P + uSunDir * s);
      k += cloudDensity(vec3(Q.xy, h), 2.0);
    }
    return exp(-k * (uCloudParams.y - uCloudParams.x) / 3.0 / max(uSunDir.z, 0.12) * 0.9);
  }

  float D_GGX(float nh, float a) {
    float a2 = a * a;
    float d = nh * nh * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
  }

  float V_G(float nl, float nv, float a) {
    float k = a * 0.5 + 0.0001;
    return 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
  }

  // albedo, roughness, f0 = reflectance, wrap = light that wraps around (leaves, lips), ao = hollows
  vec3 shade(vec3 P, vec3 N, vec3 V, vec3 Up, vec3 albedo, float rough, float f0, float wrap, float occ) {
    vec3 L = uSunDir;
    float nl = dot(N, L);
    float d = saturate((nl + wrap) / ((1.0 + wrap) * (1.0 + wrap * 0.6)));
    vec3 Pb = P + N * 0.0022;
    float s = (d > 0.0 ? shadowAt(uSunShadow, uSunShadowMat, Pb) : 0.0) * cloudShadow(P);
    vec3 c = albedo * uSunColor * d * s;
    float nc = saturate(dot(N, uSkyDir) * (1.0 - wrap * 0.4) + wrap * 0.4);
    c += albedo * uSkyColor * 2.0 * nc * shadowAt(uSkyShadow, uSkyShadowMat, Pb + N * 0.002) * occ;
    c += albedo * uBounce * (0.55 - 0.45 * dot(N, Up)) * occ;
    if (f0 > 0.0) {
      vec3 H = normalize(L + V);
      float nv = saturate(dot(N, V)) + 0.001;
      float nh = saturate(dot(N, H));
      float lh = saturate(dot(L, H));
      float a = rough * rough;
      float F = f0 + (1.0 - f0) * pow(1.0 - lh, 5.0);
      c += uSunColor * saturate(nl) * s * D_GGX(nh, max(a, 0.004)) * V_G(saturate(nl) + 0.001, nv, a) * F;
      float Fe = f0 + (max(1.0 - rough, f0) - f0) * pow(1.0 - nv, 5.0);
      c += skyColor(reflect(-V, N)) * Fe * occ * (1.0 - rough * 0.7);
    }
    return c;
  }
`;

// --- maps of the Earth: colour, height and distance from the coast (wide + fine)
export const MAPS = /* glsl */ `
  // uShelf: how far from the shore the sea gets deep
  uniform sampler2D uTerrainWide, uTerrainFine;
  uniform vec4 uRectWide, uRectFine;
  uniform float uShelf;

  vec2 terrainAt(vec2 p) {
    vec2 a = (p - uRectWide.xy) / (uRectWide.zw - uRectWide.xy);
    vec2 b = (p - uRectFine.xy) / (uRectFine.zw - uRectFine.xy);
    vec2 g = textureLod(uTerrainWide, vec2(a.x, 1.0 - a.y), 0.0).rg;
    vec2 f = min(b, 1.0 - b) * (uRectFine.zw - uRectFine.xy);
    float k = smoothstep(0.02, 0.16, min(f.x, f.y));
    if (k > 0.0) g = mix(g, textureLod(uTerrainFine, vec2(b.x, 1.0 - b.y), 0.0).rg, k);
    vec2 e = min(a, 1.0 - a) * (uRectWide.zw - uRectWide.xy);
    float o = smoothstep(0.0, 0.35, min(e.x, e.y));
    return mix(vec2(0.0, 0.6), g, o);
  }

  float seabed(float sd) {
    return -(0.005 + 0.62 * (1.0 - exp(-max(sd, 0.0) / uShelf)));
  }
`;

// --- mirroring: during the reflection pass everything is flipped below the surface of the sea
export const MIRROR = /* glsl */ `
  uniform float uMirror;

  vec3 mirror(vec3 P) {
    if (uMirror < 0.5) return P;
    vec3 d = P + vec3(0.0, 0.0, EARTH_R);
    float l = length(d);
    return d / l * (2.0 * EARTH_R - l) - vec3(0.0, 0.0, EARTH_R);
  }
`;

// --- soft bodies: every point of a country follows the path with a delay
export const BODY =
  MIRROR +
  /* glsl */ `
  #define BONES 12
  // uRadius: radius of the Earth in country units (1e6 = flat); uScale: how big it is in the world (0 = not in the
  // water)
  uniform mat4 uBones[BONES];
  uniform vec4 uLag;
  uniform float uRadius, uScale;

  vec3 bodyNormal(vec2 p) {
    float k = dot(p, p) / (4.0 * uRadius * uRadius);
    return vec3(p * sqrt(max(0.0, 1.0 - k)) / uRadius, 1.0 - 2.0 * k);
  }

  vec3 bodyPoint(vec2 p, float h) {
    float k = dot(p, p) / (4.0 * uRadius * uRadius);
    return vec3(p * sqrt(max(0.0, 1.0 - k)) * (1.0 + h / uRadius), h - 2.0 * k * (uRadius + h));
  }

  void skin(vec2 p, out mat4 M) {
    float s = clamp(dot(p, uLag.xy) * uLag.w + uLag.z, 0.0, 1.0) * float(BONES - 1);
    int i = int(min(s, float(BONES - 2)));
    float f = s - float(i);
    mat4 a = uBones[i];
    mat4 b = uBones[i + 1];
    M = mat4(mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], b[2], f), mix(a[3], b[3], f));
  }
`;

// --- the mouth: the ground opens along a line; the lips are the ground itself, rolled up
export const MOUTH = /* glsl */ `
  // uMouth: x, y, half width, smile | uMouthShape: open, round, skew, thickness | uLips: lip radius, lip height,
  // reach upwards, reach downwards
  uniform vec4 uMouth, uMouthShape, uLips;

  float mouthHalfWidth() {
    return uMouth.z * mix(1.0, 0.55, uMouthShape.y);
  }

  float mouthLine(float x) {
    float T = clamp(x / mouthHalfWidth(), -1.25, 1.25);
    return uMouth.w * (T * T - 0.4) * 0.62 * uMouth.z * (1.0 - 0.45 * uMouthShape.x)
        + uMouthShape.z * 0.22 * uMouth.z * T;
  }

  vec2 mouthGap(float x) {
    float T = x / mouthHalfWidth();
    float q2 = 1.0 - T * T;
    if (q2 <= 0.0) return vec2(0.0);
    float q = sqrt(q2);
    float w = uMouth.z;
    float a = uMouthShape.x;
    float to = uMouthShape.y;
    float th = uMouthShape.w * sqrt(q);
    return vec2(th * 0.5 + to * a * 0.85 * w * q + (1.0 - to) * a * 0.16 * w * q,
        th * 0.5 + (1.0 - to) * a * 1.15 * w * pow(q, 0.75) + to * a * 0.85 * w * q);
  }

  // p: point of the ground at rest -> moved point; s: signed distance from the line of the mouth
  vec2 openGround(vec2 p, out float s) {
    vec2 q = p - uMouth.xy;
    s = q.y - mouthLine(q.x);
    if (uMouth.z <= 0.0) {
      s = 9.0;
      return p;
    }
    float lx = smoothstep(uMouth.z * 2.6, uMouth.z * 0.9, abs(q.x));
    vec2 A = mouthGap(q.x);
    float d = s >= 0.0 ? A.x * (1.0 - smoothstep(0.0, uLips.z, s)) : -A.y * (1.0 - smoothstep(0.0, uLips.w, -s));
    return p + vec2(0.0, d);
  }

  float lipProfile(vec2 q, float s) {
    float w = mouthHalfWidth();
    float T = abs(q.x) / (w * 1.16);
    if (T >= 1.0 || uMouth.z <= 0.0) return 0.0;
    float r = uLips.x * (0.42 + 0.58 * sqrt(1.0 - T * T)) * (s > 0.0 ? 0.88 : 1.12);
    float k = (abs(s) - r) / r;
    return k < 1.0 ? sqrt(max(0.0, 1.0 - k * k)) * pow(1.0 - T * T, 0.34) : 0.0;
  }
`;

// --- the sea: ambient waves + waves moved by the countries
export const SEA = /* glsl */ `
  // uWaves: direction*k, amplitude*k, phase
  uniform sampler2D uWater;
  uniform vec4 uWaterRect;
  uniform float uWaveAmp;
  uniform vec4 uWaves[18];
  uniform float uWaveTime;

  vec3 ambientWaves(vec2 p, float calm) {
    float h = 0.0;
    vec2 g = vec2(0.0);
    for (int i = 0; i < 18; i++) {
      vec4 o = uWaves[i];
      float k = length(o.xy);
      float f = dot(o.xy, p) - sqrt(1.05 * k) * uWaveTime + o.w;
      float s = sin(f);
      float e = exp(1.3 * (s - 1.0));
      float a = o.z / k * calm;
      h += a * (e - 0.42);
      g += o.xy * a * 1.3 * cos(f) * e;
    }
    return vec3(h, g) * uWaveAmp;
  }

  // the giant wave. uCrest: x, y of the crest, direction | uCrestSize: height, length behind, length in front, half
  // width | uCrestShape: forward bend, arc, foam, half width on the left
  uniform vec4 uCradle, uCradlePlane;
  uniform vec4 uCrest, uCrestSize, uCrestShape;

  vec4 giantWave(vec2 p) {
    if (uCrestSize.x <= 0.0) return vec4(0.0);
    vec2 q = p - uCrest.xy;
    float w = dot(q, vec2(-uCrest.w, uCrest.z));
    float s = dot(q, uCrest.zw) + uCrestShape.y * w * w;
    float b = w / (w < 0.0 ? uCrestShape.w : uCrestSize.w);
    float span = exp(-b * b * b * b);
    float l = s < 0.0 ? uCrestSize.y : uCrestSize.z;
    float f = exp(-(s * s) / (l * l));
    float a = uCrestSize.x * f * span;
    float a0 = a;
    if (uCradlePlane.w > 0.0) {
      vec2 k = p - uCradle.xy;
      float limit = max((uCradlePlane.x + dot(uCradlePlane.yz, k))
          / max(1.0 - uCrestShape.x * f * dot(uCradlePlane.yz, uCrest.zw), 0.4), 0.0);
      k += uCrest.zw * (uCrestShape.x * min(a, limit) * f);
      float m = 1.0 - smoothstep(uCradle.z, uCradle.w, length(k));
      a = mix(a, min(a, limit), m);
    }
    f *= mix(1.0, a / max(a0, 1e-4), 0.85);
    float av = uCrestShape.x * a * f;
    return vec4(uCrest.zw * av, a, f * span);
  }

  vec3 giantWaveNormal(vec2 p) {
    if (uCrestSize.x <= 0.0) return vec3(0.0, 0.0, 1.0);
    float e = 0.006;
    vec3 a = giantWave(p).xyz;
    vec3 x = (giantWave(p + vec2(e, 0.0)).xyz - a) / e;
    vec3 y = (giantWave(p + vec2(0.0, e)).xyz - a) / e;
    return normalize(cross(vec3(1.0 + x.x, x.y, x.z), vec3(y.x, 1.0 + y.y, y.z)));
  }

  vec4 simAt(vec2 p) {
    vec2 u = (p - uWaterRect.xy) * uWaterRect.z;
    vec2 b = min(u, 1.0 - u);
    float k = smoothstep(0.0, 0.05, min(b.x, b.y));
    return k > 0.0 ? textureLod(uWater, u, 0.0) * k : vec4(0.0);
  }

  vec2 simSlope(vec2 p) {
    float e = uWaterRect.w * 1.5;
    return vec2(simAt(p + vec2(e, 0.0)).x - simAt(p - vec2(e, 0.0)).x,
        simAt(p + vec2(0.0, e)).x - simAt(p - vec2(0.0, e)).x) / (2.0 * e);
  }
`;

// --- air: blue haze growing towards the horizon and a line of light around the planet
export const ATMOSPHERE = /* glsl */ `
  vec2 hitSphere(vec3 o, vec3 d, float r) {
    vec3 q = o + vec3(0.0, 0.0, EARTH_R);
    float b = dot(q, d);
    float c = dot(q, q) - r * r;
    float h = b * b - c;
    if (h < 0.0) return vec2(1e9, -1e9);
    h = sqrt(h);
    return vec2(-b - h, -b + h);
  }
`;
