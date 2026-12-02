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
  // A satin, natural oak (less orange): soft reflections of the windows and lamps, no glare.
  M.floor.color.set(0xc8b6a2);
  M.floor.roughnessMap = null; // the texture's map makes some boards mirror-like under the lamps
  M.floor.roughness = 0.62;
  M.floor.envMapIntensity = 0.5;
  set(M.wall, 'painted_plaster_wall', [L.depth / 2.5, L.height / 2.5], 0.6);
  set(M.wood, 'wood_table_001', [1, 1]);
}

/** Real furniture placed around the loft; each piece hides the simple one it replaces once loaded. */
export function dressOffice(room: THREE.Group, L: Layout, onClock?: (clock: THREE.Object3D) => void): void {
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
  add('modern_coffee_table_01', (o) => place(room, o, L.sofa.x, 0, L.sofa.z + 1.3, Math.PI / 2));
  // Coffee bar: high wooden table with stools, a coffee cart along the right.
  add('round_wooden_table_01', (o) => place(room, o, L.barTable.x, 0, L.barTable.z, 0, 0.8), 'hightable');
  for (const [dx, dz] of BAR_STOOLS) {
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
  for (const [x, z] of L.planters) add('planter_box_01', (o) => place(room, o, x, 0, z, 0, 1.2));
  // The planter boxes are filled with greenery (the leaves of the potted plant, without its pot).
  model('potted_plant_02').then((plant) => {
    const leaves = plant.getObjectByName('potted_plant_02_leaves');
    if (!leaves) return;
    L.planters.forEach(([x, z], i) => {
      for (const dx of [-0.26, 0.26]) {
        const l = leaves.clone();
        place(room, l, x + dx, 0.38, z, i * 2.3 + dx * 5, 0.78 + ((i * 3 + (dx > 0 ? 1 : 0)) % 3) * 0.08);
      }
    });
  }).catch((e) => console.warn('office: could not load plants', e));
  // On the walls: a clock on the brick, framed pictures on the plaster wall, shelving by the booths.
  // The clock hangs above the coffee bar (not over the neon sign), and shows the real time.
  add('wall_clock', (o) => {
    place(room, o, W / 2 - 2.0, 2.75, bz + 0.03, 0, 1.3);
    onClock?.(o);
  });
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
  // The AO depth pass draws every mesh as solid: hair strands, leaves and glass would cast a halo.
  // Only opaque surfaces take part in it. The backdrop is left out too: a picture background is drawn
  // with a helper plane that the pass would otherwise render as a 2 m square in the middle of the room.
  const pass = ao as unknown as {overrideVisibility(): void; restoreVisibility(): void};
  const base = pass.overrideVisibility.bind(ao);
  const restore = pass.restoreVisibility.bind(ao);
  let background: THREE.Scene['background'] = null;
  pass.restoreVisibility = () => {
    restore();
    scene.background = background;
  };
  pass.overrideVisibility = () => {
    base();
    background = scene.background;
    scene.background = null;
    scene.traverse((o) => {
      if ((o as THREE.Sprite).isSprite) o.visible = false;
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m || !(o as THREE.Mesh).isMesh) return;
      if ((Array.isArray(m) ? m : [m]).some((x) => x.transparent || x.alphaTest > 0)) o.visible = false;
    });
  };
  composer.addPass(ao);
  // Soft glow on the neon sign, the screens and the lamps (only the brightest pixels).
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.4, 0.55, 0.9));
  composer.addPass(new OutputPass());
  return composer;
}
