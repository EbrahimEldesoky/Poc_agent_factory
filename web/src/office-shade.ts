// Soft shadows without real-time shadows: a blurred dark patch under each piece of furniture and
// under each person, and a darker band where the walls meet the floor. Three draw calls in all
// (instanced), one tiny gradient made in code: the room looks grounded at almost no cost.
import * as THREE from 'three';
import type {Rect} from './office-nav.js';
import type {Layout} from './office-scene.js';

let blobTex: THREE.CanvasTexture | null = null;
let bandTex: THREE.CanvasTexture | null = null;

function gradient(radial: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const gr = radial ? g.createRadialGradient(32, 32, 4, 32, 32, 32) : g.createLinearGradient(0, 64, 0, 0);
  gr.addColorStop(0, 'rgba(0,0,0,1)');
  gr.addColorStop(radial ? 0.45 : 0.2, 'rgba(0,0,0,0.55)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function shadeMaterial(map: THREE.Texture, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({map, transparent: true, opacity, depthWrite: false, color: 0x000000,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2});
}

const FLAT = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/** Soft patches under the furniture (from the floor plan's obstacles). One draw call. */
export function furnitureShadows(rects: Rect[]): THREE.InstancedMesh {
  blobTex ??= gradient(true);
  const mat = shadeMaterial(blobTex, 0.32);
  const mesh = new THREE.InstancedMesh(FLAT, mat, Math.max(1, rects.length));
  mesh.count = rects.length;
  rects.forEach((r, i) => {
    q.setFromAxisAngle(UP, r.rot ?? 0);
    // A little larger than the piece: the shadow spreads under and around it.
    m4.compose(new THREE.Vector3(r.x, 0.014, r.z), q, new THREE.Vector3(r.w + 0.45, 1, r.d + 0.45));
    mesh.setMatrixAt(i, m4);
  });
  mesh.renderOrder = -1;
  mesh.userData.disposables = [mat];
  mesh.raycast = () => {}; // never in the way of a click
  return mesh;
}

/** A darker band where the brick and side walls meet the floor (on the floor and on the wall). */
export function wallShade(L: Layout): THREE.InstancedMesh {
  bandTex ??= gradient(false);
  const mat = shadeMaterial(bandTex, 0.38);
  const W = L.width;
  const D = L.depth;
  const band = 0.7;
  const parts: [THREE.Vector3, THREE.Euler, THREE.Vector3][] = [
    // On the floor, along the back wall and the left wall (dark at the wall, fading into the room).
    [new THREE.Vector3(0, 0.012, -D / 2 + band / 2), new THREE.Euler(0, Math.PI, 0), new THREE.Vector3(W, 1, band)],
    [new THREE.Vector3(-W / 2 + band / 2, 0.012, 0), new THREE.Euler(0, -Math.PI / 2, 0), new THREE.Vector3(D, 1, band)],
    // On the walls, just above the floor.
    [new THREE.Vector3(0, band / 2, -D / 2 + 0.012), new THREE.Euler(Math.PI / 2, 0, 0), new THREE.Vector3(W, 1, band)],
    [new THREE.Vector3(-W / 2 + 0.012, band / 2, 0), new THREE.Euler(Math.PI / 2, 0, -Math.PI / 2), new THREE.Vector3(D, 1, band)],
  ];
  // The modern floor has glass on the sides: only its solid back wall gets the band.
  if (L.rooms) parts.splice(1, 1), parts.splice(2, 1);
  const mesh = new THREE.InstancedMesh(FLAT, mat, parts.length);
  parts.forEach(([p, e, s], i) => {
    m4.compose(p, q.setFromEuler(e), s);
    mesh.setMatrixAt(i, m4);
  });
  mesh.renderOrder = -1;
  mesh.userData.disposables = [mat];
  mesh.raycast = () => {};
  return mesh;
}

/** Soft shadow under every person, following them as they walk. One draw call. */
export class PeopleShadows {
  readonly mesh: THREE.InstancedMesh;
  private readonly max: number;

  constructor(max = 32) {
    blobTex ??= gradient(true);
    this.max = max;
    const mat = shadeMaterial(blobTex, 0.42);
    this.mesh = new THREE.InstancedMesh(FLAT, mat, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    this.mesh.userData.disposables = [mat];
    this.mesh.raycast = () => {};
  }

  /** Positions of the people on view (hidden ones are left out). */
  update(people: {pos: THREE.Vector3; visible: boolean; seated: boolean}[]): void {
    let n = 0;
    for (const p of people) {
      if (!p.visible || n >= this.max || p.pos.y < -0.2 || p.pos.y > 0.4) continue; // not on this floor (stairs)
      const s = p.seated ? 0.85 : 0.7;
      m4.compose(new THREE.Vector3(p.pos.x, 0.016, p.pos.z), q.identity(), new THREE.Vector3(s, 1, s));
      this.mesh.setMatrixAt(n++, m4);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
