// Shared tools: uniforms common to every shader, materials, time curves, and the sphere of the Earth.
import * as THREE from './vendor/three.module.js';
import { PRELUDE } from './glsl.js';

export { THREE };
export const BONES = 12;
export const EARTH_R = 6.371;
export const rad = x => (x * Math.PI) / 180;
const vec3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const vec4 = (x = 0, y = 0, z = 0, w = 0) => new THREE.Vector4(x, y, z, w);
export { vec3, vec4 };

// values that hold for everything: they change once per pass
export const shared = {
  uViewProj: { value: new THREE.Matrix4() },
  uInvViewProj: { value: new THREE.Matrix4() },
  uCamPos: { value: vec3() },
  uTime: { value: 0 },
  uWaveTime: { value: 0 },
  uSunDir: { value: vec3(0, 0, 1) },
  uSunColor: { value: vec3(3, 2.7, 2.2) },
  uSkyDir: { value: vec3(0, 0, 1) },
  uSkyColor: { value: vec3(0.5, 0.6, 0.8) },
  uBounce: { value: vec3(0.1, 0.11, 0.12) },
  uSunShadowMat: { value: new THREE.Matrix4() },
  uSkyShadowMat: { value: new THREE.Matrix4() },
  uSunShadow: { value: null },
  uSkyShadow: { value: null },
  uCloudNoise: { value: null },
  uCloudParams: { value: vec4(0.17, 0.34, 1.5, 0) },
  uCloudSpots: { value: Array.from({ length: 8 }, () => vec4()) },
  uCloudBase: { value: vec4() },
  uMirror: { value: 0 },
  uNoise: { value: null },
  uWater: { value: null },
  uWaterRect: { value: vec4(-3, -3, 1 / 6, 6 / 1024) },
  uWaveAmp: { value: 1 },
  uWaves: { value: Array.from({ length: 18 }, () => vec4()) },
  uTerrainWide: { value: null },
  uTerrainFine: { value: null },
  uColorWide: { value: null },
  uColorFine: { value: null },
  uRectWide: { value: vec4() },
  uRectFine: { value: vec4() },
  uGrid: { value: vec4(0, 0, 9, 3.4) },
  uResolution: { value: new THREE.Vector2(1080, 1920) },
  uCrest: { value: vec4(0, 0, 0, -1) },
  uCrestSize: { value: vec4(0, 1, 1, 1) },
  uCrestShape: { value: vec4() },
  uCradle: { value: vec4(0, 0, 1, 2) },
  uCradlePlane: { value: vec4() },
  uShelf: { value: 0.42 },
  uJitterAA: { value: new THREE.Vector2() },
  uPixelScale: { value: 1 },
  uCamX: { value: vec3(1, 0, 0) },
  uCamY: { value: vec3(0, 1, 0) },
  uCamZ: { value: vec3(0, 0, 1) },
};

export function shaderMaterial(vertex, fragment, uniforms = {}, options = {}) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: PRELUDE + vertex,
    fragmentShader: PRELUDE + fragment,
    uniforms: { ...shared, ...uniforms },
    side: THREE.DoubleSide,
    ...options,
  });
}

export const FS_SHADOW = /* glsl */ `
  out vec4 o;

  void main() {
    o = vec4(1.0);
  }
`;

export const QUAD = new THREE.BufferGeometry();
QUAD.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

export const VS_QUAD = /* glsl */ `
  in vec3 position;
  out vec2 uv;

  void main() {
    uv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export function fullscreenPass(fragment, uniforms = {}, options = {}) {
  const mesh = new THREE.Mesh(
    QUAD,
    shaderMaterial(VS_QUAD, fragment, uniforms, { depthTest: false, depthWrite: false, ...options }),
  );
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  return { scene, material: mesh.material, uniforms: mesh.material.uniforms };
}

// --- time curves
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const mix = (a, b, k) => a + (b - a) * k;

export const ramp = (t, a, b) => {
  const x = clamp((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};

export const easeOut = (t, start, duration) => 1 - (1 - clamp((t - start) / duration)) ** 3;
export const arc = (t, start, duration) => Math.sin(Math.PI * clamp((t - start) / duration));

export const wobble = (t, start, amp, freq = 26, decay = 8) =>
  t > start ? amp * Math.exp(-decay * (t - start)) * Math.sin(freq * (t - start)) : 0;

export const spring = (x, freq = 22, decay = 14) => (x > 0 ? 1 - Math.exp(-decay * x) * Math.cos(freq * x) : 0);
export const beat = (t, ...times) => Math.max(0, ...times.map(x => clamp(1 - Math.abs(t - x) / 0.085)));
export const mixArray = (a, b, k) => a.map((v, i) => mix(v, b[i], k));

export const noise1 = (x, seed = 0) => {
  const h = i => {
    const q = Math.sin((i + seed * 57.3) * 127.1) * 43758.5453;
    return q - Math.floor(q);
  };
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return mix(h(i), h(i + 1), u) * 2 - 1;
};

// --- the sphere (1 unit = 1000 km)
export function sphereNormal(x, y, out = vec3(), radius = EARTH_R) {
  const k = (x * x + y * y) / (4 * radius * radius);
  const s = Math.sqrt(Math.max(0, 1 - k)) / radius;
  return out.set(x * s, y * s, 1 - 2 * k);
}

export function toSphere(x, y, h = 0, out = vec3(), radius = EARTH_R) {
  const k = (x * x + y * y) / (4 * radius * radius);
  const s = Math.sqrt(Math.max(0, 1 - k)) * (1 + h / radius);
  return out.set(x * s, y * s, h - 2 * k * (radius + h));
}

export function toMap(P) {
  const d = vec3(P.x, P.y, P.z + EARTH_R);
  const l = d.length();
  d.divideScalar(l);
  const f = EARTH_R * Math.sqrt(2 / (1 + d.z));
  return [d.x * f, d.y * f, l - EARTH_R];
}

export function tangentFrame(n, m = new THREE.Matrix4()) {
  const east = vec3(1, 0, -n.x / Math.max(n.z, 0.05)).normalize();
  const north = vec3().crossVectors(n, east);
  return m.makeBasis(east, north, n);
}

// local frame resting on the sphere at (x, y)
export function standAt(x, y, h = 0, radius = EARTH_R) {
  const n = sphereNormal(x, y, vec3(), radius);
  const m = tangentFrame(n);
  return m.setPosition(toSphere(x, y, h, vec3(), radius));
}

export function geoFrame(lat, lon) {
  const a = rad(lat);
  const b = rad(lon);
  const m = new THREE.Matrix4().makeBasis(
    vec3(-Math.sin(b), Math.cos(b), 0),
    vec3(-Math.sin(a) * Math.cos(b), -Math.sin(a) * Math.sin(b), Math.cos(a)),
    vec3(Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)),
  );
  return m.multiply(new THREE.Matrix4().makeTranslation(0, 0, EARTH_R));
}

// latitude and longitude -> point of the map
export function project(lat, lon, center) {
  const a = rad(lat);
  const b = rad(lon);
  const P = vec3(Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a))
    .multiplyScalar(EARTH_R)
    .applyMatrix4(geoFrame(...center).invert());
  const q = toMap(P);
  return [q[0], q[1]];
}

const DOWN = new THREE.Matrix4().makeTranslation(0, 0, -EARTH_R);
const UP = new THREE.Matrix4().makeTranslation(0, 0, EARTH_R);

// rotation around the centre of the Earth that carries A (x, y) towards B; spin = how much it turns on itself
export function rotateOnSphere(A, B, u, spin = 0) {
  const a = sphereNormal(A[0], A[1]);
  const b = sphereNormal(B[0], B[1]);
  const axis = vec3().crossVectors(a, b);
  const s = axis.length();
  const angle = Math.atan2(s, a.dot(b));
  const R = new THREE.Matrix4();
  if (s > 1e-9) R.makeRotationAxis(axis.divideScalar(s), angle * u);
  if (spin) R.multiply(new THREE.Matrix4().makeRotationAxis(a, spin));
  return new THREE.Matrix4().multiplyMatrices(DOWN, R).multiply(UP);
}

export async function loadBin(name, Type) {
  const res = await fetch('data/' + name);
  if (!res.ok) throw new Error('missing ' + name);
  return new Type(await res.arrayBuffer());
}

export async function loadTexture(
  name,
  { srgb = true, mip = true, wrap = THREE.ClampToEdgeWrapping, flip = true } = {},
) {
  const res = await fetch('data/' + name);
  if (!res.ok) throw new Error('missing ' + name);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
    imageOrientation: flip ? 'flipY' : 'none',
  });
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.generateMipmaps = mip;
  texture.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 16;
  texture.wrapS = texture.wrapT = wrap;
  texture.needsUpdate = true;
  return texture;
}

export function halfTexture(data, w, h, channels = 1) {
  const texture = new THREE.DataTexture(
    data,
    w,
    h,
    channels === 1 ? THREE.RedFormat : THREE.RGFormat,
    THREE.HalfFloatType,
  );
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export function renderTarget(w, h, type = THREE.HalfFloatType, options = {}) {
  const { depth, ...rest } = options;
  const target = new THREE.WebGLRenderTarget(w, h, {
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: !!depth,
    generateMipmaps: false,
    ...rest,
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  if (depth === 'texture') {
    target.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
  }
  return target;
}
