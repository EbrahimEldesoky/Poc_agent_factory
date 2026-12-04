// Agents page: list + switch + edit + delete + AgentFather side panel + Hermes Agent Father workspace.

type AgentState = 'starting' | 'active' | 'unhealthy' | 'stopping' | 'inactive' | 'failed' | 'delete_failed';
type JobType = 'create' | 'enable' | 'disable' | 'delete' | 'reconfigure';
type Runtime = 'openclaw' | 'hermes';
type ViewName = 'agents' | 'company' | 'skills' | 'providers' | 'agentfather';

interface LibrarySkill { id: string; name: string; description: string; instructions: string; source: string; custom: boolean; active: boolean; used_by: number }
interface LibraryTool { id: string; feature: string; name: string; description: string; how: string; risk: string | null; keys: Record<string, string>; support: Record<string, boolean>; ready: Record<string, boolean>; default_on: boolean; active: boolean; used_by: number }
interface Library { tools: LibraryTool[]; skills: LibrarySkill[]; unavailable: {name: string; reason: string}[] }

interface Company { name: string; domain: string; description: string }

const RUNTIME_LABEL: Record<Runtime, string> = {openclaw: 'OpenClaw', hermes: 'Hermes Agent'};
const MODEL_LABEL: Record<string, string> = {
  'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-opus-5-5': 'Claude Opus 5.5',
  'claude-haiku-5-5': 'Claude Haiku 5.5', 'claude-sonnet-4-6': 'Claude Sonnet 4.6',
  'gemini-3-8-flash': 'Gemini 3.8 Flash', 'groq-gpt-oss-120b': 'Groq GPT OSS 120B',
};

interface SkillEntry {
  id: string;
  name: string;
  description: string;
  instructions: string;
  enabled: boolean;
}

interface AgentFeatures {
  memory?: boolean;
  web_search?: boolean;
  reasoning?: boolean;
  auto_escalate?: boolean;
  response_style?: 'balanced' | 'concise' | 'detailed';
  welcome_message?: string;
}

interface Agent {
  id: string;
  name: string;
  job: string;
  channel_type: 'telegram' | 'whatsapp';
  channel_account: string;
  enabled: boolean;
  runtime: Runtime;
  model: string;
  restricted: boolean;
  skills_count?: number;
  features?: AgentFeatures;
  state: AgentState;
  state_reason: string | null;
  last_message_at: string | null;
  created_at: string;
  busy: boolean;
  pending_job: {type: JobType; state: string; step: string | null} | null;
}

interface AgentEvent {
  timestamp: string;
  type: string;
  state: string | null;
  result: string | null;
  duration_ms: number | null;
  job_id: string | null;
}

interface AgentDetail extends Agent {
  instructions: string;
  prohibited_tasks: string[];
  allowed_users: string[];
  skills: SkillEntry[];
  features: AgentFeatures;
  events: AgentEvent[];
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface AgentConfig {
  name: string;
  job: string;
  instructions: string;
  prohibited_tasks: string[];
  channel_type: 'telegram' | 'whatsapp';
  runtime: Runtime;
  model: string;
  allowed_users: string[];
}

type Side = {mode: 'log' | 'qr'; agentId: string};

// ---------------------------------------------------------------- model providers
type ProviderId = 'anthropic' | 'gemini' | 'groq' | 'tavily';
type AfProviderId = Exclude<ProviderId, 'tavily'> | 'openai'; // Tavily is a search key, not a model

interface ProviderStatus {
  id: ProviderId;
  configured: boolean;
  source: 'page' | 'env' | null;
  kind: 'api_key' | 'oauth' | null;
}

interface AfProviderStatus {
  configured: boolean;
  provider: AfProviderId | null;
  model: string | null;
  source: 'page' | 'env' | null;
  kind: 'api_key' | 'oauth' | null;
  providers: AfProviderId[];
  default_models: Record<AfProviderId, string>;
}

interface AfRuntimeStatus {
  configured: boolean;
  provider: AfProviderId | null;
  model: string | null;
  container: string;
  exists: boolean;
  running: boolean;
  health: string | null;
}

interface AfProposal {
  id: string;
  chat_id: string;
  agent_id: string | null;
  action_type: 'create' | 'edit' | 'skills' | 'features' | 'switch' | 'redeploy' | 'delete';
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'applied' | 'rejected';
  result_note: string | null;
  created_at: string;
  applied_at: string | null;
}

interface AfQuestionOption {
  label: string;
  description: string;
  recommended: boolean;
}

interface AfPendingQuestionItem {
  question: string;
  multi_select: boolean;
  options: AfQuestionOption[];
}

interface AfPendingQuestion {
  id: string;
  questions: AfPendingQuestionItem[];
}

interface AfChatSummary {
  id: string;
  title: string;
  channel?: 'web' | 'telegram' | 'whatsapp';
  message_count: number;
  created_at: string;
  updated_at: string;
}

interface AfChat {
  id: string;
  title: string;
  channel?: 'web' | 'telegram' | 'whatsapp';
  messages: ChatMessage[];
  pending_question: AfPendingQuestion | null;
  proposals: AfProposal[];
  sessions?: AfChatSummary[];
  created_at: string;
  updated_at: string;
}

type AfTelegramAccessMode = 'pairing' | 'allowlist' | 'open';
type AfWhatsappAccessMode = 'self_chat' | 'allowlist' | 'open';

interface AfTelegramChannelStatus {
  configured: boolean;
  active: boolean;
  running: boolean;
  bot_username: string | null;
  account: string | null;
  deep_link: string | null;
  access_mode: AfTelegramAccessMode;
  allowed_users: string[];
  paired_users: Array<{id: string; username?: string; name?: string; paired_at?: string}>;
  last_error: string | null;
}

interface AfWhatsappChannelStatus {
  status: string;
  connected: boolean;
  active: boolean;
  qr: string | null;
  phone: string | null;
  name: string | null;
  deep_link: string | null;
  access_mode: AfWhatsappAccessMode;
  allowed_users: string[];
  error: string | null;
}

interface AfChannelsStatus {
  gateway_reachable: boolean;
  telegram: AfTelegramChannelStatus;
  whatsapp: AfWhatsappChannelStatus;
}

const AF_CHAT_KEY = 'af_active_chat_id';

interface CatalogResponse {
  skills: Array<{id: string; name: string; description: string; instructions: string}>;
  features: Array<{key: string; label: string; type: string; options?: string[]; description: string}>;
  models: Record<string, string>;
  model_providers: Record<string, ProviderId>;
  runtimes: Record<string, Runtime>;
  enabled_providers: ProviderId[];
}

// Simple original icons in each provider's colours (not the official logos).
const ICON_CLAUDE = `<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#D97757"/>
  <g stroke="#fff" stroke-width="3.2" stroke-linecap="round">${[0, 22.5, 45, 67.5, 90, 112.5, 135, 157.5].map((a) =>
    `<line x1="20" y1="9" x2="20" y2="31" transform="rotate(${a} 20 20)"/>`).join('')}</g></svg>`;
const ICON_GEMINI = `<svg viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="gem" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#4285F4"/><stop offset=".55" stop-color="#9B72CB"/><stop offset="1" stop-color="#D96570"/></linearGradient></defs>
  <rect width="40" height="40" rx="11" fill="#EEF2FE"/>
  <path d="M20 6 C21.2 14 26 18.8 34 20 C26 21.2 21.2 26 20 34 C18.8 26 14 21.2 6 20 C14 18.8 18.8 14 20 6Z" fill="url(#gem)"/></svg>`;
const ICON_GROQ = `<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#F55036"/>
  <circle cx="20" cy="17.5" r="7" fill="none" stroke="#fff" stroke-width="3.4"/>
  <path d="M27 17.5 V25 a6.5 6.5 0 0 1 -11.5 4" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/></svg>`;
const ICON_OPENAI = `<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#10A37F"/>
  <circle cx="20" cy="20" r="8" fill="none" stroke="#fff" stroke-width="2.8"/>
  <path d="M20 9 V31 M10.5 14.5 L29.5 25.5 M29.5 14.5 L10.5 25.5" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`;
const ICON_TELEGRAM = `<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#229ED9"/>
  <path d="M29.5 11.5 L9.5 19.3 c-1.1.4-1.1 1.4-.1 1.8 l4.9 1.6 1.9 5.8 c.3.8.8.9 1.4.4 l2.8-2.6 5.2 3.8 c.9.6 1.6.3 1.9-.8 l3-16.2 c.3-1.2-.5-1.9-1.5-1.6Z" fill="#fff"/></svg>`;
const ICON_WHATSAPP = `<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#25D366"/>
  <path d="M20 9.5 A10.3 10.3 0 0 0 11 25.1 L9.7 30.3 L15 28.9 A10.3 10.3 0 1 0 20 9.5Z" fill="none" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/>
  <path d="M16.4 15.8 c.3-.5.7-.5 1-.5 h.8 c.3 0 .6.2.7.5 l.9 2.1 c.1.3 0 .6-.2.8 l-.7.8 c.6 1.2 1.6 2.1 2.8 2.7 l.8-.7 c.2-.2.5-.3.8-.2 l2.1.9 c.3.1.5.4.5.7 v.8 c0 .3 0 .7-.5 1 -.7.4-1.8.6-3.3 0 -2.1-.8-4.7-3.4-5.5-5.5 -.6-1.5-.4-2.6 0-3.4Z" fill="#fff"/></svg>`;
const ICON_TELEGRAM_SM = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#229ED9"/>
  <path d="M17.4 7.3 L5.8 11.8 c-.6.2-.6.8 0 1 l2.9.9 1.1 3.4 c.2.5.5.5.8.2 l1.6-1.5 3 2.2 c.5.3.9.2 1.1-.5 l1.8-9.3 c.2-.7-.3-1.1-.7-.9Z" fill="#fff"/></svg>`;
const ICON_WHATSAPP_SM = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#25D366"/>
  <path d="M12 6.2 A5.7 5.7 0 0 0 7 14.8 L6.3 17.7 L9.3 16.9 A5.7 5.7 0 1 0 12 6.2Z" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>
  <path d="M10 9.7 c.2-.3.4-.3.6-.3 h.4 c.2 0 .3.1.4.3 l.5 1.2 c.1.2 0 .3-.1.4 l-.4.4 c.3.7.9 1.2 1.6 1.5 l.4-.4 c.1-.1.3-.2.4-.1 l1.2.5 c.2.1.3.2.3.4 v.4 c0 .2 0 .4-.3.6 -.4.2-1 .3-1.9 0 -1.2-.5-2.6-1.9-3.1-3.1 -.3-.9-.2-1.5 0-1.8Z" fill="#fff"/></svg>`;
const SHARE_ICON_WA = `<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d="M12 3.8 A8.2 8.2 0 0 0 4.9 16.1 L3.8 20.2 L8 19.1 A8.2 8.2 0 1 0 12 3.8Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
  <path d="M9.3 8.8 c.2-.4.5-.4.7-.4 h.6 c.2 0 .4.1.5.4 l.7 1.7 c.1.2 0 .4-.1.6 l-.6.6 c.4 1 1.2 1.7 2.2 2.2 l.6-.6 c.2-.2.4-.2.6-.1 l1.7.7 c.2.1.4.3.4.5 v.6 c0 .2 0 .5-.4.7 -.5.3-1.4.5-2.6 0 -1.7-.7-3.7-2.7-4.4-4.4 -.5-1.2-.3-2.1 0-2.5Z" fill="currentColor"/></svg>`;
const SHARE_ICON_TG = `<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d="M19.8 5.2 L4.2 11.3 c-.9.4-.9 1.1-.1 1.4 l3.9 1.2 1.5 4.6 c.2.6.6.7 1.1.3 l2.2-2.1 4.1 3 c.7.5 1.3.2 1.5-.6 l2.4-12.7 c.2-1-.4-1.5-1.2-1.2Z" fill="currentColor"/></svg>`;
const SHARE_ICON_EMAIL = `<svg viewBox="0 0 24 24" aria-hidden="true">
  <rect x="3.2" y="5.5" width="17.6" height="13" rx="2.4" fill="none" stroke="currentColor" stroke-width="2"/>
  <path d="M4.2 7 L12 13 L19.8 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const PROVIDERS: Record<ProviderId, {name: string; by: string; icon: string; models: string; placeholder: string; help: string}> = {
  anthropic: {
    name: 'Claude', by: 'Anthropic', icon: ICON_CLAUDE,
    models: 'Sonnet 5.5 · Opus 5.5 · Haiku 5.5 · Sonnet 4.6',
    placeholder: 'sk-ant-api… or sk-ant-oat…',
    help: 'An API key from <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>, or a Claude subscription token from <code>claude setup-token</code>.',
  },
  gemini: {
    name: 'Gemini', by: 'Google', icon: ICON_GEMINI,
    models: 'Gemini 3.8 Flash',
    placeholder: 'AIza…',
    help: 'Free API key from <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.',
  },
  groq: {
    name: 'Groq', by: 'Groq', icon: ICON_GROQ,
    models: 'GPT OSS 120B',
    placeholder: 'gsk_…',
    help: 'Free API key from <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com</a>.',
  },
  tavily: {
    name: 'Web search', by: 'Tavily', icon: '<span class="prov-glyph">⌕</span>',
    models: 'Web search for Hermes agents (OpenClaw agents search with your Gemini key)',
    placeholder: 'tvly-…',
    help: 'Free API key (1,000 searches a month) from <a href="https://app.tavily.com" target="_blank" rel="noopener">app.tavily.com</a>. Checking it uses one search.',
  },
};

const AF_PROVIDER_META: Record<AfProviderId, {label: string; icon: string; placeholder: string; help: string; models: string[]}> = {
  anthropic: {
    label: 'Claude (Anthropic)', icon: ICON_CLAUDE,
    placeholder: 'sk-ant-api… or sk-ant-oat…',
    help: 'API key from <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a> or <code>claude setup-token</code>.',
    models: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5', 'claude-sonnet-5-5'],
  },
  gemini: {
    label: 'Gemini (Google)', icon: ICON_GEMINI,
    placeholder: 'AIza…',
    help: 'API key from <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.8-flash'],
  },
  groq: {
    label: 'Groq', icon: ICON_GROQ,
    placeholder: 'gsk_…',
    help: 'API key from <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com</a>.',
    models: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'],
  },
  openai: {
    label: 'OpenAI', icon: ICON_OPENAI,
    placeholder: 'sk-…',
    help: 'API key from <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">platform.openai.com</a>.',
    models: ['gpt-4.1', 'gpt-4o', 'gpt-5'],
  },
};

let providers: ProviderStatus[] = [];
const provState: {notice: string | null; busy: ProviderId | null; error: {id: ProviderId; msg: string} | null} =
  {notice: null, busy: null, error: null};

let afProvider: AfProviderStatus | null = null;
const afProvState: {selectedProvider: AfProviderId; selectedModel: string; busy: boolean; error: string | null} = {
  selectedProvider: 'anthropic',
  selectedModel: 'claude-sonnet-4-6',
  busy: false,
  error: null,
};

let afRuntime: AfRuntimeStatus | null = null;
let afChannels: AfChannelsStatus | null = null;
const afChanState: {
  tgBusy: boolean;
  tgError: string | null;
  tgMode: AfTelegramAccessMode;
  waBusy: boolean;
  waError: string | null;
  waMode: AfWhatsappAccessMode;
  waPollTimer: number | null;
  lastWaRenderKey: string;
} = {
  tgBusy: false,
  tgError: null,
  tgMode: 'pairing',
  waBusy: false,
  waError: null,
  waMode: 'self_chat',
  waPollTimer: null,
  lastWaRenderKey: '',
};
let afChat: AfChat | null = null;
let afBusy = false;
let afChatError: string | null = null;
let afQId: string | null = null;
let afQStep = 0;
let afQPicked = new Map<number, Set<string>>();
const afApplyingProposal = new Set<string>();
let catalogCache: CatalogResponse | null = null;
let currentView: ViewName = 'agentfather';

/** The account's company profile (every agent of the account is told about it). */
let company: Company | null = null;

/** Tabs: Agents, Company, Model providers, and Agent Father. */
function showView(view: ViewName): void {
  currentView = view;
  closeShareMenu();
  $('#view-agents').hidden = view !== 'agents';
  $('#view-company').hidden = view !== 'company';
  $('#nav-company').classList.toggle('active', view === 'company');
  $('#view-skills').hidden = view !== 'skills';
  $('#nav-skills').classList.toggle('active', view === 'skills');
  $('#view-providers').hidden = view !== 'providers';
  $('#view-agentfather').hidden = view !== 'agentfather';
  $('#nav-agents').classList.toggle('active', view === 'agents');
  $('#nav-providers').classList.toggle('active', view === 'providers');
  $('#nav-agentfather').classList.toggle('active', view === 'agentfather');
  if (view !== 'agents' && side) closeSide();
  if (view !== 'providers') stopWaPoll();
  else syncWaPoll();
  const hash = view === 'providers' ? '#providers' : view === 'agentfather' ? '#agent-father' : view === 'company' ? '#company' : view === 'skills' ? '#skills' : '#agents';
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + hash);
}

async function loadProviders(): Promise<ProviderStatus[]> {
  providers = await api<ProviderStatus[]>('/providers');
  return providers;
}

async function loadAfProvider(): Promise<AfProviderStatus> {
  afProvider = await api<AfProviderStatus>('/agent-father/provider');
  if (afProvider.configured && afProvider.provider) {
    afProvState.selectedProvider = afProvider.provider;
    afProvState.selectedModel = afProvider.model ?? AF_PROVIDER_META[afProvider.provider].models[0];
  }
  return afProvider;
}

async function loadAfChannels(): Promise<AfChannelsStatus> {
  afChannels = await api<AfChannelsStatus>('/agent-father/channels');
  afChanState.tgMode = afChannels.telegram.access_mode;
  afChanState.waMode = afChannels.whatsapp.access_mode;
  // Same number the agents answer on: follow it when the owner links or unlinks WhatsApp.
  const waPhone = afChannels.whatsapp.active ? afChannels.whatsapp.phone : null;
  whatsappNumber = waPhone && /^\d{7,15}$/.test(waPhone) ? waPhone : null;
  renderAfChannelButtons();
  return afChannels;
}

function renderAfChannelButtons(): void {
  const waBtn = $<HTMLButtonElement>('#af-btn-whatsapp');
  const tgBtn = $<HTMLButtonElement>('#af-btn-telegram');
  const waWrap = $('#af-wa-wrap');
  const tgWrap = $('#af-tg-wrap');
  const waIco = $('#af-btn-wa-ico');
  const tgIco = $('#af-btn-tg-ico');
  if (!waIco.innerHTML) waIco.innerHTML = ICON_WHATSAPP_SM;
  if (!tgIco.innerHTML) tgIco.innerHTML = ICON_TELEGRAM_SM;

  const wa = afChannels?.whatsapp;
  const waActive = Boolean(wa?.active && wa?.deep_link);
  waBtn.disabled = !waActive;
  waBtn.classList.toggle('is-active', waActive);
  waWrap.title = waActive && wa?.phone
    ? `Open Agent Father on WhatsApp (+${wa.phone})`
    : 'Scan WhatsApp QR in Model providers to activate';

  const tg = afChannels?.telegram;
  const tgActive = Boolean(tg?.active && tg?.deep_link);
  tgBtn.disabled = !tgActive;
  tgBtn.classList.toggle('is-active', tgActive);
  tgWrap.title = tgActive && tg?.bot_username
    ? `Open Agent Father on Telegram (@${tg.bot_username})`
    : 'Add Telegram bot token in Model providers to activate';
}

function providerBadge(p: {configured: boolean; kind: string | null; source: string | null}): string {
  if (!p.configured) return '<span class="badge inactive">Not connected</span>';
  const how = p.kind === 'oauth' ? 'subscription' : 'API key';
  return `<span class="badge active">Connected · ${how}${p.source === 'env' ? ' (.env)' : ''}</span>`;
}

function renderAfProvider(): void {
  const box = $('#af-prov-box');
  const st = afProvider;
  const selProv = afProvState.selectedProvider;
  const meta = AF_PROVIDER_META[selProv];
  const models = meta.models.includes(afProvState.selectedModel)
    ? meta.models
    : [afProvState.selectedModel, ...meta.models];
  const busy = afProvState.busy;
  const badge = st ? providerBadge(st) : '<span class="badge inactive">Not connected</span>';
  const currentInfo = st?.configured && st.provider
    ? `Active: <b>${esc(AF_PROVIDER_META[st.provider]?.label ?? st.provider)}</b> · <code>${esc(st.model ?? '')}</code>`
    : 'Powers the isolated Hermes Agent Father orchestrator';

  box.innerHTML = `<div class="prov-card af-prov-card ${st?.configured ? 'on' : ''}">
    <div class="prov-head">
      <span class="prov-icon">${meta.icon}</span>
      <div class="prov-title"><b>Agent Father</b><span class="muted">Hermes v0.23.0 runtime</span></div>
      ${badge}
    </div>
    <div class="prov-models">${currentInfo}</div>
    <div class="af-prov-selects">
      <label>Provider
        <select id="af-prov-select" ${busy ? 'disabled' : ''}>
          ${(['anthropic', 'gemini', 'groq', 'openai'] as AfProviderId[]).map((pid) =>
            `<option value="${pid}" ${pid === selProv ? 'selected' : ''}>${esc(AF_PROVIDER_META[pid].label)}</option>`
          ).join('')}
        </select>
      </label>
      <label>Model
        <select id="af-model-select" ${busy ? 'disabled' : ''}>
          ${models.map((m) => `<option value="${esc(m)}" ${m === afProvState.selectedModel ? 'selected' : ''}>${esc(m)}</option>`).join('')}
          <option value="__custom__">Custom model ID…</option>
        </select>
      </label>
    </div>
    <input id="af-model-custom" type="text" placeholder="Enter custom model ID…" hidden ${busy ? 'disabled' : ''}>
    <form class="prov-form" id="af-prov-form">
      <input id="af-prov-key" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(meta.placeholder)}" ${busy ? 'disabled' : ''}>
      <button class="btn primary small" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Checking…' : st?.configured ? 'Replace' : 'Add'}</button>
    </form>
    <p class="muted small">${meta.help}</p>
    ${afProvState.error ? `<p class="error">${esc(afProvState.error)}</p>` : ''}
    ${st?.configured ? '<button class="btn small danger-outline" id="af-prov-remove" type="button">Remove</button>' : ''}
  </div>`;
}

function renderProviders(): void {
  const st = provState;
  const cards = providers.map((p) => {
    const meta = PROVIDERS[p.id];
    const busy = st.busy === p.id;
    const err = st.error?.id === p.id ? `<p class="error">${esc(st.error.msg)}</p>` : '';
    return `<div class="prov-card ${p.configured ? 'on' : ''}">
      <div class="prov-head">
        <span class="prov-icon">${meta.icon}</span>
        <div class="prov-title"><b>${meta.name}</b><span class="muted">by ${meta.by}</span></div>
        ${providerBadge(p)}
      </div>
      <div class="prov-models">${esc(meta.models)}</div>
      <form class="prov-form" data-provider="${p.id}">
        <input type="password" name="key" autocomplete="off" spellcheck="false" placeholder="${esc(meta.placeholder)}" ${busy ? 'disabled' : ''}>
        <button class="btn primary small" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Checking…' : p.configured ? 'Replace' : 'Add'}</button>
      </form>
      <p class="muted small">${meta.help}</p>
      ${err}
      ${p.configured ? `<button class="btn small danger-outline" data-disconnect="${p.id}">Remove</button>` : ''}
    </div>`;
  }).join('');
  $('#prov-notice').textContent = st.notice ?? '';
  $('#prov-notice').hidden = !st.notice;
  $('#prov-grid').innerHTML = cards;
  renderAfProvider();
  renderAfChannelCards();
}

function stopWaPoll(): void {
  if (afChanState.waPollTimer !== null) {
    clearInterval(afChanState.waPollTimer);
    afChanState.waPollTimer = null;
  }
}

function syncWaPoll(): void {
  const st = afChannels?.whatsapp.status;
  const shouldPoll = currentView === 'providers' && (st === 'pairing' || st === 'connecting');
  if (!shouldPoll) {
    stopWaPoll();
    return;
  }
  if (afChanState.waPollTimer !== null) return;
  afChanState.waPollTimer = window.setInterval(() => {
    void pollWhatsappStatus();
  }, 2000);
}

async function pollWhatsappStatus(): Promise<void> {
  if (currentView !== 'providers') {
    stopWaPoll();
    return;
  }
  const wasConnected = Boolean(afChannels?.whatsapp.connected);
  try {
    await loadAfChannels();
  } catch {
    return;
  }
  renderAfWhatsappCard();
  syncWaPoll();
  if (!wasConnected && afChannels?.whatsapp.connected) {
    provState.notice = 'WhatsApp connected! The WhatsApp button on the Agent Father page is now active.';
    $('#prov-notice').textContent = provState.notice;
    $('#prov-notice').hidden = false;
  }
}

function renderAfTelegramCard(): void {
  const slot = $('#af-tg-slot');
  const tg = afChannels?.telegram;
  const gwOk = afChannels?.gateway_reachable ?? true;
  const busy = afChanState.tgBusy;
  const mode = afChanState.tgMode;
  const badge = !tg?.configured
    ? '<span class="badge inactive">Not connected</span>'
    : tg.active
      ? `<span class="badge active">Active · @${esc(tg.bot_username ?? '')}</span>`
      : !gwOk
        ? '<span class="badge unhealthy">Gateway offline</span>'
        : '<span class="badge starting">Connecting…</span>';
  const info = tg?.configured && tg.bot_username
    ? `Bot: <b>@${esc(tg.bot_username)}</b>${tg.deep_link ? ` · <a href="${esc(tg.deep_link)}" target="_blank" rel="noopener">Open in Telegram ↗</a>` : ''}`
    : 'Control Agent Father from your own Telegram bot';
  const pairedHtml = tg?.paired_users?.length
    ? `<div class="af-paired-list"><span class="muted small">Paired:</span>${tg.paired_users.map((pu) =>
        `<span class="af-paired-pill">${esc(pu.username ? `@${pu.username}` : pu.name || pu.id)}<button type="button" title="Revoke access" data-tg-revoke="${esc(pu.id)}">✕</button></span>`
      ).join('')}</div>`
    : '';
  const allowValue = (tg?.allowed_users ?? []).join(', ');
  const errMsg = afChanState.tgError || tg?.last_error;

  slot.innerHTML = `<div class="prov-card ${tg?.active ? 'on' : ''}">
    <div class="prov-head">
      <span class="prov-icon">${ICON_TELEGRAM}</span>
      <div class="prov-title"><b>Telegram</b><span class="muted">Agent Father bot</span></div>
      ${badge}
    </div>
    <div class="prov-models">${info}</div>
    <form class="prov-form" id="af-tg-form">
      <input id="af-tg-token" type="password" autocomplete="off" spellcheck="false" placeholder="123456789:AA…" ${busy ? 'disabled' : ''}>
      <button class="btn primary small" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Checking…' : tg?.configured ? 'Replace' : 'Add'}</button>
    </form>
    <p class="muted small">Create a dedicated bot with <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> (<code>/newbot</code>) for Agent Father.</p>
    <div class="af-chan-access">
      <label>Who can control Agent Father
        <select id="af-tg-mode" ${busy ? 'disabled' : ''}>
          <option value="pairing" ${mode === 'pairing' ? 'selected' : ''}>Paired via dashboard button &amp; allowlist (recommended)</option>
          <option value="allowlist" ${mode === 'allowlist' ? 'selected' : ''}>Allowed Telegram IDs only</option>
          <option value="open" ${mode === 'open' ? 'selected' : ''}>Open (anyone with bot link)</option>
        </select>
      </label>
      <div class="af-chan-row" ${mode === 'open' ? 'hidden' : ''}>
        <input id="af-tg-allowed" type="text" value="${esc(allowValue)}" placeholder="Allowed numeric IDs (optional, e.g. 123456789)" ${busy ? 'disabled' : ''}>
        ${tg?.configured ? `<button class="btn small" id="af-tg-save-access" type="button" ${busy ? 'disabled' : ''}>Save</button>` : ''}
      </div>
      ${pairedHtml}
    </div>
    ${errMsg ? `<p class="error">${esc(errMsg)}</p>` : ''}
    ${tg?.configured ? `<div class="af-chan-row">
      <button class="btn small danger-outline" id="af-tg-remove" type="button" ${busy ? 'disabled' : ''}>Remove</button>
      ${mode === 'pairing' ? `<button class="btn small" id="af-tg-rotate" type="button" ${busy ? 'disabled' : ''}>Rotate link</button>` : ''}
    </div>` : ''}
  </div>`;
}

function renderAfWhatsappCard(force = false): void {
  const slot = $('#af-wa-slot');
  const wa = afChannels?.whatsapp;
  const gwOk = afChannels?.gateway_reachable ?? true;
  const busy = afChanState.waBusy;
  const mode = afChanState.waMode;
  const status = wa?.status ?? 'disconnected';
  const renderKey = JSON.stringify([
    gwOk, status, wa?.connected, wa?.qr, wa?.phone, wa?.name,
    wa?.error, afChanState.waError, mode, wa?.allowed_users, busy,
  ]);
  if (!force && renderKey === afChanState.lastWaRenderKey && slot.innerHTML !== '') {
    return;
  }
  afChanState.lastWaRenderKey = renderKey;

  const badge = !gwOk
    ? '<span class="badge unhealthy">Gateway offline</span>'
    : status === 'connected'
      ? `<span class="badge active">Active · +${esc(wa?.phone ?? '')}</span>`
      : status === 'pairing' || status === 'connecting'
        ? '<span class="badge starting">Waiting for QR scan</span>'
        : status === 'expired' || status === 'error'
          ? '<span class="badge failed">Disconnected</span>'
          : '<span class="badge inactive">Not connected</span>';

  const info = status === 'connected' && wa?.phone
    ? `Linked: <b>+${esc(wa.phone)}</b>${wa.name ? ` (${esc(wa.name)})` : ''}`
    : status === 'pairing'
      ? 'Scan the QR code below with WhatsApp on your phone'
      : status === 'connecting'
        ? 'Connecting to WhatsApp Web gateway…'
        : 'Link WhatsApp Web via QR code to control Agent Father';

  let qrHtml = '';
  if (status === 'pairing' && wa?.qr) {
    qrHtml = `<div class="af-wa-qr">${qrSvg(wa.qr, 'L')}
      <p class="small">Open WhatsApp → <b>Linked Devices</b> → <b>Link a Device</b> and scan.</p>
    </div>`;
  } else if (status === 'pairing' || status === 'connecting') {
    qrHtml = '<p class="muted small">Generating WhatsApp QR code…</p>';
  }

  const allowValue = (wa?.allowed_users ?? []).join(', ');
  const errMsg = afChanState.waError || wa?.error;

  slot.innerHTML = `<div class="prov-card ${wa?.active ? 'on' : ''}">
    <div class="prov-head">
      <span class="prov-icon">${ICON_WHATSAPP}</span>
      <div class="prov-title"><b>WhatsApp</b><span class="muted">Agent Father gateway</span></div>
      ${badge}
    </div>
    <div class="prov-models">${info}</div>
    ${qrHtml}
    <div class="af-chan-access">
      <label>Who can control Agent Father
        <select id="af-wa-mode" ${busy ? 'disabled' : ''}>
          <option value="self_chat" ${mode === 'self_chat' ? 'selected' : ''}>Self-chat only (your linked phone — recommended)</option>
          <option value="allowlist" ${mode === 'allowlist' ? 'selected' : ''}>Allowed phone numbers only</option>
          <option value="open" ${mode === 'open' ? 'selected' : ''}>Open (any direct message)</option>
        </select>
      </label>
      <div class="af-chan-row" ${mode === 'allowlist' ? '' : 'hidden'}>
        <input id="af-wa-allowed" type="text" value="${esc(allowValue)}" placeholder="Numbers with country code (e.g. 201012345678)" ${busy ? 'disabled' : ''}>
      </div>
      ${wa?.connected ? `<div class="af-chan-row"><button class="btn small" id="af-wa-save-access" type="button" ${busy ? 'disabled' : ''}>Save access</button></div>` : ''}
    </div>
    ${errMsg ? `<p class="error">${esc(errMsg)}</p>` : ''}
    <div class="af-chan-row">
      ${status === 'connected' && wa?.deep_link
        ? `<a class="btn primary small" href="${esc(wa.deep_link)}" target="_blank" rel="noopener">Open in WhatsApp</a>
           <button class="btn small danger-outline" id="af-wa-disconnect" type="button" ${busy ? 'disabled' : ''}>Disconnect</button>`
        : status === 'pairing' || status === 'connecting'
          ? `<button class="btn small" id="af-wa-connect" type="button" ${busy ? 'disabled' : ''}>${busy ? 'Starting…' : 'New QR'}</button>
             <button class="btn small danger-outline" id="af-wa-disconnect" type="button" ${busy ? 'disabled' : ''}>Cancel</button>`
          : `<button class="btn primary small" id="af-wa-connect" type="button" ${busy ? 'disabled' : ''}>${busy ? 'Starting…' : 'Connect WhatsApp (QR)'}</button>`}
    </div>
  </div>`;
}

function renderAfChannelCards(): void {
  renderAfTelegramCard();
  renderAfWhatsappCard(true);
  syncWaPoll();
}

async function openProviders(notice: string | null = null): Promise<void> {
  provState.notice = notice;
  provState.error = null;
  afProvState.error = null;
  afChanState.tgError = null;
  afChanState.waError = null;
  showView('providers');
  try {
    await Promise.all([loadProviders(), loadAfProvider(), loadAfChannels().catch(() => null)]);
  } catch (e) {
    $('#prov-grid').innerHTML = `<p class="error">${esc((e as Error).message)}</p>`;
    return;
  }
  renderProviders();
}

async function connectProvider(id: ProviderId, key: string): Promise<void> {
  provState.busy = id;
  provState.error = null;
  renderProviders();
  try {
    providers = await api<ProviderStatus[]>(`/providers/${id}`, {method: 'PUT', body: {key}});
    provState.notice = `${PROVIDERS[id].name} is connected. Its models now appear when you create an agent.`;
  } catch (err) {
    provState.error = {id, msg: (err as Error).message};
  }
  provState.busy = null;
  renderProviders();
}

async function disconnectProvider(id: ProviderId): Promise<void> {
  if (!confirm(`Remove ${PROVIDERS[id].name}? New agents can no longer use it. Running agents keep working until they are switched off and on.`)) return;
  try {
    providers = await api<ProviderStatus[]>(`/providers/${id}`, {method: 'DELETE'});
    provState.notice = `${PROVIDERS[id].name} was removed.`;
  } catch (err) {
    provState.error = {id, msg: (err as Error).message};
  }
  renderProviders();
}

async function connectAfProvider(key: string): Promise<void> {
  const customInput = document.querySelector<HTMLInputElement>('#af-model-custom');
  const modelSelect = document.querySelector<HTMLSelectElement>('#af-model-select');
  const model = modelSelect?.value === '__custom__'
    ? (customInput?.value.trim() ?? '')
    : (modelSelect?.value ?? afProvState.selectedModel);
  afProvState.busy = true;
  afProvState.error = null;
  renderAfProvider();
  try {
    afProvider = await api<AfProviderStatus>('/agent-father/provider', {
      method: 'PUT',
      body: {provider: afProvState.selectedProvider, model, key},
    });
    afProvState.selectedModel = afProvider.model ?? model;
    provState.notice = `Agent Father provider (${AF_PROVIDER_META[afProvState.selectedProvider].label}) is connected.`;
  } catch (err) {
    afProvState.error = (err as Error).message;
  }
  afProvState.busy = false;
  renderProviders();
}

async function disconnectAfProvider(): Promise<void> {
  if (!confirm('Remove the Agent Father provider key? Agent Father will pause until a new key is added.')) return;
  afProvState.busy = true;
  afProvState.error = null;
  renderAfProvider();
  try {
    afProvider = await api<AfProviderStatus>('/agent-father/provider', {method: 'DELETE'});
    provState.notice = 'Agent Father provider was removed.';
  } catch (err) {
    afProvState.error = (err as Error).message;
  }
  afProvState.busy = false;
  renderProviders();
}

function parseCsvField(selector: string, allowSpacesInsideItem = false): string[] {
  const raw = document.querySelector<HTMLInputElement>(selector)?.value ?? '';
  const re = allowSpacesInsideItem ? /[\r\n,;]+/ : /[\s,;]+/;
  return raw.split(re).map((s) => s.trim()).filter(Boolean);
}

async function saveAfTelegram(token?: string): Promise<void> {
  const mode = (document.querySelector<HTMLSelectElement>('#af-tg-mode')?.value as AfTelegramAccessMode) || afChanState.tgMode;
  const allowed_users = parseCsvField('#af-tg-allowed');
  afChanState.tgMode = mode;
  afChanState.tgBusy = true;
  afChanState.tgError = null;
  renderAfTelegramCard();
  try {
    const body: Record<string, unknown> = {access_mode: mode, allowed_users};
    if (token) body.key = token;
    afChannels = await api<AfChannelsStatus>('/agent-father/channels/telegram', {method: 'PUT', body});
    renderAfChannelButtons();
    provState.notice = token
      ? `Telegram (${afChannels.telegram.account ?? 'bot'}) connected! The Telegram button on the Agent Father page is now active.`
      : 'Telegram access settings updated.';
    $('#prov-notice').textContent = provState.notice;
    $('#prov-notice').hidden = false;
  } catch (err) {
    afChanState.tgError = (err as Error).message;
  }
  afChanState.tgBusy = false;
  renderAfTelegramCard();
}

async function rotateAfTelegramLink(): Promise<void> {
  afChanState.tgBusy = true;
  afChanState.tgError = null;
  renderAfTelegramCard();
  try {
    afChannels = await api<AfChannelsStatus>('/agent-father/channels/telegram/rotate-link', {method: 'POST'});
    renderAfChannelButtons();
    provState.notice = 'Generated a fresh Telegram pairing link.';
    $('#prov-notice').textContent = provState.notice;
    $('#prov-notice').hidden = false;
  } catch (err) {
    afChanState.tgError = (err as Error).message;
  }
  afChanState.tgBusy = false;
  renderAfTelegramCard();
}

async function revokeAfTelegramUser(id: string): Promise<void> {
  afChanState.tgBusy = true;
  afChanState.tgError = null;
  renderAfTelegramCard();
  try {
    afChannels = await api<AfChannelsStatus>(`/agent-father/channels/telegram/paired/${encodeURIComponent(id)}`, {method: 'DELETE'});
    renderAfChannelButtons();
  } catch (err) {
    afChanState.tgError = (err as Error).message;
  }
  afChanState.tgBusy = false;
  renderAfTelegramCard();
}

async function disconnectAfTelegram(): Promise<void> {
  if (!confirm('Disconnect Agent Father Telegram bot? The Telegram button will become inactive until reconnected.')) return;
  afChanState.tgBusy = true;
  afChanState.tgError = null;
  renderAfTelegramCard();
  try {
    afChannels = await api<AfChannelsStatus>('/agent-father/channels/telegram', {method: 'DELETE'});
    renderAfChannelButtons();
    provState.notice = 'Agent Father Telegram bot disconnected.';
    $('#prov-notice').textContent = provState.notice;
    $('#prov-notice').hidden = false;
  } catch (err) {
    afChanState.tgError = (err as Error).message;
  }
  afChanState.tgBusy = false;
  renderAfTelegramCard();
}

async function connectAfWhatsapp(): Promise<void> {
  const mode = (document.querySelector<HTMLSelectElement>('#af-wa-mode')?.value as AfWhatsappAccessMode) || afChanState.waMode;
  const allowed_users = parseCsvField('#af-wa-allowed', true);
  afChanState.waMode = mode;
  afChanState.waBusy = true;
  afChanState.waError = null;
  renderAfWhatsappCard(true);
  try {
    afChannels = await api<AfChannelsStatus>('/agent-father/channels/whatsapp/connect', {
      method: 'POST',
      body: {reset: true, access_mode: mode, allowed_users},
    });
    renderAfChannelButtons();
  } catch (err) {
    afChanState.waError = (err as Error).message;
  }
  afChanState.waBusy = false;
  renderAfWhatsappCard(true);
  syncWaPoll();
}

async function saveAfWhatsappAccess(): Promise<void> {
  const mode = (document.querySelector<HTMLSelectElement>('#af-wa-mode')?.value as AfWhatsappAccessMode) || afChanState.waMode;
  const allowed_users = parseCsvField('#af-wa-allowed', true);
  afChanState.waMode = mode;
  afChanState.waBusy = true;
  afChanState.waError = null;
  renderAfWhatsappCard(true);
  try {
    afChannels = await api<AfChannelsStatus>('/agent-father/channels/whatsapp', {
      method: 'PUT',
      body: {access_mode: mode, allowed_users},
    });
    provState.notice = 'WhatsApp access settings updated.';
    $('#prov-notice').textContent = provState.notice;
    $('#prov-notice').hidden = false;
  } catch (err) {
    afChanState.waError = (err as Error).message;
  }
  afChanState.waBusy = false;
  renderAfWhatsappCard(true);
}

async function disconnectAfWhatsapp(): Promise<void> {
  if (afChannels?.whatsapp.connected && !confirm('Disconnect WhatsApp from Agent Father? The WhatsApp button will become inactive until re-linked.')) return;
  afChanState.waBusy = true;
  afChanState.waError = null;
  renderAfWhatsappCard(true);
  try {
    afChannels = await api<AfChannelsStatus>('/agent-father/channels/whatsapp', {method: 'DELETE'});
    renderAfChannelButtons();
    provState.notice = 'Agent Father WhatsApp disconnected.';
    $('#prov-notice').textContent = provState.notice;
    $('#prov-notice').hidden = false;
  } catch (err) {
    afChanState.waError = (err as Error).message;
  }
  afChanState.waBusy = false;
  renderAfWhatsappCard(true);
  syncWaPoll();
}

// qrcode-generator@1.4.4 (loaded from /qrcode.js, bundled at build time).
declare function qrcode(typeNumber: number, errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H'): {
  addData(data: string): void;
  make(): void;
  createSvgTag(cellSize?: number, margin?: number): string;
};

function qrSvg(url: string, ecl: 'L' | 'M' = 'M'): string {
  const qr = qrcode(0, ecl);
  qr.addData(url);
  qr.make();
  return qr.createSvgTag(6, 2);
}

/** Scanning https://t.me/<bot> opens the chat with that bot directly in Telegram. */
function telegramLink(account: string): string | null {
  const user = account.replace(/^@/, '');
  return /^[A-Za-z0-9_]{5,32}$/.test(user) ? `https://t.me/${user}` : null;
}

/** The platform's shared WhatsApp number (digits), when it is linked: every agent answers on it. */
let whatsappNumber: string | null = null;

/** wa.me link that opens the shared number with "Hi <name>! #<code>" ready to send (the code picks the agent). */
function agentWhatsappLink(a: Agent): string | null {
  if (!whatsappNumber || a.restricted) return null;
  return `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(`Hi ${a.name}! #${a.id.slice(0, 8)}`)}`;
}

function renderQr(a: Agent): string {
  const link = telegramLink(a.channel_account);
  const wa = agentWhatsappLink(a);
  const note = a.state === 'active' ? '' : `<p class="error">${esc(a.name)} is ${STATE_LABEL[a.state]}: it will not answer until it is Active.</p>`;
  const tg = link
    ? `<div class="qr">${qrSvg(link)}
    <p>Scan with your phone camera to open the chat with <b>${esc(a.channel_account)}</b>, then tap <b>Start</b>.</p>
    <a class="btn" href="${esc(link)}" target="_blank" rel="noopener">Open in Telegram</a></div>`
    : '<p class="muted">No Telegram bot linked to this agent.</p>';
  const waBlock = wa
    ? `<div class="qr"><h4>Also on WhatsApp</h4>${qrSvg(wa)}
    <p>Scan to chat with <b>${esc(a.name)}</b> on WhatsApp (+${esc(whatsappNumber)}). Send the prefilled message to start, <b>exit</b> to leave.</p>
    <a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">Open in WhatsApp</a></div>`
    : a.restricted && whatsappNumber
      ? '<p class="muted">Not on WhatsApp: this agent only answers some Telegram users.</p>'
      : '';
  return tg + waBlock + note;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`Missing element ${sel}`);
  return el;
};

const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c] as string);

function formatChatText(raw: string): string {
  let out = esc(raw);
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  return out;
}

let csrfToken = '';

async function api<T>(path: string, opts: {method?: string; body?: unknown} = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = {'content-type': 'application/json'};
  if (method !== 'GET' && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }
  const r = await fetch('/api' + path, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (r.status === 401) {
    location.href = '/login';
    throw new Error('Not signed in');
  }
  const data = (await r.json().catch(() => ({}))) as T & {detail?: string};
  if (!r.ok) throw new Error(data.detail ?? `Request failed (${r.status})`);
  return data;
}

const STATE_LABEL: Record<AgentState, string> = {
  starting: 'Starting', active: 'Active', unhealthy: 'Unhealthy', stopping: 'Stopping', inactive: 'Inactive', failed: 'Failed', delete_failed: 'Delete failed',
};

let agents: Agent[] = [];
let side: Side | null = null;

// ---------------------------------------------------------------- agent sharing (radial menu + channel links)
type ShareChannel = 'whatsapp' | 'telegram' | 'email';

interface SharePayload {
  url: string | null;
  channelLabel: string;
  whatsappUrl: string;
  telegramUrl: string | null;
  mailtoUrl: string;
  gmailUrl: string;
  plainText: string;
}

let shareMenu: {agentId: string; anchorEl: HTMLElement} | null = null;
let shareToastTimer: number | null = null;
let shareToastPayload: SharePayload | null = null;

function agentShareUrl(a: Agent): string | null {
  if (a.channel_type === 'telegram') return telegramLink(a.channel_account);
  const digits = a.channel_account.replace(/\D+/g, '');
  return /^\d{7,15}$/.test(digits) ? `https://wa.me/${digits}` : null;
}

function buildAgentSharePayload(a: Agent): SharePayload {
  const url = agentShareUrl(a);
  const channelLabel = a.channel_type === 'telegram' ? 'Telegram' : 'WhatsApp';
  const companyName = company?.name?.trim() || '';
  const header = companyName ? `${a.name} (${companyName})` : a.name;
  const roleLine = a.job.trim();

  const waChat = agentWhatsappLink(a);
  const waLines = [`*${header}*`];
  if (roleLine) waLines.push(roleLine);
  if (url) waLines.push('', `Chat on ${channelLabel}:`, url);
  if (waChat) waLines.push('', 'Chat on WhatsApp:', waChat);
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(waLines.join('\n'))}`;

  const tgText = roleLine ? `${header} — ${roleLine}` : header;
  const telegramUrl = url
    ? `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(tgText)}`
    : null;

  const subject = `Chat with ${a.name}${companyName ? ` · ${companyName}` : ''}`;
  const emailLines = [
    'Hi,',
    '',
    `I'm sharing ${a.name}${companyName ? ` from ${companyName}` : ''} with you:`,
  ];
  if (roleLine) emailLines.push(roleLine);
  if (url) {
    emailLines.push('', `Start chatting on ${channelLabel}:`, url);
    if (a.channel_type === 'telegram') {
      emailLines.push('(Open the link in Telegram and tap Start to begin.)');
    }
  }
  if (waChat) {
    emailLines.push('', 'Or chat on WhatsApp (send the prefilled message):', waChat);
  }
  const mailtoUrl = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(emailLines.join('\r\n'))}`;
  const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(emailLines.join('\n'))}`;
  const plainText = `${subject}\n\n${emailLines.join('\n')}`;

  return {url, channelLabel, whatsappUrl, telegramUrl, mailtoUrl, gmailUrl, plainText};
}

function copyTextSyncFallback(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus({preventScroll: true});
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (copyTextSyncFallback(text)) return true;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard blocked or unavailable.
  }
  return false;
}

function hideShareToast(): void {
  if (shareToastTimer !== null) {
    clearTimeout(shareToastTimer);
    shareToastTimer = null;
  }
  shareToastPayload = null;
  const toast = $('#share-toast');
  toast.hidden = true;
  toast.innerHTML = '';
}

function showShareToast(
  title: string,
  sub: string,
  payload: SharePayload | null,
  opts: {showGmail?: boolean} = {},
): void {
  if (shareToastTimer !== null) {
    clearTimeout(shareToastTimer);
    shareToastTimer = null;
  }
  shareToastPayload = payload;
  const toast = $('#share-toast');
  const actions: string[] = [];
  if (payload && opts.showGmail) {
    actions.push(`<a class="share-toast-btn primary" href="${esc(payload.gmailUrl)}" target="_blank" rel="noopener noreferrer">Open in Gmail ↗</a>`);
  }
  if (payload) {
    actions.push('<button type="button" class="share-toast-btn" data-toast-copy="invite">Copy invite</button>');
  }
  if (payload?.url) {
    actions.push('<button type="button" class="share-toast-btn" data-toast-copy="link">Copy link</button>');
  }
  toast.innerHTML = `
    <div class="share-toast-head">
      <div>
        <div><b>${esc(title)}</b></div>
        ${sub ? `<div class="share-toast-sub">${esc(sub)}</div>` : ''}
      </div>
      <button type="button" class="share-toast-close" data-toast-close aria-label="Dismiss">✕</button>
    </div>
    ${actions.length ? `<div class="share-toast-actions">${actions.join('')}</div>` : ''}
  `;
  toast.hidden = false;
  shareToastTimer = window.setTimeout(hideShareToast, 8000);
}

function closeShareMenu(restoreFocus = false): void {
  const prev = shareMenu;
  shareMenu = null;
  document.querySelectorAll<HTMLElement>('.is-sharing').forEach((el) => {
    el.classList.remove('is-sharing');
    el.setAttribute('aria-expanded', 'false');
  });
  const layer = $('#share-radial-layer');
  layer.classList.remove('is-open');
  layer.hidden = true;
  layer.innerHTML = '';
  if (restoreFocus && prev) {
    const target = prev.anchorEl.isConnected
      ? prev.anchorEl
      : document.querySelector<HTMLElement>(`tr[data-id="${prev.agentId}"] button[data-act="share"]`);
    target?.focus();
  }
}

function openShareMenu(agentId: string, anchorEl: HTMLElement): void {
  if (shareMenu?.agentId === agentId && shareMenu.anchorEl === anchorEl) {
    closeShareMenu();
    return;
  }
  const a = agents.find((x) => x.id === agentId);
  if (!a) return;
  closeShareMenu();

  shareMenu = {agentId, anchorEl};
  anchorEl.classList.add('is-sharing');
  anchorEl.setAttribute('aria-expanded', 'true');

  const rect = anchorEl.getBoundingClientRect();
  const cx = Math.max(126, Math.min(window.innerWidth - 126, rect.left + rect.width / 2));
  const cy = Math.max(122, Math.min(window.innerHeight - 154, rect.top + rect.height / 2));

  const captionParts = [`Share ${a.name}`];
  if (a.restricted) captionParts.push('🔒 Allowlist');
  if (a.state !== 'active') captionParts.push(STATE_LABEL[a.state] ?? a.state);

  const layer = $('#share-radial-layer');
  layer.innerHTML = `
    <div class="share-radial-backdrop" data-share-close></div>
    <div class="share-radial-anchor" style="left:${cx}px;top:${cy}px">
      <div class="share-radial-dial" role="menu" aria-label="Share ${esc(a.name)}">
        <button type="button" class="share-radial-hub" data-share-close aria-label="Close share menu" title="Close">✕</button>
        <button type="button" role="menuitem" class="share-radial-item is-wa" data-share-via="whatsapp" style="--tx:0px;--ty:-68px">
          <span class="share-radial-btn">${SHARE_ICON_WA}</span>
          <span class="share-radial-label">WhatsApp</span>
        </button>
        <button type="button" role="menuitem" class="share-radial-item is-tg" data-share-via="telegram" style="--tx:-60px;--ty:35px">
          <span class="share-radial-btn">${SHARE_ICON_TG}</span>
          <span class="share-radial-label">Telegram</span>
        </button>
        <button type="button" role="menuitem" class="share-radial-item is-email" data-share-via="email" style="--tx:60px;--ty:35px">
          <span class="share-radial-btn">${SHARE_ICON_EMAIL}</span>
          <span class="share-radial-label">Email</span>
        </button>
      </div>
      <div class="share-radial-caption">${esc(captionParts.join(' · '))}</div>
    </div>
  `;
  layer.hidden = false;
  requestAnimationFrame(() => {
    if (shareMenu?.agentId === agentId) {
      layer.classList.add('is-open');
    }
  });
}

function shareAgentVia(channel: ShareChannel): void {
  if (!shareMenu) return;
  const targetId = shareMenu.agentId;
  const a = agents.find((x) => x.id === targetId);
  closeShareMenu();
  if (!a) {
    showShareToast('Agent unavailable', 'This agent is no longer in the list.', null);
    return;
  }
  const payload = buildAgentSharePayload(a);
  const restrictionHint = a.restricted
    ? 'Allowlist active — only approved Telegram user IDs can message it.'
    : (a.state !== 'active' ? `${a.name} is ${STATE_LABEL[a.state] ?? a.state} right now.` : '');

  if (channel === 'whatsapp') {
    window.open(payload.whatsappUrl, '_blank', 'noopener,noreferrer');
    showShareToast(
      `Sharing ${a.name} on WhatsApp`,
      restrictionHint || (payload.url ? `Direct link included: ${payload.url}` : 'Agent details prepared for WhatsApp.'),
      payload,
    );
    return;
  }

  if (channel === 'telegram') {
    if (payload.telegramUrl) {
      window.open(payload.telegramUrl, '_blank', 'noopener,noreferrer');
      showShareToast(
        `Sharing ${a.name} on Telegram`,
        restrictionHint || `Choose a contact or group to forward ${a.channel_account}.`,
        payload,
      );
    } else {
      void copyTextSafe(payload.plainText);
      showShareToast(
        `No bot link yet for ${a.name}`,
        'Copied the agent summary to your clipboard instead.',
        payload,
      );
    }
    return;
  }

  // Copy synchronously before mailto: in case the OS mail dialog takes window focus.
  const copiedSync = copyTextSyncFallback(payload.plainText);

  const mailLink = document.createElement('a');
  mailLink.href = payload.mailtoUrl;
  mailLink.style.display = 'none';
  document.body.appendChild(mailLink);
  mailLink.click();
  mailLink.remove();

  const handleEmailToast = (copied: boolean): void => {
    const subParts = [
      copied ? 'Invite copied to clipboard.' : 'No email app opened? Use Gmail or Copy invite below.',
      restrictionHint,
    ].filter(Boolean);
    showShareToast(`Email invite ready for ${a.name}`, subParts.join(' '), payload, {showGmail: true});
  };
  if (copiedSync) {
    handleEmailToast(true);
  } else {
    void copyTextSafe(payload.plainText).then(handleEmailToast);
  }
}

function timeAgo(iso: string | null): string {
  if (!iso) return '<span class="muted">—</span>';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.max(s, 0)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleString();
}

function featureTags(f?: AgentFeatures): string[] {
  if (!f) return [];
  const tags: string[] = [];
  if (f.memory) tags.push('memory');
  if (f.web_search) tags.push('web search');
  if (f.auto_escalate) tags.push('auto-escalate');
  if (f.response_style && f.response_style !== 'balanced') tags.push(f.response_style);
  return tags;
}

function renderAgents(): void {
  $('#empty').hidden = agents.length > 0;
  $('#table thead').hidden = agents.length === 0;
  const selected = side ? side.agentId : null;
  const sharingId = shareMenu && currentView === 'agents' ? shareMenu.agentId : null;
  $('#rows').innerHTML = agents.map((a) => {
    const locked = a.busy || a.state === 'starting' || a.state === 'stopping' || a.state === 'delete_failed';
    const isSharing = sharingId === a.id;
    const skCount = a.skills_count ?? 0;
    const fTags = featureTags(a.features);
    const extraMeta = [
      skCount > 0 ? `${skCount} skill${skCount === 1 ? '' : 's'}` : '',
      ...fTags,
    ].filter(Boolean).join(' · ');
    return `
    <tr data-id="${a.id}" class="${selected === a.id ? 'selected' : ''}">
      <td><div class="a-name">${esc(a.name)}</div><div class="a-job" title="${esc(a.job)}">${esc(a.job)}</div>
          <div class="a-meta">${RUNTIME_LABEL[a.runtime] ?? a.runtime} · ${esc(MODEL_LABEL[a.model] ?? a.model)}${a.restricted ? ' · 🔒 allowlist' : ''}${extraMeta ? ' · ' + esc(extraMeta) : ''}</div></td>
      <td class="chan">${esc(a.channel_account || '—')}<small>${a.channel_type === 'telegram' ? 'Telegram' : 'WhatsApp'}</small></td>
      <td><span class="badge ${a.state}">${STATE_LABEL[a.state] ?? a.state}</span>
          ${(a.state === 'failed' || a.state === 'unhealthy' || a.state === 'delete_failed') && a.state_reason ? `<div class="reason">${esc(a.state_reason)}</div>` : ''}</td>
      <td>${timeAgo(a.last_message_at)}</td>
      <td><button class="switch" role="switch" aria-label="Turn ${esc(a.name)} ${a.enabled ? 'off' : 'on'}"
           aria-checked="${a.enabled}" data-act="switch" ${locked ? 'disabled' : ''}></button></td>
      <td><div class="actions">
        <button class="btn small" data-act="edit" ${locked ? 'disabled' : ''}>Edit</button>
        ${a.channel_type === 'telegram' && a.channel_account ? '<button class="btn small" data-act="qr">QR</button>' : ''}
        <button class="btn small ${isSharing ? 'is-sharing' : ''}" data-act="share" aria-haspopup="menu" aria-expanded="${isSharing ? 'true' : 'false'}">Share</button>
        <button class="btn small" data-act="log">Log</button>
        <button class="btn small" data-act="delete" ${a.busy ? 'disabled' : ''}>Delete</button>
      </div></td>
    </tr>`;
  }).join('');
}

async function refresh(): Promise<void> {
  try {
    agents = await api<Agent[]>('/agents');
    renderAgents();
  } catch (e) {
    console.error(e);
  }
  if (side) void renderAgentSide();
}

// ---------------------------------------------------------------- side panel (log / qr)
function openSide(title: string): void {
  $('#side').hidden = false;
  $('#side-title').textContent = title;
}

function closeSide(): void {
  side = null;
  $('#side').hidden = true;
  renderAgents();
}

function renderLog(a: AgentDetail): string {
  const rows = a.events.map((e) => `
    <div><span class="t">${new Date(e.timestamp).toLocaleTimeString()}</span>
    <span class="${e.state === 'failed' ? 'failed' : ''}">${esc(e.type)}${e.state ? ' · ' + esc(e.state) : ''}${e.duration_ms != null ? ` · ${e.duration_ms} ms` : ''}${e.result ? ' — ' + esc(e.result) : ''}</span></div>`);
  return `<div class="log">${rows.join('') || '<span class="muted">No events yet.</span>'}</div>`;
}

async function renderAgentSide(): Promise<void> {
  if (!side) return;
  const {agentId, mode} = side;
  let a: AgentDetail;
  try {
    a = await api<AgentDetail>(`/agents/${agentId}`);
  } catch (e) {
    $('#side-body').innerHTML = `<p class="error">${esc((e as Error).message)}</p>`;
    return;
  }
  if (!side || side.mode !== mode || side.agentId !== agentId) return;
  const html = mode === 'qr' ? renderQr(a) : renderLog(a);
  const body = $('#side-body');
  if (body.innerHTML !== html) body.innerHTML = html;
}

// ---------------------------------------------------------------- Hermes Agent Father workspace
function renderProposalDetails(p: AfProposal): string {
  const pay = p.payload;
  const rows: Array<[string, string]> = [];
  if (p.action_type === 'create') {
    const cfg = (pay.config ?? {}) as Partial<AgentConfig>;
    const sks = (pay.skills ?? []) as SkillEntry[];
    const feats = (pay.features ?? {}) as AgentFeatures;
    if (cfg.name) rows.push(['Name', cfg.name]);
    if (cfg.job) rows.push(['Job', cfg.job]);
    if (cfg.runtime) rows.push(['Runtime', RUNTIME_LABEL[cfg.runtime] ?? cfg.runtime]);
    if (cfg.model) rows.push(['Model', MODEL_LABEL[cfg.model] ?? cfg.model]);
    if (cfg.instructions) rows.push(['Instructions', cfg.instructions]);
    if (cfg.prohibited_tasks?.length) rows.push(['Red lines', cfg.prohibited_tasks.join('; ')]);
    if (sks.length) rows.push(['Skills', sks.map((s) => s.name).join(', ')]);
    const fList = featureTags(feats);
    if (fList.length) rows.push(['Features', fList.join(', ')]);
  } else if (p.action_type === 'edit') {
    const patch = (pay.patch ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      rows.push([k, Array.isArray(v) ? v.join(', ') : String(v ?? '')]);
    }
  } else if (p.action_type === 'skills') {
    const sks = (pay.skills ?? []) as SkillEntry[];
    rows.push(['Operation', String(pay.operation ?? 'update')]);
    rows.push(['Skills', sks.length ? sks.map((s) => `${s.name} (${s.enabled ? 'on' : 'off'})`).join(', ') : 'None']);
  } else if (p.action_type === 'features') {
    const feats = (pay.features ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(feats)) {
      rows.push([k, String(v)]);
    }
  }
  if (!rows.length) return '';
  return `<dl class="af-prop-details">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}

function renderProposalCard(p: AfProposal): string {
  const applying = afApplyingProposal.has(p.id);
  const typeCls = p.action_type === 'delete' ? 'delete' : '';
  const statusBadge = p.status === 'applied'
    ? '<span class="badge active">Applied</span>'
    : p.status === 'rejected'
      ? '<span class="badge inactive">Dismissed</span>'
      : '<span class="badge starting">Pending confirmation</span>';
  const tokenField = p.status === 'pending' && p.action_type === 'create'
    ? `<div class="af-prop-token">
        <span>Telegram bot token (sent straight to secrets store)</span>
        <div class="helper">${qrSvg('https://t.me/BotFather')}<span>Create or pick a bot with <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> (<code>/newbot</code>) and paste its token below.</span></div>
        <input type="password" data-prop-token="${p.id}" autocomplete="off" spellcheck="false" placeholder="123456789:AA…" ${applying ? 'disabled' : ''}>
      </div>`
    : '';
  const createdAgent = p.status === 'applied' && p.action_type === 'create' && p.agent_id
    ? agents.find((x) => x.id === p.agent_id)
    : undefined;
  const shareAction = createdAgent
    ? `<div class="af-prop-applied-actions">
        <button class="btn small" type="button" data-share-agent="${esc(createdAgent.id)}" aria-haspopup="menu" aria-expanded="false">Share ${esc(createdAgent.name)}</button>
      </div>`
    : '';
  const buttons = p.status === 'pending'
    ? `<div class="row-btns">
        <button class="btn small" type="button" data-prop-reject="${p.id}" ${applying ? 'disabled' : ''}>Dismiss</button>
        <button class="btn small ${p.action_type === 'delete' ? 'danger' : 'primary'}" type="button" data-prop-apply="${p.id}" ${applying ? 'disabled' : ''}>${applying ? 'Applying…' : 'Approve & Apply'}</button>
      </div>`
    : `${p.result_note ? `<p class="muted small">${esc(p.result_note)}</p>` : ''}${shareAction}`;
  return `<div class="af-proposal-card ${p.status}">
    <div class="af-prop-top">
      <span class="af-prop-type ${typeCls}">${esc(p.action_type)}</span>
      ${statusBadge}
    </div>
    <div class="af-prop-title">${esc(p.title)}</div>
    <p class="af-prop-summary">${esc(p.summary)}</p>
    ${renderProposalDetails(p)}
    ${tokenField}
    ${buttons}
  </div>`;
}

function renderAfSetupNotice(): void {
  const el = $('#af-setup-notice');
  if (!company) {
    el.innerHTML = 'First step: describe your company in <a href="#company">Company</a> so every agent knows who it works for.';
    el.hidden = false;
    return;
  }
  const afReady = afRuntime?.configured ?? afProvider?.configured ?? true;
  if (!afReady) {
    el.innerHTML = 'Connect an <b>Agent Father</b> AI provider key in <a href="#providers">Model providers</a> to start chatting.';
    el.hidden = false;
    return;
  }
  if (providers.length && !providers.some((p) => p.configured && p.id !== 'tavily')) {
    el.innerHTML = 'Connect an agent model key (Claude, Gemini, or Groq) in <a href="#providers">Model providers</a> so Agent Father can deploy new agents.';
    el.hidden = false;
    return;
  }
  el.hidden = true;
  el.textContent = '';
}

function renderAfRuntime(): void {
  const badge = $('#af-rt-badge');
  const rt = afRuntime;
  if (!rt || !rt.configured) {
    badge.hidden = true;
    return;
  }
  const provLabel = rt.provider ? (AF_PROVIDER_META[rt.provider]?.label ?? rt.provider) : '';
  badge.hidden = false;
  badge.className = rt.running && rt.health === 'healthy' ? 'badge active' : 'badge starting';
  badge.textContent = `${provLabel} · ${rt.model ?? ''}`;
}

function syncQuestionDraft(): void {
  const qid = afChat?.pending_question?.id ?? null;
  if (qid !== afQId) {
    afQId = qid;
    afQStep = 0;
    afQPicked = new Map();
  }
}

function renderAfQuestionDock(): void {
  const dock = $('#af-question-dock');
  syncQuestionDraft();
  const pq = afChat?.pending_question;
  if (!pq || !pq.questions.length || afBusy) {
    dock.hidden = true;
    dock.innerHTML = '';
    return;
  }
  const total = pq.questions.length;
  if (afQStep >= total) afQStep = 0;
  const q = pq.questions[afQStep];
  const picked = afQPicked.get(afQStep) ?? new Set<string>();
  const multiMode = q.multi_select || total > 1;
  const allAnswered = pq.questions.every((_, idx) => (afQPicked.get(idx)?.size ?? 0) > 0);
  const tabs = total > 1
    ? `<div class="af-q-tabs">${pq.questions.map((_, idx) => {
        const ans = (afQPicked.get(idx)?.size ?? 0) > 0;
        return `<button type="button" class="af-q-tab ${idx === afQStep ? 'active' : ''} ${ans ? 'answered' : ''}" data-q-tab="${idx}">Q${idx + 1}</button>`;
      }).join('')}</div>`
    : '';
  const optsHtml = q.options.map((opt, idx) => {
    const isSel = picked.has(opt.label);
    return `<button type="button" class="af-q-opt ${isSel ? 'selected' : ''}" data-q-opt="${idx}">
      <span class="af-q-num">${q.multi_select ? (isSel ? '✓' : '') : idx + 1}</span>
      <span class="af-q-main">
        <span class="af-q-label-row">
          <span class="af-q-label">${esc(opt.label)}</span>
          ${opt.recommended ? '<span class="af-q-rec">Recommended</span>' : ''}
        </span>
        ${opt.description ? `<span class="af-q-desc">${esc(opt.description)}</span>` : ''}
      </span>
    </button>`;
  }).join('');
  const submitBtn = multiMode
    ? `<button type="button" class="btn primary small" id="af-q-submit" ${allAnswered ? '' : 'disabled'}>${total > 1 ? 'Submit answers' : 'Continue'}</button>`
    : '';
  dock.hidden = false;
  dock.innerHTML = `
    <div class="af-q-head">
      <div>
        <div class="af-q-title">${esc(q.question)}</div>
        <div class="af-q-hint">${q.multi_select ? 'Select all that apply' : 'Pick an option or type your own answer below'}</div>
      </div>
      ${tabs}
    </div>
    <div class="af-q-options">${optsHtml}</div>
    <div class="af-q-foot">
      <button type="button" class="af-q-other" id="af-q-other">Type a custom answer below…</button>
      ${submitBtn}
    </div>
  `;
}

function submitQuestionBatch(): void {
  const pq = afChat?.pending_question;
  if (!pq) return;
  if (pq.questions.length === 1) {
    const picked = [...(afQPicked.get(0) ?? [])];
    if (!picked.length) return;
    void sendAfMessage(picked.join(', '));
    return;
  }
  const lines = pq.questions.map((item, idx) => {
    const picked = [...(afQPicked.get(idx) ?? [])];
    return `${item.question}: ${picked.join(', ')}`;
  });
  void sendAfMessage(lines.join('\n'));
}

function loadSavedAfChatId(): string | null {
  try {
    return localStorage.getItem(AF_CHAT_KEY);
  } catch {
    return null;
  }
}

function saveActiveAfChatId(id: string | null): void {
  try {
    if (id) localStorage.setItem(AF_CHAT_KEY, id);
    else localStorage.removeItem(AF_CHAT_KEY);
  } catch {
    // Ignore storage quota or private mode restrictions.
  }
}

function setAfChat(chat: AfChat): void {
  afChat = chat;
  saveActiveAfChatId(chat.id);
}

function renderAfSessions(): void {
  const sel = $<HTMLSelectElement>('#af-session-select');
  const delBtn = $<HTMLButtonElement>('#af-del-chat');
  const newBtn = $<HTMLButtonElement>('#af-new-chat');
  const sessions = afChat?.sessions ?? (afChat
    ? [{id: afChat.id, title: afChat.title, message_count: afChat.messages.length, created_at: afChat.created_at, updated_at: afChat.updated_at}]
    : []);
  sel.innerHTML = sessions.length
    ? sessions.map((s) => {
        const tag = s.channel === 'telegram' ? '[Telegram] ' : s.channel === 'whatsapp' ? '[WhatsApp] ' : '';
        return `<option value="${esc(s.id)}" ${s.id === afChat?.id ? 'selected' : ''}>${esc(tag + s.title)} (${s.message_count})</option>`;
      }).join('')
    : '<option value="">No saved chats</option>';
  sel.disabled = afBusy || !sessions.length;
  delBtn.hidden = sessions.length <= 1;
  delBtn.disabled = afBusy;
  newBtn.disabled = afBusy;
}

function renderAfChat(): void {
  const body = $('#af-chat-body');
  if (!afChat) {
    body.innerHTML = '<div class="msg assistant typing">Loading Agent Father…</div>';
    renderAfSessions();
    renderAfQuestionDock();
    return;
  }
  let html = afChat.messages.map((m) => `<div class="msg ${m.role}">${formatChatText(m.content)}</div>`).join('');
  if (afChat.proposals.length) {
    html += afChat.proposals.map(renderProposalCard).join('');
  }
  if (afBusy) {
    html += '<div class="msg assistant typing">Agent Father is thinking…</div>';
  }
  if (afChatError) {
    html += `<p class="error">${esc(afChatError)}</p>`;
  }
  body.innerHTML = html;
  body.scrollTop = body.scrollHeight;
  $<HTMLButtonElement>('#af-send').disabled = afBusy;
  $<HTMLTextAreaElement>('#af-input').disabled = afBusy;
  renderAfSessions();
  renderAfQuestionDock();
}

async function openAgentFather(): Promise<void> {
  showView('agentfather');
  afChatError = null;
  renderAfSetupNotice();
  renderAfChannelButtons();
  renderAfChat();
  if (afBusy && afChat) {
    const [rt] = await Promise.all([
      api<AfRuntimeStatus>('/agent-father/runtime').catch(() => afRuntime),
      loadAfChannels().catch(() => afChannels),
    ]);
    afRuntime = rt;
    renderAfRuntime();
    renderAfSetupNotice();
    return;
  }
  try {
    const savedId = afChat?.id ?? loadSavedAfChatId();
    const fetchChat = async (): Promise<AfChat> => {
      if (savedId) {
        try {
          return await api<AfChat>(`/agent-father/chats/${savedId}`);
        } catch {
          saveActiveAfChatId(null);
        }
      }
      return await api<AfChat>('/agent-father/chats');
    };
    const [rt, chat] = await Promise.all([
      api<AfRuntimeStatus>('/agent-father/runtime'),
      fetchChat(),
      loadAfChannels().catch(() => null),
    ]);
    afRuntime = rt;
    setAfChat(chat);
  } catch (e) {
    afChatError = (e as Error).message;
  }
  renderAfRuntime();
  renderAfSetupNotice();
  renderAfChannelButtons();
  renderAfChat();
}

async function startNewAfChat(): Promise<void> {
  if (afBusy) return;
  afChatError = null;
  try {
    setAfChat(await api<AfChat>('/agent-father/chats', {method: 'POST'}));
  } catch (e) {
    afChatError = (e as Error).message;
  }
  renderAfChat();
}

async function switchAfChat(chatId: string): Promise<void> {
  if (!chatId || afBusy || chatId === afChat?.id) return;
  afChatError = null;
  try {
    setAfChat(await api<AfChat>(`/agent-father/chats/${chatId}`));
  } catch (e) {
    afChatError = (e as Error).message;
  }
  renderAfChat();
}

async function deleteAfChat(): Promise<void> {
  if (!afChat || afBusy) return;
  const targetId = afChat.id;
  afChatError = null;
  try {
    await api(`/agent-father/chats/${targetId}`, {method: 'DELETE'});
    saveActiveAfChatId(null);
    afChat = null;
    setAfChat(await api<AfChat>('/agent-father/chats'));
  } catch (e) {
    afChatError = (e as Error).message;
  }
  renderAfChat();
}

async function sendAfMessage(text: string): Promise<void> {
  if (!afChat || afBusy || !text.trim()) return;
  afBusy = true;
  afChatError = null;
  const chatId = afChat.id;
  const optimistic = [...afChat.messages, {role: 'user' as const, content: text.trim()}];
  afChat = {...afChat, messages: optimistic};
  renderAfChat();
  try {
    setAfChat(await api<AfChat>(`/agent-father/chats/${chatId}/messages`, {
      method: 'POST',
      body: {message: text.trim()},
    }));
    afRuntime = await api<AfRuntimeStatus>('/agent-father/runtime').catch(() => afRuntime);
    renderAfRuntime();
    void refresh();
  } catch (e) {
    afChatError = (e as Error).message;
    try {
      setAfChat(await api<AfChat>(`/agent-father/chats/${chatId}`));
    } catch {
      // Keep optimistic message visible if refresh fails.
    }
  }
  afBusy = false;
  renderAfChat();
}

async function applyAfProposal(id: string): Promise<void> {
  if (!afChat || afApplyingProposal.has(id)) return;
  const p = afChat.proposals.find((x) => x.id === id);
  if (!p) return;
  const tokenInput = document.querySelector<HTMLInputElement>(`input[data-prop-token="${id}"]`);
  const body = p.action_type === 'create' ? {telegram_token: tokenInput?.value ?? ''} : {};
  afApplyingProposal.add(id);
  afChatError = null;
  renderAfChat();
  try {
    const res = await api<{proposal: AfProposal; agent: Agent | null}>(`/agent-father/proposals/${id}/apply`, {
      method: 'POST',
      body,
    });
    afChat = {
      ...afChat,
      proposals: afChat.proposals.map((item) => (item.id === id ? res.proposal : item)),
    };
    await refresh();
  } catch (e) {
    afChatError = (e as Error).message;
  }
  afApplyingProposal.delete(id);
  renderAfChat();
}

async function rejectAfProposal(id: string): Promise<void> {
  if (!afChat || afApplyingProposal.has(id)) return;
  afApplyingProposal.add(id);
  afChatError = null;
  renderAfChat();
  try {
    const res = await api<{proposal: AfProposal}>(`/agent-father/proposals/${id}/reject`, {method: 'POST'});
    afChat = {
      ...afChat,
      proposals: afChat.proposals.map((item) => (item.id === id ? res.proposal : item)),
    };
  } catch (e) {
    afChatError = (e as Error).message;
  }
  afApplyingProposal.delete(id);
  renderAfChat();
}

// ---------------------------------------------------------------- Edit / Skills / Features Modal
let editingAgentId: string | null = null;
let editingSkills: SkillEntry[] = [];

async function getCatalog(): Promise<CatalogResponse> {
  if (!catalogCache) {
    catalogCache = await api<CatalogResponse>('/skills/catalog');
  }
  return catalogCache;
}

function renderEditSkills(): void {
  const listEl = $('#edit-skills-list');
  if (!editingSkills.length) {
    listEl.innerHTML = '<p class="muted small">No skills attached yet. Add a template from the catalog or create a custom skill below.</p>';
    return;
  }
  listEl.innerHTML = editingSkills.map((sk, idx) => `
    <div class="skill-item" data-skill-idx="${idx}">
      <div class="skill-item-head">
        <div><b>${esc(sk.name)}</b> <span class="muted small"><code>${esc(sk.id)}</code></span></div>
        <div class="row-btns af-head-actions">
          <label class="small"><input type="checkbox" data-skill-toggle="${idx}" ${sk.enabled ? 'checked' : ''}> Enabled</label>
          <button type="button" class="btn small danger-outline" data-skill-del="${idx}">Remove</button>
        </div>
      </div>
      <div class="muted small">${esc(sk.description)}</div>
      <textarea rows="2" data-skill-ins="${idx}">${esc(sk.instructions)}</textarea>
    </div>
  `).join('');
}

async function openEditModal(agentId: string): Promise<void> {
  const dlg = $<HTMLDialogElement>('#edit-agent-dlg');
  const errEl = $('#edit-dlg-err');
  errEl.hidden = true;
  editingAgentId = agentId;
  $('#edit-dlg-title').textContent = 'Loading agent…';
  $('#edit-dlg-body').innerHTML = '<p class="muted">Loading configuration…</p>';
  dlg.showModal();
  try {
    const [detail, cat] = await Promise.all([
      api<AgentDetail>(`/agents/${agentId}`),
      getCatalog(),
    ]);
    catalogCache = await api<CatalogResponse>('/skills/catalog'); // refresh connected providers
    const liveCat = catalogCache ?? cat;
    editingSkills = detail.skills.map((s) => ({...s}));
    $('#edit-dlg-title').textContent = `Edit · ${detail.name}`;
    const modelEntries = Object.entries(liveCat.models).filter(([, id]) => {
      const prov = liveCat.model_providers[id];
      return id === detail.model || liveCat.enabled_providers.includes(prov);
    });
    const f = detail.features ?? {};
    $('#edit-dlg-body').innerHTML = `
      <div class="edit-grid">
        <label class="edit-field">Name<input id="ed-name" value="${esc(detail.name)}" maxlength="40" required></label>
        <label class="edit-field">Role / Job<input id="ed-job" value="${esc(detail.job)}" maxlength="160" required></label>
        <label class="edit-field">Runtime
          <select id="ed-runtime">
            <option value="openclaw" ${detail.runtime === 'openclaw' ? 'selected' : ''}>OpenClaw</option>
            <option value="hermes" ${detail.runtime === 'hermes' ? 'selected' : ''}>Hermes Agent</option>
          </select>
        </label>
        <label class="edit-field">Model
          <select id="ed-model">
            ${modelEntries.map(([label, id]) => `<option value="${esc(id)}" ${id === detail.model ? 'selected' : ''}>${esc(label)}</option>`).join('')}
          </select>
        </label>
      </div>
      <label class="edit-field">Instructions
        <textarea id="ed-instructions" rows="4" maxlength="4000" required>${esc(detail.instructions)}</textarea>
      </label>
      <div class="edit-grid">
        <label class="edit-field">Prohibited tasks (one per line)
          <textarea id="ed-prohibited" rows="3">${esc((detail.prohibited_tasks ?? []).join('\n'))}</textarea>
        </label>
        <label class="edit-field">Allowed Telegram user IDs (comma-separated, empty = anyone)
          <textarea id="ed-allowed" rows="3" placeholder="e.g. 123456789, 987654321">${esc((detail.allowed_users ?? []).join(', '))}</textarea>
        </label>
      </div>
      <div class="edit-section">
        <h4>Platform features</h4>
        <div class="feat-grid">
          <label class="feat-check"><input type="checkbox" id="ft-memory" ${f.memory ? 'checked' : ''}><div><b>Persistent memory</b><small>Remember user context across sessions.</small></div></label>
          <label class="feat-check"><input type="checkbox" id="ft-web" ${f.web_search ? 'checked' : ''}><div><b>Web search (allowlisted)</b><small>Allow built-in web lookup tools.</small></div></label>
          <label class="feat-check"><input type="checkbox" id="ft-reasoning" ${f.reasoning ? 'checked' : ''}><div><b>Structured reasoning</b><small>Think step-by-step on complex prompts.</small></div></label>
          <label class="feat-check"><input type="checkbox" id="ft-escalate" ${f.auto_escalate ? 'checked' : ''}><div><b>Auto-escalation</b><small>Produce structured handoff notes.</small></div></label>
        </div>
        <div class="edit-grid">
          <label class="edit-field">Response style
            <select id="ft-style">
              <option value="balanced" ${(f.response_style ?? 'balanced') === 'balanced' ? 'selected' : ''}>Balanced</option>
              <option value="concise" ${f.response_style === 'concise' ? 'selected' : ''}>Concise</option>
              <option value="detailed" ${f.response_style === 'detailed' ? 'selected' : ''}>Detailed</option>
            </select>
          </label>
          <label class="edit-field">Welcome message (optional)
            <input id="ft-welcome" value="${esc(f.welcome_message ?? '')}" maxlength="500" placeholder="Custom first-message greeting…">
          </label>
        </div>
      </div>
      <div class="edit-section">
        <h4>Skills</h4>
        <div class="skill-list" id="edit-skills-list"></div>
        <div class="skill-add-box">
          <select id="ed-cat-skill">
            <option value="">Choose a skill from catalog…</option>
            ${liveCat.skills.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} — ${esc(s.description)}</option>`).join('')}
          </select>
          <button type="button" class="btn small" id="ed-add-cat">+ Add skill</button>
        </div>
        <div class="custom-skill-box">
          <b class="small">Or add a custom skill</b>
          <div class="edit-grid">
            <input id="cs-id" placeholder="slug-id (e.g. refund-policy)">
            <input id="cs-name" placeholder="Skill name">
          </div>
          <input id="cs-desc" placeholder="Short description (optional)">
          <textarea id="cs-ins" rows="2" placeholder="Skill instructions…"></textarea>
          <button type="button" class="btn small" id="ed-add-custom">+ Add custom skill</button>
        </div>
      </div>
    `;
    renderEditSkills();
  } catch (e) {
    errEl.textContent = (e as Error).message;
    errEl.hidden = false;
  }
}

async function saveEditModal(e: SubmitEvent): Promise<void> {
  e.preventDefault();
  if (!editingAgentId) return;
  const errEl = $('#edit-dlg-err');
  const saveBtn = $<HTMLButtonElement>('#edit-dlg-save');
  errEl.hidden = true;
  saveBtn.disabled = true;

  const prohibited = $<HTMLTextAreaElement>('#ed-prohibited').value
    .split('\n').map((x) => x.trim()).filter(Boolean);
  const allowedRaw = $<HTMLTextAreaElement>('#ed-allowed').value
    .split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
  const welcome = $<HTMLInputElement>('#ft-welcome').value.trim();
  const features: AgentFeatures = {
    memory: $<HTMLInputElement>('#ft-memory').checked,
    web_search: $<HTMLInputElement>('#ft-web').checked,
    reasoning: $<HTMLInputElement>('#ft-reasoning').checked,
    auto_escalate: $<HTMLInputElement>('#ft-escalate').checked,
    response_style: $<HTMLSelectElement>('#ft-style').value as 'balanced' | 'concise' | 'detailed',
  };
  if (welcome) features.welcome_message = welcome;

  try {
    await api(`/agents/${editingAgentId}`, {
      method: 'PATCH',
      body: {
        name: $<HTMLInputElement>('#ed-name').value.trim(),
        job: $<HTMLInputElement>('#ed-job').value.trim(),
        runtime: $<HTMLSelectElement>('#ed-runtime').value,
        model: $<HTMLSelectElement>('#ed-model').value,
        instructions: $<HTMLTextAreaElement>('#ed-instructions').value.trim(),
        prohibited_tasks: prohibited,
        allowed_users: allowedRaw,
        skills: editingSkills,
        features,
      },
    });
    $<HTMLDialogElement>('#edit-agent-dlg').close();
    editingAgentId = null;
    await refresh();
  } catch (err) {
    errEl.textContent = (err as Error).message;
    errEl.hidden = false;
  }
  saveBtn.disabled = false;
}

// ---------------------------------------------------------------- skills library
let library: Library = {tools: [], skills: [], unavailable: []};
let editingSkill: string | null = null; // id of the custom skill being edited, or null for a new one

const usedBy = (n: number) => (n ? `Used by ${n} agent${n > 1 ? 's' : ''}` : 'Not used yet');
const switchBtn = (attr: string, id: string, on: boolean, label: string) =>
  `<button class="switch" type="button" role="switch" aria-checked="${on}" aria-label="${esc(label)}" ${attr}="${esc(id)}"></button>`;

function renderSkills(): void {
  const runtimeLabel: Record<string, string> = {openclaw: 'OpenClaw', hermes: 'Hermes'};
  const keyName: Record<string, string> = {gemini: 'Gemini', tavily: 'Tavily'};
  $('#tool-grid').innerHTML = library.tools.map((t) => {
    const runtimes = (['openclaw', 'hermes'] as const).map((rt) => {
      const state = !t.support[rt] ? 'not supported' : t.ready[rt] ? 'ready' : `needs your ${esc(keyName[t.keys[rt]] ?? t.keys[rt])} key`;
      return `<span class="badge ${t.ready[rt] ? 'active' : 'inactive'}">${runtimeLabel[rt]}: ${state}</span>`;
    }).join(' ');
    const missingKey = (['openclaw', 'hermes'] as const).some((rt) => t.support[rt] && !t.ready[rt]);
    return `<div class="prov-card skill-card ${t.active ? 'on' : ''}">
      <div class="prov-head"><div class="prov-title"><b>${esc(t.name)}</b><span class="muted">${t.default_on ? '' : 'Off by default · '}${usedBy(t.used_by)}</span></div>${switchBtn('data-tool', t.id, t.active, t.name)}</div>
      <p class="skill-desc">${esc(t.description)}</p>
      <div class="skill-badges">${runtimes}</div>
      <p class="muted small">${esc(t.how)}${missingKey ? ' Add keys in <a href="#providers" data-goto="providers">Model providers</a>.' : ''}</p>
      ${t.risk ? `<p class="tool-risk">⚠ ${esc(t.risk)}</p>` : ''}
    </div>`;
  }).join('');
  const active = library.skills.filter((s) => s.active).length;
  $('#skill-grid').innerHTML = `<p class="muted small skill-count">${active} of ${library.skills.length} skills active</p>` + library.skills.map((s) => `
    <div class="prov-card skill-card ${s.active ? 'on' : ''}">
      <div class="prov-head">
        <div class="prov-title"><b>${esc(s.name)}</b><span class="muted">${esc(s.source)} · ${usedBy(s.used_by)}</span></div>
        ${switchBtn('data-skill', s.id, s.active, s.name)}
      </div>
      <p class="skill-desc">${esc(s.description || 'No description.')}</p>
      <details><summary class="muted small">What the agent is told</summary><pre class="skill-ins">${esc(s.instructions)}</pre></details>
      ${s.custom ? `<div class="row-btns skill-actions"><button class="btn small" type="button" data-edit-skill="${esc(s.id)}">Edit</button><button class="btn small danger-outline" type="button" data-del-skill="${esc(s.id)}">Delete</button></div>` : ''}
    </div>`).join('');
  $('#unavail-list').innerHTML = library.unavailable.map((u) => `<div class="unavail-row"><b>${esc(u.name)}</b><span class="muted small">${esc(u.reason)}</span></div>`).join('');
  $('#unavail-h').hidden = library.unavailable.length === 0;
}

function skillsError(err: unknown): void {
  $('#skills-err').textContent = (err as Error).message;
  $('#skills-err').hidden = false;
}

async function openSkills(): Promise<void> {
  showView('skills');
  $('#skills-err').hidden = true;
  try {
    library = await api<Library>('/skills');
    renderSkills();
  } catch (err) {
    skillsError(err);
  }
}

/** Turns a tool or a skill on/off for the account (instant feedback, rolled back on error). */
async function toggleLibrary(kind: 'tools' | 'skills', id: string, active: boolean): Promise<void> {
  const tool = kind === 'tools' ? library.tools.find((t) => t.id === id) : null;
  // Risky tools: the owner decides, knowingly.
  if (active && tool?.risk && !confirm(`Turn on "${tool.name}"?\n\n${tool.risk}`)) return;
  const prev = library;
  library = {...library, [kind]: (library[kind] as {id: string; active: boolean}[]).map((x) => (x.id === id ? {...x, active} : x))} as Library;
  renderSkills();
  try {
    library = await api<Library>(`/skills/${kind === 'tools' ? 'tools/' : ''}${encodeURIComponent(id)}`, {method: 'PUT', body: {active}});
    catalogCache = null; // the agent editor offers only active skills
  } catch (err) {
    library = prev;
    skillsError(err);
  }
  renderSkills();
}

function openSkillForm(id: string | null): void {
  editingSkill = id;
  const s = id ? library.skills.find((x) => x.id === id) : null;
  const f = $<HTMLFormElement>('#skill-form');
  (f.elements.namedItem('name') as HTMLInputElement).value = s?.name ?? '';
  (f.elements.namedItem('description') as HTMLInputElement).value = s?.description ?? '';
  (f.elements.namedItem('instructions') as HTMLTextAreaElement).value = s?.instructions ?? '';
  $('#skill-form-title').textContent = s ? `Edit "${s.name}"` : 'New skill';
  $('#skill-form-err').hidden = true;
  f.hidden = false;
  (f.elements.namedItem('name') as HTMLInputElement).focus();
}

async function saveSkillForm(): Promise<void> {
  const f = $<HTMLFormElement>('#skill-form');
  const data = new FormData(f);
  const body = {name: data.get('name'), description: data.get('description'), instructions: data.get('instructions')};
  $<HTMLButtonElement>('#skill-save').disabled = true;
  try {
    library = await api<Library>(editingSkill ? `/skills/custom/${encodeURIComponent(editingSkill)}` : '/skills/custom', {method: editingSkill ? 'PUT' : 'POST', body});
    catalogCache = null;
    f.hidden = true;
    renderSkills();
  } catch (err) {
    $('#skill-form-err').textContent = (err as Error).message;
    $('#skill-form-err').hidden = false;
  }
  $<HTMLButtonElement>('#skill-save').disabled = false;
}

async function deleteCustomSkill(id: string): Promise<void> {
  const s = library.skills.find((x) => x.id === id);
  if (!confirm(`Delete the skill "${s?.name ?? id}"? Agents that already have it keep their copy.`)) return;
  try {
    library = await api<Library>(`/skills/custom/${encodeURIComponent(id)}`, {method: 'DELETE'});
    catalogCache = null;
    renderSkills();
  } catch (err) {
    skillsError(err);
  }
}

// ---------------------------------------------------------------- company profile
function openCompany(notice: string | null = null): void {
  showView('company');
  const f = $<HTMLFormElement>('#company-form');
  (f.elements.namedItem('name') as HTMLInputElement).value = company?.name ?? '';
  (f.elements.namedItem('domain') as HTMLInputElement).value = company?.domain ?? '';
  (f.elements.namedItem('description') as HTMLTextAreaElement).value = company?.description ?? '';
  $('#company-notice').textContent = notice ?? '';
  $('#company-notice').hidden = !notice;
  $('#company-err').hidden = true;
  $('#company-ok').hidden = true;
}

async function saveCompany(): Promise<void> {
  const f = $<HTMLFormElement>('#company-form');
  const data = new FormData(f);
  const first = company === null;
  const btn = $<HTMLButtonElement>('#company-save');
  btn.disabled = true;
  $('#company-err').hidden = true;
  try {
    const res = await api<{company: Company; agents_updating: number}>('/company', {method: 'PUT', body: {
      name: data.get('name'), domain: data.get('domain'), description: data.get('description'),
      apply_to_agents: data.get('apply_to_agents') === 'on',
    }});
    company = res.company;
    $('#me').textContent = `${$('#me').textContent?.split(' · ')[0] ?? ''} · ${company.name}`;
    $('#company-ok').textContent = res.agents_updating
      ? `Saved. ${res.agents_updating} running agent${res.agents_updating > 1 ? 's are' : ' is'} being updated.`
      : 'Saved. New agents will know your company.';
    $('#company-ok').hidden = false;
    $('#company-notice').hidden = true;
    if (first) {
      // Next onboarding step: the model providers (or Agent Father when the platform already has them).
      const list = await loadProviders().catch(() => [] as ProviderStatus[]);
      if (!list.some((p) => p.configured && p.id !== 'tavily')) void openProviders('Now add your AI model keys: Claude, Gemini or Groq. They are yours only: other accounts never see or use them.');
      else void openAgentFather();
    }
  } catch (err) {
    $('#company-err').textContent = (err as Error).message;
    $('#company-err').hidden = false;
  }
  btn.disabled = false;
}

// ---------------------------------------------------------------- events
$('#open-af').addEventListener('click', () => void openAgentFather());
$('#empty-af').addEventListener('click', (e) => {
  e.preventDefault();
  void openAgentFather();
});
$('#af-setup-notice').addEventListener('click', (e) => {
  const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
  if (!link) return;
  e.preventDefault();
  syncRoute(link.getAttribute('href') ?? '');
});
$('#nav-providers').addEventListener('click', (e) => {
  e.preventDefault();
  void openProviders();
});
$('#nav-skills').addEventListener('click', (e) => {
  e.preventDefault();
  void openSkills();
});
$('#view-skills').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const sw = el.closest<HTMLButtonElement>('[data-skill],[data-tool]');
  if (sw) {
    const isTool = sw.dataset.tool !== undefined;
    void toggleLibrary(isTool ? 'tools' : 'skills', (isTool ? sw.dataset.tool : sw.dataset.skill) as string, sw.getAttribute('aria-checked') !== 'true');
    return;
  }
  const edit = el.closest<HTMLElement>('[data-edit-skill]')?.dataset.editSkill;
  if (edit) return openSkillForm(edit);
  const del = el.closest<HTMLElement>('[data-del-skill]')?.dataset.delSkill;
  if (del) return void deleteCustomSkill(del);
  if (el.closest('[data-goto="providers"]')) {
    e.preventDefault();
    void openProviders();
  }
});
$('#skill-new').addEventListener('click', () => openSkillForm(null));
$('#skill-cancel').addEventListener('click', () => { $('#skill-form').hidden = true; });
$('#skill-form').addEventListener('submit', (e) => {
  e.preventDefault();
  void saveSkillForm();
});
$('#nav-company').addEventListener('click', (e) => {
  e.preventDefault();
  openCompany();
});
$('#company-form').addEventListener('submit', (e) => {
  e.preventDefault();
  void saveCompany();
});
$('#nav-agents').addEventListener('click', (e) => {
  e.preventDefault();
  showView('agents');
});
$('#nav-agentfather').addEventListener('click', (e) => {
  e.preventDefault();
  void openAgentFather();
});
$('#prov-grid').addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('[data-disconnect]')?.dataset.disconnect as ProviderId | undefined;
  if (id) void disconnectProvider(id);
});
$('#prov-grid').addEventListener('submit', (e) => {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>('.prov-form');
  if (!form) return;
  e.preventDefault();
  const input = form.querySelector<HTMLInputElement>('input[name=key]');
  const key = input?.value.trim() ?? '';
  if (input) input.value = '';
  if (key) void connectProvider(form.dataset.provider as ProviderId, key);
});

$('#af-prov-box').addEventListener('change', (e) => {
  const el = e.target as HTMLElement;
  if (el.id === 'af-prov-select') {
    const pid = (el as HTMLSelectElement).value as AfProviderId;
    afProvState.selectedProvider = pid;
    afProvState.selectedModel = AF_PROVIDER_META[pid].models[0];
    afProvState.error = null;
    renderAfProvider();
  } else if (el.id === 'af-model-select') {
    const val = (el as HTMLSelectElement).value;
    const custom = $('#af-model-custom') as HTMLInputElement;
    if (val === '__custom__') {
      custom.hidden = false;
      custom.focus();
    } else {
      custom.hidden = true;
      afProvState.selectedModel = val;
    }
  }
});
$('#af-prov-box').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('#af-prov-key');
  const key = input.value.trim();
  input.value = '';
  if (key) void connectAfProvider(key);
});
$('#af-prov-box').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).id === 'af-prov-remove') {
    void disconnectAfProvider();
  }
});

$('#af-tg-slot').addEventListener('submit', (e) => {
  if ((e.target as HTMLElement).id !== 'af-tg-form') return;
  e.preventDefault();
  const input = $<HTMLInputElement>('#af-tg-token');
  const token = input.value.trim();
  input.value = '';
  if (token) void saveAfTelegram(token);
});
$('#af-tg-slot').addEventListener('change', (e) => {
  const el = e.target as HTMLElement;
  if (el.id === 'af-tg-mode') {
    afChanState.tgMode = (el as HTMLSelectElement).value as AfTelegramAccessMode;
    renderAfTelegramCard();
  }
});
$('#af-tg-slot').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  if (el.id === 'af-tg-save-access') void saveAfTelegram();
  else if (el.id === 'af-tg-remove') void disconnectAfTelegram();
  else if (el.id === 'af-tg-rotate') void rotateAfTelegramLink();
  const revokeId = el.closest<HTMLElement>('[data-tg-revoke]')?.dataset.tgRevoke;
  if (revokeId) void revokeAfTelegramUser(revokeId);
});

$('#af-wa-slot').addEventListener('change', (e) => {
  const el = e.target as HTMLElement;
  if (el.id === 'af-wa-mode') {
    afChanState.waMode = (el as HTMLSelectElement).value as AfWhatsappAccessMode;
    renderAfWhatsappCard(true);
  }
});
$('#af-wa-slot').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  if (el.id === 'af-wa-connect') void connectAfWhatsapp();
  else if (el.id === 'af-wa-save-access') void saveAfWhatsappAccess();
  else if (el.id === 'af-wa-disconnect') void disconnectAfWhatsapp();
});

$('#af-btn-whatsapp').addEventListener('click', () => {
  const wa = afChannels?.whatsapp;
  if (wa?.active && wa.deep_link) {
    window.open(wa.deep_link, '_blank', 'noopener,noreferrer');
  }
});
$('#af-btn-telegram').addEventListener('click', () => {
  const tg = afChannels?.telegram;
  if (tg?.active && tg.deep_link) {
    window.open(tg.deep_link, '_blank', 'noopener,noreferrer');
  }
});

$('#af-new-chat').addEventListener('click', () => void startNewAfChat());
$('#af-del-chat').addEventListener('click', () => void deleteAfChat());
$('#af-session-select').addEventListener('change', (e) => {
  void switchAfChat((e.target as HTMLSelectElement).value);
});
$('#af-question-dock').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const tabIdx = el.closest<HTMLElement>('[data-q-tab]')?.dataset.qTab;
  if (tabIdx !== undefined) {
    afQStep = Number(tabIdx);
    renderAfQuestionDock();
    return;
  }
  if (el.id === 'af-q-other') {
    const inp = $<HTMLTextAreaElement>('#af-input');
    inp.focus();
    return;
  }
  if (el.id === 'af-q-submit') {
    submitQuestionBatch();
    return;
  }
  const optIdx = el.closest<HTMLElement>('[data-q-opt]')?.dataset.qOpt;
  if (optIdx === undefined || !afChat?.pending_question || afBusy) return;
  const pq = afChat.pending_question;
  const q = pq.questions[afQStep];
  const opt = q?.options[Number(optIdx)];
  if (!q || !opt) return;
  if (pq.questions.length === 1 && !q.multi_select) {
    void sendAfMessage(opt.label);
    return;
  }
  const picked = new Set(afQPicked.get(afQStep) ?? []);
  if (q.multi_select) {
    if (picked.has(opt.label)) picked.delete(opt.label);
    else picked.add(opt.label);
    afQPicked.set(afQStep, picked);
  } else {
    afQPicked.set(afQStep, new Set([opt.label]));
    const nextUnanswered = pq.questions.findIndex((_, i) => i > afQStep && !(afQPicked.get(i)?.size ?? 0));
    if (nextUnanswered !== -1) afQStep = nextUnanswered;
  }
  renderAfQuestionDock();
});
$('#af-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const inp = $<HTMLTextAreaElement>('#af-input');
  const text = inp.value.trim();
  if (!text || afBusy) return;
  inp.value = '';
  void sendAfMessage(text);
});
$('#af-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('#af-form').dispatchEvent(new Event('submit', {cancelable: true}));
  }
});
$('#af-chat-body').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const applyId = el.closest<HTMLElement>('[data-prop-apply]')?.dataset.propApply;
  if (applyId) void applyAfProposal(applyId);
  const rejectId = el.closest<HTMLElement>('[data-prop-reject]')?.dataset.propReject;
  if (rejectId) void rejectAfProposal(rejectId);
  const shareBtn = el.closest<HTMLElement>('[data-share-agent]');
  if (shareBtn?.dataset.shareAgent) {
    openShareMenu(shareBtn.dataset.shareAgent, shareBtn);
  }
});

$('#edit-dlg-close').addEventListener('click', () => $<HTMLDialogElement>('#edit-agent-dlg').close());
$('#edit-dlg-cancel').addEventListener('click', () => $<HTMLDialogElement>('#edit-agent-dlg').close());
$('#edit-agent-form').addEventListener('submit', (e) => void saveEditModal(e));
$('#edit-dlg-body').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const delIdx = el.closest<HTMLElement>('[data-skill-del]')?.dataset.skillDel;
  if (delIdx !== undefined) {
    editingSkills.splice(Number(delIdx), 1);
    renderEditSkills();
    return;
  }
  if (el.id === 'ed-add-cat') {
    const cid = $<HTMLSelectElement>('#ed-cat-skill').value;
    const tpl = catalogCache?.skills.find((s) => s.id === cid);
    if (!tpl) return;
    if (editingSkills.some((s) => s.id === tpl.id)) {
      alert(`Skill "${tpl.name}" is already attached.`);
      return;
    }
    editingSkills.push({...tpl, enabled: true});
    renderEditSkills();
  }
  if (el.id === 'ed-add-custom') {
    const rawId = $<HTMLInputElement>('#cs-id').value.trim().toLowerCase();
    const name = $<HTMLInputElement>('#cs-name').value.trim();
    const desc = $<HTMLInputElement>('#cs-desc').value.trim();
    const ins = $<HTMLTextAreaElement>('#cs-ins').value.trim();
    const id = rawId || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!id || !name || !ins) {
      alert('Provide skill ID/name and instructions.');
      return;
    }
    if (editingSkills.some((s) => s.id === id)) {
      alert(`Skill ID "${id}" already exists on this agent.`);
      return;
    }
    editingSkills.push({id, name, description: desc, instructions: ins, enabled: true});
    $<HTMLInputElement>('#cs-id').value = '';
    $<HTMLInputElement>('#cs-name').value = '';
    $<HTMLInputElement>('#cs-desc').value = '';
    $<HTMLTextAreaElement>('#cs-ins').value = '';
    renderEditSkills();
  }
});
$('#edit-dlg-body').addEventListener('input', (e) => {
  const el = e.target as HTMLElement;
  const idx = el.dataset.skillIns;
  if (idx !== undefined) {
    editingSkills[Number(idx)].instructions = (el as HTMLTextAreaElement).value;
  }
});
$('#edit-dlg-body').addEventListener('change', (e) => {
  const el = e.target as HTMLElement;
  const idx = el.dataset.skillToggle;
  if (idx !== undefined) {
    editingSkills[Number(idx)].enabled = (el as HTMLInputElement).checked;
  }
});

$('#close').addEventListener('click', closeSide);
$('#logout').addEventListener('click', async () => {
  await api('/logout', {method: 'POST'});
  location.href = '/login';
});
$('#share-radial-layer').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const via = el.closest<HTMLElement>('[data-share-via]')?.dataset.shareVia as ShareChannel | undefined;
  if (via) {
    shareAgentVia(via);
    return;
  }
  if (el.closest('[data-share-close]')) {
    closeShareMenu(true);
  }
});
$('#share-toast').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  if (el.closest('[data-toast-close]')) {
    hideShareToast();
    return;
  }
  const copyKind = el.closest<HTMLElement>('[data-toast-copy]')?.dataset.toastCopy;
  if (copyKind && shareToastPayload) {
    const text = copyKind === 'link' && shareToastPayload.url ? shareToastPayload.url : shareToastPayload.plainText;
    void copyTextSafe(text).then((ok) => {
      if (ok) {
        const subEl = document.querySelector('#share-toast .share-toast-sub');
        if (subEl) subEl.textContent = copyKind === 'link' ? 'Link copied to clipboard.' : 'Invite copied to clipboard.';
      }
    });
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && shareMenu) {
    e.preventDefault();
    closeShareMenu(true);
  }
});
window.addEventListener('resize', () => {
  if (shareMenu) closeShareMenu();
});
window.addEventListener('scroll', () => {
  if (shareMenu) closeShareMenu();
}, {capture: true, passive: true});
$('#rows').addEventListener('click', async (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-act]');
  const row = btn?.closest<HTMLTableRowElement>('tr');
  const a = agents.find((x) => x.id === row?.dataset.id);
  if (!btn || !a) return;
  switch (btn.dataset.act) {
    case 'switch':
      btn.disabled = true;
      try {
        await api(`/agents/${a.id}/switch`, {method: 'POST', body: {enabled: !a.enabled}});
      } catch (err) {
        alert((err as Error).message);
      }
      void refresh();
      break;
    case 'edit':
      void openEditModal(a.id);
      break;
    case 'share':
      openShareMenu(a.id, btn);
      break;
    case 'qr':
    case 'log':
      closeShareMenu();
      side = {mode: btn.dataset.act, agentId: a.id};
      openSide(btn.dataset.act === 'qr' ? `Chat with ${a.name}` : `Event log · ${a.name}`);
      renderAgents();
      void renderAgentSide();
      break;
    case 'delete': {
      closeShareMenu();
      $('#del-name').textContent = a.name;
      const dlg = $<HTMLDialogElement>('#confirm-del');
      dlg.returnValue = '';
      dlg.showModal();
      dlg.addEventListener('close', async () => {
        if (dlg.returnValue !== 'ok') return;
        try {
          await api(`/agents/${a.id}`, {method: 'DELETE'});
        } catch (err) {
          alert((err as Error).message);
        }
        void refresh();
      }, {once: true});
      break;
    }
  }
});

function syncRoute(hash: string): void {
  if (hash === '#agents') showView('agents');
  else if (hash === '#company') openCompany();
  else if (hash === '#skills') void openSkills();
  else if (hash === '#providers') void openProviders();
  else void openAgentFather();
}

window.addEventListener('hashchange', () => syncRoute(location.hash));

void (async () => {
  const initialHash = location.hash;
  if (initialHash === '#agents' || initialHash === '#company' || initialHash === '#skills' || initialHash === '#providers') {
    $('#view-agentfather').hidden = true;
  }
  const me = await api<{email: string; csrf_token?: string; company?: Company | null; af_channels?: boolean; whatsapp_number?: string | null}>('/me');
  whatsappNumber = me.whatsapp_number && /^\d{7,15}$/.test(me.whatsapp_number) ? me.whatsapp_number : null;
  // Agent Father on Telegram/WhatsApp is the platform owner's (one bot for the server).
  const channelsOn = me.af_channels !== false;
  $('#af-chan-section').hidden = !channelsOn;
  $('#af-chan-launchers').hidden = !channelsOn;
  csrfToken = me.csrf_token ?? '';
  company = me.company ?? null;
  $('#me').textContent = company ? `${me.email} · ${company.name}` : me.email;
  renderAfChannelButtons();
  await Promise.all([
    refresh(),
    loadProviders().catch(() => [] as ProviderStatus[]),
    loadAfProvider().catch(() => null),
    loadAfChannels().catch(() => null),
  ]);
  // Always land on Agent Father after sign in / login unless another section hash was explicitly requested.
  syncRoute(initialHash);
  let tick = 0;
  setInterval(() => {
    void refresh();
    tick++;
    if (currentView === 'agentfather' && tick % 3 === 0) {
      void loadAfChannels().catch(() => undefined);
    }
  }, 2000);
})();
