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

/** Real materials: painted plaster on the walls, wood on the meeting table. */
export function upgradeMaterials(M: Materials, L: Layout): void {
  const r: [number, number] = [L.width / 2.5, L.height / 2.5];
  M.wall.map = tex(`${ENV}textures/painted_plaster_wall_diffuse.jpg`, r, true);
  M.wall.normalMap = tex(`${ENV}textures/painted_plaster_wall_nor_gl.jpg`, r, false);
  M.wall.normalScale.set(0.6, 0.6);
  M.wall.roughnessMap = tex(`${ENV}textures/painted_plaster_wall_rough.jpg`, r, false);
  M.wall.color.set(0xffffff);
  M.wall.needsUpdate = true;
  // The carpet should stay a deep blue under the reflections: it barely reflects anything.
  M.carpet.envMapIntensity = 0.25;
  M.carpet.color.set(0xb8c6d4);
  M.carpet.needsUpdate = true;
  M.wood.map = tex(`${ENV}textures/wood_table_001_diffuse.jpg`, [1, 1], true);
  M.wood.normalMap = tex(`${ENV}textures/wood_table_001_nor_gl.jpg`, [1, 1], false);
  M.wood.roughnessMap = tex(`${ENV}textures/wood_table_001_rough.jpg`, [1, 1], false);
  M.wood.needsUpdate = true;
}

/** Real furniture placed around the room; each piece hides the simple one it replaces once loaded. */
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
  // Pendant lamps over the work area (bottom of the shade at about 2.3 m).
  for (const [x, z] of (room.userData.pendants as [number, number][]) ?? []) {
    add('modern_ceiling_lamp_01', (o) => place(room, o, x, 2.08, z), 'lamp');
  }
  // Plants: where the simple one was, by the sofa, by the meeting table, by the kitchen.
  add('potted_plant_02', (o) => place(room, o, bx + 6.2, 0, bz + 0.5, 0, 1.5), 'plant');
  add('potted_plant_02', (o) => place(room, o, bx + 0.55, 0, bz + 3.4, 1.2, 1.3));
  add('potted_plant_02', (o) => place(room, o, L.meeting.x + 2.3, 0, L.meeting.z - 1.4, 2.1, 1.4));
  add('potted_plant_02', (o) => place(room, o, W / 2 - 0.6, 0, bz + 2.0, 0.6, 1.3));
  const fp = room.userData.fatherPlant as [number, number] | undefined;
  if (fp) add('potted_plant_02', (o) => place(room, o, fp[0], 0, fp[1], 0.3, 1.4));
  // Lounge: a real sofa along the left wall (facing the room), a coffee table in front.
  add('sofa_02', (o) => place(room, o, L.sofa.x - 0.05, 0, L.sofa.z, Math.PI / 2), 'sofa');
  add('modern_coffee_table_01', (o) => place(room, o, L.sofa.x + 1.25, 0, L.sofa.z));
  // Walls: framed pictures between the windows, a clock, shelving and a drawer cabinet.
  // The frame model faces -z: turned around to face the room.
  add('hanging_picture_frame_01', (o) => place(room, o, bx + W * 0.32, 1.75, bz + 0.03, Math.PI));
  add('hanging_picture_frame_01', (o) => place(room, o, bx + W * 0.8, 1.75, bz + 0.03, Math.PI));
  add('hanging_picture_frame_01', (o) => place(room, o, bx + 0.03, 1.7, bz + D * 0.4, -Math.PI / 2));
  add('wall_clock', (o) => place(room, o, bx + W * 0.55, 2.65, bz + 0.03, 0, 1.2));
  add('steel_frame_shelves_02', (o) => place(room, o, bx + 2.3, 0, bz + 0.3), 'smallShelf');
  add('drawer_cabinet', (o) => place(room, o, W / 2 - 0.3, 0, L.meeting.z - 2.6, -Math.PI / 2));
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
  composer.addPass(new OutputPass());
  return composer;
}
