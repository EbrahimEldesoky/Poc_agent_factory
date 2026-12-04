// Realistic environment for the 3D office: CC0 Poly Haven furniture and textures (assets/env/CREDITS.md),
// image-based reflections, and ambient occlusion. Everything degrades gracefully: if a file is missing,
// the simple furniture stays.
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/examples/jsm/postprocessing/RenderPass.js';
import {GTAOPass} from 'three/examples/jsm/postprocessing/GTAOPass.js';
import {OutputPass} from 'three/examples/jsm/postprocessing/OutputPass.js';
import {UnrealBloomPass} from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {BAR_STOOLS, type Layout, type Materials} from './office-scene.js';

const ENV = '/assets/env/';
const loader = new GLTFLoader();
const cache = new Map<string, Promise<THREE.Group>>();
const texCache = new Map<string, THREE.Texture>();

function simplifyPlantDirt(mesh: THREE.Mesh): void {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  if (!pos || pos.count < 1000) return;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (!bb) return;
  const cx = (bb.min.x + bb.max.x) * 0.5;
  const cy = (bb.min.y + bb.max.y) * 0.5;
  const cz = (bb.min.z + bb.max.z) * 0.5;
  const r = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) * 0.48;
  const disc = new THREE.CylinderGeometry(r, r * 0.9, 0.025, 20);
  disc.translate(cx, cy, cz);
  const uv = geo.getAttribute('uv');
  const discUv = disc.getAttribute('uv');
  if (uv && discUv && uv.count > 0) {
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const du = u1 - u0;
    const dv = v1 - v0;
    for (let i = 0; i < discUv.count; i++) {
      discUv.setXY(i, u0 + discUv.getX(i) * du, v0 + discUv.getY(i) * dv);
    }
  }
  geo.dispose();
  mesh.geometry = disc;
}

function optimizeMaterial(mat: THREE.Material): void {
  const p = mat as THREE.MeshPhysicalMaterial;
  // Transmission glass forces Three.js to re-render the entire opaque scene a second time every frame.
  // Clear alpha glass with environment reflections keeps the look for lamps and the clock at zero extra pass cost.
  if (p.transmission > 0) {
    p.transmission = 0;
    p.transparent = true;
    p.opacity = p.opacity < 0.95 ? Math.min(p.opacity, 0.28) : 0.18;
    p.depthWrite = false;
    p.roughness = Math.max(p.roughness, 0.08);
    p.needsUpdate = true;
  }
  const std = mat as THREE.MeshStandardMaterial;
  for (const t of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.emissiveMap, std.aoMap]) {
    if (t && t.anisotropy > 4) t.anisotropy = 4;
  }
}

const NO_CAST_SHADOW = new Set(['hanging_industrial_lamp', 'wall_clock', 'hanging_picture_frame_01']);

function loadProto(id: string): Promise<THREE.Group> {
  let p = cache.get(id);
  if (!p) {
    const cast = !NO_CAST_SHADOW.has(id);
    p = loader.loadAsync(`${ENV}${id}/${id}.gltf`).then((g) => {
      const seenMats = new Set<THREE.Material>();
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        if (id === 'potted_plant_02' && m.name === 'potted_plant_02_dirt') {
          simplifyPlantDirt(m);
          m.castShadow = false;
        } else {
          m.castShadow = cast;
        }
        m.receiveShadow = id !== 'hanging_industrial_lamp';
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat && !seenMats.has(mat)) {
            seenMats.add(mat);
            optimizeMaterial(mat);
          }
        }
      });
      return g.scene;
    });
    cache.set(id, p);
  }
  return p;
}

function place(parent: THREE.Object3D, obj: THREE.Object3D, x: number, y: number, z: number, ry = 0, scale = 1): THREE.Object3D {
  obj.position.set(x, y, z);
  obj.rotation.y = ry;
  obj.scale.setScalar(scale);
  parent.add(obj);
  return obj;
}

interface Placement { x: number; y: number; z: number; ry?: number; scale?: number; }

const _instPos = new THREE.Vector3();
const _instQuat = new THREE.Quaternion();
const _instScale = new THREE.Vector3();
const _instAxis = new THREE.Vector3(0, 1, 0);
const _instPlace = new THREE.Matrix4();
const _instFinal = new THREE.Matrix4();

function placeInstances(
  parent: THREE.Object3D,
  source: THREE.Object3D,
  placements: Placement[],
  opts: {ignoreRootTransform?: boolean; castShadow?: boolean; receiveShadow?: boolean} = {},
): void {
  if (!placements.length) return;
  const meshes: {mesh: THREE.Mesh; local: THREE.Matrix4}[] = [];
  if (opts.ignoreRootTransform && (source as THREE.Mesh).isMesh) {
    meshes.push({mesh: source as THREE.Mesh, local: new THREE.Matrix4()});
  } else {
    source.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(source.matrixWorld).invert();
    source.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshes.push({mesh: m, local: new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld)});
    });
  }
  for (const {mesh, local} of meshes) {
    const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, placements.length);
    inst.castShadow = opts.castShadow ?? mesh.castShadow;
    inst.receiveShadow = opts.receiveShadow ?? mesh.receiveShadow;
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      _instPos.set(p.x, p.y, p.z);
      _instQuat.setFromAxisAngle(_instAxis, p.ry ?? 0);
      _instScale.setScalar(p.scale ?? 1);
      _instPlace.compose(_instPos, _instQuat, _instScale);
      _instFinal.multiplyMatrices(_instPlace, local);
      inst.setMatrixAt(i, _instFinal);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    parent.add(inst);
  }
}

function hide(room: THREE.Object3D, kind: string): void {
  room.traverse((o) => {
    if (o.userData.replaceable === kind) o.visible = false;
  });
}

function tex(url: string, repeat: [number, number], srgb: boolean): THREE.Texture {
  const key = `${url}|${repeat[0]}|${repeat[1]}|${srgb ? 1 : 0}`;
  let t = texCache.get(key);
  if (!t) {
    t = new THREE.TextureLoader().load(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
    t.anisotropy = 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, t);
  }
  return t;
}

let proceduralCleaned = false;
/** Real materials: brick wall, herringbone parquet, painted plaster, wooden tables. */
export function upgradeMaterials(M: Materials, L: Layout): void {
  if (!proceduralCleaned) {
    proceduralCleaned = true;
    for (const m of [M.wall, M.wood, M.fabric, M.carpet]) {
      m.map?.dispose();
    }
  }
  const set = (m: THREE.MeshStandardMaterial, id: string, repeat: [number, number], normal = 1) => {
    m.map = tex(`${ENV}textures/${id}_diffuse.jpg`, repeat, true);
    m.normalMap = tex(`${ENV}textures/${id}_nor_gl.jpg`, repeat, false);
    m.normalScale.set(normal, normal);
    m.roughnessMap = tex(`${ENV}textures/${id}_rough.jpg`, repeat, false);
    m.color.set(0xffffff);
    m.needsUpdate = true;
  };
  set(M.brick, 'brick_wall_02', [L.width / 2.2, L.height / 2.2]);
  set(M.floor, 'herringbone_parquet', [L.width / 2.4, L.depth / 2.4], 0.8);
  // A satin, natural oak (less orange): soft reflections of the windows and lamps, no glare.
  M.floor.color.set(0xc8b6a2);
  M.floor.roughnessMap = null; // the texture's map makes some boards mirror-like under the lamps
  M.floor.roughness = 0.62;
  M.floor.envMapIntensity = 0.5;
  set(M.wall, 'painted_plaster_wall', [L.depth / 2.5, L.height / 2.5], 0.6);
  set(M.wood, 'wood_table_001', [1, 1]);
}

/** Real furniture placed around the loft; each piece hides the simple one it replaces once loaded. */
export function dressOffice(room: THREE.Group, L: Layout, onClock?: (clock: THREE.Object3D) => void, onReady?: () => void): void {
  const W = L.width;
  const D = L.depth;
  const bx = -W / 2;
  const bz = -D / 2;
  const alive = () => room.parent !== null;
  const addSingle = (id: string, fn: (o: THREE.Group) => void, replaces?: string) => {
    loadProto(id).then((proto) => {
      if (!alive()) return;
      fn(proto.clone());
      if (replaces) hide(room, replaces);
      onReady?.();
    }).catch((e) => console.warn('office: could not load', id, e));
  };
  const addBatch = (id: string, placements: Placement[], replaces?: string, opts?: {castShadow?: boolean; receiveShadow?: boolean}) => {
    if (!placements.length) return;
    loadProto(id).then((proto) => {
      if (!alive()) return;
      placeInstances(room, proto, placements, opts);
      if (replaces) hide(room, replaces);
      onReady?.();
    }).catch((e) => console.warn('office: could not load', id, e));
  };

  // Industrial lamps hanging from the ceiling (instanced into a single draw call).
  const lampList = ((room.userData.lamps as [number, number][]) ?? []).map(([x, z]) => ({x, y: L.height - 0.05, z}));
  addBatch('hanging_industrial_lamp', lampList, 'lamp', {castShadow: false, receiveShadow: false});

  // Lounge: Chesterfield sofa against the brick wall, two armchairs facing it, a coffee table.
  addSingle('sofa_02', (o) => place(room, o, L.sofa.x, 0, L.sofa.z + 0.1, 0, 1.0), 'sofa');
  addBatch('ArmChair_01', [
    {x: L.sofaSpots[2].pos.x, y: 0, z: L.sofaSpots[2].pos.z + 0.05, ry: Math.PI},
    {x: L.sofaSpots[3].pos.x, y: 0, z: L.sofaSpots[3].pos.z + 0.05, ry: Math.PI},
  ]);
  addSingle('modern_coffee_table_01', (o) => place(room, o, L.sofa.x, 0, L.sofa.z + 1.3, Math.PI / 2));

  // Coffee bar: high wooden table with stools, a coffee cart along the right.
  addSingle('round_wooden_table_01', (o) => place(room, o, L.barTable.x, 0, L.barTable.z, 0, 0.8), 'hightable');
  addBatch('bar_chair_round_01', BAR_STOOLS.map(([dx, dz]) => ({x: L.barTable.x + dx, y: 0, z: L.barTable.z + dz})));
  addSingle('CoffeeCart_01', (o) => place(room, o, W / 2 - 0.65, 0, bz + 3.9, -Math.PI / 2, 0.9));

  // Whiteboard next to the meeting table, facing it.
  addSingle('standing_chalkboard_01', (o) => place(room, o, L.board.x, 0, L.board.z, -Math.PI / 2, 1.15), 'board');

  // Greenery: potted plants in corners, planter boxes along the work area.
  const plantPlacements: Placement[] = ((room.userData.plants as [number, number][]) ?? [])
    .map(([x, z]) => ({x, y: 0, z, ry: x * 1.7, scale: 1.45}));
  const fp = room.userData.fatherPlant as [number, number] | undefined;
  if (fp) plantPlacements.push({x: fp[0], y: 0, z: fp[1], ry: 0.3, scale: 1.4});
  addBatch('potted_plant_02', plantPlacements);
  addBatch('planter_box_01', L.planters.map(([x, z]) => ({x, y: 0, z, scale: 1.2})));

  // The planter boxes are filled with greenery (all leaf clusters instanced in one draw call).
  if (L.planters.length) {
    loadProto('potted_plant_02').then((plant) => {
      if (!alive()) return;
      const leaves = plant.getObjectByName('potted_plant_02_leaves');
      if (!leaves) return;
      const leafPlacements: Placement[] = [];
      L.planters.forEach(([x, z], i) => {
        for (const dx of [-0.26, 0.26]) {
          leafPlacements.push({
            x: x + dx, y: 0.38, z,
            ry: i * 2.3 + dx * 5,
            scale: 0.78 + ((i * 3 + (dx > 0 ? 1 : 0)) % 3) * 0.08,
          });
        }
      });
      placeInstances(room, leaves, leafPlacements, {ignoreRootTransform: true, castShadow: false, receiveShadow: true});
      onReady?.();
    }).catch((e) => console.warn('office: could not load plants', e));
  }

  // On the walls: a clock on the brick, framed pictures on the plaster wall, shelving by the booths.
  addSingle('wall_clock', (o) => {
    place(room, o, W / 2 - 2.0, 2.75, bz + 0.03, 0, 1.3);
    onClock?.(o);
  });
  addBatch('hanging_picture_frame_01', [
    {x: bx + 0.03, y: 1.75, z: bz + D * 0.62, ry: -Math.PI / 2},
    {x: bx + 0.03, y: 1.75, z: bz + D * 0.62 + 1.0, ry: -Math.PI / 2},
  ], undefined, {castShadow: false, receiveShadow: true});
  addSingle('steel_frame_shelves_02', (o) => place(room, o, bx + 7.9, 0, bz + 0.3));
}

/** Image-based lighting: soft, realistic reflections and fill light without any download. */
export function environment(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new RoomEnvironment();
  scene.environment = pmrem.fromScene(envScene, 0.04).texture;
  scene.environmentIntensity = 0.55;
  envScene.dispose();
  pmrem.dispose();
}

const aoRefreshers = new WeakMap<EffectComposer, () => void>();
const passDisposers = new WeakMap<EffectComposer, () => void>();

export function refreshAOCache(composer: EffectComposer | null): void {
  if (composer) aoRefreshers.get(composer)?.();
}

export function disposeComposer(composer: EffectComposer | null): void {
  if (!composer) return;
  passDisposers.get(composer)?.();
  passDisposers.delete(composer);
  aoRefreshers.delete(composer);
  composer.dispose();
}

/** Ambient occlusion (contact shadows in corners, under desks and people). */
export function makeComposer(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): EffectComposer {
  const size = renderer.getSize(new THREE.Vector2());
  const pr = renderer.getPixelRatio();
  const target = new THREE.WebGLRenderTarget(
    Math.max(1, Math.round(size.x * pr)),
    Math.max(1, Math.round(size.y * pr)),
    {type: THREE.HalfFloatType, samples: 2},
  );
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));

  const ao = new GTAOPass(scene, camera, Math.max(1, Math.round(size.x * pr * 0.5)), Math.max(1, Math.round(size.y * pr * 0.5)));
  ao.updateGtaoMaterial({radius: 0.45, distanceExponent: 1.5, thickness: 1.2, scale: 1.1, samples: 8});
  ao.updatePdMaterial({samples: 8, rings: 2});
  ao.blendIntensity = 0.85;
  const aoSetSize = ao.setSize.bind(ao);
  ao.setSize = (w: number, h: number) => aoSetSize(Math.max(1, Math.round(w * 0.5)), Math.max(1, Math.round(h * 0.5)));

  // Cache objects excluded from the AO depth pass instead of calling scene.traverse() three times per frame.
  let skipList: THREE.Object3D[] = [];
  let savedVis: boolean[] = [];
  let dirty = true;
  const rebuildSkip = () => {
    skipList = [];
    scene.traverse((o) => {
      if ((o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Sprite).isSprite) {
        skipList.push(o);
        return;
      }
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m || !(o as THREE.Mesh).isMesh) return;
      if ((Array.isArray(m) ? m : [m]).some((x) => x.transparent || x.alphaTest > 0)) skipList.push(o);
    });
    savedVis = new Array(skipList.length);
    dirty = false;
  };
  aoRefreshers.set(composer, () => { dirty = true; });

  const pass = ao as unknown as {overrideVisibility(): void; restoreVisibility(): void};
  let background: THREE.Scene['background'] = null;
  pass.restoreVisibility = () => {
    for (let i = 0; i < skipList.length; i++) skipList[i].visible = savedVis[i];
    scene.background = background;
  };
  pass.overrideVisibility = () => {
    if (dirty) rebuildSkip();
    background = scene.background;
    scene.background = null;
    for (let i = 0; i < skipList.length; i++) {
      savedVis[i] = skipList[i].visible;
      skipList[i].visible = false;
    }
  };
  composer.addPass(ao);

  // Soft glow on the neon sign, the screens and the lamps (only the brightest pixels).
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.4, 0.55, 0.9);
  composer.addPass(bloom);
  const outPass = new OutputPass();
  composer.addPass(outPass);

  composer.setSize(size.x, size.y);
  passDisposers.set(composer, () => {
    ao.dispose();
    bloom.dispose();
    outPass.dispose();
  });
  return composer;
}
