// 3D AI Office: every character is a real agent; every status, screen and feed line comes from
// GET /api/office (agent state + events read from the runtime's own transcript). Nothing is faked:
// ambient moves (coffee, stretching) only happen while an agent is really idle, and stop the
// moment a real event arrives.
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {Materials, computeLayout, buildRoom, addDesk, Character, type Layout, type DeskParts, type Pose} from './office-scene.js';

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
interface Snapshot { server_time: string; agents: OfficeAgent[]; events: Ev[]; cursor: number; stats: {agents: number; active: number; completed_tasks: number}; }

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
const COLORS = ['#3b5bdb', '#e8590c', '#2b8a3e', '#ae3ec9', '#1098ad', '#d6336c', '#f08c00', '#5c7cfa', '#0ca678', '#862e9c', '#c92a2a', '#495057'];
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
const settings = {ambient: true, labels: true, shadows: true, name: 'AI Office'};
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
const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = settings.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xdfe4ea);
const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.1, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = 1.38;
controls.minDistance = 2.5;
controls.maxDistance = 45;
controls.screenSpacePanning = false;

scene.add(new THREE.HemisphereLight(0xffffff, 0x7f93a8, 1.15));
const sun = new THREE.DirectionalLight(0xfff6ea, 1.9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
const fill = new THREE.DirectionalLight(0xdbe8ff, 0.45);
fill.position.set(-10, 8, 12);
scene.add(fill);

const M = new Materials();
let layout: Layout = computeLayout(0);
let roomGroup: THREE.Group | null = null;
let deskGroup = new THREE.Group();
scene.add(deskGroup);

function defaultView(L: Layout): {pos: THREE.Vector3; target: THREE.Vector3} {
  // Three-quarter view from the front-right corner, like the reference picture.
  const span = Math.max(L.width, L.depth * 1.3);
  const aspect = Math.min(1.6, Math.max(0.6, innerWidth / innerHeight));
  const k = 0.62 * (1.6 / aspect) ** 0.6;
  // On tall screens, centre on the desks (where the agents are) rather than on the whole room.
  const deskX = L.desks.length ? L.desks.reduce((sum, d) => sum + d.x, 0) / L.desks.length : 0;
  const tx = THREE.MathUtils.lerp(-L.width * 0.04, deskX, aspect < 1 ? 0.85 : 0.2);
  return {pos: new THREE.Vector3(tx + L.width * 0.26, span * k, L.depth * 0.32 + span * k * 0.62), target: new THREE.Vector3(tx, 0, -L.depth * 0.12)};
}

// ---------------------------------------------------------------- per-agent visual state
type Mode = 'desk' | 'toCoffee' | 'coffee' | 'toDesk' | 'stretch';
interface Seat {
  agent: OfficeAgent;
  index: number;
  color: string;
  desk: DeskParts;
  ch: Character;
  label: HTMLDivElement;
  mode: Mode;
  path: THREE.Vector3[];
  modeUntil: number;
  nextAmbient: number;
  idleSince: number;
  cheerUntil: number;
  idleVariant: Pose;
  idleVariantUntil: number;
  screenSig: string;
  ring: THREE.Mesh;
}
const seats = new Map<string, Seat>();
let agents: OfficeAgent[] = [];
let cursor = 0;
let selected: string | null = null;
const clock = new THREE.Clock();

function rebuild(list: OfficeAgent[]): void {
  // Called when the set of agents changes: the office grows to give everyone a desk.
  for (const s of seats.values()) s.label.remove();
  seats.clear();
  scene.remove(deskGroup);
  deskGroup = new THREE.Group();
  scene.add(deskGroup);
  const L = computeLayout(list.length);
  if (!roomGroup || L.width !== layout.width || L.depth !== layout.depth) {
    if (roomGroup) scene.remove(roomGroup);
    roomGroup = buildRoom(scene, M, L);
    const span = Math.max(L.width, L.depth) * 0.75;
    Object.assign(sun.shadow.camera, {left: -span, right: span, top: span, bottom: -span, near: 1, far: 80});
    sun.shadow.camera.updateProjectionMatrix();
    sun.position.set(L.width * 0.25, 22, L.depth * 0.45);
    const first = !layout.desks.length && !camera.position.lengthSq();
    layout = L;
    if (first || !camera.position.lengthSq()) {
      const v = defaultView(L);
      camera.position.copy(v.pos);
      controls.target.copy(v.target);
    }
  }
  layout = L;
  list.forEach((a, i) => {
    const slot = L.desks[i];
    const color = COLORS[i % COLORS.length];
    const desk = addDesk(deskGroup, M, slot, a.id);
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
    $('#labels').appendChild(label);
    seats.set(a.id, {
      agent: a, index: i, color, desk, ch, label, mode: 'desk', path: [], modeUntil: 0,
      nextAmbient: performance.now() / 1000 + 60 + Math.random() * 180, idleSince: performance.now() / 1000,
      cheerUntil: 0, idleVariant: 'idle', idleVariantUntil: 0, screenSig: '', ring,
    });
    renderLabel(seats.get(a.id) as Seat);
  });
  renderAgentList();
}

// ---------------------------------------------------------------- behaviour (driven by real status)
function poseFor(s: Seat, now: number): {pose: Pose; seated: boolean} {
  if (s.mode !== 'desk') {
    if (s.mode === 'coffee') return {pose: 'drink', seated: false};
    if (s.mode === 'stretch') return {pose: 'stretch', seated: false};
    return {pose: 'walk', seated: false};
  }
  if (now < s.cheerUntil) return {pose: 'cheer', seated: true};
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

function routeTo(s: Seat, to: 'coffee' | 'desk'): THREE.Vector3[] {
  const slot = layout.desks[s.index];
  const coffee = layout.coffee.clone().add(new THREE.Vector3(-(s.index % 3) * 0.65, 0, 0));
  const out = [new THREE.Vector3(slot.chair.x, 0, slot.chair.z + 0.35), new THREE.Vector3(slot.chair.x, 0, slot.aisleZ),
    new THREE.Vector3(coffee.x, 0, slot.aisleZ), new THREE.Vector3(coffee.x, 0, coffee.z)];
  return to === 'coffee' ? out : out.reverse().slice(1).concat([slot.chair.clone()]);
}

function updateBehaviour(s: Seat, now: number, dt: number): void {
  const st = s.agent.status;
  const idle = st === 'waiting' && s.agent.live;
  if (!idle) s.idleSince = now;
  // A real event takes priority: whoever is away goes straight back to the desk.
  if (!idle && (s.mode === 'toCoffee' || s.mode === 'coffee' || s.mode === 'stretch')) {
    s.mode = 'toDesk';
    s.path = routeTo(s, 'desk');
    if (s.mode === 'toDesk' && s.ch.root.position.distanceTo(layout.desks[s.index].chair) < 0.5) s.path = [layout.desks[s.index].chair.clone()];
  }
  if (s.mode === 'desk' && idle && settings.ambient && now - s.idleSince > 40 && now > s.nextAmbient) {
    if (Math.random() < 0.6) {
      s.mode = 'toCoffee';
      s.path = routeTo(s, 'coffee');
    } else {
      s.mode = 'stretch';
      s.modeUntil = now + 4;
    }
    s.nextAmbient = now + 150 + Math.random() * 240;
  }
  if (s.mode === 'stretch' && now > s.modeUntil) s.mode = 'desk';
  if (s.mode === 'coffee' && now > s.modeUntil) {
    s.mode = 'toDesk';
    s.path = routeTo(s, 'desk');
  }
  if (s.mode === 'toCoffee' || s.mode === 'toDesk') {
    const speed = s.mode === 'toDesk' && !idle ? 2.2 : 1.2;
    const p = s.ch.root.position;
    let step = speed * dt;
    while (step > 0 && s.path.length) {
      const target = s.path[0];
      const d = p.distanceTo(target);
      if (d <= step) {
        p.copy(target);
        s.path.shift();
        step -= d;
      } else {
        const dir = target.clone().sub(p).normalize();
        p.addScaledVector(dir, step);
        const yaw = Math.atan2(dir.x, dir.z);
        s.ch.root.rotation.y = lerpAngle(s.ch.root.rotation.y, yaw, 1 - Math.exp(-dt * 10));
        step = 0;
      }
    }
    if (!s.path.length) {
      if (s.mode === 'toCoffee') {
        s.mode = 'coffee';
        s.modeUntil = now + 9 + Math.random() * 6;
        s.ch.root.rotation.y = layout.coffeeFacing;
      } else {
        s.mode = 'desk';
      }
    }
  }
  if (s.mode === 'desk') {
    const chair = layout.desks[s.index].chair;
    s.ch.root.position.lerp(new THREE.Vector3(chair.x, 0, chair.z - 0.02), 1 - Math.exp(-dt * 8));
    s.ch.root.rotation.y = lerpAngle(s.ch.root.rotation.y, Math.PI, 1 - Math.exp(-dt * 8));
  }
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
  const a = s.agent;
  s.label.className = `lbl s-${a.status}${selected === a.id ? ' sel' : ''}`;
  s.label.innerHTML = `<span class="dot"></span><b>${esc(a.name)}</b><span class="st">${esc(STATUS_LABEL[a.status])}</span>`
    + '<span class="think"><i></i><i></i><i></i></span><span class="ok">✓</span>';
}

function renderAgentList(): void {
  $('#agent-list-items').innerHTML = agents.map((a, i) => `<li><button data-agent="${a.id}" class="${selected === a.id ? 'sel' : ''}">
    <span class="swatch" style="background:${COLORS[i % COLORS.length]}"></span><span class="nm">${esc(a.name)}</span>
    <span class="lbl-mini s-${a.status}"><span class="dot"></span></span><small class="muted">${esc(STATUS_LABEL[a.status])}</small></button></li>`).join('');
}

function renderStats(st: Snapshot['stats']): void {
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
  if (innerWidth > 820) {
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
  const av = $('#p-avatar');
  av.textContent = initials(s.agent.name);
  av.style.background = s.color;
  feed = [];
  renderPanel();
  try {
    feed = await api<Ev[]>(`/agents/${s.agent.id}/activity`);
  } catch (e) {
    feed = [];
    $('#feed').innerHTML = `<li class="note">${esc((e as Error).message)}</li>`;
  }
  followFeed = true;
  renderPanel();
  if (tab === 'logs') startLogs();
}

function renderPanel(): void {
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

function renderFeed(): void {
  const ol = $('#feed');
  if (!selected) return;
  if (!feed.length) {
    const a = seats.get(selected)?.agent;
    ol.innerHTML = `<li class="note">${a && !a.live ? 'Live activity unavailable: ' + esc(a.live_reason) : 'No activity recorded yet. Send this agent a message on Telegram.'}</li>`;
    return;
  }
  const lastId = feed[feed.length - 1].id;
  const st = seats.get(selected)?.agent.status;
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
  if (panel.hidden || innerWidth <= 820) return;
  const x = innerWidth - panel.offsetWidth - 16;
  panel.style.transform = `translate(${x}px, 80px)`;
}

// ---------------------------------------------------------------- polling the real data
async function poll(): Promise<void> {
  let snap: Snapshot;
  try {
    snap = await api<Snapshot>(`/office?after=${cursor}`);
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
      if (a.status === 'completed' && prev !== 'completed') s.cheerUntil = now + 1.6;
    }
  }
  // New events (after the first load): feed of the open panel.
  if (cursor > 0 && snap.events.length && selected) {
    const mine = snap.events.filter((e) => e.agent_id === selected && !feed.some((f) => f.id === e.id));
    if (mine.length) feed = feed.concat(mine).slice(-300);
  }
  cursor = snap.cursor;
  if (selected) renderPanel();
  renderAgentList();
}

// ---------------------------------------------------------------- render loop
const tmp = new THREE.Vector3();
function frame(): void {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;
  const now = performance.now() / 1000;
  if (flight) {
    const k = Math.min(1, (performance.now() - flight.start) / flight.ms);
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
    if (sig !== s.screenSig || (animated && Math.floor(t * 4) !== Math.floor((t - dt) * 4))) {
      s.screenSig = sig;
      drawScreen(s, t);
    }
    if (s.ring.visible) (s.ring.material as THREE.MeshBasicMaterial).opacity = 0.55 + Math.sin(t * 4) * 0.3;
    // Label above the head.
    s.ch.headWorld(tmp).add(new THREE.Vector3(0, 0.32, 0));
    tmp.project(camera);
    const visible = settings.labels && tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1;
    s.label.style.opacity = visible ? '1' : '0';
    if (visible) s.label.style.transform = `translate(${((tmp.x + 1) / 2) * innerWidth}px, ${((1 - tmp.y) / 2) * innerHeight}px) translate(-50%, -100%)`;
  }
  placePanel();
  renderer.render(scene, camera);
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
  const p = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(p, camera);
  const hit = ray.intersectObjects(deskGroup.children, true).find((h) => h.object.userData.agentId);
  if (hit) focusAgent(hit.object.userData.agentId as string);
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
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
const toggle = (btn: string, box: string) => $(btn).addEventListener('click', () => {
  const el = $(box);
  el.hidden = !el.hidden;
  $(btn).setAttribute('aria-expanded', String(!el.hidden));
});
toggle('#btn-list', '#agent-list');
toggle('#btn-settings', '#settings');
const nameInput = $<HTMLInputElement>('#set-name');
nameInput.value = settings.name;
$('#office-name').textContent = settings.name;
nameInput.addEventListener('input', () => {
  settings.name = nameInput.value.trim() || 'AI Office';
  $('#office-name').textContent = settings.name;
  saveSettings();
});
for (const [id, key] of [['#set-ambient', 'ambient'], ['#set-labels', 'labels'], ['#set-shadows', 'shadows']] as const) {
  const cb = $<HTMLInputElement>(id);
  cb.checked = settings[key];
  cb.addEventListener('change', () => {
    settings[key] = cb.checked;
    saveSettings();
    if (key === 'shadows') {
      renderer.shadowMap.enabled = cb.checked;
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m) m.needsUpdate = true;
      });
    }
  });
}
$('#set-reset').addEventListener('click', () => {
  const v = defaultView(layout);
  flyTo(v.pos, v.target);
});

// ---------------------------------------------------------------- start
(async () => {
  await api('/me'); // redirects to /login when signed out
  await poll();
  frame();
  setInterval(() => {
    if (!document.hidden) void poll();
  }, 1500);
})();
