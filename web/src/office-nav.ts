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
        if (Math.abs(lx) <= rect.w / 2 + 0.04 && Math.abs(lz) <= rect.d / 2 + 0.04) this.core[r * this.cols + c] = 1;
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
    // Within about 1.5 m of where someone sits down or gets up, only the furniture itself blocks,
    // except the seat itself (their own chair, the sofa seat they are taking).
    if (this.core[i]) {
      const [wx, wz] = this.toWorld(c, r);
      return this.ends.some((e) => Math.hypot(e.x - wx, e.z - wz) <= 0.42);
    }
    const reach = 1.5 / this.cell;
    return this.near.some((p) => (p.c - c) ** 2 + (p.r - r) ** 2 <= reach * reach);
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

  /** Straight line between two cells stays on walkable ground? */
  private lineFree(a: [number, number], b: [number, number]): boolean {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2);
    for (let i = 1; i < n; i++) {
      const c = Math.round(a[0] + ((b[0] - a[0]) * i) / n);
      const r = Math.round(a[1] + ((b[1] - a[1]) * i) / n);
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
    // String pulling: keep only the corners needed to stay clear of obstacles.
    const corners: [number, number][] = [cells[0]];
    let anchor = cells[0];
    for (let i = 2; i < cells.length; i++) {
      if (!this.lineFree(anchor, cells[i])) {
        anchor = cells[i - 1];
        corners.push(anchor);
      }
    }
    corners.push(cells[cells.length - 1]);
    const pts = corners.slice(1).map(([c, r]) => {
      const [x, z] = this.toWorld(c, r);
      return new THREE.Vector3(x, 0, z);
    });
    pts.push(to.clone());
    return pts;
  }
}
