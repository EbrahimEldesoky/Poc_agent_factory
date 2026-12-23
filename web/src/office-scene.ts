// 3D office: room, furniture (after the reference picture), desks and procedural characters.
// Everything is built from primitives and canvas textures: no external asset, nothing to license.
import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type {Rect} from './office-nav.js';

const CASTER = new THREE.CylinderGeometry(0.028, 0.028, 0.03, 12);

// ---------------------------------------------------------------- materials and textures
function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat?: [number, number]): THREE.CanvasTexture {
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
function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  const k = `b${w}|${h}|${d}`;
  let g = geoCache.get(k);
  if (!g) geoCache.set(k, (g = new THREE.BoxGeometry(w, h, d)));
  return g;
}

const cylCache = new Map<string, THREE.BufferGeometry>();
function cylGeo(rt: number, rb: number, h: number, seg: number): THREE.BufferGeometry {
  const k = `c${rt}|${rb}|${h}|${seg}`;
  let g = cylCache.get(k);
  if (!g) cylCache.set(k, (g = new THREE.CylinderGeometry(rt, rb, h, seg)));
  return g;
}

function box(parent: THREE.Object3D, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function cyl(parent: THREE.Object3D, mat: THREE.Material, rt: number, rb: number, h: number, x: number, y: number, z: number, seg = 20, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(cylGeo(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function group(parent: THREE.Object3D, x = 0, y = 0, z = 0, ry = 0): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  parent.add(g);
  return g;
}

// ---------------------------------------------------------------- furniture
const roundCache = new Map<string, THREE.BufferGeometry>();
/** Box with softened edges (cushions, seat shells): reads far more real than a sharp box. */
function rbox(parent: THREE.Object3D, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, r = 0.03, shadow = true): THREE.Mesh {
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
export interface DeskSlot { x: number; z: number; chair: THREE.Vector3; aisleZ: number; }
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
    doorOut: THREE.Vector3; doorIn: THREE.Vector3; visitors: Spot[]};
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
  planters: [number, number][];
}

/** Local (x, z) in a group at (gx, gz) rotated by `rot` around Y, to world. */
function toWorld(gx: number, gz: number, rot: number, x: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(gx + x * Math.cos(rot) + z * Math.sin(rot), 0, gz - x * Math.sin(rot) + z * Math.cos(rot));
}

export function computeLayout(n: number): Layout {
  const cols = n <= 2 ? Math.max(n, 1) : n <= 6 ? 3 : n <= 12 ? 4 : 5;
  const rows = Math.max(1, Math.ceil(n / cols));
  const dx = 2.5;
  const dz = 2.7;
  const width = Math.max(20, 5 + cols * dx + 9.5);
  const depth = Math.max(12, 6.4 + rows * dz + 2.4);
  const bx = -width / 2;
  const bz = -depth / 2;
  const desks: DeskSlot[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x = bx + 5 + c * dx + dx / 2;
    const z = bz + 5.6 + r * dz;
    desks.push({x, z, chair: new THREE.Vector3(x, 0, z + 0.62), aisleZ: z + 1.35});
  }
  const meeting = {x: width / 2 - 5.4, z: depth / 2 - 2.9, rot: -0.15};
  // Four chairs (two per side, facing the table), then standing places around it.
  const seatLocal: [number, number, number, boolean][] = [
    [-0.8, 0.98, Math.PI, true], [0.8, 0.98, Math.PI, true], [-0.8, -0.98, 0, true], [0.8, -0.98, 0, true],
    [2.05, 0, -Math.PI / 2, false], [-2.05, 0, Math.PI / 2, false], [2.05, 0.7, -Math.PI / 2, false], [-2.05, 0.7, Math.PI / 2, false],
    [2.05, -0.7, -Math.PI / 2, false], [-2.05, -0.7, Math.PI / 2, false],
  ];
  const meetingSpots = seatLocal.map(([x, z, f, seated]) => ({pos: toWorld(meeting.x, meeting.z, meeting.rot, x, z), facing: f + meeting.rot, seated}));
  // Lounge in the back-left corner: sofa against the brick wall, two armchairs facing it.
  const sofa = {x: bx + 2.5, z: bz + 0.62};
  const sofaSpots: Spot[] = [
    {pos: new THREE.Vector3(sofa.x - 0.4, 0, sofa.z + 0.12), facing: 0, seated: true},
    {pos: new THREE.Vector3(sofa.x + 0.4, 0, sofa.z + 0.12), facing: 0, seated: true},
    {pos: new THREE.Vector3(sofa.x - 1.05, 0, sofa.z + 2.45), facing: Math.PI, seated: true},
    {pos: new THREE.Vector3(sofa.x + 1.05, 0, sofa.z + 2.45), facing: Math.PI, seated: true},
  ];
  // Two phone booths along the back wall, next to the lounge.
  // Standing inside, a little towards the door side: the way in stays clear of the fixed glass.
  const boothSpots: Spot[] = BOOTH_X.map((dx) => ({pos: new THREE.Vector3(bx + dx + BOOTH_STAND, 0, bz + 0.62), facing: 0, seated: false}));
  // Coffee bar (back-right): a high table to chat around.
  const barTable = {x: width / 2 - 4.2, z: bz + 3.0};
  const barSpots: Spot[] = [
    {pos: new THREE.Vector3(barTable.x - 0.72, 0, barTable.z), facing: Math.PI / 2, seated: false},
    {pos: new THREE.Vector3(barTable.x + 0.72, 0, barTable.z), facing: -Math.PI / 2, seated: false},
    {pos: new THREE.Vector3(barTable.x, 0, barTable.z + 0.72), facing: Math.PI, seated: false},
    {pos: new THREE.Vector3(barTable.x, 0, barTable.z - 0.72), facing: 0, seated: false},
  ];
  // Game corner in the open space, between Agent Father's office and the meeting table.
  const foos = {x: bx + width * 0.45, z: depth / 2 - 2.3};
  // Planter boxes along the back of the work tables.
  const planters: [number, number][] = [];
  if (desks.length) {
    const xs = desks.map((d) => d.x);
    const pz = Math.min(...desks.map((d) => d.z)) - 1.35;
    for (let x = Math.min(...xs) - 0.6; x <= Math.max(...xs) + 0.7; x += 1.25) planters.push([x, pz]);
  }
  // Lamps over each desk and over the lounge and the bar.
  const lamps: [number, number][] = desks.map((d) => [d.x, d.z - 0.1] as [number, number]);
  lamps.push([sofa.x, sofa.z + 1.1], [barTable.x, barTable.z], [bx + width * 0.45, depth / 2 - 2.3]);
  const fx0 = bx;
  const fx1 = bx + 4.8;
  const fz1 = depth / 2;
  const fz0 = fz1 - 4.4;
  const fdesk = new THREE.Vector3((fx0 + fx1) / 2 + 0.2, 0, (fz0 + fz1) / 2);
  const doorZ = fz0 + 0.85;
  // Visitors face him (towards -x): two chairs, then standing places behind them.
  const visitors: Spot[] = [
    {pos: new THREE.Vector3(fdesk.x + 1.05, 0, fdesk.z - 0.45), facing: -Math.PI / 2, seated: true},
    {pos: new THREE.Vector3(fdesk.x + 1.05, 0, fdesk.z + 0.45), facing: -Math.PI / 2, seated: true},
    {pos: new THREE.Vector3(fdesk.x + 1.75, 0, fdesk.z - 0.9), facing: -Math.PI / 2, seated: false},
    {pos: new THREE.Vector3(fdesk.x + 1.75, 0, fdesk.z + 0.9), facing: -Math.PI / 2, seated: false},
    {pos: new THREE.Vector3(fdesk.x + 1.75, 0, fdesk.z), facing: -Math.PI / 2, seated: false},
  ];
  const father = {x0: fx0, x1: fx1, z0: fz0, z1: fz1, desk: fdesk,
    chair: {pos: new THREE.Vector3(fdesk.x - 0.62, 0, fdesk.z), facing: Math.PI / 2, seated: true},
    doorOut: new THREE.Vector3(fx1 + 0.6, 0, doorZ), doorIn: new THREE.Vector3(fx1 - 0.6, 0, doorZ), visitors};
  return {
    width, depth, height: 3.6, desks, father,
    coffee: new THREE.Vector3(width / 2 - 2.4, 0, bz + 1.05),
    coffeeFacing: Math.PI,
    center: new THREE.Vector3(0, 0, 0),
    meeting, meetingSpots, sofa, sofaSpots, boothSpots, barSpots, barTable, lamps,
    foos, foosSpots: [
      {pos: new THREE.Vector3(foos.x, 0, foos.z - 0.62), facing: 0, seated: false},
      {pos: new THREE.Vector3(foos.x, 0, foos.z + 0.62), facing: Math.PI, seated: false},
    ],
    plants: [[bx + 0.55, bz + 4.1], [bx + 4.6, bz + 0.5], [width / 2 - 0.5, bz + 1.6], [meeting.x - 2.2, meeting.z + 1.4]],
    planters,
    board: {x: meeting.x + 2.55, z: meeting.z - 0.15},
    boardSpots: [{pos: new THREE.Vector3(meeting.x + 2.3, 0, meeting.z + 0.75), facing: -Math.PI / 2, seated: false}],
    wallScreen: new THREE.Vector3(bx + width * 0.5, 1.85, bz + 0.06),
  };
}

/** Builds the room and the fixed furniture. Desks are added per agent with addDesk(). */
/** fatherOffice: Agent Father's glass office (only on the first floor; upper floors have an open corner). */
export function buildRoom(scene: THREE.Object3D, M: Materials, L: Layout, fatherOffice = true): THREE.Group {
  // An American-style coworking loft: exposed brick, herringbone wood floor, black steel factory
  // windows, a lounge, phone booths, a coffee bar, shared wooden tables, industrial lamps.
  const room = group(scene);
  const W = L.width;
  const D = L.depth;
  const H = L.height;
  const bx = -W / 2;
  const bz = -D / 2;

  const disposables: {dispose(): void}[] = [];
  room.userData.disposables = disposables;
  const own = <T extends {dispose(): void}>(x: T): T => { disposables.push(x); return x; };

  const floor = new THREE.Mesh(own(new THREE.PlaneGeometry(W, D)), M.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  room.add(floor);
  const back = new THREE.Mesh(own(new THREE.PlaneGeometry(W, H)), M.brick);
  back.position.set(0, H / 2, bz);
  back.receiveShadow = true;
  room.add(back);
  const left = new THREE.Mesh(own(new THREE.PlaneGeometry(D, H)), M.wall);
  left.position.set(bx, H / 2, 0);
  left.rotation.y = Math.PI / 2;
  left.receiveShadow = true;
  room.add(left);
  box(room, M.steel, W, 0.1, 0.02, 0, 0.05, bz + 0.01, false); // skirting
  box(room, M.steel, 0.02, 0.1, D, bx + 0.01, 0.05, 0, false);
  box(room, M.steel, 0.25, H, 0.25, bx + 0.12, H / 2, bz + 0.12); // steel column in the corner

  // Big black steel factory windows (left wall, and one on the brick wall between the screen and the bar).
  for (const z of [bz + 2.3, bz + D * 0.42]) factoryWindow(room, M, bx + 0.04, z, Math.PI / 2);
  factoryWindow(room, M, bx + W * 0.66, bz + 0.04, 0);

  // Lounge (simple sofa until the real one loads), with a rug.
  const sofa = group(room, L.sofa.x, 0, L.sofa.z);
  sofa.userData.replaceable = 'sofa';
  box(sofa, M.leather, 1.8, 0.42, 0.8, 0, 0.21, 0);
  box(sofa, M.leather, 1.8, 0.5, 0.18, 0, 0.6, -0.31);
  rug(room, L.sofa.x, L.sofa.z + 1.35, 3.4, 3.0, 0x3b4a5a);

  // Phone booths: dark frame, glass front, warm light inside.
  for (const sp of L.boothSpots) phoneBooth(room, M, sp.pos.x - BOOTH_STAND, sp.pos.z);

  // Coffee bar: dark counter along the brick wall, espresso machine, high table (real one loads later).
  const k = group(room, W / 2 - 2.9, 0, bz + 0.36);
  box(k, M.steel, 5.0, 0.9, 0.66, 0, 0.45, 0);
  box(k, M.wood, 5.1, 0.05, 0.72, 0, 0.92, 0);
  box(k, M.metal, 0.5, 0.02, 0.36, -1.4, 0.95, 0);
  box(k, M.wood, 2.6, 0.04, 0.28, 0.6, 1.75, -0.18); // open shelf
  for (let i = 0; i < 6; i++) cyl(k, M.white, 0.04, 0.035, 0.1, -0.4 + i * 0.22, 1.82, -0.18, 12);
  // Two-group espresso machine in polished steel: group heads with portafilters, drip tray, a cup
  // brewing, pressure gauge, steam wand, cups warming on top (its steam comes from office-atmo.ts).
  const cm = group(room, L.coffee.x, 0.94, bz + 0.36);
  rbox(cm, CHROME, 0.66, 0.42, 0.44, 0, 0.25, 0, 0.04);
  rbox(cm, M.black, 0.6, 0.12, 0.02, 0, 0.36, 0.215, 0.01, false); // front panel
  box(cm, M.black, 0.04, 0.04, 0.36, -0.29, 0.02, 0.02, false); // feet
  box(cm, M.black, 0.04, 0.04, 0.36, 0.29, 0.02, 0.02, false);
  rbox(cm, M.steel, 0.56, 0.03, 0.16, 0, 0.055, 0.28, 0.01, false); // drip tray
  for (const gx of [-0.15, 0.15]) {
    cyl(cm, CHROME, 0.045, 0.05, 0.08, gx, 0.2, 0.25, 16, false); // group head
    const handle = cyl(cm, M.black, 0.014, 0.018, 0.16, gx, 0.155, 0.34, 8, false); // portafilter handle
    handle.rotation.x = Math.PI / 2 - 0.25;
  }
  const cup = group(cm, -0.15, 0.07, 0.26);
  cyl(cup, M.white, 0.03, 0.024, 0.055, 0, 0.0275, 0, 12, false);
  cyl(cup, COFFEE, 0.027, 0.027, 0.003, 0, 0.05, 0, 12, false);
  const gauge = cyl(cm, CHROME, 0.045, 0.045, 0.02, 0, 0.36, 0.225, 16, false);
  gauge.rotation.x = Math.PI / 2;
  const face = cyl(cm, M.white, 0.036, 0.036, 0.004, 0, 0.36, 0.236, 16, false);
  face.rotation.x = Math.PI / 2;
  const wand = cyl(cm, CHROME, 0.008, 0.008, 0.2, 0.3, 0.17, 0.25, 8, false);
  wand.rotation.z = 0.25;
  for (const cx of [-0.18, -0.06, 0.06]) cyl(cm, M.white, 0.03, 0.024, 0.055, cx, 0.488, -0.05, 12, false);
  box(cm, ESPRESSO_LED, 0.03, 0.03, 0.01, 0.24, 0.36, 0.227, false);
  const ht = group(room, L.barTable.x, 0, L.barTable.z);
  ht.userData.replaceable = 'hightable';
  cyl(ht, M.wood, 0.55, 0.55, 0.05, 0, 1.0, 0, 32);
  cyl(ht, M.steel, 0.05, 0.05, 1.0, 0, 0.5, 0);
  cyl(ht, M.steel, 0.3, 0.3, 0.03, 0, 0.015, 0);

  // Meeting table with chairs (front right) and its whiteboard.
  const mt = group(room, L.meeting.x, 0, L.meeting.z, L.meeting.rot);
  deskTable(mt, M, 3.2, 1.3, M.wood, M.steel);
  box(mt, M.white, 0.24, 0.02, 0.17, -0.6, 0.77, 0.1, false);
  box(mt, M.black, 0.12, 0.02, 0.2, 0.2, 0.77, -0.2, false);
  officeChair(mt, M, -0.8, 1.0, 0);
  officeChair(mt, M, 0.8, 1.0, 0);
  officeChair(mt, M, -0.8, -1.0, Math.PI);
  officeChair(mt, M, 0.8, -1.0, Math.PI);
  const board = group(room, L.board.x, 0, L.board.z, -Math.PI / 2);
  board.userData.replaceable = 'board';
  box(board, M.white, 1.6, 1.0, 0.04, 0, 1.4, 0);
  box(board, M.steel, 0.04, 1.9, 0.04, -0.82, 0.95, 0);
  box(board, M.steel, 0.04, 1.9, 0.04, 0.82, 0.95, 0);

  if (fatherOffice) buildFatherOffice(room, M, L);
  else openCorner(room, M, L);
  room.userData.fatherOffice = fatherOffice;

  // Live dashboard on the brick wall (drawn by the page with real numbers) and a neon sign above it.
  const dash = document.createElement('canvas');
  dash.width = 1024;
  dash.height = 576;
  const dashTex = own(new THREE.CanvasTexture(dash));
  dashTex.colorSpace = THREE.SRGBColorSpace;
  box(room, M.steel, 2.56, 1.48, 0.05, L.wallScreen.x, L.wallScreen.y, bz + 0.03, false);
  const screenMat = own(new THREE.MeshBasicMaterial({map: dashTex, toneMapped: false}));
  const screen = new THREE.Mesh(own(new THREE.PlaneGeometry(2.45, 1.38)), screenMat);
  screen.position.copy(L.wallScreen);
  room.add(screen);
  room.userData.dashboard = {canvas: dash, tex: dashTex};
  // Neon sign: glowing pink tubes with a hot white core, on a dark acrylic plate.
  const neon = own(canvasTexture(1024, 220, (g) => {
    g.clearRect(0, 0, 1024, 220);
    g.font = '600 112px "Avenir Next", "Futura", "Segoe UI", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.shadowColor = 'rgba(255,40,150,0.9)';
    g.shadowBlur = 38;
    g.strokeStyle = '#ff3d9a';
    g.lineWidth = 12;
    g.strokeText('AGENT FACTORY', 512, 112);
    g.shadowBlur = 12;
    g.lineWidth = 7;
    g.strokeStyle = '#ff7cc0';
    g.strokeText('AGENT FACTORY', 512, 112);
    g.shadowBlur = 0;
    g.lineWidth = 2.5;
    g.strokeStyle = '#fff2fa';
    g.strokeText('AGENT FACTORY', 512, 112);
  }));
  const plateMat = own(new THREE.MeshStandardMaterial({color: 0x0d0e12, roughness: 0.15, metalness: 0.2, transparent: true, opacity: 0.55}));
  const plate = new THREE.Mesh(own(new THREE.BoxGeometry(3.05, 0.5, 0.02)), plateMat);
  plate.position.set(L.wallScreen.x, 3.02, bz + 0.025);
  room.add(plate);
  const signMat = own(new THREE.MeshBasicMaterial({map: neon, transparent: true, toneMapped: false, depthWrite: false}));
  const sign = new THREE.Mesh(own(new THREE.PlaneGeometry(3.0, 0.645)), signMat);
  sign.position.set(L.wallScreen.x, 3.02, bz + 0.05);
  sign.renderOrder = 2;
  room.add(sign);

  // Industrial lamps.
  const shadeGeo = own(new THREE.ConeGeometry(0.24, 0.28, 20, 1, true));
  for (const [x, z] of L.lamps) {
    const cord = cyl(room, M.black, 0.01, 0.01, 1.2, x, H - 0.6, z, 6, false);
    cord.userData.replaceable = 'lamp';
    const shade = new THREE.Mesh(shadeGeo, M.steel);
    shade.position.set(x, H - 1.3, z);
    shade.userData.replaceable = 'lamp';
    room.add(shade);
  }
  room.userData.lamps = L.lamps;
  room.userData.plants = L.plants;
  buildFoosball(room, M, L);
  return room;
}

/** A foosball table: green field, eight rods with red and blue players, a ball. */
function buildFoosball(room: THREE.Object3D, M: Materials, L: Layout): void {
  const disposables = (room.userData.disposables as {dispose(): void}[] | undefined) ?? [];
  const g = group(room, L.foos.x, 0, L.foos.z);
  const body = new THREE.MeshStandardMaterial({color: 0x2b2f36, roughness: 0.5});
  box(g, body, 1.25, 0.22, 0.72, 0, 0.69, 0);
  const fieldGeo = new THREE.PlaneGeometry(1.15, 0.62);
  const fieldMat = new THREE.MeshStandardMaterial({color: 0x2f8f46, roughness: 0.8});
  const field = new THREE.Mesh(fieldGeo, fieldMat);
  field.rotation.x = -Math.PI / 2;
  field.position.set(0, 0.75, 0);
  g.add(field);
  box(g, M.white, 0.01, 0.002, 0.62, 0, 0.752, 0, false);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, body, 0.07, 0.6, 0.07, sx * 0.55, 0.3, sz * 0.3);
  const red = new THREE.MeshStandardMaterial({color: 0xc0392b, roughness: 0.5});
  const blue = new THREE.MeshStandardMaterial({color: 0x2c5aa0, roughness: 0.5});
  const rods: THREE.Group[] = [];
  const counts = [1, 2, 5, 3, 3, 5, 2, 1];
  const barGeo = cylGeo(0.008, 0.008, 1.0, 8);
  const handleGeo = cylGeo(0.02, 0.02, 0.12, 10);
  const playerGeo = boxGeo(0.025, 0.09, 0.035);
  counts.forEach((n, i) => {
    const rod = new THREE.Group();
    rod.position.set(-0.5 + (i * 1.0) / 7, 0.82, 0);
    g.add(rod);
    const bar = new THREE.Mesh(barGeo, M.metal);
    bar.rotation.x = Math.PI / 2;
    rod.add(bar);
    const handle = new THREE.Mesh(handleGeo, M.black);
    handle.rotation.x = Math.PI / 2;
    handle.position.z = i % 2 ? 0.52 : -0.52;
    rod.add(handle);
    for (let k = 0; k < n; k++) {
      const p = new THREE.Mesh(playerGeo, i % 2 ? blue : red);
      p.position.set(0, -0.04, -0.26 + ((k + 0.5) * 0.52) / n);
      rod.add(p);
    }
    rods.push(rod);
  });
  const ballGeo = new THREE.SphereGeometry(0.017, 12, 10);
  const ball = new THREE.Mesh(ballGeo, M.white);
  ball.position.set(0, 0.77, 0);
  g.add(ball);
  disposables.push(body, fieldGeo, fieldMat, red, blue, ballGeo);
  room.userData.foosball = {rods, ball};
}

/** Width of the fixed glass on a phone booth's front (the rest is the open door). */
const BOOTH_GLASS_W = 0.5;
/** Phone booths along the back wall (from the left wall), and where a caller stands from the centre. */
const BOOTH_X = [5.6, 6.85];
const BOOTH_STAND = 0.2;

/** Bar stools around the high table (offsets from its centre). */
export const BAR_STOOLS: [number, number][] = [[-0.62, -0.45], [0.62, 0.45], [0.55, -0.55]];

/** Floor footprints of everything people must walk around (mirrors buildRoom and the real furniture). */
export function obstacles(L: Layout, fatherOffice = true): Rect[] {
  const W = L.width;
  const D = L.depth;
  const bz = -D / 2;
  const bx = -W / 2;
  const f = L.father;
  const door0 = f.doorIn.z - 0.5;
  const door1 = door0 + 1.0;
  const out: Rect[] = [];
  for (const d of L.desks) {
    out.push({x: d.x, z: d.z, w: 2.3, d: 0.8});
    out.push({x: d.chair.x, z: d.chair.z, w: 0.55, d: 0.55}); // its chair (only its owner sits in it)
  }
  if (fatherOffice) out.push({x: f.chair.pos.x, z: f.chair.pos.z, w: 0.55, d: 0.55});
  for (const v of f.visitors.slice(0, 2)) out.push({x: v.pos.x, z: v.pos.z, w: 0.55, d: 0.55});
  for (const [dx, dz] of BAR_STOOLS) out.push({x: L.barTable.x + dx, z: L.barTable.z + dz, w: 0.45, d: 0.45});
  if (fatherOffice) {
    out.push({x: f.desk.x, z: f.desk.z, w: 1.8, d: 0.85, rot: -Math.PI / 2});
    out.push({x: (f.x0 + f.x1) / 2, z: f.z0, w: f.x1 - f.x0, d: 0.06});
    out.push({x: f.x1, z: (f.z0 + door0) / 2, w: 0.06, d: door0 - f.z0});
    out.push({x: f.x1, z: (door1 + f.z1) / 2, w: 0.06, d: f.z1 - door1});
  }
  out.push({x: L.sofa.x, z: L.sofa.z + 0.1, w: 1.81, d: 0.82});
  for (const sp of L.sofaSpots.slice(2)) out.push({x: sp.pos.x, z: sp.pos.z + 0.05, w: 0.85, d: 0.77});
  out.push({x: L.sofa.x, z: L.sofa.z + 1.3, w: 1.2, d: 0.6});
  for (const spot of L.boothSpots) {
    const sp = {pos: spot.pos.clone().setX(spot.pos.x - BOOTH_STAND)}; // the booth itself
    out.push({x: sp.pos.x - 0.52, z: sp.pos.z, w: 0.08, d: 1.0});
    out.push({x: sp.pos.x + 0.52, z: sp.pos.z, w: 0.08, d: 1.0});
    // The fixed front glass (left part) and the open door standing out from the right side.
    out.push({x: sp.pos.x - 0.525 + BOOTH_GLASS_W / 2, z: sp.pos.z + 0.5, w: BOOTH_GLASS_W, d: 0.04});
    out.push({x: sp.pos.x + 0.52, z: sp.pos.z + 0.5 + 0.27, w: 0.04, d: 0.52});
  }
  out.push({x: bx + 7.9, z: bz + 0.3, w: 0.6, d: 0.5});
  out.push({x: W / 2 - 2.9, z: bz + 0.36, w: 5.1, d: 0.72});
  out.push({x: L.barTable.x, z: L.barTable.z, w: 1.2, d: 1.2});
  out.push({x: W / 2 - 0.65, z: bz + 3.9, w: 1.95, d: 0.97, rot: -Math.PI / 2});
  out.push({x: L.meeting.x, z: L.meeting.z, w: 3.2, d: 1.3, rot: L.meeting.rot});
  for (const sp of L.meetingSpots.slice(0, 4)) out.push({x: sp.pos.x, z: sp.pos.z, w: 0.5, d: 0.5, rot: L.meeting.rot});
  out.push({x: L.board.x, z: L.board.z, w: 1.05, d: 0.6, rot: -Math.PI / 2});
  out.push({x: L.foos.x, z: L.foos.z, w: 1.3, d: 0.75});
  for (const [x, z] of L.plants) out.push({x, z, w: 0.9, d: 0.9});
  out.push({x: f.x0 + 0.5, z: f.z1 - 0.5, w: 0.9, d: 0.9});
  for (const [x, z] of L.planters) out.push({x, z, w: 1.1, d: 0.5});
  return out;
}

/** Black steel factory window: 3 x 4 panes from knee height almost to the ceiling. */
function factoryWindow(room: THREE.Object3D, M: Materials, x: number, z: number, ry: number): void {
  const g = group(room, x, 0, z, ry);
  const w = 2.1;
  const h = 2.5;
  const y0 = 0.75;
  // The glass shows the city outside (office-atmo.ts gives it its material).
  const glassGeo = new THREE.PlaneGeometry(w, h);
  (room.userData.disposables as {dispose(): void}[] | undefined)?.push(glassGeo);
  const glass = new THREE.Mesh(glassGeo, M.glass);
  glass.position.set(0, y0 + h / 2, 0.012);
  glass.userData.windowGlass = true;
  g.add(glass);
  ((room.userData.windows ??= []) as unknown[]).push({x, z, ry, w, y0, h});
  box(g, M.steel, w + 0.14, 0.06, 0.16, 0, y0 - 0.03, 0.08); // sill
  for (let c = 0; c <= 3; c++) box(g, M.steel, 0.05, h, 0.06, -w / 2 + (c * w) / 3, y0 + h / 2, 0.03, false);
  for (let r = 0; r <= 4; r++) box(g, M.steel, w, 0.05, 0.06, 0, y0 + (r * h) / 4, 0.03, false);
}

function phoneBooth(room: THREE.Object3D, M: Materials, x: number, z: number): void {
  const g = group(room, x, 0, z);
  const w = 1.05;
  const d = 1.0;
  const h = 2.25;
  box(g, M.steel, w, 0.08, d, 0, h, 0);
  box(g, M.steel, 0.06, h, d, -w / 2, h / 2, 0);
  box(g, M.steel, 0.06, h, d, w / 2, h / 2, 0);
  box(g, BOOTH_WALL, w - 0.1, h - 0.1, 0.04, 0, h / 2, -d / 2 + 0.03);
  // Front: a fixed glass pane on the left, a glass door standing open on the right (the way in).
  const fixedW = BOOTH_GLASS_W;
  const front = new THREE.Mesh(boxGeo(fixedW, h - 0.1, 0.005), BOOTH_GLASS);
  front.position.set(-w / 2 + fixedW / 2, h / 2, d / 2);
  front.renderOrder = 2;
  g.add(front);
  const door = new THREE.Mesh(boxGeo(w - fixedW - 0.06, h - 0.1, 0.005), BOOTH_GLASS);
  door.position.set(w / 2 - 0.03, h / 2, d / 2 + (w - fixedW) / 2);
  door.rotation.y = Math.PI / 2; // swung open, flat against the booth's side
  door.renderOrder = 2;
  g.add(door);
  box(g, M.steel, 0.03, h - 0.1, 0.03, -w / 2 + fixedW, h / 2, d / 2, false);
  box(g, M.wood, w - 0.14, 0.04, 0.3, 0, 1.05, -d / 2 + 0.2, false); // small shelf
}

function rug(room: THREE.Object3D, x: number, z: number, w: number, d: number, color: number): void {
  const geo = new THREE.PlaneGeometry(w, d);
  const mat = new THREE.MeshStandardMaterial({color, roughness: 1});
  (room.userData.disposables as {dispose(): void}[] | undefined)?.push(geo, mat);
  const r = new THREE.Mesh(geo, mat);
  r.rotation.x = -Math.PI / 2;
  r.position.set(x, 0.006, z);
  r.receiveShadow = true;
  room.add(r);
}

/** Upper floors: where Agent Father has his office downstairs, an open corner (rug and two chairs). */
function openCorner(room: THREE.Object3D, M: Materials, L: Layout): void {
  const f = L.father;
  officeChair(room, M, f.visitors[0].pos.x, f.visitors[0].pos.z, Math.PI / 2);
  officeChair(room, M, f.visitors[1].pos.x, f.visitors[1].pos.z, Math.PI / 2);
  rug(room, f.desk.x + 0.6, f.desk.z, 2.6, 2.4, 0x6f7f74);
}

/** Agent Father's office: glass partitions with metal posts, a door, a sign, visitor chairs. */
function buildFatherOffice(room: THREE.Object3D, M: Materials, L: Layout): void {
  const disposables = (room.userData.disposables as {dispose(): void}[] | undefined) ?? [];
  const f = L.father;
  const H = 2.5;
  const glass = new THREE.MeshStandardMaterial({color: 0xdfeefa, transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.1,
    depthWrite: false, side: THREE.DoubleSide});
  disposables.push(glass);
  const post = (x: number, z: number) => box(room, M.black, 0.05, H, 0.05, x, H / 2, z);
  const pane = (x: number, z: number, w: number, alongX: boolean) => {
    const pg = new THREE.PlaneGeometry(w, H - 0.06);
    disposables.push(pg);
    const m = new THREE.Mesh(pg, glass);
    m.position.set(x, H / 2, z);
    if (!alongX) m.rotation.y = Math.PI / 2;
    m.renderOrder = 2;
    room.add(m);
  };
  // Front wall (along x at z0) and side wall (along z at x1) with a door opening.
  const door0 = f.doorIn.z - 0.5;
  const door1 = door0 + 1.0;
  pane((f.x0 + f.x1) / 2, f.z0, f.x1 - f.x0, true);
  pane(f.x1, (door1 + f.z1) / 2, f.z1 - door1, false);
  pane(f.x1, (f.z0 + door0) / 2, door0 - f.z0, false);
  for (let x = f.x0; x <= f.x1 + 0.01; x += (f.x1 - f.x0) / 4) post(x, f.z0);
  for (const z of [door0, door1, (door1 + f.z1) / 2, f.z1 - 0.03]) post(f.x1, z);
  box(room, M.black, f.x1 - f.x0, 0.05, 0.06, (f.x0 + f.x1) / 2, H, f.z0, false);
  box(room, M.black, 0.06, 0.05, f.z1 - f.z0, f.x1, H, (f.z0 + f.z1) / 2, false);
  box(room, M.black, 0.06, 0.05, door1 - door0, f.x1, 2.1, (door0 + door1) / 2, false); // door header
  // Sign on the glass, readable from the open space.
  const sign = canvasTexture(512, 96, (g) => {
    g.fillStyle = 'rgba(20,24,32,0.85)';
    g.fillRect(0, 0, 512, 96);
    g.fillStyle = '#e9c46a';
    g.font = '600 46px -apple-system, Segoe UI, sans-serif';
    g.textAlign = 'center';
    g.fillText('AGENT FATHER', 256, 64);
  });
  const signGeo = new THREE.PlaneGeometry(1.5, 0.28);
  const signMat = new THREE.MeshBasicMaterial({map: sign, transparent: true, toneMapped: false});
  disposables.push(sign, signGeo, signMat);
  const signMesh = new THREE.Mesh(signGeo, signMat);
  signMesh.position.set(f.x1 + 0.03, 2.28, (door1 + f.z1) / 2);
  signMesh.rotation.y = Math.PI / 2;
  room.add(signMesh);
  const signFront = signMesh.clone();
  signFront.position.set((f.x0 + f.x1) / 2, 2.28, f.z0 - 0.03);
  signFront.rotation.y = Math.PI;
  room.add(signFront);
  // Two visitor chairs facing his desk, a rug.
  // Visitor chairs, turned towards him (the backrest on the door side).
  officeChair(room, M, f.visitors[0].pos.x, f.visitors[0].pos.z, Math.PI / 2);
  officeChair(room, M, f.visitors[1].pos.x, f.visitors[1].pos.z, Math.PI / 2);
  rug(room, f.desk.x + 0.1, f.desk.z, 3.2, 2.6, 0x8a6f5a);
  room.userData.fatherPlant = [f.x0 + 0.5, f.z1 - 0.5];
}

// ---------------------------------------------------------------- desks and screens
const CHROME = new THREE.MeshStandardMaterial({color: 0xd9dde2, roughness: 0.12, metalness: 1});
const ESPRESSO_LED = new THREE.MeshStandardMaterial({color: 0xff9b3d, emissive: 0xff9b3d, emissiveIntensity: 1.5});
const BOOTH_WALL = new THREE.MeshStandardMaterial({color: 0x3e6b5a, roughness: 0.9});
const BOOTH_GLASS = new THREE.MeshStandardMaterial({color: 0xdfeefa, transparent: true, opacity: 0.2, roughness: 0.05, depthWrite: false});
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

export function addDesk(parent: THREE.Object3D, M: Materials, slot: DeskSlot, agentId: string,
  opts: {rot?: number; width?: number; executive?: boolean; bench?: boolean} = {}): DeskParts {
  const g = group(parent, slot.x, 0, slot.z, opts.rot ?? 0);
  const wood = opts.executive || opts.bench;
  deskTable(g, M, opts.width ?? 1.45, opts.executive ? 0.85 : opts.bench ? 0.8 : 0.72, wood ? M.wood : M.whiteSpeckle, wood ? M.steel : M.metal);
  // Monitor (facing the chair, +z): slim bezel, rear housing, arm on an oval foot.
  rbox(g, M.steel, 0.26, 0.015, 0.18, 0, 0.768, -0.2, 0.006, false);
  rbox(g, M.steel, 0.045, 0.32, 0.03, 0, 0.92, -0.235, 0.01);
  rbox(g, M.black, 0.67, 0.405, 0.022, 0, 1.13, -0.2, 0.008);
  rbox(g, M.black, 0.42, 0.26, 0.05, 0, 1.12, -0.225, 0.02);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 300;
  const screenTex = new THREE.CanvasTexture(canvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  screenTex.anisotropy = 4;
  const screenGeo = new THREE.PlaneGeometry(0.62, 0.363);
  const screenMat = new THREE.MeshBasicMaterial({map: screenTex, toneMapped: false});
  const screen = new THREE.Mesh(screenGeo, screenMat);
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

/** A small professional-looking person, animated procedurally (no rig file needed). */
const CH_PANTS = new THREE.MeshStandardMaterial({color: 0x2c3340, roughness: 0.8});
const CH_SHOE = new THREE.MeshStandardMaterial({color: 0x15171a, roughness: 0.5});
const CH_COLLAR = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.6});
const CH_EYE = new THREE.MeshStandardMaterial({color: 0x1b1b1b, roughness: 0.3});
const CH_CAP_CACHE = new Map<string, THREE.BufferGeometry>();
const chCap = (r: number, l: number) => {
  const k = `${r}|${l}`;
  let g = CH_CAP_CACHE.get(k);
  if (!g) CH_CAP_CACHE.set(k, (g = new THREE.CapsuleGeometry(r, l, 6, 12)));
  return g;
};
const CH_HEAD_GEO = new THREE.SphereGeometry(0.115, 16, 14);
const CH_HAIR_GEO = new THREE.SphereGeometry(0.122, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
const CH_EYE_GEO = new THREE.SphereGeometry(0.013, 8, 8);
const CH_HAND_GEO = new THREE.SphereGeometry(0.048, 8, 8);

export class Character {
  root = new THREE.Group();
  private pelvis = new THREE.Group();
  private torso = new THREE.Group();
  private neck = new THREE.Group();
  private shoulderL = new THREE.Group();
  private shoulderR = new THREE.Group();
  private elbowL = new THREE.Group();
  private elbowR = new THREE.Group();
  private hipL = new THREE.Group();
  private hipR = new THREE.Group();
  private kneeL = new THREE.Group();
  private kneeR = new THREE.Group();
  private cup: THREE.Mesh;
  private ownMats: THREE.Material[] = [];
  shirt: THREE.MeshStandardMaterial;
  meshes: THREE.Mesh[] = [];
  /** Current angles, eased toward the pose targets every frame. */
  private cur: Record<string, number> = {};

  constructor(M: Materials, color: string, seed: number, agentId: string) {
    const skin = new THREE.MeshStandardMaterial({color: M.skinTones[seed % M.skinTones.length], roughness: 0.65});
    const hair = new THREE.MeshStandardMaterial({color: M.hairTones[(seed * 7 + 3) % M.hairTones.length], roughness: 0.8});
    this.shirt = new THREE.MeshStandardMaterial({color, roughness: 0.75});
    this.ownMats.push(skin, hair, this.shirt);
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.userData.agentId = agentId;
      parent.add(m);
      this.meshes.push(m);
      return m;
    };

    this.root.add(this.pelvis);
    this.pelvis.position.y = 0.92;
    add(this.pelvis, chCap(0.15, 0.08), CH_PANTS, 0, 0, 0).scale.set(1.15, 1, 0.85);
    // Torso pivots at the waist.
    this.pelvis.add(this.torso);
    add(this.torso, chCap(0.17, 0.3), this.shirt, 0, 0.27, 0).scale.set(1.12, 1, 0.78);
    add(this.torso, boxGeo(0.16, 0.05, 0.02), CH_COLLAR, 0, 0.5, 0.115);
    this.torso.add(this.neck);
    this.neck.position.y = 0.55;
    add(this.neck, cylGeo(0.05, 0.055, 0.08, 10), skin, 0, 0.03, 0);
    add(this.neck, CH_HEAD_GEO, skin, 0, 0.17, 0).scale.set(0.95, 1.08, 1);
    const hairCap = add(this.neck, CH_HAIR_GEO, hair, 0, 0.19, -0.01);
    hairCap.rotation.x = -0.25;
    add(this.neck, CH_EYE_GEO, CH_EYE, -0.04, 0.19, 0.105);
    add(this.neck, CH_EYE_GEO, CH_EYE, 0.04, 0.19, 0.105);
    // Arms.
    for (const [sh, el, sx] of [[this.shoulderL, this.elbowL, -1], [this.shoulderR, this.elbowR, 1]] as const) {
      this.torso.add(sh);
      sh.position.set(sx * 0.23, 0.46, 0);
      add(sh, chCap(0.055, 0.2), this.shirt, 0, -0.14, 0);
      sh.add(el);
      el.position.y = -0.29;
      add(el, chCap(0.045, 0.18), skin, 0, -0.12, 0);
      add(el, CH_HAND_GEO, skin, 0, -0.26, 0.01);
    }
    // Legs.
    for (const [hp, kn, sx] of [[this.hipL, this.kneeL, -1], [this.hipR, this.kneeR, 1]] as const) {
      this.pelvis.add(hp);
      hp.position.set(sx * 0.1, -0.04, 0);
      add(hp, chCap(0.07, 0.3), CH_PANTS, 0, -0.21, 0);
      hp.add(kn);
      kn.position.y = -0.43;
      add(kn, chCap(0.06, 0.3), CH_PANTS, 0, -0.2, 0);
      add(kn, boxGeo(0.1, 0.06, 0.22), CH_SHOE, 0, -0.42, 0.05);
    }
    this.cup = add(this.elbowR, cylGeo(0.035, 0.03, 0.09, 12), M.white, 0, -0.3, 0.05);
    this.cup.visible = false;
  }

  dispose(): void {
    for (const m of this.ownMats) m.dispose();
    this.ownMats.length = 0;
  }

  /**
   * Eases joints toward a pose. `t` is time in seconds, `seated` lowers the pelvis on the chair.
   * `speed` is the walking speed (for leg swing), `phase` a per-agent offset so nobody moves in sync.
   */
  animate(pose: Pose, t: number, dt: number, phase: number, seated: boolean): void {
    const T: Record<string, number> = {
      pelvisY: seated ? 0.53 : 0.92, torsoX: 0, torsoY: 0, neckX: 0, neckY: 0, neckZ: 0,
      shLx: 0, shLz: -0.08, shRx: 0, shRz: 0.08, elLx: 0, elRx: 0,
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
    this.torso.rotation.set(c.torsoX, c.torsoY, 0);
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
