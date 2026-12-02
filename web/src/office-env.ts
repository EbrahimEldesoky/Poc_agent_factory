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
import type {Layout, Materials} from './office-scene.js';

const ENV = '/assets/env/';
const loader = new GLTFLoader();
const cache = new Map<string, Promise<THREE.Group>>();
function model(id: string): Promise<THREE.Group> {
  let p = cache.get(id);
  if (!p) {
    p = loader.loadAsync(`${ENV}${id}/${id}.gltf`).then((g) => {
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
      return g.scene;
    });
    cache.set(id, p);
  }
  return p.then((s) => s.clone());
}

function place(parent: THREE.Object3D, obj: THREE.Object3D, x: number, y: number, z: number, ry = 0, scale = 1): THREE.Object3D {
  obj.position.set(x, y, z);
  obj.rotation.y = ry;
  obj.scale.setScalar(scale);
  parent.add(obj);
  return obj;
}

function hide(room: THREE.Object3D, kind: string): void {
  room.traverse((o) => {
    if (o.userData.replaceable === kind) o.visible = false;
  });
}

function tex(url: string, repeat: [number, number], srgb: boolean): THREE.Texture {
  const t = new THREE.TextureLoader().load(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Real materials: brick wall, herringbone parquet, painted plaster, wooden tables. */
export function upgradeMaterials(M: Materials, L: Layout): void {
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
  // A satin, slightly darker oak: no glare from the lamps.
  M.floor.color.set(0xd2b896);
  M.floor.roughnessMap = null; // the texture's map makes some boards mirror-like under the lamps
  M.floor.roughness = 0.82;
  M.floor.envMapIntensity = 0.35;
  set(M.wall, 'painted_plaster_wall', [L.depth / 2.5, L.height / 2.5], 0.6);
  set(M.wood, 'wood_table_001', [1, 1]);
}

/** Real furniture placed around the loft; each piece hides the simple one it replaces once loaded. */
export function dressOffice(room: THREE.Group, L: Layout): void {
  const W = L.width;
  const D = L.depth;
  const bx = -W / 2;
  const bz = -D / 2;
  const add = (id: string, fn: (o: THREE.Group) => void, replaces?: string) => {
    model(id).then((o) => {
      fn(o);
      if (replaces) hide(room, replaces);
    }).catch((e) => console.warn('office: could not load', id, e));
  };
  // Industrial lamps hanging from the ceiling (their origin is the top of the cord).
  for (const [x, z] of (room.userData.lamps as [number, number][]) ?? []) {
    add('hanging_industrial_lamp', (o) => place(room, o, x, L.height - 0.05, z), 'lamp');
  }
  // Lounge: Chesterfield sofa against the brick wall, two armchairs facing it, a coffee table.
  add('sofa_02', (o) => place(room, o, L.sofa.x, 0, L.sofa.z + 0.1, 0, 1.0), 'sofa');
  add('ArmChair_01', (o) => place(room, o, L.sofaSpots[2].pos.x, 0, L.sofaSpots[2].pos.z + 0.05, Math.PI));
  add('ArmChair_01', (o) => place(room, o, L.sofaSpots[3].pos.x, 0, L.sofaSpots[3].pos.z + 0.05, Math.PI));
  add('modern_coffee_table_01', (o) => place(room, o, L.sofa.x, 0, L.sofa.z + 1.1, Math.PI / 2));
  // Coffee bar: high wooden table with stools, a coffee cart along the right.
  add('round_wooden_table_01', (o) => place(room, o, L.barTable.x, 0, L.barTable.z, 0, 0.8), 'hightable');
  for (const [dx, dz] of [[-0.62, -0.45], [0.62, 0.45], [0.55, -0.55]]) {
    add('bar_chair_round_01', (o) => place(room, o, L.barTable.x + dx, 0, L.barTable.z + dz));
  }
  add('CoffeeCart_01', (o) => place(room, o, W / 2 - 0.65, 0, bz + 3.9, -Math.PI / 2, 0.9));
  // Whiteboard next to the meeting table, facing it.
  add('standing_chalkboard_01', (o) => place(room, o, L.board.x, 0, L.board.z, -Math.PI / 2, 1.15), 'board');
  // Greenery: potted plants in corners, planter boxes along the work area.
  for (const [x, z] of (room.userData.plants as [number, number][]) ?? []) {
    add('potted_plant_02', (o) => place(room, o, x, 0, z, x * 1.7, 1.45));
  }
  const fp = room.userData.fatherPlant as [number, number] | undefined;
  if (fp) add('potted_plant_02', (o) => place(room, o, fp[0], 0, fp[1], 0.3, 1.4));
  const xs = L.desks.map((d) => d.x);
  if (xs.length) {
    const z = Math.min(...L.desks.map((d) => d.z)) - 1.35;
    for (let x = Math.min(...xs) - 0.6; x <= Math.max(...xs) + 0.7; x += 1.25) {
      add('planter_box_01', (o) => place(room, o, x, 0, z, 0, 1.2));
    }
  }
  // On the walls: a clock on the brick, framed pictures on the plaster wall, shelving by the booths.
  add('wall_clock', (o) => place(room, o, bx + W * 0.5, 3.15, bz + 0.03, 0, 1.3));
  add('hanging_picture_frame_01', (o) => place(room, o, bx + 0.03, 1.75, bz + D * 0.62, -Math.PI / 2));
  add('hanging_picture_frame_01', (o) => place(room, o, bx + 0.03, 1.75, bz + D * 0.62 + 1.0, -Math.PI / 2));
  add('steel_frame_shelves_02', (o) => place(room, o, bx + 7.9, 0, bz + 0.3));
}

/** Image-based lighting: soft, realistic reflections and fill light without any download. */
export function environment(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
}

/** Ambient occlusion (contact shadows in corners, under desks and people). Off on small or weak devices. */
export function makeComposer(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): EffectComposer {
  const size = renderer.getSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, {type: THREE.HalfFloatType, samples: 4});
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const ao = new GTAOPass(scene, camera, size.x, size.y);
  ao.updateGtaoMaterial({radius: 0.45, distanceExponent: 1.5, thickness: 1.2, scale: 1.1});
  ao.blendIntensity = 0.85;
  composer.addPass(ao);
  // Soft glow on the neon sign, the screens and the lamps (only the brightest pixels).
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.35, 0.5, 0.92));
  composer.addPass(new OutputPass());
  return composer;
}
