// The building: floors of at most 6 agents stacked like a real building (each floor is the same
// office, copied with shared geometry), and the staircase between floors. Everything made in code.
import * as THREE from 'three';
import {mergeStatic, type Layout} from './office-scene.js';
import type {Rect} from './office-nav.js';

/** Height of one storey in the building view: the room (3.6 m) plus the slab. */
export const STOREY = 4.1; // the room (3.6 m) and the slab under the next floor
const STEPS = 14;

/**
 * Where the staircase stands in a floor: right side, between the coffee bar and the meeting table.
 * Flights alternate between two lanes: the one going up from floor i lands, on floor i + 1, in the
 * opening next to the flight going further up.
 */
export function stairsSpot(L: Layout, floor: number): {upX: number; downX: number; z0: number; z1: number; w: number} {
  if (L.stairs) {
    const st = L.stairs;
    return {upX: st.lanes[floor % 2], downX: st.lanes[(floor + 1) % 2], z0: st.z0, z1: st.z1, w: st.w};
  }
  // A little towards the front: the back end must stay clear of the cabinet on the right wall.
  const zc = (L.barTable.z + L.meeting.z) / 2 + 0.6;
  const lanes = [L.width / 2 - 1.0, L.width / 2 - 2.3];
  return {upX: lanes[floor % 2], downX: lanes[(floor + 1) % 2], z0: zc + 1.7, z1: zc - 1.7, w: 1.1};
}

/** Floor areas the staircase takes (so people walk around it). */
export function stairsObstacles(L: Layout, floor: number, up: boolean, down: boolean): Rect[] {
  const s = stairsSpot(L, floor);
  const out: Rect[] = [];
  const z = (s.z0 + s.z1) / 2;
  const d = s.z0 - s.z1 + 0.2;
  if (up) out.push({x: s.upX, z, w: s.w + 0.2, d});
  if (down) out.push({x: s.downX, z, w: s.w + 0.2, d});
  return out;
}

function sign(text: string, sub: string, w = 512, h = 160): {sprite: THREE.Sprite; tex: THREE.CanvasTexture} {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = 'rgba(17, 22, 33, 0.86)';
  g.beginPath();
  g.roundRect(4, 4, w - 8, h - 8, 26);
  g.fill();
  g.fillStyle = '#ffffff';
  g.font = '600 58px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText(text, w / 2, sub ? 72 : h / 2 + 20, w - 40);
  if (sub) {
    g.fillStyle = '#b9c2d3';
    g.font = '400 32px system-ui, sans-serif';
    g.fillText(sub, w / 2, 122, w - 40);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({map: tex, depthTest: false, transparent: true}));
  sprite.renderOrder = 10;
  return {sprite, tex};
}

/**
 * One flight of stairs from y0 up one storey, plus its handrail. With `down`, the stairwell of the
 * flight coming from the floor below: a dark opening with a railing around it.
 */
export function buildStairs(L: Layout, floor: number, opts: {up: boolean; down: boolean; y0?: number; upLabel?: string; downLabel?: string}): THREE.Group {
  const g = new THREE.Group();
  const s = stairsSpot(L, floor);
  const y0 = opts.y0 ?? 0;
  const own: {dispose(): void}[] = [];
  g.userData.disposables = own;
  const steel = new THREE.MeshStandardMaterial({color: 0x2b2f36, roughness: 0.6, metalness: 0.4});
  const tread = new THREE.MeshStandardMaterial({color: 0xb98a5a, roughness: 0.75});
  own.push(steel, tread);
  const run = (s.z0 - s.z1) / STEPS;
  const rise = STOREY / STEPS; // a full storey: the flight lands exactly on the next floor
  const rail = (x: number, za: number, ya: number, zb: number, yb: number) => {
    const len = Math.hypot(zb - za, yb - ya);
    const geo = new THREE.BoxGeometry(0.05, 0.05, len);
    own.push(geo);
    const m = new THREE.Mesh(geo, steel);
    m.position.set(x, (ya + yb) / 2, (za + zb) / 2);
    m.rotation.x = Math.atan2(yb - ya, za - zb);
    g.add(m);
  };
  const post = (x: number, z: number, y: number, h = 1.0) => {
    const geo = new THREE.BoxGeometry(0.05, h, 0.05);
    own.push(geo);
    const m = new THREE.Mesh(geo, steel);
    m.position.set(x, y + h / 2, z);
    g.add(m);
  };

  if (opts.up) {
    // Treads: one instanced mesh (a single draw call) for the whole flight.
    const geo = new THREE.BoxGeometry(s.w, 0.06, run + 0.04);
    own.push(geo);
    const steps = new THREE.InstancedMesh(geo, tread, STEPS);
    const m = new THREE.Matrix4();
    for (let i = 0; i < STEPS; i++) {
      m.makeTranslation(s.upX, y0 + rise * (i + 1) - 0.03, s.z0 - run * (i + 0.5));
      steps.setMatrixAt(i, m);
    }
    steps.userData.stairs = 1;
    g.add(steps);
    // Steel stringers under the treads, and a handrail on the open side.
    for (const dx of [-s.w / 2, s.w / 2]) rail(s.upX + dx, s.z0, y0, s.z1, y0 + STOREY);
    const hx = s.upX - s.w / 2 - 0.03;
    rail(hx, s.z0, y0 + 0.95, s.z1, y0 + STOREY + 0.95);
    for (let i = 0; i <= STEPS; i += 4) post(hx, s.z0 - run * i, y0 + rise * i, 0.95);
    if (opts.upLabel) {
      const {sprite, tex} = sign(opts.upLabel, '');
      own.push(tex, sprite.material);
      sprite.scale.set(1.5, 0.47, 1);
      sprite.position.set(s.upX, y0 + 2.3, s.z0 + 0.2);
      sprite.userData.stairs = 1;
      g.add(sprite);
    }
  }

  if (opts.down) {
    // The opening of the flight coming up from below, and its railing on three sides.
    const geo = new THREE.PlaneGeometry(s.w, s.z0 - s.z1);
    own.push(geo);
    const dark = new THREE.MeshBasicMaterial({color: 0x15181d});
    own.push(dark);
    const hole = new THREE.Mesh(geo, dark);
    hole.rotation.x = -Math.PI / 2;
    hole.position.set(s.downX, y0 + 0.012, (s.z0 + s.z1) / 2);
    hole.userData.stairs = -1;
    g.add(hole);
    const xa = s.downX - s.w / 2 - 0.03;
    const xb = s.downX + s.w / 2 + 0.03;
    rail(xa, s.z0, y0 + 0.95, s.z1, y0 + 0.95);
    rail(xb, s.z0, y0 + 0.95, s.z1, y0 + 0.95);
    const back = new THREE.BoxGeometry(xb - xa, 0.05, 0.05);
    own.push(back);
    const bm = new THREE.Mesh(back, steel);
    bm.position.set(s.downX, y0 + 0.95, s.z1);
    g.add(bm);
    for (const x of [xa, xb]) for (const z of [s.z0, (s.z0 + s.z1) / 2, s.z1]) post(x, z, y0, 0.95);
    if (opts.downLabel) {
      const {sprite, tex} = sign(opts.downLabel, '');
      own.push(tex, sprite.material);
      sprite.scale.set(1.5, 0.47, 1);
      sprite.position.set(s.downX, y0 + 1.6, s.z0 + 0.2);
      sprite.userData.stairs = -1;
      g.add(sprite);
    }
  }
  return g;
}

export function disposeGroup(g: THREE.Object3D | null): void {
  if (!g) return;
  g.traverse((o) => {
    for (const d of (o.userData.disposables as {dispose(): void}[] | undefined) ?? []) d.dispose();
  });
  g.removeFromParent();
}

/**
 * Copy of an object that shares its geometry and materials (no new GPU data): the other floors of
 * the building are the real office, drawn again. Lights, particles and additive glows are left out
 * (they would cost on every floor), and so are hidden objects.
 */
export function shareClone(o: THREE.Object3D): THREE.Object3D | null {
  const any = o as THREE.Object3D & {isLight?: boolean; isPoints?: boolean; material?: THREE.Material | THREE.Material[]};
  if (any.isLight || any.isPoints || !o.visible) return null;
  const m = any.material;
  if (m && !Array.isArray(m) && m.blending === THREE.AdditiveBlending) return null;
  const ud = o.userData;
  o.userData = {}; // Object3D.copy deep-copies userData through JSON: keep the room's bookkeeping out
  const c = o.clone(false);
  o.userData = ud;
  c.userData = o.userData.agentId ? {agentId: o.userData.agentId} : {};
  for (const k of o.children) {
    const kc = shareClone(k);
    if (kc) c.add(kc);
  }
  return c;
}

/**
 * The whole building: the floor you are on stays the live one (at y = 0), the other floors are the
 * same office copied above and below it, with their agents seated at their desks. Built only while
 * the building view is open.
 */
export class Tower {
  readonly group = new THREE.Group();
  private boxes: THREE.Box3[] = [];
  private own: {dispose(): void}[] = [];
  private outline: THREE.LineSegments | null = null;
  private hover = -1;
  private current = 0;
  private readonly L: Layout;

  constructor(L: Layout) {
    this.L = L;
    this.group.visible = false;
  }

  get layoutRef(): Layout {
    return this.L;
  }

  /**
   * shells(k): what floor k is made of (the room of its kind and the building shell), copied.
   * fill: puts the agents of floor k (desks and seated people) in its group; returns what to dispose.
   */
  build(floors: number, current: number, shells: (k: number) => THREE.Object3D[], fill: (k: number, g: THREE.Group) => {dispose(): void}[]): void {
    this.clear();
    this.current = current;
    const L = this.L;
    const W = L.width;
    const D = L.depth;
    for (let k = 0; k < floors; k++) {
      const y = (k - current) * STOREY;
      this.boxes.push(new THREE.Box3(new THREE.Vector3(-W / 2 - 0.3, y - 0.5, -D / 2 - 0.3), new THREE.Vector3(W / 2 + 0.3, y + L.height, D / 2 + 0.3)));
      if (k !== current) {
        const g = new THREE.Group();
        g.position.y = y;
        for (const sh of shells(k)) {
          const c = shareClone(sh);
          if (c) g.add(c);
        }
        this.own.push(...fill(k, g));
        const st = buildStairs(L, k, {up: k < floors - 1, down: k > 0});
        this.own.push({dispose: () => disposeGroup(st)});
        g.add(st);
        // Nothing on these floors moves: merged per material (a few dozen draws per floor instead of
        // hundreds), and no matrices recomputed every frame.
        mergeStatic(g);
        this.own.push({dispose: () => { for (const d of (g.userData.disposables as {dispose(): void}[] | undefined) ?? []) d.dispose(); }});
        g.updateMatrixWorld(true);
        g.traverse((o) => { o.matrixAutoUpdate = false; });
        this.group.add(g);
      }
      // Floor number on the open front corner, like the sign of a real building.
      const {sprite, tex} = sign(`Floor ${k + 1}`, '', 320, 120);
      this.own.push(tex, sprite.material);
      sprite.scale.set(2.2, 0.82, 1);
      sprite.position.set(W / 2 + 0.9, y + L.height * 0.5, D / 2 + 0.9);
      this.group.add(sprite);
    }
    // Outline of the floor under the pointer.
    const og = new THREE.EdgesGeometry(new THREE.BoxGeometry(W + 0.7, L.height + 0.5, D + 0.7));
    const om = new THREE.LineBasicMaterial({color: 0x60a5fa});
    this.own.push(og, om);
    this.outline = new THREE.LineSegments(og, om);
    this.outline.visible = false;
    this.group.add(this.outline);
    this.hover = -1;
  }

  clear(): void {
    for (const d of this.own) d.dispose();
    this.own = [];
    this.boxes = [];
    this.outline = null;
    for (const c of [...this.group.children]) c.removeFromParent();
  }

  /** The floor under the pointer ray, or -1. */
  pick(ray: THREE.Ray): number {
    let best = -1;
    let dist = Infinity;
    const p = new THREE.Vector3();
    this.boxes.forEach((b, i) => {
      if (ray.intersectBox(b, p)) {
        const d = p.distanceTo(ray.origin);
        if (d < dist) {
          dist = d;
          best = i;
        }
      }
    });
    return best;
  }

  highlight(i: number): void {
    if (i === this.hover || !this.outline) return;
    this.hover = i;
    this.outline.visible = i >= 0;
    if (i >= 0) this.outline.position.set(0, (i - this.current) * STOREY + (this.L.height - 0.5) / 2, 0);
  }

  /** Three-quarter view of the whole building from the front-right corner. */
  view(aspect: number): {pos: THREE.Vector3; target: THREE.Vector3} {
    const n = this.boxes.length;
    const mid = ((n - 1) / 2 - this.current) * STOREY + this.L.height / 2;
    const h = n * STOREY;
    const span = Math.max(this.L.width * 1.15, h * 1.3) * Math.max(1, 1.3 / aspect);
    return {pos: new THREE.Vector3(span * 0.62, mid + span * 0.42, span * 0.95), target: new THREE.Vector3(0, mid - 0.5, 0)};
  }
}
