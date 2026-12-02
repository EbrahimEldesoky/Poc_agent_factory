// Walking paths that go around the furniture: a navigation grid over the floor, A* search, then
// "string pulling" so people walk in straight lines between corners instead of zig-zagging.
import * as THREE from 'three';

/** A footprint on the floor: centre, size, rotation around Y. */
export interface Rect { x: number; z: number; w: number; d: number; rot?: number; }

export class NavGrid {
  private readonly cell: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly x0: number;
  private readonly z0: number;
  /** With the walker's comfort margin around furniture. */
  private blocked: Uint8Array;
  /** The furniture itself (no margin): near a seat people squeeze past, never through. */
  private core: Uint8Array;
  /** Glass and thin walls: never crossed, not even next to a seat. */
  private thin: Uint8Array;
  private near: {c: number; r: number}[] = [];
  /** Exact start and goal: the walker's own chair or seat may be entered there. */
  private ends: {x: number; z: number}[] = [];

  constructor(width: number, depth: number, cell = 0.2) {
    this.cell = cell;
    this.cols = Math.ceil(width / cell);
    this.rows = Math.ceil(depth / cell);
    this.x0 = -width / 2;
    this.z0 = -depth / 2;
    this.blocked = new Uint8Array(this.cols * this.rows);
    this.core = new Uint8Array(this.cols * this.rows);
    this.thin = new Uint8Array(this.cols * this.rows);
    // Keep a margin along the walls.
    for (let c = 0; c < this.cols; c++) for (let r = 0; r < this.rows; r++) {
      if (c < 2 || r < 2 || c >= this.cols - 1 || r >= this.rows - 1) this.blocked[r * this.cols + c] = 1;
    }
  }

  /** Marks a footprint as an obstacle, grown by `margin` (the walker's radius). */
  block(rect: Rect, margin = 0.24): void {
    const cos = Math.cos(rect.rot ?? 0);
    const sin = Math.sin(rect.rot ?? 0);
    const hw = rect.w / 2 + margin;
    const hd = rect.d / 2 + margin;
    const reach = Math.hypot(hw, hd);
    const [c0, r0] = this.toCell(rect.x - reach, rect.z - reach);
    const [c1, r1] = this.toCell(rect.x + reach, rect.z + reach);
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r++) {
      for (let c = Math.max(0, c0); c <= Math.min(this.cols - 1, c1); c++) {
        const [wx, wz] = this.toWorld(c, r);
        const dx = wx - rect.x;
        const dz = wz - rect.z;
        // Into the rectangle's own frame (three.js rotation.y convention).
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        if (Math.abs(lx) <= hw && Math.abs(lz) <= hd) this.blocked[r * this.cols + c] = 1;
        // Thin walls (glass, 6 cm) must still fill at least one cell, or a path could slip through.
        // Their ends also reach 10 cm further: people go round a glass edge, they do not brush it.
        const thinW = Math.min(rect.w, rect.d) < 0.1;
        const cw = Math.max(rect.w / 2 + (thinW && rect.w > rect.d ? 0.1 : 0.04), this.cell * 0.75);
        const cd = Math.max(rect.d / 2 + (thinW && rect.d > rect.w ? 0.1 : 0.04), this.cell * 0.75);
        if (Math.abs(lx) <= cw && Math.abs(lz) <= cd) {
          this.core[r * this.cols + c] = 1;
          if (thinW) this.thin[r * this.cols + c] = 1;
        }
      }
    }
  }

  private toCell(x: number, z: number): [number, number] {
    return [Math.floor((x - this.x0) / this.cell), Math.floor((z - this.z0) / this.cell)];
  }

  private toWorld(c: number, r: number): [number, number] {
    return [this.x0 + (c + 0.5) * this.cell, this.z0 + (r + 0.5) * this.cell];
  }

  private free(c: number, r: number): boolean {
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return false;
    const i = r * this.cols + c;
    if (!this.blocked[i]) return true;
    if (this.thin[i]) return false; // glass: always around it, through the door
    // Within about 1.5 m of where someone sits down or gets up, only the furniture itself blocks,
    // except the seat itself (their own chair, the sofa seat they are taking).
    if (this.core[i]) {
      const [wx, wz] = this.toWorld(c, r);
      return this.ends.some((e) => Math.hypot(e.x - wx, e.z - wz) <= 0.42);
    }
    const reach = 1.5 / this.cell;
    return this.near.some((p) => (p.c - c) ** 2 + (p.r - r) ** 2 <= reach * reach);
  }

  /** Is this floor point clear of furniture (with the walker's margin)? */
  walkable(x: number, z: number): boolean {
    const [c, r] = this.toCell(x, z);
    return c >= 0 && r >= 0 && c < this.cols && r < this.rows && !this.blocked[r * this.cols + c];
  }

  /**
   * Does the straight segment stay off the furniture and glass themselves? Cells within 0.45 m of
   * `exempt` (the seat being reached) are allowed: that is where the walker sits down.
   */
  segmentClear(ax: number, az: number, bx: number, bz: number, exempt?: {x: number; z: number}): boolean {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (this.cell * 0.4)));
    for (let i = 1; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n;
      const z = az + ((bz - az) * i) / n;
      const [c, r] = this.toCell(x, z);
      if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return false;
      if (!this.core[r * this.cols + c]) continue;
      if (this.thin[r * this.cols + c]) return false;
      if (exempt && Math.hypot(x - exempt.x, z - exempt.z) < 0.45) continue;
      return false;
    }
    return true;
  }

  /** Nearest walkable cell (people start and end inside chairs, sofas, booths…). */
  private nearestFree(c: number, r: number): [number, number] | null {
    if (this.free(c, r)) return [c, r];
    for (let rad = 1; rad < 25; rad++) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad || !this.free(c + dc, r + dr)) continue;
        const d = dc * dc + dr * dr;
        if (d < bestD) {
          bestD = d;
          best = [c + dc, r + dr];
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** Straight walk between two floor points stays on walkable ground (sampled finer than a cell)? */
  private straight(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / (this.cell * 0.4)));
    for (let i = 1; i < n; i++) {
      const [c, r] = this.toCell(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n);
      if (!this.free(c, r)) return false;
    }
    return true;
  }

  /**
   * Path from `from` to `to` around obstacles, as world points (the last one is exactly `to`).
   * If the goal is walled in, goes as close as possible on foot, then steps in.
   */
  findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const s0 = this.toCell(from.x, from.z);
    const g0 = this.toCell(to.x, to.z);
    this.near = [{c: s0[0], r: s0[1]}, {c: g0[0], r: g0[1]}];
    this.ends = [{x: from.x, z: from.z}, {x: to.x, z: to.z}];
    const s = this.nearestFree(s0[0], s0[1]);
    const g = this.nearestFree(g0[0], g0[1]);
    if (!s || !g) return [to.clone()];
    const N = this.cols * this.rows;
    const gScore = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const start = s[1] * this.cols + s[0];
    const goal = g[1] * this.cols + g[0];
    gScore[start] = 0;
    // Small binary heap of [f, index].
    const heap: [number, number][] = [[0, start]];
    const push = (f: number, i: number) => {
      heap.push([f, i]);
      let k = heap.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heap[p][0] <= heap[k][0]) break;
        [heap[p], heap[k]] = [heap[k], heap[p]];
        k = p;
      }
    };
    const pop = (): [number, number] => {
      const top = heap[0];
      const last = heap.pop() as [number, number];
      if (heap.length) {
        heap[0] = last;
        let k = 0;
        for (;;) {
          const l = 2 * k + 1;
          const r = l + 1;
          let m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]];
          k = m;
        }
      }
      return top;
    };
    const h = (i: number) => Math.hypot((i % this.cols) - g[0], Math.floor(i / this.cols) - g[1]);
    const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    let found = false;
    // If the goal cell is walled in (a seat between a sofa and a table), walk to the closest
    // reachable cell and only take the last step into the seat.
    let best = start;
    let bestH = h(start);
    while (heap.length) {
      const [, cur] = pop();
      if (cur === goal) {
        found = true;
        break;
      }
      if (closed[cur]) continue;
      closed[cur] = 1;
      const hc = h(cur);
      if (hc < bestH) {
        bestH = hc;
        best = cur;
      }
      const c = cur % this.cols;
      const r = Math.floor(cur / this.cols);
      for (const [dc, dr, cost] of dirs) {
        const nc = c + dc;
        const nr = r + dr;
        if (!this.free(nc, nr)) continue;
        if (dc && dr && (!this.free(c + dc, r) || !this.free(c, r + dr))) continue; // no corner cutting
        const ni = nr * this.cols + nc;
        const ng = gScore[cur] + cost;
        if (ng < gScore[ni]) {
          gScore[ni] = ng;
          came[ni] = cur;
          push(ng + h(ni), ni);
        }
      }
    }
    const end = found ? goal : best;
    const cells: [number, number][] = [];
    for (let i = end; i !== -1; i = came[i]) cells.push([i % this.cols, Math.floor(i / this.cols)]);
    if (cells.length < 2) return [to.clone()];
    cells.reverse();
    // String pulling on the real positions (exact start, cell centres, exact goal): keep only the
    // corners needed so that every straight stretch stays on walkable ground and off the glass.
    const pts = [from.clone().setY(0), ...cells.map(([c, r]) => {
      const [x, z] = this.toWorld(c, r);
      return new THREE.Vector3(x, 0, z);
    }), to.clone()];
    const out: THREE.Vector3[] = [];
    let anchor = pts[0];
    for (let i = 2; i < pts.length - 1; i++) {
      if (!this.straight(anchor, pts[i])) {
        anchor = pts[i - 1];
        out.push(anchor);
      }
    }
    // The last stretch into the goal: if it cannot be straight, go through the last cell first.
    if (!this.straight(anchor, pts[pts.length - 1])) out.push(pts[pts.length - 2]);
    out.push(pts[pts.length - 1]);
    return out;
  }
}
