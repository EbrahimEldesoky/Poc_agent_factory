// 3D office: room, furniture (after the reference picture), desks and procedural characters.
// Everything is built from primitives and canvas textures: no external asset, nothing to license.
import * as THREE from 'three';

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

function box(parent: THREE.Object3D, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function cyl(parent: THREE.Object3D, mat: THREE.Material, rt: number, rb: number, h: number, x: number, y: number, z: number, seg = 20): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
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
export function officeChair(parent: THREE.Object3D, M: Materials, x: number, z: number, ry: number): THREE.Group {
  const g = group(parent, x, 0, z, ry);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = box(g, M.metal, 0.04, 0.03, 0.3, Math.sin(a) * 0.15, 0.06, Math.cos(a) * 0.15);
    leg.rotation.y = a;
  }
  cyl(g, M.metal, 0.025, 0.025, 0.36, 0, 0.26, 0);
  box(g, M.fabric, 0.5, 0.08, 0.48, 0, 0.46, 0);
  const back = box(g, M.fabric, 0.46, 0.55, 0.06, 0, 0.8, 0.24);
  back.rotation.x = -0.08;
  box(g, M.black, 0.04, 0.04, 0.3, -0.26, 0.64, 0.02);
  box(g, M.black, 0.04, 0.04, 0.3, 0.26, 0.64, 0.02);
  return g;
}

function deskTable(parent: THREE.Object3D, M: Materials, w: number, d: number, top: THREE.Material, legs: THREE.Material): void {
  box(parent, top, w, 0.04, d, 0, 0.74, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(parent, legs, 0.05, 0.72, 0.05, sx * (w / 2 - 0.05), 0.36, sz * (d / 2 - 0.05));
}

function windowAt(parent: THREE.Object3D, M: Materials, x: number, z: number, ry: number): void {
  const g = group(parent, x, 0, z, ry);
  box(g, M.frame, 1.3, 1.7, 0.08, 0, 1.95, 0, false);
  box(g, M.glass, 0.56, 1.52, 0.03, -0.31, 1.95, 0.03, false);
  box(g, M.glass, 0.56, 1.52, 0.03, 0.31, 1.95, 0.03, false);
  box(g, M.frame, 1.36, 0.06, 0.16, 0, 1.08, 0.05, false);
}

function cubeShelf(parent: THREE.Object3D, M: Materials, x: number, z: number, cols: number, rows: number, ry = 0): void {
  const g = group(parent, x, 0, z, ry);
  const s = 0.38;
  const w = cols * s;
  const h = rows * s;
  box(g, M.whiteSpeckle, w + 0.04, 0.03, 0.4, 0, h + 0.03, 0);
  box(g, M.whiteSpeckle, w + 0.04, 0.03, 0.4, 0, 0.03, 0);
  for (let c = 0; c <= cols; c++) box(g, M.whiteSpeckle, 0.025, h, 0.4, -w / 2 + c * s, h / 2 + 0.03, 0);
  for (let r = 1; r < rows; r++) box(g, M.whiteSpeckle, w, 0.025, 0.4, 0, r * s + 0.03, 0);
  box(g, M.whiteSpeckle, w, h, 0.02, 0, h / 2 + 0.03, -0.19);
}

function plant(parent: THREE.Object3D, M: Materials, x: number, z: number, scale = 1): void {
  const g = group(parent, x, 0, z);
  g.userData.replaceable = 'plant';
  g.scale.setScalar(scale);
  cyl(g, M.pot, 0.16, 0.12, 0.3, 0, 0.15, 0);
  for (let i = 0; i < 4; i++) cyl(g, M.leaf, 0.012, 0.015, 1.4 + i * 0.12, (i - 1.5) * 0.03, 0.95 + i * 0.06, 0, 6);
  const leafGeo = new THREE.PlaneGeometry(0.08, 0.36);
  for (let i = 0; i < 26; i++) {
    const l = new THREE.Mesh(leafGeo, M.leaf);
    const h = 0.6 + Math.random() * 1.1;
    l.position.set((Math.random() - 0.5) * 0.08, h, (Math.random() - 0.5) * 0.08);
    l.rotation.set(0.6 + Math.random() * 0.6, Math.random() * Math.PI * 2, 0.3);
    l.castShadow = true;
    g.add(l);
  }
}

function pendant(parent: THREE.Object3D, M: Materials, x: number, z: number): void {
  cyl(parent, M.black, 0.012, 0.012, 0.7, x, 2.65, z, 6).userData.replaceable = 'lamp';
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.24, 24, 1, true), M.lamp);
  shade.position.set(x, 2.25, z);
  shade.userData.replaceable = 'lamp';
  parent.add(shade);
  const light = new THREE.PointLight(0xfff1d6, 6, 7, 2);
  light.position.set(x, 2.1, z);
  parent.add(light);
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
  sofaSpots: Spot[];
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
  const sofa = {x: bx + 0.55, z: bz + 5.2};
  const sofaSpots = [-0.6, 0, 0.6].map((x) => ({pos: toWorld(sofa.x, sofa.z, Math.PI / 2, x, 0.12), facing: Math.PI / 2, seated: true}));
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
    width, depth, height: 3.4, desks, father,
    coffee: new THREE.Vector3(width / 2 - 3.75, 0, bz + 1.15),
    coffeeFacing: Math.PI,
    center: new THREE.Vector3(0, 0, 0),
    meeting, meetingSpots, sofa, sofaSpots,
  };
}

/** Builds the room and the fixed furniture. Desks are added per agent with addDesk(). */
export function buildRoom(scene: THREE.Object3D, M: Materials, L: Layout): THREE.Group {
  const room = group(scene);
  const W = L.width;
  const D = L.depth;
  const H = L.height;
  const bx = -W / 2;
  const bz = -D / 2;

  const carpetTex = (M.carpet.map as THREE.Texture);
  carpetTex.repeat.set(W / 1.6, D / 1.6);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), M.carpet);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  room.add(floor);
  (M.wall.map as THREE.Texture).repeat.set(W / 3, H / 3);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(W, H), M.wall);
  back.position.set(0, H / 2, bz);
  back.receiveShadow = true;
  room.add(back);
  const left = new THREE.Mesh(new THREE.PlaneGeometry(D, H), M.wall);
  left.position.set(bx, H / 2, 0);
  left.rotation.y = Math.PI / 2;
  left.receiveShadow = true;
  room.add(left);
  box(room, M.frame, W, 0.08, 0.02, 0, 0.04, bz + 0.01, false); // skirting
  box(room, M.frame, 0.02, 0.08, D, bx + 0.01, 0.04, 0, false);

  // Windows: two on the left wall, three on the back wall (as in the reference).
  windowAt(room, M, bx + 0.05, bz + 2.6, Math.PI / 2);
  windowAt(room, M, bx + 0.05, bz + D * 0.55, Math.PI / 2);
  for (const fx of [0.22, 0.42, 0.68]) windowAt(room, M, bx + W * fx, bz + 0.05, 0);
  // Wall screen.
  box(room, M.black, 1.0, 0.6, 0.04, bx + W * 0.55, 2.1, bz + 0.04, false);
  box(room, M.screenOff, 0.92, 0.52, 0.01, bx + W * 0.55, 2.1, bz + 0.065, false);

  // Lounge: bench sofa with cushions along the left wall, a bin.
  const sofa = group(room, L.sofa.x, 0, L.sofa.z, Math.PI / 2);
  sofa.userData.replaceable = 'sofa';
  box(sofa, M.wood, 2.2, 0.4, 0.7, 0, 0.2, 0);
  box(sofa, M.wood, 2.2, 0.55, 0.12, 0, 0.55, -0.3);
  box(sofa, M.wood, 0.12, 0.6, 0.7, -1.04, 0.5, 0);
  box(sofa, M.wood, 0.12, 0.6, 0.7, 1.04, 0.5, 0);
  box(sofa, M.sofa, 1.95, 0.1, 0.55, 0, 0.45, 0.03);
  box(sofa, M.sofa, 1.95, 0.32, 0.1, 0, 0.66, -0.2);
  cyl(room, M.black, 0.15, 0.13, 0.36, bx + 0.5, 0.18, bz + 6.9);

  // Back-left: cube shelves, plant, round table with two log stools.
  cubeShelf(room, M, bx + 4.2, bz + 0.25, 4, 2);
  cubeShelf(room, M, bx + 2.3, bz + 0.25, 2, 2);
  room.children[room.children.length - 1].userData.replaceable = 'smallShelf';
  plant(room, M, bx + 6.2, bz + 0.5, 1);
  const rt = group(room, bx + 8.0, 0, bz + 1.4);
  cyl(rt, M.white, 0.45, 0.45, 0.03, 0, 0.74, 0, 32);
  cyl(rt, M.white, 0.04, 0.04, 0.72, 0, 0.37, 0);
  cyl(rt, M.white, 0.25, 0.28, 0.03, 0, 0.015, 0);
  cyl(room, M.wood, 0.17, 0.17, 0.45, bx + 7.3, 0.225, bz + 1.0);
  cyl(room, M.wood, 0.17, 0.17, 0.45, bx + 8.7, 0.225, bz + 1.0);

  // Back-right: white cabinets, drawer towers, dark bookshelf with coloured boxes, storage bins.
  const cab = group(room, W / 2 - 9.6, 0, bz + 0.4);
  box(cab, M.whiteSpeckle, 1.8, 0.04, 0.7, 0, 0.74, 0);
  for (const sx of [-0.6, 0, 0.6]) box(cab, M.white, 0.56, 0.68, 0.6, sx, 0.36, 0);
  for (const dx2 of [0, 0.5, 1.0]) {
    const t = group(room, W / 2 - 8.2 + dx2, 0, bz + 0.35);
    box(t, M.white, 0.45, 0.8, 0.5, 0, 0.42, 0);
    for (let k = 0; k < 4; k++) box(t, M.frame, 0.3, 0.02, 0.01, 0, 0.2 + k * 0.18, 0.255, false);
  }
  const bs = group(room, W / 2 - 6.4, 0, bz + 0.25);
  box(bs, M.darkWood, 1.8, 1.9, 0.4, 0, 0.95, 0);
  const boxCols = [0xf2f2f2, 0x27a3a8, 0x6d3d8f, 0x2c5aa0, 0xd4a017];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    const col = r === 0 ? 0x27a3a8 : r === 1 ? 0xf2f2f2 : boxCols[(r * 4 + c) % boxCols.length];
    box(bs, new THREE.MeshStandardMaterial({color: col, roughness: 0.7}), 0.38, 0.38, 0.05, -0.66 + c * 0.44, 0.25 + r * 0.45, 0.2);
  }
  for (const [i, col] of [0xd8d23c, 0x5560c8, 0x3c8c3c].entries()) {
    box(room, new THREE.MeshStandardMaterial({color: col, roughness: 0.6}), 0.5, 0.55, 0.45, W / 2 - 5.1, 0.28 + i * 0.58, bz + 0.3);
  }

  // Kitchen / coffee corner (right end of the back wall).
  const k = group(room, W / 2 - 2.6, 0, bz + 0.33);
  box(k, M.white, 3.6, 0.86, 0.62, 0, 0.43, 0);
  box(k, M.counter, 3.66, 0.04, 0.66, 0, 0.88, 0);
  box(k, M.metal, 0.5, 0.02, 0.36, 0.6, 0.905, 0);
  box(k, M.metal, 0.03, 0.25, 0.03, 0.6, 1.02, -0.15);
  const micro = group(k, 1.25, 0.9, 0);
  box(micro, M.white, 0.5, 0.3, 0.36, 0, 0.15, 0);
  box(micro, M.black, 0.32, 0.22, 0.01, -0.06, 0.15, 0.181, false);
  box(k, M.white, 1.1, 0.03, 0.3, 0.9, 1.75, -0.12);
  const micro2 = group(k, 0.9, 1.765, -0.12);
  box(micro2, M.white, 0.48, 0.28, 0.3, 0, 0.14, 0);
  // Coffee machine where agents take their coffee.
  const cm = group(k, L.coffee.x - (W / 2 - 2.6), 0.9, 0);
  box(cm, M.black, 0.3, 0.42, 0.34, 0, 0.21, 0);
  box(cm, M.metal, 0.2, 0.03, 0.14, 0, 0.06, 0.12);
  cyl(cm, M.white, 0.035, 0.03, 0.08, 0, 0.12, 0.12, 12);
  box(cm, new THREE.MeshStandardMaterial({color: 0x47d16c, emissive: 0x47d16c, emissiveIntensity: 1}), 0.03, 0.03, 0.01, 0.09, 0.35, 0.171, false);

  // High wooden table with three shell chairs near the kitchen.
  const ht = group(room, W / 2 - 1.9, 0, bz + 3.6, Math.PI / 2);
  box(ht, M.wood, 2.0, 0.05, 0.8, 0, 0.92, 0);
  for (const sx of [-0.9, 0.9]) for (const sz of [-0.32, 0.32]) {
    const leg = box(ht, M.white, 0.04, 0.92, 0.04, sx, 0.46, sz);
    leg.rotation.z = sx > 0 ? -0.06 : 0.06;
  }
  const shellCols = [0xd7e3a5, 0xe0874a, 0xd0d3d6];
  [[-0.5, 0.65], [0.4, 0.65], [0.1, -0.65]].forEach(([sx, sz], i) => {
    const c = group(ht, sx, 0, sz, sz > 0 ? Math.PI : 0);
    for (const lx of [-0.17, 0.17]) for (const lz of [-0.17, 0.17]) box(c, M.wood, 0.025, 0.62, 0.025, lx, 0.31, lz);
    const seat = new THREE.Mesh(new THREE.SphereGeometry(0.26, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2.4),
      new THREE.MeshStandardMaterial({color: shellCols[i], roughness: 0.6, side: THREE.DoubleSide}));
    seat.rotation.x = Math.PI;
    seat.position.set(0, 0.86, 0);
    seat.scale.set(1, 0.7, 1);
    seat.castShadow = true;
    c.add(seat);
  });

  // Meeting table (two wooden tables), front right, with four chairs.
  const mt = group(room, L.meeting.x, 0, L.meeting.z, L.meeting.rot);
  deskTable(mt, M, 3.2, 1.3, M.wood, M.metal);
  box(mt, M.white, 0.24, 0.02, 0.17, -0.6, 0.77, 0.1, false);
  box(mt, M.black, 0.12, 0.02, 0.2, 0.2, 0.77, -0.2, false);
  officeChair(mt, M, -0.8, 1.0, 0);
  officeChair(mt, M, 0.8, 1.0, 0);
  officeChair(mt, M, -0.8, -1.0, Math.PI);
  officeChair(mt, M, 0.8, -1.0, Math.PI);
  cubeShelf(room, M, W / 2 - 3.6, D / 2 - 2.0, 2, 2, Math.PI / 2);

  buildFatherOffice(room, M, L);

  // Pendant lamps.
  pendant(room, M, bx + W * 0.3, bz + 3.2);
  pendant(room, M, bx + W * 0.5, bz + 3.0);
  room.userData.pendants = [[bx + W * 0.3, bz + 3.2], [bx + W * 0.5, bz + 3.0]];
  room.userData.plants = [[bx + 6.2, bz + 0.5]];
  return room;
}

/** Agent Father's office: glass partitions with metal posts, a door, a sign, visitor chairs. */
function buildFatherOffice(room: THREE.Object3D, M: Materials, L: Layout): void {
  const f = L.father;
  const H = 2.5;
  const glass = new THREE.MeshStandardMaterial({color: 0xdfeefa, transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.1,
    depthWrite: false, side: THREE.DoubleSide});
  const post = (x: number, z: number) => box(room, M.black, 0.05, H, 0.05, x, H / 2, z);
  const pane = (x: number, z: number, w: number, alongX: boolean) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, H - 0.06), glass);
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
  const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.28), new THREE.MeshBasicMaterial({map: sign, transparent: true, toneMapped: false}));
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
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.6), new THREE.MeshStandardMaterial({color: 0x8a6f5a, roughness: 1}));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(f.desk.x + 0.1, 0.006, f.desk.z);
  rug.receiveShadow = true;
  room.add(rug);
  room.userData.fatherPlant = [f.x0 + 0.5, f.z1 - 0.5];
}

// ---------------------------------------------------------------- desks and screens
export interface DeskParts { group: THREE.Group; screen: THREE.Mesh; screenTex: THREE.CanvasTexture; canvas: HTMLCanvasElement; }

export function addDesk(parent: THREE.Object3D, M: Materials, slot: DeskSlot, agentId: string,
  opts: {rot?: number; width?: number; executive?: boolean} = {}): DeskParts {
  const g = group(parent, slot.x, 0, slot.z, opts.rot ?? 0);
  deskTable(g, M, opts.width ?? 1.45, opts.executive ? 0.85 : 0.72, opts.executive ? M.wood : M.whiteSpeckle, opts.executive ? M.black : M.metal);
  // Monitor (facing the chair, +z).
  box(g, M.black, 0.2, 0.02, 0.16, 0, 0.77, -0.2);
  box(g, M.black, 0.04, 0.3, 0.04, 0, 0.92, -0.22);
  box(g, M.black, 0.66, 0.4, 0.035, 0, 1.13, -0.2);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 300;
  const screenTex = new THREE.CanvasTexture(canvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  screenTex.anisotropy = 4;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.363), new THREE.MeshBasicMaterial({map: screenTex, toneMapped: false}));
  screen.position.set(0, 1.13, -0.181);
  g.add(screen);
  // Keyboard, mouse, mug, pen pot.
  box(g, M.black, 0.42, 0.015, 0.14, -0.05, 0.765, 0.08);
  box(g, M.black, 0.06, 0.02, 0.09, 0.3, 0.765, 0.1);
  cyl(g, M.white, 0.04, 0.035, 0.09, -0.5, 0.805, -0.12, 14);
  cyl(g, M.metal, 0.035, 0.035, 0.1, 0.52, 0.81, -0.22, 10);
  officeChair(parent, M, slot.chair.x, slot.chair.z, opts.rot ?? 0).traverse((o) => { o.userData.agentId = agentId; });
  g.traverse((o) => { o.userData.agentId = agentId; });
  return {group: g, screen, screenTex, canvas};
}

// ---------------------------------------------------------------- characters
export type Pose = 'type' | 'think' | 'idle' | 'lean' | 'cheer' | 'slump' | 'paused' | 'walk' | 'drink' | 'stand' | 'stretch'
  | 'sleep' | 'wave' | 'dance' | 'listen';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** A small professional-looking person, animated procedurally (no rig file needed). */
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
  shirt: THREE.MeshStandardMaterial;
  meshes: THREE.Mesh[] = [];
  /** Current angles, eased toward the pose targets every frame. */
  private cur: Record<string, number> = {};

  constructor(M: Materials, color: string, seed: number, agentId: string) {
    const skin = new THREE.MeshStandardMaterial({color: M.skinTones[seed % M.skinTones.length], roughness: 0.65});
    const hair = new THREE.MeshStandardMaterial({color: M.hairTones[(seed * 7 + 3) % M.hairTones.length], roughness: 0.8});
    this.shirt = new THREE.MeshStandardMaterial({color, roughness: 0.75});
    const pants = new THREE.MeshStandardMaterial({color: 0x2c3340, roughness: 0.8});
    const shoe = new THREE.MeshStandardMaterial({color: 0x15171a, roughness: 0.5});
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.userData.agentId = agentId;
      parent.add(m);
      this.meshes.push(m);
      return m;
    };
    const cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 6, 12);

    this.root.add(this.pelvis);
    this.pelvis.position.y = 0.92;
    add(this.pelvis, cap(0.15, 0.08), pants, 0, 0, 0).scale.set(1.15, 1, 0.85);
    // Torso pivots at the waist.
    this.pelvis.add(this.torso);
    add(this.torso, cap(0.17, 0.3), this.shirt, 0, 0.27, 0).scale.set(1.12, 1, 0.78);
    add(this.torso, new THREE.BoxGeometry(0.16, 0.05, 0.02), new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.6}), 0, 0.5, 0.115);
    this.torso.add(this.neck);
    this.neck.position.y = 0.55;
    add(this.neck, new THREE.CylinderGeometry(0.05, 0.055, 0.08, 10), skin, 0, 0.03, 0);
    add(this.neck, new THREE.SphereGeometry(0.115, 20, 16), skin, 0, 0.17, 0).scale.set(0.95, 1.08, 1);
    const hairCap = add(this.neck, new THREE.SphereGeometry(0.122, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 0.19, -0.01);
    hairCap.rotation.x = -0.25;
    const eyeMat = new THREE.MeshStandardMaterial({color: 0x1b1b1b, roughness: 0.3});
    add(this.neck, new THREE.SphereGeometry(0.013, 8, 8), eyeMat, -0.04, 0.19, 0.105);
    add(this.neck, new THREE.SphereGeometry(0.013, 8, 8), eyeMat, 0.04, 0.19, 0.105);
    // Arms.
    for (const [sh, el, sx] of [[this.shoulderL, this.elbowL, -1], [this.shoulderR, this.elbowR, 1]] as const) {
      this.torso.add(sh);
      sh.position.set(sx * 0.23, 0.46, 0);
      add(sh, cap(0.055, 0.2), this.shirt, 0, -0.14, 0);
      sh.add(el);
      el.position.y = -0.29;
      add(el, cap(0.045, 0.18), skin, 0, -0.12, 0);
      add(el, new THREE.SphereGeometry(0.048, 10, 8), skin, 0, -0.26, 0.01);
    }
    // Legs.
    for (const [hp, kn, sx] of [[this.hipL, this.kneeL, -1], [this.hipR, this.kneeR, 1]] as const) {
      this.pelvis.add(hp);
      hp.position.set(sx * 0.1, -0.04, 0);
      add(hp, cap(0.07, 0.3), pants, 0, -0.21, 0);
      hp.add(kn);
      kn.position.y = -0.43;
      add(kn, cap(0.06, 0.3), pants, 0, -0.2, 0);
      add(kn, new THREE.BoxGeometry(0.1, 0.06, 0.22), shoe, 0, -0.42, 0.05);
    }
    this.cup = add(this.elbowR, new THREE.CylinderGeometry(0.035, 0.03, 0.09, 12), M.white, 0, -0.3, 0.05);
    this.cup.visible = false;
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
    return this.neck.getWorldPosition(out).add(new THREE.Vector3(0, 0.2, 0));
  }
}
