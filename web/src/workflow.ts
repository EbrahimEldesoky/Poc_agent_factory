// Visual Workflow Studio (ComfyUI-inspired node graph + bottom-center Agent Father dock).
// Compiled as a standalone strict TypeScript classic script (/workflow.js) with zero npm dependencies.

interface WfPortDef {
  id: string;
  label: string;
  type: string;
  multi?: boolean;
}

interface WfNodeDef {
  type: string;
  category: string;
  label: string;
  description: string;
  color: string;
  icon: string;
  width: number;
  inputs: WfPortDef[];
  outputs: WfPortDef[];
  defaults: Record<string, unknown>;
}

interface WfNode {
  id: string;
  type: string;
  title: string;
  x: number;
  y: number;
  width: number;
  color: string;
  bypassed: boolean;
  collapsed: boolean;
  config: Record<string, unknown>;
}

interface WfEdge {
  id: string;
  source: string;
  source_port: string;
  target: string;
  target_port: string;
}

interface WfGroup {
  id: string;
  title: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  bypassed: boolean;
}

interface WfSettings {
  edge_style: 'bezier' | 'smoothstep' | 'straight';
  snap_to_grid: boolean;
  auto_save: boolean;
  show_fps: boolean;
  apply_mode: 'direct' | 'proposal';
}

interface WfViewport {
  x: number;
  y: number;
  zoom: number;
}

interface WfGraph {
  nodes: WfNode[];
  edges: WfEdge[];
  groups: WfGroup[];
  viewport: WfViewport;
  settings: WfSettings;
}

interface WfRunNodeState {
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'bypassed';
  duration_ms?: number;
  output?: string;
  error?: string;
}

interface WfRun {
  id: string;
  workflow_id: string;
  mode: string;
  status: string;
  input_text: string;
  node_states: Record<string, WfRunNodeState>;
  outputs: Record<string, string>;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
}

interface WfRecord {
  id: string;
  name: string;
  description: string;
  version: number;
  graph: WfGraph;
  node_count?: number;
  edge_count?: number;
  last_run_at: string | null;
  last_run_status: string | null;
  latest_run?: WfRun | null;
}

interface WfCatalogAgent {
  id: string;
  name: string;
  job: string;
  runtime: string;
  model: string;
  state: string;
  channel_type: string;
  channel_account: string;
}

interface WfCatalog {
  port_types: Record<string, {label: string; color: string; plane: string}>;
  definitions: WfNodeDef[];
  agents: WfCatalogAgent[];
  circles: Array<{id: string; name: string; color: string; pool: boolean; memory: boolean; memory_personal: boolean}>;
  docs: Array<{id: string; title: string; filename: string; chars: number; agent_id: string | null; circle_id: string | null}>;
  fine_tune_runs: Array<{id: string; agent_id: string; status: string; note: string; created_at: string | null}>;
  skills: Array<{id: string; name: string; description: string; active: boolean; custom: boolean}>;
  tools: Array<{id: string; feature: string; name: string; description: string; active: boolean; ready: Record<string, boolean>; risk: string | null}>;
  models: Array<{id: string; label: string; provider: string; connected: boolean}>;
  enabled_providers: string[];
  company: {name: string; domain: string; description: string} | null;
  team: Array<{id: string; email: string; name: string; role: string}>;
  templates: Array<{id: string; name: string; description: string; category: string; graph: WfGraph}>;
}

interface WfTab {
  tabId: string;
  workflowId: string | null;
  name: string;
  description: string;
  version: number;
  graph: WfGraph;
  dirty: boolean;
  undoStack: string[];
  redoStack: string[];
  runStates: Record<string, WfRunNodeState>;
  latestRun: WfRun | null;
}

interface WfHostProposal {
  id: string;
  action_type: string;
  title: string;
  summary: string;
  status: 'pending' | 'applied' | 'rejected';
  result_note: string | null;
}

interface WfHostPendingQuestion {
  id: string;
  questions: Array<{
    question: string;
    multi_select: boolean;
    options: Array<{label: string; description: string; recommended: boolean}>;
  }>;
}

interface WfHostChat {
  id: string;
  messages: Array<{role: 'user' | 'assistant'; content: string}>;
  proposals: WfHostProposal[];
  pending_question: WfHostPendingQuestion | null;
  workflow_updates?: Array<{id: string; name: string; version: number; created: boolean}>;
  workflow_events?: Array<{tool: string; workflow_id: string; ops: Array<Record<string, unknown>>}>;
}

interface WfHostBridge {
  api: <T>(path: string, opts?: {method?: string; body?: unknown}) => Promise<T>;
  esc: (s: string) => string;
  isManager: () => boolean;
  getUserEmail: () => string;
  navigate: (hash: string) => void;
  showToast: (msg: string) => void;
  refreshAgents: () => Promise<void>;
  ensureAfChat: () => Promise<WfHostChat | null>;
  applyProposal: (id: string) => Promise<void>;
  rejectProposal: (id: string) => Promise<void>;
}

interface WfPublicApi {
  open: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  onAgentsChanged: () => void;
  onRouteLeave: () => void;
}

interface Window {
  afHost?: WfHostBridge;
  afWorkflow?: WfPublicApi;
}

(() => {
  const GRID_STEP = 20;
  const COLORS: Record<string, string> = {
    amber: '#f5bf4f',
    cyan: '#38bdf8',
    emerald: '#4ade80',
    violet: '#a78bfa',
    indigo: '#818cf8',
    rose: '#fb7185',
    blue: '#60a5fa',
    slate: '#94a3b8',
  };

  const SLASH_COMMANDS: Array<{cmd: string; desc: string; fill: string; local?: boolean}> = [
    {cmd: '/add-agent', desc: 'Add an agent node to the canvas', fill: 'Add an agent node for '},
    {cmd: '/share-knowledge', desc: 'Wire agents via a Knowledge Endpoint hub', fill: 'Create a Knowledge Endpoint node with pool and live memory enabled and connect my agents to share knowledge.'},
    {cmd: '/connect', desc: 'Connect two nodes on the workflow', fill: 'Connect node '},
    {cmd: '/layout', desc: 'Auto-arrange nodes cleanly left to right', fill: '', local: true},
    {cmd: '/validate', desc: 'Check ports, cycles, and missing configs', fill: '', local: true},
    {cmd: '/run', desc: 'Run a safe dry-run on the active workflow', fill: '', local: true},
    {cmd: '/template', desc: 'Build from a starter workflow template', fill: 'Replace this workflow with the shared-knowledge-hub template.'},
    {cmd: '/explain', desc: 'Ask Agent Father to explain the current flow', fill: 'Explain the active workflow step by step and suggest improvements.'},
    {cmd: '/optimize', desc: 'Audit and optimize this workflow graph', fill: 'Audit this workflow, fix any unconnected ports or warnings, and auto-layout it.'},
    {cmd: '/clear', desc: 'Clear all nodes & edges (with Undo)', fill: '', local: true},
  ];

  const ICONS: Record<string, string> = {
    bot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M9 12h.01M15 12h.01M9 16h6"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.1 5.9L20 11l-5.9 2.1L12 19l-2.1-5.9L4 11l5.9-2.1L12 3Z"/></svg>',
    branch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7M8.5 6h4a3 3 0 0 1 3 3v1M8.5 18H12a4 4 0 0 0 4-4v-2"/></svg>',
    power: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v9M7 6.5a8 8 0 1 0 10 0"/></svg>',
    hub: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="M6.8 7.2L9.8 10M17.2 7.2L14.2 10M6.8 16.8L9.8 14M17.2 16.8L14.2 14"/></svg>',
    circles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9" cy="10" r="5"/><circle cx="15" cy="14" r="5"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l4 4v14H6z"/><path d="M9 12h6M9 16h4"/></svg>',
    brain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 4a3 3 0 0 0-3 3v1a3 3 0 0 0 0 6v1a3 3 0 0 0 3 3h1V4zm6 0a3 3 0 0 1 3 3v1a3 3 0 0 1 0 6v1a3 3 0 0 1-3 3h-1V4z"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M7 5l12 7-12 7z"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.8A8 8 0 1 1 21 12z"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.4 10.8l7.2-4.4M8.4 13.2l7.2 4.4"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    wrench: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.3 2.3-2-2z"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>',
    layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5M3 17l9 5 9-5"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 9l-4 3 4 3M16 9l4 3-4 3M14 5l-4 14"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
    building: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 8h2M13 8h2M9 12h2M13 12h2M9 17h6"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="8" r="3"/><path d="M3 19c.6-3 3-4.8 6-4.8s5.4 1.8 6 4.8M17 9a2.5 2.5 0 1 0 0-5M21 19c-.4-2.2-1.8-3.6-3.8-4.2"/></svg>',
    template: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/></svg>',
    merge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 5v4a3 3 0 0 0 3 3h6a3 3 0 0 1 3 3v4M18 5v4a3 3 0 0 1-3 3"/></svg>',
    note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 4h14v12l-4 4H5z"/><path d="M15 20v-4h4M8 9h8M8 13h5"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
    palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3a9 9 0 0 0 0 18 2 2 0 0 0 2-2v-1a1.5 1.5 0 0 1 1.5-1.5H17a4 4 0 0 0 4-4A9 9 0 0 0 12 3z"/></svg>',
    bypass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h4l3-6 2 12 3-6h4"/></svg>',
    chevDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5 10.5a7 7 0 0 0 14 0M12 17.5V21M8.5 21h7"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
    fit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>',
    map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2V6zM9 4v14M15 6v14"/></svg>',
    cursor: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 3l14 9-6.2 1.3L9.5 20z"/></svg>',
    hand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 11V5.5a1.5 1.5 0 0 1 3 0V11m0-5V4.5a1.5 1.5 0 0 1 3 0V11m0-4.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-12 0v-3.5a1.5 1.5 0 0 1 3 0"/></svg>',
    arrange: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="6" height="6" rx="1"/><rect x="15" y="4" width="6" height="6" rx="1"/><rect x="9" y="14" width="6" height="6" rx="1"/><path d="M9 7h6M12 10v4"/></svg>',
    help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.7 2.2c-.8.4-1.2 1-1.2 1.8M12 17h.01"/></svg>',
    keys: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
    wf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="6" height="6" rx="1.5"/><rect x="15" y="4" width="6" height="6" rx="1.5"/><rect x="9" y="14" width="6" height="6" rx="1.5"/><path d="M9 7h6M6 10v2a2 2 0 0 0 2 2h1M18 10v2a2 2 0 0 1-2 2h-1"/></svg>',
    panel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>',
    panelR: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 20h14"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  };

  function defaultGraph(): WfGraph {
    return {
      nodes: [],
      edges: [],
      groups: [],
      viewport: {x: 40, y: 40, zoom: 1},
      settings: {edge_style: 'bezier', snap_to_grid: true, auto_save: true, show_fps: true, apply_mode: 'direct'},
    };
  }

  function clone<T>(v: T): T {
    return JSON.parse(JSON.stringify(v)) as T;
  }

  function uid(prefix = 'n'): string {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  // Safe lightweight markdown renderer for Markdown Note nodes and Agent Father replies.
  function renderMdSafe(raw: string): string {
    const esc = host().esc;
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const out: string[] = [];
    let inUl = false;
    const closeUl = () => { if (inUl) { out.push('</ul>'); inUl = false; } };
    const inline = (s: string) => esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\*([^*]+)\*/g, '<i>$1</i>');
    for (const line of lines) {
      if (line.startsWith('### ')) { closeUl(); out.push(`<h3>${inline(line.slice(4))}</h3>`); }
      else if (line.startsWith('## ')) { closeUl(); out.push(`<h2>${inline(line.slice(3))}</h2>`); }
      else if (line.startsWith('# ')) { closeUl(); out.push(`<h1>${inline(line.slice(2))}</h1>`); }
      else if (/^[-*]\s+/.test(line)) {
        if (!inUl) { out.push('<ul>'); inUl = true; }
        out.push(`<li>${inline(line.replace(/^[-*]\s+/, ''))}</li>`);
      } else if (line.trim() === '') { closeUl(); }
      else { closeUl(); out.push(`<p>${inline(line)}</p>`); }
    }
    closeUl();
    return out.join('');
  }

  function host(): WfHostBridge {
    if (!window.afHost) throw new Error('Agent Factory host bridge missing');
    return window.afHost;
  }

  // ---------------------------------------------------------------- Module State
  let mounted = false;
  let initialized = false;
  let root!: HTMLElement;
  let catalog: WfCatalog | null = null;
  let savedWorkflows: WfRecord[] = [];
  let tabs: WfTab[] = [];
  let activeTabId = '';
  let drawerTab: string | null = null;
  let drawerSearch = '';
  let drawerCat = 'All';
  let inspectorOpen = false;
  let minimapOpen = false;
  let afDockOpen = true;
  let afBusy = false;
  let afInputText = '';
  let afTray: {title: string; body: string; kind: 'reply' | 'error' | 'info' | 'runs'; undoAvailable?: boolean; chat?: WfHostChat | null} | null = null;
  let slashOpen = false;
  let slashIdx = 0;
  let graphMode: 'graph' | 'json' | 'runs' = 'graph';
  let toolMode: 'select' | 'hand' = 'select';
  let running = false;
  let selectedNodes = new Set<string>();
  let selectedEdgeId: string | null = null;
  let selectedGroupId: string | null = null;
  let openAdvNodes = new Set<string>();
  let editingNoteId: string | null = null;
  let renamingTabId: string | null = null;
  let confirmDeleteWfId: string | null = null;
  let openPopover: 'run-menu' | 'zoom' | null = null;
  const tabSaveTimers = new Map<string, number>();
  const tabSaving = new Set<string>();
  const tabSaveQueued = new Set<string>();
  let jsonDraft = '';
  let jsonErr = '';
  let runHistory: WfRun[] = [];
  let flashNodeIds = new Set<string>();
  let glidingCanvas = false;
  let afGhostWire: {x1: number; y1: number; x2: number; y2: number; color: string} | null = null;
  let afCursorHideTimer: number | null = null;
  let afThinkingStep = 'Thinking deeply…';
  let splashTimer: number | null = null;
  let syncingEndpoints = new Set<string>();
  let clipboardNodes: WfNode[] = [];
  let voiceRec: MediaRecorder | null = null;
  let voiceChunks: Blob[] = [];
  let voiceActive = false;

  // Drag / Wire / Pan interaction state
  type DragState =
    | {kind: 'pan'; startX: number; startY: number; origX: number; origY: number}
    | {kind: 'nodes'; startX: number; startY: number; orig: Array<{id: string; x: number; y: number}>; pushed: boolean}
    | {kind: 'group'; id: string; startX: number; startY: number; origX: number; origY: number; childOrig: Array<{id: string; x: number; y: number}>; pushed: boolean}
    | {kind: 'group-resize'; id: string; startX: number; startY: number; origW: number; origH: number; pushed: boolean}
    | {kind: 'wire'; source: string; sourcePort: string; sourceType: string; curX: number; curY: number}
    | {kind: 'marquee'; startX: number; startY: number; curX: number; curY: number}
    | {kind: 'minimap'};
  let drag: DragState | null = null;
  let spaceDown = false;

  function activeTab(): WfTab {
    let t = tabs.find((x) => x.tabId === activeTabId);
    if (!t) {
      t = makeBlankTab(`Session ${tabs.length + 1}`);
      tabs = [t];
      activeTabId = t.tabId;
    }
    return t;
  }

  function makeBlankTab(name: string, graph?: WfGraph, wfId: string | null = null, version = 1): WfTab {
    return {
      tabId: uid('tab'),
      workflowId: wfId,
      name,
      description: '',
      version,
      graph: graph ? clone(graph) : defaultGraph(),
      dirty: false,
      undoStack: [],
      redoStack: [],
      runStates: {},
      latestRun: null,
    };
  }

  function defMap(): Record<string, WfNodeDef> {
    const map: Record<string, WfNodeDef> = {};
    for (const d of catalog?.definitions ?? []) map[d.type] = d;
    return map;
  }

  function portColor(type: string): string {
    return catalog?.port_types[type]?.color ?? COLORS[type] ?? '#94a3b8';
  }

  function portsCompatible(srcType: string, tgtType: string): boolean {
    if (srcType === tgtType || srcType === 'any' || tgtType === 'any') return true;
    const m: Record<string, string[]> = {
      prompt: ['context', 'handoff', 'knowledge'],
      knowledge: ['context', 'prompt'],
      context: ['prompt', 'knowledge'],
      handoff: ['prompt', 'context'],
      events: ['context'],
    };
    return (m[srcType] ?? []).includes(tgtType);
  }

  function isBindingEdge(e: WfEdge, g: WfGraph): boolean {
    const sn = g.nodes.find((n) => n.id === e.source);
    const tn = g.nodes.find((n) => n.id === e.target);
    if (!sn || !tn) return false;
    if (sn.type === 'knowledge_endpoint' || tn.type === 'knowledge_endpoint') return true;
    const defs = defMap();
    const sp = defs[sn.type]?.outputs.find((p) => p.id === e.source_port);
    const tp = defs[tn.type]?.inputs.find((p) => p.id === e.target_port);
    if (['knowledge', 'skills', 'model'].includes(sp?.type ?? '') || ['knowledge', 'skills', 'model'].includes(tp?.type ?? '')) {
      if (['output_preview', 'output_dispatch', 'logic_merge', 'logic_prompt_template', 'logic_condition', 'fine_tune_retrieve'].includes(tn.type)) return false;
      return true;
    }
    return false;
  }

  function pushUndo(tab: WfTab): void {
    tab.undoStack.push(JSON.stringify(tab.graph));
    if (tab.undoStack.length > 50) tab.undoStack.shift();
    tab.redoStack = [];
  }

  function markDirty(tab: WfTab): void {
    tab.dirty = true;
    if (tab.workflowId && tab.graph.settings.auto_save) {
      const prev = tabSaveTimers.get(tab.tabId);
      if (prev !== undefined) window.clearTimeout(prev);
      tabSaveTimers.set(tab.tabId, window.setTimeout(() => {
        tabSaveTimers.delete(tab.tabId);
        void saveTab(tab, true);
      }, 1200));
    }
    renderTopbar();
  }

  function snap(v: number, g: WfGraph): number {
    return g.settings.snap_to_grid ? Math.round(v / GRID_STEP) * GRID_STEP : Math.round(v);
  }

  function screenToWorld(clientX: number, clientY: number): {x: number; y: number} {
    const stage = root.querySelector<HTMLElement>('.wf-canvas-stage');
    if (!stage) return {x: 0, y: 0};
    const r = stage.getBoundingClientRect();
    const vp = activeTab().graph.viewport;
    return {x: (clientX - r.left - vp.x) / vp.zoom, y: (clientY - r.top - vp.y) / vp.zoom};
  }

  function worldToStage(wx: number, wy: number): {x: number; y: number} {
    const vp = activeTab().graph.viewport;
    return {x: wx * vp.zoom + vp.x, y: wy * vp.zoom + vp.y};
  }

  function sleepMs(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function describeWfThinking(detail?: string): string {
    const d = (detail ?? '').toLowerCase();
    if (d.includes('workflow_get') || d.includes('workflow_list')) return 'Inspecting workflow graph…';
    if (d.includes('workflow_apply_ops') || d.includes('workflow_set_graph') || d.includes('workflow_create')) return 'Building & wiring nodes…';
    if (d.includes('workflow_validate')) return 'Validating ports & logic…';
    if (d.includes('workflow_sync_knowledge')) return 'Syncing Knowledge Endpoint…';
    if (d.includes('workflow_run')) return 'Executing workflow…';
    if (d.includes('company')) return 'Reading company profile…';
    if (d.includes('list_agents') || d.includes('get_agent')) return 'Inspecting your agents…';
    if (d.includes('provider') || d.includes('skill')) return 'Checking models & skills…';
    return 'Thinking deeply about architecture…';
  }

  function playIntroSplash(): void {
    const existing = root.querySelector<HTMLElement>('#wf-splash');
    existing?.remove();
    if (splashTimer !== null) { window.clearTimeout(splashTimer); splashTimer = null; }
    const splash = document.createElement('div');
    splash.id = 'wf-splash';
    splash.className = 'wf-splash';
    splash.innerHTML = `
      <div class="wf-splash-inner">
        <div class="wf-splash-word">Agent Father Studio</div>
        <div class="wf-splash-line"></div>
        <div class="wf-splash-sub">Visual Multi-Agent Orchestration</div>
      </div>
    `;
    const dismiss = () => {
      if (splashTimer !== null) { window.clearTimeout(splashTimer); splashTimer = null; }
      splash.classList.add('is-leaving');
      window.setTimeout(() => splash.remove(), 460);
    };
    splash.addEventListener('click', dismiss);
    root.appendChild(splash);
    splashTimer = window.setTimeout(dismiss, 1650);
  }

  function setAfCursor(stageX: number, stageY: number, label: string, click = false): void {
    const cur = root.querySelector<HTMLElement>('#wf-af-cursor');
    const lbl = root.querySelector<HTMLElement>('#wf-af-cursor-lbl');
    if (!cur || !lbl) return;
    if (afCursorHideTimer !== null) { window.clearTimeout(afCursorHideTimer); afCursorHideTimer = null; }
    lbl.textContent = label;
    cur.style.transform = `translate3d(${Math.round(stageX)}px, ${Math.round(stageY)}px, 0)`;
    cur.classList.add('is-visible');
    if (click) {
      cur.classList.remove('is-clicking');
      void cur.offsetWidth;
      cur.classList.add('is-clicking');
    }
  }

  function hideAfCursor(delayMs = 700): void {
    if (afCursorHideTimer !== null) window.clearTimeout(afCursorHideTimer);
    afCursorHideTimer = window.setTimeout(() => {
      root.querySelector<HTMLElement>('#wf-af-cursor')?.classList.remove('is-visible', 'is-clicking');
      afGhostWire = null;
      renderEdges();
    }, delayMs);
  }

  async function animateAfWire(p1: {x: number; y: number}, p2: {x: number; y: number}, color: string, label: string): Promise<void> {
    const s1 = worldToStage(p1.x, p1.y);
    setAfCursor(s1.x, s1.y, label, true);
    await sleepMs(130);
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const ease = 1 - Math.pow(1 - t, 3);
      const wx = p1.x + (p2.x - p1.x) * ease;
      const wy = p1.y + (p2.y - p1.y) * ease;
      const st = worldToStage(wx, wy);
      afGhostWire = {x1: p1.x, y1: p1.y, x2: wx, y2: wy, color};
      setAfCursor(st.x, st.y, label, false);
      renderEdges();
      await sleepMs(22);
    }
    const s2 = worldToStage(p2.x, p2.y);
    setAfCursor(s2.x, s2.y, label, true);
    afGhostWire = null;
    await sleepMs(90);
  }

  async function playAfWorkflowEvents(
    tab: WfTab,
    events: Array<{tool: string; workflow_id: string; ops: Array<Record<string, unknown>>}>,
    finalGraph: WfGraph,
  ): Promise<void> {
    const flatOps = events.flatMap((ev) => ev.ops ?? []);
    if (flatOps.length === 0) {
      tab.graph = clone(finalGraph);
      renderCanvas();
      fitToView();
      return;
    }

    // If set_graph / create (full build), reveal nodes sequentially with smooth cursor sweeps.
    if (flatOps.some((o) => o.op === 'set_graph')) {
      const targetNodes = clone(finalGraph.nodes);
      const targetEdges = clone(finalGraph.edges);
      tab.graph = {...clone(finalGraph), nodes: [], edges: []};
      renderCanvas();
      const stage = root.querySelector<HTMLElement>('.wf-canvas-stage');
      if (stage && targetNodes.length > 0) {
        const minX = Math.min(...targetNodes.map((n) => n.x)) - 60;
        const minY = Math.min(...targetNodes.map((n) => n.y)) - 70;
        const maxX = Math.max(...targetNodes.map((n) => n.x + n.width)) + 60;
        const maxY = Math.max(...targetNodes.map((n) => n.y + 230)) + 90;
        const zoom = Math.max(0.35, Math.min(1.0, Math.min(stage.clientWidth / Math.max(200, maxX - minX), stage.clientHeight / Math.max(200, maxY - minY)) * 0.88));
        tab.graph.viewport = {
          x: Math.round((stage.clientWidth - (maxX - minX) * zoom) / 2 - minX * zoom),
          y: Math.round((stage.clientHeight - (maxY - minY) * zoom) / 2 - minY * zoom),
          zoom: Number(zoom.toFixed(3)),
        };
        applyViewportTransform();
        updateZoomButton();
      }
      for (const n of targetNodes.slice(0, 12)) {
        const pt = worldToStage(n.x + n.width * 0.5, n.y + 28);
        setAfCursor(pt.x, pt.y, `Adding ${n.title}`, true);
        tab.graph.nodes.push(n);
        flashNodeIds.add(n.id);
        renderNodes();
        await sleepMs(160);
      }
      if (targetNodes.length > 12) {
        tab.graph.nodes = targetNodes;
        renderNodes();
      }
      for (const e of targetEdges.slice(0, 10)) {
        const p1 = portCenterInWorld(e.source, e.source_port, 'out');
        const p2 = portCenterInWorld(e.target, e.target_port, 'in');
        if (p1 && p2) {
          const sn = tab.graph.nodes.find((x) => x.id === e.source);
          const col = portColor(defMap()[sn?.type ?? '']?.outputs.find((p) => p.id === e.source_port)?.type ?? 'prompt');
          await animateAfWire(p1, p2, col, 'Connecting wire');
        }
        tab.graph.edges.push(e);
        renderEdges();
      }
      tab.graph = clone(finalGraph);
      renderCanvas();
      hideAfCursor(750);
      return;
    }

    // Play individual atomic ops (add_node, connect_edge, replace_agent_node, update_node, move_node, auto_layout, sync_knowledge).
    for (const op of flatOps.slice(0, 16)) {
      const kind = String(op.op ?? '');
      if (kind === 'add_node') {
        const match = finalGraph.nodes.find((n) => (op.id && n.id === op.id) || (op.title && n.title === op.title) || (!tab.graph.nodes.some((x) => x.id === n.id) && n.type === op.type));
        if (match) {
          const pt = worldToStage(match.x + match.width * 0.5, match.y + 30);
          setAfCursor(pt.x, pt.y, `Adding ${match.title}`, true);
          if (!tab.graph.nodes.some((x) => x.id === match.id)) tab.graph.nodes.push(clone(match));
          flashNodeIds.add(match.id);
          renderNodes();
          await sleepMs(190);
        }
      } else if (kind === 'connect_edge') {
        const srcRef = String(op.source ?? '');
        const tgtRef = String(op.target ?? '');
        const matchE = finalGraph.edges.find((e) => e.source === srcRef && e.target === tgtRef) ?? finalGraph.edges[finalGraph.edges.length - 1];
        if (matchE) {
          const p1 = portCenterInWorld(matchE.source, matchE.source_port, 'out');
          const p2 = portCenterInWorld(matchE.target, matchE.target_port, 'in');
          if (p1 && p2) {
            const sn = tab.graph.nodes.find((x) => x.id === matchE.source);
            const col = portColor(defMap()[sn?.type ?? '']?.outputs.find((p) => p.id === matchE.source_port)?.type ?? 'prompt');
            await animateAfWire(p1, p2, col, 'Connecting nodes');
          }
          if (!tab.graph.edges.some((x) => x.id === matchE.id)) tab.graph.edges.push(clone(matchE));
          renderEdges();
        }
      } else if (kind === 'replace_agent_node' || kind === 'update_node' || kind === 'bypass_node') {
        const nid = String(op.node_id ?? op.id ?? '');
        const match = finalGraph.nodes.find((n) => n.id === nid || n.title.toLowerCase() === nid.toLowerCase());
        if (match) {
          const pt = worldToStage(match.x + match.width * 0.5, match.y + 24);
          setAfCursor(pt.x, pt.y, kind === 'replace_agent_node' ? `Switching to ${match.title}` : `Updating ${match.title}`, true);
          const idx = tab.graph.nodes.findIndex((x) => x.id === match.id);
          if (idx >= 0) tab.graph.nodes[idx] = clone(match);
          flashNodeIds.add(match.id);
          renderCanvas();
          await sleepMs(210);
        }
      } else if (kind === 'remove_node') {
        const nid = String(op.node_id ?? op.id ?? '');
        const existing = tab.graph.nodes.find((x) => x.id === nid || x.title.toLowerCase() === nid.toLowerCase());
        if (existing) {
          const pt = worldToStage(existing.x + existing.width * 0.5, existing.y + 24);
          setAfCursor(pt.x, pt.y, `Removing ${existing.title}`, true);
          tab.graph.nodes = tab.graph.nodes.filter((x) => x.id !== existing.id);
          tab.graph.edges = tab.graph.edges.filter((e) => e.source !== existing.id && e.target !== existing.id);
          renderCanvas();
          await sleepMs(180);
        }
      } else if (kind === 'disconnect_edge') {
        tab.graph.edges = clone(finalGraph.edges);
        renderEdges();
        await sleepMs(140);
      } else if (kind === 'clear_graph') {
        tab.graph.nodes = [];
        tab.graph.edges = [];
        tab.graph.groups = [];
        renderCanvas();
        await sleepMs(180);
      } else if (kind === 'auto_layout' || kind === 'move_node') {
        glidingCanvas = true;
        tab.graph = clone(finalGraph);
        renderNodes();
        const first = finalGraph.nodes[0];
        if (first) {
          const pt = worldToStage(first.x + 80, first.y + 40);
          setAfCursor(pt.x, pt.y, 'Arranging layout', false);
        }
        await sleepMs(290);
        glidingCanvas = false;
        renderEdges();
      } else if (kind === 'sync_knowledge') {
        const ke = finalGraph.nodes.find((n) => n.type === 'knowledge_endpoint');
        if (ke) {
          const pt = worldToStage(ke.x + ke.width * 0.5, ke.y + 135);
          setAfCursor(pt.x, pt.y, 'Syncing Knowledge Endpoint', true);
          flashNodeIds.add(ke.id);
          await sleepMs(240);
        }
      } else if (kind === 'validate' || kind === 'run') {
        const first = finalGraph.nodes[0];
        if (first) {
          const pt = worldToStage(first.x + first.width * 0.5, first.y + 30);
          setAfCursor(pt.x, pt.y, kind === 'validate' ? 'Verified graph ✓' : 'Executed workflow ✓', true);
          await sleepMs(220);
        }
      }
    }

    tab.graph = clone(finalGraph);
    renderCanvas();
    fitToView();
    hideAfCursor(750);
  }

  function nodeInGroup(n: WfNode, gr: WfGroup): boolean {
    const cx = n.x + n.width / 2;
    const cy = n.y + 40;
    return cx >= gr.x && cx <= gr.x + gr.width && cy >= gr.y && cy <= gr.y + gr.height;
  }

  function nodeIsBypassed(n: WfNode, g: WfGraph): boolean {
    if (n.bypassed) return true;
    return g.groups.some((gr) => gr.bypassed && nodeInGroup(n, gr));
  }

  // ---------------------------------------------------------------- Data Loading & Persistence
  async function loadCatalog(): Promise<void> {
    catalog = await host().api<WfCatalog>('/workflows/catalog');
  }

  async function loadWorkflowList(): Promise<void> {
    savedWorkflows = await host().api<WfRecord[]>('/workflows');
  }

  async function ensureSavedForAction(tab: WfTab): Promise<WfRecord | null> {
    if (tab.workflowId) {
      if (tab.dirty || tabSaving.has(tab.tabId)) await saveTab(tab, true);
      return savedWorkflows.find((w) => w.id === tab.workflowId) ?? {
        id: tab.workflowId, name: tab.name, description: tab.description, version: tab.version,
        graph: tab.graph, last_run_at: null, last_run_status: null,
      };
    }
    await saveTab(tab, true);
    if (!tab.workflowId) return null;
    return savedWorkflows.find((w) => w.id === tab.workflowId) ?? {
      id: tab.workflowId, name: tab.name, description: tab.description, version: tab.version,
      graph: tab.graph, last_run_at: null, last_run_status: null,
    };
  }

  async function saveTab(tab: WfTab, silent = false): Promise<void> {
    const pending = tabSaveTimers.get(tab.tabId);
    if (pending !== undefined) { window.clearTimeout(pending); tabSaveTimers.delete(tab.tabId); }
    if (tabSaving.has(tab.tabId)) {
      tabSaveQueued.add(tab.tabId);
      return;
    }
    tabSaving.add(tab.tabId);
    renderTopbar();
    try {
      const cleanName = tab.name.trim().slice(0, 80) || 'Session';
      const snapGraph = clone(tab.graph);
      if (!tab.workflowId) {
        const created = await host().api<WfRecord>('/workflows', {
          method: 'POST',
          body: {name: cleanName, description: tab.description, graph: snapGraph},
        });
        tab.workflowId = created.id;
        tab.name = created.name;
        tab.version = created.version;
        tab.dirty = false;
      } else {
        const saved = await host().api<WfRecord>(`/workflows/${encodeURIComponent(tab.workflowId)}`, {
          method: 'PUT',
          body: {name: cleanName, description: tab.description, version: tab.version, graph: snapGraph},
        });
        tab.version = saved.version;
        tab.dirty = tabSaveQueued.has(tab.tabId);
      }
      await loadWorkflowList();
      if (!silent) host().showToast(`Saved "${tab.name}"`);
      if (drawerTab === 'workflows') renderDrawer();
    } catch (err) {
      host().showToast((err as Error).message);
    } finally {
      tabSaving.delete(tab.tabId);
      renderTopbar();
      if (tabSaveQueued.has(tab.tabId)) {
        tabSaveQueued.delete(tab.tabId);
        void saveTab(tab, true);
      }
    }
  }

  async function saveActiveWorkflow(silent = false): Promise<void> {
    await saveTab(activeTab(), silent);
  }

  function nextSessionName(): string {
    const used = new Set<string>([
      ...tabs.map((t) => t.name.trim().toLowerCase()),
      ...savedWorkflows.map((w) => w.name.trim().toLowerCase()),
    ]);
    let idx = 1;
    while (used.has(`session ${idx}`)) idx++;
    return `Session ${idx}`;
  }

  async function createRealSession(baseName?: string, persistImmediately = false): Promise<WfTab> {
    const name = baseName ?? nextSessionName();
    if (!persistImmediately) {
      const nt = makeBlankTab(name);
      tabs.push(nt);
      activeTabId = nt.tabId;
      selectedNodes.clear(); selectedEdgeId = null; selectedGroupId = null;
      graphMode = 'graph';
      renderAll();
      return nt;
    }
    try {
      const created = await host().api<WfRecord>('/workflows', {
        method: 'POST',
        body: {name, description: '', graph: defaultGraph()},
      });
      await loadWorkflowList();
      const tab = makeBlankTab(created.name, created.graph, created.id, created.version);
      tabs.push(tab);
      activeTabId = tab.tabId;
      selectedNodes.clear(); selectedEdgeId = null; selectedGroupId = null;
      graphMode = 'graph';
      renderAll();
      return tab;
    } catch {
      const nt = makeBlankTab(name);
      tabs.push(nt);
      activeTabId = nt.tabId;
      renderAll();
      return nt;
    }
  }

  async function openWorkflowById(id: string): Promise<void> {
    const existing = tabs.find((t) => t.workflowId === id);
    if (existing) {
      activeTabId = existing.tabId;
      selectedNodes.clear(); selectedEdgeId = null; selectedGroupId = null;
      renderAll();
      return;
    }
    try {
      const wf = await host().api<WfRecord>(`/workflows/${encodeURIComponent(id)}`);
      const tab = makeBlankTab(wf.name, wf.graph, wf.id, wf.version);
      tab.description = wf.description;
      tab.latestRun = wf.latest_run ?? null;
      if (wf.latest_run?.node_states) tab.runStates = wf.latest_run.node_states;
      tabs.push(tab);
      activeTabId = tab.tabId;
      selectedNodes.clear(); selectedEdgeId = null; selectedGroupId = null;
      renderAll();
      fitToView();
    } catch (err) {
      host().showToast((err as Error).message);
    }
  }

  async function createFromTemplate(templateId: string): Promise<void> {
    const tpl = catalog?.templates.find((t) => t.id === templateId);
    if (!tpl) return;
    try {
      const wf = await host().api<WfRecord>('/workflows', {
        method: 'POST',
        body: {template_id: templateId, name: tpl.name},
      });
      await loadWorkflowList();
      const tab = makeBlankTab(wf.name, wf.graph, wf.id, wf.version);
      tab.description = wf.description;
      tabs.push(tab);
      activeTabId = tab.tabId;
      selectedNodes.clear();
      graphMode = 'graph';
      renderAll();
      window.setTimeout(() => fitToView(), 40);
      host().showToast(`Created workflow from "${tpl.name}"`);
    } catch (err) {
      host().showToast((err as Error).message);
    }
  }

  // ---------------------------------------------------------------- Graph Mutations
  function addNode(type: string, x?: number, y?: number, presetConfig?: Record<string, unknown>, presetTitle?: string): WfNode | null {
    const def = defMap()[type];
    if (!def) return null;
    const tab = activeTab();
    pushUndo(tab);
    const vp = tab.graph.viewport;
    const stage = root.querySelector<HTMLElement>('.wf-canvas-stage');
    const centerW = stage ? (stage.clientWidth / 2 - vp.x) / vp.zoom : 260;
    const centerH = stage ? (stage.clientHeight / 2 - vp.y) / vp.zoom : 180;
    const jitter = (tab.graph.nodes.length % 5) * 26;
    const nx = snap(x ?? (centerW - def.width / 2 + jitter), tab.graph);
    const ny = snap(y ?? (centerH - 80 + jitter), tab.graph);
    const node: WfNode = {
      id: uid('n'),
      type,
      title: presetTitle ?? def.label,
      x: nx,
      y: ny,
      width: def.width,
      color: def.color,
      bypassed: false,
      collapsed: false,
      config: {...clone(def.defaults), ...(presetConfig ?? {})},
    };
    tab.graph.nodes.push(node);
    selectedNodes = new Set([node.id]);
    selectedEdgeId = null;
    selectedGroupId = null;
    flashNodeIds.add(node.id);
    window.setTimeout(() => { flashNodeIds.delete(node.id); }, 1300);
    markDirty(tab);
    renderCanvas();
    renderInspector();
    return node;
  }

  function deleteSelection(): void {
    const tab = activeTab();
    if (selectedNodes.size === 0 && !selectedEdgeId && !selectedGroupId) return;
    pushUndo(tab);
    if (selectedNodes.size > 0) {
      tab.graph.nodes = tab.graph.nodes.filter((n) => !selectedNodes.has(n.id));
      tab.graph.edges = tab.graph.edges.filter((e) => !selectedNodes.has(e.source) && !selectedNodes.has(e.target));
      selectedNodes.clear();
    }
    if (selectedEdgeId) {
      tab.graph.edges = tab.graph.edges.filter((e) => e.id !== selectedEdgeId);
      selectedEdgeId = null;
    }
    if (selectedGroupId) {
      tab.graph.groups = tab.graph.groups.filter((g) => g.id !== selectedGroupId);
      selectedGroupId = null;
    }
    markDirty(tab);
    renderCanvas();
    renderInspector();
  }

  function bypassSelection(): void {
    const tab = activeTab();
    if (selectedGroupId) {
      const gr = tab.graph.groups.find((g) => g.id === selectedGroupId);
      if (gr) {
        pushUndo(tab);
        gr.bypassed = !gr.bypassed;
        markDirty(tab);
        renderCanvas();
      }
      return;
    }
    if (selectedNodes.size === 0) return;
    pushUndo(tab);
    for (const n of tab.graph.nodes) {
      if (selectedNodes.has(n.id)) n.bypassed = !n.bypassed;
    }
    markDirty(tab);
    renderCanvas();
  }

  function wrapSelectionInGroup(): void {
    const tab = activeTab();
    const sel = tab.graph.nodes.filter((n) => selectedNodes.has(n.id));
    if (sel.length === 0) {
      host().showToast('Select one or more nodes first to group them.');
      return;
    }
    pushUndo(tab);
    const minX = Math.min(...sel.map((n) => n.x)) - 26;
    const minY = Math.min(...sel.map((n) => n.y)) - 48;
    const maxX = Math.max(...sel.map((n) => n.x + n.width)) + 26;
    const maxY = Math.max(...sel.map((n) => n.y + 220)) + 24;
    const gr: WfGroup = {
      id: uid('g'),
      title: `Group (${sel.length} nodes) — Ctrl+B to toggle`,
      color: 'blue',
      x: minX,
      y: minY,
      width: Math.max(260, maxX - minX),
      height: Math.max(200, maxY - minY),
      bypassed: false,
    };
    tab.graph.groups.push(gr);
    selectedGroupId = gr.id;
    markDirty(tab);
    renderCanvas();
  }

  function duplicateSelection(): void {
    const tab = activeTab();
    const sel = tab.graph.nodes.filter((n) => selectedNodes.has(n.id));
    if (!sel.length) return;
    pushUndo(tab);
    const next = new Set<string>();
    for (const n of sel) {
      const c = clone(n);
      c.id = uid('n');
      c.x += 40;
      c.y += 40;
      tab.graph.nodes.push(c);
      next.add(c.id);
    }
    selectedNodes = next;
    markDirty(tab);
    renderCanvas();
  }

  function undo(): void {
    const tab = activeTab();
    const prev = tab.undoStack.pop();
    if (!prev) return;
    tab.redoStack.push(JSON.stringify(tab.graph));
    tab.graph = JSON.parse(prev) as WfGraph;
    markDirty(tab);
    renderCanvas();
    renderInspector();
    host().showToast('Undone');
  }

  function redo(): void {
    const tab = activeTab();
    const nxt = tab.redoStack.pop();
    if (!nxt) return;
    tab.undoStack.push(JSON.stringify(tab.graph));
    tab.graph = JSON.parse(nxt) as WfGraph;
    markDirty(tab);
    renderCanvas();
    renderInspector();
  }

  function autoLayoutClient(): void {
    const tab = activeTab();
    const g = tab.graph;
    if (!g.nodes.length) return;
    pushUndo(tab);
    const levels: Record<string, number> = {};
    for (const n of g.nodes) levels[n.id] = 0;
    for (let i = 0; i < g.nodes.length; i++) {
      for (const e of g.edges) {
        if (!isBindingEdge(e, g) && levels[e.source] !== undefined && levels[e.target] !== undefined) {
          levels[e.target] = Math.max(levels[e.target], levels[e.source] + 1);
        }
      }
    }
    const maxL = Math.max(0, ...Object.values(levels));
    for (const n of g.nodes) {
      if (n.type === 'markdown_note') levels[n.id] = 0;
      if (n.type === 'knowledge_endpoint') {
        const linked = g.edges
          .map((e) => (e.source === n.id ? e.target : e.target === n.id ? e.source : null))
          .filter((id): id is string => Boolean(id) && g.nodes.some((x) => x.id === id && x.type === 'agent'));
        levels[n.id] = linked.length
          ? Math.max(1, Math.round(linked.reduce((a, id) => a + (levels[id] ?? 1), 0) / linked.length))
          : Math.max(1, maxL);
      }
    }
    const cols = new Map<number, WfNode[]>();
    for (const n of g.nodes) {
      const l = levels[n.id] ?? 0;
      if (!cols.has(l)) cols.set(l, []);
      cols.get(l)!.push(n);
    }
    const rank = (t: string) => (t === 'markdown_note' ? 0 : t.startsWith('trigger_') ? 1 : t === 'agent' ? 2 : t === 'knowledge_endpoint' ? 4 : 3);
    let ci = 0;
    for (const k of Array.from(cols.keys()).sort((a, b) => a - b)) {
      const list = cols.get(k)!.sort((a, b) => rank(a.type) - rank(b.type));
      list.forEach((n, ri) => {
        n.x = 70 + ci * 365;
        n.y = 80 + ri * 255;
      });
      ci++;
    }
    markDirty(tab);
    renderCanvas();
    fitToView();
    host().showToast('Auto-arranged workflow');
  }

  function fitToView(): void {
    const tab = activeTab();
    const stage = root.querySelector<HTMLElement>('.wf-canvas-stage');
    if (!stage || tab.graph.nodes.length === 0) {
      tab.graph.viewport = {x: 40, y: 40, zoom: 1};
      applyViewportTransform();
      drawMinimap();
      return;
    }
    const minX = Math.min(...tab.graph.nodes.map((n) => n.x)) - 60;
    const minY = Math.min(...tab.graph.nodes.map((n) => n.y)) - 70;
    const maxX = Math.max(...tab.graph.nodes.map((n) => n.x + n.width)) + 60;
    const maxY = Math.max(...tab.graph.nodes.map((n) => n.y + (n.collapsed ? 50 : 250))) + 110;
    const w = Math.max(200, maxX - minX);
    const h = Math.max(200, maxY - minY);
    const cw = stage.clientWidth;
    const ch = stage.clientHeight;
    const zoom = Math.max(0.25, Math.min(1.15, Math.min(cw / w, ch / h) * 0.9));
    tab.graph.viewport = {
      x: Math.round((cw - w * zoom) / 2 - minX * zoom),
      y: Math.round((ch - h * zoom) / 2 - minY * zoom),
      zoom: Number(zoom.toFixed(3)),
    };
    applyViewportTransform();
    updateZoomButton();
    drawMinimap();
  }

  // ---------------------------------------------------------------- Actions: Validate / Sync Knowledge / Run
  async function validateActive(): Promise<void> {
    const tab = activeTab();
    try {
      const rec = await ensureSavedForAction(tab);
      if (!rec) return;
      const res = await host().api<{valid: boolean; errors: Array<{message: string}>; warnings: Array<{message: string}>; execution_edges: number; binding_edges: number}>(
        `/workflows/${encodeURIComponent(rec.id)}/validate`,
        {method: 'POST', body: {graph: tab.graph}},
      );
      const lines = [
        res.valid ? '✅ Graph is valid and ready to run.' : '❌ Validation found errors:',
        `Execution wires: ${res.execution_edges} · Knowledge/Binding wires: ${res.binding_edges}`,
        ...res.errors.map((e) => `• Error: ${e.message}`),
        ...res.warnings.map((w) => `• Warning: ${w.message}`),
      ];
      afTray = {title: 'Validation Report', body: lines.join('\n'), kind: res.valid ? 'info' : 'error'};
      renderAfDock();
    } catch (err) {
      host().showToast((err as Error).message);
    }
  }

  async function syncKnowledgeEndpoints(nodeId?: string, forceRedeploy = false): Promise<void> {
    const tab = activeTab();
    if (!host().isManager()) {
      host().showToast('Only a company manager can sync Knowledge Circles.');
      return;
    }
    const key = nodeId ?? '__all__';
    syncingEndpoints.add(key);
    renderCanvas();
    try {
      const rec = await ensureSavedForAction(tab);
      if (!rec) return;
      const res = await host().api<{endpoints: Array<{circle_name: string; action: string; member_names: string[]}>; workflow: WfRecord}>(
        `/workflows/${encodeURIComponent(rec.id)}/sync-knowledge`,
        {method: 'POST', body: {force_redeploy: forceRedeploy}},
      );
      tab.graph = clone(res.workflow.graph);
      tab.version = res.workflow.version;
      tab.dirty = false;
      await loadCatalog();
      const summary = res.endpoints.length
        ? res.endpoints.map((ep) => `• ${ep.circle_name} (${ep.action}) → ${ep.member_names.length ? ep.member_names.join(', ') : 'no agents linked'}`).join('\n')
        : 'No active Knowledge Endpoint nodes found.';
      afTray = {title: 'Knowledge Endpoints Synced', body: summary, kind: 'info'};
      host().showToast(`Synced ${res.endpoints.length} knowledge endpoint(s)`);
      renderAll();
    } catch (err) {
      host().showToast((err as Error).message);
    } finally {
      syncingEndpoints.delete(key);
      renderCanvas();
    }
  }

  async function runWorkflow(mode: 'live' | 'dry_run' | 'from_node' | 'sync_knowledge', startNodeId?: string): Promise<void> {
    if (running) return;
    const tab = activeTab();
    if (tab.graph.nodes.length === 0) {
      host().showToast('Add nodes or pick a template from the left panel first.');
      return;
    }
    if (mode === 'sync_knowledge') {
      await syncKnowledgeEndpoints(undefined, false);
      return;
    }
    running = true;
    renderTopbar();
    // Visually mark active execution nodes.
    for (const n of tab.graph.nodes) {
      if (n.type !== 'markdown_note') {
        tab.runStates[n.id] = {status: nodeIsBypassed(n, tab.graph) ? 'bypassed' : 'running'};
      }
    }
    renderCanvas();
    try {
      const rec = await ensureSavedForAction(tab);
      if (!rec) return;
      const inputNode = tab.graph.nodes.find((n) => n.type === 'trigger_manual' || n.type === 'trigger_whatsapp' || n.type === 'trigger_telegram');
      const inputText = String(inputNode?.config.text ?? inputNode?.config.sample_message ?? '');
      const lastRun = await host().api<WfRun>(`/workflows/${encodeURIComponent(rec.id)}/run`, {
        method: 'POST',
        body: {mode, input: inputText, start_node_id: startNodeId ?? null},
      });
      if (lastRun) {
        tab.latestRun = lastRun;
        tab.runStates = lastRun.node_states ?? {};
        for (const [nid, out] of Object.entries(lastRun.outputs ?? {})) {
          const outNode = tab.graph.nodes.find((n) => n.id === nid);
          if (outNode) outNode.config.last_output = out;
        }
        afTray = {
          title: `Run ${lastRun.status.toUpperCase()} · ${lastRun.mode} · ${lastRun.duration_ms ?? 0} ms`,
          body: lastRun.error
            ? lastRun.error
            : Object.values(lastRun.outputs ?? {}).join('\n\n') || 'Workflow completed. Inspect any node or open Runs view for step details.',
          kind: lastRun.status === 'failed' ? 'error' : 'info',
        };
      }
      await loadRunHistory();
      host().showToast(lastRun?.status === 'failed' ? 'Workflow run failed' : 'Workflow completed');
    } catch (err) {
      for (const id of Object.keys(tab.runStates)) {
        if (tab.runStates[id].status === 'running') tab.runStates[id] = {status: 'pending'};
      }
      afTray = {title: 'Run Error', body: (err as Error).message, kind: 'error'};
      host().showToast((err as Error).message);
    } finally {
      running = false;
      renderTopbar();
      renderCanvas();
      renderAfDock();
      if (graphMode === 'runs') renderAltView();
    }
  }

  async function loadRunHistory(): Promise<void> {
    const wid = activeTab().workflowId;
    if (!wid) { runHistory = []; return; }
    try {
      runHistory = await host().api<WfRun[]>(`/workflows/${encodeURIComponent(wid)}/runs`);
    } catch {
      runHistory = [];
    }
  }

  // ---------------------------------------------------------------- Agent Father Dock (Bottom Center)
  async function sendAfCommand(raw: string): Promise<void> {
    const text = raw.trim();
    if (!text || afBusy) return;
    slashOpen = false;

    // Handle instant deterministic local slash commands.
    if (text === '/layout') { afInputText = ''; autoLayoutClient(); renderAfDock(); return; }
    if (text === '/validate') { afInputText = ''; void validateActive(); return; }
    if (text === '/run') { afInputText = ''; void runWorkflow('dry_run'); return; }
    if (text === '/clear') {
      const tab = activeTab();
      pushUndo(tab);
      tab.graph.nodes = []; tab.graph.edges = []; tab.graph.groups = [];
      selectedNodes.clear();
      markDirty(tab);
      afInputText = '';
      afTray = {title: 'Canvas cleared', body: 'All nodes removed. Click Undo to restore.', kind: 'info', undoAvailable: true};
      renderCanvas();
      renderAfDock();
      return;
    }

    afBusy = true;
    afInputText = '';
    afThinkingStep = describeWfThinking();
    afTray = {title: 'Agent Father · Deep Thinking', body: afThinkingStep, kind: 'info'};
    renderAfDock();

    // Gently float Ghost Cursor on canvas while Agent Father thinks & plans.
    const stageEl = root.querySelector<HTMLElement>('.wf-canvas-stage');
    if (stageEl) {
      const selN = activeTab().graph.nodes.find((n) => selectedNodes.has(n.id));
      const pt = selN
        ? worldToStage(selN.x + selN.width * 0.5, selN.y + 28)
        : {x: stageEl.clientWidth * 0.5, y: stageEl.clientHeight * 0.42};
      setAfCursor(pt.x, pt.y, afThinkingStep, false);
    }

    const actTimer = window.setInterval(() => {
      if (!afBusy) return;
      void host().api<{status_detail?: string}>('/agent-father/activity?after=0')
        .then((snap) => {
          if (!afBusy) return;
          const next = describeWfThinking(snap?.status_detail);
          if (next !== afThinkingStep) {
            afThinkingStep = next;
            if (afTray && afTray.kind === 'info') {
              afTray.body = next;
              const bodyEl = root.querySelector<HTMLElement>('.wf-af-tray-body');
              if (bodyEl) bodyEl.textContent = next;
            }
            const lblEl = root.querySelector<HTMLElement>('#wf-af-cursor-lbl');
            if (lblEl) lblEl.textContent = next;
          }
        })
        .catch(() => undefined);
    }, 900);

    try {
      const tab = activeTab();
      let wfId = tab.workflowId;
      if (!wfId && tab.graph.nodes.length > 0) {
        const saved = await ensureSavedForAction(tab);
        wfId = saved?.id ?? null;
      }
      const chat = await host().ensureAfChat();
      if (!chat) throw new Error('Agent Father is not configured yet. Connect an Agent Father provider in Model providers.');
      const beforeSnap = JSON.stringify(tab.graph);
      const res = await host().api<WfHostChat>(`/agent-father/chats/${encodeURIComponent(chat.id)}/messages`, {
        method: 'POST',
        body: {
          message: text,
          workflow_context: {
            workflow_id: wfId,
            apply_mode: tab.graph.settings.apply_mode,
            selected_node_ids: Array.from(selectedNodes),
          },
        },
      });
      const lastMsg = [...res.messages].reverse().find((m) => m.role === 'assistant');
      const updates = res.workflow_updates ?? [];
      let undoAvail = false;

      if (updates.length > 0) {
        await loadWorkflowList();
        const latest = updates[0];
        if (latest.id === tab.workflowId) {
          const fresh = await host().api<WfRecord>(`/workflows/${encodeURIComponent(latest.id)}`);
          tab.undoStack.push(beforeSnap);
          if (tab.undoStack.length > 50) tab.undoStack.shift();
          tab.version = fresh.version;
          tab.dirty = false;
          undoAvail = true;
          const evs = res.workflow_events ?? [];
          await playAfWorkflowEvents(tab, evs, fresh.graph);
          window.setTimeout(() => { flashNodeIds.clear(); renderCanvas(); }, 1350);
          renderTopbar();
        } else if (latest.created) {
          await openWorkflowById(latest.id);
          hideAfCursor(700);
        }
      } else {
        hideAfCursor(250);
      }
      void host().refreshAgents();
      afTray = {
        title: updates.length ? `Agent Father · Updated ${updates.map((u) => u.name).join(', ')}` : 'Agent Father',
        body: lastMsg?.content ?? 'Done.',
        kind: 'reply',
        undoAvailable: undoAvail,
        chat: res,
      };
    } catch (err) {
      afTray = {title: 'Agent Father Error', body: (err as Error).message, kind: 'error'};
      hideAfCursor(150);
    } finally {
      window.clearInterval(actTimer);
      afBusy = false;
      renderAfDock();
    }
  }

  async function toggleVoice(): Promise<void> {
    if (voiceActive && voiceRec) {
      voiceRec.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      host().showToast('Microphone access is not available in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      voiceChunks = [];
      voiceRec = new MediaRecorder(stream);
      voiceRec.ondataavailable = (ev) => { if (ev.data.size > 0) voiceChunks.push(ev.data); };
      voiceRec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        voiceActive = false;
        renderAfDock();
        const blob = new Blob(voiceChunks, {type: voiceRec?.mimeType || 'audio/webm'});
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = String(reader.result ?? '');
          const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          if (!b64) return;
          try {
            const res = await host().api<{text?: string}>('/voice/transcribe', {
              method: 'POST',
              body: {audio_base64: b64, mime_type: blob.type || 'audio/webm', provider: 'auto'},
            });
            if (res.text) {
              afInputText = (afInputText ? afInputText + ' ' : '') + res.text;
              renderAfDock();
              root.querySelector<HTMLTextAreaElement>('.wf-af-textarea')?.focus();
            }
          } catch (e) {
            host().showToast((e as Error).message);
          }
        };
        reader.readAsDataURL(blob);
      };
      voiceRec.start();
      voiceActive = true;
      renderAfDock();
    } catch {
      host().showToast('Microphone permission denied.');
    }
  }

  // ---------------------------------------------------------------- DOM Mount & Shell Rendering
  function mount(): void {
    if (mounted) return;
    const el = document.getElementById('view-workflow');
    if (!el) return;
    root = el;
    mounted = true;
    root.innerHTML = `
      <div class="wf-topbar" id="wf-topbar"></div>
      <div class="wf-body">
        <aside class="wf-rail" id="wf-rail" aria-label="Workflow tools"></aside>
        <aside class="wf-drawer" id="wf-drawer" hidden></aside>
        <div class="wf-canvas-stage" id="wf-canvas-stage">
          <div class="wf-world" id="wf-world">
            <div id="wf-groups-layer"></div>
            <svg class="wf-edges-svg" id="wf-edges-svg" viewBox="-10000 -10000 24000 24000"></svg>
            <div id="wf-nodes-layer"></div>
          </div>
          <div class="wf-marquee" id="wf-marquee" hidden></div>
          <div class="wf-af-cursor" id="wf-af-cursor" aria-hidden="true">
            <span class="wf-af-cursor-ring"></span>
            <svg class="wf-af-cursor-svg" viewBox="0 0 24 24" fill="none">
              <path d="M5 3L19 11.5L12.2 13.2L9.4 20L5 3Z" fill="#2563eb" stroke="#ffffff" stroke-width="1.7" stroke-linejoin="round"/>
            </svg>
            <span class="wf-af-cursor-badge"><span class="wf-af-cursor-dot"></span><span id="wf-af-cursor-lbl">Agent Father</span></span>
          </div>
          <div class="wf-alt-view" id="wf-alt-view" hidden></div>
          <div class="wf-af-dock" id="wf-af-dock"></div>
          <div class="wf-float-bottom-right" id="wf-bottom-right"></div>
        </div>
        <aside class="wf-inspector" id="wf-inspector" hidden></aside>
      </div>
    `;
    bindCanvasEvents();
    bindKeyboardShortcuts();
  }

  function renderAll(): void {
    if (!mounted) mount();
    renderTopbar();
    renderRail();
    renderDrawer();
    renderBottomRight();
    renderInspector();
    renderAfDock();
    renderAltView();
    renderCanvas();
  }

  function renderTopbar(): void {
    const esc = host().esc;
    const el = root.querySelector<HTMLElement>('#wf-topbar');
    if (!el) return;
    const tab = activeTab();
    const isSaving = tabSaving.has(tab.tabId);
    el.innerHTML = `
      <div class="wf-topbar-left">
        <button type="button" class="wf-brand-slot" id="wf-back-home" title="Back to Workspace" aria-label="Back to Workspace">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
        <div class="wf-tabs" role="tablist">
          ${tabs.map((t) => {
            const isRenaming = renamingTabId === t.tabId;
            return `
            <button type="button" class="wf-tab ${t.tabId === tab.tabId ? 'is-active' : ''}" data-wf-tab="${esc(t.tabId)}" role="tab" aria-selected="${t.tabId === tab.tabId}" title="${esc(t.name)} (double-click to rename)">
              ${isRenaming
                ? `<input type="text" class="wf-tab-rename-inp" id="wf-tab-rename-inp" value="${esc(t.name)}" maxlength="80" dir="auto" aria-label="Rename session">`
                : `<span class="wf-tab-label" dir="auto">${esc(t.name)}</span>`}
              ${t.dirty && !isRenaming ? '<span class="wf-tab-dirty" title="Unsaved changes"></span>' : ''}
              ${!isRenaming ? `<span class="wf-tab-close" data-wf-tab-close="${esc(t.tabId)}" title="Close tab">×</span>` : ''}
            </button>`;
          }).join('')}
        </div>
        <button type="button" class="wf-tab-add" id="wf-tab-new" title="New session" aria-label="New session">${ICONS.plus}</button>
      </div>
      ${isSaving ? '<span class="wf-topbar-status">Saving…</span>' : ''}
    `;
    el.querySelector('#wf-back-home')?.addEventListener('click', () => host().navigate('#agent-father'));
    const renInp = el.querySelector<HTMLInputElement>('#wf-tab-rename-inp');
    if (renInp) {
      renInp.focus();
      renInp.select();
      const finish = (save: boolean) => {
        const tid = renamingTabId;
        renamingTabId = null;
        const t = tabs.find((x) => x.tabId === tid);
        if (save && t) {
          const val = renInp.value.trim().replace(/[\r\n]+/g, ' ').slice(0, 80);
          if (val && val !== t.name) {
            t.name = val;
            markDirty(t);
            if (t.workflowId) void saveTab(t, true);
          }
        }
        renderTopbar();
      };
      renInp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      renInp.addEventListener('blur', () => finish(true));
      renInp.addEventListener('click', (e) => e.stopPropagation());
    }
    el.querySelectorAll<HTMLElement>('[data-wf-tab]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('#wf-tab-rename-inp')) return;
        const closeBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-wf-tab-close]');
        if (closeBtn) {
          e.stopPropagation();
          const cid = closeBtn.dataset.wfTabClose!;
          tabs = tabs.filter((x) => x.tabId !== cid);
          if (tabs.length === 0) {
            const nt = makeBlankTab('Session 1');
            tabs = [nt];
            activeTabId = nt.tabId;
          } else if (activeTabId === cid) {
            activeTabId = tabs[0].tabId;
          }
          selectedNodes.clear(); selectedEdgeId = null; selectedGroupId = null;
          renderAll();
          return;
        }
        activeTabId = btn.dataset.wfTab!;
        selectedNodes.clear(); selectedEdgeId = null; selectedGroupId = null;
        renderAll();
      });
      btn.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if ((e.target as HTMLElement).closest('[data-wf-tab-close]')) return;
        renamingTabId = btn.dataset.wfTab!;
        renderTopbar();
      });
    });
    el.querySelector('#wf-tab-new')?.addEventListener('click', () => {
      void createRealSession(undefined, true);
    });
  }

  function renderRail(): void {
    const el = root.querySelector<HTMLElement>('#wf-rail');
    if (!el) return;
    const topItems = [
      {id: 'nodes', label: 'Nodes', icon: ICONS.hub},
      {id: 'assets', label: 'Assets', icon: ICONS.doc},
      {id: 'workflows', label: 'Workflows', icon: ICONS.wf},
      {id: 'templates', label: 'Templates', icon: ICONS.template},
    ];
    const botItems = [
      {id: 'shortcuts', label: 'Shortcuts', icon: ICONS.keys},
      {id: 'settings', label: 'Settings', icon: ICONS.gear},
    ];
    el.innerHTML = `
      <div class="wf-rail-group">
        ${topItems.map((it) => `
          <button type="button" class="wf-rail-btn ${drawerTab === it.id ? 'is-active' : ''}" data-wf-rail="${it.id}">
            ${it.icon}<span>${it.label}</span>
          </button>
        `).join('')}
      </div>
      <div class="wf-rail-group">
        ${botItems.map((it) => `
          <button type="button" class="wf-rail-btn ${drawerTab === it.id ? 'is-active' : ''}" data-wf-rail="${it.id}">
            ${it.icon}<span>${it.label}</span>
          </button>
        `).join('')}
      </div>
    `;
    el.querySelectorAll<HTMLElement>('[data-wf-rail]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.wfRail!;
        drawerTab = drawerTab === id ? null : id;
        drawerSearch = '';
        drawerCat = 'All';
        renderRail();
        renderDrawer();
      });
    });
  }

  function renderDrawer(): void {
    const esc = host().esc;
    const el = root.querySelector<HTMLElement>('#wf-drawer');
    if (!el) return;
    if (!drawerTab) { el.hidden = true; return; }
    el.hidden = false;

    const titles: Record<string, string> = {
      assets: 'Assets & Knowledge',
      nodes: 'Node Library',
      models: 'Models & Providers',
      workflows: 'Saved Workflows',
      features: 'Project Features',
      templates: 'Workflow Templates',
      help: 'Guide & Wire Legend',
      shortcuts: 'Keyboard Shortcuts',
      settings: 'Canvas Settings',
    };

    const showSearch = ['nodes', 'assets', 'workflows', 'features'].includes(drawerTab);
    let bodyHtml = '';
    let catsHtml = '';

    const q = drawerSearch.trim().toLowerCase();

    if (drawerTab === 'nodes') {
      const coreTypes = ['knowledge_endpoint', 'trigger_manual', 'output_preview', 'markdown_note'];
      const capTypes = ['skill_attach', 'tool_config', 'model_provider', 'logic_condition', 'logic_merge'];
      const intTypes = ['company_profile', 'fine_tune_corpus', 'fine_tune_retrieve', 'conn_github', 'conn_email'];
      const allowedTypes = [...coreTypes, ...capTypes, ...intTypes];
      const catOf = (t: string) => (coreTypes.includes(t) ? 'Core' : capTypes.includes(t) ? 'Capabilities' : 'Integrations');
      const cats = ['All', 'Core', 'Capabilities', 'Integrations'];
      catsHtml = `<div class="wf-drawer-cats">${cats.map((c) => `<button type="button" class="wf-cat-pill ${drawerCat === c ? 'is-active' : ''}" data-wf-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>`;
      const myAgents = (catalog?.agents ?? []).filter((a) => (!q || a.name.toLowerCase().includes(q) || a.job.toLowerCase().includes(q)));
      if ((drawerCat === 'All' || drawerCat === 'Core') && myAgents.length) {
        bodyHtml += `<div class="wf-drawer-section">Your Agents (${myAgents.length})</div>`;
        bodyHtml += myAgents.map((a) => `
          <div class="wf-lib-card" draggable="true" data-wf-spawn-agent="${esc(a.id)}">
            <div class="wf-lib-card-top">
              <span class="wf-lib-title-row">${esc(a.name)}</span>
              <span class="wf-chip ${a.state === 'active' ? 'ok' : 'warn'}">${esc(a.state)}</span>
            </div>
            <div class="wf-lib-desc">${esc(a.job)}</div>
            <div class="wf-lib-meta"><span class="wf-chip">${esc(a.runtime)}</span><span class="wf-chip">${esc(a.model)}</span></div>
          </div>
        `).join('');
      }
      const defs = (catalog?.definitions ?? []).filter((d) =>
        allowedTypes.includes(d.type)
        && (drawerCat === 'All' || catOf(d.type) === drawerCat)
        && (!q || d.label.toLowerCase().includes(q) || d.description.toLowerCase().includes(q) || d.type.toLowerCase().includes(q))
      );
      bodyHtml += `<div class="wf-drawer-section">Nodes (${defs.length})</div>`;
      bodyHtml += defs.map((d) => `
        <div class="wf-lib-card" draggable="true" data-wf-spawn-type="${esc(d.type)}">
          <div class="wf-lib-card-top">
            <span class="wf-lib-title-row">${esc(d.label)}</span>
            <span class="wf-chip">${esc(catOf(d.type))}</span>
          </div>
          <div class="wf-lib-desc">${esc(d.description)}</div>
        </div>
      `).join('');
    } else if (drawerTab === 'assets') {
      const docs = (catalog?.docs ?? []).filter((d) => !q || d.title.toLowerCase().includes(q) || d.filename.toLowerCase().includes(q));
      const circles = catalog?.circles ?? [];
      const runs = catalog?.fine_tune_runs ?? [];
      bodyHtml += `<div class="wf-drawer-section">Knowledge Circles (${circles.length})</div>`;
      bodyHtml += circles.length
        ? circles.map((c) => `
          <div class="wf-lib-card" data-wf-spawn-circle="${esc(c.id)}" data-wf-circle-name="${esc(c.name)}">
            <div class="wf-lib-card-top"><span class="wf-lib-title-row">${esc(c.name)}</span><span class="wf-chip blue">${c.memory ? 'Memory' : 'Static'}</span></div>
            <div class="wf-lib-desc">${c.pool ? 'Pools member files' : 'Circle files only'}</div>
          </div>
        `).join('')
        : '<div class="wf-lib-desc" style="padding:6px">No circles yet. Drop a Knowledge Endpoint node and click Sync.</div>';
      bodyHtml += `<div class="wf-drawer-section">Knowledge Documents (${docs.length})</div>`;
      bodyHtml += docs.length
        ? docs.map((d) => `
          <div class="wf-lib-card" data-wf-spawn-doc="${esc(d.id)}" data-wf-doc-title="${esc(d.title)}" data-wf-doc-chars="${d.chars}">
            <div class="wf-lib-card-top"><span class="wf-lib-title-row">${esc(d.title)}</span><span class="wf-chip">${d.chars.toLocaleString()} ch</span></div>
            <div class="wf-lib-desc">${esc(d.filename || 'Inline document')}</div>
          </div>
        `).join('')
        : '<div class="wf-lib-desc" style="padding:6px">Upload files on the Knowledge page to drag them here.</div>';
      bodyHtml += `<div class="wf-drawer-section">Fine-Tuning Corpora (${runs.length})</div>`;
      bodyHtml += runs.slice(0, 12).map((r) => `
        <div class="wf-lib-card" data-wf-spawn-ft="${esc(r.id)}" data-wf-ft-agent="${esc(r.agent_id)}">
          <div class="wf-lib-card-top"><span class="wf-lib-title-row">${esc(r.note || r.id.slice(0, 8))}</span><span class="wf-chip ${r.status === 'completed' ? 'ok' : 'warn'}">${esc(r.status)}</span></div>
        </div>
      `).join('');
    } else if (drawerTab === 'models') {
      const models = catalog?.models ?? [];
      bodyHtml += `<div class="wf-drawer-section">Configured Models</div>`;
      bodyHtml += models.map((m) => `
        <div class="wf-lib-card" data-wf-spawn-model="${esc(m.id)}" data-wf-model-prov="${esc(m.provider)}" data-wf-model-lbl="${esc(m.label)}">
          <div class="wf-lib-card-top">
            <span class="wf-lib-title-row">${esc(m.label)}</span>
            <span class="wf-chip ${m.connected ? 'ok' : 'bad'}">${m.connected ? 'Connected' : 'Missing key'}</span>
          </div>
          <div class="wf-lib-desc">Provider: ${esc(m.provider)} · <code>${esc(m.id)}</code></div>
        </div>
      `).join('');
      bodyHtml += `<button type="button" class="wf-node-cta" style="margin-top:6px" data-wf-nav="#providers">Manage keys in Model providers →</button>`;
    } else if (drawerTab === 'workflows') {
      const list = savedWorkflows.filter((w) => !q || w.name.toLowerCase().includes(q));
      bodyHtml += `
        <div style="display:flex;gap:6px;margin-bottom:4px">
          <button type="button" class="wf-node-cta" style="flex:1" data-wf-action="new-blank">+ New Session</button>
          <button type="button" class="wf-top-btn" data-wf-action="import-json">Import</button>
        </div>
      `;
      bodyHtml += list.length
        ? list.map((w) => `
          <div class="wf-wf-row ${activeTab().workflowId === w.id ? 'is-active' : ''}" data-wf-open="${esc(w.id)}">
            <div class="wf-wf-row-main">
              <div class="wf-wf-row-name" dir="auto">${esc(w.name)}</div>
              <div class="wf-wf-row-sub">${w.node_count ?? 0} nodes · ${w.edge_count ?? 0} wires${w.last_run_status ? ` · ${esc(w.last_run_status)}` : ''}</div>
            </div>
            <div class="wf-wf-row-actions">
              <button type="button" class="wf-nt-btn" data-wf-dup="${esc(w.id)}" title="Duplicate">${ICONS.copy}</button>
              <button type="button" class="wf-nt-btn danger" data-wf-del="${esc(w.id)}" title="${confirmDeleteWfId === w.id ? 'Click again to delete permanently' : 'Delete'}">${confirmDeleteWfId === w.id ? '!' : ICONS.trash}</button>
            </div>
          </div>
        `).join('')
        : '<div class="wf-lib-desc" style="padding:8px">No saved workflows yet. Start chatting with Agent Father or add nodes.</div>';
    } else if (drawerTab === 'features') {
      const featureTypes = ['knowledge_endpoint', 'knowledge_circle', 'knowledge_doc', 'shared_memory', 'skill_attach', 'tool_config', 'feature_config', 'fine_tune_corpus', 'fine_tune_retrieve', 'fine_tune_train', 'conn_github', 'conn_email', 'conn_browser', 'company_profile', 'team_assign', 'trigger_telegram', 'trigger_whatsapp'];
      const defs = (catalog?.definitions ?? []).filter((d) => featureTypes.includes(d.type) && (!q || d.label.toLowerCase().includes(q) || d.description.toLowerCase().includes(q)));
      bodyHtml += `<div class="wf-drawer-section">Platform Feature Nodes</div>`;
      bodyHtml += defs.map((d) => `
        <div class="wf-lib-card" data-wf-spawn-type="${esc(d.type)}">
          <div class="wf-lib-card-top">
            <span class="wf-lib-title-row">${esc(d.label)}</span>
            <span class="wf-chip">${esc(d.category)}</span>
          </div>
          <div class="wf-lib-desc">${esc(d.description)}</div>
        </div>
      `).join('');
    } else if (drawerTab === 'templates') {
      const tpls = catalog?.templates ?? [];
      bodyHtml += tpls.map((tpl) => `
        <div class="wf-lib-card" data-wf-tpl="${esc(tpl.id)}">
          <div class="wf-lib-card-top">
            <span class="wf-lib-title-row">${esc(tpl.name)}</span>
            <span class="wf-chip blue">${esc(tpl.category)}</span>
          </div>
          <div class="wf-lib-desc">${esc(tpl.description)}</div>
          <div class="wf-lib-meta"><span class="wf-chip">${tpl.graph.nodes.length} nodes</span><span class="wf-chip">${tpl.graph.edges.length} wires</span></div>
        </div>
      `).join('');
    } else if (drawerTab === 'help') {
      const pts = Object.entries(catalog?.port_types ?? {});
      bodyHtml += `
        <div class="wf-drawer-section">Wire Types</div>
        ${pts.map(([, v]) => `
          <div class="wf-setting-row">
            <span>${esc(v.label)}</span>
            <span class="wf-chip">${esc(v.plane)}</span>
          </div>
        `).join('')}
        <div class="wf-drawer-section" style="margin-top:8px">Tips</div>
        <div class="wf-lib-desc">• Connect multiple agents to a <b>Knowledge Endpoint</b> to share files and live memory.</div>
        <div class="wf-lib-desc">• Use the bottom-center <b>Agent Father</b> dock to build, connect, swap, or auto-layout nodes via chat.</div>
        <div class="wf-lib-desc">• Double-click a wire to remove it. Double-click a session tab to rename it.</div>
      `;
    } else if (drawerTab === 'shortcuts') {
      const sc = [
        ['Save workflow', 'Ctrl + S'], ['Run workflow', 'Ctrl + Enter'], ['Undo / Redo', 'Ctrl + Z / Y'],
        ['Bypass selected / group', 'Ctrl + B'], ['Group selected nodes', 'Ctrl + G'], ['Duplicate node', 'Ctrl + D'],
        ['Delete selected', 'Delete'], ['Fit graph to view', 'F'], ['Pan canvas', 'Space + Drag'],
        ['Close menu / Deselect', 'Esc'],
      ];
      bodyHtml = sc.map(([a, b]) => `<div class="wf-setting-row"><span>${esc(a)}</span><span class="wf-chip">${esc(b)}</span></div>`).join('');
    } else if (drawerTab === 'settings') {
      const s = activeTab().graph.settings;
      bodyHtml = `
        <div class="wf-setting-row"><span>Wire Style</span>
          <select id="wf-set-edge"><option value="bezier" ${s.edge_style === 'bezier' ? 'selected' : ''}>Bezier</option><option value="smoothstep" ${s.edge_style === 'smoothstep' ? 'selected' : ''}>Smoothstep</option><option value="straight" ${s.edge_style === 'straight' ? 'selected' : ''}>Straight</option></select>
        </div>
        <div class="wf-setting-row"><span>Snap to Grid</span><button type="button" class="wf-mini-tog ${s.snap_to_grid ? 'is-on' : ''}" id="wf-set-snap"></button></div>
        <div class="wf-setting-row"><span>Auto-save</span><button type="button" class="wf-mini-tog ${s.auto_save ? 'is-on' : ''}" id="wf-set-auto"></button></div>
        <div class="wf-setting-row"><span>Agent Father Edits</span>
          <select id="wf-set-apply"><option value="direct" ${s.apply_mode === 'direct' ? 'selected' : ''}>Direct + Undo</option><option value="proposal" ${s.apply_mode === 'proposal' ? 'selected' : ''}>Approval Card</option></select>
        </div>
      `;
    }

    el.innerHTML = `
      <div class="wf-drawer-head">
        <span class="wf-drawer-title">${esc(titles[drawerTab] ?? 'Panel')}</span>
        <button type="button" class="wf-nt-btn" id="wf-drawer-close" title="Close drawer">×</button>
      </div>
      ${showSearch ? `<div class="wf-drawer-search"><input type="search" id="wf-drawer-search" placeholder="Search…" value="${esc(drawerSearch)}"></div>` : ''}
      ${catsHtml}
      <div class="wf-drawer-body">${bodyHtml}</div>
    `;

    el.querySelector('#wf-drawer-close')?.addEventListener('click', () => { drawerTab = null; renderRail(); renderDrawer(); });
    el.querySelector<HTMLInputElement>('#wf-drawer-search')?.addEventListener('input', (e) => {
      drawerSearch = (e.target as HTMLInputElement).value;
      const pos = (e.target as HTMLInputElement).selectionStart ?? drawerSearch.length;
      renderDrawer();
      const ni = el.querySelector<HTMLInputElement>('#wf-drawer-search');
      if (ni) { ni.focus(); ni.setSelectionRange(pos, pos); }
    });
    el.querySelectorAll<HTMLElement>('[data-wf-cat]').forEach((b) => {
      b.addEventListener('click', () => { drawerCat = b.dataset.wfCat!; renderDrawer(); });
    });
    el.querySelectorAll<HTMLElement>('[data-wf-spawn-type]').forEach((c) => {
      c.addEventListener('click', () => addNode(c.dataset.wfSpawnType!));
      c.addEventListener('dragstart', (ev) => ev.dataTransfer?.setData('application/x-wf-type', c.dataset.wfSpawnType!));
    });
    el.querySelectorAll<HTMLElement>('[data-wf-spawn-agent]').forEach((c) => {
      const aid = c.dataset.wfSpawnAgent!;
      const ag = catalog?.agents.find((x) => x.id === aid);
      c.addEventListener('click', () => {
        if (ag) addNode('agent', undefined, undefined, {agent_id: ag.id, agent_name: ag.name, runtime: ag.runtime, model: ag.model}, ag.name);
      });
      c.addEventListener('dragstart', (ev) => ev.dataTransfer?.setData('application/x-wf-agent', aid));
    });
    el.querySelectorAll<HTMLElement>('[data-wf-spawn-circle]').forEach((c) => {
      c.addEventListener('click', () => addNode('knowledge_circle', undefined, undefined, {circle_id: c.dataset.wfSpawnCircle!, circle_name: c.dataset.wfCircleName!}, c.dataset.wfCircleName!));
    });
    el.querySelectorAll<HTMLElement>('[data-wf-spawn-doc]').forEach((c) => {
      c.addEventListener('click', () => addNode('knowledge_doc', undefined, undefined, {doc_id: c.dataset.wfSpawnDoc!, title: c.dataset.wfDocTitle!, chars: Number(c.dataset.wfDocChars || 0)}, c.dataset.wfDocTitle!));
    });
    el.querySelectorAll<HTMLElement>('[data-wf-spawn-ft]').forEach((c) => {
      c.addEventListener('click', () => addNode('fine_tune_corpus', undefined, undefined, {run_id: c.dataset.wfSpawnFt!, agent_id: c.dataset.wfFtAgent!}, 'Fine-Tune Corpus'));
    });
    el.querySelectorAll<HTMLElement>('[data-wf-spawn-model]').forEach((c) => {
      c.addEventListener('click', () => addNode('model_provider', undefined, undefined, {model: c.dataset.wfSpawnModel!, provider: c.dataset.wfModelProv!}, c.dataset.wfModelLbl!));
    });
    el.querySelectorAll<HTMLElement>('[data-wf-tpl]').forEach((c) => {
      c.addEventListener('click', () => void createFromTemplate(c.dataset.wfTpl!));
    });
    el.querySelectorAll<HTMLElement>('[data-wf-open]').forEach((r) => {
      r.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('[data-wf-dup], [data-wf-del]')) return;
        void openWorkflowById(r.dataset.wfOpen!);
      });
    });
    el.querySelectorAll<HTMLElement>('[data-wf-dup]').forEach((b) => {
      b.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        try {
          const dup = await host().api<WfRecord>(`/workflows/${encodeURIComponent(b.dataset.wfDup!)}/duplicate`, {method: 'POST'});
          await loadWorkflowList();
          renderDrawer();
          host().showToast(`Duplicated "${dup.name}"`);
        } catch (err) { host().showToast((err as Error).message); }
      });
    });
    el.querySelectorAll<HTMLElement>('[data-wf-del]').forEach((b) => {
      b.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const wid = b.dataset.wfDel!;
        if (confirmDeleteWfId !== wid) {
          confirmDeleteWfId = wid;
          renderDrawer();
          window.setTimeout(() => {
            if (confirmDeleteWfId === wid) { confirmDeleteWfId = null; renderDrawer(); }
          }, 3000);
          return;
        }
        confirmDeleteWfId = null;
        try {
          await host().api(`/workflows/${encodeURIComponent(wid)}`, {method: 'DELETE'});
          tabs = tabs.filter((t) => t.workflowId !== wid);
          if (!tabs.length) {
            const nt = makeBlankTab('Session 1');
            tabs = [nt];
            activeTabId = nt.tabId;
          } else if (!tabs.some((t) => t.tabId === activeTabId)) {
            activeTabId = tabs[0].tabId;
          }
          await loadWorkflowList();
          renderAll();
          host().showToast('Session deleted');
        } catch (err) { host().showToast((err as Error).message); }
      });
    });
    el.querySelectorAll<HTMLElement>('[data-wf-nav]').forEach((b) => {
      b.addEventListener('click', () => host().navigate(b.dataset.wfNav!));
    });
    el.querySelector('[data-wf-action="add-group"]')?.addEventListener('click', () => wrapSelectionInGroup());
    el.querySelector('[data-wf-action="new-blank"]')?.addEventListener('click', () => {
      void createRealSession(undefined, true);
    });
    el.querySelector('[data-wf-action="import-json"]')?.addEventListener('click', () => importJsonDialog());
    el.querySelector<HTMLSelectElement>('#wf-set-edge')?.addEventListener('change', (e) => {
      activeTab().graph.settings.edge_style = (e.target as HTMLSelectElement).value as WfSettings['edge_style'];
      markDirty(activeTab()); renderEdges();
    });
    el.querySelector('#wf-set-snap')?.addEventListener('click', () => {
      activeTab().graph.settings.snap_to_grid = !activeTab().graph.settings.snap_to_grid;
      markDirty(activeTab()); renderDrawer();
    });
    el.querySelector('#wf-set-auto')?.addEventListener('click', () => {
      activeTab().graph.settings.auto_save = !activeTab().graph.settings.auto_save;
      markDirty(activeTab()); renderDrawer();
    });
    el.querySelector<HTMLSelectElement>('#wf-set-apply')?.addEventListener('change', (e) => {
      activeTab().graph.settings.apply_mode = (e.target as HTMLSelectElement).value as WfSettings['apply_mode'];
      markDirty(activeTab());
    });
  }

  function renderTopLeft(): void { /* removed per clean toolbar layout */ }
  function renderRunBar(): void { renderTopbar(); }
  function renderHud(): void { /* removed per clean canvas layout */ }

  function renderBottomRight(): void {
    const el = root.querySelector<HTMLElement>('#wf-bottom-right');
    if (!el) return;
    const vp = activeTab().graph.viewport;
    const pct = Math.round(vp.zoom * 100);
    el.innerHTML = `
      ${minimapOpen ? `
        <div class="wf-minimap">
          <div class="wf-minimap-head">
            <button type="button" id="wf-mm-fit" title="Fit all nodes">${ICONS.fit}</button>
            <button type="button" id="wf-mm-close" title="Hide minimap">×</button>
          </div>
          <canvas class="wf-minimap-canvas" id="wf-mm-canvas" width="210" height="132"></canvas>
        </div>
      ` : ''}
      <div class="wf-zoom-bar" style="position:relative">
        <button type="button" class="wf-zoom-btn ${toolMode === 'select' ? 'is-active' : ''}" id="wf-tool-sel" title="Select tool (V)">${ICONS.cursor}</button>
        <button type="button" class="wf-zoom-btn ${toolMode === 'hand' ? 'is-active' : ''}" id="wf-tool-hand" title="Hand / Pan tool (H)">${ICONS.hand}</button>
        <button type="button" class="wf-zoom-btn" id="wf-zoom-fit" title="Fit view (F)">${ICONS.fit}</button>
        <button type="button" class="wf-zoom-btn" id="wf-zoom-pct" title="Zoom level">${pct}%</button>
        ${openPopover === 'zoom' ? `
          <div class="wf-pop-menu" style="bottom:36px;right:48px;min-width:110px">
            ${[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => `<button type="button" class="wf-pop-item" data-wf-zoom="${z}">${Math.round(z * 100)}%</button>`).join('')}
          </div>
        ` : ''}
        <button type="button" class="wf-zoom-btn ${minimapOpen ? 'is-active' : ''}" id="wf-mm-toggle" title="Toggle minimap">${ICONS.map}</button>
        <button type="button" class="wf-zoom-btn" id="wf-wire-toggle" title="Switch wire style">${ICONS.bypass}</button>
      </div>
    `;
    el.querySelector('#wf-mm-close')?.addEventListener('click', () => { minimapOpen = false; renderBottomRight(); });
    el.querySelector('#wf-mm-fit')?.addEventListener('click', () => fitToView());
    el.querySelector('#wf-tool-sel')?.addEventListener('click', () => { toolMode = 'select'; renderBottomRight(); updateStageClass(); });
    el.querySelector('#wf-tool-hand')?.addEventListener('click', () => { toolMode = 'hand'; renderBottomRight(); updateStageClass(); });
    el.querySelector('#wf-zoom-fit')?.addEventListener('click', () => fitToView());
    el.querySelector('#wf-zoom-pct')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openPopover = openPopover === 'zoom' ? null : 'zoom';
      renderBottomRight();
    });
    el.querySelectorAll<HTMLElement>('[data-wf-zoom]').forEach((b) => {
      b.addEventListener('click', () => {
        activeTab().graph.viewport.zoom = Number(b.dataset.wfZoom);
        openPopover = null;
        applyViewportTransform(); renderBottomRight(); drawMinimap();
      });
    });
    el.querySelector('#wf-mm-toggle')?.addEventListener('click', () => { minimapOpen = !minimapOpen; renderBottomRight(); drawMinimap(); });
    el.querySelector('#wf-wire-toggle')?.addEventListener('click', () => {
      const order: WfSettings['edge_style'][] = ['bezier', 'smoothstep', 'straight'];
      const cur = activeTab().graph.settings.edge_style;
      activeTab().graph.settings.edge_style = order[(order.indexOf(cur) + 1) % order.length];
      markDirty(activeTab()); renderEdges();
      host().showToast(`Wire style: ${activeTab().graph.settings.edge_style}`);
    });
    const mm = el.querySelector<HTMLCanvasElement>('#wf-mm-canvas');
    mm?.addEventListener('pointerdown', (ev) => {
      drag = {kind: 'minimap'};
      jumpFromMinimap(ev, mm);
    });
    drawMinimap();
  }

  function updateZoomButton(): void {
    const b = root.querySelector<HTMLElement>('#wf-zoom-pct');
    if (b) b.textContent = `${Math.round(activeTab().graph.viewport.zoom * 100)}%`;
  }

  function updateStageClass(): void {
    const st = root.querySelector<HTMLElement>('#wf-canvas-stage');
    if (!st) return;
    st.classList.toggle('is-hand', toolMode === 'hand' || spaceDown);
    st.classList.toggle('is-panning', drag?.kind === 'pan');
    st.classList.toggle('is-connecting', drag?.kind === 'wire');
  }

  function renderAltView(): void {
    const esc = host().esc;
    const el = root.querySelector<HTMLElement>('#wf-alt-view');
    if (!el) return;
    if (graphMode === 'graph') { el.hidden = true; return; }
    el.hidden = false;
    if (graphMode === 'json') {
      el.innerHTML = `
        <div class="wf-alt-head">
          <span>Workflow JSON Schema ${jsonErr ? `<span style="color:#f87171;margin-inline-start:10px">${esc(jsonErr)}</span>` : ''}</span>
          <div style="display:flex;gap:6px">
            <button type="button" class="wf-top-btn" id="wf-json-copy">Copy</button>
            <button type="button" class="wf-top-btn save-accent" id="wf-json-apply">Apply JSON</button>
            <button type="button" class="wf-top-btn" id="wf-alt-close">Back to Graph</button>
          </div>
        </div>
        <textarea class="wf-json-editor" id="wf-json-ta" spellcheck="false">${esc(jsonDraft)}</textarea>
      `;
      el.querySelector<HTMLTextAreaElement>('#wf-json-ta')?.addEventListener('input', (e) => { jsonDraft = (e.target as HTMLTextAreaElement).value; });
      el.querySelector('#wf-json-copy')?.addEventListener('click', () => {
        void navigator.clipboard?.writeText(jsonDraft);
        host().showToast('Copied workflow JSON');
      });
      el.querySelector('#wf-json-apply')?.addEventListener('click', () => {
        try {
          const parsed = JSON.parse(jsonDraft) as Partial<WfGraph>;
          if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) throw new Error('JSON must contain nodes[] and edges[].');
          const tab = activeTab();
          pushUndo(tab);
          tab.graph = {...defaultGraph(), ...parsed, viewport: parsed.viewport ?? tab.graph.viewport, settings: {...defaultGraph().settings, ...(parsed.settings ?? {})}};
          markDirty(tab);
          graphMode = 'graph';
          renderAll();
          fitToView();
        } catch (err) {
          jsonErr = (err as Error).message;
          renderAltView();
        }
      });
      el.querySelector('#wf-alt-close')?.addEventListener('click', () => { graphMode = 'graph'; renderTopLeft(); renderAltView(); });
    } else {
      el.innerHTML = `
        <div class="wf-alt-head">
          <span>Execution History (${runHistory.length})</span>
          <button type="button" class="wf-top-btn" id="wf-alt-close">Back to Graph</button>
        </div>
        <div class="wf-runs-list">
          ${runHistory.length ? runHistory.map((r) => `
            <div class="wf-run-card">
              <div class="wf-run-card-top">
                <span>${esc(r.mode)} · <span class="wf-chip ${r.status === 'completed' ? 'ok' : r.status === 'failed' ? 'bad' : 'warn'}">${esc(r.status)}</span></span>
                <span class="wf-chip">${r.duration_ms ?? 0} ms</span>
              </div>
              ${r.error ? `<div style="color:#fca5a5;font-size:11.5px">${esc(r.error)}</div>` : ''}
              <div class="wf-lib-desc">${Object.entries(r.node_states ?? {}).map(([nid, ns]) => `<code>${esc(nid)}</code>: ${esc(ns.status)} (${ns.duration_ms ?? 0}ms)`).join(' · ')}</div>
            </div>
          `).join('') : '<div class="wf-lib-desc">No runs yet. Click Run or Dry Run to execute this workflow!</div>'}
        </div>
      `;
      el.querySelector('#wf-alt-close')?.addEventListener('click', () => { graphMode = 'graph'; renderTopLeft(); renderAltView(); });
    }
  }

  function renderAfDock(): void {
    const esc = host().esc;
    const el = root.querySelector<HTMLElement>('#wf-af-dock');
    if (!el) return;
    if (!afDockOpen) { el.innerHTML = ''; return; }

    const matches = slashOpen && afInputText.startsWith('/')
      ? SLASH_COMMANDS.filter((c) => c.cmd.startsWith(afInputText.toLowerCase()))
      : [];
    const selectedArr = Array.from(selectedNodes);
    const placeholder = selectedArr.length === 1
      ? `Ask Agent Father about "${activeTab().graph.nodes.find((n) => n.id === selectedArr[0])?.title ?? 'selected node'}" or type / for commands…`
      : 'Assign a task to Agent Father or type / for commands…';

    const pendingProps = afTray?.chat?.proposals?.filter((p) => p.status === 'pending') ?? [];
    const pendingQ = afTray?.chat?.pending_question;

    el.innerHTML = `
      ${afTray ? `
        <div class="wf-af-tray">
          <div class="wf-af-tray-head">
            <span>${ICONS.spark} ${esc(afTray.title)}</span>
            <div style="display:flex;gap:4px;align-items:center">
              ${afTray.undoAvailable ? '<button type="button" class="wf-top-btn" id="wf-af-undo">Undo</button>' : ''}
              <button type="button" class="wf-nt-btn" id="wf-af-tray-close" title="Close">×</button>
            </div>
          </div>
          <div class="wf-af-tray-body" dir="auto">${renderMdSafe(afTray.body)}</div>
          ${pendingQ ? pendingQ.questions.map((q) => `
            <div style="border-top:1px solid rgba(255,255,255,0.08);padding-top:6px">
              <div style="font-size:12px;font-weight:600;margin-bottom:4px" dir="auto">${esc(q.question)}</div>
              <div class="wf-af-tray-actions">
                ${q.options.map((o) => `<button type="button" class="wf-top-btn" data-wf-af-pick="${esc(o.label)}">${o.recommended ? '★ ' : ''}${esc(o.label)}</button>`).join('')}
              </div>
            </div>
          `).join('') : ''}
          ${pendingProps.map((p) => `
            <div class="wf-run-card" style="padding:8px 10px">
              <div class="wf-run-card-top"><span>${esc(p.title)}</span><span class="wf-chip blue">${esc(p.action_type)}</span></div>
              <div class="wf-lib-desc">${esc(p.summary)}</div>
              <div class="wf-af-tray-actions">
                <button type="button" class="wf-top-btn save-accent" data-wf-prop-apply="${esc(p.id)}">Approve &amp; Apply</button>
                <button type="button" class="wf-top-btn" data-wf-prop-reject="${esc(p.id)}">Dismiss</button>
              </div>
            </div>
          `).join('')}
        </div>
      ` : ''}
      ${matches.length ? `
        <div class="wf-af-slash">
          ${matches.map((c, i) => `
            <button type="button" class="wf-af-slash-item ${i === slashIdx ? 'is-active' : ''}" data-wf-slash="${esc(c.cmd)}">
              <code>${esc(c.cmd)}</code><span>${esc(c.desc)}</span>
            </button>
          `).join('')}
        </div>
      ` : ''}
      <form class="wf-af-composer" id="wf-af-form">
        <textarea class="wf-af-textarea" id="wf-af-input" rows="1" dir="auto" placeholder="${esc(placeholder)}" ${afBusy ? 'disabled' : ''}>${esc(afInputText)}</textarea>
        <div class="wf-af-bar">
          <div class="wf-af-left"></div>
          <div class="wf-af-right">
            <button type="button" class="wf-af-mic ${voiceActive ? 'is-rec' : ''}" id="wf-af-mic" title="Voice input">${ICONS.mic}</button>
            <button type="submit" class="wf-af-send ${afInputText.trim() && !afBusy ? 'is-ready' : ''}" id="wf-af-send" ${afBusy ? 'disabled' : ''} aria-label="Send command">${ICONS.up}</button>
          </div>
        </div>
      </form>
    `;

    el.querySelector('#wf-af-undo')?.addEventListener('click', () => { undo(); afTray = null; renderAfDock(); });
    el.querySelector('#wf-af-tray-close')?.addEventListener('click', () => { afTray = null; renderAfDock(); });
    el.querySelectorAll<HTMLElement>('[data-wf-af-pick]').forEach((b) => {
      b.addEventListener('click', () => void sendAfCommand(b.dataset.wfAfPick!));
    });
    el.querySelectorAll<HTMLElement>('[data-wf-prop-apply]').forEach((b) => {
      b.addEventListener('click', async () => {
        await host().applyProposal(b.dataset.wfPropApply!);
        if (activeTab().workflowId) await openWorkflowById(activeTab().workflowId!);
        afTray = null; renderAfDock();
      });
    });
    el.querySelectorAll<HTMLElement>('[data-wf-prop-reject]').forEach((b) => {
      b.addEventListener('click', async () => {
        await host().rejectProposal(b.dataset.wfPropReject!);
        afTray = null; renderAfDock();
      });
    });
    el.querySelector('#wf-af-mic')?.addEventListener('click', () => void toggleVoice());

    const inp = el.querySelector<HTMLTextAreaElement>('#wf-af-input');
    const sendBtn = el.querySelector<HTMLButtonElement>('#wf-af-send');
    inp?.addEventListener('input', () => {
      afInputText = inp.value;
      const shouldSlash = afInputText.startsWith('/') && !afInputText.includes(' ') && !afInputText.includes('\n');
      if (shouldSlash !== slashOpen) { slashOpen = shouldSlash; slashIdx = 0; renderAfDock(); root.querySelector<HTMLTextAreaElement>('#wf-af-input')?.focus(); return; }
      sendBtn?.classList.toggle('is-ready', Boolean(afInputText.trim()) && !afBusy);
      inp.style.height = 'auto';
      inp.style.height = `${Math.min(110, inp.scrollHeight)}px`;
    });
    inp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (slashOpen && matches.length) {
          const picked = matches[slashIdx] ?? matches[0];
          if (picked.local) void sendAfCommand(picked.cmd);
          else { afInputText = picked.fill; slashOpen = false; renderAfDock(); root.querySelector<HTMLTextAreaElement>('#wf-af-input')?.focus(); }
          return;
        }
        void sendAfCommand(afInputText);
      }
    });
    el.querySelectorAll<HTMLElement>('[data-wf-slash]').forEach((b) => {
      b.addEventListener('click', () => {
        const picked = SLASH_COMMANDS.find((c) => c.cmd === b.dataset.wfSlash);
        if (!picked) return;
        if (picked.local) void sendAfCommand(picked.cmd);
        else { afInputText = picked.fill; slashOpen = false; renderAfDock(); root.querySelector<HTMLTextAreaElement>('#wf-af-input')?.focus(); }
      });
    });
    el.querySelector('#wf-af-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      void sendAfCommand(afInputText);
    });
  }

  function renderInspector(): void {
    const esc = host().esc;
    const el = root.querySelector<HTMLElement>('#wf-inspector');
    if (!el) return;
    if (!inspectorOpen) { el.hidden = true; return; }
    el.hidden = false;
    const tab = activeTab();
    const selNode = selectedNodes.size === 1 ? tab.graph.nodes.find((n) => selectedNodes.has(n.id)) : null;

    if (!selNode) {
      el.innerHTML = `
        <div class="wf-drawer-head"><span class="wf-drawer-title">Workflow Inspector</span><button type="button" class="wf-nt-btn" id="wf-insp-close">×</button></div>
        <div class="wf-inspector-body">
          <label class="wf-insp-field">Name<input type="text" id="wf-insp-name" dir="auto" value="${esc(tab.name)}"></label>
          <label class="wf-insp-field">Description<textarea id="wf-insp-desc" dir="auto">${esc(tab.description)}</textarea></label>
          <div class="wf-setting-row"><span>Nodes</span><b>${tab.graph.nodes.length}</b></div>
          <div class="wf-setting-row"><span>Wires</span><b>${tab.graph.edges.length}</b></div>
          <div class="wf-setting-row"><span>Groups</span><b>${tab.graph.groups.length}</b></div>
          <button type="button" class="wf-node-cta" id="wf-insp-sync-all">Sync All Knowledge Endpoints</button>
          <button type="button" class="wf-top-btn" id="wf-insp-export">Export JSON</button>
        </div>
      `;
      el.querySelector('#wf-insp-close')?.addEventListener('click', () => { inspectorOpen = false; renderInspector(); });
      el.querySelector<HTMLInputElement>('#wf-insp-name')?.addEventListener('change', (e) => {
        tab.name = (e.target as HTMLInputElement).value.trim() || 'Untitled Workflow';
        markDirty(tab);
      });
      el.querySelector<HTMLTextAreaElement>('#wf-insp-desc')?.addEventListener('change', (e) => {
        tab.description = (e.target as HTMLTextAreaElement).value;
        markDirty(tab);
      });
      el.querySelector('#wf-insp-sync-all')?.addEventListener('click', () => void syncKnowledgeEndpoints());
      el.querySelector('#wf-insp-export')?.addEventListener('click', () => exportJson());
      return;
    }

    const rState = tab.runStates[selNode.id];
    el.innerHTML = `
      <div class="wf-drawer-head"><span class="wf-drawer-title">Node Inspector</span><button type="button" class="wf-nt-btn" id="wf-insp-close">×</button></div>
      <div class="wf-inspector-body">
        <label class="wf-insp-field">Title<input type="text" id="wf-ni-title" dir="auto" value="${esc(selNode.title)}"></label>
        <div class="wf-setting-row"><span>Type</span><code>${esc(selNode.type)}</code></div>
        <div class="wf-setting-row"><span>ID</span><code>${esc(selNode.id)}</code></div>
        <div class="wf-setting-row"><span>Position</span><span>${Math.round(selNode.x)}, ${Math.round(selNode.y)}</span></div>
        <label class="wf-insp-field">Width (px)<input type="number" id="wf-ni-width" min="200" max="580" value="${selNode.width}"></label>
        ${rState ? `
          <div class="wf-drawer-section">Last Execution</div>
          <div class="wf-setting-row"><span>Status</span><span class="wf-chip ${rState.status === 'completed' ? 'ok' : rState.status === 'failed' ? 'bad' : 'blue'}">${esc(rState.status)}</span></div>
          ${rState.error ? `<div style="color:#fca5a5;font-size:11.5px">${esc(rState.error)}</div>` : ''}
          ${rState.output ? `<div class="wf-preview-box" dir="auto">${esc(rState.output)}</div>` : ''}
        ` : ''}
        <div style="display:flex;gap:6px">
          <button type="button" class="wf-node-cta" style="flex:1" id="wf-ni-ask">Ask Agent Father</button>
          <button type="button" class="wf-top-btn" id="wf-ni-run">Run Here</button>
        </div>
      </div>
    `;
    el.querySelector('#wf-insp-close')?.addEventListener('click', () => { inspectorOpen = false; renderInspector(); });
    el.querySelector<HTMLInputElement>('#wf-ni-title')?.addEventListener('change', (e) => {
      pushUndo(tab);
      selNode.title = (e.target as HTMLInputElement).value.trim() || selNode.title;
      markDirty(tab); renderCanvas();
    });
    el.querySelector<HTMLInputElement>('#wf-ni-width')?.addEventListener('change', (e) => {
      selNode.width = Math.max(200, Math.min(580, Number((e.target as HTMLInputElement).value) || selNode.width));
      markDirty(tab); renderCanvas();
    });
    el.querySelector('#wf-ni-ask')?.addEventListener('click', () => focusAgentFatherOnNode(selNode));
    el.querySelector('#wf-ni-run')?.addEventListener('click', () => void runWorkflow('from_node', selNode.id));
  }

  function focusAgentFatherOnNode(node: WfNode): void {
    afDockOpen = true;
    selectedNodes = new Set([node.id]);
    afInputText = `Update node "${node.title}" (${node.id}): `;
    renderTopbar(); renderAfDock();
    const inp = root.querySelector<HTMLTextAreaElement>('#wf-af-input');
    inp?.focus();
    inp?.setSelectionRange(inp.value.length, inp.value.length);
  }

  // ---------------------------------------------------------------- Canvas, Nodes, Groups & SVG Wires
  function applyViewportTransform(): void {
    const vp = activeTab().graph.viewport;
    const world = root.querySelector<HTMLElement>('#wf-world');
    const stage = root.querySelector<HTMLElement>('#wf-canvas-stage');
    if (world) world.style.transform = `translate3d(${vp.x}px, ${vp.y}px, 0) scale(${vp.zoom})`;
    if (stage) {
      const major = 120 * vp.zoom;
      const minor = 24 * vp.zoom;
      stage.style.backgroundSize = `${major}px ${major}px, ${major}px ${major}px, ${minor}px ${minor}px, ${minor}px ${minor}px`;
      stage.style.backgroundPosition = `${vp.x}px ${vp.y}px`;
    }
  }

  function renderCanvas(): void {
    if (!mounted) return;
    applyViewportTransform();
    renderGroups();
    renderNodes();
    // Wait a tick for exact DOM port coordinates before stroking wires.
    window.requestAnimationFrame(() => { renderEdges(); drawMinimap(); renderHud(); });
  }

  function renderGroups(): void {
    const esc = host().esc;
    const layer = root.querySelector<HTMLElement>('#wf-groups-layer');
    if (!layer) return;
    const g = activeTab().graph;
    layer.innerHTML = g.groups.map((gr) => `
      <div class="wf-group c-${esc(gr.color)} ${gr.bypassed ? 'is-bypassed' : ''}" data-wf-group="${esc(gr.id)}" style="left:${gr.x}px;top:${gr.y}px;width:${gr.width}px;height:${gr.height}px">
        <div class="wf-group-head" data-wf-group-drag="${esc(gr.id)}">
          <span class="wf-group-title" dir="auto">${esc(gr.title)}${gr.bypassed ? ' (bypassed)' : ''}</span>
          <div class="wf-group-actions">
            <button type="button" class="wf-group-btn" data-wf-group-bypass="${esc(gr.id)}" title="Toggle bypass (Ctrl+B)">⤸</button>
            <button type="button" class="wf-group-btn" data-wf-group-del="${esc(gr.id)}" title="Remove group frame">×</button>
          </div>
        </div>
        <div class="wf-group-resize" data-wf-group-resize="${esc(gr.id)}"></div>
      </div>
    `).join('');

    layer.querySelectorAll<HTMLElement>('[data-wf-group-drag]').forEach((head) => {
      head.addEventListener('pointerdown', (ev) => {
        if ((ev.target as HTMLElement).closest('button')) return;
        ev.stopPropagation();
        const gid = head.dataset.wfGroupDrag!;
        const gr = g.groups.find((x) => x.id === gid);
        if (!gr) return;
        selectedGroupId = gid; selectedNodes.clear(); selectedEdgeId = null;
        const childOrig = g.nodes.filter((n) => nodeInGroup(n, gr)).map((n) => ({id: n.id, x: n.x, y: n.y}));
        drag = {kind: 'group', id: gid, startX: ev.clientX, startY: ev.clientY, origX: gr.x, origY: gr.y, childOrig, pushed: false};
      });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-group-resize]').forEach((h) => {
      h.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        const gid = h.dataset.wfGroupResize!;
        const gr = g.groups.find((x) => x.id === gid);
        if (!gr) return;
        drag = {kind: 'group-resize', id: gid, startX: ev.clientX, startY: ev.clientY, origW: gr.width, origH: gr.height, pushed: false};
      });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-group-bypass]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const gr = g.groups.find((x) => x.id === b.dataset.wfGroupBypass);
        if (!gr) return;
        pushUndo(activeTab()); gr.bypassed = !gr.bypassed; markDirty(activeTab()); renderCanvas();
      });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-group-del]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        pushUndo(activeTab());
        g.groups = g.groups.filter((x) => x.id !== b.dataset.wfGroupDel);
        markDirty(activeTab()); renderCanvas();
      });
    });
  }

  function renderNodeMetaPill(n: WfNode, tab: WfTab): string {
    const esc = host().esc;
    const rs = tab.runStates[n.id];
    if (nodeIsBypassed(n, tab.graph)) return '<div class="wf-node-meta-pill">Bypassed</div>';
    if (rs?.status === 'running') return '<div class="wf-node-meta-pill cyan">Running…</div>';
    if (rs?.status === 'failed') return '<div class="wf-node-meta-pill err">Failed</div>';
    if (rs?.status === 'completed' && rs.duration_ms !== undefined) return `<div class="wf-node-meta-pill ok">${rs.duration_ms} ms</div>`;
    if (n.type === 'agent') {
      const ag = catalog?.agents.find((a) => a.id === String(n.config.agent_id ?? ''));
      if (!ag) return '<div class="wf-node-meta-pill warn">Unbound agent</div>';
      return `<div class="wf-node-meta-pill ${ag.state === 'active' ? 'ok' : 'warn'}">${esc(ag.state)} · ${esc(ag.runtime)}</div>`;
    }
    if (n.type === 'knowledge_endpoint') {
      const count = tab.graph.edges.filter((e) => e.source === n.id || e.target === n.id).length;
      const synced = Boolean(n.config.last_synced_at);
      return `<div class="wf-node-meta-pill ${synced ? 'cyan' : 'warn'}">${count} link(s) · ${synced ? 'Synced' : 'Pending sync'}</div>`;
    }
    return '';
  }

  function renderNodeBody(n: WfNode): string {
    const esc = host().esc;
    const c = n.config;
    const advOpen = openAdvNodes.has(n.id);

    if (n.type === 'agent') {
      const boundAgent = catalog?.agents.find((a) => a.id === String(c.agent_id ?? ''));
      const agOpts = (catalog?.agents ?? []).map((a) => `<option value="${esc(a.id)}" ${c.agent_id === a.id ? 'selected' : ''}>${esc(a.name)} (${esc(a.state)})</option>`).join('');
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">agent</span><select data-wf-cfg="agent_id"><option value="">${(catalog?.agents ?? []).length ? 'Select agent…' : 'No agents yet'}</option>${agOpts}</select></div>
        ${boundAgent ? `<div class="wf-field-row"><span class="wf-field-lbl">runtime</span><span>${esc(boundAgent.runtime)} · ${esc(boundAgent.model)}</span></div>` : ''}
        <textarea class="wf-textarea" data-wf-cfg="prompt_template" dir="auto" placeholder="Task template ({{input}})">${esc(String(c.prompt_template ?? '{{input}}'))}</textarea>
        <div class="wf-field-row"><span class="wf-field-lbl">company context</span><button type="button" class="wf-mini-tog ${c.include_company ? 'is-on' : ''}" data-wf-tog="include_company"></button></div>
        <div class="wf-field-row"><span class="wf-field-lbl">shared memory</span><button type="button" class="wf-mini-tog ${c.use_shared_memory ? 'is-on' : ''}" data-wf-tog="use_shared_memory"></button></div>
        <button type="button" class="wf-adv-toggle" data-wf-adv="${esc(n.id)}">${advOpen ? 'Hide advanced inputs ▴' : 'Show advanced inputs ▾'}</button>
        ${advOpen ? `
          <div class="wf-adv-body">
            <div class="wf-field-row"><span class="wf-field-lbl">style</span><select data-wf-cfg="response_style"><option value="balanced" ${c.response_style === 'balanced' ? 'selected' : ''}>balanced</option><option value="concise" ${c.response_style === 'concise' ? 'selected' : ''}>concise</option><option value="detailed" ${c.response_style === 'detailed' ? 'selected' : ''}>detailed</option></select></div>
            <div class="wf-field-row"><span class="wf-field-lbl">session</span><input type="text" data-wf-cfg="session_prefix" value="${esc(String(c.session_prefix ?? 'wf'))}"></div>
            <button type="button" class="wf-node-cta" data-wf-nav="#agents">Open in Agents →</button>
          </div>
        ` : ''}
      `;
    }

    if (n.type === 'knowledge_endpoint') {
      const syncing = syncingEndpoints.has(n.id) || syncingEndpoints.has('__all__');
      const colorOpts = ['violet', 'blue', 'teal', 'green', 'amber', 'rose'].map((col) => `<option value="${col}" ${c.circle_color === col ? 'selected' : ''}>${col}</option>`).join('');
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">circle</span><input type="text" dir="auto" data-wf-cfg="endpoint_name" value="${esc(String(c.endpoint_name ?? 'Shared Knowledge Hub'))}"></div>
        <div class="wf-field-row"><span class="wf-field-lbl">color</span><select data-wf-cfg="circle_color">${colorOpts}</select></div>
        <div class="wf-field-row"><span class="wf-field-lbl">pool member files</span><button type="button" class="wf-mini-tog ${c.pool ? 'is-on' : ''}" data-wf-tog="pool"></button></div>
        <div class="wf-field-row"><span class="wf-field-lbl">live shared memory</span><button type="button" class="wf-mini-tog ${c.memory ? 'is-on' : ''}" data-wf-tog="memory"></button></div>
        <div class="wf-field-row"><span class="wf-field-lbl">sync mode</span><select data-wf-cfg="sync_mode"><option value="live_memory" ${c.sync_mode === 'live_memory' ? 'selected' : ''}>Live push</option><option value="full_redeploy" ${c.sync_mode === 'full_redeploy' ? 'selected' : ''}>Full redeploy</option></select></div>
        <button type="button" class="wf-node-cta" data-wf-sync-ep="${esc(n.id)}" ${syncing ? 'disabled' : ''}>${syncing ? 'Syncing Circle…' : 'Sync Endpoint'}</button>
        <button type="button" class="wf-adv-toggle" data-wf-adv="${esc(n.id)}">${advOpen ? 'Hide options ▴' : 'Show advanced inputs ▾'}</button>
        ${advOpen ? `
          <div class="wf-adv-body">
            <div class="wf-field-row"><span class="wf-field-lbl">personal memory</span><button type="button" class="wf-mini-tog ${c.memory_personal ? 'is-on' : ''}" data-wf-tog="memory_personal"></button></div>
            <button type="button" class="wf-node-cta" data-wf-nav="#knowledge">Open Knowledge Circles →</button>
          </div>
        ` : ''}
      `;
    }

    if (n.type === 'output_preview') {
      const out = String(c.last_output ?? activeTab().latestRun?.outputs?.[n.id] ?? '');
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">filename_prefix</span><input type="text" data-wf-cfg="filename_prefix" value="${esc(String(c.filename_prefix ?? 'workflow/output'))}"></div>
        <div class="wf-preview-box ${out ? '' : 'is-empty'}" dir="auto">${out ? renderMdSafe(out) : 'Output appears here after Run'}</div>
        <div class="wf-preview-foot">
          <span>${out ? `${out.length.toLocaleString()} chars` : 'Idle'}</span>
          <span style="display:flex;gap:4px">
            <button type="button" class="wf-nt-btn" data-wf-copy-out="${esc(n.id)}" title="Copy output">${ICONS.copy}</button>
            <button type="button" class="wf-nt-btn" data-wf-dl-out="${esc(n.id)}" title="Download output">${ICONS.download}</button>
          </span>
        </div>
      `;
    }

    if (n.type === 'markdown_note') {
      const isEditing = editingNoteId === n.id;
      if (isEditing) {
        return `<textarea class="wf-textarea" style="min-height:140px" data-wf-cfg="markdown" dir="auto" id="wf-note-ed-${esc(n.id)}">${esc(String(c.markdown ?? ''))}</textarea><button type="button" class="wf-node-cta" data-wf-note-done="${esc(n.id)}">Done</button>`;
      }
      return `<div class="wf-note-render" dir="auto" data-wf-note-edit="${esc(n.id)}" title="Double-click to edit">${renderMdSafe(String(c.markdown ?? ''))}</div>`;
    }

    if (n.type === 'trigger_manual') {
      return `<textarea class="wf-textarea" data-wf-cfg="text" dir="auto" placeholder="Type prompt input…">${esc(String(c.text ?? ''))}</textarea>`;
    }
    if (n.type === 'trigger_telegram' || n.type === 'trigger_whatsapp') {
      return `<textarea class="wf-textarea" data-wf-cfg="sample_message" dir="auto" placeholder="Sample incoming message…">${esc(String(c.sample_message ?? ''))}</textarea>`;
    }
    if (n.type === 'knowledge_doc') {
      const docOpts = (catalog?.docs ?? []).map((d) => `<option value="${esc(d.id)}" ${c.doc_id === d.id ? 'selected' : ''}>${esc(d.title)}</option>`).join('');
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">document</span><select data-wf-cfg="doc_id"><option value="">Inline note</option>${docOpts}</select></div>
        <textarea class="wf-textarea" data-wf-cfg="inline_text" dir="auto" placeholder="Optional inline knowledge text…">${esc(String(c.inline_text ?? ''))}</textarea>
      `;
    }
    if (n.type === 'knowledge_circle') {
      const opts = (catalog?.circles ?? []).map((ci) => `<option value="${esc(ci.id)}" ${c.circle_id === ci.id ? 'selected' : ''}>${esc(ci.name)}</option>`).join('');
      return `<div class="wf-field-row"><span class="wf-field-lbl">circle</span><select data-wf-cfg="circle_id"><option value="">Select circle…</option>${opts}</select></div>`;
    }
    if (n.type === 'shared_memory') {
      const opts = (catalog?.circles ?? []).map((ci) => `<option value="${esc(ci.id)}" ${c.circle_id === ci.id ? 'selected' : ''}>${esc(ci.name)}</option>`).join('');
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">circle</span><select data-wf-cfg="circle_id"><option value="">Select circle…</option>${opts}</select></div>
        <textarea class="wf-textarea" data-wf-cfg="fact" dir="auto" placeholder="Business fact to share live…">${esc(String(c.fact ?? ''))}</textarea>
        <div class="wf-field-row"><span class="wf-field-lbl">write on live run</span><button type="button" class="wf-mini-tog ${c.write_live ? 'is-on' : ''}" data-wf-tog="write_live"></button></div>
      `;
    }
    if (n.type === 'skill_attach') {
      const opts = (catalog?.skills ?? []).map((s) => `<option value="${esc(s.id)}" ${c.skill_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
      return `<div class="wf-field-row"><span class="wf-field-lbl">skill</span><select data-wf-cfg="skill_id">${opts}</select></div>
              <div class="wf-field-row"><span class="wf-field-lbl">enabled</span><button type="button" class="wf-mini-tog ${c.enabled ? 'is-on' : ''}" data-wf-tog="enabled"></button></div>`;
    }
    if (n.type === 'tool_config') {
      const opts = (catalog?.tools ?? []).map((t) => `<option value="${esc(t.id)}" ${c.tool_id === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
      return `<div class="wf-field-row"><span class="wf-field-lbl">tool</span><select data-wf-cfg="tool_id">${opts}</select></div>
              <div class="wf-field-row"><span class="wf-field-lbl">enabled</span><button type="button" class="wf-mini-tog ${c.enabled ? 'is-on' : ''}" data-wf-tog="enabled"></button></div>`;
    }
    if (n.type === 'feature_config') {
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">reasoning</span><button type="button" class="wf-mini-tog ${c.reasoning ? 'is-on' : ''}" data-wf-tog="reasoning"></button></div>
        <div class="wf-field-row"><span class="wf-field-lbl">auto_escalate</span><button type="button" class="wf-mini-tog ${c.auto_escalate ? 'is-on' : ''}" data-wf-tog="auto_escalate"></button></div>
        <div class="wf-field-row"><span class="wf-field-lbl">style</span><select data-wf-cfg="response_style"><option value="balanced" ${c.response_style === 'balanced' ? 'selected' : ''}>balanced</option><option value="concise" ${c.response_style === 'concise' ? 'selected' : ''}>concise</option><option value="detailed" ${c.response_style === 'detailed' ? 'selected' : ''}>detailed</option></select></div>
      `;
    }
    if (n.type === 'model_provider') {
      const opts = (catalog?.models ?? []).map((m) => `<option value="${esc(m.id)}" ${c.model === m.id ? 'selected' : ''}>${esc(m.label)}${m.connected ? '' : ' (missing key)'}</option>`).join('');
      return `<div class="wf-field-row"><span class="wf-field-lbl">model</span><select data-wf-cfg="model">${opts}</select></div>`;
    }
    if (n.type === 'fine_tune_corpus' || n.type === 'fine_tune_retrieve') {
      const opts = (catalog?.fine_tune_runs ?? []).map((r) => `<option value="${esc(r.id)}" ${c.run_id === r.id ? 'selected' : ''}>${esc(r.note || r.id.slice(0, 8))} (${esc(r.status)})</option>`).join('');
      const k = Number(c.top_k ?? 4);
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">run</span><select data-wf-cfg="run_id"><option value="">Select run…</option>${opts}</select></div>
        ${n.type === 'fine_tune_retrieve' ? `<div class="wf-field-row"><span class="wf-field-lbl">top_k</span><div class="wf-stepper"><button type="button" data-wf-step="top_k:-1">−</button><span>${k}</span><button type="button" data-wf-step="top_k:1">+</button></div></div>` : ''}
      `;
    }
    if (n.type === 'logic_prompt_template') {
      return `<textarea class="wf-textarea" data-wf-cfg="template" dir="auto">${esc(String(c.template ?? '{{input}}'))}</textarea>`;
    }
    if (n.type === 'logic_condition') {
      const ops = ['contains', 'not_contains', 'equals', 'starts_with', 'not_empty', 'is_empty'];
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">operator</span><select data-wf-cfg="operator">${ops.map((o) => `<option value="${o}" ${c.operator === o ? 'selected' : ''}>${o}</option>`).join('')}</select></div>
        <div class="wf-field-row"><span class="wf-field-lbl">value</span><input type="text" dir="auto" data-wf-cfg="value" value="${esc(String(c.value ?? ''))}"></div>
      `;
    }
    if (n.type === 'agent_router') {
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">route A</span><input type="text" dir="auto" data-wf-cfg="rule_a" value="${esc(String(c.rule_a ?? ''))}"></div>
        <div class="wf-field-row"><span class="wf-field-lbl">route B</span><input type="text" dir="auto" data-wf-cfg="rule_b" value="${esc(String(c.rule_b ?? ''))}"></div>
      `;
    }
    if (n.type === 'conn_github') {
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">action</span><select data-wf-cfg="action"><option value="list_repos" ${c.action === 'list_repos' ? 'selected' : ''}>list_repos</option><option value="list_issues" ${c.action === 'list_issues' ? 'selected' : ''}>list_issues</option><option value="read_file" ${c.action === 'read_file' ? 'selected' : ''}>read_file</option><option value="create_issue" ${c.action === 'create_issue' ? 'selected' : ''}>create_issue</option></select></div>
        <div class="wf-field-row"><span class="wf-field-lbl">repo</span><input type="text" placeholder="owner/repo" data-wf-cfg="repo" value="${esc(String(c.repo ?? ''))}"></div>
      `;
    }
    if (n.type === 'conn_email') {
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">action</span><select data-wf-cfg="action"><option value="list_recent" ${c.action === 'list_recent' ? 'selected' : ''}>list_recent</option><option value="send" ${c.action === 'send' ? 'selected' : ''}>send (gated)</option></select></div>
        <div class="wf-field-row"><span class="wf-field-lbl">to</span><input type="text" placeholder="user@company.com" data-wf-cfg="to" value="${esc(String(c.to ?? ''))}"></div>
      `;
    }
    if (n.type === 'company_profile') {
      const co = catalog?.company;
      return `<div class="wf-lib-desc" dir="auto">${co ? `<b>${esc(co.name)}</b> · ${esc(co.domain)}` : 'No company profile saved yet.'}</div>`;
    }
    if (n.type === 'agent_draft') {
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">name</span><input type="text" dir="auto" data-wf-cfg="name" value="${esc(String(c.name ?? ''))}"></div>
        <div class="wf-field-row"><span class="wf-field-lbl">job</span><input type="text" dir="auto" data-wf-cfg="job" value="${esc(String(c.job ?? ''))}"></div>
        <button type="button" class="wf-node-cta" data-wf-propose-draft="${esc(n.id)}">Ask Agent Father to Create</button>
      `;
    }
    if (n.type === 'agent_switch') {
      const agOpts = (catalog?.agents ?? []).map((a) => `<option value="${esc(a.id)}" ${c.agent_id === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">agent</span><select data-wf-cfg="agent_id"><option value="">Select agent…</option>${agOpts}</select></div>
        <div class="wf-field-row"><span class="wf-field-lbl">action</span><select data-wf-cfg="action"><option value="redeploy" ${c.action === 'redeploy' ? 'selected' : ''}>redeploy</option><option value="enable" ${c.action === 'enable' ? 'selected' : ''}>enable</option><option value="disable" ${c.action === 'disable' ? 'selected' : ''}>disable</option></select></div>
        <div class="wf-lib-desc">Gated: requires explicit confirmation via Agent Father or Agents tab.</div>
      `;
    }
    if (n.type === 'fine_tune_train') {
      const agOpts = (catalog?.agents ?? []).map((a) => `<option value="${esc(a.id)}" ${c.agent_id === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">agent</span><select data-wf-cfg="agent_id"><option value="">Select agent…</option>${agOpts}</select></div>
        <div class="wf-field-row"><span class="wf-field-lbl">action</span><select data-wf-cfg="action"><option value="inspect" ${c.action === 'inspect' ? 'selected' : ''}>inspect</option><option value="verify" ${c.action === 'verify' ? 'selected' : ''}>verify</option></select></div>
        <button type="button" class="wf-node-cta" data-wf-nav="#fine-tuning">Open Fine Tuning →</button>
      `;
    }
    if (n.type === 'conn_browser') {
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">mode</span><select data-wf-cfg="mode"><option value="web_pages" ${c.mode === 'web_pages' ? 'selected' : ''}>web_pages</option><option value="browser" ${c.mode === 'browser' ? 'selected' : ''}>browser (Hermes)</option></select></div>
        <div class="wf-field-row"><span class="wf-field-lbl">url</span><input type="text" class="align-start" placeholder="https://…" data-wf-cfg="url" value="${esc(String(c.url ?? ''))}"></div>
      `;
    }
    if (n.type === 'team_assign') {
      const members = catalog?.team ?? [];
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">members</span><span>${members.length ? `${members.length} in workspace` : 'Manager scope'}</span></div>
        <div class="wf-field-row"><span class="wf-field-lbl">note</span><input type="text" dir="auto" data-wf-cfg="role_note" placeholder="Owner / escalation role" value="${esc(String(c.role_note ?? ''))}"></div>
      `;
    }
    if (n.type === 'logic_merge') {
      return `<div class="wf-field-row"><span class="wf-field-lbl">separator</span><input type="text" data-wf-cfg="separator" value="${esc(String(c.separator ?? '\\n\\n---\\n\\n'))}"></div>`;
    }
    if (n.type === 'output_dispatch') {
      return `
        <div class="wf-field-row"><span class="wf-field-lbl">channel</span><select data-wf-cfg="target_channel"><option value="preview" ${c.target_channel === 'preview' ? 'selected' : ''}>preview</option><option value="telegram" ${c.target_channel === 'telegram' ? 'selected' : ''}>telegram (gated)</option><option value="whatsapp" ${c.target_channel === 'whatsapp' ? 'selected' : ''}>whatsapp (gated)</option><option value="email" ${c.target_channel === 'email' ? 'selected' : ''}>email (gated)</option></select></div>
        <div class="wf-lib-desc">Outbound delivery stays confirmation-gated for safety.</div>
      `;
    }
    return '';
  }

  function renderNodeToolbar(n: WfNode): string {
    return `
      <div class="wf-node-toolbar" data-wf-toolbar="${n.id}">
        <button type="button" class="wf-nt-btn spark" data-wf-nt="ask" title="Ask Agent Father about this node">${ICONS.spark}</button>
        <button type="button" class="wf-nt-btn run" data-wf-nt="run" title="Run from this node">${ICONS.play}</button>
        <button type="button" class="wf-nt-btn" data-wf-nt="bypass" title="${n.bypassed ? 'Enable node' : 'Bypass node (Ctrl+B)'}">${ICONS.bypass}</button>
        <button type="button" class="wf-nt-btn danger" data-wf-nt="delete" title="Delete node (Del)">${ICONS.trash}</button>
      </div>
    `;
  }

  function renderNodes(): void {
    const esc = host().esc;
    const layer = root.querySelector<HTMLElement>('#wf-nodes-layer');
    if (!layer) return;
    const tab = activeTab();
    const defs = defMap();

    layer.innerHTML = tab.graph.nodes.map((n) => {
      const def = defs[n.type];
      if (!def) return '';
      const isSel = selectedNodes.has(n.id);
      const showTb = isSel && selectedNodes.size === 1;
      const rs = tab.runStates[n.id];
      const stateCls = rs?.status === 'running' ? 'is-running' : rs?.status === 'completed' ? 'is-completed' : rs?.status === 'failed' ? 'is-failed' : '';
      const bypassed = nodeIsBypassed(n, tab.graph);
      const inputsHtml = def.inputs.map((p) => `<div class="wf-port-row in"><span class="wf-port-dot" style="background:${portColor(p.type)};color:${portColor(p.type)}" data-wf-port-in="${esc(n.id)}" data-wf-port-id="${esc(p.id)}" data-wf-port-type="${esc(p.type)}"></span><span>${esc(p.label)}</span></div>`).join('');
      const outputsHtml = def.outputs.map((p) => `<div class="wf-port-row out"><span class="wf-port-dot" style="background:${portColor(p.type)};color:${portColor(p.type)}" data-wf-port-out="${esc(n.id)}" data-wf-port-id="${esc(p.id)}" data-wf-port-type="${esc(p.type)}"></span><span>${esc(p.label)}</span></div>`).join('');

      const bodyHtml = renderNodeBody(n);
      return `
        <div class="wf-node c-${esc(n.color)} ${isSel ? 'is-selected' : ''} ${stateCls} ${bypassed ? 'is-bypassed' : ''} ${n.collapsed ? 'is-collapsed' : ''} ${flashNodeIds.has(n.id) ? 'is-flash' : ''} ${glidingCanvas ? 'is-gliding' : ''}" data-wf-node="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${n.width}px">
          ${showTb ? renderNodeToolbar(n) : renderNodeMetaPill(n, tab)}
          <div class="wf-node-head" data-wf-drag="${esc(n.id)}">
            <span class="wf-node-title-wrap">
              <span class="wf-node-ico">${ICONS[def.icon] ?? ICONS.hub}</span>
              <span class="wf-node-title" dir="auto">${esc(n.title)}</span>
            </span>
            ${n.type === 'knowledge_endpoint' ? '<span class="wf-node-badge">HUB</span>' : n.type === 'agent' ? `<span class="wf-node-badge">${esc(String(n.config.runtime ?? ''))}</span>` : ''}
          </div>
          ${n.collapsed ? '' : `
            ${(def.inputs.length || def.outputs.length) ? `<div class="wf-ports-wrap"><div class="wf-ports-col">${inputsHtml}</div><div class="wf-ports-col out">${outputsHtml}</div></div>` : ''}
            ${bodyHtml ? `<div class="wf-node-body ${n.type === 'agent' ? 'wf-node-body-tint' : ''}">${bodyHtml}</div>` : ''}
            ${rs && rs.status !== 'pending' && rs.status !== 'running' ? `
              <div class="wf-node-run-foot ${rs.status === 'completed' ? 'ok' : rs.status === 'failed' ? 'err' : ''}">
                <span>${esc(rs.status)}${rs.error ? `: ${esc(rs.error.slice(0, 48))}` : ''}</span>
                <span>${rs.duration_ms ?? 0}ms</span>
              </div>
            ` : ''}
          `}
        </div>
      `;
    }).join('');

    bindNodeEvents(layer);
  }

  function bindNodeEvents(layer: HTMLElement): void {
    const tab = activeTab();

    // Node selection & drag
    layer.querySelectorAll<HTMLElement>('[data-wf-node]').forEach((el) => {
      const nid = el.dataset.wfNode!;
      el.addEventListener('pointerdown', (ev) => {
        if ((ev.target as HTMLElement).closest('input, select, textarea, button, .wf-port-dot, .wf-node-toolbar')) return;
        ev.stopPropagation();
        if (ev.shiftKey) {
          if (selectedNodes.has(nid)) selectedNodes.delete(nid); else selectedNodes.add(nid);
        } else if (!selectedNodes.has(nid)) {
          selectedNodes = new Set([nid]);
        }
        selectedEdgeId = null; selectedGroupId = null;
        renderNodes(); renderEdges(); renderInspector(); renderHud();
        const orig = tab.graph.nodes.filter((x) => selectedNodes.has(x.id)).map((x) => ({id: x.id, x: x.x, y: x.y}));
        drag = {kind: 'nodes', startX: ev.clientX, startY: ev.clientY, orig, pushed: false};
      });
    });

    // Inline config edits
    layer.querySelectorAll<HTMLElement>('[data-wf-cfg]').forEach((inp) => {
      const evName = inp.tagName === 'SELECT' ? 'change' : 'input';
      inp.addEventListener(evName, () => {
        const nid = inp.closest<HTMLElement>('[data-wf-node]')?.dataset.wfNode;
        const n = tab.graph.nodes.find((x) => x.id === nid);
        if (!n) return;
        const k = inp.dataset.wfCfg!;
        const val = (inp as HTMLInputElement).value;
        n.config[k] = val;
        if (n.type === 'agent' && k === 'agent_id') {
          const ag = catalog?.agents.find((a) => a.id === val);
          if (ag) {
            n.title = ag.name; n.config.agent_name = ag.name; n.config.runtime = ag.runtime; n.config.model = ag.model;
            renderNodes();
            window.requestAnimationFrame(renderEdges);
          }
        }
        markDirty(tab);
      });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-tog]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nid = b.closest<HTMLElement>('[data-wf-node]')?.dataset.wfNode;
        const n = tab.graph.nodes.find((x) => x.id === nid);
        if (!n) return;
        pushUndo(tab);
        const k = b.dataset.wfTog!;
        n.config[k] = !n.config[k];
        b.classList.toggle('is-on', Boolean(n.config[k]));
        markDirty(tab);
      });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-step]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nid = b.closest<HTMLElement>('[data-wf-node]')?.dataset.wfNode;
        const n = tab.graph.nodes.find((x) => x.id === nid);
        if (!n) return;
        const [k, d] = b.dataset.wfStep!.split(':');
        n.config[k] = Math.max(1, Math.min(8, Number(n.config[k] ?? 4) + Number(d)));
        markDirty(tab); renderNodes();
      });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-adv]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nid = b.dataset.wfAdv!;
        if (openAdvNodes.has(nid)) openAdvNodes.delete(nid); else openAdvNodes.add(nid);
        renderNodes(); window.requestAnimationFrame(renderEdges);
      });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-sync-ep]').forEach((b) => {
      b.addEventListener('click', (ev) => { ev.stopPropagation(); void syncKnowledgeEndpoints(b.dataset.wfSyncEp!); });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-nav]').forEach((b) => {
      b.addEventListener('click', (ev) => { ev.stopPropagation(); host().navigate(b.dataset.wfNav!); });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-copy-out]').forEach((b) => {
      b.addEventListener('click', () => {
        const n = tab.graph.nodes.find((x) => x.id === b.dataset.wfCopyOut);
        void navigator.clipboard?.writeText(String(n?.config.last_output ?? ''));
        host().showToast('Output copied');
      });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-dl-out]').forEach((b) => {
      b.addEventListener('click', () => {
        const n = tab.graph.nodes.find((x) => x.id === b.dataset.wfDlOut);
        const text = String(n?.config.last_output ?? '');
        const blob = new Blob([text], {type: 'text/markdown'});
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${String(n?.config.filename_prefix ?? 'output').replace(/[^a-z0-9_-]/gi, '_')}.md`; a.click();
      });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-note-edit]').forEach((d) => {
      d.addEventListener('dblclick', (ev) => { ev.stopPropagation(); editingNoteId = d.dataset.wfNoteEdit!; renderNodes(); });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-note-done]').forEach((b) => {
      b.addEventListener('click', (ev) => { ev.stopPropagation(); editingNoteId = null; renderNodes(); });
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-propose-draft]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const n = tab.graph.nodes.find((x) => x.id === b.dataset.wfProposeDraft);
        if (n) void sendAfCommand(`Design and propose creating a new agent from blueprint node "${n.title}" (${n.id}): name="${n.config.name}", job="${n.config.job}".`);
      });
    });

    // Selected node floating toolbar buttons
    layer.querySelectorAll<HTMLElement>('.wf-node-toolbar').forEach((tb) => {
      tb.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    });
    layer.querySelectorAll<HTMLElement>('[data-wf-nt]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nid = b.closest<HTMLElement>('[data-wf-toolbar]')?.dataset.wfToolbar;
        const n = tab.graph.nodes.find((x) => x.id === nid);
        if (!n) return;
        const act = b.dataset.wfNt!;
        if (act === 'delete') deleteSelection();
        else if (act === 'bypass') bypassSelection();
        else if (act === 'ask') focusAgentFatherOnNode(n);
        else if (act === 'run') void runWorkflow('from_node', n.id);
      });
    });

    // Output port wire start
    layer.querySelectorAll<HTMLElement>('[data-wf-port-out]').forEach((dot) => {
      dot.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        const src = dot.dataset.wfPortOut!;
        const sp = dot.dataset.wfPortId!;
        const st = dot.dataset.wfPortType!;
        const w = screenToWorld(ev.clientX, ev.clientY);
        drag = {kind: 'wire', source: src, sourcePort: sp, sourceType: st, curX: w.x, curY: w.y};
        updateStageClass();
        layer.querySelectorAll<HTMLElement>('[data-wf-port-in]').forEach((ip) => {
          const ok = ip.dataset.wfPortIn !== src && portsCompatible(st, ip.dataset.wfPortType ?? 'any');
          ip.classList.toggle('is-compat', ok);
          ip.classList.toggle('is-incompat', !ok);
        });
      });
    });
  }

  function portCenterInWorld(nodeId: string, portId: string, dir: 'in' | 'out'): {x: number; y: number} | null {
    const world = root.querySelector<HTMLElement>('#wf-world');
    const sel = dir === 'in'
      ? `[data-wf-port-in="${nodeId}"][data-wf-port-id="${portId}"]`
      : `[data-wf-port-out="${nodeId}"][data-wf-port-id="${portId}"]`;
    const dot = root.querySelector<HTMLElement>(sel);
    if (dot && world) {
      const wr = world.getBoundingClientRect();
      const dr = dot.getBoundingClientRect();
      const z = activeTab().graph.viewport.zoom || 1;
      return {x: (dr.left + dr.width / 2 - wr.left) / z, y: (dr.top + dr.height / 2 - wr.top) / z};
    }
    const n = activeTab().graph.nodes.find((x) => x.id === nodeId);
    if (!n) return null;
    return {x: dir === 'out' ? n.x + n.width : n.x, y: n.y + 42};
  }

  function buildWirePath(x1: number, y1: number, x2: number, y2: number, style: WfSettings['edge_style']): string {
    if (style === 'straight') return `M ${x1} ${y1} L ${x2} ${y2}`;
    if (style === 'smoothstep') {
      const mid = x1 + (x2 - x1) * 0.5;
      return `M ${x1} ${y1} L ${mid} ${y1} L ${mid} ${y2} L ${x2} ${y2}`;
    }
    const dx = Math.max(55, Math.abs(x2 - x1) * 0.48);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }

  function renderEdges(): void {
    const svg = root.querySelector<SVGSVGElement>('#wf-edges-svg');
    if (!svg) return;
    const tab = activeTab();
    const g = tab.graph;
    const defs = defMap();
    const style = g.settings.edge_style;
    const parts: string[] = [];

    for (const e of g.edges) {
      const p1 = portCenterInWorld(e.source, e.source_port, 'out');
      const p2 = portCenterInWorld(e.target, e.target_port, 'in');
      if (!p1 || !p2) continue;
      const sn = g.nodes.find((n) => n.id === e.source);
      const sp = sn ? defs[sn.type]?.outputs.find((p) => p.id === e.source_port) : null;
      const col = portColor(sp?.type ?? 'context');
      const d = buildWirePath(p1.x, p1.y, p2.x, p2.y, style);
      const bindCls = isBindingEdge(e, g) ? 'is-binding' : '';
      const selCls = selectedEdgeId === e.id ? 'is-selected' : '';
      const runCls = tab.runStates[e.source]?.status === 'running' || tab.runStates[e.target]?.status === 'running' ? 'is-running' : '';
      parts.push(`<path class="wf-edge-hit" data-wf-edge="${e.id}" d="${d}"/>`);
      parts.push(`<path class="wf-edge-path ${bindCls} ${selCls} ${runCls}" d="${d}" stroke="${col}" style="color:${col}"/>`);
    }

    if (afGhostWire) {
      parts.push(`<path class="wf-edge-path is-running" d="${buildWirePath(afGhostWire.x1, afGhostWire.y1, afGhostWire.x2, afGhostWire.y2, style)}" stroke="${afGhostWire.color}"/>`);
    }

    if (drag?.kind === 'wire') {
      const p1 = portCenterInWorld(drag.source, drag.sourcePort, 'out');
      if (p1) {
        const col = portColor(drag.sourceType);
        parts.push(`<path class="wf-edge-path is-running" d="${buildWirePath(p1.x, p1.y, drag.curX, drag.curY, style)}" stroke="${col}"/>`);
      }
    }

    svg.innerHTML = parts.join('');
    svg.querySelectorAll<SVGPathElement>('[data-wf-edge]').forEach((hit) => {
      hit.addEventListener('click', (ev) => {
        ev.stopPropagation();
        selectedEdgeId = hit.dataset.wfEdge!;
        selectedNodes.clear(); selectedGroupId = null;
        renderNodes(); renderEdges();
      });
      hit.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        const eid = hit.dataset.wfEdge!;
        pushUndo(tab);
        tab.graph.edges = tab.graph.edges.filter((x) => x.id !== eid);
        selectedEdgeId = null;
        markDirty(tab); renderEdges(); renderHud();
      });
    });
  }

  function drawMinimap(): void {
    const cv = root.querySelector<HTMLCanvasElement>('#wf-mm-canvas');
    const stage = root.querySelector<HTMLElement>('.wf-canvas-stage');
    if (!cv || !stage) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const W = cv.width;
    const H = cv.height;
    ctx.clearRect(0, 0, W, H);
    const g = activeTab().graph;
    if (!g.nodes.length && !g.groups.length) return;
    const allX = [...g.nodes.map((n) => n.x), ...g.groups.map((gr) => gr.x)];
    const allY = [...g.nodes.map((n) => n.y), ...g.groups.map((gr) => gr.y)];
    const allMaxX = [...g.nodes.map((n) => n.x + n.width), ...g.groups.map((gr) => gr.x + gr.width)];
    const allMaxY = [...g.nodes.map((n) => n.y + 200), ...g.groups.map((gr) => gr.y + gr.height)];
    const minX = Math.min(...allX) - 100;
    const minY = Math.min(...allY) - 100;
    const spanX = Math.max(800, Math.max(...allMaxX) + 100 - minX);
    const spanY = Math.max(500, Math.max(...allMaxY) + 100 - minY);
    const scale = Math.min(W / spanX, H / spanY);
    const ox = (W - spanX * scale) / 2;
    const oy = (H - spanY * scale) / 2;

    for (const gr of g.groups) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
      ctx.fillRect(ox + (gr.x - minX) * scale, oy + (gr.y - minY) * scale, gr.width * scale, gr.height * scale);
    }
    for (const n of g.nodes) {
      ctx.fillStyle = COLORS[n.color] ?? '#94a3b8';
      ctx.globalAlpha = selectedNodes.has(n.id) ? 1 : 0.72;
      ctx.fillRect(ox + (n.x - minX) * scale, oy + (n.y - minY) * scale, Math.max(4, n.width * scale), Math.max(3, 120 * scale));
    }
    ctx.globalAlpha = 1;
    // Viewport rectangle
    const vp = g.viewport;
    const vx = (-vp.x) / vp.zoom;
    const vy = (-vp.y) / vp.zoom;
    const vw = stage.clientWidth / vp.zoom;
    const vh = stage.clientHeight / vp.zoom;
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(ox + (vx - minX) * scale, oy + (vy - minY) * scale, vw * scale, vh * scale);
  }

  function jumpFromMinimap(ev: PointerEvent, cv: HTMLCanvasElement): void {
    const stage = root.querySelector<HTMLElement>('.wf-canvas-stage');
    if (!stage) return;
    const g = activeTab().graph;
    if (!g.nodes.length) return;
    const r = cv.getBoundingClientRect();
    const minX = Math.min(...g.nodes.map((n) => n.x)) - 100;
    const minY = Math.min(...g.nodes.map((n) => n.y)) - 100;
    const spanX = Math.max(800, Math.max(...g.nodes.map((n) => n.x + n.width)) + 100 - minX);
    const spanY = Math.max(500, Math.max(...g.nodes.map((n) => n.y + 200)) + 100 - minY);
    const scale = Math.min(cv.width / spanX, cv.height / spanY);
    const ox = (cv.width - spanX * scale) / 2;
    const oy = (cv.height - spanY * scale) / 2;
    const wx = (ev.clientX - r.left - ox) / scale + minX;
    const wy = (ev.clientY - r.top - oy) / scale + minY;
    g.viewport.x = stage.clientWidth / 2 - wx * g.viewport.zoom;
    g.viewport.y = stage.clientHeight / 2 - wy * g.viewport.zoom;
    applyViewportTransform(); drawMinimap();
  }

  // ---------------------------------------------------------------- Canvas Pointer / Wheel / Drop Events
  function bindCanvasEvents(): void {
    const stage = root.querySelector<HTMLElement>('#wf-canvas-stage');
    if (!stage) return;

    stage.addEventListener('dragover', (ev) => ev.preventDefault());
    stage.addEventListener('drop', (ev) => {
      ev.preventDefault();
      const w = screenToWorld(ev.clientX, ev.clientY);
      const t = ev.dataTransfer?.getData('application/x-wf-type');
      const aid = ev.dataTransfer?.getData('application/x-wf-agent');
      if (t) addNode(t, w.x - 120, w.y - 40);
      else if (aid) {
        const ag = catalog?.agents.find((a) => a.id === aid);
        if (ag) addNode('agent', w.x - 130, w.y - 40, {agent_id: ag.id, agent_name: ag.name, runtime: ag.runtime, model: ag.model}, ag.name);
      }
    });

    stage.addEventListener('pointerdown', (ev) => {
      if ((ev.target as HTMLElement).closest('.wf-float-top-left, .wf-float-top-right, .wf-float-bottom-right, .wf-af-dock, .wf-alt-view, .wf-pop-menu')) return;
      if (openPopover) {
        openPopover = null;
        renderTopLeft(); renderRunBar(); renderBottomRight(); renderAfDock();
      }
      if (ev.button === 1 || spaceDown || toolMode === 'hand') {
        const vp = activeTab().graph.viewport;
        drag = {kind: 'pan', startX: ev.clientX, startY: ev.clientY, origX: vp.x, origY: vp.y};
        updateStageClass();
        return;
      }
      if (ev.button === 0) {
        if (!ev.shiftKey) { selectedNodes.clear(); selectedEdgeId = null; selectedGroupId = null; renderNodes(); renderEdges(); renderInspector(); renderHud(); }
        drag = {kind: 'marquee', startX: ev.clientX, startY: ev.clientY, curX: ev.clientX, curY: ev.clientY};
      }
    });

    window.addEventListener('pointermove', (ev) => {
      if (!drag || root.hidden) return;
      const tab = activeTab();
      const vp = tab.graph.viewport;

      if (drag.kind === 'pan') {
        vp.x = drag.origX + (ev.clientX - drag.startX);
        vp.y = drag.origY + (ev.clientY - drag.startY);
        applyViewportTransform(); drawMinimap();
      } else if (drag.kind === 'nodes') {
        const dx = (ev.clientX - drag.startX) / vp.zoom;
        const dy = (ev.clientY - drag.startY) / vp.zoom;
        if (!drag.pushed && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) { pushUndo(tab); drag.pushed = true; }
        for (const o of drag.orig) {
          const n = tab.graph.nodes.find((x) => x.id === o.id);
          if (n) {
            n.x = snap(o.x + dx, tab.graph);
            n.y = snap(o.y + dy, tab.graph);
            const nel = root.querySelector<HTMLElement>(`[data-wf-node="${n.id}"]`);
            if (nel) { nel.style.left = `${n.x}px`; nel.style.top = `${n.y}px`; }
          }
        }
        renderEdges(); drawMinimap();
      } else if (drag.kind === 'group') {
        const dx = (ev.clientX - drag.startX) / vp.zoom;
        const dy = (ev.clientY - drag.startY) / vp.zoom;
        if (!drag.pushed && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) { pushUndo(tab); drag.pushed = true; }
        const gid = drag.id;
        const gr = tab.graph.groups.find((x) => x.id === gid);
        if (gr) {
          gr.x = snap(drag.origX + dx, tab.graph);
          gr.y = snap(drag.origY + dy, tab.graph);
          const gel = root.querySelector<HTMLElement>(`[data-wf-group="${gr.id}"]`);
          if (gel) { gel.style.left = `${gr.x}px`; gel.style.top = `${gr.y}px`; }
        }
        for (const co of drag.childOrig) {
          const n = tab.graph.nodes.find((x) => x.id === co.id);
          if (n) {
            n.x = snap(co.x + dx, tab.graph);
            n.y = snap(co.y + dy, tab.graph);
            const nel = root.querySelector<HTMLElement>(`[data-wf-node="${n.id}"]`);
            if (nel) { nel.style.left = `${n.x}px`; nel.style.top = `${n.y}px`; }
          }
        }
        renderEdges(); drawMinimap();
      } else if (drag.kind === 'group-resize') {
        const gr = tab.graph.groups.find((x) => x.id === (drag as {id: string}).id);
        if (gr) {
          if (!drag.pushed) { pushUndo(tab); drag.pushed = true; }
          gr.width = Math.max(200, Math.round(drag.origW + (ev.clientX - drag.startX) / vp.zoom));
          gr.height = Math.max(140, Math.round(drag.origH + (ev.clientY - drag.startY) / vp.zoom));
          const gel = root.querySelector<HTMLElement>(`[data-wf-group="${gr.id}"]`);
          if (gel) { gel.style.width = `${gr.width}px`; gel.style.height = `${gr.height}px`; }
          drawMinimap();
        }
      } else if (drag.kind === 'wire') {
        const w = screenToWorld(ev.clientX, ev.clientY);
        drag.curX = w.x; drag.curY = w.y;
        renderEdges();
      } else if (drag.kind === 'marquee') {
        drag.curX = ev.clientX; drag.curY = ev.clientY;
        const r = stage.getBoundingClientRect();
        const box = root.querySelector<HTMLElement>('#wf-marquee');
        if (box) {
          box.hidden = false;
          const x1 = Math.min(drag.startX, drag.curX) - r.left;
          const y1 = Math.min(drag.startY, drag.curY) - r.top;
          box.style.left = `${x1}px`; box.style.top = `${y1}px`;
          box.style.width = `${Math.abs(drag.curX - drag.startX)}px`;
          box.style.height = `${Math.abs(drag.curY - drag.startY)}px`;
        }
      } else if (drag.kind === 'minimap') {
        const cv = root.querySelector<HTMLCanvasElement>('#wf-mm-canvas');
        if (cv) jumpFromMinimap(ev, cv);
      }
    });

    window.addEventListener('pointerup', (ev) => {
      if (!drag) return;
      const curDrag = drag;
      drag = null;
      updateStageClass();
      const tab = activeTab();

      if (curDrag.kind === 'nodes' || curDrag.kind === 'group' || curDrag.kind === 'group-resize') {
        if (curDrag.pushed) markDirty(tab);
      } else if (curDrag.kind === 'wire') {
        root.querySelectorAll<HTMLElement>('[data-wf-port-in]').forEach((ip) => ip.classList.remove('is-compat', 'is-incompat'));
      const dropEl = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
        const rowEl = dropEl?.closest<HTMLElement>('.wf-port-row.in');
        const targetEl = dropEl?.closest<HTMLElement>('[data-wf-port-in]') ?? rowEl?.querySelector<HTMLElement>('[data-wf-port-in]') ?? null;
        if (targetEl) {
          const tgt = targetEl.dataset.wfPortIn!;
          const tp = targetEl.dataset.wfPortId!;
          const tt = targetEl.dataset.wfPortType ?? 'any';
          if (tgt !== curDrag.source && portsCompatible(curDrag.sourceType, tt)) {
            const exists = tab.graph.edges.some((e) => e.source === curDrag.source && e.source_port === curDrag.sourcePort && e.target === tgt && e.target_port === tp);
            if (!exists) {
              pushUndo(tab);
              tab.graph.edges.push({id: uid('e'), source: curDrag.source, source_port: curDrag.sourcePort, target: tgt, target_port: tp});
              markDirty(tab);
              renderHud();
            }
          } else {
            host().showToast(`Incompatible port types (${curDrag.sourceType} → ${tt})`);
          }
        }
        renderEdges();
      } else if (curDrag.kind === 'marquee') {
        const box = root.querySelector<HTMLElement>('#wf-marquee');
        if (box) box.hidden = true;
        if (Math.abs(curDrag.curX - curDrag.startX) > 6 && Math.abs(curDrag.curY - curDrag.startY) > 6) {
          const a = screenToWorld(Math.min(curDrag.startX, curDrag.curX), Math.min(curDrag.startY, curDrag.curY));
          const b = screenToWorld(Math.max(curDrag.startX, curDrag.curX), Math.max(curDrag.startY, curDrag.curY));
          for (const n of tab.graph.nodes) {
            if (n.x + n.width >= a.x && n.x <= b.x && n.y + 120 >= a.y && n.y <= b.y) selectedNodes.add(n.id);
          }
          renderNodes(); renderInspector(); renderHud();
        }
      }
    });

    stage.addEventListener('wheel', (ev) => {
      if ((ev.target as HTMLElement).closest('.wf-drawer, .wf-inspector, .wf-af-tray, .wf-alt-view, .wf-preview-box, .wf-note-render')) return;
      ev.preventDefault();
      const vp = activeTab().graph.viewport;
      const r = stage.getBoundingClientRect();
      const mx = ev.clientX - r.left;
      const my = ev.clientY - r.top;
      const factor = ev.deltaY < 0 ? 1.1 : 0.91;
      const nextZoom = Math.max(0.15, Math.min(2.5, Number((vp.zoom * factor).toFixed(3))));
      vp.x = mx - ((mx - vp.x) / vp.zoom) * nextZoom;
      vp.y = my - ((my - vp.y) / vp.zoom) * nextZoom;
      vp.zoom = nextZoom;
      applyViewportTransform(); updateZoomButton(); drawMinimap();
    }, {passive: false});
  }

  function bindKeyboardShortcuts(): void {
    window.addEventListener('keydown', (ev) => {
      if (!mounted || root.hidden) return;
      const tag = (ev.target as HTMLElement)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (ev.code === 'Space' && !typing) { spaceDown = true; updateStageClass(); }
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === 's') { ev.preventDefault(); void saveActiveWorkflow(false); return; }
      if (mod && ev.key === 'Enter') { ev.preventDefault(); void runWorkflow('live'); return; }
      if (typing) return;
      if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); deleteSelection(); }
      else if (mod && ev.key.toLowerCase() === 'z' && !ev.shiftKey) { ev.preventDefault(); undo(); }
      else if (mod && (ev.key.toLowerCase() === 'y' || (ev.key.toLowerCase() === 'z' && ev.shiftKey))) { ev.preventDefault(); redo(); }
      else if (mod && ev.key.toLowerCase() === 'b') { ev.preventDefault(); bypassSelection(); }
      else if (mod && ev.key.toLowerCase() === 'g') { ev.preventDefault(); wrapSelectionInGroup(); }
      else if (mod && ev.key.toLowerCase() === 'd') { ev.preventDefault(); duplicateSelection(); }
      else if (mod && ev.key.toLowerCase() === 'c') { clipboardNodes = clone(activeTab().graph.nodes.filter((n) => selectedNodes.has(n.id))); }
      else if (mod && ev.key.toLowerCase() === 'v' && clipboardNodes.length) {
        const tab = activeTab(); pushUndo(tab);
        const next = new Set<string>();
        for (const src of clipboardNodes) { const c = clone(src); c.id = uid('n'); c.x += 50; c.y += 50; tab.graph.nodes.push(c); next.add(c.id); }
        selectedNodes = next; markDirty(tab); renderCanvas();
      } else if (ev.key.toLowerCase() === 'f') fitToView();
      else if (ev.key.toLowerCase() === 'h') { toolMode = 'hand'; renderBottomRight(); updateStageClass(); }
      else if (ev.key.toLowerCase() === 'v') { toolMode = 'select'; renderBottomRight(); updateStageClass(); }
      else if (ev.key === 'Escape') { openPopover = null; renamingTabId = null; selectedNodes.clear(); selectedEdgeId = null; selectedGroupId = null; renderAll(); }
    });
    window.addEventListener('keyup', (ev) => {
      if (ev.code === 'Space') { spaceDown = false; updateStageClass(); }
    });
  }

  function exportJson(): void {
    const tab = activeTab();
    const blob = new Blob([JSON.stringify({name: tab.name, description: tab.description, graph: tab.graph}, null, 2)], {type: 'application/json'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${tab.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'workflow'}.json`;
    a.click();
  }

  function importJsonDialog(): void {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      try {
        const raw = JSON.parse(await f.text()) as {name?: string; description?: string; graph?: WfGraph; nodes?: WfNode[]};
        const g = raw.graph ?? (raw.nodes ? (raw as unknown as WfGraph) : defaultGraph());
        const t = makeBlankTab(raw.name || f.name.replace(/\.json$/i, ''), g);
        t.dirty = true;
        tabs.push(t); activeTabId = t.tabId; renderAll(); fitToView();
      } catch (err) {
        host().showToast(`Import failed: ${(err as Error).message}`);
      }
    };
    inp.click();
  }

  // ---------------------------------------------------------------- Public Lifecycle API
  async function open(): Promise<void> {
    mount();
    drawerTab = null; // Always start with a clean closed side drawer.
    playIntroSplash();
    if (!initialized) {
      initialized = true;
      tabs = [makeBlankTab('Session 1')];
      activeTabId = tabs[0].tabId;
      try {
        await Promise.all([loadCatalog(), loadWorkflowList()]);
        if (savedWorkflows.length > 0) {
          const loaded: WfTab[] = [];
          for (const w of savedWorkflows.slice(0, 6)) {
            const wf = await host().api<WfRecord>(`/workflows/${encodeURIComponent(w.id)}`);
            const tab = makeBlankTab(wf.name, wf.graph, wf.id, wf.version);
            tab.description = wf.description;
            tab.latestRun = wf.latest_run ?? null;
            if (wf.latest_run?.node_states) tab.runStates = wf.latest_run.node_states;
            loaded.push(tab);
          }
          if (loaded.length > 0) {
            tabs = loaded;
            activeTabId = loaded[0].tabId;
          }
        }
      } catch (err) {
        host().showToast((err as Error).message);
      }
    } else {
      try {
        await Promise.all([loadCatalog(), loadWorkflowList()]);
      } catch {
        // Keep current canvas state if transient network hiccup occurs.
      }
    }
    renderAll();
    window.setTimeout(() => fitToView(), 40);
  }

  function onAgentsChanged(): void {
    if (!mounted) return;
    void loadCatalog().then(() => {
      if (root.hidden) return;
      if (drawerTab) renderDrawer();
      const activeTag = document.activeElement?.tagName;
      if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA' && activeTag !== 'SELECT') {
        renderNodes();
      }
    }).catch(() => undefined);
  }

  function onRouteLeave(): void {
    hideAfCursor(0);
  }

  window.afWorkflow = {open, refreshCatalog: loadCatalog, onAgentsChanged, onRouteLeave};
})();
