// Atmosphere of the 3D office: the time of day (your local clock, or a fixed mood), the city seen
// through the factory windows, sun shafts with floating dust, lamp glow at night, coffee steam,
// the backdrop and the building slab under the room. Everything is procedural: no download.
import * as THREE from 'three';
import type {Layout} from './office-scene.js';

export type Mood = 'live' | 'day' | 'golden' | 'night';

/** Look of the office at one hour of the day; values in between are blended. */
interface Key {
  h: number;
  skyTop: number; skyBottom: number; haze: number;
  sun: number; sunI: number; hemi: number; env: number; exposure: number;
  lamps: number; city: number; shafts: number; shaftColor: number;
  bgTop: number; bgBottom: number;
}
const KEYS: Key[] = [
  {h: 0, skyTop: 0x050915, skyBottom: 0x1a2342, haze: 0x2a3456, sun: 0xffd2a0, sunI: 1.0, hemi: 0.32, env: 0.32, exposure: 1.0,
    lamps: 1, city: 1, shafts: 0, shaftColor: 0xffffff, bgTop: 0x161c2c, bgBottom: 0x07090f},
  {h: 5.6, skyTop: 0x070c1c, skyBottom: 0x232b4a, haze: 0x2e3656, sun: 0xffd2a0, sunI: 1.0, hemi: 0.32, env: 0.32, exposure: 1.0,
    lamps: 1, city: 0.9, shafts: 0, shaftColor: 0xffffff, bgTop: 0x161c2c, bgBottom: 0x07090f},
  {h: 7.2, skyTop: 0x4a68a8, skyBottom: 0xf6b27a, haze: 0xd99a7a, sun: 0xffd9b0, sunI: 1.5, hemi: 0.55, env: 0.45, exposure: 1.05,
    lamps: 0.45, city: 0.35, shafts: 0.85, shaftColor: 0xffc890, bgTop: 0xd8d3d6, bgBottom: 0xa9a6b4},
  {h: 9.5, skyTop: 0x5d9de2, skyBottom: 0xd4e8fb, haze: 0xb9cde3, sun: 0xfff6ea, sunI: 1.9, hemi: 0.7, env: 0.55, exposure: 1.05,
    lamps: 0.15, city: 0, shafts: 1, shaftColor: 0xfff1d8, bgTop: 0xe9edf2, bgBottom: 0xbfc9d6},
  {h: 16.5, skyTop: 0x5d9de2, skyBottom: 0xd4e8fb, haze: 0xb9cde3, sun: 0xfff6ea, sunI: 1.9, hemi: 0.7, env: 0.55, exposure: 1.05,
    lamps: 0.15, city: 0, shafts: 1, shaftColor: 0xfff1d8, bgTop: 0xe9edf2, bgBottom: 0xbfc9d6},
  {h: 18.4, skyTop: 0x3f5a9c, skyBottom: 0xffa25c, haze: 0xe8905e, sun: 0xffc48a, sunI: 1.6, hemi: 0.55, env: 0.45, exposure: 1.05,
    lamps: 0.55, city: 0.3, shafts: 1, shaftColor: 0xffb070, bgTop: 0xe2cfc4, bgBottom: 0xa99aa0},
  {h: 20.2, skyTop: 0x141c44, skyBottom: 0x8a5a7c, haze: 0x5a4668, sun: 0xffd0a0, sunI: 1.15, hemi: 0.4, env: 0.36, exposure: 1.0,
    lamps: 0.9, city: 0.85, shafts: 0, shaftColor: 0xff9a60, bgTop: 0x2a2a40, bgBottom: 0x0f1018},
  {h: 21.8, skyTop: 0x050915, skyBottom: 0x1a2342, haze: 0x2a3456, sun: 0xffd2a0, sunI: 1.0, hemi: 0.32, env: 0.32, exposure: 1.0,
    lamps: 1, city: 1, shafts: 0, shaftColor: 0xffffff, bgTop: 0x161c2c, bgBottom: 0x07090f},
  {h: 24, skyTop: 0x050915, skyBottom: 0x1a2342, haze: 0x2a3456, sun: 0xffd2a0, sunI: 1.0, hemi: 0.32, env: 0.32, exposure: 1.0,
    lamps: 1, city: 1, shafts: 0, shaftColor: 0xffffff, bgTop: 0x161c2c, bgBottom: 0x07090f},
];
const MOOD_HOUR: Record<Exclude<Mood, 'live'>, number> = {day: 13, golden: 18.4, night: 23};

const COLOR_KEYS = ['skyTop', 'skyBottom', 'haze', 'sun', 'shaftColor', 'bgTop', 'bgBottom'] as const;
const NUM_KEYS = ['sunI', 'hemi', 'env', 'exposure', 'lamps', 'city', 'shafts'] as const;
type Look = Record<(typeof COLOR_KEYS)[number], THREE.Color> & Record<(typeof NUM_KEYS)[number], number>;

function lookAt(hour: number): Look {
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= hour) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const k = THREE.MathUtils.smoothstep(hour, a.h, b.h);
  const out = {} as Look;
  for (const c of COLOR_KEYS) out[c] = new THREE.Color(a[c]).lerp(new THREE.Color(b[c]), k);
  for (const n of NUM_KEYS) out[n] = THREE.MathUtils.lerp(a[n], b[n], k);
  return out;
}

/** Small deterministic random generator: the skyline is the same on every visit. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const css = (c: THREE.Color, a = 1) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;

// ---------------------------------------------------------------- the city behind the windows
interface Tower { x: number; w: number; h: number; far: boolean; tank: boolean; seed: number; tone: number }
const CITY_W = 2048;
const CITY_H = 1024;
const HORIZON = 0.7; // street level, from the top of the picture

function skyline(): Tower[] {
  const r = rng(7);
  const out: Tower[] = [];
  for (const far of [true, false]) {
    let x = -40;
    while (x < CITY_W + 40) {
      const w = far ? 50 + r() * 90 : 90 + r() * 160;
      const h = far ? 180 + r() * 360 : 120 + r() * 420;
      out.push({x, w, h, far, tank: !far && r() < 0.4, seed: Math.floor(r() * 1e6), tone: r()});
      x += w + (far ? r() * 10 : 6 + r() * 26);
    }
  }
  return out;
}
const TOWERS = skyline();

const CLOUD_CANVAS = document.createElement('canvas');
CLOUD_CANVAS.width = 512;
CLOUD_CANVAS.height = 128;

function drawCity(g: CanvasRenderingContext2D, L: Look): void {
  const W = CITY_W;
  const H = CITY_H;
  const street = H * HORIZON;
  // Sky.
  const sky = g.createLinearGradient(0, 0, 0, street);
  sky.addColorStop(0, css(L.skyTop));
  sky.addColorStop(1, css(L.skyBottom));
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  const day = 1 - L.city;
  // Low sun glow at golden hours, stars at night, a few soft clouds by day.
  if (L.shafts > 0.2 && L.skyBottom.r > L.skyBottom.b) {
    const sun = g.createRadialGradient(W * 0.3, street - 40, 10, W * 0.3, street - 40, 520);
    sun.addColorStop(0, 'rgba(255,236,200,0.95)');
    sun.addColorStop(0.15, 'rgba(255,190,120,0.5)');
    sun.addColorStop(1, 'rgba(255,160,90,0)');
    g.fillStyle = sun;
    g.fillRect(0, 0, W, H);
  }
  const r = rng(11);
  if (L.city > 0.6) {
    for (let i = 0; i < 240; i++) {
      g.fillStyle = `rgba(255,255,255,${(0.2 + r() * 0.6) * (L.city - 0.6) * 2.5})`;
      g.fillRect(r() * W, r() * street * 0.7, 1.6, 1.6);
    }
  }
  if (day > 0.3) {
    const cg = CLOUD_CANVAS.getContext('2d') as CanvasRenderingContext2D;
    cg.clearRect(0, 0, 512, 128);
    cg.save();
    cg.filter = 'blur(5px)';
    const sx = 512 / W;
    const sy = 128 / (street * 0.5);
    for (let i = 0; i < 9; i++) {
      cg.fillStyle = `rgba(255,255,255,${0.25 * day})`;
      cg.beginPath();
      cg.ellipse(r() * W * sx, (60 + r() * street * 0.35) * sy, (120 + r() * 200) * sx, (22 + r() * 30) * sy, 0, 0, Math.PI * 2);
      cg.fill();
    }
    cg.restore();
    g.drawImage(CLOUD_CANVAS, 0, 0, W, street * 0.5);
  }
  // Towers: a hazy far layer, then brick and glass buildings with water tanks (New York style).
  for (const t of TOWERS) {
    const tr = rng(t.seed);
    const top = street - t.h;
    const base = t.far ? L.haze.clone().lerp(L.skyTop, 0.25) : new THREE.Color().setHSL(0.05 + t.tone * 0.05, 0.25, 0.16 + t.tone * 0.12)
      .lerp(L.haze, 0.25).multiplyScalar(0.45 + day * 0.75);
    g.fillStyle = css(base);
    g.fillRect(t.x, top, t.w, t.h + 2);
    if (!t.far) {
      // Light from the sky on the facade's left edge, a cornice on top.
      g.fillStyle = `rgba(255,255,255,${0.06 + day * 0.06})`;
      g.fillRect(t.x, top, 4, t.h);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(t.x - 3, top, t.w + 6, 7);
      if (t.tank) {
        const tx = t.x + t.w * (0.25 + tr() * 0.4);
        g.fillStyle = css(base.clone().multiplyScalar(0.8));
        g.fillRect(tx, top - 46, 30, 32);
        g.beginPath();
        g.moveTo(tx - 3, top - 46);
        g.lineTo(tx + 15, top - 62);
        g.lineTo(tx + 33, top - 46);
        g.fill();
        g.fillRect(tx + 3, top - 14, 3, 14);
        g.fillRect(tx + 24, top - 14, 3, 14);
      }
    }
    // Windows: dark glass by day, a random share lit at night.
    const cw = t.far ? 9 : 14;
    const ch = t.far ? 12 : 18;
    for (let y = top + 14; y < street - 10; y += ch) {
      for (let x = t.x + 8; x < t.x + t.w - cw; x += cw) {
        const lit = tr() < L.city * (t.far ? 0.45 : 0.4);
        if (lit) {
          const warm = tr();
          g.fillStyle = warm < 0.7 ? `rgba(255,${200 + warm * 40},${120 + warm * 60},${0.75 + tr() * 0.25})` : 'rgba(190,220,255,0.8)';
        } else {
          g.fillStyle = t.far ? `rgba(0,0,0,${0.12 + 0.1 * day})` : `rgba(20,30,45,${0.35 + 0.25 * day})`;
        }
        g.fillRect(x, y, cw * 0.55, ch * 0.55);
      }
    }
  }
  // Street: road, sidewalk, car lights at night.
  g.fillStyle = css(new THREE.Color(0x2a2c31).multiplyScalar(0.4 + day * 0.6));
  g.fillRect(0, street, W, H - street);
  g.fillStyle = `rgba(255,255,255,${0.08 + day * 0.08})`;
  g.fillRect(0, street, W, 6);
  for (let i = 0; i < 26; i++) {
    const x = r() * W;
    const y = street + 30 + r() * (H - street - 50);
    if (L.city > 0.3) {
      g.fillStyle = r() < 0.5 ? `rgba(255,240,200,${L.city})` : `rgba(255,60,50,${L.city * 0.9})`;
      g.fillRect(x, y, 10, 4);
    } else {
      g.fillStyle = ['#c43b33', '#e8e8e8', '#1f2a44', '#f2c230', '#5b6470'][i % 5];
      g.fillRect(x, y, 40, 14);
    }
  }
  // Streetlights.
  for (let x = 60; x < W; x += 240) {
    g.fillStyle = 'rgba(30,30,34,0.9)';
    g.fillRect(x, street - 120, 4, 150);
    if (L.city > 0.3) {
      const glow = g.createRadialGradient(x + 2, street - 120, 2, x + 2, street - 120, 70);
      glow.addColorStop(0, `rgba(255,214,150,${L.city})`);
      glow.addColorStop(1, 'rgba(255,214,150,0)');
      g.fillStyle = glow;
      g.fillRect(x - 70, street - 190, 144, 144);
    }
  }
}

const WINDOW_VERT = /* glsl */`
  varying vec2 vUv;
  varying vec3 vView;
  void main() {
    vUv = uv;
    vec3 camLocal = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    vView = position - camLocal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
// The city is drawn as if it stood a few metres behind the glass: it shifts with the camera (parallax).
const WINDOW_FRAG = /* glsl */`
  uniform sampler2D map;
  uniform float uOffset;
  uniform float uBright;
  uniform vec3 uTint;
  varying vec2 vUv;
  varying vec3 vView;
  void main() {
    vec3 d = normalize(vView);
    float facing = max(-d.z, 0.25);
    vec2 par = d.xy / facing * 0.55;
    vec2 uv = vec2(uOffset + (vUv.x - 0.5) * 0.2 + par.x * 0.09, 0.6 + (vUv.y - 0.5) * 0.48 + par.y * 0.12);
    uv = clamp(uv, vec2(0.002), vec2(0.998));
    vec3 col = texture2D(map, uv).rgb * uBright;
    // A little reflection of the room on the glass, stronger at grazing angles.
    float fresnel = pow(clamp(1.0 - facing, 0.0, 1.0), 3.0) * 0.35 + 0.03;
    col = mix(col, uTint, fresnel);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// ---------------------------------------------------------------- sprites and particles
function radialTexture(stops: [number, string][]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const PARTICLE_VERT = /* glsl */`
  attribute float aSize;
  attribute float aAlpha;
  varying float vAlpha;
  void main() {
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * 300.0 / -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const PARTICLE_FRAG = /* glsl */`
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = smoothstep(1.0, 0.0, d) * vAlpha * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor * a, a);
  }`;

class Particles {
  readonly points: THREE.Points;
  readonly pos: Float32Array;
  readonly size: Float32Array;
  readonly alpha: Float32Array;
  readonly mat: THREE.ShaderMaterial;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  constructor(n: number, color: number, additive: boolean) {
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.size, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    if (!additive) this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT, fragmentShader: PARTICLE_FRAG, transparent: true, depthWrite: false,
      // Premultiplied colour: additive glows (dust in the light), or normal blending (steam).
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor,
      blendDst: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
      uniforms: {uColor: {value: new THREE.Color(color)}, uOpacity: {value: 1}},
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
  }
  commit(updateSize = true): void {
    this.posAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    if (updateSize) this.sizeAttr.needsUpdate = true;
  }
  dispose(): void {
    this.points.geometry.dispose();
    this.mat.dispose();
  }
}

// ---------------------------------------------------------------- sun shafts
const SHAFT_VERT = /* glsl */`
  attribute float aT;
  varying vec2 vUv;
  varying float vY;
  varying float vT;
  void main() {
    vUv = uv;
    vT = aT;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vY = w.y;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const SHAFT_FRAG = /* glsl */`
  uniform sampler2D map;
  uniform vec3 uColor;
  uniform float uI;
  varying vec2 vUv;
  varying float vY;
  varying float vT;
  void main() {
    if (vY < 0.0) discard;
    float m = texture2D(map, vUv).r;
    float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x) * smoothstep(0.0, 0.1, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
    float a = m * edge * uI * (1.0 - vT * 0.85) * smoothstep(0.0, 0.35, vY);
    gl_FragColor = vec4(uColor * a, 1.0);
  }`;

/** Panes of a factory window as a soft light mask (bright glass, dark steel bars). */
function paneMask(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 160;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 128, 160);
  g.filter = 'blur(2.5px)';
  g.fillStyle = '#fff';
  for (let col = 0; col < 3; col++) for (let row = 0; row < 4; row++) g.fillRect(4 + col * 40.7, 4 + row * 38.5, 36, 33);
  const t = new THREE.CanvasTexture(c);
  return t;
}

// ---------------------------------------------------------------- the atmosphere
export interface AtmoLights { sun: THREE.DirectionalLight; fill: THREE.DirectionalLight; hemi: THREE.HemisphereLight }

export class Atmosphere {
  mood: Mood = 'live';
  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly lights: AtmoLights;
  private readonly cityCanvas = document.createElement('canvas');
  private readonly cityTex: THREE.CanvasTexture;
  private readonly bgCanvas = document.createElement('canvas');
  private readonly bgTex: THREE.CanvasTexture;
  private readonly windowMat: THREE.ShaderMaterial[] = [];
  private group = new THREE.Group();
  /** The building shell around the room (slab, outer walls, lamp shades): copied for the other floors. */
  get shell(): THREE.Group {
    return this.group;
  }
  private shaftMat: THREE.ShaderMaterial | null = null;
  private shaftMesh: THREE.Mesh | null = null;
  private patches: THREE.MeshBasicMaterial[] = [];
  private dust: Particles | null = null;
  private dustBox: {x0: number; x1: number; y0: number; y1: number; z0: number; z1: number}[] = [];
  private dustVel: Float32Array = new Float32Array(0);
  private steam: Particles | null = null;
  private steamAt = new THREE.Vector3();
  private steamLife: Float32Array = new Float32Array(0);
  private glowMat: THREE.SpriteMaterial | null = null;
  private coneMat: THREE.ShaderMaterial | null = null;
  private coneMesh: THREE.InstancedMesh | null = null;
  private lampLights: {light: THREE.PointLight; base: number}[] = [];
  private neon: {light: THREE.PointLight; base: number} | null = null;
  private clock: {hour?: THREE.Object3D; minute?: THREE.Object3D; second?: THREE.Object3D; base: number[]} | null = null;
  private look: Look = lookAt(13);
  private hour = -1;
  private drawnHour = -99;
  private disposables: {dispose(): void}[] = [];

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, lights: AtmoLights) {
    this.scene = scene;
    this.renderer = renderer;
    this.lights = lights;
    this.cityCanvas.width = CITY_W;
    this.cityCanvas.height = CITY_H;
    this.cityTex = new THREE.CanvasTexture(this.cityCanvas);
    this.cityTex.colorSpace = THREE.SRGBColorSpace;
    this.cityTex.anisotropy = 4;
    this.bgCanvas.width = 4;
    this.bgCanvas.height = 512;
    this.bgTex = new THREE.CanvasTexture(this.bgCanvas);
    this.bgTex.colorSpace = THREE.SRGBColorSpace;
    scene.background = this.bgTex;
  }

  private clearBuild(): void {
    this.scene.remove(this.group);
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.dust?.dispose();
    this.steam?.dispose();
    this.coneMesh?.dispose();
    this.dust = null;
    this.steam = null;
    this.shaftMat = null;
    this.shaftMesh = null;
    this.glowMat = null;
    this.coneMat = null;
    this.coneMesh = null;
    this.windowMat.length = 0;
    this.patches = [];
    this.lampLights = [];
    this.dustBox = [];
  }

  /** Builds everything that depends on the room's size (called again when the office grows). */
  build(room: THREE.Group, L: Layout): void {
    this.clearBuild();
    this.group = new THREE.Group();
    this.scene.add(this.group);
    const own = <T extends {dispose(): void}>(x: T): T => { this.disposables.push(x); return x; };
    const W = L.width;
    const D = L.depth;
    const H = L.height;
    const bx = -W / 2;
    const bz = -D / 2;

    // The building around the room: a concrete slab, and thick walls cut like an architect's model.
    const concrete = own(new THREE.MeshStandardMaterial({color: 0x3a3b3f, roughness: 0.92}));
    const cap = own(new THREE.MeshStandardMaterial({color: 0x2a2523, roughness: 0.9}));
    const slab = new THREE.Mesh(own(new THREE.BoxGeometry(W + 0.6, 0.5, D + 0.6)), concrete);
    slab.position.set(-0.15, -0.252, -0.15);
    slab.receiveShadow = true;
    if (room.userData.style !== 'modern') this.group.add(slab); // the modern floor has its own base
    const edgeMat = own(new THREE.MeshStandardMaterial({color: 0x15161a, roughness: 0.6}));
    const edge = new THREE.Mesh(own(new THREE.BoxGeometry(W + 0.62, 0.03, D + 0.62)), edgeMat);
    edge.position.set(-0.15, -0.017, -0.15);
    if (room.userData.style !== 'modern') this.group.add(edge);
    const backWall = new THREE.Mesh(own(new THREE.BoxGeometry(W + 0.3, H, 0.28)), cap);
    backWall.position.set(-0.15, H / 2, bz - 0.142);
    const leftWall = new THREE.Mesh(own(new THREE.BoxGeometry(0.28, H, D)), cap);
    leftWall.position.set(bx - 0.142, H / 2, 0);
    // The modern floor has its own walls (white, glass): only the slab is added around it.
    if (room.userData.style !== 'modern') for (const w of [backWall, leftWall]) {
      w.castShadow = false;
      this.group.add(w);
    }

    // Window views: replace each factory window's glass with the city behind it.
    let n = 0;
    room.traverse((o) => {
      if (!o.userData.windowGlass) return;
      const mesh = o as THREE.Mesh;
      const mat = own(new THREE.ShaderMaterial({
        vertexShader: WINDOW_VERT, fragmentShader: WINDOW_FRAG,
        uniforms: {map: {value: this.cityTex}, uOffset: {value: 0.18 + ((n * 0.31) % 0.64)}, uBright: {value: 1.2},
          uTint: {value: new THREE.Color(0xdfe6ee)}},
      }));
      mesh.material = mat;
      mesh.castShadow = false;
      this.windowMat.push(mat);
      n++;
    });

    // Sun shafts through the windows of the left wall (merged into a single draw call),
    // bright floor patches, and dust drifting in the light.
    const mask = own(paneMask());
    const sunDir = new THREE.Vector3(1, -0.78, 0.32);
    const shaftPos: number[] = [];
    const shaftUv: number[] = [];
    const shaftT: number[] = [];
    const shaftIdx: number[] = [];
    let shaftVert = 0;

    for (const w of (room.userData.windows as {x: number; z: number; ry: number; w: number; y0: number; h: number}[]) ?? []) {
      if (Math.abs(w.ry - Math.PI / 2) > 0.01) continue;
      const corners = (y: number, z: number, t: number) => new THREE.Vector3(w.x + 0.06, y, z).addScaledVector(sunDir, t);
      const proj = (y: number, z: number) => corners(y, z, y / -sunDir.y).setY(0.012);
      const z0 = w.z - w.w / 2;
      const z1 = w.z + w.w / 2;
      const y0 = w.y0;
      const y1 = w.y0 + w.h;
      const pg = own(new THREE.BufferGeometry().setFromPoints([proj(y0, z1), proj(y0, z0), proj(y1, z1), proj(y1, z0)]));
      pg.setIndex([0, 2, 1, 1, 2, 3]);
      pg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
      const pm = own(new THREE.MeshBasicMaterial({map: mask, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, color: 0xffffff, opacity: 0.3}));
      const patch = new THREE.Mesh(pg, pm);
      patch.renderOrder = 1;
      this.group.add(patch);
      this.patches.push(pm);
      // Volumetric look: thin glowing slices merged into one BufferGeometry.
      const slices = 12;
      const reach = y1 / -sunDir.y;
      for (let i = 1; i <= slices; i++) {
        const t = (i / (slices + 1)) * reach;
        const tNorm = i / (slices + 1);
        for (const pt of [corners(y0, z1, t), corners(y0, z0, t), corners(y1, z1, t), corners(y1, z0, t)]) {
          shaftPos.push(pt.x, pt.y, pt.z);
          shaftT.push(tNorm);
        }
        shaftUv.push(0, 0, 1, 0, 0, 1, 1, 1);
        shaftIdx.push(shaftVert, shaftVert + 2, shaftVert + 1, shaftVert + 1, shaftVert + 2, shaftVert + 3);
        shaftVert += 4;
      }
      this.dustBox.push({x0: w.x + 0.2, x1: w.x + reach * 0.9, y0: 0.2, y1: y1, z0: z0 - 0.2, z1: z1 + reach * 0.32});
    }
    if (shaftPos.length) {
      const sg = own(new THREE.BufferGeometry());
      sg.setAttribute('position', new THREE.Float32BufferAttribute(shaftPos, 3));
      sg.setAttribute('uv', new THREE.Float32BufferAttribute(shaftUv, 2));
      sg.setAttribute('aT', new THREE.Float32BufferAttribute(shaftT, 1));
      sg.setIndex(shaftIdx);
      this.shaftMat = own(new THREE.ShaderMaterial({
        vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: {map: {value: mask}, uColor: {value: new THREE.Color()}, uI: {value: 0}},
      }));
      this.shaftMesh = new THREE.Mesh(sg, this.shaftMat);
      this.shaftMesh.renderOrder = 3;
      this.group.add(this.shaftMesh);
    }

    const perBox = 90;
    this.dust = new Particles(perBox * Math.max(1, this.dustBox.length), 0xfff4dc, true);
    this.dustVel = new Float32Array(this.dust.alpha.length * 3);
    const r = rng(3);
    this.dustBox.forEach((b, k) => {
      for (let i = 0; i < perBox; i++) {
        const j = k * perBox + i;
        this.dust!.pos.set([b.x0 + r() * (b.x1 - b.x0), b.y0 + r() * (b.y1 - b.y0), b.z0 + r() * (b.z1 - b.z0)], j * 3);
        this.dust!.size[j] = 0.008 + r() * 0.014;
        this.dustVel.set([(r() - 0.5) * 0.05, (r() - 0.5) * 0.03, (r() - 0.5) * 0.05], j * 3);
      }
    });
    this.dust.commit(true);
    this.group.add(this.dust.points);

    // Steam from the espresso machine.
    this.steam = new Particles(80, 0xffffff, false);
    this.steamLife = new Float32Array(80).map((_, i) => i / 80);
    if (room.userData.steamAt) this.steamAt.copy(room.userData.steamAt as THREE.Vector3);
    else this.steamAt.set(L.coffee.x - 0.15, 1.07, bz + 0.62); // the cup under the left group head
    this.group.add(this.steam.points);

    // Evening: glowing bulbs and soft light cones under the industrial lamps (shared material & instanced cones).
    const glowTex = own(radialTexture([[0, 'rgba(255,240,210,1)'], [0.25, 'rgba(255,200,130,0.45)'], [1, 'rgba(255,170,90,0)']]));
    this.glowMat = own(new THREE.SpriteMaterial({map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true}));
    const coneVert = /* glsl */`
      varying float vT;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vT = uv.y;
        #ifdef USE_INSTANCING
          vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        #else
          vec4 w = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
        #endif
        vV = normalize(cameraPosition - w.xyz);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`;
    const coneFrag = /* glsl */`
      uniform float uI;
      varying float vT;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float soft = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.0);
        float a = uI * soft * pow(clamp(vT, 0.0, 1.0), 1.6) * 0.16;
        gl_FragColor = vec4(vec3(1.0, 0.82, 0.6) * a, 1.0);
      }`;
    const coneH = H - 1.45 - 0.55;
    if (L.lamps.length) {
      const coneGeo = own(new THREE.CylinderGeometry(0.22, 1.0, coneH, 24, 1, true));
      this.coneMat = own(new THREE.ShaderMaterial({
        vertexShader: coneVert, fragmentShader: coneFrag, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: {uI: {value: 0}},
      }));
      this.coneMesh = new THREE.InstancedMesh(coneGeo, this.coneMat, L.lamps.length);
      this.coneMesh.renderOrder = 3;
      const m4 = new THREE.Matrix4();
      L.lamps.forEach(([x, z], i) => {
        const s = new THREE.Sprite(this.glowMat!);
        s.position.set(x, H - 1.33, z);
        s.scale.setScalar(0.9);
        this.group.add(s);
        m4.makeTranslation(x, H - 1.36 - coneH / 2, z);
        this.coneMesh!.setMatrixAt(i, m4);
      });
      this.coneMesh.instanceMatrix.needsUpdate = true;
      this.coneMesh.computeBoundingSphere();
      this.group.add(this.coneMesh);
    }
    room.traverse((o) => {
      const l = o as THREE.PointLight;
      if (!l.isPointLight) return;
      if (o.userData.neon) this.neon = {light: l, base: l.intensity};
      else this.lampLights.push({light: l, base: l.intensity});
    });
    this.drawnHour = -99;
    this.apply(true);
  }

  /** The wall clock shows the real time (its hands are found once the model is loaded). */
  setClock(model: THREE.Object3D): void {
    const hands = {
      hour: model.getObjectByName('wall_clock_hours_hand'),
      minute: model.getObjectByName('wall_clock_minute_hand'),
      second: model.getObjectByName('wall_clock_second_hand'),
    };
    // Each hand's own direction in the model (towards its farthest vertex), to turn it from there.
    const base = [hands.hour, hands.minute, hands.second].map((h) => {
      let best = 0;
      let angle = Math.PI / 2;
      h?.traverse((o) => {
        const pos = (o as THREE.Mesh).geometry?.getAttribute('position');
        if (!pos) return;
        for (let i = 0; i < pos.count; i++) {
          const d = Math.hypot(pos.getX(i), pos.getY(i));
          if (d > best) {
            best = d;
            angle = Math.atan2(pos.getY(i), pos.getX(i));
          }
        }
      });
      return angle;
    });
    this.clock = {...hands, base};
  }

  setMood(m: Mood): void {
    this.mood = m;
    this.apply(true);
  }

  private currentHour(): number {
    if (this.mood !== 'live') return MOOD_HOUR[this.mood];
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  }

  /** Lights, sky and city for the current hour. */
  private apply(force = false): void {
    const hour = this.currentHour();
    if (!force && Math.abs(hour - this.hour) < 1 / 60) return;
    this.hour = hour;
    const L = (this.look = lookAt(hour));
    const {sun, fill, hemi} = this.lights;
    sun.color.copy(L.sun);
    sun.intensity = L.sunI;
    hemi.intensity = L.hemi + L.env; // no environment map: its fill light comes from the sky light
    fill.intensity = 0.2 + L.hemi * 0.35;
    fill.color.copy(L.skyBottom).lerp(new THREE.Color(0xdbe8ff), 0.6);
    this.renderer.toneMappingExposure = L.exposure;
    for (const {light, base} of this.lampLights) light.intensity = base * (0.8 + L.lamps * 1.4);
    if (this.neon) this.neon.light.intensity = this.neon.base * (0.6 + L.lamps * 1.6);
    if (this.glowMat) this.glowMat.opacity = 0.15 + L.lamps * 0.85;
    if (this.coneMat) this.coneMat.uniforms.uI.value = L.lamps;
    if (this.coneMesh) this.coneMesh.visible = L.lamps > 0.01;
    for (const m of this.windowMat) {
      m.uniforms.uBright.value = 0.9 + (1 - L.city) * 0.55;
      (m.uniforms.uTint.value as THREE.Color).copy(L.haze).lerp(new THREE.Color(0xe9edf2), 0.6);
    }
    if (this.shaftMat) {
      this.shaftMat.uniforms.uI.value = L.shafts * 0.05;
      (this.shaftMat.uniforms.uColor.value as THREE.Color).copy(L.shaftColor);
    }
    if (this.shaftMesh) this.shaftMesh.visible = L.shafts > 0.01;
    for (const p of this.patches) {
      p.opacity = L.shafts * 0.32;
      p.color.copy(L.shaftColor);
      p.visible = L.shafts > 0.01;
    }
    if (this.dust) {
      this.dust.mat.uniforms.uOpacity.value = L.shafts * 0.55;
      this.dust.points.visible = L.shafts > 0.01;
    }
    // Redraw the city and the backdrop only when the hour has really moved (cheap otherwise).
    if (force || Math.abs(hour - this.drawnHour) > 0.25) {
      this.drawnHour = hour;
      drawCity(this.cityCanvas.getContext('2d') as CanvasRenderingContext2D, L);
      this.cityTex.needsUpdate = true;
      const g = this.bgCanvas.getContext('2d') as CanvasRenderingContext2D;
      const grad = g.createLinearGradient(0, 0, 0, 512);
      grad.addColorStop(0, css(L.bgTop));
      grad.addColorStop(1, css(L.bgBottom));
      g.fillStyle = grad;
      g.fillRect(0, 0, 4, 512);
      this.bgTex.needsUpdate = true;
    }
  }

  update(t: number, dt: number): void {
    this.apply();
    // Dust: slow drift, wrapping around inside its beam, twinkling as it turns in the light.
    if (this.dust && this.look.shafts > 0.01) {
      const per = this.dust.alpha.length / Math.max(1, this.dustBox.length);
      for (let j = 0; j < this.dust.alpha.length; j++) {
        const b = this.dustBox[Math.floor(j / per)];
        if (!b) break;
        const k = j * 3;
        const p = this.dust.pos;
        p[k] += (this.dustVel[k] + Math.sin(t * 0.3 + j) * 0.01) * dt;
        p[k + 1] += (this.dustVel[k + 1] + Math.cos(t * 0.23 + j * 1.3) * 0.008) * dt;
        p[k + 2] += this.dustVel[k + 2] * dt;
        if (p[k] < b.x0) p[k] = b.x1;
        if (p[k] > b.x1) p[k] = b.x0;
        if (p[k + 1] < b.y0) p[k + 1] = b.y1;
        if (p[k + 1] > b.y1) p[k + 1] = b.y0;
        if (p[k + 2] < b.z0) p[k + 2] = b.z1;
        if (p[k + 2] > b.z1) p[k + 2] = b.z0;
        this.dust.alpha[j] = 0.35 + 0.65 * Math.max(0, Math.sin(t * (0.6 + (j % 7) * 0.13) + j));
      }
      this.dust.commit(false);
    }
    // Steam: puffs rise, widen and fade, then start again at the spout.
    if (this.steam) {
      for (let i = 0; i < this.steamLife.length; i++) {
        let life = this.steamLife[i] + dt / 3.2;
        if (life >= 1) life -= 1;
        this.steamLife[i] = life;
        const k = i * 3;
        const sway = Math.sin(t * 1.3 + i * 2.1) * 0.06 * life;
        this.steam.pos[k] = this.steamAt.x + sway + Math.sin(i * 7.3) * 0.012 * (1 + life * 2);
        this.steam.pos[k + 1] = this.steamAt.y + life * 0.45;
        this.steam.pos[k + 2] = this.steamAt.z + Math.cos(i * 3.1) * 0.02;
        this.steam.size[i] = 0.05 + life * 0.24;
        this.steam.alpha[i] = Math.sin(Math.PI * life) ** 1.5 * 0.13;
      }
      this.steam.commit();
    }
    // Real time on the wall clock (smooth second hand).
    if (this.clock) {
      const d = new Date();
      const s = d.getSeconds() + d.getMilliseconds() / 1000;
      const m = d.getMinutes() + s / 60;
      const h = (d.getHours() % 12) + m / 60;
      const set = (o: THREE.Object3D | undefined, base: number, turns: number) => {
        if (o) o.rotation.z = Math.PI / 2 - turns * Math.PI * 2 - base;
      };
      set(this.clock.hour, this.clock.base[0], h / 12);
      set(this.clock.minute, this.clock.base[1], m / 60);
      set(this.clock.second, this.clock.base[2], s / 60);
    }
  }
}
