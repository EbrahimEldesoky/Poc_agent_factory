// 3D AI Office: every character is a real agent; every status, screen and feed line comes from
// GET /api/office (agent state + events read from the runtime's own transcript). Nothing is faked:
// ambient moves (coffee, stretching) only happen while an agent is really idle, and stop the
// moment a real event arrives.
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {Materials, computeLayout, buildRoom, addDesk, disposeRoom, Character, obstacles, type Layout, type DeskParts, type Pose, type Spot} from './office-scene.js';
import {makePerson, FATHER_AVATAR} from './office-people.js';
import {NavGrid} from './office-nav.js';
import {environment, upgradeMaterials, dressOffice, makeComposer, disposeComposer, refreshAOCache} from './office-env.js';
import {Atmosphere, type Mood} from './office-atmo.js';
import {
  applyMentionInsertion,
  filterMentionCandidates,
  findMentionTrigger,
  parseMentionRouting,
  type MentionCandidate,
  type MentionTrigger,
} from './office-mentions.js';
import type {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js';

/** A simple character (instant) or a realistic person (once its files are loaded): same interface. */
type Body = Pick<Character, 'root' | 'meshes' | 'animate' | 'headWorld'> & {setWalkSpeed?: (v: number) => void; dispose?: () => void};

// ---------------------------------------------------------------- API types
type Status = 'working' | 'thinking' | 'searching' | 'waiting' | 'completed' | 'failed' | 'paused' | 'starting' | 'stopping' | 'unavailable';
interface Ev {
  id: number; agent_id: string; ts: string; kind: string; text: string; tool: string | null;
  error: boolean; reasoning: boolean; search?: {query: string | null; url: string | null}; args?: string; progress?: number;
}
interface OfficeAgent {
  id: string; name: string; job: string; runtime: string; model: string; channel_account: string | null;
  state: string; state_reason: string | null; status: Status; status_detail: string; live: boolean; live_reason: string | null;
  current_task: {text: string; ts: string} | null; current_action: Ev | null;
  last_completed: {task: string | null; reply: string; ts: string} | null; last_search: Ev | null;
  completed_count: number; progress: number | null;
}
interface Father {
  status: Status; status_detail: string; live: boolean; live_reason: string | null; chat_id: string | null;
  current_task: string | null; question: string | null; pending: {id: string; action: string; title: string}[];
  last_applied: {title: string; ts: string} | null; last_user: string | null; last_reply: string | null;
  events: Ev[]; cursor: number;
}
interface Snapshot {
  server_time: string; agents: OfficeAgent[]; events: Ev[]; cursor: number; stats: {agents: number; active: number; completed_tasks: number};
  agent_father?: Father;
}
const FATHER = 'agent-father';

const STATUS_LABEL: Record<Status, string> = {
  working: 'Working', thinking: 'Thinking', searching: 'Searching the web', waiting: 'Waiting', completed: 'Completed',
  failed: 'Failed', paused: 'Paused', starting: 'Starting', stopping: 'Stopping', unavailable: 'Unavailable',
};
const KIND_LABEL: Record<string, [string, string]> = {
  'task.started': ['📩', 'Message received'],
  'agent.thinking': ['💭', 'Thinking'],
  'agent.action_started': ['🛠', 'Action started'],
  'agent.action_completed': ['✔︎', 'Action finished'],
  'agent.completed': ['✅', 'Replied'],
  'agent.failed': ['⚠️', 'Failed'],
};
const COLORS = ['#5b9bf8', '#e8590c', '#2b8a3e', '#ae3ec9', '#1098ad', '#d6336c', '#f08c00', '#748ffc', '#0ca678', '#b159d6', '#e04f4f', '#9aa4b4'];
const RUNTIME = (r: string) => (r === 'hermes' ? 'Hermes' : 'OpenClaw');

// ---------------------------------------------------------------- small helpers
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c] as string));
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);
const hhmmss = (iso: string) => new Date(iso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'});
function ago(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(iso).toLocaleString();
}
const initials = (n: string) => n.split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase();

async function api<T>(path: string): Promise<T> {
  const r = await fetch('/api' + path, {credentials: 'same-origin'});
  if (r.status === 401) {
    location.href = '/login';
    throw new Error('Not signed in');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as {detail?: string}).detail || `HTTP ${r.status}`);
  return data as T;
}

// ---------------------------------------------------------------- settings (per viewer, browser only)
const settings = {ambient: true, labels: true, shadows: true, quality: innerWidth > 820, coffeeTalk: false, name: 'AI Office', mood: 'live' as Mood};
try {
  Object.assign(settings, JSON.parse(localStorage.getItem('af-office') || '{}'));
} catch { /* private mode: defaults */ }
const saveSettings = () => {
  try {
    localStorage.setItem('af-office', JSON.stringify(settings));
  } catch { /* ignore */ }
};

// ---------------------------------------------------------------- renderer, camera, controls
const stage = $('#stage');
let viewW = innerWidth;
let viewH = innerHeight;
const targetDpr = () => Math.min(devicePixelRatio || 1, 1.5);
const renderer = new THREE.WebGLRenderer({antialias: true, powerPreference: 'high-performance'});
renderer.setPixelRatio(targetDpr());
renderer.setSize(viewW, viewH);
renderer.shadowMap.enabled = settings.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, viewW / viewH, 0.1, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = 1.38;
controls.minDistance = 2.5;
controls.maxDistance = 45;
controls.screenSpacePanning = false;

const hemi = new THREE.HemisphereLight(0xffffff, 0x7f93a8, 0.7);
scene.add(hemi);
environment(renderer, scene);
let composer: EffectComposer | null = settings.quality ? makeComposer(renderer, scene, camera) : null;
const sun = new THREE.DirectionalLight(0xfff6ea, 1.9);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
const fill = new THREE.DirectionalLight(0xdbe8ff, 0.45);
fill.position.set(-10, 8, 12);
scene.add(fill);
// Time of day (your local clock by default), the city outside, sun shafts, lamp glow, steam.
const atmo = new Atmosphere(scene, renderer, {sun, fill, hemi});
atmo.mood = ['live', 'day', 'golden', 'night'].includes(settings.mood) ? settings.mood : 'live';

const M = new Materials();
let layout: Layout = computeLayout(0);
let roomGroup: THREE.Group | null = null;
let deskGroup = new THREE.Group();
scene.add(deskGroup);

/** Opening shot, once per visit: the camera swoops down from high above the building onto the office. */
function intro(pos: THREE.Vector3, target: THREE.Vector3): void {
  let seen = false;
  try {
    seen = sessionStorage.getItem('af-office-intro') === '1';
    sessionStorage.setItem('af-office-intro', '1');
  } catch { /* private mode: play it */ }
  if (seen || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const from = pos.clone().sub(target).applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.9).multiplyScalar(1.7).add(target);
  from.y = pos.y * 1.9;
  camera.position.copy(from);
  controls.target.copy(target).add(new THREE.Vector3(0, 0, -1.5));
  // Starts on the next frame (after the layout's own camera setup).
  requestAnimationFrame(() => {
    flight = {from: from.clone(), to: pos.clone(), tFrom: controls.target.clone(), tTo: target.clone(), start: performance.now(), ms: 3200};
  });
}

function defaultView(L: Layout): {pos: THREE.Vector3; target: THREE.Vector3} {
  // Three-quarter view from the front-right corner, like the reference picture.
  const span = Math.max(L.width, L.depth * 1.3);
  const aspect = Math.min(1.6, Math.max(0.6, innerWidth / innerHeight));
  const k = 0.62 * (1.6 / aspect) ** 0.6;
  // On tall screens, centre on the desks (where the agents are) rather than on the whole room.
  const deskX = L.desks.length ? L.desks.reduce((sum, d) => sum + d.x, 0) / L.desks.length : 0;
  const tx = THREE.MathUtils.lerp(-L.width * 0.04, deskX, aspect < 1 ? 0.85 : 0.2);
  // Shifted toward the front so the meeting table stays above the talk bar.
  const dz = L.depth * 0.12;
  return {pos: new THREE.Vector3(tx + L.width * 0.26, span * k, L.depth * 0.32 + span * k * 0.62 + dz), target: new THREE.Vector3(tx, 0, -L.depth * 0.12 + dz)};
}

// ---------------------------------------------------------------- per-agent visual state
type Place = 'desk' | 'coffee' | 'meeting' | 'sofa' | 'father' | 'booth' | 'board' | 'bar' | 'foos';
type Gesture = 'wave' | 'dance' | 'stretch' | 'cheer';
interface Seat {
  agent: OfficeAgent;
  index: number;
  color: string;
  desk: DeskParts;
  ch: Body;
  label: HTMLDivElement;
  bubble: HTMLDivElement;
  ring: THREE.Mesh;
  screenSig: string;
  place: Place;              // where the character is, or is walking to
  spot: Spot | null;         // its place there (null at its own desk)
  path: THREE.Vector3[];
  stayUntil: number;         // an ambient visit ends by itself; 0 = stays (user order)
  ordered: boolean;          // the current place was asked by the user
  asleep: boolean;           // visual nap asked by the user (the agent keeps working for real)
  gesture: Gesture | null;
  gestureUntil: number;
  nextAmbient: number;
  idleSince: number;
  idleVariant: Pose;
  idleVariantUntil: number;
  say: {text: string; kind: 'wait' | 'agent' | 'error'; until: number} | null;
  inMeeting: boolean;        // taking part in a discussion between agents (stays at the table to think)
  coffeeChat?: {speaking: boolean} | null; // in a real coffee-break conversation
  speed?: number;            // current walking speed (m/s): people speed up and slow down
  ui?: {lx: number; ly: number; lVis: boolean; bx: number; by: number; bVis: boolean};
}
const seats = new Map<string, Seat>();
let allSeats: Seat[] = [];
const syncAllSeats = () => { allSeats = father?.seat ? [...seats.values(), father.seat] : [...seats.values()]; };
let nav = new NavGrid(20, 12);
let agents: OfficeAgent[] = [];
let cursor = 0;
let selected: string | null = null;
const clock = new THREE.Clock();
const BUSY: Status[] = ['thinking', 'working', 'searching'];

const _sc = new THREE.Vector3();
function fitSunShadow(L: Layout): void {
  const hw = L.width * 0.5 + 0.5;
  const hd = L.depth * 0.5 + 0.5;
  const sc = sun.shadow.camera;
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  sc.position.copy(sun.position);
  sc.lookAt(sun.target.position);
  sc.updateMatrixWorld(true);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const x of [-hw, hw]) {
    for (const y of [-0.5, L.height + 0.2]) {
      for (const z of [-hd, hd]) {
        _sc.set(x, y, z).applyMatrix4(sc.matrixWorldInverse);
        if (_sc.x < minX) minX = _sc.x;
        if (_sc.x > maxX) maxX = _sc.x;
        if (_sc.y < minY) minY = _sc.y;
        if (_sc.y > maxY) maxY = _sc.y;
        if (_sc.z < minZ) minZ = _sc.z;
        if (_sc.z > maxZ) maxZ = _sc.z;
      }
    }
  }
  sc.left = minX - 0.5;
  sc.right = maxX + 0.5;
  sc.bottom = minY - 0.5;
  sc.top = maxY + 0.5;
  sc.near = Math.max(1, -maxZ - 2);
  sc.far = Math.max(10, -minZ + 2);
  sc.updateProjectionMatrix();
}

function disposeSeat(s: Seat): void {
  s.desk.dispose();
  s.ring.geometry.dispose();
  (s.ring.material as THREE.Material).dispose();
  s.ch.dispose?.();
  s.label.remove();
  s.bubble.remove();
}

function rebuild(list: OfficeAgent[]): void {
  // Called when the set of agents changes: the office grows to give everyone a desk.
  for (const s of seats.values()) disposeSeat(s);
  seats.clear();
  scene.remove(deskGroup);
  deskGroup = new THREE.Group();
  scene.add(deskGroup);
  const L = computeLayout(list.length);
  if (!roomGroup || L.width !== layout.width || L.depth !== layout.depth) {
    if (roomGroup) {
      disposeRoom(roomGroup);
      scene.remove(roomGroup);
    }
    roomGroup = buildRoom(scene, M, L);
    upgradeMaterials(M, L);
    dressOffice(roomGroup, L, (c) => atmo.setClock(c), () => refreshAOCache(composer));
    atmo.build(roomGroup, L);
    sun.position.set(L.width * 0.25, 22, L.depth * 0.45);
    fitSunShadow(L);
    layout = L;
    if (!camera.position.lengthSq()) {
      const v = defaultView(L);
      camera.position.copy(v.pos);
      controls.target.copy(v.target);
      intro(v.pos, v.target);
    }
  }
  layout = L;
  nav = new NavGrid(L.width, L.depth);
  for (const r of obstacles(L)) nav.block(r);
  const now = performance.now() / 1000;
  list.forEach((a, i) => {
    const slot = L.desks[i];
    const color = COLORS[i % COLORS.length];
    const desk = addDesk(deskGroup, M, slot, a.id, {width: 2.3, bench: true});
    const ch = new Character(M, color, i * 3 + 1, a.id);
    ch.root.position.copy(slot.chair).add(new THREE.Vector3(0, 0, -0.02));
    ch.root.rotation.y = Math.PI;
    deskGroup.add(ch.root);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 40), new THREE.MeshBasicMaterial({color: 0x4054d6, transparent: true, opacity: 0.85}));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(slot.chair.x, 0.012, slot.chair.z);
    ring.visible = false;
    deskGroup.add(ring);
    const label = document.createElement('div');
    label.className = 'lbl';
    const bubble = document.createElement('div');
    bubble.className = 'say';
    bubble.hidden = true;
    bubble.dataset.agent = a.id;
    $('#labels').append(label, bubble);
    const seat: Seat = {
      agent: a, index: i, color, desk, ch, label, bubble, ring, screenSig: '',
      place: 'desk', spot: null, path: [], stayUntil: 0, ordered: false, asleep: false, gesture: null, gestureUntil: 0,
      nextAmbient: now + 4 + Math.random() * 10, idleSince: now, idleVariant: 'idle', idleVariantUntil: 0, say: null,
      inMeeting: false,
    };
    seats.set(a.id, seat);
    renderLabel(seat);
    // Swap in the realistic person when it is ready (keeps the simple one if loading fails).
    void makePerson(i, a.id).then((person) => {
      if (seats.get(a.id) !== seat) {
        person.dispose();
        return; // the office was rebuilt meanwhile
      }
      person.root.position.copy(seat.ch.root.position);
      person.root.rotation.copy(seat.ch.root.rotation);
      deskGroup.remove(seat.ch.root);
      seat.ch.dispose?.();
      deskGroup.add(person.root);
      seat.ch = person;
      refreshAOCache(composer);
    }).catch((e) => console.warn('realistic avatar unavailable, keeping the simple one', e));
  });
  buildFather(L);
  syncAllSeats();
  refreshAOCache(composer);
  lastDashSig = '';
  lastListSig = '';
  renderAgentList();
}
// ---------------------------------------------------------------- behaviour (driven by real status)
function deskSpot(s: Seat): Spot {
  if (s.agent.id === FATHER) return layout.father.chair;
  const c = layout.desks[s.index].chair;
  return {pos: new THREE.Vector3(c.x, 0, c.z - 0.02), facing: Math.PI, seated: true};
}
const isSeated = (s: Seat) => s.place === 'desk' || s.place === 'sofa' || ((s.place === 'meeting' || s.place === 'father') && !!s.spot?.seated);

/** Simple office routing: step out of the chair, follow the aisle in front of the desks, then go in. */
/** Walk around the furniture (navigation grid + A*), through doors, never across tables. */
function route(s: Seat, to: THREE.Vector3): THREE.Vector3[] {
  return nav.findPath(s.ch.root.position, to);
}

/** Everyone who moves around the office: the agents and Agent Father. */
const everyone = (): Seat[] => allSeats;

function freeSpot(spots: Spot[], place: Place, me: Seat): Spot {
  const taken = new Set(everyone().filter((x) => x !== me && x.place === place).map((x) => x.spot));
  return spots.find((sp) => !taken.has(sp)) ?? spots[spots.length - 1];
}

function coffeeSpots(): Spot[] {
  return [0, 1, 2, 3].map((k) => ({pos: layout.coffee.clone().add(new THREE.Vector3(-k * 0.65, 0, 0.35 + (k > 1 ? 0.7 : 0))), facing: layout.coffeeFacing, seated: false}));
}

function sendTo(s: Seat, place: Place, ordered: boolean, stay = 0): void {
  if (place === 'desk') {
    s.spot = null;
    s.path = route(s, deskSpot(s).pos);
  } else {
    const spots = {meeting: layout.meetingSpots, sofa: layout.sofaSpots, father: layout.father.visitors,
      booth: layout.boothSpots, board: layout.boardSpots, bar: layout.barSpots, foos: layout.foosSpots, coffee: coffeeSpots(), desk: []}[place];
    const spot = freeSpot(spots, place, s);
    s.spot = spot;
    s.path = route(s, spot.pos);
  }
  s.place = place;
  s.ordered = ordered && place !== 'desk';
  s.stayUntil = stay;
}

function poseFor(s: Seat, now: number): {pose: Pose; seated: boolean} {
  if (s.path.length) return {pose: 'walk', seated: false};
  if (s.gesture && now < s.gestureUntil) {
    if (s.gesture === 'dance' || s.gesture === 'stretch') return {pose: s.gesture, seated: false};
    return {pose: s.gesture, seated: isSeated(s)};
  }
  if (s.asleep) return {pose: 'sleep', seated: isSeated(s)};
  if (s.place === 'coffee') return {pose: 'drink', seated: false};
  if (s.place === 'booth') return {pose: 'phone', seated: false};
  if (s.place === 'foos') return {pose: 'foos', seated: false};
  if (s.place === 'board') return {pose: 'present', seated: false};
  // At the high table people take turns: one talks while the other listens.
  // Coffee break: the one speaking gestures, the other sips their coffee and listens.
  if (s.place === 'bar' && s.coffeeChat) return {pose: s.coffeeChat.speaking ? 'talk' : 'drink', seated: false};
  if (s.place === 'bar') return {pose: Math.floor(now / 6 + s.index * 0.5) % 2 === 0 ? 'talk' : 'hear', seated: false};
  if (s.place === 'sofa') return {pose: 'lean', seated: true};
  if (s.place === 'father') return s.spot?.seated ? {pose: 'listen', seated: true} : {pose: 'stand', seated: false};
  if (s.place === 'meeting') {
    const thinking = BUSY.includes(s.agent.status);
    return s.spot?.seated ? {pose: thinking ? 'think' : 'listen', seated: true} : {pose: 'stand', seated: false};
  }
  if (s.agent.id === FATHER) return {pose: fatherPose(now), seated: true};
  switch (s.agent.status) {
    case 'working':
    case 'searching':
      return {pose: 'type', seated: true};
    case 'thinking':
      return {pose: 'think', seated: true};
    case 'failed':
      return {pose: 'slump', seated: true};
    case 'paused':
    case 'stopping':
      return {pose: 'paused', seated: true};
    case 'completed':
      return {pose: 'idle', seated: true};
    default:
      // waiting / unavailable / starting: idle variants (look around, lean back) — no fake work.
      if (now > s.idleVariantUntil) {
        s.idleVariant = Math.random() < 0.25 ? 'lean' : 'idle';
        s.idleVariantUntil = now + 8 + Math.random() * 14;
      }
      return {pose: s.agent.status === 'waiting' ? s.idleVariant : 'idle', seated: true};
  }
}

function updateBehaviour(s: Seat, now: number, dt: number): void {
  const busy = BUSY.includes(s.agent.status);
  const idle = s.agent.status === 'waiting' && s.agent.live;
  if (!idle) s.idleSince = now;
  // Real work always wins: the agent wakes up and goes back to its desk to do it.
  if (busy) {
    s.asleep = false;
    if (s.gesture === 'dance' || s.gesture === 'stretch') s.gesture = null;
    // In a discussion the agent thinks at the meeting table; otherwise it goes back to its desk.
    if (s.place !== 'desk' && !s.inMeeting) sendTo(s, 'desk', false);
  }
  // A gesture asked while walking is kept for the arrival.
  if (s.gesture && s.path.length) s.gestureUntil += dt;
  if (s.gesture && now > s.gestureUntil) s.gesture = null;
  // An ambient visit (not ordered) ends by itself.
  if (!s.ordered && s.place !== 'desk' && s.stayUntil && now > s.stayUntil && !s.path.length) sendTo(s, 'desk', false);
  // Ambient life while really idle (never during real work): coffee, lounge, a call in a booth,
  // the whiteboard, a chat at the high table with another idle colleague, a stretch.
  if (s.place === 'desk' && !s.path.length && !s.asleep && !s.gesture && idle && settings.ambient && now - s.idleSince > 8 && now > s.nextAmbient) {
    const r = Math.random();
    const partner = r < 0.55 ? idlePartner(s, now) : null;
    const stay = (a: number, b: number) => now + a + Math.random() * (b - a);
    // Back at the desk for a while between two activities.
    const pause = () => 10 + Math.random() * 20;
    let until = now + 4;
    if (partner && settings.coffeeTalk && !coffee && now - lastCoffeeChat > COFFEE_CHAT_EVERY && s.agent.id !== FATHER && partner.agent.id !== FATHER) {
      // Option on: a real coffee-break conversation between the two (their own models talk).
      until = now + 600;
      void coffeeChat(s, partner);
    } else if (partner) {
      // Two idle colleagues: a foosball game or a chat at the high table.
      const game = Math.random() < 0.6 && !foosBusy();
      until = game ? stay(35, 60) : stay(20, 35);
      sendTo(s, game ? 'foos' : 'bar', false, until);
      sendTo(partner, game ? 'foos' : 'bar', false, until);
      partner.nextAmbient = until + pause();
    } else if (r < 0.66) sendTo(s, 'coffee', false, (until = stay(12, 20)));
    else if (r < 0.76) sendTo(s, 'sofa', false, (until = stay(20, 35)));
    else if (r < 0.86) sendTo(s, 'booth', false, (until = stay(15, 25)));
    else if (r < 0.94) sendTo(s, 'board', false, (until = stay(12, 20)));
    else {
      s.gesture = 'stretch';
      s.gestureUntil = now + 4;
    }
    s.nextAmbient = until + pause();
  }
  const p = s.ch.root.position;
  if (s.path.length) {
    walk(s, busy ? 2.0 : 1.25, dt);
    return;
  }
  s.speed = 0;
  const spot = s.place === 'desk' ? deskSpot(s) : s.spot;
  if (spot) {
    p.lerp(spot.pos, 1 - Math.exp(-dt * 8));
    s.ch.root.rotation.y = lerpAngle(s.ch.root.rotation.y, spot.facing, 1 - Math.exp(-dt * 8));
  }
}

/**
 * Natural walking along the path: speeds up from standing, slows down before arriving, rounds the
 * corners (follows a point a little ahead on the path), turns on the spot before setting off the
 * other way, and steps aside to let a colleague pass.
 */
const ACCEL = 1.8;
const BRAKE = 1.1; // m/s²: the last metre or so is a gentle slow-down
const LOOK_AHEAD = 0.42;
const carrot = new THREE.Vector3();
const side = new THREE.Vector3();
function walk(s: Seat, maxSpeed: number, dt: number): void {
  const p = s.ch.root.position;
  const last = s.path[s.path.length - 1];
  // Corners already reached are dropped (early only when the shortcut stays clear of furniture and
  // glass); the last point is the exact destination.
  while (s.path.length > 1) {
    const d0 = Math.hypot(s.path[0].x - p.x, s.path[0].z - p.z);
    if (d0 < 0.06 || (d0 < LOOK_AHEAD * 0.75 && nav.segmentClear(p.x, p.z, s.path[1].x, s.path[1].z, last))) s.path.shift();
    else break;
  }
  let left = Math.hypot(s.path[0].x - p.x, s.path[0].z - p.z);
  for (let i = 1; i < s.path.length; i++) left += s.path[i].distanceTo(s.path[i - 1]);
  // The point to head for: LOOK_AHEAD metres along the path (this is what rounds the corners).
  carrot.copy(s.path[0]);
  let budget = LOOK_AHEAD - Math.hypot(s.path[0].x - p.x, s.path[0].z - p.z);
  for (let i = 1; budget > 0 && i < s.path.length; i++) {
    const seg = s.path[i].distanceTo(s.path[i - 1]);
    carrot.copy(s.path[i - 1]).lerp(s.path[i], Math.min(1, budget / Math.max(seg, 1e-6)));
    budget -= seg;
  }
  // Rounding a corner must never cut through a table corner or a glass wall: then follow the path.
  if (!nav.segmentClear(p.x, p.z, carrot.x, carrot.z, last)) carrot.copy(s.path[0]);
  const dx = carrot.x - p.x;
  const dz = carrot.z - p.z;
  const heading = Math.atan2(dx, dz);
  // Facing the wrong way: turn first, then walk (no moonwalk, no sliding sideways).
  const turn = Math.abs(Math.atan2(Math.sin(heading - s.ch.root.rotation.y), Math.cos(heading - s.ch.root.rotation.y)));
  const align = Math.max(0, Math.cos(Math.min(turn, Math.PI / 2)));
  // Comfortable deceleration into the destination.
  const want = Math.min(maxSpeed * (0.25 + 0.75 * align), Math.sqrt(2 * BRAKE * left) + 0.12);
  const cur = s.speed ?? 0;
  s.speed = cur + THREE.MathUtils.clamp(want - cur, -BRAKE * 2.5 * dt, ACCEL * dt);
  s.ch.setWalkSpeed?.(Math.max(s.speed, 0.35));
  s.ch.root.rotation.y = lerpAngle(s.ch.root.rotation.y, heading, 1 - Math.exp(-dt * (turn > 1 ? 7 : 5)));
  const step = Math.min(s.speed * dt, left);
  const d = Math.hypot(dx, dz) || 1;
  p.x += (dx / d) * step;
  p.z += (dz / d) * step;
  // Someone right ahead: keep to the right and slow down a little, like people in a corridor.
  for (const o of everyone()) {
    if (o === s) continue;
    const ox = o.ch.root.position.x - p.x;
    const oz = o.ch.root.position.z - p.z;
    const dist = Math.hypot(ox, oz);
    if (dist > 0.75 || dist < 1e-3 || (ox * dx + oz * dz) / (dist * d) < 0.3 || left < 0.9) continue;
    side.set(-dz / d, 0, dx / d); // the walker's right
    if (nav.walkable(p.x + side.x * 0.3, p.z + side.z * 0.3) && nav.segmentClear(p.x, p.z, p.x + side.x * 0.3, p.z + side.z * 0.3)) {
      p.addScaledVector(side, (0.75 - dist) * 0.9 * dt);
    }
    s.speed *= 1 - Math.min(0.5, dt * 2);
  }
  if (s.path.length === 1 && Math.hypot(last.x - p.x, last.z - p.z) < 0.03) {
    p.x = last.x;
    p.z = last.z;
    s.path.length = 0;
  }
}

const foosBusy = () => everyone().some((x) => x.place === 'foos');

/** Another agent really idle at its desk, free for a chat or a game. */
function idlePartner(me: Seat, now: number): Seat | null {
  const free = everyone().filter((x) => x !== me && x.place === 'desk' && !x.path.length && !x.asleep && !x.ordered
    && x.agent.status === 'waiting' && x.agent.live && now - x.idleSince > 5);
  return free.length ? free[Math.floor(Math.random() * free.length)] : null;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

// ---------------------------------------------------------------- monitor screens (real content)
function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, maxLines: number): number {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (g.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines) shown[maxLines - 1] = shown[maxLines - 1].replace(/\s*\S*$/, '') + ' …';
  for (const l of shown) {
    g.fillText(l, x, y);
    y += lh;
  }
  return y;
}

function bubble(g: CanvasRenderingContext2D, text: string, right: boolean, y: number, color: string, ink: string, lines = 3): number {
  g.font = '17px -apple-system, Segoe UI, sans-serif';
  const w = 330;
  const x = right ? 512 - w - 20 : 20;
  const words = text.replace(/\s+/g, ' ');
  const approxLines = Math.min(lines, Math.max(1, Math.ceil(g.measureText(words).width / (w - 24))));
  const h = approxLines * 21 + 16;
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(x, y, w, h, 12);
  g.fill();
  g.fillStyle = ink;
  wrap(g, words, x + 12, y + 24, w - 24, 21, lines);
  return y + h + 10;
}

function drawScreen(s: Seat, t: number): void {
  const a = s.agent;
  const g = s.desk.canvas.getContext('2d') as CanvasRenderingContext2D;
  const W = 512;
  const H = 300;
  const status = a.status;
  if (status === 'paused') {
    g.fillStyle = '#0c0d10';
    g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.05)';
    g.beginPath();
    g.moveTo(0, 0); g.lineTo(200, 0); g.lineTo(60, H); g.lineTo(0, H);
    g.fill();
    s.desk.screenTex.needsUpdate = true;
    return;
  }
  g.fillStyle = '#f4f6fa';
  g.fillRect(0, 0, W, H);
  // Title bar: the real channel and runtime.
  g.fillStyle = '#1f2a44';
  g.fillRect(0, 0, W, 34);
  g.fillStyle = '#fff';
  g.font = '600 16px -apple-system, Segoe UI, sans-serif';
  g.fillText(`${a.name} · ${a.channel_account || 'Telegram'}`, 14, 23);
  g.font = '14px -apple-system, Segoe UI, sans-serif';
  g.fillStyle = '#aab6d3';
  g.textAlign = 'right';
  g.fillText(RUNTIME(a.runtime), W - 14, 23);
  g.textAlign = 'left';
  const dots = '.'.repeat(1 + (Math.floor(t * 3) % 3));
  let y = 50;

  if (status === 'unavailable' || status === 'starting' || status === 'stopping') {
    g.fillStyle = '#6b7485';
    g.font = '600 22px -apple-system, Segoe UI, sans-serif';
    g.textAlign = 'center';
    g.fillText(status === 'unavailable' ? 'No live signal' : STATUS_LABEL[status] + dots, W / 2, H / 2);
    g.font = '15px -apple-system, Segoe UI, sans-serif';
    g.fillText(clip(a.live_reason || a.status_detail, 50), W / 2, H / 2 + 28);
    g.textAlign = 'left';
  } else if (status === 'failed') {
    g.fillStyle = '#fdecec';
    g.fillRect(0, 34, W, H - 34);
    g.fillStyle = '#c0392b';
    g.font = '700 22px -apple-system, Segoe UI, sans-serif';
    g.fillText('⚠ Error', 20, 74);
    g.font = '16px -apple-system, Segoe UI, sans-serif';
    g.fillStyle = '#7a2020';
    const err = a.current_action?.kind === 'agent.failed' ? a.current_action.text : a.state_reason || a.status_detail;
    wrap(g, err, 20, 104, W - 40, 21, 7);
  } else if (status === 'searching') {
    // Browser view with the real query/URL and the real result text, if the tool returned any.
    const sr = a.last_search?.search;
    g.fillStyle = '#e7ebf2';
    g.fillRect(0, 34, W, 36);
    g.fillStyle = '#fff';
    g.beginPath();
    g.roundRect(14, 41, W - 28, 22, 11);
    g.fill();
    g.fillStyle = '#334';
    g.font = '14px ui-monospace, Menlo, monospace';
    g.fillText(clip(sr?.url || (sr?.query ? `search: ${sr.query}` : a.current_action?.tool || 'web'), 56), 26, 57);
    g.font = '15px -apple-system, Segoe UI, sans-serif';
    g.fillStyle = '#5b6577';
    const res = a.current_action?.kind === 'agent.action_completed' ? a.current_action.text : 'Loading' + dots;
    wrap(g, res, 20, 96, W - 40, 20, 9);
  } else if (status === 'working') {
    g.fillStyle = '#111827';
    g.fillRect(0, 34, W, H - 34);
    g.fillStyle = '#7ee787';
    g.font = '15px ui-monospace, Menlo, monospace';
    g.fillText(`$ ${a.current_action?.tool || 'tool'}${Math.floor(t * 2) % 2 ? '▌' : ''}`, 16, 62);
    g.fillStyle = '#c9d1d9';
    wrap(g, a.current_action?.args || a.current_action?.text || '', 16, 88, W - 32, 19, 10);
  } else {
    // Chat view of the real conversation: thinking, completed, waiting.
    const task = a.current_task?.text ?? a.last_completed?.task ?? null;
    if (task) y = bubble(g, task, false, y, '#ffffff', '#1d2330', 3);
    if (status === 'thinking') {
      g.fillStyle = '#ece7fb';
      g.beginPath();
      g.roundRect(512 - 120 - 20, y, 120, 36, 12);
      g.fill();
      g.fillStyle = '#6d4fd0';
      g.font = '700 26px -apple-system, Segoe UI, sans-serif';
      g.fillText(dots, 512 - 120, y + 26);
      if (a.current_action?.reasoning) {
        g.font = 'italic 14px -apple-system, Segoe UI, sans-serif';
        g.fillStyle = '#7a6aa8';
        wrap(g, a.current_action.text, 20, y + 60, W - 40, 18, 4);
      }
    } else if (a.last_completed) {
      y = bubble(g, a.last_completed.reply, true, y, status === 'completed' ? '#dff5e7' : '#e3e9ff', '#1d2330', 5);
      if (status === 'completed') {
        g.fillStyle = '#1f9d55';
        g.font = '700 18px -apple-system, Segoe UI, sans-serif';
        g.fillText('✓ Replied', 20, H - 16);
      }
    }
    if (status === 'waiting') {
      g.fillStyle = '#8a94a6';
      g.font = '15px -apple-system, Segoe UI, sans-serif';
      g.fillText(a.last_completed ? `Waiting for messages · last reply ${ago(a.last_completed.ts)}` : 'Waiting for its first message', 20, H - 16);
    }
  }
  s.desk.screenTex.needsUpdate = true;
}

function screenSignature(a: OfficeAgent): string {
  return [a.status, a.current_action?.id, a.last_completed?.ts, a.current_task?.ts, a.live, a.state_reason].join('|');
}

// ---------------------------------------------------------------- labels, list, stats
function renderLabel(s: Seat): void {
  if (s.agent.id === FATHER) {
    renderFatherLabel();
    return;
  }
  const a = s.agent;
  s.label.className = `lbl s-${a.status}${selected === a.id ? ' sel' : ''}${s.asleep ? ' asleep' : ''}`;
  s.label.innerHTML = `<span class="dot"></span><b>${esc(a.name)}</b><span class="st">${esc(STATUS_LABEL[a.status])}</span>`
    + '<span class="think"><i></i><i></i><i></i></span><span class="ok">✓</span><span class="zz" title="Napping (visual only)">💤</span>';
}

let lastListSig = '';
let lastStatsSig = '';
let lastDashSig = '';
let lastPanelSig = '';

function renderAgentList(force = false): void {
  const listEl = $('#agent-list');
  if (!force && listEl.hidden) return;
  const f = father?.state;
  const sig = `${selected ?? ''}|${f?.status ?? ''}|${agents.map((a) => `${a.id}:${a.name}:${a.status}`).join(',')}`;
  if (!force && sig === lastListSig) return;
  lastListSig = sig;
  const head = f ? `<li><button data-agent="${FATHER}" class="${selected === FATHER ? 'sel' : ''}">
    <span class="swatch" style="background:#e9c46a"></span><span class="nm">Agent Father</span>
    <span class="lbl-mini s-${f.status}"><span class="dot"></span></span><small class="muted">${esc(STATUS_LABEL[f.status])}</small></button></li>` : '';
  $('#agent-list-items').innerHTML = head + agents.map((a, i) => `<li><button data-agent="${a.id}" class="${selected === a.id ? 'sel' : ''}">
    <span class="swatch" style="background:${COLORS[i % COLORS.length]}"></span><span class="nm">${esc(a.name)}</span>
    <span class="lbl-mini s-${a.status}"><span class="dot"></span></span><small class="muted">${esc(STATUS_LABEL[a.status])}</small></button></li>`).join('');
}

function renderStats(st: Snapshot['stats']): void {
  const sig = `${st.agents}|${st.active}|${st.completed_tasks}`;
  if (sig === lastStatsSig) return;
  lastStatsSig = sig;
  $('#st-agents').textContent = String(st.agents);
  $('#st-active').textContent = String(st.active);
  $('#st-done').textContent = String(st.completed_tasks);
}

// ---------------------------------------------------------------- selection, camera flights, panel
let flight: {from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; start: number; ms: number} | null = null;
function flyTo(pos: THREE.Vector3, target: THREE.Vector3, ms = 900): void {
  flight = {from: camera.position.clone(), to: pos, tFrom: controls.target.clone(), tTo: target, start: performance.now(), ms};
}

function focusAgent(id: string): void {
  if (id === FATHER) {
    focusFather();
    return;
  }
  setFatherTabs(false);
  if (father) father.ring.visible = false;
  const s = seats.get(id);
  if (!s) return;
  selected = id;
  for (const x of seats.values()) {
    x.ring.visible = x === s;
    renderLabel(x);
  }
  // Over the agent's shoulder: the character and its monitor in view. On wide screens the agent is
  // kept left of centre so the floating panel sits next to it without covering it.
  const slot = layout.desks[s.index];
  const target = new THREE.Vector3(slot.x, 0.95, slot.z + 0.3);
  const pos = new THREE.Vector3(slot.x + 1.0, 2.75, slot.z + 3.0);
  if (viewW > 820) {
    // Put the agent at about 35% of the width: shift the view by 30% of the visible half-width.
    const dist = pos.distanceTo(target);
    const half = dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const right = target.clone().sub(pos).normalize().cross(new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(half * 0.3);
    target.add(right);
    pos.add(right);
  } else {
    // Bottom sheet: aim lower so the agent and its screen stay above the sheet.
    target.y -= 1.1;
    pos.y += 0.6;
  }
  flyTo(pos, target);
  openPanel(s);
  renderAgentList();
}

function closePanel(): void {
  selected = null;
  if (father) {
    father.ring.visible = false;
    renderFatherLabel();
  }
  $('#panel').hidden = true;
  for (const x of seats.values()) {
    x.ring.visible = false;
    renderLabel(x);
  }
  const v = defaultView(layout);
  flyTo(v.pos, v.target);
  renderAgentList();
  stopLogs();
}

let feed: Ev[] = [];
let tab = 'feed';
let followFeed = true;

async function openPanel(s: Seat): Promise<void> {
  $('#panel').hidden = false;
  placePanel();
  const av = $('#p-avatar');
  av.textContent = initials(s.agent.name);
  av.style.background = s.color;
  feed = [];
  lastPanelSig = '';
  renderPanel(true);
  try {
    feed = await api<Ev[]>(`/agents/${s.agent.id}/activity`);
  } catch (e) {
    feed = [];
    $('#feed').innerHTML = `<li class="note">${esc((e as Error).message)}</li>`;
  }
  followFeed = true;
  renderPanel(true);
  if (tab === 'logs') startLogs();
}

function panelSignature(): string {
  if (!selected) return '';
  const bucket = Math.floor(Date.now() / 10000);
  if (selected === FATHER) {
    const f = father?.state;
    return `af|${bucket}|${f?.status}|${f?.status_detail}|${f?.live}|${f?.current_task}|${f?.question}|${f?.pending.length}|${f?.last_reply}|${feed.length}|${feed[feed.length - 1]?.id ?? 0}`;
  }
  const a = seats.get(selected)?.agent;
  if (!a) return '';
  return `${a.id}|${bucket}|${a.status}|${a.status_detail}|${a.live}|${a.live_reason}|${a.progress}|${a.current_task?.ts}|${a.current_action?.id}|${a.last_completed?.ts}|${feed.length}|${feed[feed.length - 1]?.id ?? 0}`;
}

function renderPanel(force = false): void {
  if (!force) {
    const sig = panelSignature();
    if (sig === lastPanelSig) return;
    lastPanelSig = sig;
  } else {
    lastPanelSig = panelSignature();
  }
  if (selected === FATHER) {
    renderFatherPanel();
    return;
  }
  const s = selected ? seats.get(selected) : null;
  if (!s) return;
  const a = s.agent;
  $('#p-name').textContent = a.name;
  $('#p-meta').textContent = `${RUNTIME(a.runtime)} · ${a.model} · ${a.channel_account || ''}`;
  const pill = $('#p-status');
  pill.className = `pill s-${a.status}`;
  pill.textContent = STATUS_LABEL[a.status];
  const live = $('#p-live');
  live.className = `live ${a.live ? 'on' : 'off'}`;
  live.textContent = a.live ? 'Live' : `Live activity unavailable — ${a.live_reason ?? ''}`;
  $('#p-task').innerHTML = a.current_task
    ? `“${esc(clip(a.current_task.text, 220))}” <span class="muted">· ${ago(a.current_task.ts)}</span>`
    : '<span class="muted">No task in progress</span>';
  const act = a.current_action;
  $('#p-activity').innerHTML = `${esc(a.status_detail)}${act ? ` <span class="muted">· ${ago(act.ts)}</span>` : ''}`;
  $('#p-progress').innerHTML = a.progress !== null
    ? `${a.progress}%<div class="bar"><i style="width:${a.progress}%"></i></div>`
    : '<span class="muted">Not reported by this agent</span>';
  $('#p-last').innerHTML = a.last_completed
    ? `${a.last_completed.task ? `“${esc(clip(a.last_completed.task, 90))}” → ` : ''}<span class="muted">${esc(clip(a.last_completed.reply, 120))} · ${ago(a.last_completed.ts)}</span>`
    : '<span class="muted">Nothing yet</span>';
  renderFeed();
  renderBrowser(a);
  renderResult(a);
}

let lastFeedSig = '';
function renderFeed(): void {
  const ol = $('#feed');
  if (!selected) return;
  const st = selected === FATHER ? father?.state?.status : seats.get(selected)?.agent.status;
  const live = selected === FATHER ? father?.state?.live : seats.get(selected)?.agent.live;
  const lastId = feed.length ? feed[feed.length - 1].id : 0;
  const sig = `${selected}|${st ?? ''}|${live ?? ''}|${feed.length}|${lastId}`;
  if (sig === lastFeedSig) return;
  lastFeedSig = sig;
  if (!feed.length && selected === FATHER) {
    ol.innerHTML = '<li class="note">No activity yet. Talk to Agent Father from the dashboard, or here: “Agent Father, …”.</li>';
    return;
  }
  if (!feed.length) {
    const a = seats.get(selected)?.agent;
    ol.innerHTML = `<li class="note">${a && !a.live ? 'Live activity unavailable: ' + esc(a.live_reason) : 'No activity recorded yet. Send this agent a message on Telegram.'}</li>`;
    return;
  }
  const busy = st === 'thinking' || st === 'working' || st === 'searching';
  ol.innerHTML = feed.map((e) => {
    const [ic, label] = KIND_LABEL[e.kind] ?? ['•', e.kind];
    const cls = e.kind === 'agent.failed' || e.error ? 'err' : e.id === lastId && busy ? 'cur' : e.kind === 'agent.completed' ? 'done' : '';
    const title = e.kind.startsWith('agent.action') && e.tool ? `${label}: ${e.tool}` : e.reasoning ? 'Reasoning' : label;
    const body = e.search?.query ? `search: ${e.search.query}` : e.search?.url ? e.search.url : e.text;
    return `<li class="${cls}"><time>${hhmmss(e.ts)}</time><span class="ic">${ic}</span><span class="tx"><b>${esc(title)}</b>${body ? `<q>${esc(clip(body, 400))}</q>` : ''}</span></li>`;
  }).join('');
  const box = $('#tab-feed');
  if (followFeed) box.scrollTop = box.scrollHeight;
}

function renderBrowser(a: OfficeAgent): void {
  const el = $('#tab-browser');
  const searches = feed.filter((e) => e.search);
  if (!searches.length && !a.last_search) {
    el.innerHTML = '<p class="note">No browsing activity. This agent has no web tool enabled, so there is nothing to show — nothing is simulated.</p>';
    return;
  }
  const last = searches[searches.length - 1] ?? a.last_search;
  const result = [...feed].reverse().find((e) => e.kind === 'agent.action_completed' && e.search);
  el.innerHTML = `<div class="browser"><div class="url">${esc(last?.search?.url || (last?.search?.query ? 'search: ' + last.search.query : last?.tool || ''))}</div>
    <div class="res">${result ? esc(result.text) : '<span class="muted">Waiting for the page…</span>'}</div></div>
    <p class="note">Visited: ${searches.map((e) => esc(e.search?.url || e.search?.query || '')).filter(Boolean).slice(-8).join(' · ') || '—'}</p>`;
}

function renderResult(a: OfficeAgent): void {
  $('#tab-result').innerHTML = a.last_completed
    ? `<p><span class="pill s-completed">Completed</span> <span class="muted">${ago(a.last_completed.ts)}</span></p>
       ${a.last_completed.task ? `<p class="note">Task: “${esc(clip(a.last_completed.task, 300))}”</p>` : ''}
       <div class="result">${esc(a.last_completed.reply)}</div>`
    : '<p class="note">No result yet.</p>';
}

let logsTimer = 0;
async function loadLogs(): Promise<void> {
  if (!selected) return;
  const pre = $('#logs');
  try {
    const {lines} = await api<{lines: string[]}>(`/agents/${selected}/logs`);
    const stick = pre.parentElement!.scrollTop + pre.parentElement!.clientHeight >= pre.parentElement!.scrollHeight - 20;
    pre.textContent = lines.join('\n') || 'No output yet.';
    if (stick) pre.parentElement!.scrollTop = pre.parentElement!.scrollHeight;
  } catch (e) {
    pre.textContent = (e as Error).message;
  }
}
function startLogs(): void {
  stopLogs();
  void loadLogs();
  logsTimer = window.setInterval(() => void loadLogs(), 3000);
}
function stopLogs(): void {
  clearInterval(logsTimer);
}

function placePanel(): void {
  // Wide screens: docked on the right, next to the agent (the camera keeps the agent left of centre).
  // Narrow screens: a bottom sheet (CSS).
  const panel = $('#panel');
  if (panel.hidden || viewW <= 820) return;
  const x = viewW - (panel.offsetWidth || 380) - 16;
  panel.style.transform = `translate(${x}px, 80px)`;
}

// ---------------------------------------------------------------- polling the real data
async function poll(): Promise<void> {
  let snap: Snapshot;
  try {
    snap = await api<Snapshot>(`/office?after=${cursor}&after_af=${afCursor}`);
  } catch (e) {
    console.error(e);
    return;
  }
  $('#loading').hidden = true;
  const ids = snap.agents.map((a) => a.id).join(',');
  if (ids !== agents.map((a) => a.id).join(',')) {
    agents = snap.agents;
    rebuild(agents);
    if (selected && !seats.has(selected)) closePanel();
  }
  agents = snap.agents;
  $('#empty').hidden = agents.length > 0;
  renderStats(snap.stats);
  const now = performance.now() / 1000;
  for (const a of agents) {
    const s = seats.get(a.id);
    if (!s) continue;
    const prev = s.agent.status;
    s.agent = a;
    if (prev !== a.status) {
      renderLabel(s);
      // A fresh, real completion gets a short success gesture.
      if (a.status === 'completed' && prev !== 'completed') {
        s.gesture = 'cheer';
        s.gestureUntil = now + 1.6;
      }
    }
  }
  // New events (after the first load): feed of the open panel.
  if (cursor > 0 && snap.events.length && selected) {
    const mine = snap.events.filter((e) => e.agent_id === selected && !feed.some((f) => f.id === e.id));
    if (mine.length) feed = feed.concat(mine).slice(-300);
  }
  const nameOf = (id: string) => agents.find((a) => a.id === id)?.name ?? 'Agent Father';
  for (const e of [...snap.events, ...(snap.agent_father?.events ?? [])]) dashEvents.push({who: nameOf(e.agent_id), kind: e.kind, ts: e.ts});
  if (cursor === 0) {
    // First load: seed "Latest" with each agent's last real action.
    dashEvents = agents.filter((a) => a.current_action).map((a) => ({who: a.name, kind: (a.current_action as Ev).kind, ts: (a.current_action as Ev).ts}))
      .sort((x, y) => x.ts.localeCompare(y.ts));
  }
  dashEvents = dashEvents.slice(-20);
  cursor = snap.cursor;
  if (snap.agent_father) applyFather(snap.agent_father);
  drawDashboard(snap.stats);
  if (selected) renderPanel();
  renderAgentList();
}

// ---------------------------------------------------------------- Agent Father's office
// He is not a Telegram agent: he lives in his glass office, his state comes from his real
// conversations and proposals, and talking to him goes through his own chat (same as the dashboard).
interface FatherActor {
  state: Father | null;
  ch: Body;
  desk: DeskParts;
  label: HTMLDivElement;
  bubble: HTMLDivElement;
  ring: THREE.Mesh;
  gesture: Gesture | null;
  gestureUntil: number;
  say: {text: string; kind: 'wait' | 'agent' | 'error'; until: number} | null;
  screenSig: string;
  /** Same life as the agents (walks, activities, orders), driven by his real status. */
  seat: Seat;
}
let father: FatherActor | null = null;
let afCursor = 0;

function buildFather(L: Layout): void {
  if (father) {
    father.desk.dispose();
    father.ring.geometry.dispose();
    (father.ring.material as THREE.Material).dispose();
    father.ch.dispose?.();
    father.label.remove();
    father.bubble.remove();
  }
  const f = L.father;
  const desk = addDesk(deskGroup, M, {x: f.desk.x, z: f.desk.z, chair: f.chair.pos, aisleZ: 0}, FATHER, {rot: -Math.PI / 2, width: 1.8, executive: true});
  const ch = new Character(M, '#3d3d46', 11, FATHER);
  ch.root.position.copy(f.chair.pos);
  ch.root.rotation.y = f.chair.facing;
  deskGroup.add(ch.root);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 40), new THREE.MeshBasicMaterial({color: 0xe9c46a, transparent: true, opacity: 0.85}));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(f.chair.pos.x, 0.012, f.chair.pos.z);
  ring.visible = false;
  deskGroup.add(ring);
  const label = document.createElement('div');
  const bubble = document.createElement('div');
  bubble.className = 'say';
  bubble.hidden = true;
  bubble.dataset.agent = FATHER;
  $('#labels').append(label, bubble);
  const now = performance.now() / 1000;
  const pseudo = {id: FATHER, name: 'Agent Father', job: 'Creates and manages your agents', runtime: 'hermes', model: '', channel_account: null,
    state: 'active', state_reason: null, status: 'waiting', status_detail: '', live: true, live_reason: null, current_task: null,
    current_action: null, last_completed: null, last_search: null, completed_count: 0, progress: null} as OfficeAgent;
  const seat: Seat = {
    agent: pseudo, index: 7, color: '#e9c46a', desk, ch, label, bubble, ring, screenSig: '',
    place: 'desk', spot: null, path: [], stayUntil: 0, ordered: false, asleep: false, gesture: null, gestureUntil: 0,
    nextAmbient: now + 10 + Math.random() * 20, idleSince: now, idleVariant: 'idle', idleVariantUntil: 0, say: null, inMeeting: false,
  };
  father = {state: father?.state ?? null, ch, desk, label, bubble, ring, gesture: null, gestureUntil: 0, say: null, screenSig: '', seat};
  syncAllSeats();
  renderFatherLabel();
  const me = father;
  void makePerson(0, FATHER, FATHER_AVATAR).then((p) => {
    if (father !== me) {
      p.dispose();
      return;
    }
    p.root.position.copy(me.ch.root.position);
    p.root.rotation.copy(me.ch.root.rotation);
    deskGroup.remove(me.ch.root);
    me.ch.dispose?.();
    deskGroup.add(p.root);
    me.ch = p;
    me.seat.ch = p;
    refreshAOCache(composer);
  }).catch(() => undefined);
}

function renderFatherLabel(): void {
  if (!father) return;
  const st = father.state?.status ?? 'waiting';
  father.label.className = `lbl af s-${st}${selected === FATHER ? ' sel' : ''}`;
  father.label.innerHTML = `<span class="dot"></span><b>Agent Father</b><span class="st">${esc(STATUS_LABEL[st])}</span>`
    + '<span class="think"><i></i><i></i><i></i></span><span class="ok">✓</span>';
}

function applyFather(f: Father): void {
  if (!father) return;
  const prev = father.state?.status;
  if (afCursor > 0 && selected === FATHER && f.events.length) {
    feed = feed.concat(f.events.filter((e) => !feed.some((x) => x.id === e.id))).slice(-300);
  }
  afCursor = f.cursor;
  father.state = f;
  if (prev !== f.status) {
    renderFatherLabel();
    if (f.status === 'completed' && prev && prev !== 'completed') {
      father.seat.gesture = 'cheer';
      father.seat.gestureUntil = performance.now() / 1000 + 1.6;
    }
  }
}

function fatherPose(now: number): Pose {
  const f = father?.state;
  void now;
  switch (f?.status) {
    case 'thinking': return 'think';
    case 'working': return 'type';
    case 'failed': return 'slump';
    case 'paused': return 'paused';
    default: return f && (f.pending.length || f.question) ? 'listen' : 'idle';
  }
}

function drawFatherScreen(t: number): void {
  if (!father) return;
  const f = father.state;
  const g = father.desk.canvas.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#f6f3ea';
  g.fillRect(0, 0, 512, 300);
  g.fillStyle = '#20232c';
  g.fillRect(0, 0, 512, 34);
  g.fillStyle = '#e9c46a';
  g.font = '600 16px -apple-system, Segoe UI, sans-serif';
  g.fillText('Agent Father · your agents', 14, 23);
  let y = 50;
  if (!f) {
    g.fillStyle = '#8a94a6';
    g.fillText('Connecting…', 20, 80);
  } else if (f.status === 'thinking' || f.status === 'working') {
    if (f.current_task) y = bubble(g, f.current_task, false, y, '#ffffff', '#1d2330', 3);
    g.fillStyle = '#6d4fd0';
    g.font = '700 26px -apple-system, Segoe UI, sans-serif';
    g.fillText('.'.repeat(1 + (Math.floor(t * 3) % 3)) + (f.status === 'working' ? '  ' + f.status_detail : ''), 20, y + 26);
  } else if (f.pending.length || f.question) {
    g.fillStyle = '#1d2330';
    g.font = '600 18px -apple-system, Segoe UI, sans-serif';
    g.fillText(f.question ? 'Question for you' : `Waiting for your confirmation (${f.pending.length})`, 20, y + 10);
    g.font = '15px -apple-system, Segoe UI, sans-serif';
    y += 36;
    if (f.question) wrap(g, f.question, 20, y, 472, 20, 6);
    for (const p of f.pending.slice(0, 5)) {
      g.fillStyle = '#fff4d6';
      g.beginPath();
      g.roundRect(20, y - 16, 472, 30, 8);
      g.fill();
      g.fillStyle = '#5c4a14';
      g.fillText(clip(`${p.action.toUpperCase()} · ${p.title}`, 52), 30, y + 4);
      y += 38;
    }
  } else if (f.last_reply) {
    if (f.last_user) y = bubble(g, f.last_user, false, y, '#ffffff', '#1d2330', 2);
    bubble(g, f.last_reply, true, y, '#fbeecb', '#1d2330', 5);
  } else {
    g.fillStyle = '#8a94a6';
    g.font = '16px -apple-system, Segoe UI, sans-serif';
    g.fillText('Ready to create and manage your agents.', 20, 80);
  }
  father.desk.screenTex.needsUpdate = true;
}

function updateFather(t: number, dt: number, now: number): void {
  if (!father) return;
  // Real status first: answering you (thinking/working) brings him straight back to his desk.
  father.seat.agent.status = father.state?.status ?? 'waiting';
  // Waiting for your answer or your confirmation: he stays at his desk for you.
  father.seat.agent.live = !(father.state && (father.state.pending.length || father.state.question));
  const seat = father.seat;
  updateBehaviour(seat, now, dt);
  const {pose, seated} = poseFor(seat, now);
  father.ch.animate(pose, t, dt, 3.3, seated);
  const f = father.state;
  const sig = [f?.status, f?.pending.length, f?.question, f?.last_reply, f?.current_task].join('|');
  if (sig !== father.screenSig || ((f?.status === 'thinking' || f?.status === 'working') && Math.floor(t * 2) !== Math.floor((t - dt) * 2))) {
    father.screenSig = sig;
    drawFatherScreen(t);
  }
  if (father.ring.visible) (father.ring.material as THREE.MeshBasicMaterial).opacity = 0.55 + Math.sin(t * 4) * 0.3;
  if (father.say && now > father.say.until) father.say = null;
  seat.ch = father.ch;
  seat.say = father.say;
  updateOverlay(seat);
}

/** Logs and secrets of the shared Agent Father container are not shown: only this account's activity. */
function setFatherTabs(on: boolean): void {
  for (const t of ['browser', 'logs']) {
    const b = document.querySelector<HTMLButtonElement>(`.tabs [data-tab="${t}"]`);
    if (b) b.hidden = on;
  }
  if (on && (tab === 'browser' || tab === 'logs')) document.querySelector<HTMLButtonElement>('.tabs [data-tab="feed"]')?.click();
}

async function focusFather(): Promise<void> {
  if (!father) return;
  selected = FATHER;
  for (const x of seats.values()) {
    x.ring.visible = false;
    renderLabel(x);
  }
  father.ring.visible = true;
  renderFatherLabel();
  setFatherTabs(true);
  stopLogs();
  // Inside his office, from the visitors' corner: three-quarter view of him past the side of his screen.
  const f = layout.father;
  const target = new THREE.Vector3(f.chair.pos.x + 0.3, 1.05, f.chair.pos.z - 0.15);
  const pos = new THREE.Vector3(Math.min(f.desk.x + 1.9, f.x1 - 0.25), 2.0, Math.min(f.desk.z + 1.65, f.z1 - 0.25));
  if (viewW > 820) {
    // Keep him left of centre, next to the panel docked on the right (same as for agents).
    const half = pos.distanceTo(target) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const right = target.clone().sub(pos).normalize().cross(new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(half * 0.3);
    target.add(right);
    pos.add(right);
  } else {
    target.y -= 1.0;
    pos.y += 0.6;
  }
  flyTo(pos, target);
  $('#panel').hidden = false;
  placePanel();
  const av = $('#p-avatar');
  av.textContent = 'AF';
  av.style.background = '#b08d2e';
  feed = [];
  lastPanelSig = '';
  renderPanel(true);
  try {
    feed = await api<Ev[]>('/office/agent-father/activity');
  } catch {
    feed = [];
  }
  followFeed = true;
  renderPanel(true);
  renderAgentList();
}

function renderFatherPanel(): void {
  const f = father?.state;
  if (!f) return;
  $('#p-name').textContent = 'Agent Father';
  $('#p-meta').textContent = 'Creates and manages your agents · Hermes · asks before changing anything';
  const pill = $('#p-status');
  pill.className = `pill s-${f.status}`;
  pill.textContent = STATUS_LABEL[f.status];
  const live = $('#p-live');
  live.className = `live ${f.live ? 'on' : 'off'}`;
  live.textContent = f.live ? 'Live' : `${f.live_reason ?? 'Not running'}`;
  $('#p-task').innerHTML = f.current_task ? `“${esc(clip(f.current_task, 220))}”` : '<span class="muted">No request in progress</span>';
  $('#p-activity').textContent = f.status_detail;
  $('#p-progress').innerHTML = f.question
    ? `Question for you: “${esc(clip(f.question, 160))}”`
    : f.pending.length
      ? `${f.pending.length} proposal${f.pending.length > 1 ? 's' : ''} waiting for your confirmation`
      : '<span class="muted">Nothing waiting for you</span>';
  $('#p-last').innerHTML = f.last_applied
    ? `${esc(f.last_applied.title)} <span class="muted">· ${ago(f.last_applied.ts)}</span>`
    : '<span class="muted">Nothing applied yet</span>';
  renderFeed();
  $('#tab-result').innerHTML = (f.pending.length
    ? `<p><b>Waiting for your confirmation</b></p><ul class="note">${f.pending.map((p) => `<li>${esc(p.action)} · ${esc(p.title)}</li>`).join('')}</ul>
       <p><a class="tbtn primary" href="/">Review in the dashboard</a></p>` : '')
    + (f.last_reply ? `<p class="note">Last answer</p><div class="result">${rich(f.last_reply)}</div>` : (f.pending.length ? '' : '<p class="note">No answer yet.</p>'));
}

const FATHER_RX = /\b(agent ?father|agentfather|le pere|the father)\b/;
const mentionsFather = (text: string) => FATHER_RX.test(norm(text));
const FATHER_FIRST = /^\W*(hey |hi |salut |bonjour |dis )?(agent ?father|agentfather)\b/;

/** "Agent Father, …": orders stay visual (he keeps his office), anything else goes to his real chat. */
function handleFather(text: string, extraTargets: Seat[] = []): void {
  if (!father) return;
  // "Agent Father, …" names who the order is for: it is not the destination.
  const body = text.replace(/^\W*(hey |hi |salut |bonjour |dis )?(agent ?father|agentfather)\b[\s,:;!-]*/i, '');
  const order = parseOrder(body);
  if (order) {
    const others = extraTargets.length ? extraTargets : addresseesNamed(text);
    applyOrder([father.seat, ...others.filter((x) => x !== father?.seat)], order);
    return;
  }
  const clean = text.replace(/@?(agent ?father|agentfather)\b/gi, '').replace(/^[\s,:;-]+/, '').trim() || body.trim() || text;
  void talkToFather(clean);
}

async function talkToFather(text: string): Promise<void> {
  if (!father) return;
  const me = father;
  me.say = {text: '…', kind: 'wait', until: Infinity};
  renderSay(me.bubble, me.say);
  try {
    const chat = await api<{id: string}>('/agent-father/chats');
    const out = await post<{messages: {role: string; content: string}[]; pending_question: unknown; proposals: {status: string}[]}>(
      `/agent-father/chats/${chat.id}/messages`, {message: text});
    const reply = [...out.messages].reverse().find((m) => m.role === 'assistant')?.content ?? '';
    me.say = {text: reply || 'Done.', kind: 'agent', until: performance.now() / 1000 + Math.min(30, 10 + reply.length / 22)};
    logLine(`<b style="color:#e9c46a">Agent Father</b> ${rich(reply)}`, 'agent');
    const waiting = out.proposals.filter((p) => p.status === 'pending').length;
    if (waiting || out.pending_question) {
      logLine(`<span class="muted">${waiting ? `${waiting} proposal(s) waiting for your confirmation` : 'He asked you a question'} — answer in the <a href="/">dashboard</a>.</span>`);
    }
  } catch (e) {
    me.say = {text: (e as Error).message, kind: 'error', until: performance.now() / 1000 + 8};
    logLine(`<b>Agent Father</b> <span class="err">${esc((e as Error).message)}</span>`, 'err');
  }
  renderSay(me.bubble, me.say);
}

function renderSay(el: HTMLDivElement, say: {text: string; kind: string} | null): void {
  if (!say) return;
  el.className = `say ${say.kind}`;
  el.innerHTML = say.kind === 'wait' ? '<span class="think"><i></i><i></i><i></i></span>' : esc(clip(plain(say.text), 180));
  el.title = say.text;
}

/** The rods spin and the ball runs only while people are really playing (both at the table). */
function animateFoosball(t: number): void {
  const fb = roomGroup?.userData.foosball as {rods: THREE.Group[]; ball: THREE.Mesh} | undefined;
  if (!fb) return;
  const players = everyone().filter((x) => x.place === 'foos' && !x.path.length).length;
  if (players < 2) return;
  fb.rods.forEach((rod, i) => {
    rod.rotation.z = Math.sin(t * 7 + i * 1.3) * 0.9;
    rod.position.z = Math.sin(t * 2.1 + i) * 0.06;
  });
  fb.ball.position.x = Math.sin(t * 1.7) * 0.5;
  fb.ball.position.z = Math.sin(t * 2.9) * 0.25;
}

// ---------------------------------------------------------------- live dashboard on the brick wall
let dashEvents: {who: string; kind: string; ts: string}[] = [];
function drawDashboard(st: Snapshot['stats']): void {
  const d = roomGroup?.userData.dashboard as {canvas: HTMLCanvasElement; tex: THREE.CanvasTexture} | undefined;
  if (!d) return;
  const timeStr = new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  const latest = dashEvents[dashEvents.length - 1];
  const sig = `${timeStr}|${st.agents}|${st.active}|${st.completed_tasks}|${father?.state?.status ?? ''}|${agents.map((a) => `${a.name}:${a.status}`).join(',')}|${latest?.ts ?? ''}:${latest?.kind ?? ''}`;
  if (sig === lastDashSig) return;
  lastDashSig = sig;
  const g = d.canvas.getContext('2d') as CanvasRenderingContext2D;
  const W = 1024;
  g.fillStyle = '#0f1218';
  g.fillRect(0, 0, W, 576);
  g.fillStyle = '#ff7cbf';
  g.font = '700 30px "Avenir Next", "Segoe UI", sans-serif';
  g.fillText('AGENT FACTORY · LIVE', 40, 58);
  g.fillStyle = '#7d8696';
  g.font = '22px "Avenir Next", "Segoe UI", sans-serif';
  g.textAlign = 'right';
  g.fillText(timeStr, W - 40, 58);
  g.textAlign = 'left';
  const tiles: [string, string, string][] = [
    [String(st.agents), 'agents', '#e6e9ef'], [String(st.active), 'active', '#3fd68a'], [String(st.completed_tasks), 'tasks done', '#7aa7ff'],
  ];
  tiles.forEach(([n, label, color], i) => {
    const x = 40 + i * 320;
    g.fillStyle = '#181d26';
    g.beginPath();
    g.roundRect(x, 90, 290, 130, 16);
    g.fill();
    g.fillStyle = color;
    g.font = '700 64px "Avenir Next", "Segoe UI", sans-serif';
    g.fillText(n, x + 24, 172);
    g.fillStyle = '#9aa3b2';
    g.font = '24px "Avenir Next", "Segoe UI", sans-serif';
    g.fillText(label, x + 24, 204);
  });
  // Who is doing what right now (real statuses), and the latest real events.
  g.font = '24px "Avenir Next", "Segoe UI", sans-serif';
  const people = [...(father?.state ? [{name: 'Agent Father', status: father.state.status}] : []), ...agents.map((a) => ({name: a.name, status: a.status}))];
  people.slice(0, 6).forEach((p, i) => {
    const y = 270 + i * 46;
    g.fillStyle = {thinking: '#a78bfa', working: '#60a5fa', searching: '#22d3ee', completed: '#3fd68a', failed: '#f87171'}[p.status as string] ?? '#6b7280';
    g.beginPath();
    g.arc(52, y - 8, 8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#e6e9ef';
    g.fillText(clip(p.name, 18), 72, y);
    g.fillStyle = '#9aa3b2';
    g.fillText(STATUS_LABEL[p.status as Status] ?? p.status, 300, y);
  });
  g.fillStyle = '#9aa3b2';
  g.font = '22px "Avenir Next", "Segoe UI", sans-serif';
  g.fillText('Latest', 560, 262);
  dashEvents.slice(-6).reverse().forEach((e, i) => {
    g.fillStyle = '#e6e9ef';
    g.fillText(`${hhmmss(e.ts).slice(0, 5)}  ${clip(e.who, 12)} · ${(KIND_LABEL[e.kind] ?? ['', e.kind])[1].toLowerCase()}`, 560, 300 + i * 42);
  });
  d.tex.needsUpdate = true;
}

// ---------------------------------------------------------------- render loop
const tmp = new THREE.Vector3();
function updateOverlay(s: Pick<Seat, 'ch' | 'label' | 'bubble' | 'say' | 'ui'>): void {
  const showLabel = settings.labels;
  const hasSay = Boolean(s.say);
  const ui = (s.ui ??= {lx: NaN, ly: NaN, lVis: false, bx: NaN, by: NaN, bVis: false});
  if (!showLabel && !hasSay) {
    if (ui.lVis) {
      ui.lVis = false;
      s.label.style.opacity = '0';
    }
    if (ui.bVis) {
      ui.bVis = false;
      s.bubble.hidden = true;
    }
    return;
  }
  s.ch.headWorld(tmp);
  tmp.y += 0.32;
  tmp.project(camera);
  const inFront = tmp.z < 1;
  const lVis = showLabel && inFront && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1;
  const sx = Math.round(((tmp.x + 1) / 2) * viewW * 2) * 0.5;
  const sy = Math.round(((1 - tmp.y) / 2) * viewH * 2) * 0.5;
  if (lVis !== ui.lVis) {
    ui.lVis = lVis;
    s.label.style.opacity = lVis ? '1' : '0';
  }
  if (lVis && (sx !== ui.lx || sy !== ui.ly)) {
    ui.lx = sx;
    ui.ly = sy;
    s.label.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
  }
  const bVis = hasSay && inFront;
  if (bVis !== ui.bVis) {
    ui.bVis = bVis;
    s.bubble.hidden = !bVis;
  }
  if (bVis && (sx !== ui.bx || sy !== ui.by)) {
    ui.bx = sx;
    ui.by = sy;
    s.bubble.style.transform = `translate(${sx}px, ${sy - 30}px) translate(-50%, -100%)`;
  }
}

let rafId = 0;
let lastTickMs = 0;
let lastRenderTime = 0;
let pendingDt = 0;
let highHzFrames = 0;
let cameraMoving = false;
let lastCamChange = 0;
controls.addEventListener('start', () => { cameraMoving = true; lastCamChange = performance.now() / 1000; });
controls.addEventListener('change', () => { lastCamChange = performance.now() / 1000; });
controls.addEventListener('end', () => { cameraMoving = false; });

function scheduleFrame(): void {
  if (!rafId && !document.hidden) rafId = requestAnimationFrame(frame);
}

function frame(tickMs = performance.now()): void {
  rafId = 0;
  if (document.hidden) return;
  scheduleFrame();

  const rawMs = lastTickMs ? tickMs - lastTickMs : 16.7;
  lastTickMs = tickMs;
  if (rawMs < 11) highHzFrames = Math.min(20, highHzFrames + 1);
  else if (rawMs > 13) highHzFrames = Math.max(0, highHzFrames - 1);

  const rawDt = Math.min(clock.getDelta(), 0.1);
  pendingDt = Math.min(pendingDt + rawDt, 0.1);

  const now = tickMs / 1000;
  const busyMotion = Boolean(flight) || cameraMoving || (now - lastCamChange < 0.8) || allSeats.some((s) => s.path.length > 0);
  // Throttle background unfocused window to ~15 fps, and halve >90 Hz panels when idle.
  if (!document.hasFocus()) {
    if (now - lastRenderTime < 0.064) return;
  } else if (highHzFrames >= 10 && !busyMotion && now - lastRenderTime < 0.015) {
    return;
  }

  lastRenderTime = now;
  const dt = pendingDt || rawDt;
  pendingDt = 0;
  const t = clock.elapsedTime;

  if (flight) {
    const k = Math.min(1, (tickMs - flight.start) / flight.ms);
    const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
    camera.position.lerpVectors(flight.from, flight.to, e);
    controls.target.lerpVectors(flight.tFrom, flight.tTo, e);
    if (k >= 1) flight = null;
  }
  controls.update();
  for (const s of seats.values()) {
    updateBehaviour(s, now, dt);
    const {pose, seated} = poseFor(s, now);
    s.ch.animate(pose, t, dt, s.index * 1.7, seated);
    const sig = screenSignature(s.agent);
    const animated = s.agent.status === 'thinking' || s.agent.status === 'working' || s.agent.status === 'searching' || s.agent.status === 'starting';
    if (sig !== s.screenSig || (animated && Math.floor(t * 2) !== Math.floor((t - dt) * 2))) {
      s.screenSig = sig;
      drawScreen(s, t);
    }
    if (s.ring.visible) (s.ring.material as THREE.MeshBasicMaterial).opacity = 0.55 + Math.sin(t * 4) * 0.3;
    if (s.say && now > s.say.until) s.say = null;
    updateOverlay(s);
    if (s.label.classList.contains('asleep') !== s.asleep) renderLabel(s);
  }
  updateFather(t, dt, now);
  atmo.update(t, dt);
  animateFoosball(t);
  placeCoffee();
  if (composer) composer.render();
  else renderer.render(scene, camera);
}

// ---------------------------------------------------------------- input
const ray = new THREE.Raycaster();
let downAt: {x: number; y: number} | null = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  downAt = {x: e.clientX, y: e.clientY};
  flight = null;
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) return;
  const p = new THREE.Vector2((e.clientX / viewW) * 2 - 1, -(e.clientY / viewH) * 2 + 1);
  ray.setFromCamera(p, camera);
  const hit = ray.intersectObjects(deskGroup.children, true).find((h) => h.object.userData.agentId);
  if (hit) focusAgent(hit.object.userData.agentId as string);
});
addEventListener('resize', () => {
  viewW = innerWidth;
  viewH = innerHeight;
  camera.aspect = viewW / viewH;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(targetDpr());
  renderer.setSize(viewW, viewH);
  composer?.setSize(viewW, viewH);
  placePanel();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  } else {
    lastTickMs = 0;
    pendingDt = 0;
    clock.getDelta();
    scheduleFrame();
  }
});
$('#p-close').addEventListener('click', closePanel);
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && selected) closePanel();
});
document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.addEventListener('click', () => {
  tab = b.dataset.tab as string;
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  for (const id of ['feed', 'browser', 'logs', 'result']) $(`#tab-${id}`).hidden = id !== tab;
  if (tab === 'logs') startLogs();
  else stopLogs();
}));
$('#tab-feed').addEventListener('scroll', () => {
  const el = $('#tab-feed');
  followFeed = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
});
$('#agent-list').addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('[data-agent]')?.dataset.agent;
  if (id) focusAgent(id);
});
const toggle = (btn: string, box: string, onOpen?: () => void) => $(btn).addEventListener('click', () => {
  const el = $(box);
  el.hidden = !el.hidden;
  $(btn).setAttribute('aria-expanded', String(!el.hidden));
  if (!el.hidden) onOpen?.();
});
toggle('#btn-list', '#agent-list', () => renderAgentList(true));
toggle('#btn-settings', '#settings');
const nameInput = $<HTMLInputElement>('#set-name');
nameInput.value = settings.name;
$('#office-name').textContent = settings.name;
nameInput.addEventListener('input', () => {
  settings.name = nameInput.value.trim() || 'AI Office';
  $('#office-name').textContent = settings.name;
  saveSettings();
});
for (const [id, key] of [['#set-ambient', 'ambient'], ['#set-labels', 'labels'], ['#set-shadows', 'shadows'], ['#set-quality', 'quality'], ['#set-coffee', 'coffeeTalk']] as const) {
  const cb = $<HTMLInputElement>(id);
  cb.checked = settings[key];
  cb.addEventListener('change', () => {
    settings[key] = cb.checked;
    saveSettings();
    if (key === 'quality') {
      disposeComposer(composer);
      composer = cb.checked ? makeComposer(renderer, scene, camera) : null;
    }
    if (key === 'shadows') {
      renderer.shadowMap.enabled = cb.checked;
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m) m.needsUpdate = true;
      });
    }
  });
}
const moodSelect = $<HTMLSelectElement>('#set-mood');
moodSelect.value = atmo.mood;
moodSelect.addEventListener('change', () => {
  settings.mood = moodSelect.value as Mood;
  atmo.setMood(settings.mood);
  saveSettings();
});
$('#set-reset').addEventListener('click', () => {
  const v = defaultView(layout);
  flyTo(v.pos, v.target);
});

// ---------------------------------------------------------------- talking to the agents
// Orders (go to the meeting table, nap, wake up, wave…) only move the characters: they are visual.
// Anything else addressed to an agent is a real message: its own model answers.
type Order = {kind: 'move'; place: Place} | {kind: 'sleep'} | {kind: 'wake'} | {kind: 'gesture'; gesture: Gesture};
const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');
const RX = {
  everyone: /\b(tout le monde|tous|toutes|everyone|everybody|all of you|team|equipe|l equipe)\b/,
  move: /\b(va|vas|allez|aller|go|move|rejoins|rejoignez|rejoindre|venez|viens|retourne|retournez|retourner|reviens|revenez|revenir|back|come|filez|file|installe|installez|assieds|asseyez|prenez|prends|take)\b/,
  father: /\b(agent ?father|agentfather)\b/,
  meeting: /\b(reunion|meeting|salle de reunion|table de reunion)\b/,
  coffee: /\b(cafe|coffee|cuisine|kitchen|machine a cafe)\b/,
  sofa: /\b(canape|sofa|banquette|lounge|coin detente|detente|fauteuil)\b/,
  booth: /\b(cabine|cabines|phone booth|booth|telephoner|telephone|appel|call)\b/,
  board: /\b(tableau|whiteboard|board|paperboard)\b/,
  bar: /\b(bar|mange debout|high table)\b/,
  desk: /\b(bureau|bureaux|poste|postes|desk|desks|place|places)\b/,
  toWork: /\b(au travail|au boulot|back to work|retour au bureau|retournez travailler)\b/,
  sleep: /\b(dors|dormez|dormir|dodo|sieste|sleep|nap|reposez vous|repose toi|faites une sieste)\b/,
  wake: /\b(reveille|reveillez|reveiller|wake|debout|leve toi|levez vous)\b/,
  wave: /\b(salue|saluez|saluer|dis bonjour|dites bonjour|wave|say hi|say hello|coucou)\b/,
  dance: /\b(danse|dansez|danser|dance)\b/,
  stretch: /\b(etire toi|etirez vous|stretch)\b/,
};

const DISCUSS = /\b(parle|parlez|parler|discute|discutez|discuter|discussion|talk|discuss|debat|debattez|debattre|reflechissez|brainstorm|brainstormez|mettez vous d accord|trouvez une solution|trouve une solution|cherchez une solution|travaillez ensemble|collaborez|echangez|work it out|figure out)\b/;
/** "Alex, parle avec Sam et trouvez une solution…": a real discussion between the named agents. */
function isDiscussion(text: string, who: Seat[]): boolean {
  return who.length >= 2 && DISCUSS.test(norm(text));
}

function parseOrder(text: string): Order | null {
  const t = norm(text);
  if (/\?\s*$/.test(text)) return null; // a question is a conversation, not an order
  if (RX.wake.test(t)) return {kind: 'wake'};
  if (RX.sleep.test(t)) return {kind: 'sleep'};
  if (RX.dance.test(t)) return {kind: 'gesture', gesture: 'dance'};
  if (RX.wave.test(t)) return {kind: 'gesture', gesture: 'wave'};
  if (RX.stretch.test(t)) return {kind: 'gesture', gesture: 'stretch'};
  if (RX.toWork.test(t)) return {kind: 'move', place: 'desk'};
  if (/\b(baby ?foot|babyfoot|foosball|table soccer)\b/.test(t)) return {kind: 'move', place: 'foos'};
  if (/\b(telephone|telephoner|appelle|passe un appel|make a call|take a call)\b/.test(t)) return {kind: 'move', place: 'booth'};
  if (RX.move.test(t) || /\b(voir|see|visit|rendre visite)\b/.test(t)) {
    if (RX.father.test(t)) return {kind: 'move', place: 'father'};
  }
  if (RX.move.test(t)) {
    if (RX.meeting.test(t)) return {kind: 'move', place: 'meeting'};
    if (RX.coffee.test(t)) return {kind: 'move', place: 'coffee'};
    if (RX.sofa.test(t)) return {kind: 'move', place: 'sofa'};
    if (RX.booth.test(t)) return {kind: 'move', place: 'booth'};
    if (RX.board.test(t)) return {kind: 'move', place: 'board'};
    if (RX.bar.test(t)) return {kind: 'move', place: 'bar'};
    if (RX.desk.test(t)) return {kind: 'move', place: 'desk'};
  }
  return null;
}

/** Only the agents explicitly named in the text. */
function addresseesNamed(text: string): Seat[] {
  const t = norm(text);
  return [...seats.values()].filter((s) => new RegExp(`(^|[^a-z0-9])${norm(s.agent.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(t));
}

/** Agents named in the text ("Sam et Alex …"), everyone, or else the selected / only agent. */
function addressees(text: string): Seat[] {
  const t = norm(text);
  if (RX.everyone.test(t)) return [...seats.values()];
  // In the order they are named: the first one named leads (opens a meeting and writes its solution).
  const named = [...seats.values()]
    .map((s) => ({s, at: t.search(new RegExp(`(^|[^a-z0-9])${norm(s.agent.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`))}))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.s);
  if (named.length) return named;
  if (selected && seats.has(selected)) return [seats.get(selected) as Seat];
  return seats.size === 1 ? [...seats.values()] : [];
}

function stripNames(text: string, who: Seat[]): string {
  let out = text.trim();
  for (let k = 0; k < 3; k++) {
    for (const s of who) {
      out = out.replace(new RegExp(`^(hey|hi|salut|bonjour|dis|dites)?\\s*${s.agent.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(,|:|et|and|&)?\\s*`, 'i'), '');
    }
  }
  return out || text.trim();
}

/** Escaped text with **bold** rendered (the models often answer in Markdown). */
const rich = (t: string) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const plain = (t: string) => t.replace(/\*\*(.+?)\*\*/g, '$1');

const PLACE_LABEL: Record<Place, string> = {desk: 'their desk', coffee: 'the coffee bar', meeting: 'the meeting table', sofa: 'the lounge',
  father: "Agent Father's office", booth: 'a phone booth', board: 'the whiteboard', bar: 'the high table', foos: 'the foosball table'};
function logLine(html: string, cls = ''): void {
  const ol = $('#chatlog');
  const li = document.createElement('li');
  li.className = cls;
  li.innerHTML = html;
  ol.appendChild(li);
  while (ol.children.length > 40) ol.firstElementChild?.remove();
  $('#chatlog-wrap').hidden = false;
  ol.scrollTop = ol.scrollHeight;
}

function applyOrder(who: Seat[], order: Order): void {
  const now = performance.now() / 1000;
  const names = who.map((s) => esc(s.agent.name)).join(', ');
  for (const s of who) {
    if (order.kind === 'move') {
      s.asleep = false;
      const place = s.agent.id === FATHER && order.place === 'father' ? 'desk' : order.place;
      sendTo(s, place, true);
      // Sent back to work: stay there a while before any ambient activity.
      if (place === 'desk') s.nextAmbient = now + 60 + Math.random() * 30;
    } else if (order.kind === 'sleep') {
      s.asleep = true;
      s.gesture = null;
    } else if (order.kind === 'wake') {
      const was = s.asleep;
      s.asleep = false;
      if (was) {
        s.gesture = 'stretch';
        s.gestureUntil = now + 3;
      }
    } else {
      s.asleep = false;
      s.gesture = order.gesture;
      s.gestureUntil = now + (order.gesture === 'dance' ? 7 : order.gesture === 'wave' ? 3.5 : 4);
    }
    renderLabel(s);
  }
  const what = order.kind === 'move' ? `go to ${PLACE_LABEL[order.place]}` : order.kind === 'sleep' ? 'take a nap'
    : order.kind === 'wake' ? 'wake up' : order.gesture === 'dance' ? 'dance' : order.gesture === 'wave' ? 'wave' : 'stretch';
  logLine(`<b>${names}</b> → ${what} <span class="muted">· visual only, the agents keep answering on Telegram</span>`, 'order');
  const busy = who.filter((s) => BUSY.includes(s.agent.status));
  if (busy.length && order.kind !== 'wake') {
    logLine(`<span class="muted">${busy.map((s) => esc(s.agent.name)).join(', ')} ${busy.length > 1 ? 'are' : 'is'} working right now and will do it after the current task.</span>`);
  }
}

async function talkTo(s: Seat, text: string): Promise<void> {
  if (!['active', 'unhealthy'].includes(s.agent.state)) {
    logLine(`<b>${esc(s.agent.name)}</b> is ${esc(STATUS_LABEL[s.agent.status].toLowerCase())}: switch it on to talk to it.`, 'err');
    return;
  }
  s.say = {text: '…', kind: 'wait', until: Infinity};
  renderBubble(s);
  try {
    const r = await post<{reply: string}>(`/agents/${s.agent.id}/message`, {text});
    s.say = {text: r.reply, kind: 'agent', until: performance.now() / 1000 + Math.min(25, 8 + r.reply.length / 25)};
    logLine(`<b style="color:${s.color}">${esc(s.agent.name)}</b> ${rich(r.reply)}`, 'agent');
  } catch (e) {
    s.say = {text: (e as Error).message, kind: 'error', until: performance.now() / 1000 + 8};
    logLine(`<b>${esc(s.agent.name)}</b> <span class="err">${esc((e as Error).message)}</span>`, 'err');
  }
  renderBubble(s);
}

function renderBubble(s: Seat): void {
  if (!s.say) return;
  s.bubble.className = `say ${s.say.kind}`;
  s.bubble.innerHTML = s.say.kind === 'wait' ? '<span class="think"><i></i><i></i><i></i></span>' : esc(clip(plain(s.say.text), 180));
  s.bubble.title = s.say.text;
}

// ---------------------------------------------------------------- coffee breaks (real conversations)
// Two colleagues meet at the bar with a coffee and chat. Every line is written by the speaking
// agent's own model (a session dedicated to this coffee break), shown live in a small popup.
const COFFEE_TOGETHER = /\b(prenez un cafe|prends un cafe|pause cafe|cafe ensemble|coffee together|coffee break|have a coffee|take a coffee)\b/;
const COFFEE_CHAT_EVERY = 180; // at most one automatic coffee chat every 3 minutes (each line is a model call)
const COFFEE_TURNS = 4;
let lastCoffeeChat = -Infinity;
let coffee: {a: Seat; b: Seat; lines: {who: Seat; text: string}[]; el: HTMLDivElement; done: boolean; stopped: boolean} | null = null;

async function coffeeChat(a: Seat, b: Seat): Promise<void> {
  if (coffee) return;
  for (const x of [a, b]) {
    if (!['active', 'unhealthy'].includes(x.agent.state)) {
      logLine(`${esc(x.agent.name)} is not running: no coffee break.`, 'err');
      return;
    }
  }
  lastCoffeeChat = performance.now() / 1000;
  const el = document.createElement('div');
  el.className = 'coffee-pop';
  $('#labels').append(el);
  const c = {a, b, lines: [] as {who: Seat; text: string}[], el, done: false, stopped: false};
  coffee = c;
  for (const x of [a, b]) {
    x.asleep = false;
    x.coffeeChat = {speaking: false};
    x.inMeeting = true; // their own coffee-chat replies make them "Thinking": they stay at the bar for it
    sendTo(x, 'bar', true);
  }
  renderCoffee();
  const session = 'meet-c' + Date.now().toString(36);
  // Wait until both are at the high table (or something real happens).
  for (let i = 0; i < 60 && (a.path.length || b.path.length); i++) await new Promise((r) => setTimeout(r, 500));
  const recent = (x: Seat) => x.agent.last_completed?.task
    ? ` Ton dernier échange avec un client : « ${clip(x.agent.last_completed.task, 90)} » → tu as répondu « ${clip(x.agent.last_completed.reply, 90)} ».`
    : '';
  try {
    for (let turn = 0; turn < COFFEE_TURNS && !c.stopped; turn++) {
      const me = turn % 2 === 0 ? a : b;
      const other = me === a ? b : a;
      if (a.agent.status === 'failed' || b.agent.status === 'failed') break;
      const said = c.lines.slice(-3).map((l) => `${l.who.agent.name} : ${l.text}`).join('\n');
      const prompt = turn === 0
        ? `Pause café dans les locaux de l'entreprise. Tu es ${me.agent.name} (${me.agent.job}). Tu retrouves ton collègue ${other.agent.name} `
          + `(${other.agent.job}) à la machine à café.${recent(me)} Lance une conversation naturelle entre collègues, en 1 ou 2 phrases courtes : `
          + 'parle de ton travail récent, d\'un client, ou demande-lui comment se passe sa journée. En français, sans liste.'
        : `Pause café avec ${other.agent.name} (${other.agent.job}). Ce qui vient d'être dit :\n${said}\n\n`
          + (turn === COFFEE_TURNS - 1
            ? 'Réponds en 1 ou 2 phrases courtes et termine gentiment la pause (tu retournes travailler). En français.'
            : 'Réponds naturellement en 1 ou 2 phrases courtes, comme un collègue à la machine à café. En français, sans liste.');
      me.coffeeChat = {speaking: true};
      renderCoffee(me);
      let text: string;
      try {
        text = (await post<{reply: string}>(`/agents/${me.agent.id}/message`, {text: prompt, session})).reply;
      } catch (e) {
        c.lines.push({who: me, text: `(${(e as Error).message})`});
        break;
      }
      c.lines.push({who: me, text: plain(text)});
      renderCoffee();
      await new Promise((r) => setTimeout(r, 2500 + Math.min(4000, text.length * 25))); // time to read
      me.coffeeChat = {speaking: false};
    }
  } finally {
    c.done = true;
    renderCoffee();
    for (const x of [a, b]) {
      x.coffeeChat = null;
      x.inMeeting = false;
      if (x.place === 'bar') sendTo(x, 'desk', false);
      x.nextAmbient = performance.now() / 1000 + 40 + Math.random() * 30;
    }
    setTimeout(() => {
      c.el.remove();
      if (coffee === c) coffee = null;
    }, 12000);
  }
}

function renderCoffee(typing?: Seat): void {
  const c = coffee;
  if (!c) return;
  const lines = c.lines.map((l) => `<p><b style="color:${l.who.color}">${esc(l.who.agent.name)}</b> ${esc(l.text)}</p>`).join('');
  c.el.innerHTML = `<header>☕ ${esc(c.a.agent.name)} &amp; ${esc(c.b.agent.name)}<button aria-label="Close">✕</button></header>`
    + (lines || '<p class="muted">On their way to the coffee machine…</p>')
    + (typing ? `<p class="muted">${esc(typing.agent.name)} <span class="think"><i></i><i></i><i></i></span></p>` : '')
    + (c.done ? '<p class="muted">Back to work.</p>' : '');
  c.el.querySelector('button')?.addEventListener('click', () => {
    c.stopped = true;
    c.el.remove();
  });
  c.el.scrollTop = c.el.scrollHeight;
}

const _coffeeA = new THREE.Vector3();
const _coffeeB = new THREE.Vector3();
let _coffeeUi = {x: NaN, y: NaN, vis: false};

/** Keeps the popup above the two colleagues. */
function placeCoffee(): void {
  const c = coffee;
  if (!c || !c.el.isConnected) {
    _coffeeUi.vis = false;
    return;
  }
  c.a.ch.headWorld(_coffeeA);
  c.b.ch.headWorld(_coffeeB);
  _coffeeA.add(_coffeeB).multiplyScalar(0.5);
  _coffeeA.y += 0.5;
  _coffeeA.project(camera);
  const visible = _coffeeA.z < 1;
  if (visible !== _coffeeUi.vis) {
    _coffeeUi.vis = visible;
    c.el.style.opacity = visible ? '1' : '0';
  }
  const x = Math.round(Math.max(150, Math.min(viewW - 150, ((_coffeeA.x + 1) / 2) * viewW)) * 2) * 0.5;
  const y = Math.round(Math.max(220, ((1 - _coffeeA.y) / 2) * viewH) * 2) * 0.5;
  if (x !== _coffeeUi.x || y !== _coffeeUi.y) {
    _coffeeUi.x = x;
    _coffeeUi.y = y;
    c.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  }
}

// ---------------------------------------------------------------- discussions between agents
// The platform relays what each agent says to the others. Every line is produced by the speaking
// agent's own model, in a session dedicated to this meeting (separate from Telegram and office chat).
const MEETING_ROUNDS = 3;
let meeting: {id: string; seats: Seat[]; stopped: boolean} | null = null;

const agrees = (t: string) => /^\W*(accord|agreed|d accord)\b/.test(norm(t));
const who = (s: Seat) => `${s.agent.name} (${s.agent.job})`;

async function runDiscussion(seatsIn: Seat[], instruction: string): Promise<void> {
  if (meeting) {
    logLine('A meeting is already running. Stop it first.', 'err');
    return;
  }
  const team = seatsIn.slice(0, 4);
  const off = team.filter((s) => !['active', 'unhealthy'].includes(s.agent.state));
  if (off.length) {
    logLine(`${off.map((s) => esc(s.agent.name)).join(', ')} ${off.length > 1 ? 'are' : 'is'} not running: switch ${off.length > 1 ? 'them' : 'it'} on first.`, 'err');
    return;
  }
  const m = {id: 'meet-' + Date.now().toString(36), seats: team, stopped: false};
  meeting = m;
  for (const s of team) {
    s.inMeeting = true;
    s.asleep = false;
    sendTo(s, 'meeting', true);
  }
  if (!selected) {
    // Aim below the table so it sits in the upper half, above the conversation log.
    const c = new THREE.Vector3(layout.meeting.x, 0, layout.meeting.z);
    flyTo(c.clone().add(new THREE.Vector3(2.4, 5.4, 6.4)), c.clone().add(new THREE.Vector3(0.2, -0.4, 1.4)), 1200);
  }
  logLine(`🗣 <b>Meeting</b> ${team.map((s) => `<b style="color:${s.color}">${esc(s.agent.name)}</b>`).join(', ')} — “${esc(instruction)}”
    <button class="tbtn mini" id="meeting-stop">Stop</button>`, 'meeting');
  const said: {name: string; text: string}[] = [];
  const heard = new Map<Seat, number>(); // how much of the transcript each agent has already seen
  const lastWords = new Map<Seat, string>();
  const transcript = (from: number) => said.slice(from).map((l) => `${l.name} : ${l.text}`).join('\n\n');
  try {
    for (let round = 1; round <= MEETING_ROUNDS && !m.stopped; round++) {
      for (const s of team) {
        if (m.stopped) break;
        const others = team.filter((x) => x !== s).map(who).join(', ');
        const seen = heard.get(s);
        const prompt = seen === undefined
          ? `Réunion d'équipe dans le bureau Agent Factory. Tu es ${s.agent.name}. Participants : ${others}.\n`
            + `Consigne de l'utilisateur : « ${instruction} »\n`
            + 'Vous devez discuter ensemble et trouver une solution concrète.\n'
            + (said.length ? `Ce qui a déjà été dit :\n${transcript(0)}\n\n` : 'Tu ouvres la discussion.\n')
            + 'Réponds maintenant à tes collègues en 2 à 4 phrases, de façon concrète, dans la langue de la consigne.'
          : `Suite de la réunion. Depuis ta dernière intervention :\n${transcript(seen)}\n\n`
            + 'Réagis en 2 à 4 phrases : construis sur leurs idées ou dis ce qui coince. '
            + 'Si vous êtes tous d\'accord sur une solution, commence ta réponse par « ACCORD : ».';
        const reply = await speak(s, prompt, m.id);
        if (reply === null) {
          m.stopped = true;
          break;
        }
        said.push({name: s.agent.name, text: reply});
        heard.set(s, said.length);
        lastWords.set(s, reply);
      }
      if (round >= 2 && team.every((s) => agrees(lastWords.get(s) ?? ''))) break;
    }
    if (!m.stopped) {
      const lead = team[0];
      const summary = await speak(lead, `Fin de la réunion. Voici les derniers échanges :\n${transcript(heard.get(lead) ?? 0)}\n\n`
        + 'Rédige la solution retenue par l\'équipe en 3 à 6 points concrets, sans introduction, dans la langue de la consigne.', m.id, true);
      if (summary !== null) {
        logLine(`✅ <b>Solution</b> <span class="muted">(written by ${esc(lead.agent.name)})</span>\n${rich(summary)}`, 'solution');
      }
    } else {
      logLine('Meeting stopped.', 'muted');
    }
  } finally {
    meeting = null;
    $('#meeting-stop')?.remove();
    // Back to their desks a little later (visual).
    setTimeout(() => {
      for (const s of team) {
        s.inMeeting = false;
        if (s.place === 'meeting') sendTo(s, 'desk', false);
      }
    }, 8000);
  }
}

/** One turn: the agent's real model answers; shown in its bubble and in the log. null = failed. */
async function speak(s: Seat, prompt: string, session: string, isSummary = false): Promise<string | null> {
  s.say = {text: '…', kind: 'wait', until: Infinity};
  renderBubble(s);
  try {
    const r = await post<{reply: string}>(`/agents/${s.agent.id}/message`, {text: prompt, session});
    s.say = {text: r.reply, kind: 'agent', until: performance.now() / 1000 + Math.min(30, 10 + r.reply.length / 22)};
    renderBubble(s);
    if (!isSummary) logLine(`<b style="color:${s.color}">${esc(s.agent.name)}</b> ${rich(r.reply)}`, 'agent');
    return r.reply;
  } catch (e) {
    s.say = {text: (e as Error).message, kind: 'error', until: performance.now() / 1000 + 8};
    renderBubble(s);
    logLine(`<b>${esc(s.agent.name)}</b> <span class="err">${esc((e as Error).message)}</span>`, 'err');
    return null;
  }
}

$('#chatlog').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).id === 'meeting-stop' && meeting) {
    meeting.stopped = true;
    logLine('Stopping after the current turn…', 'muted');
  }
});

let csrf = '';
async function post<T>(path: string, body: unknown): Promise<T> {
  if (!csrf) csrf = (await api<{csrf_token: string}>('/me')).csrf_token;
  const r = await fetch('/api' + path, {method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf}, body: JSON.stringify(body)});
  if (r.status === 401) location.href = '/login';
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as {detail?: string}).detail || `HTTP ${r.status}`);
  return data as T;
}

let mentionTrigger: MentionTrigger | null = null;
let mentionMatches: MentionCandidate[] = [];
let mentionSelectedIdx = 0;

function mentionCandidates(): MentionCandidate[] {
  const seatList = [...seats.values()];
  const activeCount = seatList.filter((s) => ['active', 'unhealthy'].includes(s.agent.state)).length;
  const list: MentionCandidate[] = [];
  if (seatList.length > 0) {
    list.push({
      id: '__everyone__',
      insert: 'everyone',
      label: '@everyone',
      kind: 'everyone',
      status: activeCount > 0 ? 'active' : 'off',
      statusLabel: `${activeCount}/${seatList.length} running`,
      color: '#60a5fa',
      sub: 'All agents in the office',
      active: activeCount > 0,
      aliases: ['everyone', 'all', 'tous', 'everybody'],
    });
  }
  for (const s of seatList) {
    const running = ['active', 'unhealthy'].includes(s.agent.state);
    const busy = BUSY.includes(s.agent.status);
    list.push({
      id: s.agent.id,
      insert: s.agent.name,
      label: `@${s.agent.name}`,
      kind: 'agent',
      status: !running ? 'off' : busy ? 'busy' : 'active',
      statusLabel: STATUS_LABEL[s.agent.status],
      color: s.color,
      sub: s.agent.job,
      active: running,
    });
  }
  if (father) {
    const st = father.state?.status ?? 'waiting';
    list.push({
      id: FATHER,
      insert: 'Agent Father',
      label: '@Agent Father',
      kind: 'father',
      status: BUSY.includes(st) ? 'busy' : 'active',
      statusLabel: STATUS_LABEL[st],
      color: '#e9c46a',
      sub: 'Creates & manages your agents',
      active: true,
      aliases: ['agent father', 'agentfather', 'father'],
    });
  }
  return list;
}

function closeMentionMenu(): void {
  mentionTrigger = null;
  mentionMatches = [];
  mentionSelectedIdx = 0;
  $('#mention-menu').hidden = true;
}

function renderMentionMenu(): void {
  const input = $<HTMLInputElement>('#cmd-input');
  const menu = $('#mention-menu');
  const all = mentionCandidates();
  const cursor = input.selectionStart ?? input.value.length;
  const trigger = findMentionTrigger(input.value, cursor, all);
  if (!trigger || !all.length) {
    closeMentionMenu();
    return;
  }
  mentionTrigger = trigger;
  mentionMatches = filterMentionCandidates(all, trigger.query);
  if (mentionSelectedIdx >= mentionMatches.length) mentionSelectedIdx = 0;
  if (!mentionMatches.length) {
    menu.innerHTML = '<div class="mention-empty">No matching agent found</div>';
    menu.hidden = false;
    return;
  }
  menu.innerHTML = mentionMatches.map((c, idx) => `
    <button type="button" role="option" aria-selected="${idx === mentionSelectedIdx}" class="mention-item ${idx === mentionSelectedIdx ? 'is-active' : ''} ${c.active ? '' : 'is-off'}" data-mention-idx="${idx}">
      <span class="mention-item-left">
        <span class="mention-swatch ${c.kind === 'everyone' ? 'is-all' : ''}" ${c.kind === 'everyone' ? '' : `style="background:${c.color}"`}></span>
        <span class="mention-text">
          <span class="mention-name">${esc(c.label)}</span>
          <span class="mention-sub">${esc(c.sub)}</span>
        </span>
      </span>
      <span class="mention-status s-${c.status}"><i></i>${esc(c.statusLabel)}</span>
    </button>
  `).join('');
  menu.hidden = false;
  menu.querySelector<HTMLElement>('.mention-item.is-active')?.scrollIntoView({block: 'nearest'});
}

function pickMentionAt(idx: number): void {
  const chosen = mentionMatches[idx];
  if (!chosen || !mentionTrigger) return;
  const input = $<HTMLInputElement>('#cmd-input');
  const applied = applyMentionInsertion(input.value, mentionTrigger, chosen.insert);
  input.value = applied.text;
  input.focus();
  input.setSelectionRange(applied.cursor, applied.cursor);
  closeMentionMenu();
}

function formatMentionsHtml(raw: string): string {
  const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenMap = new Map<string, string>();
  tokenMap.set('everyone', '#60a5fa');
  tokenMap.set('all', '#60a5fa');
  tokenMap.set('agent father', '#e9c46a');
  tokenMap.set('agentfather', '#e9c46a');
  for (const s of seats.values()) {
    tokenMap.set(s.agent.name.toLowerCase(), s.color);
  }
  const names = [...tokenMap.keys()].sort((a, b) => b.length - a.length);
  const rx = new RegExp(`@(?:${names.map(escRe).join('|')})(?=$|[\\s,.:;!?()\\[\\]{}"'،؛/])`, 'gi');
  let out = '';
  let last = 0;
  for (const m of raw.matchAll(rx)) {
    const idx = m.index ?? 0;
    if (idx > 0 && !/[\s"'([{،]/.test(raw[idx - 1])) continue;
    out += esc(raw.slice(last, idx));
    const color = tokenMap.get(m[0].slice(1).toLowerCase()) ?? '#6aa7ff';
    out += `<span class="mention-tag" style="--mc:${color}">${esc(m[0])}</span>`;
    last = idx + m[0].length;
  }
  return out + esc(raw.slice(last));
}

$('#cmd').addEventListener('submit', (e) => {
  e.preventDefault();
  closeMentionMenu();
  const input = $<HTMLInputElement>('#cmd-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  logLine(`<span class="you">You</span> ${formatMentionsHtml(text)}`, 'you');

  const seatEntries = [...seats.values()].map((s) => ({seat: s, name: s.agent.name}));
  const routed = parseMentionRouting(text, seatEntries);
  const explicitAgents = routed.mentionedAgents.map((x) => x.seat);
  const named = explicitAgents.length ? explicitAgents : addresseesNamed(text);

  const toFather = routed.mentionsFather
    ? (routed.fatherFirst || (!routed.mentionsEveryone && named.length === 0))
    : named.length === 0
      ? mentionsFather(text) || selected === FATHER
      : FATHER_FIRST.test(norm(text)); // "Agent Father, ask Alex…" vs "Alex, go to Agent Father's office"

  if (toFather) {
    handleFather(routed.cleanedMessage || text, named);
    return;
  }

  const who = routed.mentionsEveryone
    ? [...seats.values()]
    : explicitAgents.length
      ? explicitAgents
      : addressees(text);

  if (!who.length) {
    logLine('Who is it for? Use <b>@</b> to mention an agent, say “@everyone”, or click an agent first.', 'err');
    return;
  }

  const cleanText = routed.cleanedMessage || stripNames(text, who);
  const hasExplicitMention = routed.mentionsEveryone || explicitAgents.length > 0;
  const activePool = who.filter((s) => ['active', 'unhealthy'].includes(s.agent.state));

  if (who.length >= 2 && COFFEE_TOGETHER.test(norm(cleanText || text))) {
    const pair = routed.mentionsEveryone && activePool.length >= 2 ? activePool : who;
    if (coffee) logLine('A coffee break is already going on.', 'err');
    else void coffeeChat(pair[0], pair[1]);
    return;
  }

  if (isDiscussion(cleanText || text, who)) {
    const team = routed.mentionsEveryone ? activePool : who;
    if (routed.mentionsEveryone && team.length < 2) {
      logLine('Need at least 2 running agents for a team meeting.', 'err');
      return;
    }
    void runDiscussion(team, cleanText || text);
    return;
  }

  const order = parseOrder(cleanText || text);
  if (order) {
    applyOrder(who, order);
    return;
  }

  if (hasExplicitMention && !routed.cleanedMessage) {
    logLine('Add a message or order after the @mention (e.g. “@everyone introduce yourselves”).', 'err');
    return;
  }

  const msg = hasExplicitMention ? routed.cleanedMessage : stripNames(text, who);
  if (routed.mentionsEveryone) {
    if (!activePool.length) {
      logLine('No running agents right now: switch at least one agent on first.', 'err');
      return;
    }
    for (const s of activePool) void talkTo(s, msg);
    const skipped = who.filter((s) => !['active', 'unhealthy'].includes(s.agent.state));
    if (skipped.length) {
      logLine(`<span class="muted">Skipped paused/stopped agent(s): ${skipped.map((s) => esc(s.agent.name)).join(', ')}.</span>`);
    }
    return;
  }

  for (const s of who) void talkTo(s, msg);
});
$('#cmd-input').addEventListener('input', () => {
  mentionSelectedIdx = 0;
  renderMentionMenu();
});
$('#cmd-input').addEventListener('click', () => {
  renderMentionMenu();
});
$('#cmd-input').addEventListener('keydown', (e) => {
  if ($('#mention-menu').hidden) return;
  if (e.key === 'ArrowDown' && mentionMatches.length) {
    e.preventDefault();
    mentionSelectedIdx = (mentionSelectedIdx + 1) % mentionMatches.length;
    renderMentionMenu();
    return;
  }
  if (e.key === 'ArrowUp' && mentionMatches.length) {
    e.preventDefault();
    mentionSelectedIdx = (mentionSelectedIdx - 1 + mentionMatches.length) % mentionMatches.length;
    renderMentionMenu();
    return;
  }
  if ((e.key === 'Enter' || e.key === 'Tab') && mentionMatches[mentionSelectedIdx]) {
    e.preventDefault();
    pickMentionAt(mentionSelectedIdx);
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    closeMentionMenu();
  }
});
$('#cmd-mention').addEventListener('click', (e) => {
  e.stopPropagation();
  const menu = $('#mention-menu');
  const input = $<HTMLInputElement>('#cmd-input');
  if (!menu.hidden && mentionTrigger) {
    closeMentionMenu();
    input.focus();
    return;
  }
  const pos = input.selectionStart ?? input.value.length;
  const before = input.value.slice(0, pos);
  const after = input.value.slice(pos);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const insert = `${needsLeadingSpace ? ' ' : ''}@`;
  input.value = before + insert + after;
  const nextPos = before.length + insert.length;
  input.focus();
  input.setSelectionRange(nextPos, nextPos);
  mentionSelectedIdx = 0;
  renderMentionMenu();
});
$('#mention-menu').addEventListener('click', (e) => {
  const idx = (e.target as HTMLElement).closest<HTMLElement>('[data-mention-idx]')?.dataset.mentionIdx;
  if (idx !== undefined) pickMentionAt(Number(idx));
});
document.addEventListener('click', (e) => {
  if (!(e.target as HTMLElement).closest('.talk')) {
    closeMentionMenu();
  }
});
$('#cmd-help').addEventListener('click', () => {
  const el = $('#cmd-tips');
  el.hidden = !el.hidden;
});
$('#chatlog-close').addEventListener('click', () => {
  $('#chatlog-wrap').hidden = true;
});
$('#labels').addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('.say')?.dataset.agent;
  if (id) focusAgent(id);
});

// Dev aid: /office?debug exposes the camera for inspection (never used by the page itself).
if (new URLSearchParams(location.search).has('debug')) {
  Object.assign(window, {__office: {camera, controls, scene, renderer, get composer() { return composer; }, get layout() { return layout; },
    positions: () => everyone().map((x) => ({name: x.agent.name, x: x.ch.root.position.x, z: x.ch.root.position.z, place: x.place, walking: x.path.length > 0})),
    obstacles: () => obstacles(layout),
    path: (fx: number, fz: number, tx: number, tz: number) => nav.findPath(new THREE.Vector3(fx, 0, fz), new THREE.Vector3(tx, 0, tz)).map((v) => [+v.x.toFixed(2), +v.z.toFixed(2)]),
    targets: () => Object.fromEntries(everyone().filter((x) => x.path.length).map((x) => [x.agent.name, x.path[x.path.length - 1]]))}});
}

// ---------------------------------------------------------------- start
(async () => {
  await api('/me'); // redirects to /login when signed out
  await poll();
  scheduleFrame();
  setInterval(() => {
    if (!document.hidden) void poll();
  }, 1500);
})();
