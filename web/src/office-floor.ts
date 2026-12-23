// The floor of the 3D office: a bright modern plan — four glass rooms (a meeting room, a break room,
// Operations and AI Agents) around a central reception with a curved white counter and a tree. Everything is made
// in code (no model, no image file); fixed pieces are merged afterwards (mergeStatic), and all the
// glass of the floor is ONE mesh, so the whole floor stays a few dozen draw calls.
import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {Materials, box, cyl, group, rbox, canvasTexture, rug, officeChair, type Layout, type DeskSlot, type Spot} from './office-scene.js';
import type {Rect} from './office-nav.js';

export type RoomId = 'sales' | 'marketing' | 'operations' | 'ai';
/** The four rooms. Ids are kept from the first plan (stored per agent): the first two have no desks. */
export const ROOMS: {id: RoomId; name: string; icon: string; desks: boolean}[] = [
  {id: 'sales', name: 'Meeting Room', icon: '👥', desks: false},
  {id: 'marketing', name: 'Break Room', icon: '☕', desks: false},
  {id: 'operations', name: 'Operations', icon: '⚙️', desks: true},
  {id: 'ai', name: 'AI Agents', icon: '🤖', desks: true},
];

const W = 24; // floor width (x)
const D = 17; // floor depth (z)
const H = 3.6; // storey height (the building and the stairs use it)
const WALL = 2.75; // partitions and outer glass
const CX = 2.6; // half width of the central aisle (front-back)
const CZ = 1.6; // half depth of the central aisle (left-right)
const NOTCH = 5.6; // the entrance is set back between Operations and AI Agents (like the picture)
const bx = -W / 2;
const bz = -D / 2;

/** The room an agent works in: the one chosen for it, or the one its job points to (rooms with desks). */
export function roomOf(a: {job?: string | null; name?: string; office_room?: string | null}): RoomId {
  if (a.office_room && ROOMS.some((r) => r.id === a.office_room && r.desks)) return a.office_room as RoomId;
  const t = `${a.job ?? ''} ${a.name ?? ''}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  // Business jobs (sales, marketing, support, operations, travel...) work in Operations, the others in AI Agents.
  if (/\b(sales?|vente|vendeu|commercia|lead|prospect|account|business|closing|deal|market|social|content|seo|brand|marque|communica|ads?\b|campaign|campagne|growth|newsletter|influen|support|operation|ops\b|booking|reservation|customer|client|service|logisti|admin|rh\b|hr\b|finance|compta|voyage|travel|conseill|assistant|internal|equipe|team)/.test(t)) return 'operations';
  return 'ai';
}

/** The room a desk belongs to. */
export function roomOfSlot(L: Layout, k: number): string | undefined {
  return L.rooms?.find((r) => r.slots.includes(k))?.id;
}

/** Desk slot of each agent on a floor: in its room, next free place (4 desks per room, 8 per floor). */
export function assignSlots(L: Layout, list: {job?: string | null; name?: string; office_room?: string | null}[]): number[] {
  const rooms = (L.rooms ?? []).filter((r) => r.slots.length);
  const used = new Set<number>();
  return list.map((a) => {
    const want = roomOf(a);
    const order = [rooms.find((r) => r.id === want), ...rooms.filter((r) => r.id !== want)];
    for (const r of order) {
      const free = r?.slots.find((k) => !used.has(k));
      if (free !== undefined) {
        used.add(free);
        return free;
      }
    }
    return 0;
  });
}

const seat = (x: number, z: number, facing: number, seated = true): Spot => ({pos: new THREE.Vector3(x, 0, z), facing, seated});

// Where things are (the break room is the old Marketing room, top right; the meeting room top left).
const MEET = {x: -7.3, z: -5.05}; // big meeting table
const MEET_XS = [-2.2, -1.1, 0, 1.1, 2.2];
const FOOS = {x: 4.7, z: -6.55};
const COFFEE_X = 9.0; // counter along the back wall of the break room
const FRIDGE_X = 11.45;
const BAR = {x: 6.0, z: -4.0}; // high table
const PS = {tvX: -bx - 0.08, z: -3.75, sofaX: 8.95}; // PlayStation corner: TV on the right wall, sofa facing it

export function computeLayout(_n = 0): Layout {
  void _n; // the plan is fixed: 8 desks (Operations and AI Agents); a floor uses up to 6 of them
  const roomDefs: {id: RoomId; x0: number; x1: number; z0: number; z1: number}[] = [
    {id: 'sales', x0: bx, x1: -CX, z0: bz, z1: -CZ},
    {id: 'marketing', x0: CX, x1: -bx, z0: bz, z1: -CZ},
    {id: 'operations', x0: bx, x1: -CX, z0: CZ, z1: -bz},
    {id: 'ai', x0: CX, x1: -bx, z0: CZ, z1: -bz},
  ];
  const desks: DeskSlot[] = [];
  const rooms = roomDefs.map((r) => {
    const def = ROOMS.find((x) => x.id === r.id)!;
    const slots: number[] = [];
    if (def.desks) {
      // Four desks: two facing two, screens back to back.
      const cx = (r.x0 + r.x1) / 2;
      const zc = r.z0 + 2.4;
      for (const [dz, rot] of [[-0.4, Math.PI], [0.4, 0]] as const) {
        for (const dx of [-1.175, 1.175]) {
          const z = zc + dz;
          const dir = Math.cos(rot);
          slots.push(desks.length);
          desks.push({x: cx + dx, z, rot, chair: new THREE.Vector3(cx + dx, 0, z + 0.62 * dir), aisleZ: z + 1.35 * dir});
        }
      }
    }
    return {...r, name: def.name, slots};
  });

  // Meeting room: 12 seats around the big table (5 per side, one at each end), then standing places.
  const meeting = {x: MEET.x, z: MEET.z, rot: 0};
  const meetingSpots: Spot[] = [
    ...MEET_XS.map((dx) => seat(MEET.x + dx, MEET.z + 1.15, Math.PI)),
    ...MEET_XS.map((dx) => seat(MEET.x + dx, MEET.z - 1.15, 0)),
    seat(MEET.x - 3.3, MEET.z, Math.PI / 2), seat(MEET.x + 3.3, MEET.z, -Math.PI / 2),
    seat(MEET.x - 3.5, MEET.z + 1.4, Math.PI / 2, false), seat(MEET.x + 3.5, MEET.z + 1.4, -Math.PI / 2, false),
  ];
  const board = {x: -10.2, z: bz + 0.25};
  // Break room: PlayStation sofa (and a pouf), foosball, coffee, high table.
  const sofa = {x: PS.sofaX, z: PS.z};
  const sofaSpots: Spot[] = [
    seat(PS.sofaX + 0.1, PS.z - 0.4, Math.PI / 2), seat(PS.sofaX + 0.1, PS.z + 0.4, Math.PI / 2),
    seat(PS.sofaX + 0.75, PS.z - 1.35, Math.PI / 2), seat(PS.sofaX + 0.75, PS.z + 1.35, Math.PI / 2),
  ];
  const coffee = new THREE.Vector3(COFFEE_X - 0.5, 0, bz + 1.05);
  const barSpots: Spot[] = [
    seat(BAR.x - 0.72, BAR.z, Math.PI / 2, false), seat(BAR.x + 0.72, BAR.z, -Math.PI / 2, false),
    seat(BAR.x, BAR.z + 0.72, Math.PI, false), seat(BAR.x, BAR.z - 0.72, 0, false),
  ];
  // AI Agents: calls are taken standing by the right-hand glass.
  const boothSpots: Spot[] = [seat(-bx - 1.1, -bz - 1.55, Math.PI / 2, false), seat(-bx - 1.1, -bz - 0.7, Math.PI / 2, false)];
  // Reception (Agent Father): curved counter in the middle, he sits behind it facing the entrance.
  const fdesk = new THREE.Vector3(0, 0, 1.15);
  const father = {x0: -1.8, x1: 1.8, z0: -0.2, z1: 1.9, desk: fdesk, deskRot: Math.PI,
    chair: seat(0, 0.5, 0), doorOut: new THREE.Vector3(0, 0, 2.6), doorIn: new THREE.Vector3(0, 0, 2.4),
    visitors: [seat(-0.55, 2.45, Math.PI, false), seat(0.55, 2.45, Math.PI, false), seat(-1.2, 2.8, Math.PI, false), seat(1.2, 2.8, Math.PI, false), seat(0, 3.0, Math.PI, false)]};
  const lamps: [number, number][] = desks.map((d) => [d.x, d.z] as [number, number]);
  for (const dx of [-1.6, 1.6]) lamps.push([MEET.x + dx, MEET.z]);
  lamps.push([0, 0.8], [BAR.x, BAR.z], [FOOS.x, FOOS.z], [PS.sofaX + 1.4, PS.z]);
  return {
    width: W, depth: D, height: H, desks, father,
    coffee, coffeeFacing: Math.PI,
    center: new THREE.Vector3(0, 0, 0),
    meeting, meetingSpots, sofa, sofaSpots, boothSpots, barSpots, barTable: {x: BAR.x, z: BAR.z}, lamps,
    foos: {x: FOOS.x, z: FOOS.z},
    foosSpots: [seat(FOOS.x, FOOS.z - 0.68, 0, false), seat(FOOS.x, FOOS.z + 0.68, Math.PI, false)],
    plants: [],
    planters: [],
    board,
    boardSpots: [seat(board.x + 1.05, board.z + 0.6, 0, false)],
    wallScreen: new THREE.Vector3(-5.0, 1.75, bz + 0.07),
    rooms,
    // Back aisle, behind the tree: two lanes (flights alternate floor by floor).
    stairs: {lanes: [0.7, -0.7], z0: bz + 4.5, z1: bz + 1.1, w: 1.1},
  };
}

// ---------------------------------------------------------------- materials of this floor
const FLOOR_MAT = new THREE.MeshStandardMaterial({color: 0xe7e9ed, roughness: 0.32, metalness: 0.02});
const AISLE_MAT = new THREE.MeshStandardMaterial({color: 0xf1f2f4, roughness: 0.28});
const WHITE_WALL = new THREE.MeshStandardMaterial({color: 0xf4f5f7, roughness: 0.85});
const MULLION = new THREE.MeshStandardMaterial({color: 0x262a31, roughness: 0.5, metalness: 0.4});
const GLASS = new THREE.MeshStandardMaterial({color: 0xcfe3f6, emissive: 0x9fc4e8, emissiveIntensity: 0.12, transparent: true, opacity: 0.27,
  roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide});
const BASE = new THREE.MeshStandardMaterial({color: 0xd9dce1, roughness: 0.8});
const COUNTER = new THREE.MeshStandardMaterial({color: 0xf7f7f5, roughness: 0.35});
const LED = new THREE.MeshBasicMaterial({color: 0x6fb6ff, toneMapped: false});
const POT = new THREE.MeshStandardMaterial({color: 0xf2f2f0, roughness: 0.5});
const LEAF = new THREE.MeshStandardMaterial({color: 0x3f8a3a, roughness: 0.75});
const LEAF_DARK = new THREE.MeshStandardMaterial({color: 0x2c6b2c, roughness: 0.8});
const TRUNK = new THREE.MeshStandardMaterial({color: 0x6b4a32, roughness: 0.9});
const SOFA = new THREE.MeshStandardMaterial({color: 0x9aa1aa, roughness: 0.9});
const SOFA_DARK = new THREE.MeshStandardMaterial({color: 0x7d848e, roughness: 0.9});
const RACK = new THREE.MeshStandardMaterial({color: 0x1d2128, roughness: 0.5, metalness: 0.3});
const RACK_LED = new THREE.MeshBasicMaterial({color: 0x4cc3ff, toneMapped: false});

/** The decorative wall screens share one picture (a blue dashboard), so they merge into one draw. */
let screenMat: THREE.MeshBasicMaterial | null = null;
function wallScreenMat(): THREE.MeshBasicMaterial {
  if (screenMat) return screenMat;
  const tex = canvasTexture(512, 288, (g) => {
    const gr = g.createLinearGradient(0, 0, 512, 288);
    gr.addColorStop(0, '#0d2a52');
    gr.addColorStop(1, '#1d5fa8');
    g.fillStyle = gr;
    g.fillRect(0, 0, 512, 288);
    g.strokeStyle = 'rgba(140,200,255,0.9)';
    g.lineWidth = 6;
    g.beginPath();
    for (let i = 0; i <= 12; i++) g.lineTo(30 + i * 38, 210 - Math.sin(i * 0.9) * 40 - i * 8);
    g.stroke();
    g.fillStyle = 'rgba(160,215,255,0.85)';
    for (let i = 0; i < 6; i++) g.fillRect(40 + i * 70, 250 - (30 + ((i * 37) % 60)), 40, 30 + ((i * 37) % 60));
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.fillRect(30, 26, 160, 18);
    g.fillRect(30, 56, 100, 10);
  });
  screenMat = new THREE.MeshBasicMaterial({map: tex, toneMapped: false});
  return screenMat;
}

function plant(room: THREE.Object3D, x: number, z: number, tall = 1): void {
  const g = group(room, x, 0, z);
  cyl(g, POT, 0.24, 0.19, 0.5, 0, 0.25, 0, 18);
  cyl(g, TRUNK, 0.03, 0.035, 0.5 * tall, 0, 0.5 + 0.25 * tall, 0, 6);
  const leaves = [[0, 0.95, 0, 0.34], [0.16, 0.8, 0.08, 0.26], [-0.15, 0.82, -0.06, 0.27], [0.05, 1.12, -0.1, 0.24], [-0.08, 1.05, 0.13, 0.22]];
  leaves.forEach(([lx, ly, lz, r], i) => {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), i % 2 ? LEAF_DARK : LEAF);
    m.position.set(lx, 0.25 + ly * tall, lz);
    m.scale.set(1, 1.15, 1);
    g.add(m);
  });
}

function bigTree(room: THREE.Object3D, x: number, z: number): void {
  const g = group(room, x, 0, z);
  cyl(g, POT, 0.85, 0.8, 0.5, 0, 0.25, 0, 32);
  cyl(g, new THREE.MeshStandardMaterial({color: 0x5c4634, roughness: 1}), 0.8, 0.8, 0.02, 0, 0.5, 0, 32);
  cyl(g, TRUNK, 0.07, 0.11, 1.6, 0, 1.3, 0, 10);
  for (const [bx2, by, bz2, r] of [[0, 2.45, 0, 0.75], [0.55, 2.2, 0.2, 0.55], [-0.5, 2.25, -0.15, 0.58], [0.1, 2.15, -0.55, 0.5], [-0.2, 2.2, 0.55, 0.5], [0.2, 2.85, 0.1, 0.5]]) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 2), r > 0.6 ? LEAF : LEAF_DARK);
    m.position.set(bx2, by, bz2);
    g.add(m);
  }
}

function wallTv(room: THREE.Object3D, x: number, y: number, z: number, ry: number, w = 1.3): void {
  const g = group(room, x, y, z, ry);
  box(g, MULLION, w + 0.06, w * 0.6 + 0.06, 0.04, 0, 0, 0, false);
  const s = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.58), wallScreenMat());
  s.position.z = 0.022;
  g.add(s);
}

/**
 * Glass walls: panes go into one list (merged into a single see-through mesh by the caller), the
 * black posts and rails are ordinary boxes (merged with the rest). `gaps` are door openings.
 */
function glassWall(room: THREE.Object3D, panes: THREE.BufferGeometry[], ax: number, az: number, bx2: number, bz2: number,
  opts: {gaps?: [number, number][]; base?: number; h?: number; step?: number} = {}): void {
  const len = Math.hypot(bx2 - ax, bz2 - az);
  const ux = (bx2 - ax) / len;
  const uz = (bz2 - az) / len;
  const ry = Math.atan2(-uz, ux);
  const h = opts.h ?? WALL;
  const base = opts.base ?? 0;
  const step = opts.step ?? 1.55;
  const gaps = (opts.gaps ?? []).map(([a, b]) => [Math.min(a, b), Math.max(a, b)]);
  const open = (t: number) => gaps.some(([a, b]) => t > a && t < b);
  // Solid runs between the door openings.
  const cuts = [0, ...gaps.flat(), len].sort((p, q) => p - q);
  for (let i = 0; i < cuts.length - 1; i++) {
    const t0 = cuts[i];
    const t1 = cuts[i + 1];
    if (t1 - t0 < 0.05 || open((t0 + t1) / 2)) continue;
    const mid = (t0 + t1) / 2;
    const mx = ax + ux * mid;
    const mz = az + uz * mid;
    const seg = group(room, mx, 0, mz, ry);
    const l = t1 - t0;
    if (base > 0) box(seg, WHITE_WALL, l, base, 0.16, 0, base / 2, 0); // white parapet
    box(seg, MULLION, l, 0.04, 0.05, 0, h, 0, false); // top rail
    if (base === 0) box(seg, MULLION, l, 0.05, 0.05, 0, 0.025, 0, false); // floor rail
    const n = Math.max(1, Math.round(l / step));
    for (let k = 0; k <= n; k++) box(seg, MULLION, 0.032, h - base, 0.045, -l / 2 + (l * k) / n, base + (h - base) / 2, 0, false);
    const pg = new THREE.PlaneGeometry(l, h - base - 0.06);
    pg.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(mx, base + (h - base) / 2, mz),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1)));
    panes.push(pg);
  }
}

/** Curved reception counter (white, blue light line), seen from the entrance (+z). */
function receptionCounter(room: THREE.Object3D, cx: number, cz: number): void {
  const R = 1.55;
  const t0 = -Math.PI * 0.42; // centred on the entrance (+z), open at the back where he comes in
  const tl = Math.PI * 0.84;
  const g = group(room, cx, 0, cz);
  const own = (room.userData.disposables ??= []) as {dispose(): void}[];
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number) => {
    own.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.y = y;
    g.add(m);
    return m;
  };
  // Outer front, inner face, the top, and the lower work surface on the inside.
  add(new THREE.CylinderGeometry(R, R, 1.05, 48, 1, true, t0, tl), COUNTER, 0.525);
  add(new THREE.CylinderGeometry(R - 0.32, R - 0.32, 1.05, 48, 1, true, t0, tl), COUNTER, 0.525).material = COUNTER;
  const top = new THREE.RingGeometry(R - 0.34, R + 0.04, 48, 1, t0 - Math.PI / 2, tl);
  top.rotateX(-Math.PI / 2);
  add(top, COUNTER, 1.06);
  const desk = new THREE.RingGeometry(R - 0.85, R - 0.3, 48, 1, t0 - Math.PI / 2, tl);
  desk.rotateX(-Math.PI / 2);
  add(desk, COUNTER, 0.74);
  // Blue light line along the front, under the top.
  add(new THREE.CylinderGeometry(R + 0.006, R + 0.006, 0.025, 48, 1, true, t0, tl), LED, 0.9);
  // Closing ends of the arc.
  for (const t of [t0, t0 + tl]) {
    const e = box(g, COUNTER, 0.34, 1.05, 0.06, Math.sin(t) * (R - 0.16), 0.525, Math.cos(t) * (R - 0.16));
    e.rotation.y = t - Math.PI / 2;
  }
}

/** Rects the counter takes on the floor (for walking around it). */
function counterRects(cx: number, cz: number): Rect[] {
  const out: Rect[] = [];
  const R = 1.55 - 0.16;
  for (let i = 0; i <= 8; i++) {
    const t = -Math.PI * 0.42 + (Math.PI * 0.84 * i) / 8;
    out.push({x: cx + Math.sin(t) * R, z: cz + Math.cos(t) * R, w: 0.55, d: 0.55, rot: t});
  }
  return out;
}

/** Foosball: green field, eight rods with red and blue players, a ball (the page animates them). */
function foosball(room: THREE.Object3D, M: Materials): void {
  const own = (room.userData.disposables ??= []) as {dispose(): void}[];
  const g = group(room, FOOS.x, 0, FOOS.z);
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
  const barGeo = new THREE.CylinderGeometry(0.008, 0.008, 1.0, 8);
  const handleGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.12, 10);
  const playerGeo = new THREE.BoxGeometry(0.025, 0.09, 0.035);
  const rods: THREE.Group[] = [];
  [1, 2, 5, 3, 3, 5, 2, 1].forEach((n, i) => {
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
  own.push(body, fieldGeo, fieldMat, red, blue, ballGeo, barGeo, handleGeo, playerGeo);
  room.userData.foosball = {rods, ball};
}

export function buildRoom(scene: THREE.Object3D, M: Materials, L: Layout, fatherOffice = true): THREE.Group {
  const room = group(scene);
  const disposables: {dispose(): void}[] = [];
  room.userData.disposables = disposables;
  room.userData.style = 'modern';
  room.userData.fatherOffice = fatherOffice;
  const own = <T extends {dispose(): void}>(x: T): T => { disposables.push(x); return x; };

  // Floor: light polished surface (the entrance set back in the middle of the front), the central
  // aisles a shade lighter, and the building's base under it, following the same outline.
  const slabs: [number, number, number, number][] = [[bx, -CX, bz, -bz], [CX, -bx, bz, -bz], [-CX, CX, bz, NOTCH]];
  for (const [x0, x1, z0, z1] of slabs) {
    const f = new THREE.Mesh(own(new THREE.PlaneGeometry(x1 - x0, z1 - z0)), FLOOR_MAT);
    f.rotation.x = -Math.PI / 2;
    f.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
    room.add(f);
    box(room, BASE, x1 - x0 + 0.3, 0.45, z1 - z0 + 0.3, (x0 + x1) / 2, -0.226, (z0 + z1) / 2, false);
  }
  for (const [x0, x1, z0, z1] of [[-CX, CX, bz, NOTCH], [bx, -bx, -CZ, CZ]]) {
    const a = new THREE.Mesh(own(new THREE.PlaneGeometry(x1 - x0, z1 - z0)), AISLE_MAT);
    a.rotation.x = -Math.PI / 2;
    a.position.set((x0 + x1) / 2, 0.002, (z0 + z1) / 2);
    room.add(a);
  }

  const panes: THREE.BufferGeometry[] = [];
  // Back wall: solid white with windows on the city (atmosphere fills them), screens in the rooms.
  box(room, WHITE_WALL, W, 3.0, 0.2, 0, 1.5, bz - 0.1);
  const windows: {x: number; z: number; ry: number; w: number; y0: number; h: number}[] = [];
  for (const x of [-7.65, 5.0, 9.0]) {
    const wg = new THREE.Mesh(own(new THREE.PlaneGeometry(1.5, 1.4)), M.glass);
    wg.position.set(x, 1.65, bz + 0.005);
    wg.userData.windowGlass = true;
    room.add(wg);
    box(room, MULLION, 1.6, 0.05, 0.05, x, 0.93, bz + 0.03, false);
    box(room, MULLION, 1.6, 0.05, 0.05, x, 2.37, bz + 0.03, false);
    for (const dx of [-0.78, 0, 0.78]) box(room, MULLION, 0.05, 1.45, 0.05, x + dx, 1.65, bz + 0.03, false);
    windows.push({x, z: bz, ry: 0, w: 1.5, y0: 0.95, h: 1.4});
  }
  room.userData.windows = windows;
  // Left, right and front: white parapet with glass above, the entrance open in the middle.
  glassWall(room, panes, bx, bz, bx, -bz, {base: 0.95});
  glassWall(room, panes, -bx, bz, -bx, -bz, {base: 0.95});
  glassWall(room, panes, bx, -bz, -CX, -bz, {base: 0.95});
  glassWall(room, panes, CX, -bz, -bx, -bz, {base: 0.95});
  glassWall(room, panes, -CX, NOTCH, CX, NOTCH, {base: 0.95, gaps: [[CX - 1.3, CX + 1.3]]}); // the entrance
  // Rooms: glass on the aisle sides, a door in each.
  for (const r of L.rooms ?? []) {
    const zEdge = r.z0 < 0 ? r.z1 : r.z0; // the side on the left-right aisle
    const xEdge = r.x0 < 0 ? r.x1 : r.x0; // the side on the front-back aisle
    const xs = [r.x0, r.x1];
    const zs = [r.z0, r.z1];
    // Along the left-right aisle (door near the middle aisle).
    const doorA = r.x0 < 0 ? [Math.abs(xEdge - xs[0]) - 2.6, Math.abs(xEdge - xs[0]) - 1.2] : [1.2, 2.6];
    glassWall(room, panes, xs[0], zEdge, xs[1], zEdge, {gaps: [doorA as [number, number]]});
    // Along the front-back aisle (door near the reception).
    const lenB = Math.abs(zs[1] - zs[0]);
    const doorB = r.z0 < 0 ? [lenB - 2.4, lenB - 1.0] : [1.0, 2.4];
    if (r.z0 < 0) glassWall(room, panes, xEdge, zs[0], xEdge, zs[1], {gaps: [doorB as [number, number]]});
    else {
      glassWall(room, panes, xEdge, zs[0], xEdge, NOTCH, {gaps: [doorB as [number, number]]});
      glassWall(room, panes, xEdge, NOTCH, xEdge, zs[1], {base: 0.95}); // outside wall along the entrance
    }
  }
  if (panes.length) {
    const glass = new THREE.Mesh(own(mergeGeometries(panes, false)), GLASS);
    for (const p of panes) p.dispose();
    glass.renderOrder = 2;
    glass.raycast = () => {};
    room.add(glass);
  }

  // ---- Meeting room: a big table for twelve, whiteboard and the live dashboard on the back wall.
  const mt = group(room, MEET.x, 0, MEET.z);
  rbox(mt, COUNTER, 5.6, 0.06, 1.7, 0, 0.75, 0, 0.03);
  for (const sx of [-2.2, 0, 2.2]) box(mt, MULLION, 0.1, 0.72, 1.0, sx, 0.36, 0);
  rbox(mt, MULLION, 0.5, 0.02, 0.22, 0, 0.79, 0, 0.01, false); // conference speaker
  // Every chair faces the table (same convention as the desks: angle 0 = chair on the +z side).
  for (const dx of MEET_XS) {
    officeChair(mt, M, dx, 1.15, 0);
    officeChair(mt, M, dx, -1.15, Math.PI);
  }
  officeChair(mt, M, -3.3, 0, -Math.PI / 2);
  officeChair(mt, M, 3.3, 0, Math.PI / 2);
  const board = group(room, L.board.x, 0, L.board.z);
  box(board, M.white, 1.6, 1.0, 0.03, 0, 1.45, 0);
  box(board, MULLION, 1.66, 0.04, 0.05, 0, 0.93, 0.01, false);
  const dash = document.createElement('canvas');
  dash.width = 1024;
  dash.height = 576;
  const dashTex = own(new THREE.CanvasTexture(dash));
  dashTex.colorSpace = THREE.SRGBColorSpace;
  box(room, MULLION, 2.56, 1.48, 0.05, L.wallScreen.x, L.wallScreen.y, bz + 0.03, false);
  const dashMat = own(new THREE.MeshBasicMaterial({map: dashTex, toneMapped: false}));
  const dashMesh = new THREE.Mesh(own(new THREE.PlaneGeometry(2.45, 1.38)), dashMat);
  dashMesh.position.copy(L.wallScreen);
  room.add(dashMesh);
  room.userData.dashboard = {canvas: dash, tex: dashTex};

  // ---- Break room: coffee counter with machine and fridge, high table, foosball, PlayStation corner.
  const ck = group(room, COFFEE_X, 0, bz + 0.35);
  box(ck, COUNTER, 3.0, 0.9, 0.6, 0, 0.45, 0);
  box(ck, MULLION, 3.02, 0.04, 0.62, 0, 0.92, 0, false);
  box(ck, M.steel, 0.46, 0.44, 0.38, -0.5, 1.16, -0.02); // espresso machine
  box(ck, M.metal, 0.12, 0.07, 0.12, -0.5, 1.02, 0.14);
  for (let i = 0; i < 5; i++) cyl(ck, M.white, 0.035, 0.03, 0.09, 0.25 + i * 0.12, 0.99, 0.05, 12);
  box(ck, COUNTER, 0.5, 0.3, 0.32, 1.1, 1.09, 0); // snack box
  for (const [dx, c] of [[1.0, 0xe8590c], [1.12, 0x2b8a3e], [1.24, 0xd6336c]] as [number, number][]) box(ck, new THREE.MeshStandardMaterial({color: c, roughness: 0.6}), 0.09, 0.12, 0.09, dx, 1.3, 0);
  room.userData.steamAt = new THREE.Vector3(COFFEE_X - 0.5, 1.42, bz + 0.45);
  const fr = group(room, FRIDGE_X, 0, bz + 0.4);
  box(fr, M.steel, 0.7, 1.85, 0.66, 0, 0.925, 0);
  box(fr, M.metal, 0.02, 0.5, 0.03, -0.28, 1.25, 0.34, false);
  const bt = group(room, BAR.x, 0, BAR.z);
  cyl(bt, COUNTER, 0.45, 0.45, 0.04, 0, 1.05, 0, 28);
  cyl(bt, MULLION, 0.04, 0.04, 1.04, 0, 0.52, 0, 10);
  cyl(bt, MULLION, 0.25, 0.25, 0.02, 0, 0.01, 0, 20);
  for (const [dx, dz] of [[-0.62, -0.45], [0.62, 0.45], [0.55, -0.55]]) {
    cyl(room, MULLION, 0.18, 0.18, 0.04, BAR.x + dx, 0.74, BAR.z + dz, 16);
    cyl(room, M.metal, 0.02, 0.02, 0.72, BAR.x + dx, 0.36, BAR.z + dz, 6);
  }
  foosball(room, M);
  // PlayStation corner: big TV on the right wall with the console under it, sofa and a pouf facing it.
  // The game on the PlayStation TV (a racing game: sky, hills, road, car), drawn in code.
  const game = own(canvasTexture(512, 288, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 160);
    sky.addColorStop(0, '#3b7bd8');
    sky.addColorStop(1, '#ffb36b');
    g.fillStyle = sky;
    g.fillRect(0, 0, 512, 160);
    g.fillStyle = '#3f8f4a';
    g.beginPath();
    g.moveTo(0, 170);
    for (let x = 0; x <= 512; x += 32) g.lineTo(x, 150 - Math.sin(x / 60) * 22);
    g.lineTo(512, 288);
    g.lineTo(0, 288);
    g.fill();
    g.fillStyle = '#3a3d44';
    g.beginPath();
    g.moveTo(236, 160);
    g.lineTo(276, 160);
    g.lineTo(470, 288);
    g.lineTo(42, 288);
    g.fill();
    g.fillStyle = '#f5f5f5';
    for (let i = 0; i < 5; i++) g.fillRect(253 - i * 2, 175 + i * 24, 6 + i * 4, 12 + i * 3);
    g.fillStyle = '#d6336c';
    g.fillRect(200, 220, 112, 44);
    g.fillStyle = '#1b1d22';
    g.fillRect(212, 206, 88, 22);
    g.fillStyle = '#ffffff';
    g.font = '600 22px sans-serif';
    g.fillText('LAP 2/3', 18, 30);
    g.fillText('1ST', 444, 30);
  }));
  const tvg = group(room, PS.tvX, 1.55, PS.z, -Math.PI / 2);
  box(tvg, MULLION, 2.06, 1.22, 0.04, 0, 0, 0, false);
  const tvs = new THREE.Mesh(own(new THREE.PlaneGeometry(2.0, 1.16)), own(new THREE.MeshBasicMaterial({map: game, toneMapped: false})));
  tvs.position.z = 0.022;
  tvg.add(tvs);
  const stand = group(room, PS.tvX - 0.3, 0, PS.z);
  box(stand, COUNTER, 0.42, 0.42, 1.8, 0, 0.21, 0);
  box(stand, M.black, 0.3, 0.07, 0.34, 0.02, 0.455, 0.2); // console
  box(stand, RACK_LED, 0.005, 0.01, 0.2, -0.13, 0.46, 0.2, false);
  for (const dz of [-0.35, -0.6]) rbox(stand, M.black, 0.1, 0.04, 0.15, 0.05, 0.44, dz, 0.02, false); // controllers
  const so = group(room, PS.sofaX, 0, PS.z, Math.PI / 2);
  rbox(so, SOFA, 1.9, 0.42, 0.8, 0, 0.21, 0, 0.06);
  rbox(so, SOFA_DARK, 1.9, 0.45, 0.18, 0, 0.62, -0.32, 0.06);
  for (const sx of [-1, 1]) rbox(so, SOFA_DARK, 0.16, 0.6, 0.8, sx * 0.95, 0.3, 0, 0.05);
  for (const dz of [-1.35, 1.35]) {
    const pouf = new THREE.Mesh(own(new THREE.SphereGeometry(0.36, 18, 12)), new THREE.MeshStandardMaterial({color: dz < 0 ? 0xd6336c : 0x1098ad, roughness: 0.95}));
    pouf.scale.set(1, 0.6, 1);
    pouf.position.set(PS.sofaX + 0.75, 0.2, PS.z + dz);
    room.add(pouf);
  }
  rug(room, PS.sofaX + 1.2, PS.z, 3.0, 3.6, 0xd4d7dd);

  // ---- Operations and AI Agents: desks (added by the page), wall screens, racks and plants.
  wallTv(room, bx + 0.1, 1.75, CZ + 2.4, Math.PI / 2, 1.4);
  for (let i = 0; i < 3; i++) {
    const z = -bz - 3.9 + i * 0.66;
    box(room, RACK, 0.6, 2.0, 0.6, -bx - 0.45, 1.0, z);
    for (let k = 0; k < 6; k++) box(room, RACK_LED, 0.02, 0.02, 0.4, -bx - 0.76, 0.4 + k * 0.28, z, false);
  }
  wallTv(room, -bx - 0.1, 1.75, CZ + 0.9, -Math.PI / 2, 1.2);
  wallTv(room, -bx - 0.1, 1.75, CZ + 2.3, -Math.PI / 2, 1.2);
  // Operations: a low cabinet with a printer by the glass.
  box(room, COUNTER, 1.6, 0.75, 0.5, -7.3, 0.375, -bz - 0.45);
  box(room, M.black, 0.5, 0.3, 0.4, -7.7, 0.9, -bz - 0.45);
  box(room, M.white, 0.48, 0.02, 0.3, -7.7, 1.06, -bz - 0.45, false);

  // Reception and its tree (first floor); upstairs the tree with a round bench.
  bigTree(room, 0, -1.0);
  if (fatherOffice) receptionCounter(room, 0, 0.3);
  else {
    for (const sx of [-1, 1]) rbox(room, SOFA, 1.2, 0.42, 0.5, sx * 1.4, 0.21, 0.3, 0.05);
  }
  // Plants everywhere, like the picture.
  for (const [x, z, t] of [
    [bx + 0.6, bz + 0.6, 1.2], [-CX - 0.55, bz + 0.6, 1], [CX + 0.55, bz + 0.6, 1],
    [-CX - 0.55, -CZ - 0.55, 0.8], [CX + 0.55, -CZ - 0.55, 0.8], [-CX - 0.55, CZ + 0.55, 0.8], [CX + 0.55, CZ + 0.55, 0.8],
    [bx + 0.6, -bz - 0.6, 1.1], [-bx - 0.6, -bz - 0.6, 1.1], [-CX + 0.5, NOTCH - 0.55, 1], [CX - 0.5, NOTCH - 0.55, 1],
    [-CX + 0.5, bz + 0.55, 1], [CX - 0.5, bz + 0.55, 1], [bx + 2.4, -CZ + 0.45, 0.8], [-bx - 2.4, CZ - 0.45, 0.8],
  ] as [number, number, number][]) plant(room, x, z, t);
  return room;
}

/** Everything fixed that people walk around (desks in use are added by the page). */
export function obstacles(L: Layout, fatherOffice = true): Rect[] {
  const out: Rect[] = [];
  const thin = 0.08;
  const wallRect = (ax: number, az: number, bx2: number, bz2: number, gaps: [number, number][] = []) => {
    const len = Math.hypot(bx2 - ax, bz2 - az);
    const ux = (bx2 - ax) / len;
    const uz = (bz2 - az) / len;
    const cuts = [0, ...gaps.flat(), len].sort((p, q) => p - q);
    for (let i = 0; i < cuts.length - 1; i++) {
      const t0 = cuts[i];
      const t1 = cuts[i + 1];
      if (gaps.some(([a, b]) => (t0 + t1) / 2 > Math.min(a, b) && (t0 + t1) / 2 < Math.max(a, b))) continue;
      const mid = (t0 + t1) / 2;
      out.push({x: ax + ux * mid, z: az + uz * mid, w: Math.abs(ux) > 0.5 ? t1 - t0 : thin, d: Math.abs(ux) > 0.5 ? thin : t1 - t0});
    }
  };
  for (const r of L.rooms ?? []) {
    const zEdge = r.z0 < 0 ? r.z1 : r.z0;
    const xEdge = r.x0 < 0 ? r.x1 : r.x0;
    const doorA: [number, number] = r.x0 < 0 ? [Math.abs(xEdge - r.x0) - 2.6, Math.abs(xEdge - r.x0) - 1.2] : [1.2, 2.6];
    wallRect(r.x0, zEdge, r.x1, zEdge, [doorA]);
    const lenB = Math.abs(r.z1 - r.z0);
    const doorB: [number, number] = r.z0 < 0 ? [lenB - 2.4, lenB - 1.0] : [1.0, 2.4];
    wallRect(xEdge, r.z0, xEdge, r.z1, [doorB]);
  }
  // Meeting room: table and its chairs, whiteboard.
  out.push({x: MEET.x, z: MEET.z, w: 5.6, d: 1.7});
  for (const sp of L.meetingSpots.slice(0, 12)) out.push({x: sp.pos.x, z: sp.pos.z, w: 0.5, d: 0.5});
  out.push({x: L.board.x, z: L.board.z + 0.05, w: 1.6, d: 0.3});
  // Break room: coffee counter, fridge, high table and stools, foosball, PlayStation stand, sofa, poufs.
  out.push({x: COFFEE_X, z: bz + 0.35, w: 3.0, d: 0.6});
  out.push({x: FRIDGE_X, z: bz + 0.4, w: 0.7, d: 0.66});
  out.push({x: BAR.x, z: BAR.z, w: 0.9, d: 0.9});
  for (const [dx, dz] of [[-0.62, -0.45], [0.62, 0.45], [0.55, -0.55]]) out.push({x: BAR.x + dx, z: BAR.z + dz, w: 0.4, d: 0.4});
  out.push({x: FOOS.x, z: FOOS.z, w: 1.3, d: 0.75});
  out.push({x: PS.tvX - 0.3, z: PS.z, w: 0.45, d: 1.85});
  out.push({x: PS.sofaX, z: PS.z, w: 0.85, d: 2.1});
  for (const dz of [-1.35, 1.35]) out.push({x: PS.sofaX + 0.75, z: PS.z + dz, w: 0.7, d: 0.7});
  // AI racks, Operations cabinet.
  out.push({x: -bx - 0.45, z: -bz - 3.25, w: 0.65, d: 2.0});
  out.push({x: -7.3, z: -bz - 0.45, w: 1.6, d: 0.5});
  // Tree, reception counter (or the benches upstairs).
  out.push({x: 0, z: -1.0, w: 1.8, d: 1.8});
  if (fatherOffice) {
    out.push(...counterRects(0, 0.3));
    out.push({x: L.father.chair.pos.x, z: L.father.chair.pos.z, w: 0.55, d: 0.55});
  } else {
    for (const sx of [-1, 1]) out.push({x: sx * 1.4, z: 0.3, w: 1.25, d: 0.55});
  }
  // Plants.
  for (const [x, z] of [
    [bx + 0.6, bz + 0.6], [-CX - 0.55, bz + 0.6], [CX + 0.55, bz + 0.6],
    [-CX - 0.55, -CZ - 0.55], [CX + 0.55, -CZ - 0.55], [-CX - 0.55, CZ + 0.55], [CX + 0.55, CZ + 0.55],
    [bx + 0.6, -bz - 0.6], [-bx - 0.6, -bz - 0.6], [-CX + 0.5, NOTCH - 0.55], [CX - 0.5, NOTCH - 0.55],
    [-CX + 0.5, bz + 0.55], [CX - 0.5, bz + 0.55], [bx + 2.4, -CZ + 0.45], [-bx - 2.4, CZ - 0.45],
  ]) out.push({x, z, w: 0.6, d: 0.6});
  // Outside the entrance (the notch) nobody walks.
  out.push({x: 0, z: (NOTCH + -bz) / 2 + 0.05, w: 2 * CX, d: -bz - NOTCH});
  return out;
}
