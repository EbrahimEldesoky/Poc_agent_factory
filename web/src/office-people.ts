// Realistic people for the 3D office: Microsoft Rocketbox avatars (MIT, see assets/people/LICENSE-Rocketbox.md)
// with motion-captured animations. They replace the simple characters once their files are loaded.
import * as THREE from 'three';
import {GLTFLoader, type GLTF} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {clone} from 'three/examples/jsm/utils/SkeletonUtils.js';
import type {Pose} from './office-scene.js';

const BASE = '/assets/people/';
/**
 * Alternating women and men, so a small team already looks varied. Everyday office clothes (jeans,
 * t-shirts, sweaters, an open shirt, a denim jacket): nobody wears a suit in a 2026 tech office.
 */
export const AVATARS = [
  'casual_female_01', 'casual_male_01', 'casual_female_02', 'casual_male_02',
  'casual_female_03', 'casual_male_03', 'casual_female_04', 'casual_male_04',
];
/** Agent Father: the senior one, smart casual (a grey sweater and chinos). */
export const FATHER_AVATAR = 'casual_senior_01';

/** Which captured clip plays for each pose (the same names exist for both genders). */
const CLIP: Record<Pose, string[]> = {
  type: ['sit_table_idle_neutral_01'],
  think: ['sit_table_gestic_thoughtful'],
  idle: ['sit_table_breathe_01', 'sit_table_idle_look_around'],
  lean: ['sit_chair_idle_relaxed_01', 'sit_chair_breathe_01'],
  cheer: ['cheer_01'],
  slump: ['sit_table_gestic_shrug_01'],
  paused: ['sit_chair_idle_waiting_01'],
  walk: ['walk_neutral'],
  drink: ['drink_drinking'],
  stand: ['idle_breathe_01'],
  stretch: ['idle_stretch_arms_01'],
  sleep: ['sit_chair_idle_relaxed_01'],
  wave: ['wave_01'],
  dance: ['dancing_neutral'],
  listen: ['sit_table_breathe_01', 'sit_table_idle_look_around'],
  phone: ['cell_phone_talk_01', 'cell_phone_textmessage'],
  present: ['gestic_presentation_left_01'],
  talk: ['gestic_talk_neutral_01'],
  hear: ['gestic_listen_neutral_01'],
  foos: ['work_table'], // leaning over the table, hands on it: the base for playing foosball
};
/** Seated poses whose clip is a standing one would make the person float: use a seated clip instead. */
const SEATED_FALLBACK: Partial<Record<Pose, string>> = {cheer: 'sit_table_idle_neutral_01', wave: 'sit_table_breathe_01'};

/** Distance the captured walk covers per second (1.5 m per 1.1 s cycle). */
const WALK_CLIP_SPEED = 1.36;
const inPlaceDone = new WeakSet<THREE.AnimationClip>();

/**
 * Removes the travel baked into a clip's root (the capture walks 1.5 m forward per loop): without
 * this the person would slide forward and jump back every cycle, on top of the office moving them.
 * The drift from first to last frame is removed linearly, so the natural bob and sway stay.
 */
function inPlace(clip: THREE.AnimationClip): THREE.AnimationClip {
  if (inPlaceDone.has(clip)) return clip; // clips are shared by every person of the same gender
  for (const t of clip.tracks) {
    if (!/^Bip0\d\.position$/.test(t.name)) continue;
    const n = t.times.length;
    if (n < 2) continue;
    const span = t.times[n - 1] - t.times[0] || 1;
    for (let i = 0; i < 3; i++) {
      const drift = t.values[(n - 1) * 3 + i] - t.values[i];
      if (Math.abs(drift) < 5) continue; // under 5 cm: a natural shift, keep it
      for (let k = 0; k < n; k++) t.values[k * 3 + i] -= drift * ((t.times[k] - t.times[0]) / span);
    }
  }
  inPlaceDone.add(clip);
  return clip;
}

const loader = new GLTFLoader();
const cache = new Map<string, Promise<GLTF>>();
const load = (name: string) => {
  let p = cache.get(name);
  if (!p) cache.set(name, (p = loader.loadAsync(BASE + name + '.glb')));
  return p;
};

export class Person {
  root = new THREE.Group();
  meshes: THREE.Mesh[] = [];
  private body: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private clips = new Map<string, THREE.AnimationClip>();
  private poseClips = new Map<Pose, string[]>();
  private current: THREE.AnimationAction | null = null;
  private currentName = '';
  private variantUntil = 0;
  private head: THREE.Object3D | null = null;
  private bones: Record<string, THREE.Object3D | undefined> = {};

  constructor(avatar: GLTF, anims: GLTF, agentId: string) {
    const body = clone(avatar.scene);
    this.body = body;
    body.scale.setScalar(0.01); // Rocketbox works in centimetres
    this.root.add(body);
    body.updateMatrixWorld(true);
    body.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        if (m.isSkinnedMesh) {
          m.computeBoundingSphere();
          if (m.boundingSphere) m.boundingSphere.radius = Math.max(m.boundingSphere.radius, 175);
          m.frustumCulled = true;
        }
        m.userData.agentId = agentId;
        this.meshes.push(m);
      }
    });
    for (const name of ['Bip01_Head', 'Bip01_L_Forearm', 'Bip01_R_Forearm', 'Bip01_L_Hand', 'Bip01_R_Hand', 'Bip01_Neck']) {
      this.bones[name] = body.getObjectByName(name);
    }
    this.head = this.bones.Bip01_Head ?? null;
    this.mixer = new THREE.AnimationMixer(body);
    for (const c of anims.animations) this.clips.set(c.name, inPlace(c));
    for (const pose of Object.keys(CLIP) as Pose[]) {
      const valid = CLIP[pose].filter((n) => this.clips.has(n));
      if (!valid.length) valid.push(CLIP.stand[0]);
      this.poseClips.set(pose, valid);
    }
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.body);
  }

  /** Walking: the legs follow the real ground speed (the office moves the person, not the clip). */
  setWalkSpeed(metersPerSecond: number): void {
    if (this.currentName === 'walk_neutral' && this.current) this.current.timeScale = metersPerSecond / WALK_CLIP_SPEED;
  }

  /** Same contract as the simple Character: called every frame with the pose the agent's state asks for. */
  animate(pose: Pose, t: number, dt: number, phase: number, seated: boolean): void {
    // Only the clips this gender has (e.g. women text rather than phone in Rocketbox).
    const variants = this.poseClips.get(pose) ?? CLIP.stand;
    let name = variants[0];
    if (seated && SEATED_FALLBACK[pose]) name = SEATED_FALLBACK[pose] as string;
    if (!seated || !SEATED_FALLBACK[pose]) {
      if (variants.length > 1) {
        if (t > this.variantUntil || !variants.includes(this.currentName)) {
          name = variants[Math.floor((t * 0.37 + phase) % variants.length)];
          this.variantUntil = t + 10 + ((phase * 7) % 6);
        } else {
          name = this.currentName;
        }
      }
    }
    if (name !== this.currentName) this.play(name, pose === 'walk' ? 0.25 : 0.45);
    this.mixer.update(dt);
    this.overlay(pose, t, phase);
  }

  private play(name: string, fade: number): void {
    const clip = this.clips.get(name);
    if (!clip) return;
    const next = this.mixer.clipAction(clip);
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (this.current && this.current !== next) this.current.fadeOut(fade);
    this.current = next;
    this.currentName = name;
  }

  /** Small procedural touches on top of the captured motion (typing fingers, a nodding nap). */
  private overlay(pose: Pose, t: number, phase: number): void {
    if (pose === 'type') {
      // Typing: quick alternating taps of the forearms and hands, on top of the seated clip.
      const a = Math.sin(t * 16 + phase) * 0.05;
      const b = Math.sin(t * 16 + phase + 1.9) * 0.05;
      this.bones.Bip01_L_Hand?.rotateZ(a);
      this.bones.Bip01_R_Hand?.rotateZ(b);
      this.bones.Bip01_L_Forearm?.rotateZ(a * 0.5);
      this.bones.Bip01_R_Forearm?.rotateZ(b * 0.5);
    } else if (pose === 'foos') {
      // Foosball: quick twists of the wrists on the rod handles, a little body sway.
      const a = Math.sin(t * 9 + phase) * 0.35;
      this.bones.Bip01_L_Hand?.rotateX(a);
      this.bones.Bip01_R_Hand?.rotateX(-a);
      this.bones.Bip01_L_Forearm?.rotateZ(Math.sin(t * 4 + phase) * 0.08);
      this.bones.Bip01_R_Forearm?.rotateZ(Math.cos(t * 4 + phase) * 0.08);
    } else if (pose === 'sleep') {
      // Napping: head dropped forward, slow breathing.
      this.bones.Bip01_Neck?.rotateZ(0.35);
      this.head?.rotateZ(0.3 + Math.sin(t * 1.2) * 0.03);
    }
  }

  headWorld(out: THREE.Vector3): THREE.Vector3 {
    if (this.head) {
      this.head.getWorldPosition(out);
      out.y += 0.14;
      return out;
    }
    this.root.getWorldPosition(out);
    out.y += 1.7;
    return out;
  }
}

/** Loads (once) the avatar and its gender's clips, then builds a person for an agent. */
export async function makePerson(index: number, agentId: string, avatarName?: string): Promise<Person> {
  const avatar = avatarName ?? AVATARS[index % AVATARS.length];
  const [a, c] = await Promise.all([load(avatar), load(avatar.includes('female') ? 'anims_female' : 'anims_male')]);
  return new Person(a, c, agentId);
}
