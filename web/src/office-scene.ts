// 3D office: room, furniture (after the reference picture), desks and procedural characters.
// Everything is built from primitives and canvas textures: no external asset, nothing to license.
import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const CASTER = new THREE.CylinderGeometry(0.028, 0.028, 0.03, 12);

// ---------------------------------------------------------------- materials and textures
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat?: [number, number]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d') as CanvasRenderingContext2D);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

function noise(g: CanvasRenderingContext2D, w: number, h: number, base: [number, number, number], amp: number, n = 9000): void {
  g.fillStyle = `rgb(${base.join(',')})`;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const v = (Math.random() - 0.5) * amp;
    g.fillStyle = `rgba(${v > 0 ? '255,255,255' : '0,0,0'},${Math.abs(v) / 255})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
  }
}

const TEX = {
  // Blue carpet tiles, slightly different shades like the reference.
  carpet: () => canvasTexture(256, 256, (g) => {
    const shades = ['#3f6e8f', '#43739a', '#3b6889', '#406f94'];
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      g.fillStyle = shades[(x + y * 2) % 4];
      g.fillRect(x * 128, y * 128, 128, 128);
    }
    for (let i = 0; i < 14000; i++) {
      g.fillStyle = `rgba(${Math.random() > 0.5 ? '255,255,255' : '0,20,40'},${Math.random() * 0.08})`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 1, 1);
    }
  }, [1, 1]),
  wall: () => canvasTexture(256, 256, (g) => noise(g, 256, 256, [232, 233, 234], 26, 16000), [1, 1]),
  wood: () => canvasTexture(512, 128, (g) => {
    g.fillStyle = '#b07a45';
    g.fillRect(0, 0, 512, 128);
    for (let i = 0; i < 70; i++) {
      g.strokeStyle = `rgba(${Math.random() > 0.5 ? '90,50,20' : '220,170,110'},${0.08 + Math.random() * 0.12})`;
      g.lineWidth = 1 + Math.random() * 2;
      const y = Math.random() * 128;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(170, y + (Math.random() - 0.5) * 10, 340, y + (Math.random() - 0.5) * 10, 512, y + (Math.random() - 0.5) * 6);
      g.stroke();
    }
  }),
  fabric: () => canvasTexture(64, 64, (g) => noise(g, 64, 64, [40, 42, 46], 40, 1500), [3, 3]),
};

export class Materials {
  white = new THREE.MeshStandardMaterial({color: 0xf3f3f1, roughness: 0.75});
  whiteSpeckle: THREE.MeshStandardMaterial;
  metal = new THREE.MeshStandardMaterial({color: 0x9aa0a6, roughness: 0.4, metalness: 0.6});
  black = new THREE.MeshStandardMaterial({color: 0x1f2124, roughness: 0.6});
  fabric: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  wall: THREE.MeshStandardMaterial;
  carpet: THREE.MeshStandardMaterial;
  glass = new THREE.MeshStandardMaterial({color: 0xe8f1fb, emissive: 0xdfeaf7, emissiveIntensity: 0.55, roughness: 0.1});
  frame = new THREE.MeshStandardMaterial({color: 0xa7abb0, roughness: 0.45, metalness: 0.3});
  leaf = new THREE.MeshStandardMaterial({color: 0x2f7d32, roughness: 0.7, side: THREE.DoubleSide});
  pot = new THREE.MeshStandardMaterial({color: 0x8a4b2a, roughness: 0.8});
  sofa = new THREE.MeshStandardMaterial({color: 0x6f8f7d, roughness: 0.9});
  darkWood = new THREE.MeshStandardMaterial({color: 0x1c1c1e, roughness: 0.7});
  counter = new THREE.MeshStandardMaterial({color: 0x8c7f72, roughness: 0.6});
  lamp = new THREE.MeshStandardMaterial({color: 0xffffff, emissive: 0xfff3dc, emissiveIntensity: 0.6, roughness: 0.4});
  screenOff = new THREE.MeshStandardMaterial({color: 0x15171b, roughness: 0.25, metalness: 0.2});
  floor = new THREE.MeshStandardMaterial({color: 0x9a6b43, roughness: 0.6});
  brick = new THREE.MeshStandardMaterial({color: 0xa0533a, roughness: 0.9});
  steel = new THREE.MeshStandardMaterial({color: 0x1c1d20, roughness: 0.45, metalness: 0.6});
  leather = new THREE.MeshStandardMaterial({color: 0x5a3b28, roughness: 0.55});
  skinTones = [0xf1c7a5, 0xd9a273, 0xa8704a, 0x7b4a2d, 0xe8b894];
  hairTones = [0x2b1d14, 0x5a3a22, 0x111111, 0x8c6b3e, 0x3d2b1f];

  constructor() {
    this.whiteSpeckle = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.85, map: TEX.wall()});
    this.fabric = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.95, map: TEX.fabric()});
    this.wood = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.55, map: TEX.wood()});
    this.wall = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.95, map: TEX.wall()});
    this.carpet = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 1, map: TEX.carpet()});
  }
}

// ---------------------------------------------------------------- helpers
const geoCache = new Map<string, THREE.BufferGeometry>();
export function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  const k = `b${w}|${h}|${d}`;
  let g = geoCache.get(k);
  if (!g) geoCache.set(k, (g = new THREE.BoxGeometry(w, h, d)));
  return g;
}

const cylCache = new Map<string, THREE.BufferGeometry>();
export function cylGeo(rt: number, rb: number, h: number, seg: number): THREE.BufferGeometry {
  const k = `c${rt}|${rb}|${h}|${seg}`;
  let g = cylCache.get(k);
  if (!g) cylCache.set(k, (g = new THREE.CylinderGeometry(rt, rb, h, seg)));
  return g;
}

export function box(parent: THREE.Object3D, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

export function cyl(parent: THREE.Object3D, mat: THREE.Material, rt: number, rb: number, h: number, x: number, y: number, z: number, seg = 20, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(cylGeo(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

export function group(parent: THREE.Object3D, x = 0, y = 0, z = 0, ry = 0): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  parent.add(g);
  return g;
}

// ---------------------------------------------------------------- furniture
const roundCache = new Map<string, THREE.BufferGeometry>();
/** Box with softened edges (cushions, seat shells): reads far more real than a sharp box. */
export function rbox(parent: THREE.Object3D, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, r = 0.03, shadow = true): THREE.Mesh {
  const k = `${w}|${h}|${d}|${r}`;
  let g = roundCache.get(k);
  if (!g) roundCache.set(k, (g = new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2))));
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Ergonomic office chair: five-star base on casters, gas lift, padded seat and mesh back, armrests. */
export function officeChair(parent: THREE.Object3D, M: Materials, x: number, z: number, ry: number): THREE.Group {
  const g = group(parent, x, 0, z, ry);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = rbox(g, M.steel, 0.045, 0.035, 0.3, Math.sin(a) * 0.15, 0.075, Math.cos(a) * 0.15, 0.012);
    leg.rotation.y = a;
    const wheel = new THREE.Mesh(CASTER, M.black);
    wheel.position.set(Math.sin(a) * 0.29, 0.028, Math.cos(a) * 0.29);
    wheel.rotation.set(0, a, Math.PI / 2);
    g.add(wheel);
  }
  cyl(g, M.steel, 0.05, 0.06, 0.05, 0, 0.09, 0, 16);
  cyl(g, M.metal, 0.022, 0.022, 0.32, 0, 0.27, 0, 14);
  box(g, M.black, 0.26, 0.04, 0.24, 0, 0.42, 0.02); // seat mechanism
  rbox(g, M.fabric, 0.5, 0.085, 0.48, 0, 0.475, 0, 0.04);
  // Back: a curved frame holding the backrest, slightly reclined.
  const back = group(g, 0, 0.82, 0.25);
  back.rotation.x = -0.1;
  rbox(back, M.fabric, 0.46, 0.56, 0.055, 0, 0, 0, 0.025);
  rbox(back, M.black, 0.4, 0.14, 0.04, 0, -0.17, 0.035, 0.015); // lumbar support
  box(g, M.black, 0.05, 0.36, 0.04, 0, 0.6, 0.27); // spine
  for (const sx of [-1, 1]) {
    box(g, M.black, 0.025, 0.2, 0.025, sx * 0.25, 0.6, 0.06);
    rbox(g, M.black, 0.06, 0.03, 0.26, sx * 0.25, 0.71, 0.04, 0.012);
  }
  return g;
}

function deskTable(parent: THREE.Object3D, M: Materials, w: number, d: number, top: THREE.Material, legs: THREE.Material): void {
  box(parent, top, w, 0.04, d, 0, 0.74, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(parent, legs, 0.05, 0.72, 0.05, sx * (w / 2 - 0.05), 0.36, sz * (d / 2 - 0.05));
}

// ---------------------------------------------------------------- layout
export interface DeskSlot { x: number; z: number; chair: THREE.Vector3; aisleZ: number; rot?: number; }
/** A place an agent can be sent to: where it stands or sits, and which way it faces. */
export interface Spot { pos: THREE.Vector3; facing: number; seated: boolean; }
export interface Layout {
  width: number; depth: number; height: number;
  desks: DeskSlot[];
  coffee: THREE.Vector3; // where an agent stands to take a coffee
  coffeeFacing: number;
  center: THREE.Vector3;
  meeting: {x: number; z: number; rot: number};
  meetingSpots: Spot[];
  /** Agent Father's private glass office (front-left corner) and where he sits. */
  father: {x0: number; x1: number; z0: number; z1: number; desk: THREE.Vector3; chair: Spot;
    /** Door in the side glass wall: a point just outside and just inside, and the visitors' places. */
    doorOut: THREE.Vector3; doorIn: THREE.Vector3; visitors: Spot[]; deskRot?: number};
  sofa: {x: number; z: number};
  /** Lounge seats (sofa and armchairs). */
  sofaSpots: Spot[];
  /** Phone booths (standing inside), the whiteboard (presenting), the high table (chatting). */
  boothSpots: Spot[];
  boardSpots: Spot[];
  barSpots: Spot[];
  /** Where the live dashboard hangs on the brick wall, and the lamps over the work area. */
  wallScreen: THREE.Vector3;
  lamps: [number, number][];
  board: {x: number; z: number};
  barTable: {x: number; z: number};
  /** Foosball table (game corner) and the two players' places. */
  foos: {x: number; z: number};
  foosSpots: Spot[];
  plants: [number, number][];
  /** The modern floor plan: its rooms, where the staircase goes, which way each desk faces. */
  rooms?: {id: string; name: string; x0: number; x1: number; z0: number; z1: number; slots: number[]}[];
  stairs?: {lanes: [number, number]; z0: number; z1: number; w: number};
  planters: [number, number][];
}



/** Builds the room and the fixed furniture. Desks are added per agent with addDesk(). */


/** Width of the fixed glass on a phone booth's front (the rest is the open door). */
/** Phone booths along the back wall (from the left wall), and where a caller stands from the centre. */

/** Bar stools around the high table (offsets from its centre). */
export const BAR_STOOLS: [number, number][] = [[-0.62, -0.45], [0.62, 0.45], [0.55, -0.55]];




export function rug(room: THREE.Object3D, x: number, z: number, w: number, d: number, color: number): void {
  const geo = new THREE.PlaneGeometry(w, d);
  const mat = new THREE.MeshStandardMaterial({color, roughness: 1});
  (room.userData.disposables as {dispose(): void}[] | undefined)?.push(geo, mat);
  const r = new THREE.Mesh(geo, mat);
  r.rotation.x = -Math.PI / 2;
  r.position.set(x, 0.006, z);
  r.receiveShadow = true;
  room.add(r);
}


// ---------------------------------------------------------------- desks and screens
const KEYS = new THREE.MeshStandardMaterial({color: 0x3a3d44, roughness: 0.7});
const PAD = new THREE.MeshStandardMaterial({color: 0x24272d, roughness: 0.95});
const MUGS = [0xf4f1ea, 0x2f5d8a, 0xd9543c, 0x1d1f24, 0xe8c547].map((c) => new THREE.MeshStandardMaterial({color: c, roughness: 0.35}));
const MUG_HANDLE = new THREE.TorusGeometry(0.024, 0.007, 8, 16, Math.PI);
MUG_HANDLE.rotateZ(-Math.PI / 2);
const COFFEE = new THREE.MeshStandardMaterial({color: 0x3b2314, roughness: 0.15});
const PEN_BLUE = new THREE.MeshStandardMaterial({color: 0x2848a8, roughness: 0.4});
const PEN_RED = new THREE.MeshStandardMaterial({color: 0xb8322a, roughness: 0.4});
const NOTEBOOKS = [0x1f2933, 0x8a3b2e, 0x2e5e4e, 0xd8cbb0].map((c) => new THREE.MeshStandardMaterial({color: c, roughness: 0.8}));
const PHONE = new THREE.MeshStandardMaterial({color: 0x0b0c0f, roughness: 0.2, metalness: 0.4});
const POT = new THREE.MeshStandardMaterial({color: 0xe9e4dc, roughness: 0.6});
const LEAF = new THREE.MeshStandardMaterial({color: 0x5f8f5a, roughness: 0.6});
const SUCCULENT = new THREE.SphereGeometry(0.022, 8, 6).scale(0.6, 1.5, 0.6);
const STICKY = new THREE.PlaneGeometry(0.06, 0.06);
const STICKY_MATS = [0xffe66b, 0xff9fb6, 0x9fe3c2].map((c) => new THREE.MeshStandardMaterial({color: c, roughness: 0.9}));
/** Stable per desk: the same desk keeps the same things between visits. */
const deskSeed = (slot: DeskSlot) => Math.abs(Math.round(slot.x * 7 + slot.z * 13)) + 3;

export interface DeskParts { group: THREE.Group; screen: THREE.Mesh; screenTex: THREE.CanvasTexture; canvas: HTMLCanvasElement; dispose(): void; }

const IDLE_CANVAS = document.createElement('canvas');
const IDLE_TEX = new THREE.CanvasTexture(IDLE_CANVAS);
const IDLE_SCREEN_GEO = new THREE.PlaneGeometry(0.62, 0.363);
const IDLE_SCREEN = new THREE.MeshStandardMaterial({color: 0x10141b, roughness: 0.2, metalness: 0.3});
const DUAL_SCREEN_GEO = new THREE.PlaneGeometry(0.56, 0.33);
let dualMat: THREE.MeshBasicMaterial | null = null;
function dualScreenMat(): THREE.MeshBasicMaterial {
  if (dualMat) return dualMat;
  const tex = canvasTexture(256, 150, (g) => {
    g.fillStyle = '#0e1726';
    g.fillRect(0, 0, 256, 150);
    const cols = ['#7fb8ff', '#9be29b', '#e0b0ff', '#c8d3e6'];
    for (let i = 0; i < 12; i++) {
      g.fillStyle = cols[i % cols.length];
      g.fillRect(14 + (i % 3) * 10, 12 + i * 11, 40 + ((i * 53) % 150), 5);
    }
  });
  dualMat = new THREE.MeshBasicMaterial({map: tex, toneMapped: false});
  return dualMat;
}

export function addDesk(parent: THREE.Object3D, M: Materials, slot: DeskSlot, agentId: string,
  opts: {rot?: number; width?: number; executive?: boolean; bench?: boolean; bare?: boolean; idle?: boolean; dual?: boolean} = {}): DeskParts {
  const g = group(parent, slot.x, 0, slot.z, opts.rot ?? 0);
  const wood = opts.executive || opts.bench;
  if (!opts.bare) deskTable(g, M, opts.width ?? 1.45, opts.executive ? 0.85 : opts.bench ? 0.8 : 0.72, wood ? M.wood : M.whiteSpeckle, wood ? M.steel : M.metal);
  // Monitor (facing the chair, +z): slim bezel, rear housing, arm on an oval foot.
  rbox(g, M.steel, 0.26, 0.015, 0.18, 0, 0.768, -0.2, 0.006, false);
  rbox(g, M.steel, 0.045, 0.32, 0.03, 0, 0.92, -0.235, 0.01);
  rbox(g, M.black, 0.67, 0.405, 0.022, 0, 1.13, -0.2, 0.008);
  rbox(g, M.black, 0.42, 0.26, 0.05, 0, 1.12, -0.225, 0.02);
  // A desk nobody uses: a dark screen in a shared material (merged, no texture of its own).
  const canvas = opts.idle ? IDLE_CANVAS : document.createElement('canvas');
  if (!opts.idle) {
    canvas.width = 512;
    canvas.height = 300;
  }
  const screenTex = opts.idle ? IDLE_TEX : new THREE.CanvasTexture(canvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  screenTex.anisotropy = 4;
  const screenGeo = opts.idle ? IDLE_SCREEN_GEO : new THREE.PlaneGeometry(0.62, 0.363);
  const screenMat = opts.idle ? IDLE_SCREEN : new THREE.MeshBasicMaterial({map: screenTex, toneMapped: false});
  const screen = new THREE.Mesh(screenGeo, screenMat);
  if (opts.dual) {
    // Second screen, turned a little towards the chair, showing code (shared picture).
    const s2 = group(g, 0.62, 0, -0.12, -0.35);
    rbox(s2, M.black, 0.6, 0.37, 0.022, 0, 1.12, -0.08, 0.008);
    rbox(s2, M.steel, 0.045, 0.32, 0.03, 0, 0.92, -0.115, 0.01);
    rbox(s2, M.steel, 0.22, 0.015, 0.16, 0, 0.768, -0.09, 0.006, false);
    const p2 = new THREE.Mesh(DUAL_SCREEN_GEO, dualScreenMat());
    p2.position.set(0, 1.12, -0.067);
    s2.add(p2);
  }
  screen.position.set(0, 1.13, -0.181);
  g.add(screen);
  // Keyboard with a lighter key bed, mouse on a pad, mug with a handle, pen pot.
  rbox(g, M.black, 0.43, 0.018, 0.145, -0.05, 0.768, 0.08, 0.006, false);
  box(g, KEYS, 0.4, 0.004, 0.12, -0.05, 0.778, 0.08, false);
  box(g, PAD, 0.24, 0.003, 0.2, 0.3, 0.7615, 0.1, false);
  rbox(g, M.black, 0.06, 0.025, 0.1, 0.3, 0.775, 0.1, 0.012, false);
  const mug = group(g, -0.52, 0.76, -0.1, 0.7);
  cyl(mug, MUGS[deskSeed(slot) % MUGS.length], 0.04, 0.036, 0.095, 0, 0.0475, 0, 14, false);
  const handle = new THREE.Mesh(MUG_HANDLE, MUGS[deskSeed(slot) % MUGS.length]);
  handle.position.set(0.045, 0.05, 0);
  mug.add(handle);
  cyl(mug, COFFEE, 0.034, 0.034, 0.004, 0, 0.088, 0, 12, false);
  cyl(g, M.metal, 0.035, 0.035, 0.1, 0.62, 0.81, -0.22, 12, false);
  for (let i = 0; i < 3; i++) {
    const pen = cyl(g, [M.black, PEN_BLUE, PEN_RED][i], 0.005, 0.005, 0.14, 0.61 + i * 0.01, 0.87, -0.22 + (i - 1) * 0.012, 6, false);
    pen.rotation.z = (i - 1) * 0.15;
  }
  // A few personal things, different on every desk: a notebook, a phone, a small plant, sticky notes.
  const r = deskSeed(slot);
  const book = rbox(g, NOTEBOOKS[r % NOTEBOOKS.length], 0.16, 0.014, 0.22, -0.78, 0.767, 0.05, 0.004, false);
  book.rotation.y = 0.25 - (r % 5) * 0.1;
  if (r % 3 !== 1) {
    const phone = rbox(g, PHONE, 0.075, 0.009, 0.155, 0.56, 0.765, 0.12, 0.008, false);
    phone.rotation.y = -0.4 + (r % 4) * 0.2;
  }
  if (r % 2 === 0) {
    cyl(g, POT, 0.05, 0.04, 0.08, -0.82, 0.8, -0.22, 12, false);
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(SUCCULENT, LEAF);
      const a = (i / 7) * Math.PI * 2;
      leaf.position.set(-0.82 + Math.cos(a) * 0.02, 0.86, -0.22 + Math.sin(a) * 0.02);
      leaf.rotation.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6);
      g.add(leaf);
    }
  }
  for (let i = 0; i < 1 + (r % 3); i++) {
    const note = new THREE.Mesh(STICKY, STICKY_MATS[(r + i) % STICKY_MATS.length]);
    note.position.set(0.3 - i * 0.07, 1.3 - (i % 2) * 0.05, -0.1885);
    note.rotation.z = ((r + i) % 3 - 1) * 0.08;
    g.add(note);
  }
  officeChair(parent, M, slot.chair.x, slot.chair.z, opts.rot ?? 0).traverse((o) => { o.userData.agentId = agentId; });
  g.traverse((o) => { o.userData.agentId = agentId; });
  return {
    group: g, screen, screenTex, canvas,
    dispose() {
      if (opts.idle) return; // shared
      screenTex.dispose();
      screenGeo.dispose();
      screenMat.dispose();
    },
  };
}

/**
 * Same picture, far less work for the GPU: every fixed, opaque piece of the room that shares a material
 * (walls, floor, furniture, plants...) is merged into ONE mesh, so the room is drawn in a few dozen
 * calls instead of hundreds, and its matrices are never recomputed. Moving parts (foosball), see-through
 * parts (glass, signs, glow) and anything with a custom draw order are left as they are.
 */
export function mergeStatic(room: THREE.Group, keep: THREE.Object3D[] = []): {before: number; after: number} {
  room.updateMatrixWorld(true);
  const toRoom = new THREE.Matrix4().copy(room.matrixWorld).invert();
  const kept = new Set<THREE.Object3D>();
  for (const k of keep) k.traverse((o) => kept.add(o));
  const groups = new Map<string, {material: THREE.Material; meshes: THREE.Mesh[]}>();
  let before = 0;
  room.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    before++;
    const mat = m.material as THREE.Material;
    const g = m.geometry;
    if (kept.has(m) || m.userData.windowGlass || (m as THREE.InstancedMesh).isInstancedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh
      || Array.isArray(m.material) || mat.transparent || m.renderOrder !== 0 || !m.visible
      || !g.attributes.position || !g.attributes.normal || Object.keys(g.morphAttributes).length) return;
    let hidden = false;
    for (let p: THREE.Object3D | null = m; p && p !== room; p = p.parent) if (!p.visible) hidden = true;
    if (hidden) return;
    const key = `${mat.uuid}|${Object.keys(g.attributes).sort().join(',')}|${g.index ? 1 : 0}`;
    let entry = groups.get(key);
    if (!entry) groups.set(key, (entry = {material: mat, meshes: []}));
    entry.meshes.push(m);
  });
  const disposables = (room.userData.disposables ??= []) as {dispose(): void}[];
  let merged = 0;
  for (const {material, meshes} of groups.values()) {
    if (meshes.length < 2) continue;
    const geos = meshes.map((m) => m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoom, m.matrixWorld)));
    const geo = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, material);
    mesh.matrixAutoUpdate = false;
    mesh.name = 'merged-static';
    room.add(mesh);
    disposables.push(geo);
    for (const m of meshes) m.removeFromParent();
    merged += meshes.length - 1;
  }
  // Groups left empty by the merge are removed too (fewer nodes to walk every frame).
  const empty: THREE.Object3D[] = [];
  room.traverse((o) => {
    if (o !== room && !(o as THREE.Mesh).isMesh && o.type === 'Group' && o.children.length === 0 && !kept.has(o)) empty.push(o);
  });
  for (const o of empty) o.removeFromParent();
  return {before, after: before - merged};
}

export function disposeRoom(room: THREE.Group | null): void {
  if (!room) return;
  const list = room.userData.disposables as {dispose(): void}[] | undefined;
  if (list) {
    for (const d of list) d.dispose();
    list.length = 0;
  }
  room.traverse((o) => {
    const inst = o as THREE.InstancedMesh;
    if (inst.isInstancedMesh) inst.dispose();
  });
}

// ---------------------------------------------------------------- characters
export type Pose = 'type' | 'think' | 'idle' | 'lean' | 'cheer' | 'slump' | 'paused' | 'walk' | 'drink' | 'stand' | 'stretch'
  | 'sleep' | 'wave' | 'dance' | 'listen' | 'phone' | 'present' | 'talk' | 'hear' | 'foos';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A small professional-looking person, animated procedurally (no rig file needed). Detailed (face,
 * ears, hair styles, collar, jacket, belt, hands with a thumb, shoes with soles) yet light: every
 * colour is in the geometry and all people share ONE material, so each moving part (joint) is drawn
 * in a single call — 11 per person plus a cup that only shows when drinking.
 */
const CH_MAT = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.72});
const CH_CAP_CACHE = new Map<string, THREE.BufferGeometry>();
const chCap = (r: number, l: number) => {
  const k = `${r}|${l}`;
  let g = CH_CAP_CACHE.get(k);
  if (!g) CH_CAP_CACHE.set(k, (g = new THREE.CapsuleGeometry(r, l, 6, 14)));
  return g;
};
const CH_SPH = new Map<string, THREE.BufferGeometry>();
const chSph = (r: number, w = 14, h = 10) => {
  const k = `${r}|${w}|${h}`;
  let g = CH_SPH.get(k);
  if (!g) CH_SPH.set(k, (g = new THREE.SphereGeometry(r, w, h)));
  return g;
};
// Body shapes turned on a lathe (radius, height): tapered like a body, not tubes.
const lathe = (pts: [number, number][], seg = 18) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
const CH_SKIRT = new THREE.CylinderGeometry(0.165, 0.25, 0.34, 22);
// Hair on top follows the shape of the head, a little outside it, from the hairline up.
const CH_HAIR_GEO = lathe([[0.121, 0.07], [0.12, 0.088], [0.109, 0.118], [0.083, 0.142], [0.045, 0.156], [0, 0.16]], 24);
const CH_HEAD_GEO = lathe([[0, -0.118], [0.035, -0.116], [0.062, -0.1], [0.082, -0.072], [0.096, -0.035], [0.108, 0.005], [0.114, 0.045], [0.112, 0.08], [0.1, 0.11], [0.075, 0.132], [0.04, 0.143], [0, 0.146]], 24);
// Hair at the back and sides of the head (the face stays clear): short, to the jaw, or long.
const backHair = (r: number, down: number) => new THREE.SphereGeometry(r, 22, 12, Math.PI / 2 + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * down);
const CH_HAIR_BACK_SHORT = backHair(0.118, 0.56);
const CH_HAIR_BACK_BOB = backHair(0.124, 0.72);
const CH_PANTS = [0x2c3340, 0x3a3f47, 0x5b5346, 0x1f2329, 0x46556b];
const CH_JACKETS = [0x2f3542, 0x3d4a5c, 0x6b5a45, 0x4a4f57];
const CH_SHOES = [0x15171a, 0x3b2a1e, 0x15171a, 0x24262b];

export class Character {
  root = new THREE.Group();
  private pelvis = new THREE.Bone();
  private torso = new THREE.Bone();
  private neck = new THREE.Bone();
  private shoulderL = new THREE.Bone();
  private shoulderR = new THREE.Bone();
  private elbowL = new THREE.Bone();
  private elbowR = new THREE.Bone();
  private hipL = new THREE.Bone();
  private hipR = new THREE.Bone();
  private kneeL = new THREE.Bone();
  private kneeR = new THREE.Bone();
  private cup: THREE.Mesh;
  private ownMats: THREE.Material[] = [];
  private ownGeos: THREE.BufferGeometry[] = [];
  shirt: THREE.MeshStandardMaterial;
  meshes: THREE.Mesh[] = [];
  /** Current angles, eased toward the pose targets every frame. */
  private cur: Record<string, number> = {};

  constructor(M: Materials, color: string, seed: number, agentId: string, opts: {male?: boolean} = {}) {
    const C = (hex: number | string) => new THREE.Color(hex);
    const fem = !opts.male && seed % 2 === 1;
    const skin = C(M.skinTones[seed % M.skinTones.length]);
    const hair = C(M.hairTones[(seed * 7 + 3) % M.hairTones.length]);
    const shirt = C(color);
    const pants = C(CH_PANTS[(seed * 3 + 1) % CH_PANTS.length]);
    const shoe = C(CH_SHOES[seed % CH_SHOES.length]);
    const sole = C(0x0c0d0f);
    const jacket = seed % 3 === 0 ? C(CH_JACKETS[(seed >> 1) % CH_JACKETS.length]) : null;
    const top = jacket ?? shirt;
    const white = C(0xf3f2ee);
    const iris = C(0x2a2018);
    const lips = skin.clone().multiplyScalar(0.72).lerp(C(0xa0524a), fem ? 0.6 : 0.3);
    const belt = C(0x2a1f17);
    const build = 1 + (((seed * 5) % 5) - 2) * 0.03;
    const wide = (fem ? 0.94 : 1.06) * build;
    const skirt = fem && seed % 4 === 1;
    const legCol = skirt ? skin.clone().multiplyScalar(0.88) : pants;
    const dark = (c: THREE.Color, k: number) => c.clone().multiplyScalar(k);

    // ---- skeleton: the same joints at the same places as always (the animations drive them).
    const bones = [this.pelvis, this.torso, this.neck, this.shoulderL, this.elbowL, this.shoulderR, this.elbowR, this.hipL, this.kneeL, this.hipR, this.kneeR];
    this.pelvis.position.y = 0.92;
    this.pelvis.add(this.torso);
    this.torso.add(this.neck);
    this.neck.position.y = 0.55;
    for (const [sh, el, sx] of [[this.shoulderL, this.elbowL, -1], [this.shoulderR, this.elbowR, 1]] as const) {
      this.torso.add(sh);
      sh.position.set(sx * 0.2 * wide, 0.455, 0);
      sh.add(el);
      el.position.y = -0.29;
    }
    for (const [hp, kn, sx] of [[this.hipL, this.kneeL, -1], [this.hipR, this.kneeR, 1]] as const) {
      this.pelvis.add(hp);
      hp.position.set(sx * (fem ? 0.092 : 0.1), -0.04, 0);
      hp.add(kn);
      kn.position.y = -0.43;
    }
    this.pelvis.updateMatrixWorld(true);
    const bi = (b: THREE.Object3D) => bones.indexOf(b as THREE.Bone);

    // ---- surface: everything in the rest pose, coloured per vertex, weighted to its joints.
    const parts: THREE.BufferGeometry[] = [];
    const finish = (g: THREE.BufferGeometry, col: (x: number, y: number, z: number) => THREE.Color,
      w: (x: number, y: number, z: number) => [number, number, number]) => {
      g.deleteAttribute('uv');
      const pos = g.attributes.position;
      const n = pos.count;
      const c = new Float32Array(n * 3);
      const si = new Uint16Array(n * 4);
      const sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        col(x, y, z).toArray(c, i * 3);
        const [b0, b1, k] = w(x, y, z);
        si[i * 4] = b0;
        si[i * 4 + 1] = b1;
        sw[i * 4] = k;
        sw[i * 4 + 1] = 1 - k;
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
      parts.push(g);
    };
    const e = new THREE.Euler();
    /** A rigid piece on one joint (head features, hands, shoes...), placed in the joint's space. */
    const rigid = (bone: THREE.Object3D, geo: THREE.BufferGeometry, col: THREE.Color, x: number, y: number, z: number,
      sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => {
      const g = geo.clone();
      g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(e.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
      g.applyMatrix4(bone.matrixWorld);
      const b = bi(bone);
      finish(g, () => col, () => [b, b, 1]);
    };
    const smooth = (a: number, b: number, v: number) => {
      const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    /**
     * A continuous piece of body (leg, arm, trunk, neck) turned from a profile (radius, height), bending
     * smoothly at the joint: vertices above `at` follow `upper`, below follow `lower`, blended around it.
     */
    const limb = (profile: [number, number][], cx: number, cz: number, sx: number, sz: number,
      upper: THREE.Object3D, lower: THREE.Object3D, at: number, band: number, col: (x: number, y: number, z: number) => THREE.Color,
      edges: number[] = []) => {
      // Two rings very close on each side of a colour edge: the colours meet sharply (no smear).
      const pts = [...profile];
      for (const ey of edges) {
        for (const y of [ey - 0.0015, ey + 0.0015]) {
          const i = pts.findIndex(([, py]) => py > y);
          if (i <= 0) continue;
          const [r0, y0] = pts[i - 1], [r1, y1] = pts[i];
          pts.splice(i, 0, [r0 + ((r1 - r0) * (y - y0)) / (y1 - y0), y]);
        }
      }
      const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 20);
      g.scale(sx, 1, sz);
      g.translate(cx, 0, cz);
      const u = bi(upper), l = bi(lower);
      finish(g, col, (_x, y) => [u, l, smooth(at - band, at + band, y)]);
    };

    // Trunk: hips and trousers, belt, shirt bloused over it, chest and shoulders (one surface).
    const trunk: [number, number][] = fem
      ? [[0, 0.79], [0.06, 0.795], [0.125, 0.825], [0.158, 0.865], [0.163, 0.9], [0.156, 0.94], [0.146, 0.97], [0.15, 0.99], [0.142, 1.05], [0.15, 1.13], [0.172, 1.2], [0.176, 1.26], [0.17, 1.32], [0.155, 1.38], [0.11, 1.425], [0.06, 1.455], [0, 1.47]]
      : [[0, 0.79], [0.06, 0.795], [0.118, 0.825], [0.146, 0.865], [0.155, 0.9], [0.155, 0.94], [0.153, 0.97], [0.158, 0.99], [0.155, 1.04], [0.162, 1.12], [0.176, 1.2], [0.185, 1.27], [0.187, 1.33], [0.168, 1.39], [0.12, 1.43], [0.068, 1.46], [0, 1.473]];
    limb(trunk, 0, 0, wide, 0.74, this.torso, this.pelvis, 1.0, 0.06, (_x, y) => {
      if (y < 0.955) return pants;
      if (y < 0.985) return belt;
      if (y < 1.005) return dark(top, 0.86); // where the shirt is tucked in
      return top;
    }, [0.955, 0.985, 1.005]);
    if (!skirt) rigid(this.pelvis, new THREE.BoxGeometry(0.034, 0.026, 0.01), C(0xb8b2a2), 0, 0.05, 0.118); // buckle
    if (jacket) rigid(this.torso, new THREE.BoxGeometry(0.075, 0.37, 0.012), shirt, 0, 0.27, 0.13); // shirt in the opening
    if (skirt) rigid(this.pelvis, CH_SKIRT, pants, 0, -0.1, 0, build, 1, 0.85);

    // Legs: one surface from hip to ankle, bending at the knee (shade behind it, crease in front).
    for (const [hp, kn, sx] of [[this.hipL, this.kneeL, -1], [this.hipR, this.kneeR, 1]] as const) {
      const cx = sx * (fem ? 0.092 : 0.1);
      const k = fem ? 0.92 : 1;
      const leg: [number, number][] = skirt
        ? [[0, 0.06], [0.034, 0.065], [0.036, 0.1], [0.04, 0.2], [0.05, 0.3], [0.05, 0.36], [0.042, 0.45], [0.05, 0.55], [0.062, 0.68], [0.068, 0.8], [0.06, 0.9], [0, 0.92]]
        : [[0, 0.065], [0.052, 0.07], [0.056, 0.1], [0.052, 0.16], [0.054, 0.22], [0.06, 0.3], [0.061, 0.36], [0.056, 0.42], [0.055, 0.45], [0.058, 0.49], [0.068, 0.6], [0.075, 0.72], [0.08, 0.8], [0.082, 0.86], [0.075, 0.9], [0, 0.92]];
      limb(leg, cx, 0, k, 1, hp, kn, 0.45, 0.05, (x, y, z) => {
        if (skirt) return legCol;
        return z < -0.02 && Math.abs(y - 0.45) < 0.045 ? dark(pants, 0.82) : pants; // shade behind the knee
      });
      // Shoe: heel and rounded toe on a darker sole.
      rigid(kn, chSph(0.05, 14, 10), shoe, 0, -0.42, -0.005, 0.95, 0.7, 1.05);
      rigid(kn, chSph(0.05, 14, 10), shoe, 0, -0.43, 0.085, 0.95, 0.55, 1.25);
      rigid(kn, new THREE.BoxGeometry(0.088, 0.014, 0.2), sole, 0, -0.459, 0.04);
    }

    // Arms: one surface from shoulder to wrist, bending at the elbow; sleeve (rolled up, or the
    // jacket's down to a white cuff), skin below, a fold inside the elbow.
    for (const [sh, el, sx] of [[this.shoulderL, this.elbowL, -1], [this.shoulderR, this.elbowR, 1]] as const) {
      const cx = sx * 0.2 * wide;
      const k = fem ? 0.9 : 1;
      const arm: [number, number][] = [[0, 0.85], [0.03, 0.86], [0.032, 0.88], [0.036, 0.93], [0.045, 1.01], [0.047, 1.05], [0.044, 1.085], [0.049, 1.12], [0.054, 1.22], [0.057, 1.3], [0.055, 1.36], [0.045, 1.405], [0, 1.42]];
      limb(arm, cx, 0, k, k, sh, el, 1.085, 0.04, (_x, y) => {
        if (jacket) return y < 0.878 ? white : jacket;
        if (y < 1.03) return skin;
        if (y < 1.055) return dark(shirt, 0.85); // rolled-up cuff
        return shirt;
      }, jacket ? [0.878] : [1.03, 1.055]);
      // Hand: palm, fingers together, thumb.
      rigid(el, chSph(0.04, 12, 10), skin, 0, -0.255, 0.006, 0.78, 1, 0.48);
      rigid(el, chCap(0.018, 0.04), skin, 0, -0.3, 0.01, 1.6, 1, 0.7);
      rigid(el, chCap(0.013, 0.032), skin, -sx * 0.03, -0.245, 0.024, 1, 1, 1, 0.4, 0, -sx * 0.55);
    }

    // Collar, buttons, lapels.
    for (const sx of [-1, 1]) rigid(this.torso, new THREE.BoxGeometry(0.05, 0.026, 0.012), jacket ? white : dark(shirt, 1.12), sx * 0.034, 0.51, 0.092, 1, 1, 1, 0.45, 0, sx * -0.5);
    if (jacket) for (const sx of [-1, 1]) rigid(this.torso, new THREE.BoxGeometry(0.05, 0.17, 0.012), dark(jacket, 0.85), sx * 0.06, 0.4, 0.128, 1, 1, 1, 0, 0, sx * 0.35);
    if (!fem || jacket) for (let i = 0; i < 3; i++) rigid(this.torso, chSph(0.0065, 6, 4), dark(shirt, 0.6), 0, 0.42 - i * 0.09, 0.143 - i * 0.006);

    // Neck and head (face, ears, eyes, brows, nose, lips, hair).
    limb([[0.056, 1.42], [0.05, 1.48], [0.046, 1.55], [0, 1.58]], 0, -0.005, 1, 1, this.neck, this.torso, 1.475, 0.025, () => skin);
    rigid(this.neck, CH_HEAD_GEO, skin, 0, 0.17, 0, fem ? 0.9 : 0.94, 1, 0.98);
    for (const sx of [-1, 1]) {
      rigid(this.neck, chSph(0.024, 10, 8), skin, sx * 0.104, 0.17, -0.01, 0.45, 1, 0.75);
      rigid(this.neck, chSph(0.015, 10, 8), white, sx * 0.037, 0.19, 0.097, 1, 0.8, 0.45);
      rigid(this.neck, chSph(0.0095, 8, 6), iris, sx * 0.037, 0.19, 0.103, 1, 1, 0.45);
      rigid(this.neck, chSph(0.0026, 4, 3), white, sx * 0.037 + 0.0035, 0.194, 0.107);
      rigid(this.neck, new THREE.BoxGeometry(0.036, fem ? 0.006 : 0.008, 0.008), hair, sx * 0.038, 0.212, 0.1, 1, 1, 1, 0, 0, sx * (fem ? -0.18 : -0.08));
    }
    rigid(this.neck, chSph(0.016, 10, 8), dark(skin, 0.96), 0, 0.165, 0.103, 0.7, 1.1, 1);
    rigid(this.neck, chCap(fem ? 0.007 : 0.0055, 0.026), lips, 0, 0.128, 0.093, 1, 1, 0.8, 0, 0, Math.PI / 2);
    const style = (seed * 11 + 2) % 4;
    rigid(this.neck, CH_HAIR_GEO, hair, 0, 0.17, -0.004, fem ? 0.93 : 0.97, 1, 1.02);
    if (fem) {
      rigid(this.neck, CH_HAIR_BACK_BOB, hair, 0, 0.19, -0.012, 0.96, 1.05, 1);
      if (style === 0 || style === 2) rigid(this.neck, chCap(0.095, 0.16), hair, 0, 0.07, -0.06, 1.15, 1, 0.5);
      if (style === 1) rigid(this.neck, chSph(0.052), hair, 0, 0.27, -0.085);
      if (style === 3) rigid(this.neck, chCap(0.05, 0.12), hair, 0, 0.08, -0.1, 1, 1, 0.8, 0.25);
    } else {
      rigid(this.neck, CH_HAIR_BACK_SHORT, hair, 0, 0.192, -0.012, 1, 1, 1);
      if (style === 1) rigid(this.neck, chSph(0.05), hair, 0.02, 0.272, 0.045, 1.6, 0.65, 0.9);
      if (style === 2) for (let i = 0; i < 7; i++) {
        const ang = (i / 7) * Math.PI * 2;
        rigid(this.neck, chSph(0.036, 8, 6), hair, Math.cos(ang) * 0.07, 0.268, Math.sin(ang) * 0.055 - 0.015);
      }
      if (style === 3) rigid(this.neck, chSph(0.084, 18, 12), hair, 0, 0.118, 0.022, 0.9, 0.55, 0.9);
    }

    // ---- one skinned mesh: the whole person in a single draw call.
    const geo = mergeGeometries(parts, false);
    for (const g of parts) g.dispose();
    geo.computeBoundingSphere();
    this.ownGeos.push(geo);
    const body = new THREE.SkinnedMesh(geo, CH_MAT);
    body.userData.agentId = agentId;
    body.frustumCulled = false; // the pose moves it outside its rest bounds
    body.add(this.pelvis);
    this.root.add(body);
    body.bind(new THREE.Skeleton(bones));
    this.meshes.push(body);
    this.cup = new THREE.Mesh(cylGeo(0.035, 0.03, 0.09, 12), M.white);
    this.cup.position.set(0, -0.3, 0.05);
    this.cup.userData.agentId = agentId;
    this.cup.visible = false;
    this.elbowR.add(this.cup);
    this.shirt = new THREE.MeshStandardMaterial({color});
    this.ownMats.push(this.shirt);
  }

  dispose(): void {
    for (const m of this.ownMats) m.dispose();
    this.ownMats.length = 0;
    for (const g of this.ownGeos) g.dispose();
    this.ownGeos.length = 0;
  }

  /**
   * Eases joints toward a pose. `t` is time in seconds, `seated` lowers the pelvis on the chair.
   * `speed` is the walking speed (for leg swing), `phase` a per-agent offset so nobody moves in sync.
   */
  animate(pose: Pose, t: number, dt: number, phase: number, seated: boolean): void {
    const T: Record<string, number> = {
      pelvisY: seated ? 0.53 : 0.92, torsoX: 0, torsoY: 0, neckX: 0, neckY: 0, neckZ: 0,
      shLx: 0, shLz: -0.08, shRx: 0, shRz: 0.08, elLx: -0.14, elRx: -0.14,
      hipLx: seated ? -1.57 : 0, hipRx: seated ? -1.57 : 0, kneeLx: seated ? 1.57 : 0, kneeRx: seated ? 1.57 : 0,
    };
    const s = Math.sin;
    switch (pose) {
      case 'type': {
        // Hands on the keyboard, alternating key presses, glances at the screen, now and then the mouse.
        const mouse = s(t * 0.35 + phase) > 0.75;
        T.torsoX = 0.12; T.neckX = 0.08 + s(t * 0.7 + phase) * 0.03; T.neckY = s(t * 0.4 + phase) * 0.06;
        T.shLx = -0.55; T.shLz = 0.25; T.elLx = -1.05 + s(t * 17 + phase) * 0.07;
        T.shRx = mouse ? -0.45 : -0.55; T.shRz = mouse ? 0.05 : -0.25; T.elRx = -1.05 + (mouse ? s(t * 3) * 0.05 : s(t * 17 + phase + 1.7) * 0.07);
        break;
      }
      case 'think':
        // Pauses typing, hand on chin, looks at the screen, slight head tilt.
        T.torsoX = 0.05; T.neckX = 0.02; T.neckZ = 0.12 + s(t * 0.8 + phase) * 0.04; T.neckY = s(t * 0.5 + phase) * 0.05;
        T.shLx = -0.55; T.shLz = 0.25; T.elLx = -1.05;
        T.shRx = -1.25; T.shRz = -0.32; T.elRx = -2.15;
        break;
      case 'idle':
        // Waiting: relaxed, hands on the desk edge, looks around from time to time.
        T.torsoX = -0.04; T.neckY = s(t * 0.33 + phase) * 0.55 * Math.max(0, s(t * 0.11 + phase)); T.neckX = -0.05;
        T.shLx = -0.4; T.shLz = 0.2; T.elLx = -0.8; T.shRx = -0.4; T.shRz = -0.2; T.elRx = -0.8;
        T.torsoY = s(t * 0.17 + phase) * 0.08;
        break;
      case 'lean':
        // Leaning back in the chair, hands behind the head.
        T.torsoX = -0.28; T.neckX = -0.1;
        T.shLx = -2.6; T.shLz = 0.5; T.elLx = -2.0; T.shRx = -2.6; T.shRz = -0.5; T.elRx = -2.0;
        break;
      case 'cheer':
        // Short success gesture.
        T.torsoX = -0.05; T.neckX = -0.12;
        T.shLx = -2.7 + s(t * 9) * 0.15; T.shLz = -0.35; T.elLx = -0.3; T.shRx = -2.7 + s(t * 9 + 1) * 0.15; T.shRz = 0.35; T.elRx = -0.3;
        break;
      case 'slump':
        // Failure: head down, shoulders dropped.
        T.torsoX = 0.3; T.neckX = 0.45;
        T.shLx = -0.3; T.shLz = 0.1; T.elLx = -0.5; T.shRx = -0.3; T.shRz = -0.1; T.elRx = -0.5;
        break;
      case 'paused':
        // Switched off: arms crossed, leaning back, still.
        T.torsoX = -0.18; T.neckX = 0.2;
        T.shLx = -0.9; T.shLz = 0.75; T.elLx = -1.6; T.shRx = -0.9; T.shRz = -0.75; T.elRx = -1.6;
        break;
      case 'walk': {
        const w = s(t * 7.5 + phase);
        T.hipLx = w * 0.45; T.hipRx = -w * 0.45; T.kneeLx = Math.max(0, -w) * 0.7; T.kneeRx = Math.max(0, w) * 0.7;
        T.shLx = -w * 0.4; T.shRx = w * 0.4; T.elLx = -0.25; T.elRx = -0.25; T.torsoY = w * 0.05;
        T.pelvisY = 0.92 + Math.abs(s(t * 7.5 + phase)) * 0.02;
        break;
      }
      case 'drink': {
        // Holding a cup, sipping every few seconds.
        const sip = Math.max(0, s(t * 0.9 + phase)) ** 3;
        T.shRx = lerp(-0.5, -1.35, sip); T.shRz = lerp(-0.1, -0.25, sip); T.elRx = lerp(-1.2, -2.05, sip);
        T.neckX = lerp(0, -0.15, sip);
        break;
      }
      case 'stretch':
        T.shLx = -3.0; T.shLz = -0.2; T.elLx = -0.2; T.shRx = -3.0; T.shRz = 0.2; T.elRx = -0.2; T.torsoX = -0.12; T.neckX = -0.2;
        break;
      case 'stand':
        T.neckY = s(t * 0.4 + phase) * 0.3;
        break;
      case 'sleep':
        // Napping: seated, forearms folded, head resting on them; slow breathing.
        T.torsoX = seated ? 0.62 + s(t * 1.3) * 0.02 : 0.15; T.neckX = 0.35; T.neckZ = 0.25;
        T.shLx = -1.1; T.shLz = 0.55; T.elLx = -1.9; T.shRx = -1.1; T.shRz = -0.55; T.elRx = -1.9;
        break;
      case 'wave':
        // Hello: right arm up, hand waving.
        T.neckX = -0.05; T.neckY = 0.15;
        T.shRx = -2.9; T.shRz = 0.25 + s(t * 10) * 0.35; T.elRx = -0.35 + s(t * 10 + 0.6) * 0.25;
        T.shLx = seated ? -0.4 : 0; T.shLz = seated ? 0.2 : -0.08; T.elLx = seated ? -0.8 : 0;
        break;
      case 'dance': {
        // A small, friendly dance: sway, bounce, arms in rhythm.
        const b = s(t * 6 + phase);
        T.pelvisY = 0.9 + Math.abs(b) * 0.05; T.torsoY = s(t * 3 + phase) * 0.35; T.torsoX = -0.05; T.neckZ = b * 0.15;
        T.shLx = -1.2 + b * 0.6; T.shLz = -0.5; T.elLx = -1.2; T.shRx = -1.2 - b * 0.6; T.shRz = 0.5; T.elRx = -1.2;
        T.hipLx = b * 0.25; T.hipRx = -b * 0.25; T.kneeLx = Math.max(0, b) * 0.4; T.kneeRx = Math.max(0, -b) * 0.4;
        break;
      }
      case 'listen':
        // In a meeting: attentive, turning to whoever is talking now and then, hands on the table.
        T.torsoX = 0.06; T.neckY = s(t * 0.27 + phase) * 0.45; T.neckX = 0.02;
        T.shLx = -0.6; T.shLz = 0.25; T.elLx = -0.9; T.shRx = -0.6; T.shRz = -0.25; T.elRx = -0.9;
        break;
    }
    const k = 1 - Math.exp(-dt * 9);
    for (const key of Object.keys(T)) this.cur[key] = lerp(this.cur[key] ?? T[key], T[key], k);
    const c = this.cur;
    this.pelvis.position.y = c.pelvisY;
    // Alive between gestures: breathing, and a slow shift of weight when standing.
    const breath = Math.sin(t * 1.6 + phase);
    this.pelvis.rotation.z = seated || pose === 'walk' ? 0 : Math.sin(t * 0.55 + phase) * 0.018;
    this.torso.rotation.set(c.torsoX + breath * 0.012, c.torsoY, 0);
    this.torso.scale.set(1 + breath * 0.006, 1, 1 + breath * 0.012);
    this.neck.rotation.set(c.neckX, c.neckY, c.neckZ);
    this.shoulderL.rotation.set(c.shLx, 0, c.shLz);
    this.shoulderR.rotation.set(c.shRx, 0, c.shRz);
    this.elbowL.rotation.x = c.elLx;
    this.elbowR.rotation.x = c.elRx;
    this.hipL.rotation.x = c.hipLx;
    this.hipR.rotation.x = c.hipRx;
    this.kneeL.rotation.x = c.kneeLx;
    this.kneeR.rotation.x = c.kneeRx;
    this.cup.visible = pose === 'drink';
  }

  headWorld(out: THREE.Vector3): THREE.Vector3 {
    this.neck.getWorldPosition(out);
    out.y += 0.2;
    return out;
  }
}
