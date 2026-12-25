// Agents page: list + switch + edit + delete + AgentFather side panel + Hermes Agent Father workspace.

type AgentState = 'starting' | 'active' | 'unhealthy' | 'stopping' | 'inactive' | 'failed' | 'delete_failed';
type JobType = 'create' | 'enable' | 'disable' | 'delete' | 'reconfigure';
type Runtime = 'openclaw' | 'hermes';
type ViewName = 'agents' | 'company' | 'skills' | 'providers' | 'agentfather' | 'team' | 'knowledge' | 'fine-tuning';

interface TeamMember { id: string; email: string; name: string; role: 'manager' | 'employee'; agents: number; must_change_password: boolean }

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
  owner_user_id?: string | null;
  /** The people the agent is assigned to (sent to managers only). */
  member_ids?: string[];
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
  action_type: 'create' | 'edit' | 'skills' | 'features' | 'switch' | 'redeploy' | 'delete' | 'email_send';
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

interface ConnectorsSummary {
  browser: {id: 'browser'; enabled: boolean};
  whatsapp: {available: boolean; active: boolean; status: string; phone: string | null; deep_link: string | null};
  telegram: {available: boolean; active: boolean; configured: boolean; bot_username: string | null; deep_link: string | null};
  github: {id: 'github'; configured: boolean; account: string | null; name?: string | null; connected_at?: string | null};
  email: {
    id: 'email';
    configured: boolean;
    account: string | null;
    smtp_host?: string | null;
    smtp_port?: number | null;
    imap_host?: string | null;
    imap_port?: number | null;
    connected_at?: string | null;
  };
  coming_soon: Array<{id: string; name: string; badge: string | null; hint: string}>;
}

type LiveConnectorId = 'whatsapp' | 'telegram' | 'email' | 'github';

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

const CONN_ICONS: Record<string, string> = {
  whatsapp: ICON_WHATSAPP_SM,
  telegram: ICON_TELEGRAM_SM,
  browser: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="none" stroke="#a1a1aa" stroke-width="1.7"/><path d="M2.8 12h18.4M12 2.5a13 13 0 0 1 0 19M12 2.5a13 13 0 0 0 0 19" fill="none" stroke="#a1a1aa" stroke-width="1.5"/></svg>`,
  email: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="#d4d4d8" stroke-width="1.8"/><path d="M4 6.5L12 12.5L20 6.5" fill="none" stroke="#d4d4d8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  github: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#18181b"/><path d="M12 4.5a7.5 7.5 0 0 0-2.37 14.62c.38.07.52-.16.52-.36v-1.26c-2.1.46-2.54-.89-2.54-.89-.34-.87-.84-1.1-.84-1.1-.68-.47.05-.46.05-.46.76.05 1.15.78 1.15.78.67 1.15 1.76.82 2.19.62.07-.48.26-.82.48-1.01-1.68-.19-3.44-.84-3.44-3.73 0-.82.3-1.5.78-2.03-.08-.19-.34-.96.07-2 0 0 .64-.2 2.08.78a7.2 7.2 0 0 1 3.78 0c1.44-.98 2.08-.78 2.08-.78.41 1.04.15 1.81.07 2 .49.53.78 1.21.78 2.03 0 2.9-1.77 3.54-3.45 3.72.27.24.51.7.51 1.42v2.1c0 .2.14.44.52.36A7.5 7.5 0 0 0 12 4.5Z" fill="#fff"/></svg>`,
  ticketmaster: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5" fill="#026cdf"/><path d="M9.5 7.5h4.2l-.5 2h2l-.4 1.8h-2l-.7 3.2c-.1.5.1.8.7.8h1l-.4 1.8h-1.6c-1.8 0-2.6-1-2.2-2.8l.7-3H8.8l.4-1.8h1.5l.4-2Z" fill="#fff"/></svg>`,
  phone: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" fill="none" stroke="#a1a1aa" stroke-width="1.8"/><path d="M10.5 18h3" stroke="#a1a1aa" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  gmail: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.5" fill="#fff"/><path d="M3 7.5V17a1.5 1.5 0 0 0 1.5 1.5H7V11l5 3.7L17 11v7.5h2.5A1.5 1.5 0 0 0 21 17V7.5l-9 6.5-9-6.5Z" fill="#ea4335"/><path d="M3 7.5l9 6.5V11L4.5 5.5A1.5 1.5 0 0 0 3 7.5Z" fill="#4285f4"/><path d="M21 7.5l-9 6.5V11l7.5-5.5A1.5 1.5 0 0 1 21 7.5Z" fill="#34a853"/></svg>`,
  'google-calendar': `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" fill="#fff"/><path d="M3 7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v2H3V7Z" fill="#4285f4"/><text x="12" y="17.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="#1f2937" font-family="sans-serif">31</text></svg>`,
  instagram: `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="igGrad" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#feda75"/><stop offset=".35" stop-color="#fa7e1e"/><stop offset=".7" stop-color="#d62976"/><stop offset="1" stop-color="#4f5bd5"/></linearGradient></defs><rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="url(#igGrad)"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="#fff" stroke-width="1.9"/><circle cx="17.2" cy="6.8" r="1.1" fill="#fff"/></svg>`,
  'outlook-mail': `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="4" width="13" height="16" rx="2" fill="#0f6cbd"/><rect x="2.5" y="6.5" width="11" height="11" rx="2" fill="#1b88e5"/><circle cx="8" cy="12" r="2.8" fill="none" stroke="#fff" stroke-width="1.7"/></svg>`,
  'google-workspace': `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 4h7l5.5 9.5-3.5 6H6.5L3 13.5 8.5 4Z" fill="#0f9d58"/><path d="M15.5 4L21 13.5h-7L8.5 4h7Z" fill="#ffba00"/><path d="M3 13.5L6.5 19.5h11l3.5-6H3Z" fill="#4285f4"/></svg>`,
  'meta-ads-manager': `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 16c-2.2 0-3.5-1.7-3.5-4s1.5-4.5 3.6-4.5c2 0 3.3 1.7 4.4 3.8 1.1-2.1 2.4-3.8 4.4-3.8 2.1 0 3.6 2.2 3.6 4.5s-1.3 4-3.5 4c-1.8 0-3-1.2-4.5-3.5-1.5 2.3-2.7 3.5-4.5 3.5Z" fill="none" stroke="#1877f2" stroke-width="2.1" stroke-linejoin="round"/></svg>`,
  'instagram-creator': `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="url(#igGrad)"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="#fff" stroke-width="1.9"/><circle cx="17.2" cy="6.8" r="1.1" fill="#fff"/></svg>`,
  'outlook-calendar': `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3.5" width="18" height="17" rx="3" fill="#0078d4"/><path d="M3 8.5h18" stroke="#50b0ff" stroke-width="1.4"/><rect x="6.5" y="11" width="3.5" height="3" rx=".6" fill="#fff"/><rect x="12" y="11" width="3.5" height="3" rx=".6" fill="#9fd5ff"/></svg>`,
  shopify: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.8 6.4c-.1-.5-.5-.8-.9-.8h-1c-.2-1.4-1.3-2.5-2.9-2.5S9.3 4.2 9.1 5.6h-1c-.4 0-.8.3-.9.8L5.3 19.2c-.1.5.3 1 .8 1h11.8c.5 0 .9-.5.8-1L16.8 6.4Z" fill="#5e8e3e"/><path d="M12 4.5c.8 0 1.4.5 1.6 1.1h-3.2c.2-.6.8-1.1 1.6-1.1Z" fill="#95bf47"/><path d="M13.5 11.4c-.4-.2-.9-.3-1.4-.3-.9 0-1.5.5-1.5 1.2 0 .8.6 1.1 1.4 1.4.6.2.8.4.8.7s-.3.5-.8.5c-.6 0-1.1-.2-1.5-.5l-.4 1.2c.4.3 1.1.5 1.8.5 1.2 0 2-.6 2-1.4 0-.8-.5-1.2-1.5-1.5-.6-.2-.8-.3-.8-.6 0-.3.3-.5.7-.5.4 0 .8.1 1.1.3l.5-1Z" fill="#fff"/></svg>`,
  trip: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#2563eb"/><text x="12" y="15.3" text-anchor="middle" font-size="8" font-weight="700" fill="#fff" font-family="sans-serif">Trip</text></svg>`,
  'google-analytics': `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="15.5" y="4" width="4" height="16" rx="2" fill="#f9ab00"/><rect x="10" y="9.5" width="4" height="10.5" rx="2" fill="#e37400"/><circle cx="6.5" cy="18" r="2" fill="#e37400"/></svg>`,
};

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
let afTurnAbort: AbortController | null = null;
let afTurnCancelled = false;
let afTurnStartedAt = 0;
let afChatNotice: string | null = null;
let afChatError: string | null = null;
let afQId: string | null = null;
let afQStep = 0;
let afQPicked = new Map<number, Set<string>>();
const afApplyingProposal = new Set<string>();
let catalogCache: CatalogResponse | null = null;
let currentView: ViewName = 'agentfather';
let agentsSearchQuery = '';
let slashSelectedIdx = 0;
let afThinkingText = 'Thinking…';
let connectors: ConnectorsSummary | null = null;
let connectSearchQuery = '';
let connectNotice: string | null = null;
let activeConnectorModal: LiveConnectorId | null = null;
let connectorModalBusy = false;
let connectorModalError: string | null = null;
let afChannelsAllowed = true;
let userEmail = '';
/** Team roles: managers see the whole company and its settings; employees only their own agents. */
let userRole: 'manager' | 'employee' = 'manager';
let userId = '';
let teamMembers: TeamMember[] = [];
let agentsOwnerFilter = '';
const isManager = (): boolean => userRole === 'manager';

const SIDEBAR_COLLAPSED_KEY = 'af_sidebar_collapsed';
const AF_LEGACY_GREETING = "Hi, I'm Agent Father. Tell me what kind of agent you'd like to build or update, and I'll walk through the options with you.";

/** The account's company profile (every agent of the account is told about it). */
let company: Company | null = null;

function hideSidebarTooltip(): void {
  const tip = $('#sidebar-tooltip');
  tip.hidden = true;
}

function closeSidebarPopovers(): void {
  $('#rail-chats-popover').hidden = true;
  $('#side-chats-rail-btn').setAttribute('aria-expanded', 'false');
  $('#account-popover').hidden = true;
  $('#account-menu-btn').setAttribute('aria-expanded', 'false');
  $('#foot-settings-btn').setAttribute('aria-expanded', 'false');
  hideSidebarTooltip();
}

function closeTopAndComposerPopovers(): void {
  $('#af-slash-menu').hidden = true;
  $('#af-plus-popover').hidden = true;
  $('#af-connect-popover').hidden = true;
  closeSidebarPopovers();
}

function setMobileSidebarOpen(open: boolean): void {
  const shell = $('#shell');
  const wasOpen = shell.classList.contains('mobile-open');
  shell.classList.toggle('mobile-open', open);
  $('#sidebar-scrim').hidden = !open;
  $('#mobile-menu-btn').setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!open) {
    closeSidebarPopovers();
    if (wasOpen && $('#sidebar').contains(document.activeElement)) {
      $('#mobile-menu-btn').focus();
    }
  } else {
    $('#side-new-chat').focus();
  }
}

function setSidebarCollapsed(collapsed: boolean): void {
  $('#shell').classList.toggle('is-collapsed', collapsed);
  closeSidebarPopovers();
  const toggleBtn = $('#sidebar-toggle');
  const expandBtn = $('#sidebar-expand-foot');
  const accLbl = $('#acc-toggle-sidebar-lbl');
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  toggleBtn.setAttribute('aria-label', label);
  toggleBtn.dataset.tooltip = label;
  expandBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  accLbl.textContent = label;
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // Ignore storage restrictions.
  }
}

function renderSidebarUser(): void {
  const nameEl = $('#me');
  const subEl = $('#me-sub');
  const avEl = $('#me-avatar');
  const popName = $('#acc-pop-name');
  const popEmail = $('#acc-pop-email');
  const popAv = $('#acc-pop-avatar');
  const companyName = company?.name?.trim() || '';
  if (companyName) {
    nameEl.textContent = companyName;
    subEl.textContent = userEmail;
    subEl.hidden = !userEmail;
    popName.textContent = companyName;
    popEmail.textContent = userEmail;
  } else {
    nameEl.textContent = userEmail || 'Not connected';
    subEl.textContent = '';
    subEl.hidden = true;
    popName.textContent = userEmail || 'Account';
    popEmail.textContent = userEmail ? 'Signed in' : 'Not connected';
  }
  const avatarSource = (companyName || userEmail || 'AF').trim();
  const avatarParts = avatarSource.split(/[\s@._-]+/).filter(Boolean);
  const initials = ((avatarParts[0]?.[0] ?? 'A') + (avatarParts[1]?.[0] ?? avatarParts[0]?.[1] ?? 'F')).toUpperCase();
  avEl.textContent = initials;
  popAv.textContent = initials;
}

function renderSidebarBadges(): void {
  const navCount = $('#nav-agents-count');
  const n = agents.length;
  navCount.textContent = String(n);
  navCount.hidden = n === 0;
  navCount.setAttribute('aria-label', `${n} ${n === 1 ? 'agent' : 'agents'} in workspace`);
  $('#nav-agents').dataset.tooltip = n > 0 ? `Agents (${n})` : 'Agents';
}

function syncNavActiveState(el: HTMLElement, active: boolean): void {
  el.classList.toggle('active', active);
  if (active) el.setAttribute('aria-current', 'page');
  else el.removeAttribute('aria-current');
}

/** Tabs: Agents, Company, Skills, Model providers, and Agent Father. */
function showView(view: ViewName): void {
  const prevView = currentView;
  currentView = view;
  closeShareMenu();
  closeTopAndComposerPopovers();
  setMobileSidebarOpen(false);
  $('#view-agents').hidden = view !== 'agents';
  $('#view-company').hidden = view !== 'company';
  syncNavActiveState($('#nav-company'), view === 'company');
  $('#view-skills').hidden = view !== 'skills';
  syncNavActiveState($('#nav-skills'), view === 'skills');
  $('#view-providers').hidden = view !== 'providers';
  $('#view-team').hidden = view !== 'team';
  syncNavActiveState($('#nav-team'), view === 'team');
  $('#view-knowledge').hidden = view !== 'knowledge';
  syncNavActiveState($('#nav-knowledge'), view === 'knowledge');
  $('#view-agentfather').hidden = view !== 'agentfather';
  $('#af-head-controls').hidden = view !== 'agentfather';
  syncNavActiveState($('#nav-agents'), view === 'agents');
  syncNavActiveState($('#nav-providers'), view === 'providers');
  syncNavActiveState($('#side-new-chat'), view === 'agentfather');
  if (prevView !== view) renderAfSessions();
  if (view !== 'agents' && side) closeSide();
  if (view !== 'providers' && activeConnectorModal !== 'whatsapp') stopWaPoll();
  else syncWaPoll();
  const hash = view === 'providers' ? '#providers' : view === 'agentfather' ? '#agent-father' : view === 'company' ? '#company' : view === 'skills' ? '#skills' : view === 'team' ? '#team' : view === 'knowledge' ? '#knowledge' : view === 'fine-tuning' ? '#fine-tuning' : '#agents';
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + hash);
}

let backendNotice: string | null = null;

async function loadProviders(): Promise<ProviderStatus[]> {
  const res = await api<ProviderStatus[]>('/providers');
  providers = Array.isArray(res) ? res : [];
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

async function loadConnectors(): Promise<ConnectorsSummary | null> {
  try {
    connectors = await api<ConnectorsSummary>('/connectors');
  } catch {
    // Preserve previous state if offline or transient error.
  }
  if (!$('#af-connect-popover').hidden) {
    renderConnectPopover();
  }
  return connectors;
}

function renderAfChannelButtons(): void {
  if (!$('#af-connect-popover').hidden) {
    renderConnectPopover();
  }
  if (activeConnectorModal === 'whatsapp' || activeConnectorModal === 'telegram') {
    renderConnectorDialog();
  }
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
      <div class="prov-title"><b>Agent Father</b><span class="muted">Hermes v0.23.6 runtime</span></div>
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

const voiceProvState: {selected: 'groq' | 'gemini'; busy: boolean; error: string | null} = {
  selected: 'groq',
  busy: false,
  error: null,
};

function renderVoiceProviderCard(): void {
  const box = $('#voice-prov-box');
  const groqProv = providers.find((p) => p.id === 'groq');
  const gemProv = providers.find((p) => p.id === 'gemini');
  const activeProv = groqProv?.configured ? groqProv : gemProv?.configured ? gemProv : null;
  const sel = voiceProvState.selected;
  const selProv = sel === 'groq' ? groqProv : gemProv;
  const busy = voiceProvState.busy;
  const placeholder = sel === 'groq' ? 'gsk_…' : 'AIza…';
  const help = sel === 'groq'
    ? 'Free tier at console.groq.com/keys · Uses whisper-large-v3-turbo (Arabic & English).'
    : 'Free tier at aistudio.google.com/apikey · Uses gemini-2.5-flash audio transcription.';
  const err = voiceProvState.error ? `<p class="error">${esc(voiceProvState.error)}</p>` : '';
  const micIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5 10.5a7 7 0 0 0 14 0"/><path d="M12 17.5V21M8.5 21h7"/></svg>';
  const badge = activeProv
    ? `<span class="badge active">Ready · ${activeProv.id === 'groq' ? 'Groq Whisper' : 'Gemini Flash'}</span>`
    : '<span class="badge inactive">Not connected</span>';

  box.innerHTML = `<div class="prov-card af-prov-card ${activeProv ? 'on' : ''}">
    <div class="prov-head">
      <span class="prov-icon">${micIcon}</span>
      <div class="prov-title"><b>Microphone Speech-to-Text</b><span class="muted">Groq Whisper or Gemini Flash</span></div>
      ${badge}
    </div>
    <div class="af-prov-selects">
      <label class="af-prov-field">
        <span class="af-prov-lbl">Speech provider</span>
        <select id="voice-prov-select" ${busy ? 'disabled' : ''}>
          <option value="groq" ${sel === 'groq' ? 'selected' : ''}>Groq — whisper-large-v3-turbo (Free tier)${groqProv?.configured ? ' ✓' : ''}</option>
          <option value="gemini" ${sel === 'gemini' ? 'selected' : ''}>Google Gemini — gemini-2.5-flash (Free tier)${gemProv?.configured ? ' ✓' : ''}</option>
        </select>
      </label>
    </div>
    <form class="prov-form" id="voice-prov-form">
      <input id="voice-prov-key" type="password" autocomplete="off" spellcheck="false" placeholder="${placeholder}" ${busy ? 'disabled' : ''}>
      <button class="btn primary small" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Checking…' : selProv?.configured ? 'Replace' : 'Add'}</button>
    </form>
    <p class="muted small">${help}</p>
    ${err}
    ${selProv?.configured ? `<button class="btn small danger-outline" id="voice-prov-remove" type="button" ${busy ? 'disabled' : ''}>Remove ${sel === 'groq' ? 'Groq' : 'Gemini'} key</button>` : ''}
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
  renderVoiceProviderCard();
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
  const inWaFlow = currentView === 'providers' || activeConnectorModal === 'whatsapp';
  const shouldPoll = inWaFlow && (st === 'pairing' || st === 'connecting');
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
  if (currentView !== 'providers' && activeConnectorModal !== 'whatsapp') {
    stopWaPoll();
    return;
  }
  const wasConnected = Boolean(afChannels?.whatsapp.connected);
  try {
    await loadAfChannels();
  } catch {
    return;
  }
  if (currentView === 'providers') {
    renderAfWhatsappCard();
  }
  if (activeConnectorModal === 'whatsapp') {
    renderConnectorDialog();
  }
  syncWaPoll();
  if (!wasConnected && afChannels?.whatsapp.connected) {
    void loadConnectors();
    if (currentView === 'providers') {
      provState.notice = 'WhatsApp connected! Agent Father WhatsApp is now active.';
      $('#prov-notice').textContent = provState.notice;
      $('#prov-notice').hidden = false;
    }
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
    if (!providers.length) {
      providers = (['anthropic', 'gemini', 'groq', 'tavily'] as ProviderId[]).map((id) => ({
        id,
        configured: false,
        source: null,
        kind: null,
      }));
    }
    provState.notice = (e as Error).message;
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
  const tgField = document.querySelector<HTMLInputElement>('#af-tg-allowed');
  const allowed_users = tgField ? parseCsvField('#af-tg-allowed') : (afChannels?.telegram.allowed_users ?? []);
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
  const waField = document.querySelector<HTMLInputElement>('#af-wa-allowed');
  const allowed_users = waField ? parseCsvField('#af-wa-allowed', true) : (afChannels?.whatsapp.allowed_users ?? []);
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

function formatInlineMarkdown(escaped: string): string {
  const saved: string[] = [];
  const stash = (html: string): string => {
    const idx = saved.length;
    saved.push(html);
    return `\u0000INL${idx}\u0000`;
  };
  let text = escaped;
  text = text.replace(/`([^`\n]+)`/g, (_, code: string) => stash(`<code>${code}</code>`));
  text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, url: string) =>
    stash(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`),
  );
  text = text.replace(/(^|[\s(>])(https?:\/\/[^\s<)]+)/g, (_, prefix: string, url: string) => {
    const clean = url.replace(/[.,;:!?]+$/, '');
    const trail = url.slice(clean.length);
    return `${prefix}${stash(`<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>`)}${trail}`;
  });
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  for (let i = 0; i < saved.length; i++) {
    text = text.replace(`\u0000INL${i}\u0000`, saved[i]);
  }
  return text;
}

function formatChatText(raw: string): string {
  const blocks: string[] = [];
  const stashBlock = (html: string): string => {
    const idx = blocks.length;
    blocks.push(html);
    return `\n\u0000BLK${idx}\u0000\n`;
  };
  const normalized = String(raw ?? '').replace(/\r\n/g, '\n');
  const withCode = normalized.replace(/```(?:[a-zA-Z0-9_+-]+)?\n([\s\S]*?)```/g, (_, code: string) =>
    stashBlock(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`),
  );
  const lines = withCode.split('\n');
  const out: string[] = [];
  let para: string[] = [];
  let listMode: 'ul' | 'ol' | null = null;
  let listItems: string[] = [];

  const flushPara = (): void => {
    if (!para.length) return;
    out.push(`<p dir="auto">${para.map((l) => formatInlineMarkdown(esc(l))).join('<br>')}</p>`);
    para = [];
  };
  const flushList = (): void => {
    if (!listMode || !listItems.length) {
      listMode = null;
      listItems = [];
      return;
    }
    const itemsHtml = listItems.map((it) => `<li dir="auto">${formatInlineMarkdown(esc(it))}</li>`).join('');
    out.push(`<${listMode}>${itemsHtml}</${listMode}>`);
    listMode = null;
    listItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const blkMatch = /^\u0000BLK(\d+)\u0000$/.exec(trimmed);
    if (blkMatch) {
      flushPara();
      flushList();
      out.push(blocks[Number(blkMatch[1])] ?? '');
      continue;
    }
    if (trimmed === '') {
      flushPara();
      flushList();
      continue;
    }
    const hMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      flushPara();
      flushList();
      const lvl = hMatch[1].length;
      out.push(`<h${lvl} dir="auto">${formatInlineMarkdown(esc(hMatch[2]))}</h${lvl}>`);
      continue;
    }
    const bqMatch = /^>\s?(.*)$/.exec(trimmed);
    if (bqMatch) {
      flushPara();
      flushList();
      out.push(`<blockquote dir="auto">${formatInlineMarkdown(esc(bqMatch[1]))}</blockquote>`);
      continue;
    }
    const ulMatch = /^(?:[-*•])\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      flushPara();
      if (listMode && listMode !== 'ul') flushList();
      listMode = 'ul';
      listItems.push(ulMatch[1]);
      continue;
    }
    const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      flushPara();
      if (listMode && listMode !== 'ol') flushList();
      listMode = 'ol';
      listItems.push(olMatch[1]);
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return out.join('') || `<p dir="auto">${esc(raw)}</p>`;
}

let csrfToken = '';

function isTransientNetworkError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /failed to fetch|networkerror|load failed|network request failed|connection was interrupted|connection reset|502|503|504/i.test(msg);
}

async function api<T>(path: string, opts: {method?: string; body?: unknown; signal?: AbortSignal} = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = {'content-type': 'application/json'};
  if (method !== 'GET' && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }
  let r: Response;
  const maxAttempts = method === 'GET' ? 2 : 1;
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      r = await fetch('/api' + path, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: opts.signal,
      });
      lastErr = null;
      break;
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError' || opts.signal?.aborted) {
        const abortErr = new Error('Stopped by user.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((res) => setTimeout(res, 600));
      }
    }
  }
  if (lastErr !== null) {
    throw new Error('Connection was interrupted while reaching the server. Please check your connection or retry.');
  }
  if (r!.status === 401) {
    location.href = '/login';
    throw new Error('Not signed in');
  }
  const raw = await r!.text();
  let parsed: unknown = null;
  if (raw.trim() !== '') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  if (!r!.ok) {
    const detail = parsed && typeof parsed === 'object' && 'detail' in parsed
      ? String((parsed as {detail?: unknown}).detail ?? '')
      : '';
    throw new Error(detail || `Request failed (${r!.status})`);
  }
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('Backend API returned an empty or invalid response. Check .env configuration and api container logs.');
  }
  return parsed as T;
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
  renderSidebarBadges();
  const q = agentsSearchQuery.trim().toLowerCase();
  const byOwner = agentsOwnerFilter ? agents.filter((a) => (a.member_ids ?? []).includes(agentsOwnerFilter)) : agents;
  const filtered = q
    ? byOwner.filter((a) =>
        [a.name, a.job, a.runtime, a.model, a.channel_account, a.state, ...(a.member_ids ?? []).map(ownerLabel)]
          .some((v) => String(v ?? '').toLowerCase().includes(q)))
    : byOwner;

  const activeCount = agents.filter((a) => a.state === 'active').length;
  const inactiveCount = agents.filter((a) => a.state === 'inactive').length;
  const attentionCount = agents.filter((a) => a.state === 'failed' || a.state === 'unhealthy' || a.state === 'delete_failed').length;
  const statsEl = $('#agents-stats');
  statsEl.hidden = agents.length === 0;
  statsEl.innerHTML = agents.length
    ? [
        `<span class="metric-pill"><b>${agents.length}</b> total</span>`,
        `<span class="metric-pill"><b style="color:var(--green)">${activeCount}</b> active</span>`,
        `<span class="metric-pill"><b>${inactiveCount}</b> inactive</span>`,
        attentionCount ? `<span class="metric-pill"><b style="color:var(--red)">${attentionCount}</b> needs attention</span>` : '',
      ].filter(Boolean).join('')
    : '';

  const emptyEl = $('#empty');
  emptyEl.hidden = filtered.length > 0;
  if (agents.length > 0 && filtered.length === 0) {
    emptyEl.innerHTML = `No agents match "<b>${esc(agentsSearchQuery.trim())}</b>".`;
  } else {
    emptyEl.innerHTML = 'No agents yet. Open <a href="#agent-father" id="empty-af">Agent Father</a> to design and deploy your first agent.';
  }
  $('#table thead').hidden = filtered.length === 0;
  const selected = side ? side.agentId : null;
  const sharingId = shareMenu && currentView === 'agents' ? shareMenu.agentId : null;
  $('#rows').innerHTML = filtered.map((a) => {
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
          <div class="a-meta">${RUNTIME_LABEL[a.runtime] ?? a.runtime} · ${esc(MODEL_LABEL[a.model] ?? a.model)}${a.restricted ? ' · 🔒 allowlist' : ''}${extraMeta ? ' · ' + esc(extraMeta) : ''}</div>${renderAgentOwner(a)}</td>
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
    const res = await api<Agent[]>('/agents');
    agents = Array.isArray(res) ? res : [];
    renderAgents();
  } catch (e) {
    console.error(e);
    renderAgents();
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
  let longInstructions = '';
  if (p.action_type === 'create') {
    const cfg = (pay.config ?? {}) as Partial<AgentConfig>;
    const sks = (pay.skills ?? []) as SkillEntry[];
    const feats = (pay.features ?? {}) as AgentFeatures;
    if (cfg.name) rows.push(['Name', cfg.name]);
    if (cfg.job) rows.push(['Role', cfg.job]);
    if (cfg.runtime) rows.push(['Runtime', RUNTIME_LABEL[cfg.runtime] ?? cfg.runtime]);
    if (cfg.model) rows.push(['Model', MODEL_LABEL[cfg.model] ?? cfg.model]);
    if (sks.length) rows.push(['Skills', sks.map((s) => s.name).join(', ')]);
    const fList = featureTags(feats);
    if (fList.length) rows.push(['Features', fList.join(', ')]);
    if (cfg.prohibited_tasks?.length) rows.push(['Red lines', cfg.prohibited_tasks.join(' · ')]);
    if (cfg.instructions) {
      if (cfg.instructions.length > 220) longInstructions = cfg.instructions;
      else rows.push(['Instructions', cfg.instructions]);
    }
  } else if (p.action_type === 'edit') {
    const patch = (pay.patch ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      const val = Array.isArray(v) ? v.join(' · ') : String(v ?? '');
      if (k === 'instructions' && val.length > 220) {
        longInstructions = val;
      } else {
        rows.push([k.replace(/_/g, ' '), val]);
      }
    }
  } else if (p.action_type === 'skills') {
    const sks = (pay.skills ?? []) as SkillEntry[];
    rows.push(['Operation', String(pay.operation ?? 'update')]);
    rows.push(['Skills', sks.length ? sks.map((s) => `${s.name} (${s.enabled ? 'on' : 'off'})`).join(', ') : 'None']);
  } else if (p.action_type === 'features') {
    const feats = (pay.features ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(feats)) {
      rows.push([k.replace(/_/g, ' '), String(v)]);
    }
  } else if (p.action_type === 'email_send') {
    if (pay.to) rows.push(['To', String(pay.to)]);
    if (pay.subject) rows.push(['Subject', String(pay.subject)]);
    if (pay.body) rows.push(['Message', String(pay.body)]);
  }
  if (!rows.length && !longInstructions) return '';
  const dlHtml = rows.length
    ? `<dl class="af-prop-details">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd dir="auto">${esc(v)}</dd>`).join('')}</dl>`
    : '';
  const instHtml = longInstructions
    ? `<details class="af-prop-inst"><summary>View instructions (${longInstructions.length.toLocaleString()} chars)</summary><pre dir="auto">${esc(longInstructions)}</pre></details>`
    : '';
  return dlHtml + instHtml;
}

/** Builds WhatsApp direct-chat and share-on-WhatsApp links for an Agent Father create proposal. */
function proposalWhatsappLinks(p: AfProposal): {code: string; name: string; chatUrl: string | null; shareUrl: string} {
  const cfg = ((p.payload?.config ?? {}) as Partial<AgentConfig>);
  const name = (cfg.name?.trim() || p.title.replace(/^Create\s+/i, '').trim() || 'Agent');
  const job = cfg.job?.trim() || p.summary?.trim() || '';
  const targetId = p.status === 'applied' && p.agent_id ? p.agent_id : p.id;
  const code = targetId.slice(0, 8).toLowerCase();
  const chatUrl = whatsappNumber
    ? `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(`Hi ${name}! #${code}`)}`
    : null;
  const companyName = company?.name?.trim() || '';
  const header = companyName ? `${name} (${companyName})` : name;
  const lines = [`*${header}*`];
  if (job) lines.push(job);
  lines.push('', `WhatsApp code: #${code}`);
  if (chatUrl) {
    lines.push('', 'Chat on WhatsApp:', chatUrl);
  }
  return {code, name, chatUrl, shareUrl: `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`};
}

let afEditMenuProposal: string | null = null;
let afEditingProposal: string | null = null;

function renderProposalCard(p: AfProposal): string {
  const applying = afApplyingProposal.has(p.id);
  const typeCls = p.action_type === 'delete' ? 'delete' : '';
  const statusBadge = p.status === 'applied'
    ? '<span class="badge active">Applied</span>'
    : p.status === 'rejected'
      ? '<span class="badge inactive">Dismissed</span>'
      : '<span class="badge starting">Pending confirmation</span>';
  const cfg = ((p.payload?.config ?? {}) as Partial<AgentConfig>);
  const wa = p.action_type === 'create' && p.status !== 'rejected' ? proposalWhatsappLinks(p) : null;
  const waBtns = wa
    ? `${wa.chatUrl
        ? `<a class="btn small af-wa-btn" href="${esc(wa.chatUrl)}" target="_blank" rel="noopener" title="Open WhatsApp with code #${esc(wa.code)}">Chat on WhatsApp</a>`
        : `<button class="btn small af-wa-btn" type="button" disabled title="Link WhatsApp in Model providers first">Chat on WhatsApp</button>`}
       <a class="btn small af-wa-share-btn" href="${esc(wa.shareUrl)}" target="_blank" rel="noopener" title="Share ${esc(wa.name)} (#${esc(wa.code)}) on WhatsApp">Share on WhatsApp</a>`
    : '';
  const waHint = wa
    ? `<p class="af-wa-note muted small">WhatsApp code: <code>#${esc(wa.code)}</code>${p.status === 'pending'
        ? (whatsappNumber
            ? ' · Click Approve & Apply to start immediately — no Telegram token needed.'
            : ' · Link your WhatsApp number in <a href="#providers">Model providers</a> to enable direct WhatsApp chat.')
        : (whatsappNumber ? ' · Send this code on WhatsApp to talk directly to this agent.' : ' · Link WhatsApp in <a href="#providers">Model providers</a>.')}</p>`
    : '';
  const editMenuOpen = afEditMenuProposal === p.id;
  const editBtn = p.action_type === 'create' && p.status !== 'rejected'
    ? `<div class="af-prop-edit-wrap">
        <button class="btn small" type="button" data-prop-edit-menu="${esc(p.id)}" aria-haspopup="menu" aria-expanded="${editMenuOpen ? 'true' : 'false'}" ${applying ? 'disabled' : ''}>Edit ▾</button>
        ${editMenuOpen ? `<div class="af-prop-edit-menu" role="menu">
          <button type="button" role="menuitem" data-prop-edit-manual="${esc(p.id)}">✏️ Edit manually</button>
          <button type="button" role="menuitem" data-prop-edit-af="${esc(p.id)}">🤖 Edit with Agent Father</button>
        </div>` : ''}
      </div>`
    : '';
  const isManualEdit = p.status === 'pending' && p.action_type === 'create' && afEditingProposal === p.id;
  const editForm = isManualEdit
    ? `<form class="af-prop-edit-form" data-prop-edit-form="${esc(p.id)}">
        <label>Name<input name="name" required minlength="2" maxlength="60" value="${esc(cfg.name ?? '')}"></label>
        <label>Job<input name="job" required maxlength="200" value="${esc(cfg.job ?? '')}"></label>
        <label>Instructions<textarea name="instructions" required rows="5" maxlength="8000">${esc(cfg.instructions ?? '')}</textarea></label>
        <label>Red lines (one per line)<textarea name="prohibited_tasks" rows="2">${esc((cfg.prohibited_tasks ?? []).join('\n'))}</textarea></label>
        <div class="row-btns">
          <button class="btn small" type="button" data-prop-edit-cancel>Cancel</button>
          <button class="btn small primary" type="submit" ${applying ? 'disabled' : ''}>Save changes</button>
        </div>
      </form>`
    : '';
  const createdAgent = p.status === 'applied' && p.action_type === 'create' && p.agent_id
    ? agents.find((x) => x.id === p.agent_id)
    : undefined;
  const shareAction = createdAgent || waBtns
    ? `<div class="af-prop-applied-actions">
        ${createdAgent ? `<button class="btn small" type="button" data-share-agent="${esc(createdAgent.id)}" aria-haspopup="menu" aria-expanded="false">Share ${esc(createdAgent.name)}</button>` : ''}
        ${waBtns}
        ${editBtn}
      </div>`
    : '';
  const buttons = p.status === 'pending'
    ? (isManualEdit ? '' : `<div class="row-btns af-prop-actions">
        ${waBtns}
        ${editBtn}
        <button class="btn small" type="button" data-prop-reject="${p.id}" ${applying ? 'disabled' : ''}>Dismiss</button>
        <button class="btn small ${p.action_type === 'delete' ? 'danger' : 'primary'}" type="button" data-prop-apply="${p.id}" ${applying ? 'disabled' : ''}>${applying ? 'Applying…' : p.action_type === 'email_send' ? 'Approve & Send' : 'Approve & Apply'}</button>
      </div>`)
    : `${p.result_note ? `<p class="muted small">${esc(p.result_note)}</p>` : ''}${shareAction}`;
  return `<div class="af-proposal-card ${p.status}">
    <div class="af-prop-top">
      <span class="af-prop-type ${typeCls}">${esc(p.action_type)}</span>
      ${statusBadge}
    </div>
    <div class="af-prop-title" dir="auto">${esc(p.title)}</div>
    <p class="af-prop-summary" dir="auto">${esc(p.summary)}</p>
    ${isManualEdit ? editForm : renderProposalDetails(p)}
    ${waHint}
    ${buttons}
  </div>`;
}

function renderAfSetupNotice(): void {
  const el = $('#af-setup-notice');
  if (backendNotice) {
    el.textContent = backendNotice;
    el.hidden = false;
    return;
  }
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

const AF_DEFAULT_THINKING = 'Thinking through your request & company context…';

function describeAfThinking(detail?: string | null): string {
  const d = (detail ?? '').toLowerCase();
  if (!d || d === 'answering you') return AF_DEFAULT_THINKING;
  if (d.includes('company profile')) return 'Reading your company profile & domain…';
  if (d.includes('connected providers')) return 'Checking connected AI models…';
  if (d.includes('list agents') || d.includes('get agent')) return 'Inspecting your agent fleet…';
  if (d.includes('skill catalog')) return 'Reviewing enabled skills & tools…';
  if (d.includes('ask user question')) return 'Reformulating your goal & crafting options…';
  if (d.includes('propose ')) return 'Drafting your action proposal…';
  if (d.includes('logs')) return 'Inspecting recent agent logs…';
  return `${detail}…`;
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
  const answeredCount = pq.questions.filter((_, idx) => (afQPicked.get(idx)?.size ?? 0) > 0).length;
  const multiMode = q.multi_select || total > 1;
  const allAnswered = answeredCount === total;
  const progressPct = total > 1 ? Math.round(((answeredCount || (afQStep > 0 ? afQStep : 0.15)) / total) * 100) : 0;

  const stepDots = total > 1
    ? `<div class="af-q-steps" role="tablist" aria-label="Questions">
        ${pq.questions.map((_, idx) => {
          const ans = (afQPicked.get(idx)?.size ?? 0) > 0;
          return `<button type="button" class="af-q-dot${idx === afQStep ? ' active' : ''}${ans ? ' answered' : ''}" data-q-tab="${idx}" role="tab" aria-selected="${idx === afQStep ? 'true' : 'false'}" aria-label="Question ${idx + 1}${ans ? ' (answered)' : ''}">${idx + 1}</button>`;
        }).join('')}
        <span class="af-q-counter">${afQStep + 1} / ${total}</span>
      </div>`
    : '';

  const optsHtml = q.options.map((opt, idx) => {
    const isSel = picked.has(opt.label);
    return `<button type="button" class="af-q-opt${isSel ? ' selected' : ''}${q.multi_select ? ' is-multi' : ''}" data-q-opt="${idx}">
      <span class="af-q-num" aria-hidden="true">${q.multi_select ? (isSel ? '✓' : '') : idx + 1}</span>
      <span class="af-q-main">
        <span class="af-q-label-row">
          <span class="af-q-label" dir="auto">${esc(opt.label)}</span>
          ${opt.recommended ? '<span class="af-q-rec">Recommended</span>' : ''}
        </span>
        ${opt.description ? `<span class="af-q-desc" dir="auto">${esc(opt.description)}</span>` : ''}
      </span>
    </button>`;
  }).join('');

  const backBtn = total > 1 && afQStep > 0
    ? '<button type="button" class="af-q-link" id="af-q-back">← Back</button>'
    : '';
  const nextBtn = total > 1 && !allAnswered && afQStep < total - 1 && picked.size > 0
    ? '<button type="button" class="af-q-cta" id="af-q-next">Next →</button>'
    : '';
  const submitBtn = multiMode
    ? `<button type="button" class="af-q-cta" id="af-q-submit" ${allAnswered ? '' : 'disabled'}>${total > 1 ? `Send (${answeredCount}/${total})` : 'Continue'}</button>`
    : '';

  dock.hidden = false;
  dock.innerHTML = `
    ${total > 1 ? `<div class="af-q-progress" aria-hidden="true"><i style="width:${Math.max(8, Math.min(100, progressPct))}%"></i></div>` : ''}
    <div class="af-q-head">
      <div class="af-q-title" dir="auto">${esc(q.question)}</div>
      ${stepDots}
    </div>
    <div class="af-q-options">${optsHtml}</div>
    <div class="af-q-foot">
      <div class="af-q-foot-left">
        ${backBtn}
        <button type="button" class="af-q-link is-custom" id="af-q-other">Write custom answer</button>
      </div>
      <div class="af-q-actions">
        ${nextBtn}
        ${submitBtn}
      </div>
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
  afChat = {
    ...chat,
    messages: Array.isArray(chat.messages) ? chat.messages : [],
    proposals: Array.isArray(chat.proposals) ? chat.proposals : [],
    sessions: Array.isArray(chat.sessions) ? chat.sessions : undefined,
  };
  if (chat.id) saveActiveAfChatId(chat.id);
}

function renderChatRowsHtml(sessions: AfChatSummary[]): string {
  if (!sessions.length) {
    return '<div class="muted small" style="padding:6px 10px">No chats yet</div>';
  }
  const trashIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/></svg>`;
  return sessions.map((s) => {
    const isCurrent = s.id === afChat?.id;
    const isActive = isCurrent && currentView === 'agentfather';
    const rowCls = isActive ? 'active' : isCurrent ? 'is-current-thread' : '';
    const chanBadge = s.channel === 'telegram'
      ? '<span class="side-chat-chan tg" title="Telegram conversation" aria-label="Telegram">TG</span>'
      : s.channel === 'whatsapp'
        ? '<span class="side-chat-chan wa" title="WhatsApp conversation" aria-label="WhatsApp">WA</span>'
        : '<span class="side-chat-dot" aria-hidden="true"></span>';
    const canDel = sessions.length > 1 && !afBusy;
    const chanSuffix = s.channel === 'telegram' ? ' · Telegram' : s.channel === 'whatsapp' ? ' · WhatsApp' : '';
    return `<div class="side-chat-row ${rowCls}" role="listitem">
      <button type="button" class="side-chat-btn" data-chat-id="${esc(s.id)}" data-tooltip="${esc(s.title + chanSuffix)}" title="${esc(s.title)}" ${isActive ? 'aria-current="true"' : ''}>
        ${chanBadge}
        <span class="side-chat-title" dir="auto">${esc(s.title)}</span>
      </button>
      ${canDel ? `<button type="button" class="side-chat-del" data-del-chat="${esc(s.id)}" title="Delete chat" aria-label="Delete ${esc(s.title)}">${trashIcon}</button>` : ''}
    </div>`;
  }).join('');
}

function renderAfSessions(): void {
  const sel = $<HTMLSelectElement>('#af-session-select');
  const listEl = $('#af-chat-list');
  const railListEl = $('#rail-pop-chat-list');
  const countEl = $('#side-chats-count');
  const railCountEl = $('#rail-chats-count');
  const sessions = afChat?.sessions ?? (afChat
    ? [{id: afChat.id, title: afChat.title, channel: afChat.channel, message_count: afChat.messages.length, created_at: afChat.created_at, updated_at: afChat.updated_at}]
    : []);
  sel.innerHTML = sessions.length
    ? sessions.map((s) => {
        const tag = s.channel === 'telegram' ? '[Telegram] ' : s.channel === 'whatsapp' ? '[WhatsApp] ' : '';
        return `<option value="${esc(s.id)}" ${s.id === afChat?.id ? 'selected' : ''}>${esc(tag + s.title)} (${s.message_count})</option>`;
      }).join('')
    : '<option value="">No saved chats</option>';
  sel.disabled = afBusy || !sessions.length;

  countEl.textContent = String(sessions.length);
  countEl.hidden = sessions.length === 0;
  railCountEl.textContent = String(sessions.length);
  railCountEl.hidden = sessions.length === 0;
  $('#side-chats-rail-btn').dataset.tooltip = sessions.length ? `Saved chats (${sessions.length})` : 'Saved chats';

  const html = renderChatRowsHtml(sessions);
  listEl.innerHTML = html;
  railListEl.innerHTML = html;
}

function visibleAfMessages(chat: AfChat | null): ChatMessage[] {
  if (!chat) return [];
  return chat.messages.filter((m, idx) => !(idx === 0 && m.role === 'assistant' && m.content === AF_LEGACY_GREETING));
}

function afChatHasActivity(chat: AfChat | null): boolean {
  if (!chat) return false;
  const msgs = visibleAfMessages(chat);
  return msgs.length > 0
    || chat.proposals.length > 0
    || Boolean(chat.pending_question)
    || afBusy
    || Boolean(afChatError);
}

// Local files, pasted text snippets, and pasted/dropped images attached to the Agent Father composer.
interface AfAttachment {
  id: string;
  kind: 'file' | 'pasted' | 'image';
  name: string;
  filename: string;
  chars: number;
  lines?: number;
  truncated: boolean;
  text: string;
  mimeType?: string;
  dataBase64?: string;
  previewUrl?: string;
  width?: number;
  height?: number;
  bytes?: number;
}
const AF_PASTE_TEXT_MIN_CHARS = 450;
const AF_PASTE_TEXT_MIN_LINES = 8;
const AF_MAX_IMAGES = 4;
const AF_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
let afAttachments: AfAttachment[] = [];
let afAttachingCount = 0;
let afPasteSeq = 0;
let afImageSeq = 0;

function afFormatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function renderAfAttachTray(): void {
  const tray = document.getElementById('af-attach-tray');
  if (!tray) return;
  if (afAttachments.length === 0 && afAttachingCount === 0) {
    tray.hidden = true;
    tray.innerHTML = '';
    return;
  }
  const chips = afAttachments.map((att) => {
    if (att.kind === 'image' && att.previewUrl) {
      const dims = att.width && att.height ? `${att.width}×${att.height} · ` : '';
      const meta = `${dims}${afFormatBytes(att.bytes ?? 0)}`;
      return `<span class="af-attach-chip is-clickable" data-af-attach-preview="${esc(att.id)}" title="${esc(att.name)} — click to preview">
        <img class="af-attach-thumb" src="${att.previewUrl}" alt="${esc(att.name)}">
        <span class="af-attach-name">${esc(att.name)}</span>
        <span class="af-attach-meta">${esc(meta)}</span>
        <button type="button" class="af-attach-x" data-af-attach-rm="${esc(att.id)}" aria-label="Remove ${esc(att.name)}">✕</button>
      </span>`;
    }
    const isPasted = att.kind === 'pasted';
    const badge = isPasted ? 'PASTED' : (att.filename.split('.').pop() || 'FILE').toUpperCase().slice(0, 4);
    const sizeLbl = att.chars >= 1000 ? `${(att.chars / 1000).toFixed(1)}k chars` : `${att.chars} chars`;
    const meta = isPasted && att.lines ? `${att.lines} lines · ${sizeLbl}` : sizeLbl;
    return `<span class="af-attach-chip is-clickable" data-af-attach-preview="${esc(att.id)}" title="${esc(att.filename)}${att.truncated ? ' (trimmed to fit turn)' : ''} — click to preview">
      <span class="af-attach-ext${isPasted ? ' is-pasted' : ''}">${esc(badge)}</span>
      <span class="af-attach-name">${esc(att.name)}</span>
      <span class="af-attach-meta">${esc(meta)}${att.truncated ? ' · trim' : ''}</span>
      <button type="button" class="af-attach-x" data-af-attach-rm="${esc(att.id)}" aria-label="Remove ${esc(att.name)}">✕</button>
    </span>`;
  }).join('');
  const loading = afAttachingCount > 0
    ? `<span class="af-attach-chip is-loading"><span class="ft-spin" aria-hidden="true"></span><span>Reading ${afAttachingCount} item${afAttachingCount === 1 ? '' : 's'}…</span></span>`
    : '';
  tray.innerHTML = chips + loading;
  tray.hidden = false;
}

function openAfAttachmentPreview(att: AfAttachment): void {
  const existing = document.getElementById('af-attach-preview-dlg') as HTMLDialogElement | null;
  existing?.remove();
  const dlg = document.createElement('dialog');
  dlg.id = 'af-attach-preview-dlg';
  dlg.className = 'ft-doc-dialog';
  const meta = att.kind === 'image'
    ? `${att.width && att.height ? `${att.width}×${att.height} · ` : ''}${afFormatBytes(att.bytes ?? 0)}`
    : `${att.lines ? `${att.lines} lines · ` : ''}${att.chars.toLocaleString()} chars`;
  const body = att.kind === 'image' && att.previewUrl
    ? `<img class="af-attach-preview-img" src="${att.previewUrl}" alt="${esc(att.name)}">`
    : `<pre class="af-attach-preview-text">${esc(att.text)}</pre>`;
  dlg.innerHTML = `<form method="dialog" class="ft-doc-dialog-form">
    <div class="ft-doc-dialog-head">
      <div><h3>${esc(att.name)}</h3><small class="muted">${esc(att.filename)} · ${esc(meta)}</small></div>
      <button class="btn small" value="close" type="submit">Close</button>
    </div>
    <div class="af-attach-preview-body">${body}</div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

function afAddPastedText(raw: string): void {
  const text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n').length;
  const firstLine = text.split('\n').map((l) => l.trim()).find((l) => l.length >= 3) ?? '';
  const shortTitle = firstLine && firstLine.length <= 36 ? firstLine : `Pasted text #${++afPasteSeq}`;
  const safeName = shortTitle.replace(/[^a-zA-Z0-9\u0600-\u06FF _.-]+/g, '').trim() || `pasted-${afPasteSeq}`;
  const trimmed = text.length > 18000 ? text.slice(0, 18000) : text;
  afAttachments.push({
    id: `paste-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'pasted',
    name: safeName,
    filename: `${safeName.replace(/\s+/g, '-').toLowerCase().slice(0, 32) || 'pasted'}.txt`,
    chars: text.length,
    lines,
    truncated: text.length > 18000,
    text: trimmed,
  });
  renderAfAttachTray();
  syncComposerState();
}

async function afPrepareImage(file: File): Promise<{mimeType: string; dataBase64: string; previewUrl: string; width: number; height: number; bytes: number}> {
  const rawMime = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) ? file.type : 'image/png';
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Could not read image'));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid image file'));
    el.src = rawUrl;
  });
  const maxDim = 1600;
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  const needsResize = rawMime !== 'image/gif' && (w > maxDim || h > maxDim || file.size > 1.8 * 1024 * 1024);
  if (!needsResize) {
    const b64 = rawUrl.includes(',') ? rawUrl.slice(rawUrl.indexOf(',') + 1) : rawUrl;
    return {mimeType: rawMime, dataBase64: b64, previewUrl: rawUrl, width: w, height: h, bytes: file.size};
  }
  const scale = Math.min(1, maxDim / Math.max(w, h));
  w = Math.max(1, Math.round(w * scale));
  h = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const b64 = rawUrl.includes(',') ? rawUrl.slice(rawUrl.indexOf(',') + 1) : rawUrl;
    return {mimeType: rawMime, dataBase64: b64, previewUrl: rawUrl, width: w, height: h, bytes: file.size};
  }
  ctx.drawImage(img, 0, 0, w, h);
  const outMime = rawMime === 'image/png' && file.size < 1.5 * 1024 * 1024 ? 'image/png' : 'image/jpeg';
  const outUrl = canvas.toDataURL(outMime, 0.86);
  const b64 = outUrl.slice(outUrl.indexOf(',') + 1);
  const approxBytes = Math.round((b64.length * 3) / 4);
  return {mimeType: outMime, dataBase64: b64, previewUrl: outUrl, width: w, height: h, bytes: approxBytes};
}

async function afAttachImage(file: File): Promise<void> {
  const existingImages = afAttachments.filter((a) => a.kind === 'image').length;
  if (existingImages >= AF_MAX_IMAGES) {
    throw new Error(`You can attach up to ${AF_MAX_IMAGES} images per message.`);
  }
  const prepared = await afPrepareImage(file);
  if (prepared.bytes > AF_MAX_IMAGE_BYTES) {
    throw new Error(`${file.name || 'Image'}: larger than 4 MB after compression.`);
  }
  const ext = prepared.mimeType.split('/')[1] === 'jpeg' ? 'jpg' : prepared.mimeType.split('/')[1];
  const label = file.name && file.name !== 'image.png' ? file.name : `Screenshot ${++afImageSeq}.${ext}`;
  afAttachments.push({
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'image',
    name: label,
    filename: label,
    chars: 0,
    truncated: false,
    text: '',
    mimeType: prepared.mimeType,
    dataBase64: prepared.dataBase64,
    previewUrl: prepared.previewUrl,
    width: prepared.width,
    height: prepared.height,
    bytes: prepared.bytes,
  });
}

async function afAttachFiles(fileList: FileList | File[]): Promise<void> {
  const files = Array.from(fileList);
  if (!files.length) return;
  const maxBytes = (ftData?.max_file_mb ?? knData?.max_file_mb ?? 15) * 1048576;
  const errors: string[] = [];
  afAttachingCount += files.length;
  renderAfAttachTray();
  syncComposerState();
  for (const file of files) {
    try {
      if (file.type.startsWith('image/')) {
        await afAttachImage(file);
        continue;
      }
      if (file.size > maxBytes) {
        errors.push(`${file.name}: larger than ${Math.round(maxBytes / 1048576)} MB`);
        continue;
      }
      const data = await knReadBase64(file);
      const res = await api<{title: string; filename: string; chars: number; truncated: boolean; text: string}>(
        '/agent-father/extract',
        {method: 'POST', body: {filename: file.name, data_base64: data}}
      );
      afAttachments.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind: 'file',
        name: res.title || file.name,
        filename: res.filename || file.name,
        chars: res.chars,
        truncated: res.truncated,
        text: res.text,
      });
    } catch (err) {
      errors.push(`${file.name || 'Attachment'}: ${(err as Error).message}`);
    } finally {
      afAttachingCount = Math.max(0, afAttachingCount - 1);
      renderAfAttachTray();
      syncComposerState();
    }
  }
  if (errors.length) {
    afChatError = errors.join(' · ');
    renderAfChat();
  }
  $<HTMLTextAreaElement>('#af-input').focus();
}

function buildAfOutgoingMessage(typed: string, attachments: AfAttachment[]): {text: string; images: Array<{name: string; mime_type: string; data_base64: string}>} {
  const textItems = attachments.filter((a) => a.kind !== 'image');
  const images = attachments
    .filter((a) => a.kind === 'image' && a.dataBase64 && a.mimeType)
    .map((a) => ({name: a.name, mime_type: a.mimeType!, data_base64: a.dataBase64!}));
  if (!textItems.length) {
    return {
      text: typed || (images.length ? `Please review the attached image${images.length === 1 ? '' : 's'}.` : ''),
      images,
    };
  }
  const totalBudget = 22500;
  const header = typed || `Please review the attached file${textItems.length === 1 ? '' : 's'}.`;
  let remaining = Math.max(500, totalBudget - header.length - 60);
  const blocks: string[] = [];
  for (const att of textItems) {
    if (remaining < 200) break;
    const perFile = Math.min(att.text.length, Math.max(200, Math.floor(remaining)));
    const snippet = att.text.slice(0, perFile);
    const label = att.kind === 'pasted' ? 'Pasted text' : 'Attached file';
    const block = `\n\n[${label}: ${att.filename || att.name}]\n${snippet}`;
    blocks.push(block);
    remaining -= block.length;
  }
  return {text: (header + blocks.join('')).slice(0, 23800), images};
}

const AF_SEND_ARROW_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>';
const AF_STOP_SQUARE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.4"/></svg>';

function syncComposerState(): void {
  const inp = $<HTMLTextAreaElement>('#af-input');
  const send = $<HTMLButtonElement>('#af-send');
  const plus = document.getElementById('af-plus-btn') as HTMLButtonElement | null;
  const hasContent = Boolean(inp.value.trim()) || afAttachments.length > 0;
  inp.disabled = afBusy;
  if (afBusy) {
    send.type = 'button';
    send.disabled = false;
    send.classList.add('is-stop');
    send.title = 'Stop response';
    send.setAttribute('aria-label', 'Stop response');
    if (send.dataset.mode !== 'stop') {
      send.innerHTML = AF_STOP_SQUARE_SVG;
      send.dataset.mode = 'stop';
    }
  } else {
    send.type = 'submit';
    send.disabled = afAttachingCount > 0 || !hasContent;
    send.classList.remove('is-stop');
    send.title = 'Send message';
    send.setAttribute('aria-label', 'Send message');
    if (send.dataset.mode !== 'send') {
      send.innerHTML = AF_SEND_ARROW_SVG;
      send.dataset.mode = 'send';
    }
  }
  if (plus) plus.disabled = afBusy;
  inp.placeholder = afBusy
    ? 'Agent Father is working… click ■ to stop'
    : afChat?.pending_question
      ? 'Or write your own answer…'
      : 'Ask Agent Father or type / for commands…';
  inp.style.height = 'auto';
  inp.style.height = `${Math.min(Math.max(inp.scrollHeight, 50), 190)}px`;
}

function stopActiveAfTurn(): void {
  if (!afBusy) return;
  afTurnCancelled = true;
  if (afTurnAbort) {
    afTurnAbort.abort();
    afTurnAbort = null;
  }
  stopAfReveal();
  afBusy = false;
  afChatNotice = 'Stopped — you can send a new message whenever you’re ready.';
  renderAfChat();
  $<HTMLTextAreaElement>('#af-input').focus();
}

// Magical progressive typewriter state for the newest Agent Father reply.
let afRevealTimer: number | null = null;
let afRevealKey: string | null = null;
let afRevealFull = '';
let afRevealPos = 0;
let afRevealDeferredProposals = false;

function stopAfReveal(): void {
  if (afRevealTimer !== null) {
    window.clearTimeout(afRevealTimer);
    afRevealTimer = null;
  }
  afRevealKey = null;
  afRevealFull = '';
  afRevealPos = 0;
  afRevealDeferredProposals = false;
}

function afRevealTokens(text: string): string[] {
  // Split into whole words + trailing whitespace or line breaks so Arabic cursive shaping stays intact.
  return text.match(/\S+\s*|\n+|\s+/g) ?? [text];
}

function startAfReveal(chatId: string, msgIndex: number, fullText: string): void {
  stopAfReveal();
  if (!fullText.trim()) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const tokens = afRevealTokens(fullText);
  if (tokens.length <= 1) return;

  afRevealKey = `${chatId}:${msgIndex}`;
  afRevealFull = fullText;
  afRevealPos = 0;
  afRevealDeferredProposals = true;

  // Adaptive magical pacing: graceful and slightly slow on normal replies, gently faster on very long ones.
  const totalWords = tokens.length;
  const baseMs = totalWords > 220 ? 28 : totalWords > 120 ? 40 : totalWords > 50 ? 52 : 68;

  const tick = (): void => {
    afRevealTimer = null;
    if (!afChat || afRevealKey !== `${afChat.id}:${msgIndex}`) {
      stopAfReveal();
      return;
    }
    const chunkSize = totalWords > 260 ? 2 : 1;
    afRevealPos = Math.min(totalWords, afRevealPos + chunkSize);
    const partial = tokens.slice(0, afRevealPos).join('');
    const el = document.querySelector<HTMLElement>('.af-msg.assistant[data-af-streaming="1"] .af-md');
    const threadWrap = document.getElementById('af-thread-wrap');
    const nearBottom = threadWrap ? threadWrap.scrollHeight - threadWrap.scrollTop - threadWrap.clientHeight < 160 : false;

    if (afRevealPos >= totalWords) {
      stopAfReveal();
      renderAfChat();
      return;
    }

    if (el) {
      el.innerHTML = formatChatText(partial);
      el.classList.add('is-streaming');
      if (threadWrap && nearBottom) {
        threadWrap.scrollTop = threadWrap.scrollHeight;
      }
    }

    const lastTok = tokens[afRevealPos - 1] ?? '';
    let delay = baseMs + Math.round(Math.random() * 18);
    if (/\n/.test(lastTok)) {
      delay += 170;
    } else if (/[.!?؟…]\s*$/.test(lastTok)) {
      delay += 190;
    } else if (/[,،:;]\s*$/.test(lastTok)) {
      delay += 95;
    }
    afRevealTimer = window.setTimeout(tick, delay);
  };

  afRevealTimer = window.setTimeout(tick, 45);
}

function renderAfChat(): void {
  const workspace = $('#view-agentfather');
  const hero = $('#af-hero');
  const threadWrap = $('#af-thread-wrap');
  const body = $('#af-chat-body');

  if (!afChat) {
    stopAfReveal();
    const showErr = afChatError && afChatError !== backendNotice ? afChatError : null;
    workspace.classList.add('is-hero');
    hero.hidden = false;
    threadWrap.hidden = !showErr;
    body.innerHTML = showErr ? `<p class="error">${esc(showErr)}</p>` : '';
    $('#af-head-controls').hidden = currentView !== 'agentfather' || window.innerWidth > 900;
    renderAfSessions();
    renderAfQuestionDock();
    syncComposerState();
    return;
  }

  const active = afChatHasActivity(afChat);
  workspace.classList.toggle('is-hero', !active);
  hero.hidden = active;
  threadWrap.hidden = !active;
  $('#af-head-controls').hidden = currentView !== 'agentfather' || (!active && window.innerWidth > 900);

  if (active) {
    const nearBottom = threadWrap.scrollHeight - threadWrap.scrollTop - threadWrap.clientHeight < 140;
    const msgs = visibleAfMessages(afChat);
    const streamingNow = afRevealKey !== null && afRevealKey.startsWith(`${afChat.id}:`);
    let html = msgs.map((m, i) => {
      if (m.role === 'user') {
        return `<div class="af-msg user"><div class="af-msg-bubble" dir="auto">${esc(m.content)}</div></div>`;
      }
      const isThisStreaming = afRevealKey === `${afChat!.id}:${i}` && afRevealFull === m.content;
      if (isThisStreaming) {
        const partial = afRevealTokens(m.content).slice(0, afRevealPos).join('');
        return `<div class="af-msg assistant" data-af-streaming="1" title="Click to show full reply">
          <div class="af-md is-streaming" dir="auto">${formatChatText(partial)}</div>
        </div>`;
      }
      return `<div class="af-msg assistant">
        <div class="af-md" dir="auto">${formatChatText(m.content)}</div>
        <div class="af-msg-actions">
          <button type="button" class="af-msg-act" data-af-copy-idx="${i}" title="Copy reply" aria-label="Copy reply">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span>Copy</span>
          </button>
        </div>
      </div>`;
    }).join('');
    if (afChat.proposals.length && !(streamingNow && afRevealDeferredProposals)) {
      html += afChat.proposals.map(renderProposalCard).join('');
    }
    if (afBusy) {
      const elapsedSec = afTurnStartedAt ? Math.max(0, Math.floor((Date.now() - afTurnStartedAt) / 1000)) : 0;
      const stepLabel = afThinkingText && afThinkingText !== AF_DEFAULT_THINKING ? afThinkingText : 'Working';
      html += `<div class="af-thinking-row" title="${esc(afThinkingText)}" aria-label="${esc(stepLabel)}">
        <span class="af-think-orb" aria-hidden="true"></span>
        <span class="af-think-label">${esc(stepLabel)}</span>
        <span class="af-think-elapsed" id="af-think-elapsed">${elapsedSec > 0 ? `${elapsedSec}s` : ''}</span>
      </div>`;
    }
    if (afChatNotice && !afBusy) {
      html += `<p class="af-chat-notice">${esc(afChatNotice)}</p>`;
    }
    if (afChatError) {
      html += `<p class="error">${esc(afChatError)}</p>`;
    }
    body.innerHTML = html;
    renderAfSessions();
    renderAfQuestionDock();
    syncComposerState();
    if (afRevealKey === null && (nearBottom || afBusy)) {
      threadWrap.scrollTop = threadWrap.scrollHeight;
    }
    return;
  } else {
    body.innerHTML = '';
  }

  renderAfSessions();
  renderAfQuestionDock();
  syncComposerState();
}

const AF_BLUEPRINTS: Array<{title: string; desc: string; prompt: string}> = [
  {
    title: 'Customer Support Concierge',
    desc: 'Answers FAQs accurately, handles complaints calmly, and escalates edge cases.',
    prompt: 'Create a Customer Support agent for our company — ask me the key workflow, tone, language, and escalation dimensions.',
  },
  {
    title: 'Booking & Appointment Intake',
    desc: 'Collects dates, preferences, and contact info cleanly with structured confirmation.',
    prompt: 'Create a Booking & Appointment Intake agent for our company — guide me through the intake rules, skills, and red lines.',
  },
  {
    title: 'Lead Qualification Specialist',
    desc: 'Qualifies inbound prospects with concise questions and summarizes next steps.',
    prompt: 'Design a Lead Qualification agent tailored to our company — walk me through tone, qualifying questions, and boundaries.',
  },
  {
    title: 'Bilingual Operations Assistant',
    desc: 'Supports Arabic & English internally, summarizes requests, and follows strict guardrails.',
    prompt: 'Build a Bilingual Operations Assistant agent (Arabic & English) restricted to trusted team members — ask me the design dimensions.',
  },
];

const AF_SLASH_COMMANDS: Array<{cmd: string; desc: string; fill: string}> = [
  {cmd: '/create', desc: 'Design & deploy a new AI agent', fill: 'Create a new AI agent for '},
  {cmd: '/edit', desc: 'Update instructions, model, or red lines', fill: 'Edit the instructions and settings of '},
  {cmd: '/skills', desc: 'Attach skills or built-in runtime tools', fill: 'Inspect and update skills & tools on '},
  {cmd: '/features', desc: 'Toggle memory, web search, or style', fill: 'Configure features (memory, web search, reasoning, style) for '},
  {cmd: '/status', desc: 'List all agents & WhatsApp/Telegram links', fill: 'Show all my current agents, their states, and Telegram/WhatsApp links.'},
  {cmd: '/logs', desc: 'Inspect recent logs and platform events', fill: 'Show the recent logs and diagnose any issues for '},
  {cmd: '/switch', desc: 'Turn an agent On or Off', fill: 'Switch agent state (on/off) for '},
];

function renderBlueprintsTray(): void {
  const tray = $('#af-blueprints-tray');
  tray.innerHTML = AF_BLUEPRINTS.map((bp, i) => `
    <button type="button" class="bp-chip" data-bp-idx="${i}">
      <b>${esc(bp.title)}</b>
      <span>${esc(bp.desc)}</span>
    </button>
  `).join('');
}

function setComposerText(text: string, autoFocus = true): void {
  const inp = $<HTMLTextAreaElement>('#af-input');
  inp.value = text;
  syncComposerState();
  if (autoFocus) {
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
  }
}

function renderSlashMenu(): void {
  const menu = $('#af-slash-menu');
  const raw = $<HTMLTextAreaElement>('#af-input').value;
  if (!raw.startsWith('/') || raw.includes('\n') || raw.includes(' ')) {
    menu.hidden = true;
    return;
  }
  const q = raw.toLowerCase();
  const matches = AF_SLASH_COMMANDS.filter((c) => c.cmd.startsWith(q));
  if (!matches.length) {
    menu.hidden = true;
    return;
  }
  if (slashSelectedIdx >= matches.length) slashSelectedIdx = 0;
  menu.innerHTML = matches.map((c, idx) => `
    <button type="button" class="slash-item ${idx === slashSelectedIdx ? 'is-active' : ''}" data-slash-cmd="${esc(c.cmd)}">
      <span class="slash-cmd">${esc(c.cmd)}</span>
      <span class="slash-desc">${esc(c.desc)}</span>
    </button>
  `).join('');
  menu.hidden = false;
}

function applySlashCommand(cmd: string): void {
  const found = AF_SLASH_COMMANDS.find((c) => c.cmd === cmd);
  if (!found) return;
  $('#af-slash-menu').hidden = true;
  if (found.cmd === '/status') {
    setComposerText('', false);
    void sendAfMessage(found.fill);
    return;
  }
  setComposerText(found.fill, true);
}

function renderPlusPopover(): void {
  const pop = $('#af-plus-popover');
  closeTopAndComposerPopovers();
  pop.innerHTML = `
    <button type="button" class="af-local-files-item" data-af-pick-files>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
      </svg>
      <span>Local files</span>
    </button>
  `;
  pop.hidden = false;
}

const COMING_SOON_APPS_FALLBACK: Array<{id: string; name: string; badge: string | null; hint: string}> = [
  {id: 'ticketmaster', name: 'Ticketmaster', badge: null, hint: 'Requires Ticketmaster Partner API approval'},
  {id: 'phone', name: 'Phone', badge: null, hint: 'Requires telephony/SIP carrier provisioning'},
  {id: 'gmail', name: 'Gmail', badge: null, hint: 'Google OAuth app verification required — use Email (SMTP/IMAP) with a Gmail App Password today'},
  {id: 'google-calendar', name: 'Google Calendar', badge: null, hint: 'Google OAuth app verification required'},
  {id: 'instagram', name: 'Instagram', badge: 'Beta', hint: 'Meta App Review & Business verification required'},
  {id: 'outlook-mail', name: 'Outlook Mail', badge: null, hint: 'Microsoft Entra OAuth app consent required — use Email (SMTP/IMAP) today'},
  {id: 'google-workspace', name: 'Google Workspace', badge: null, hint: 'Google Workspace domain OAuth verification required'},
  {id: 'meta-ads-manager', name: 'Meta Ads Manager', badge: 'Beta', hint: 'Meta Marketing API business verification required'},
  {id: 'instagram-creator', name: 'Instagram Creator Studio', badge: 'Beta', hint: 'Meta Creator Graph API review required'},
  {id: 'outlook-calendar', name: 'Outlook Calendar', badge: null, hint: 'Microsoft Graph OAuth app consent required'},
  {id: 'shopify', name: 'Shopify', badge: 'Beta', hint: 'Shopify Partner / Dev Dashboard OAuth setup required'},
  {id: 'trip', name: 'Trip', badge: null, hint: 'Trip.com commercial affiliate API approval required'},
  {id: 'google-analytics', name: 'Google Analytics', badge: null, hint: 'Google OAuth app verification required'},
];

const EMAIL_PRESETS: Record<string, {label: string; smtpHost: string; smtpPort: number; imapHost: string; imapPort: number; tip: string}> = {
  gmail: {
    label: 'Gmail (App Password)',
    smtpHost: 'smtp.gmail.com', smtpPort: 465,
    imapHost: 'imap.gmail.com', imapPort: 993,
    tip: 'Use a 16-character Google App Password (Account → Security → 2-Step Verification → App passwords).',
  },
  outlook: {
    label: 'Outlook / 365',
    smtpHost: 'smtp.office365.com', smtpPort: 587,
    imapHost: 'outlook.office365.com', imapPort: 993,
    tip: 'Use your Microsoft 365 / Outlook address and SMTP-enabled password or app password.',
  },
  yahoo: {
    label: 'Yahoo Mail',
    smtpHost: 'smtp.mail.yahoo.com', smtpPort: 465,
    imapHost: 'imap.mail.yahoo.com', imapPort: 993,
    tip: 'Generate a Yahoo App Password under Account Security settings.',
  },
  custom: {
    label: 'Custom SMTP / IMAP',
    smtpHost: '', smtpPort: 465,
    imapHost: '', imapPort: 993,
    tip: 'Enter your mail provider public SMTP & IMAP hosts and credentials.',
  },
};

function renderConnectPopover(keepNotice = false): void {
  const pop = $('#af-connect-popover');
  const listEl = $('#af-connect-list');
  const noticeEl = $('#af-connect-notice');
  const stackEl = $('#conn-mini-stack');
  const countEl = $('#conn-count-pill');

  if (!keepNotice) connectNotice = null;
  noticeEl.textContent = connectNotice ?? '';
  noticeEl.hidden = !connectNotice;

  const stackIds = ['email', 'github', afChannelsAllowed ? 'whatsapp' : 'browser'];
  stackEl.innerHTML = stackIds.map((id) => `<span class="conn-mini-ico">${CONN_ICONS[id] ?? ''}</span>`).join('');

  const q = connectSearchQuery.trim().toLowerCase();
  const browserOn = connectors?.browser.enabled ?? false;
  const emailSt = connectors?.email;
  const ghSt = connectors?.github;
  const waOn = Boolean(afChannels?.whatsapp.active || connectors?.whatsapp.active);
  const waPhone = afChannels?.whatsapp.phone ?? connectors?.whatsapp.phone;
  const tgOn = Boolean(afChannels?.telegram.active || connectors?.telegram.active);
  const tgUser = afChannels?.telegram.bot_username ?? connectors?.telegram.bot_username;

  interface ReadyRow { id: string; name: string; sub?: string; kind: 'toggle' | 'modal'; connected?: boolean; on?: boolean }
  const readyRows: ReadyRow[] = [];
  if (afChannelsAllowed) {
    readyRows.push({id: 'whatsapp', name: 'WhatsApp', sub: waOn && waPhone ? `+${waPhone}` : 'QR link · Ready now', kind: 'modal', connected: waOn});
    readyRows.push({id: 'telegram', name: 'Telegram', sub: tgOn && tgUser ? `@${tgUser}` : '@BotFather token · Ready now', kind: 'modal', connected: tgOn});
  }
  readyRows.push({id: 'browser', name: 'My Browser', sub: browserOn ? 'Web browser & pages enabled' : 'Chromium + web pages', kind: 'toggle', on: browserOn});
  readyRows.push({id: 'email', name: 'Email', sub: emailSt?.configured && emailSt.account ? emailSt.account : 'SMTP / IMAP · Ready now', kind: 'modal', connected: Boolean(emailSt?.configured)});
  readyRows.push({id: 'github', name: 'GitHub', sub: ghSt?.configured && ghSt.account ? ghSt.account : 'Personal Access Token', kind: 'modal', connected: Boolean(ghSt?.configured)});

  const soonRows = connectors?.coming_soon ?? COMING_SOON_APPS_FALLBACK;
  countEl.textContent = `+${readyRows.length + soonRows.length}`;

  const matchReady = readyRows.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.sub ?? '').toLowerCase().includes(q));
  const matchSoon = soonRows.filter((r) => !q || r.name.toLowerCase().includes(q));

  const chunks: string[] = [];
  if (matchReady.length) {
    if (!q) chunks.push('<div class="conn-group-lbl">Ready to connect</div>');
    for (const r of matchReady) {
      const right = r.kind === 'toggle'
        ? `<button class="switch" type="button" role="switch" aria-checked="${r.on ? 'true' : 'false'}" aria-label="${esc(r.name)}" data-conn-toggle="browser"></button>`
        : r.connected
          ? `<span class="conn-connected-pill">Connected</span><span class="conn-action">›</span>`
          : `<span class="conn-action">${r.id === 'email' ? '›' : 'Connect'}</span>`;
      const rowTag = r.kind === 'toggle' ? 'div' : 'button';
      const attr = r.kind === 'toggle' ? '' : `type="button" data-conn-open="${esc(r.id)}"`;
      chunks.push(`<${rowTag} class="conn-row" ${attr}>
        <span class="conn-row-left">
          <span class="conn-ico">${CONN_ICONS[r.id] ?? ''}</span>
          <span class="conn-meta">
            <span class="conn-name-row"><span class="conn-name">${esc(r.name)}</span></span>
            ${r.sub ? `<span class="conn-sub">${esc(r.sub)}</span>` : ''}
          </span>
        </span>
        <span class="conn-row-right">${right}</span>
      </${rowTag}>`);
    }
  }
  if (matchSoon.length) {
    if (!q) chunks.push('<div class="conn-group-lbl">More apps</div>');
    for (const r of matchSoon) {
      chunks.push(`<button type="button" class="conn-row is-soon" data-conn-soon="${esc(r.id)}">
        <span class="conn-row-left">
          <span class="conn-ico">${CONN_ICONS[r.id] ?? ''}</span>
          <span class="conn-meta">
            <span class="conn-name-row">
              <span class="conn-name">${esc(r.name)}</span>
              ${r.badge ? `<span class="conn-beta">${esc(r.badge)}</span>` : ''}
            </span>
          </span>
        </span>
        <span class="conn-row-right"><span class="conn-soon-badge">Coming soon</span></span>
      </button>`);
    }
  }
  listEl.innerHTML = chunks.join('') || '<div class="conn-empty">No matching apps found.</div>';
  pop.hidden = false;
}

function openConnectPopover(): void {
  closeTopAndComposerPopovers();
  connectSearchQuery = '';
  const searchInp = document.querySelector<HTMLInputElement>('#af-connect-search');
  if (searchInp) searchInp.value = '';
  renderConnectPopover(false);
  void loadConnectors();
}

async function toggleBrowserConnector(): Promise<void> {
  const next = !(connectors?.browser.enabled ?? false);
  if (connectors) connectors = {...connectors, browser: {id: 'browser', enabled: next}};
  renderConnectPopover(true);
  try {
    connectors = await api<ConnectorsSummary>('/connectors/browser', {method: 'PUT', body: {enabled: next}});
    catalogCache = null;
    connectNotice = next
      ? 'My Browser enabled — web browser & page reading tools are active in your workspace.'
      : 'My Browser turned off.';
  } catch (e) {
    if (connectors) connectors = {...connectors, browser: {id: 'browser', enabled: !next}};
    connectNotice = (e as Error).message;
  }
  if (!$('#af-connect-popover').hidden) renderConnectPopover(true);
}

function openConnectorDialog(id: LiveConnectorId): void {
  activeConnectorModal = id;
  connectorModalBusy = false;
  connectorModalError = null;
  closeTopAndComposerPopovers();
  renderConnectorDialog();
  const dlg = $<HTMLDialogElement>('#connector-dlg');
  if (!dlg.open) dlg.showModal();
  if (id === 'whatsapp') syncWaPoll();
}

function closeConnectorDialog(): void {
  activeConnectorModal = null;
  connectorModalBusy = false;
  connectorModalError = null;
  syncWaPoll();
  const dlg = $<HTMLDialogElement>('#connector-dlg');
  if (dlg.open) dlg.close();
}

function renderConnectorDialog(): void {
  const id = activeConnectorModal;
  if (!id) return;
  const icoEl = $('#conn-dlg-ico');
  const titleEl = $('#conn-dlg-title');
  const subEl = $('#conn-dlg-sub');
  const bodyEl = $('#conn-dlg-body');
  icoEl.innerHTML = CONN_ICONS[id] ?? '';
  const busy = connectorModalBusy;
  const errHtml = connectorModalError ? `<p class="error">${esc(connectorModalError)}</p>` : '';

  if (id === 'email') {
    const st = connectors?.email;
    titleEl.textContent = 'Connect Email (SMTP / IMAP)';
    subEl.textContent = 'Read inbox headers and stage email replies with Agent Father';
    bodyEl.innerHTML = `
      ${st?.configured ? `<div class="conn-status-box">
        <div><b>${esc(st.account ?? '')}</b><div class="muted small">${esc(st.smtp_host ?? '')}:${st.smtp_port ?? 465}${st.imap_host ? ` · ${esc(st.imap_host)}:${st.imap_port ?? 993}` : ''}</div></div>
        <span class="conn-connected-pill">Connected</span>
      </div>` : ''}
      <div class="conn-presets">
        ${Object.entries(EMAIL_PRESETS).map(([k, p]) => `<button type="button" class="conn-preset-btn" data-email-preset="${k}">${esc(p.label)}</button>`).join('')}
      </div>
      <p class="muted small" id="conn-email-tip">${esc(EMAIL_PRESETS.gmail.tip)}</p>
      <form class="conn-dlg-form" id="conn-email-form">
        <label class="edit-field">Email address<input name="email" type="email" required value="${esc(st?.account ?? '')}" placeholder="you@gmail.com" ${busy ? 'disabled' : ''}></label>
        <label class="edit-field">App Password / Password<input name="password" type="password" required autocomplete="off" placeholder="16-char App Password" ${busy ? 'disabled' : ''}></label>
        <div class="edit-grid">
          <label class="edit-field">SMTP host<input name="smtp_host" required value="${esc(st?.smtp_host ?? 'smtp.gmail.com')}" placeholder="smtp.gmail.com" ${busy ? 'disabled' : ''}></label>
          <label class="edit-field">SMTP port<select name="smtp_port" ${busy ? 'disabled' : ''}>
            <option value="465" ${(st?.smtp_port ?? 465) === 465 ? 'selected' : ''}>465 (SSL/TLS)</option>
            <option value="587" ${st?.smtp_port === 587 ? 'selected' : ''}>587 (STARTTLS)</option>
          </select></label>
        </div>
        <div class="edit-grid">
          <label class="edit-field">IMAP host <small class="muted">(optional for inbox)</small><input name="imap_host" value="${esc(st?.imap_host ?? 'imap.gmail.com')}" placeholder="imap.gmail.com" ${busy ? 'disabled' : ''}></label>
          <label class="edit-field">IMAP port<select name="imap_port" ${busy ? 'disabled' : ''}>
            <option value="993" ${(st?.imap_port ?? 993) === 993 ? 'selected' : ''}>993 (SSL/TLS)</option>
            <option value="143" ${st?.imap_port === 143 ? 'selected' : ''}>143 (STARTTLS)</option>
          </select></label>
        </div>
        ${errHtml}
        <div class="row-btns">
          ${st?.configured ? `<button type="button" class="btn small danger-outline" id="conn-email-disconnect" ${busy ? 'disabled' : ''}>Disconnect</button>` : ''}
          <button type="submit" class="btn primary small" ${busy ? 'disabled' : ''}>${busy ? 'Verifying…' : st?.configured ? 'Update & Verify' : 'Connect & Verify'}</button>
        </div>
      </form>`;
    return;
  }

  if (id === 'github') {
    const st = connectors?.github;
    titleEl.textContent = 'Connect GitHub';
    subEl.textContent = 'Inspect repositories, read files, and manage issues';
    bodyEl.innerHTML = `
      ${st?.configured ? `<div class="conn-status-box">
        <div><b>${esc(st.account ?? '')}</b>${st.name ? `<div class="muted small">${esc(st.name)}</div>` : ''}</div>
        <span class="conn-connected-pill">Connected</span>
      </div>` : ''}
      <p class="muted small">Create a Personal Access Token at <a href="https://github.com/settings/tokens" target="_blank" rel="noopener">github.com/settings/tokens</a> (e.g. <code>repo</code>, <code>read:user</code>) and paste it below.</p>
      <form class="conn-dlg-form" id="conn-github-form">
        <label class="edit-field">Personal Access Token<input name="token" type="password" required autocomplete="off" spellcheck="false" placeholder="ghp_… or github_pat_…" ${busy ? 'disabled' : ''}></label>
        ${errHtml}
        <div class="row-btns">
          ${st?.configured ? `<button type="button" class="btn small danger-outline" id="conn-github-disconnect" ${busy ? 'disabled' : ''}>Disconnect</button>` : ''}
          <button type="submit" class="btn primary small" ${busy ? 'disabled' : ''}>${busy ? 'Verifying…' : st?.configured ? 'Replace Token' : 'Connect & Verify'}</button>
        </div>
      </form>`;
    return;
  }

  if (id === 'telegram') {
    const tg = afChannels?.telegram;
    titleEl.textContent = 'Connect Telegram';
    subEl.textContent = 'Command Agent Father remotely from Telegram';
    bodyEl.innerHTML = `
      ${tg?.configured ? `<div class="conn-status-box">
        <div><b>${esc(tg.account ?? '@bot')}</b><div class="muted small">${tg.active ? 'Bot online & listening' : 'Configured'}</div></div>
        <span class="conn-connected-pill">${tg.active ? 'Connected' : 'Configured'}</span>
      </div>` : ''}
      ${tg?.active && tg.deep_link ? `<div class="row-btns" style="justify-content:flex-start;margin-top:0">
        <a class="btn primary small" href="${esc(tg.deep_link)}" target="_blank" rel="noopener">Open in Telegram</a>
      </div>` : ''}
      <div class="helper">${qrSvg('https://t.me/BotFather')}<span>Create a dedicated bot with <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> (<code>/newbot</code>) and paste its token below.</span></div>
      <form class="conn-dlg-form" id="conn-tg-form">
        <label class="edit-field">Telegram bot token<input name="token" type="password" required autocomplete="off" spellcheck="false" placeholder="123456789:AA…" ${busy ? 'disabled' : ''}></label>
        ${errHtml}
        <div class="row-btns">
          ${tg?.configured ? `<button type="button" class="btn small danger-outline" id="conn-tg-disconnect" ${busy ? 'disabled' : ''}>Disconnect</button>` : ''}
          <button type="submit" class="btn primary small" ${busy ? 'disabled' : ''}>${busy ? 'Connecting…' : tg?.configured ? 'Replace Bot' : 'Connect Bot'}</button>
        </div>
      </form>`;
    return;
  }

  const wa = afChannels?.whatsapp;
  titleEl.textContent = 'Connect WhatsApp';
  subEl.textContent = 'Link WhatsApp Web for Agent Father & shared agent access';
  const qrHtml = wa?.qr && !wa.connected
    ? `<div class="af-wa-qr">${qrSvg(wa.qr)}<p class="small">Open <b>WhatsApp → Linked devices → Link a device</b> and scan this QR code.</p></div>`
    : '';
  bodyEl.innerHTML = `
    ${wa?.connected ? `<div class="conn-status-box">
      <div><b>+${esc(wa.phone ?? '')}</b>${wa.name ? `<div class="muted small">${esc(wa.name)}</div>` : ''}</div>
      <span class="conn-connected-pill">Connected</span>
    </div>` : ''}
    ${wa?.active && wa.deep_link ? `<div class="row-btns" style="justify-content:flex-start;margin-top:0">
      <a class="btn primary small" href="${esc(wa.deep_link)}" target="_blank" rel="noopener">Open in WhatsApp</a>
    </div>` : ''}
    ${qrHtml}
    ${!wa?.connected && !wa?.qr ? '<p class="muted small">Click <b>Generate QR code</b> below to link your WhatsApp account via WhatsApp Web.</p>' : ''}
    ${errHtml}
    <div class="row-btns">
      ${wa?.connected || wa?.status === 'pairing' ? `<button type="button" class="btn small danger-outline" id="conn-wa-disconnect" ${busy ? 'disabled' : ''}>Disconnect</button>` : ''}
      ${!wa?.connected ? `<button type="button" class="btn primary small" id="conn-wa-connect" ${busy ? 'disabled' : ''}>${busy ? 'Starting…' : wa?.qr ? 'Refresh QR' : 'Generate QR code'}</button>` : ''}
    </div>`;
}

let voiceRecorder: MediaRecorder | null = null;
let voiceStream: MediaStream | null = null;
let voiceCtx: AudioContext | null = null;
let voiceAnalyser: AnalyserNode | null = null;
let voiceRafId = 0;
let voiceTimerId = 0;
let voiceStartMs = 0;
let voiceChunks: BlobPart[] = [];
let voiceCancelRequested = false;
let voiceBusy = false;

function voiceProviderBadgeText(): string {
  const hasGroq = providers.some((p) => p.id === 'groq' && p.configured) || Boolean(afProvider?.providers?.includes('groq'));
  const hasGemini = providers.some((p) => p.id === 'gemini' && p.configured) || Boolean(afProvider?.providers?.includes('gemini'));
  if (hasGroq) return 'Groq Whisper';
  if (hasGemini) return 'Gemini Flash';
  return 'Groq / Gemini';
}

function cleanupVoiceAudio(): void {
  if (voiceRafId) {
    cancelAnimationFrame(voiceRafId);
    voiceRafId = 0;
  }
  if (voiceTimerId) {
    window.clearInterval(voiceTimerId);
    voiceTimerId = 0;
  }
  if (voiceStream) {
    voiceStream.getTracks().forEach((t) => t.stop());
    voiceStream = null;
  }
  if (voiceCtx) {
    void voiceCtx.close().catch(() => undefined);
    voiceCtx = null;
  }
  voiceAnalyser = null;
  voiceRecorder = null;
}

function resetVoiceDockUi(): void {
  const dock = $('#af-voice-dock');
  dock.hidden = true;
  dock.classList.remove('is-transcribing');
  dock.style.setProperty('--voice-level', '0.08');
  $('#af-voice-btn').classList.remove('is-recording');
  $<HTMLButtonElement>('#af-voice-stop').disabled = false;
  $<HTMLButtonElement>('#af-voice-cancel').disabled = false;
  document.querySelectorAll<HTMLElement>('#af-voice-bars span').forEach((bar) => {
    bar.style.height = '4px';
  });
}

function renderVoiceMeterFrame(): void {
  if (!voiceAnalyser || !voiceRecorder || voiceRecorder.state !== 'recording') return;
  const bins = new Uint8Array(voiceAnalyser.frequencyBinCount);
  voiceAnalyser.getByteFrequencyData(bins);
  let sum = 0;
  const useful = Math.min(bins.length, 32);
  for (let i = 0; i < useful; i += 1) sum += bins[i];
  const avg = useful > 0 ? sum / (useful * 255) : 0;
  const level = Math.min(1, Math.max(0.05, avg * 2.2));
  $('#af-voice-dock').style.setProperty('--voice-level', level.toFixed(3));

  const bars = document.querySelectorAll<HTMLElement>('#af-voice-bars span');
  const mid = (bars.length - 1) / 2;
  bars.forEach((bar, idx) => {
    const bin = bins[Math.min(bins.length - 1, 1 + idx * 2)] ?? 0;
    const distBias = 1 - Math.abs(idx - mid) / (mid + 1.5) * 0.35;
    const h = Math.round(4 + (bin / 255) * 18 * distBias);
    bar.style.height = `${Math.max(4, Math.min(22, h))}px`;
  });
  voiceRafId = requestAnimationFrame(renderVoiceMeterFrame);
}

async function transcribeRecordedAudio(blob: Blob): Promise<void> {
  const dock = $('#af-voice-dock');
  dock.classList.add('is-transcribing');
  $('#af-voice-status').textContent = `Transcribing via ${voiceProviderBadgeText()}…`;
  $<HTMLButtonElement>('#af-voice-stop').disabled = true;
  $<HTMLButtonElement>('#af-voice-cancel').disabled = true;
  voiceBusy = true;

  try {
    const mimeType = blob.type || 'audio/webm';
    const headers: Record<string, string> = {'Content-Type': mimeType};
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    const r = await fetch('/api/voice/transcribe?provider=auto', {method: 'POST', headers, body: blob});
    if (r.status === 401) {
      location.href = '/login';
      return;
    }
    const raw = await r.text();
    let parsed: {text?: string; detail?: string} | null = null;
    try {
      parsed = raw.trim() ? (JSON.parse(raw) as {text?: string; detail?: string}) : null;
    } catch {
      parsed = null;
    }
    if (!r.ok) {
      throw new Error(parsed?.detail || `Transcription failed (${r.status})`);
    }
    const text = (parsed?.text || '').trim();
    if (!text) {
      afChatError = 'No speech was detected in the recording. Please try again.';
      renderAfChat();
      return;
    }
    const inp = $<HTMLTextAreaElement>('#af-input');
    const existing = inp.value.trim();
    setComposerText(existing ? `${existing} ${text}` : text, true);
    afChatError = null;
    renderAfChat();
  } catch (err) {
    afChatError = (err as Error).message;
    renderAfChat();
  } finally {
    voiceBusy = false;
    resetVoiceDockUi();
  }
}

async function startVoiceRecording(): Promise<void> {
  if (afBusy || voiceBusy) return;
  if (voiceRecorder && voiceRecorder.state === 'recording') {
    stopAndTranscribeVoice();
    return;
  }
  if (!window.isSecureContext) {
    afChatError = 'Microphone input requires HTTPS or localhost. Open the app over HTTPS to record voice.';
    renderAfChat();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    afChatError = 'Voice recording is not supported in this browser.';
    renderAfChat();
    return;
  }
  afChatError = null;
  voiceCancelRequested = false;
  voiceChunks = [];

  try {
    voiceStream = await navigator.mediaDevices.getUserMedia({audio: true});
    const AudioCtx = window.AudioContext || (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
    if (AudioCtx) {
      voiceCtx = new AudioCtx();
      const source = voiceCtx.createMediaStreamSource(voiceStream);
      voiceAnalyser = voiceCtx.createAnalyser();
      voiceAnalyser.fftSize = 128;
      voiceAnalyser.smoothingTimeConstant = 0.72;
      source.connect(voiceAnalyser);
    }

    const preferredMimes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    const chosenMime = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    voiceRecorder = chosenMime ? new MediaRecorder(voiceStream, {mimeType: chosenMime}) : new MediaRecorder(voiceStream);
    voiceRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) voiceChunks.push(ev.data);
    };
    voiceRecorder.onstop = () => {
      const canceled = voiceCancelRequested;
      const mime = voiceRecorder?.mimeType || chosenMime || 'audio/webm';
      const chunks = voiceChunks.slice();
      voiceChunks = [];
      cleanupVoiceAudio();
      if (canceled || !chunks.length) {
        resetVoiceDockUi();
        return;
      }
      const blob = new Blob(chunks, {type: mime});
      if (blob.size < 256) {
        resetVoiceDockUi();
        return;
      }
      void transcribeRecordedAudio(blob);
    };

    const dock = $('#af-voice-dock');
    dock.hidden = false;
    dock.classList.remove('is-transcribing');
    $('#af-voice-btn').classList.add('is-recording');
    $('#af-voice-status').textContent = 'Listening…';
    $('#af-voice-prov').textContent = voiceProviderBadgeText();
    voiceStartMs = Date.now();
    $('#af-voice-timer').textContent = '0:00';
    voiceTimerId = window.setInterval(() => {
      const sec = Math.floor((Date.now() - voiceStartMs) / 1000);
      const mins = Math.floor(sec / 60);
      const rem = sec % 60;
      $('#af-voice-timer').textContent = `${mins}:${String(rem).padStart(2, '0')}`;
      if (sec >= 90) stopAndTranscribeVoice();
    }, 250);

    voiceRecorder.start(200);
    renderVoiceMeterFrame();
  } catch (err) {
    cleanupVoiceAudio();
    resetVoiceDockUi();
    afChatError = (err as Error).name === 'NotAllowedError'
      ? 'Microphone permission was denied. Allow microphone access in your browser to use voice input.'
      : `Could not start microphone: ${(err as Error).message}`;
    renderAfChat();
  }
}

function stopAndTranscribeVoice(): void {
  if (!voiceRecorder || voiceRecorder.state !== 'recording') return;
  voiceCancelRequested = false;
  voiceRecorder.stop();
}

function cancelVoiceRecording(): void {
  if (voiceRecorder && voiceRecorder.state === 'recording') {
    voiceCancelRequested = true;
    voiceRecorder.stop();
  } else {
    cleanupVoiceAudio();
    resetVoiceDockUi();
  }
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
      loadConnectors().catch(() => null),
    ]);
    afRuntime = rt;
    setAfChat(chat);
  } catch (e) {
    afChatError = (e as Error).message;
  }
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

function smartNewChat(): void {
  if (afBusy) return;
  if (currentView !== 'agentfather') {
    showView('agentfather');
  }
  if (afChat && !afChatHasActivity(afChat)) {
    $('#af-blueprints-tray').hidden = true;
    syncComposerState();
    $<HTMLTextAreaElement>('#af-input').focus();
    return;
  }
  void startNewAfChat();
}

async function switchAfChat(chatId: string): Promise<void> {
  if (!chatId || afBusy) return;
  if (currentView !== 'agentfather') {
    showView('agentfather');
  }
  if (chatId === afChat?.id) return;
  stopAfReveal();
  afChatError = null;
  try {
    setAfChat(await api<AfChat>(`/agent-father/chats/${chatId}`));
  } catch (e) {
    afChatError = (e as Error).message;
  }
  renderAfChat();
}

async function deleteAfChatById(targetId: string): Promise<void> {
  if (!targetId || afBusy) return;
  stopAfReveal();
  afChatError = null;
  try {
    await api(`/agent-father/chats/${targetId}`, {method: 'DELETE'});
    if (afChat?.id === targetId) {
      saveActiveAfChatId(null);
      afChat = null;
      setAfChat(await api<AfChat>('/agent-father/chats'));
    } else if (afChat) {
      setAfChat(await api<AfChat>(`/agent-father/chats/${afChat.id}`));
    }
  } catch (e) {
    afChatError = (e as Error).message;
  }
  renderAfChat();
}

async function sendAfMessage(text: string, images: Array<{name: string; mime_type: string; data_base64: string}> = []): Promise<void> {
  if (!afChat || afBusy || (!text.trim() && images.length === 0)) return;
  stopAfReveal();
  closeTopAndComposerPopovers();
  const clean = text.trim();
  const display = images.length
    ? `${clean}${clean ? '\n\n' : ''}[Attached image${images.length === 1 ? '' : 's'}: ${images.map((i) => i.name).join(', ')}]`
    : clean;
  afBusy = true;
  afTurnCancelled = false;
  afTurnStartedAt = Date.now();
  afTurnAbort = new AbortController();
  const activeAbort = afTurnAbort;
  afThinkingText = describeAfThinking();
  afChatNotice = null;
  afChatError = null;
  const chatId = afChat.id;
  const prevAssistantCount = visibleAfMessages(afChat).filter((m) => m.role === 'assistant').length;
  const optimistic = [...afChat.messages, {role: 'user' as const, content: display}];
  afChat = {...afChat, messages: optimistic};
  renderAfChat();
  let newReplyToReveal: {index: number; content: string} | null = null;
  const elapsedTimer = window.setInterval(() => {
    if (!afBusy || afTurnCancelled) return;
    const el = document.getElementById('af-think-elapsed');
    if (el) {
      const s = Math.max(1, Math.floor((Date.now() - afTurnStartedAt) / 1000));
      el.textContent = `${s}s`;
    }
  }, 1000);
  const pollTimer = setInterval(() => {
    if (!afBusy || afTurnCancelled) return;
    void api<{agent_father?: {status_detail?: string}}>('/office?after=0&after_af=0')
      .then((snap) => {
        if (!afBusy || afTurnCancelled) return;
        const next = describeAfThinking(snap?.agent_father?.status_detail);
        if (next !== afThinkingText) {
          afThinkingText = next;
          const row = document.querySelector<HTMLElement>('.af-thinking-row');
          if (row) {
            row.title = next;
            const lbl = row.querySelector<HTMLElement>('.af-think-label');
            if (lbl) lbl.textContent = next !== AF_DEFAULT_THINKING ? next : 'Working';
          }
        }
      })
      .catch(() => undefined);
  }, 1200);
  try {
    const bodyPayload: Record<string, unknown> = {message: clean};
    if (images.length > 0) bodyPayload.images = images;
    const updated = await api<AfChat>(`/agent-father/chats/${chatId}/messages`, {
      method: 'POST',
      body: bodyPayload,
      signal: activeAbort.signal,
    });
    if (afTurnCancelled) return;
    setAfChat(updated);
    const vis = visibleAfMessages(updated);
    const lastAssistantIdx = vis.map((m, i) => (m.role === 'assistant' ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
    const newAssistantCount = vis.filter((m) => m.role === 'assistant').length;
    if (lastAssistantIdx >= 0 && newAssistantCount > prevAssistantCount) {
      newReplyToReveal = {index: lastAssistantIdx, content: vis[lastAssistantIdx].content};
    }
    afRuntime = await api<AfRuntimeStatus>('/agent-father/runtime').catch(() => afRuntime);
    void refresh();
  } catch (e) {
    if (afTurnCancelled || (e as Error)?.name === 'AbortError') {
      return;
    }
    const recoverReply = isTransientNetworkError(e);
    let recovered = false;
    if (recoverReply) {
      // The browser connection dropped, but the server often keeps running the turn and saves the reply.
      // Poll briefly to recover the completed reply seamlessly instead of showing "Failed to fetch".
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline && afChat?.id === chatId && !afTurnCancelled) {
        try {
          const polled = await api<AfChat & {turn_active?: boolean}>(`/agent-father/chats/${chatId}`);
          if (afTurnCancelled) return;
          setAfChat(polled);
          const vis = visibleAfMessages(polled);
          const lastAssistantIdx = vis.map((m, i) => (m.role === 'assistant' ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
          const newAssistantCount = vis.filter((m) => m.role === 'assistant').length;
          if (lastAssistantIdx >= 0 && newAssistantCount > prevAssistantCount) {
            newReplyToReveal = {index: lastAssistantIdx, content: vis[lastAssistantIdx].content};
            afChatError = null;
            recovered = true;
            break;
          }
          if (!polled.turn_active) {
            break;
          }
        } catch {
          // Keep trying briefly while recovering from a transient blip.
        }
        await new Promise((res) => setTimeout(res, 2000));
      }
    }
    if (!recovered && !afTurnCancelled) {
      afChatError = recoverReply
        ? 'Connection was interrupted while waiting for Agent Father. Your message was sent — please refresh the chat in a moment or send it again.'
        : (e as Error).message;
      try {
        setAfChat(await api<AfChat>(`/agent-father/chats/${chatId}`));
      } catch {
        // Keep optimistic message visible if refresh fails.
      }
    }
  } finally {
    window.clearInterval(elapsedTimer);
    clearInterval(pollTimer);
    if (afTurnAbort === activeAbort) afTurnAbort = null;
    afBusy = false;
    afTurnStartedAt = 0;
    afThinkingText = describeAfThinking();
    if (!afTurnCancelled && newReplyToReveal && afChat && afChat.id === chatId) {
      startAfReveal(chatId, newReplyToReveal.index, newReplyToReveal.content);
    }
    renderAfChat();
  }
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
  const note = notice ?? (isManager() ? null : 'Only a manager of your company can change this profile.');
  $('#company-notice').textContent = note ?? '';
  $('#company-notice').hidden = !note;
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
    renderSidebarUser();
    renderSidebarBadges();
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

// ---------------------------------------------------------------- Quick Search & Jump (⌘K)
function renderCmdSearch(query: string): void {
  const q = query.trim().toLowerCase();
  const views: Array<{label: string; sub: string; action: string}> = [
    {label: 'Agent Father', sub: 'Orchestrator workspace', action: 'view:agent-father'},
    {label: 'Agents', sub: `${agents.length} agent(s)`, action: 'view:agents'},
    {label: 'Company', sub: company?.name || 'Business profile', action: 'view:company'},
    {label: 'Skills & Tools', sub: 'Capabilities library', action: 'view:skills'},
    {label: 'Model providers', sub: 'API keys, Father LLM & channels', action: 'view:providers'},
    {label: 'Fine Tuning', sub: 'Train & verify agents on files', action: 'view:fine-tuning'},
    {label: '3D Office', sub: 'Live 3D AI workspace', action: 'view:office'},
  ].filter((v) => !q || v.label.toLowerCase().includes(q) || v.sub.toLowerCase().includes(q));

  const matchedAgents = agents
    .filter((a) => !q || a.name.toLowerCase().includes(q) || a.job.toLowerCase().includes(q))
    .slice(0, 8);

  const sessions = afChat?.sessions ?? [];
  const matchedChats = sessions
    .filter((s) => !q || s.title.toLowerCase().includes(q))
    .slice(0, 8);

  const parts: string[] = [];
  if (views.length) {
    parts.push('<div class="cmd-sec-lbl">Views</div>');
    parts.push(...views.map((v) =>
      `<button type="button" class="cmd-res-btn" data-cmd-act="${esc(v.action)}"><span>${esc(v.label)}</span><span class="cmd-res-sub">${esc(v.sub)}</span></button>`,
    ));
  }
  if (matchedAgents.length) {
    parts.push('<div class="cmd-sec-lbl">Agents</div>');
    parts.push(...matchedAgents.map((a) =>
      `<button type="button" class="cmd-res-btn" data-cmd-act="agent:${esc(a.id)}"><span><b>${esc(a.name)}</b></span><span class="cmd-res-sub">${esc(STATE_LABEL[a.state] ?? a.state)} · ${esc(a.channel_account || a.runtime)}</span></button>`,
    ));
  }
  if (matchedChats.length) {
    parts.push('<div class="cmd-sec-lbl">Saved Father Chats</div>');
    parts.push(...matchedChats.map((s) =>
      `<button type="button" class="cmd-res-btn" data-cmd-act="chat:${esc(s.id)}"><span>${esc(s.title)}</span><span class="cmd-res-sub">${s.message_count} msgs</span></button>`,
    ));
  }
  $('#cmd-search-results').innerHTML = parts.length
    ? parts.join('')
    : '<div class="muted small" style="padding:14px;text-align:center">No matching views, agents, or chats.</div>';
}

function openCmdSearch(): void {
  const dlg = $<HTMLDialogElement>('#cmd-search-dlg');
  const inp = $<HTMLInputElement>('#cmd-search-input');
  inp.value = '';
  renderCmdSearch('');
  dlg.showModal();
  inp.focus();
}

function handleSidebarChatListClick(e: Event): void {
  const el = e.target as HTMLElement;
  const delId = el.closest<HTMLElement>('[data-del-chat]')?.dataset.delChat;
  if (delId) {
    e.stopPropagation();
    void deleteAfChatById(delId);
    return;
  }
  const chatId = el.closest<HTMLElement>('[data-chat-id]')?.dataset.chatId;
  if (chatId) {
    closeSidebarPopovers();
    setMobileSidebarOpen(false);
    void switchAfChat(chatId);
  }
}

function showSidebarTooltipFor(target: HTMLElement): void {
  const text = target.dataset.tooltip?.trim();
  if (!text) return;
  const collapsed = $('#shell').classList.contains('is-collapsed') && window.innerWidth > 900;
  if (!collapsed) {
    const titleSpan = target.querySelector<HTMLElement>('.side-chat-title');
    if (!titleSpan || titleSpan.scrollWidth <= titleSpan.clientWidth + 1) return;
  }
  const tip = $('#sidebar-tooltip');
  tip.textContent = text;
  tip.hidden = false;
  const rect = target.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const isRtl = getComputedStyle(document.documentElement).direction === 'rtl';
  let left = isRtl ? rect.left - tipRect.width - 10 : rect.right + 10;
  if (left + tipRect.width > window.innerWidth - 8) {
    left = rect.left - tipRect.width - 10;
  }
  if (left < 8) {
    left = Math.min(rect.right + 10, window.innerWidth - tipRect.width - 8);
  }
  const top = Math.max(8, Math.min(rect.top + (rect.height - tipRect.height) / 2, window.innerHeight - tipRect.height - 8));
  tip.style.left = `${Math.round(Math.max(8, left))}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function positionSidebarPopover(popover: HTMLElement, anchor: HTMLElement, preferAbove: boolean): void {
  popover.hidden = false;
  const aRect = anchor.getBoundingClientRect();
  const pRect = popover.getBoundingClientRect();
  const isRtl = getComputedStyle(document.documentElement).direction === 'rtl';
  const collapsed = $('#shell').classList.contains('is-collapsed') && window.innerWidth > 900;

  let left: number;
  if (collapsed || !preferAbove) {
    left = isRtl ? aRect.left - pRect.width - 10 : aRect.right + 10;
    if (left + pRect.width > window.innerWidth - 8) left = aRect.left - pRect.width - 10;
    if (left < 8) left = 8;
  } else {
    left = isRtl ? aRect.right - pRect.width : aRect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - pRect.width - 8));
  }

  let top = preferAbove && !collapsed
    ? aRect.top - pRect.height - 8
    : collapsed && preferAbove
      ? aRect.bottom - pRect.height
      : aRect.top;
  top = Math.max(8, Math.min(top, window.innerHeight - pRect.height - 8));
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function requestSignOut(): void {
  closeSidebarPopovers();
  const dlg = $<HTMLDialogElement>('#confirm-logout');
  if (!dlg.open) dlg.showModal();
  $('#confirm-logout-cancel').focus();
}

// ---------------------------------------------------------------- events
$('#sidebar-toggle').addEventListener('click', () => {
  const shell = $('#shell');
  if (window.innerWidth <= 900) {
    setMobileSidebarOpen(false);
    return;
  }
  setSidebarCollapsed(!shell.classList.contains('is-collapsed'));
});
$('#sidebar-expand-foot').addEventListener('click', () => {
  const shell = $('#shell');
  setSidebarCollapsed(!shell.classList.contains('is-collapsed'));
});
$('#mobile-menu-btn').addEventListener('click', () => setMobileSidebarOpen(true));
$('#sidebar-scrim').addEventListener('click', () => setMobileSidebarOpen(false));
$('#brand-link').addEventListener('click', (e) => {
  e.preventDefault();
  void openAgentFather();
});
$('#side-new-chat').addEventListener('click', () => {
  setMobileSidebarOpen(false);
  smartNewChat();
});
$('#af-chat-list').addEventListener('click', handleSidebarChatListClick);
$('#rail-pop-chat-list').addEventListener('click', handleSidebarChatListClick);
$('#rail-pop-new-chat').addEventListener('click', () => {
  closeSidebarPopovers();
  smartNewChat();
});
$('#side-chats-rail-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = $('#rail-chats-popover');
  const willOpen = pop.hidden;
  closeSidebarPopovers();
  if (willOpen) {
    positionSidebarPopover(pop, $('#side-chats-rail-btn'), false);
    $('#side-chats-rail-btn').setAttribute('aria-expanded', 'true');
  }
});

function toggleAccountPopover(anchor: HTMLElement): void {
  const pop = $('#account-popover');
  const willOpen = pop.hidden;
  closeSidebarPopovers();
  if (willOpen) {
    positionSidebarPopover(pop, anchor, true);
    $('#account-menu-btn').setAttribute('aria-expanded', 'true');
    $('#foot-settings-btn').setAttribute('aria-expanded', 'true');
  }
}

$('#account-menu-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleAccountPopover($('#account-menu-btn'));
});
$('#foot-settings-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleAccountPopover($('#foot-settings-btn'));
});
$('#acc-company').addEventListener('click', () => {
  closeSidebarPopovers();
  openCompany();
});
$('#acc-providers').addEventListener('click', () => {
  closeSidebarPopovers();
  void openProviders();
});
$('#acc-connectors').addEventListener('click', () => {
  closeSidebarPopovers();
  void openAgentFather().then(() => {
    void loadConnectors().catch(() => null);
    $('#af-connect-popover').hidden = false;
  });
});
$('#acc-toggle-sidebar').addEventListener('click', () => {
  closeSidebarPopovers();
  setSidebarCollapsed(!$('#shell').classList.contains('is-collapsed'));
});
$('#acc-logout').addEventListener('click', requestSignOut);

$('#sidebar').addEventListener('pointerenter', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tooltip]');
  if (el) showSidebarTooltipFor(el);
}, true);
$('#sidebar').addEventListener('pointerleave', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tooltip]');
  if (el) hideSidebarTooltip();
}, true);
$('#sidebar').addEventListener('focusin', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tooltip]');
  if (el) showSidebarTooltipFor(el);
});
$('#sidebar').addEventListener('focusout', () => hideSidebarTooltip());

$('#cmd-search-btn').addEventListener('click', openCmdSearch);
$('#cmd-search-close').addEventListener('click', () => $<HTMLDialogElement>('#cmd-search-dlg').close());
$('#cmd-search-input').addEventListener('input', (e) => {
  renderCmdSearch((e.target as HTMLInputElement).value);
});
$('#cmd-search-results').addEventListener('click', (e) => {
  const act = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd-act]')?.dataset.cmdAct;
  if (!act) return;
  $<HTMLDialogElement>('#cmd-search-dlg').close();
  if (act === 'view:office') {
    location.href = '/office';
    return;
  }
  if (act.startsWith('view:')) {
    syncRoute('#' + act.slice(5));
    return;
  }
  if (act.startsWith('agent:')) {
    const aid = act.slice(6);
    const a = agents.find((x) => x.id === aid);
    showView('agents');
    if (a) {
      side = {mode: 'log', agentId: a.id};
      openSide(`Event log · ${a.name}`);
      renderAgents();
      void renderAgentSide();
    }
    return;
  }
  if (act.startsWith('chat:')) {
    void switchAfChat(act.slice(5));
  }
});

$('#agents-search').addEventListener('input', (e) => {
  agentsSearchQuery = (e.target as HTMLInputElement).value;
  renderAgents();
});
$('#open-af').addEventListener('click', () => void openAgentFather());
$('#empty').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('#empty-af')) {
    e.preventDefault();
    void openAgentFather();
  }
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

$('#voice-prov-box').addEventListener('change', (e) => {
  const el = e.target as HTMLElement;
  if (el.id === 'voice-prov-select') {
    voiceProvState.selected = (el as HTMLSelectElement).value as 'groq' | 'gemini';
    voiceProvState.error = null;
    renderVoiceProviderCard();
  }
});
$('#voice-prov-box').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('#voice-prov-key');
  const key = input.value.trim();
  if (!key) return;
  input.value = '';
  const pid = voiceProvState.selected;
  voiceProvState.busy = true;
  voiceProvState.error = null;
  renderVoiceProviderCard();
  try {
    await api(`/providers/${pid}`, {method: 'PUT', body: {key}});
    await loadProviders();
    provState.notice = `Voice-to-Text (${pid === 'groq' ? 'Groq Whisper' : 'Gemini Flash'}) is connected and ready.`;
    renderProviders();
  } catch (err) {
    voiceProvState.error = (err as Error).message;
  } finally {
    voiceProvState.busy = false;
    renderVoiceProviderCard();
  }
});
$('#voice-prov-box').addEventListener('click', async (e) => {
  if ((e.target as HTMLElement).id !== 'voice-prov-remove') return;
  const pid = voiceProvState.selected;
  voiceProvState.busy = true;
  voiceProvState.error = null;
  renderVoiceProviderCard();
  try {
    await api(`/providers/${pid}`, {method: 'DELETE'});
    await loadProviders();
    provState.notice = `Removed ${pid === 'groq' ? 'Groq' : 'Gemini'} key.`;
    renderProviders();
  } catch (err) {
    voiceProvState.error = (err as Error).message;
  } finally {
    voiceProvState.busy = false;
    renderVoiceProviderCard();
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
  if (el.id === 'af-q-back') {
    if (afQStep > 0) {
      afQStep -= 1;
      renderAfQuestionDock();
    }
    return;
  }
  if (el.id === 'af-q-next') {
    const pq = afChat?.pending_question;
    if (pq && afQStep < pq.questions.length - 1) {
      afQStep += 1;
      renderAfQuestionDock();
    }
    return;
  }
  if (el.id === 'af-q-other') {
    const inp = $<HTMLTextAreaElement>('#af-input');
    const shell = document.querySelector<HTMLElement>('.af-composer-shell');
    inp.focus();
    shell?.classList.add('is-custom-focus');
    setTimeout(() => shell?.classList.remove('is-custom-focus'), 1200);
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
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || afBusy) return;
  const active = document.activeElement as HTMLElement | null;
  if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
  if (document.querySelector('dialog[open]')) return;
  const pq = afChat?.pending_question;
  if (!pq || !pq.questions.length || currentView !== 'agentfather') return;
  if (/^[1-5]$/.test(e.key)) {
    const idx = Number(e.key) - 1;
    const btn = document.querySelector<HTMLButtonElement>(`#af-question-dock [data-q-opt="${idx}"]`);
    if (btn) {
      e.preventDefault();
      btn.click();
    }
  } else if (e.key === 'Escape') {
    const inp = $<HTMLTextAreaElement>('#af-input');
    if (inp) inp.focus();
  }
});
$('#af-starter-grid').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-starter]');
  const kind = btn?.dataset.starter;
  if (!kind || afBusy) return;
  const tray = $('#af-blueprints-tray');
  if (kind === 'more') {
    const open = tray.hidden;
    if (open) renderBlueprintsTray();
    tray.hidden = !open;
    btn?.classList.toggle('is-open', open);
    return;
  }
  tray.hidden = true;
  document.querySelectorAll('.af-starter-card.is-open').forEach((c) => c.classList.remove('is-open'));
  if (kind === 'create') {
    setComposerText('Design a new AI agent for our company: ', true);
  } else if (kind === 'skills') {
    setComposerText('Inspect my agents and recommend which skills and built-in tools to attach.', true);
  } else if (kind === 'tune') {
    setComposerText('Review and refine the instructions, tone, and red lines of ', true);
  } else if (kind === 'fleet') {
    void sendAfMessage('Show all my current agents, their states, and WhatsApp / Telegram links.');
  }
});

$('#af-blueprints-tray').addEventListener('click', (e) => {
  const idx = (e.target as HTMLElement).closest<HTMLElement>('[data-bp-idx]')?.dataset.bpIdx;
  if (idx === undefined) return;
  const bp = AF_BLUEPRINTS[Number(idx)];
  if (!bp) return;
  $('#af-blueprints-tray').hidden = true;
  setComposerText(bp.prompt, true);
});

$('#af-plus-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = $('#af-plus-popover');
  const wasHidden = pop.hidden;
  closeTopAndComposerPopovers();
  if (wasHidden) renderPlusPopover();
});
$('#af-plus-popover').addEventListener('click', (e) => {
  const pick = (e.target as HTMLElement).closest('[data-af-pick-files]');
  if (!pick) return;
  $('#af-plus-popover').hidden = true;
  const fi = document.getElementById('af-file-input') as HTMLInputElement | null;
  if (fi) {
    fi.value = '';
    fi.click();
  }
});
document.getElementById('af-file-input')?.addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    void afAttachFiles(input.files);
  }
});
document.getElementById('af-attach-tray')?.addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const rm = el.closest<HTMLElement>('[data-af-attach-rm]')?.dataset.afAttachRm;
  if (rm) {
    e.stopPropagation();
    afAttachments = afAttachments.filter((a) => a.id !== rm);
    renderAfAttachTray();
    syncComposerState();
    return;
  }
  const prevId = el.closest<HTMLElement>('[data-af-attach-preview]')?.dataset.afAttachPreview;
  if (prevId) {
    const att = afAttachments.find((a) => a.id === prevId);
    if (att) openAfAttachmentPreview(att);
  }
});
const afComposerShell = document.querySelector<HTMLElement>('.af-composer-shell');
if (afComposerShell) {
  afComposerShell.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      afComposerShell.classList.add('is-drag-over');
    }
  });
  afComposerShell.addEventListener('dragleave', (e) => {
    if (!afComposerShell.contains(e.relatedTarget as Node | null)) {
      afComposerShell.classList.remove('is-drag-over');
    }
  });
  afComposerShell.addEventListener('drop', (e) => {
    afComposerShell.classList.remove('is-drag-over');
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      e.preventDefault();
      void afAttachFiles(e.dataTransfer.files);
    }
  });
}

$('#af-connect-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = $('#af-connect-popover');
  const wasHidden = pop.hidden;
  closeTopAndComposerPopovers();
  if (wasHidden) openConnectPopover();
});
$('#af-connect-search').addEventListener('input', (e) => {
  connectSearchQuery = (e.target as HTMLInputElement).value;
  renderConnectPopover(true);
});
$('#af-connect-popover').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  if (el.closest('[data-conn-toggle="browser"]')) {
    void toggleBrowserConnector();
    return;
  }
  const openId = el.closest<HTMLElement>('[data-conn-open]')?.dataset.connOpen as LiveConnectorId | undefined;
  if (openId) {
    openConnectorDialog(openId);
    return;
  }
  const soonId = el.closest<HTMLElement>('[data-conn-soon]')?.dataset.connSoon;
  if (soonId) {
    const item = (connectors?.coming_soon ?? COMING_SOON_APPS_FALLBACK).find((x) => x.id === soonId);
    connectNotice = item ? `${item.name} — Coming soon. ${item.hint}.` : 'Coming soon.';
    renderConnectPopover(true);
  }
});

$('#conn-dlg-close').addEventListener('click', closeConnectorDialog);
$('#connector-dlg').addEventListener('close', () => {
  activeConnectorModal = null;
  connectorModalBusy = false;
  connectorModalError = null;
  syncWaPoll();
});
$('#conn-dlg-body').addEventListener('click', async (e) => {
  const el = e.target as HTMLElement;
  const presetKey = el.closest<HTMLElement>('[data-email-preset]')?.dataset.emailPreset;
  if (presetKey && EMAIL_PRESETS[presetKey]) {
    const p = EMAIL_PRESETS[presetKey];
    const form = document.querySelector<HTMLFormElement>('#conn-email-form');
    if (form) {
      (form.elements.namedItem('smtp_host') as HTMLInputElement).value = p.smtpHost;
      (form.elements.namedItem('smtp_port') as HTMLSelectElement).value = String(p.smtpPort);
      (form.elements.namedItem('imap_host') as HTMLInputElement).value = p.imapHost;
      (form.elements.namedItem('imap_port') as HTMLSelectElement).value = String(p.imapPort);
    }
    document.querySelectorAll('.conn-preset-btn').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.emailPreset === presetKey));
    const tip = document.querySelector<HTMLElement>('#conn-email-tip');
    if (tip) tip.textContent = p.tip;
    return;
  }
  if (el.id === 'conn-email-disconnect') {
    if (!confirm('Disconnect Email (SMTP/IMAP)?')) return;
    connectorModalBusy = true;
    connectorModalError = null;
    renderConnectorDialog();
    try {
      connectors = await api<ConnectorsSummary>('/connectors/email', {method: 'DELETE'});
      closeConnectorDialog();
    } catch (err) {
      connectorModalError = (err as Error).message;
      connectorModalBusy = false;
      renderConnectorDialog();
    }
    return;
  }
  if (el.id === 'conn-github-disconnect') {
    if (!confirm('Disconnect GitHub?')) return;
    connectorModalBusy = true;
    connectorModalError = null;
    renderConnectorDialog();
    try {
      connectors = await api<ConnectorsSummary>('/connectors/github', {method: 'DELETE'});
      closeConnectorDialog();
    } catch (err) {
      connectorModalError = (err as Error).message;
      connectorModalBusy = false;
      renderConnectorDialog();
    }
    return;
  }
  if (el.id === 'conn-tg-disconnect') {
    await disconnectAfTelegram();
    void loadConnectors();
    connectorModalError = afChanState.tgError;
    renderConnectorDialog();
    return;
  }
  if (el.id === 'conn-wa-connect') {
    connectorModalBusy = true;
    connectorModalError = null;
    renderConnectorDialog();
    await connectAfWhatsapp();
    connectorModalBusy = false;
    connectorModalError = afChanState.waError;
    renderConnectorDialog();
    return;
  }
  if (el.id === 'conn-wa-disconnect') {
    connectorModalBusy = true;
    renderConnectorDialog();
    await disconnectAfWhatsapp();
    void loadConnectors();
    connectorModalBusy = false;
    connectorModalError = afChanState.waError;
    renderConnectorDialog();
  }
});
$('#conn-dlg-body').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const data = new FormData(form);
  connectorModalBusy = true;
  connectorModalError = null;
  renderConnectorDialog();
  try {
    if (form.id === 'conn-email-form') {
      connectors = await api<ConnectorsSummary>('/connectors/email', {
        method: 'PUT',
        body: {
          email: String(data.get('email') ?? ''),
          password: String(data.get('password') ?? ''),
          smtp_host: String(data.get('smtp_host') ?? ''),
          smtp_port: Number(data.get('smtp_port') ?? 465),
          imap_host: String(data.get('imap_host') ?? ''),
          imap_port: Number(data.get('imap_port') ?? 993),
        },
      });
      closeConnectorDialog();
      return;
    }
    if (form.id === 'conn-github-form') {
      connectors = await api<ConnectorsSummary>('/connectors/github', {
        method: 'PUT',
        body: {token: String(data.get('token') ?? '')},
      });
      closeConnectorDialog();
      return;
    }
    if (form.id === 'conn-tg-form') {
      const tok = String(data.get('token') ?? '').trim();
      await saveAfTelegram(tok);
      void loadConnectors();
      if (afChanState.tgError) {
        connectorModalError = afChanState.tgError;
      } else {
        connectorModalBusy = false;
        renderConnectorDialog();
        return;
      }
    }
  } catch (err) {
    connectorModalError = (err as Error).message;
  }
  connectorModalBusy = false;
  renderConnectorDialog();
});

$('#af-voice-btn').addEventListener('click', () => {
  void startVoiceRecording();
});
$('#af-voice-stop').addEventListener('click', stopAndTranscribeVoice);
$('#af-voice-cancel').addEventListener('click', cancelVoiceRecording);

$('#af-slash-menu').addEventListener('click', (e) => {
  const cmd = (e.target as HTMLElement).closest<HTMLElement>('[data-slash-cmd]')?.dataset.slashCmd;
  if (cmd) applySlashCommand(cmd);
});

document.getElementById('af-send')?.addEventListener('click', (e) => {
  if (afBusy) {
    e.preventDefault();
    e.stopPropagation();
    stopActiveAfTurn();
  }
});

$('#af-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (afBusy) {
    stopActiveAfTurn();
    return;
  }
  const inp = $<HTMLTextAreaElement>('#af-input');
  const typed = inp.value.trim();
  if ((!typed && afAttachments.length === 0) || afAttachingCount > 0) return;
  const outgoing = buildAfOutgoingMessage(typed, afAttachments);
  inp.value = '';
  afAttachments = [];
  renderAfAttachTray();
  syncComposerState();
  void sendAfMessage(outgoing.text, outgoing.images);
});
$('#af-input').addEventListener('paste', (e) => {
  const cd = e.clipboardData;
  if (!cd) return;
  const files: File[] = [];
  if (cd.items) {
    for (const item of Array.from(cd.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
  }
  if (!files.length && cd.files && cd.files.length > 0) {
    files.push(...Array.from(cd.files));
  }
  if (files.length > 0) {
    e.preventDefault();
    void afAttachFiles(files);
    return;
  }
  const pastedText = cd.getData('text/plain') || '';
  const lineCount = pastedText.split(/\r\n|\r|\n/).length;
  if (pastedText.length >= AF_PASTE_TEXT_MIN_CHARS || lineCount >= AF_PASTE_TEXT_MIN_LINES) {
    e.preventDefault();
    afAddPastedText(pastedText);
  }
});
$('#af-input').addEventListener('input', () => {
  slashSelectedIdx = 0;
  renderSlashMenu();
  syncComposerState();
});
$('#af-input').addEventListener('keydown', (e) => {
  const slashMenu = $('#af-slash-menu');
  if (!slashMenu.hidden) {
    const items = Array.from(slashMenu.querySelectorAll<HTMLButtonElement>('[data-slash-cmd]'));
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      slashSelectedIdx = (slashSelectedIdx + 1) % items.length;
      renderSlashMenu();
      return;
    }
    if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault();
      slashSelectedIdx = (slashSelectedIdx - 1 + items.length) % items.length;
      renderSlashMenu();
      return;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && items[slashSelectedIdx]) {
      e.preventDefault();
      const cmd = items[slashSelectedIdx].dataset.slashCmd;
      if (cmd) applySlashCommand(cmd);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      slashMenu.hidden = true;
      return;
    }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('#af-form').dispatchEvent(new Event('submit', {cancelable: true}));
  }
});
$('#af-chat-body').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const copyBtn = el.closest<HTMLButtonElement>('[data-af-copy-idx]');
  if (copyBtn && afChat) {
    const idx = Number(copyBtn.dataset.afCopyIdx);
    const msg = visibleAfMessages(afChat)[idx];
    if (msg) {
      void navigator.clipboard?.writeText(msg.content).then(() => {
        const lbl = copyBtn.querySelector('span');
        if (lbl) {
          lbl.textContent = 'Copied';
          copyBtn.classList.add('is-copied');
          setTimeout(() => {
            lbl.textContent = 'Copy';
            copyBtn.classList.remove('is-copied');
          }, 1500);
        }
      }).catch(() => undefined);
    }
    return;
  }
  if (afRevealKey !== null && el.closest('[data-af-streaming="1"]') && !window.getSelection()?.toString()) {
    stopAfReveal();
    renderAfChat();
    return;
  }
  const applyId = el.closest<HTMLElement>('[data-prop-apply]')?.dataset.propApply;
  if (applyId) { afEditMenuProposal = null; void applyAfProposal(applyId); return; }
  const rejectId = el.closest<HTMLElement>('[data-prop-reject]')?.dataset.propReject;
  if (rejectId) { afEditMenuProposal = null; void rejectAfProposal(rejectId); return; }
  const editMenuId = el.closest<HTMLElement>('[data-prop-edit-menu]')?.dataset.propEditMenu;
  if (editMenuId) {
    afEditMenuProposal = afEditMenuProposal === editMenuId ? null : editMenuId;
    renderAfChat();
    return;
  }
  const editManualId = el.closest<HTMLElement>('[data-prop-edit-manual]')?.dataset.propEditManual;
  if (editManualId && afChat) {
    afEditMenuProposal = null;
    const prop = afChat.proposals.find((x) => x.id === editManualId);
    if (prop?.status === 'applied' && prop.agent_id) {
      openEditModal(prop.agent_id);
    } else if (prop) {
      afEditingProposal = editManualId;
      renderAfChat();
    }
    return;
  }
  const editAfId = el.closest<HTMLElement>('[data-prop-edit-af]')?.dataset.propEditAf;
  if (editAfId && afChat) {
    afEditMenuProposal = null;
    const prop = afChat.proposals.find((x) => x.id === editAfId);
    const name = String(((prop?.payload?.config ?? {}) as Partial<AgentConfig>).name ?? prop?.title ?? 'agent').trim();
    const input = $<HTMLTextAreaElement>('#af-input');
    input.value = prop?.status === 'applied'
      ? `Edit agent "${name}": `
      : `Edit the proposed agent "${name}": `;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    renderAfChat();
    return;
  }
  if (el.closest('[data-prop-edit-cancel]')) {
    afEditingProposal = null;
    renderAfChat();
    return;
  }
  const shareBtn = el.closest<HTMLElement>('[data-share-agent]');
  if (shareBtn?.dataset.shareAgent) {
    openShareMenu(shareBtn.dataset.shareAgent, shareBtn);
  }
});

$('#af-chat-body').addEventListener('submit', (e) => {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>('[data-prop-edit-form]');
  if (!form || !afChat) return;
  e.preventDefault();
  const id = form.dataset.propEditForm ?? '';
  if (!id || afApplyingProposal.has(id)) return;
  const data = new FormData(form);
  const body = {
    name: String(data.get('name') ?? '').trim(),
    job: String(data.get('job') ?? '').trim(),
    instructions: String(data.get('instructions') ?? '').trim(),
    prohibited_tasks: String(data.get('prohibited_tasks') ?? ''),
  };
  afApplyingProposal.add(id);
  afChatError = null;
  renderAfChat();
  void api<{proposal: AfProposal}>(`/agent-father/proposals/${encodeURIComponent(id)}`, {method: 'PATCH', body})
    .then((res) => {
      if (afChat) {
        afChat = {...afChat, proposals: afChat.proposals.map((item) => (item.id === id ? res.proposal : item))};
      }
      afEditingProposal = null;
    })
    .catch((err) => { afChatError = (err as Error).message; })
    .finally(() => { afApplyingProposal.delete(id); renderAfChat(); });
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
$('#logout').addEventListener('click', requestSignOut);
$('#confirm-logout-cancel').addEventListener('click', () => $<HTMLDialogElement>('#confirm-logout').close());
$('#confirm-logout-ok').addEventListener('click', async () => {
  const okBtn = $<HTMLButtonElement>('#confirm-logout-ok');
  okBtn.disabled = true;
  try {
    await api('/logout', {method: 'POST'});
    location.href = '/login';
  } finally {
    okBtn.disabled = false;
  }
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
document.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (!target.closest('.af-composer-dock')) {
    $('#af-slash-menu').hidden = true;
    $('#af-plus-popover').hidden = true;
    $('#af-connect-popover').hidden = true;
  }
  if (!target.closest('#rail-chats-popover') && !target.closest('#account-popover') && !target.closest('#sidebar')) {
    closeSidebarPopovers();
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openCmdSearch();
    return;
  }
  if (e.key === 'Escape') {
    closeTopAndComposerPopovers();
    if ($('#shell').classList.contains('mobile-open')) {
      setMobileSidebarOpen(false);
    }
    if (shareMenu) {
      e.preventDefault();
      closeShareMenu(true);
    }
  }
});
window.addEventListener('resize', () => {
  if (shareMenu) closeShareMenu();
  closeSidebarPopovers();
});
window.addEventListener('scroll', () => {
  if (shareMenu) closeShareMenu();
  hideSidebarTooltip();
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

// ---------------------------------------------------------------- team roles (manager / employee)
/** Shows only what the signed-in person may use: company settings and the Team page are for managers. */
function applyRoleUi(mustChangePassword: boolean): void {
  const manager = isManager();
  $('#nav-team').hidden = !manager;
  for (const sel of ['#nav-skills', '#nav-providers', '#acc-providers', '#acc-connectors']) {
    $(sel).hidden = !manager;
  }
  $('#acc-company').querySelector('span:last-child')!.textContent = manager ? 'Company settings' : 'Company profile';
  // Employees read the company profile; only managers change it.
  const f = $<HTMLFormElement>('#company-form');
  for (const el of Array.from(f.elements)) {
    (el as HTMLInputElement).disabled = !manager;
  }
  $('#company-save').hidden = !manager;
  if (!manager) {
    $('#company-notice').textContent = 'Only a manager of your company can change this profile.';
  }
  if (mustChangePassword) openPasswordDialog(true);
}

function ownerLabel(id: string | null | undefined): string {
  if (!id) return '';
  if (id === userId) return 'You';
  const m = teamMembers.find((x) => x.id === id);
  return m ? (m.name || m.email) : '';
}

/** The agent whose people list is open, with the boxes ticked so far (kept across the 2 s refresh). */
let peopleEdit: {agentId: string; ids: Set<string>} | null = null;

/** Managers see who an agent is assigned to and pick any number of people of the company. */
function renderAgentOwner(a: Agent): string {
  if (!isManager() || teamMembers.length < 2) return '';
  const ids = a.member_ids ?? [];
  const names = ids.map(ownerLabel).filter(Boolean);
  const label = names.length ? names.join(', ') : 'Nobody yet (managers only)';
  const editing = peopleEdit?.agentId === a.id;
  const ticked = editing && peopleEdit ? peopleEdit.ids : new Set(ids);
  const boxes = teamMembers.map((m) => `<label class="people-opt">
      <input type="checkbox" data-people-of="${esc(a.id)}" value="${esc(m.id)}" ${ticked.has(m.id) ? 'checked' : ''}>
      <span>${esc(m.id === userId ? 'You' : (m.name || m.email))}</span>${m.name || m.id === userId ? `<small>${esc(m.email)}</small>` : ''}
      ${m.role === 'manager' ? '<em>manager</em>' : ''}</label>`).join('');
  return `<div class="people-pick ${editing ? 'open' : ''}">
    <button type="button" class="people-sum" data-people-toggle="${esc(a.id)}" aria-expanded="${editing}" title="People this agent is assigned to">
      <span aria-hidden="true">👤</span> ${esc(label)} <span class="people-caret" aria-hidden="true">▾</span></button>
    ${editing ? `<div class="people-menu" role="group" aria-label="People for ${esc(a.name)}">
      <p class="muted small">Who works with ${esc(a.name)}? Each person sees it in their agents.</p>${boxes}
      <div class="row-btns"><button class="btn small primary" type="button" data-people-save="${esc(a.id)}">Save</button>
      <button class="btn small" type="button" data-people-cancel="${esc(a.id)}">Cancel</button></div></div>` : ''}
  </div>`;
}

function renderOwnerFilter(): void {
  const sel = $<HTMLSelectElement>('#agents-owner-filter');
  sel.hidden = !isManager() || teamMembers.length < 2;
  if (sel.hidden) {
    agentsOwnerFilter = '';
    return;
  }
  if (agentsOwnerFilter && !teamMembers.some((m) => m.id === agentsOwnerFilter)) agentsOwnerFilter = '';
  sel.innerHTML = `<option value="">Everyone's agents</option>` + teamMembers.map((m) =>
    `<option value="${esc(m.id)}" ${m.id === agentsOwnerFilter ? 'selected' : ''}>${esc(m.id === userId ? 'My agents' : (m.name || m.email))}</option>`).join('');
}

async function loadTeam(): Promise<void> {
  if (!isManager()) {
    teamMembers = [];
    return;
  }
  const res = await api<{members: TeamMember[]}>('/team');
  teamMembers = Array.isArray(res.members) ? res.members : [];
  renderOwnerFilter();
  renderAgents();
  if (currentView === 'team') renderTeam();
}

async function openTeam(): Promise<void> {
  if (!isManager()) {
    showView('agents');
    return;
  }
  showView('team');
  renderTeam();
  renderInviteHint();
  await Promise.all([
    loadTeam().catch((e) => showTeamError((e as Error).message)),
    loadConnectors().then(renderInviteHint).catch(() => null),
  ]);
}

/** Says which mailbox invitations are sent from (the Email connector), or that a link will be shown. */
function renderInviteHint(): void {
  const acct = connectors?.email.configured ? connectors.email.account : null;
  $('#team-invite-hint').textContent = acct
    ? `(sent from ${acct}; they choose their own password from the link)`
    : connectors
      ? '(no email account connected in Connect apps: you will get a link to send yourself)'
      : '';
  $('#team-connect-email').hidden = !connectors || Boolean(acct);
}

// Opens Connect apps (in Agent Father's composer) so the manager can link the mailbox invitations come from.
$('#team-connect-email').addEventListener('click', (e) => {
  e.preventDefault();
  void openAgentFather().then(() => {
    void loadConnectors().catch(() => null);
    openConnectPopover();
  });
});

/** After an invitation: says whether it was emailed and always shows the link (to share another way). */
function showTeamInvite(email: string, res: {invite_url: string; expires_in_days: number; email_sent: boolean; email_error: string | null}): void {
  const box = $('#team-secret');
  box.classList.toggle('warn', !res.email_sent);
  box.innerHTML = `<p><b>${res.email_sent ? `Invitation sent to ${esc(email)}.` : `Account created for ${esc(email)}.`}</b>
      ${res.email_sent ? 'They open the link in the email, choose their password and are signed in.' : esc(res.email_error ?? 'Send them this link.')}</p>
    <p class="muted small">Invitation link (works once, for ${res.expires_in_days} days):</p>
    <code class="invite-link">${esc(res.invite_url)}</code>
    <div class="row-btns"><button class="btn small" type="button" id="team-secret-copy">Copy link</button><button class="btn small" type="button" id="team-secret-close">Done</button></div>`;
  box.hidden = false;
  $('#team-secret-copy').addEventListener('click', () => {
    void navigator.clipboard?.writeText(res.invite_url).then(() => { $('#team-secret-copy').textContent = 'Copied'; }).catch(() => undefined);
  });
  $('#team-secret-close').addEventListener('click', () => { box.hidden = true; box.innerHTML = ''; });
}

function showTeamError(msg: string | null): void {
  $('#team-err').textContent = msg ?? '';
  $('#team-err').hidden = !msg;
}

function renderTeam(): void {
  const managers = teamMembers.filter((m) => m.role === 'manager').length;
  $('#team-rows').innerHTML = teamMembers.map((m) => {
    const self = m.id === userId;
    const lastManager = m.role === 'manager' && managers <= 1;
    return `<tr data-member="${esc(m.id)}">
      <td><div class="t-name">${esc(m.name || m.email)}${self ? ' <span class="muted small">(you)</span>' : ''}</div>
          ${m.name ? `<div class="t-mail">${esc(m.email)}</div>` : ''}
          ${m.must_change_password ? '<div class="t-mail">Has not chosen a password yet</div>' : ''}</td>
      <td>${self || lastManager
        ? `<span class="role-badge ${m.role}">${m.role === 'manager' ? 'Manager' : 'Employee'}</span>`
        : `<select class="owner-select" data-role-of="${esc(m.id)}" aria-label="Role of ${esc(m.email)}">
             <option value="employee" ${m.role === 'employee' ? 'selected' : ''}>Employee</option>
             <option value="manager" ${m.role === 'manager' ? 'selected' : ''}>Manager</option></select>`}</td>
      <td>${m.agents}</td>
      <td><div class="actions">${self ? '' : `
        ${m.must_change_password ? '<button class="btn small" data-team-act="invite">Send invitation</button>' : ''}
        <button class="btn small" data-team-act="reset">New password</button>
        <button class="btn small" data-team-act="remove" ${lastManager ? 'disabled' : ''}>Remove</button>`}</div></td>
    </tr>`;
  }).join('');
}

function showTeamSecret(email: string, password: string, isNew: boolean): void {
  const box = $('#team-secret');
  box.classList.remove('warn');
  const loginUrl = `${location.origin}/login`;
  box.innerHTML = `<p><b>${isNew ? 'Account created' : 'New password'} for ${esc(email)}.</b> Give them these details: the password is shown only now.</p>
    <p>Sign in at <code>${esc(loginUrl)}</code></p>
    <p>Email <code>${esc(email)}</code> · Temporary password <code>${esc(password)}</code></p>
    <p class="muted small">They will be asked to choose their own password at first sign-in.</p>
    <div class="row-btns"><button class="btn small" type="button" id="team-secret-copy">Copy details</button><button class="btn small" type="button" id="team-secret-close">Done</button></div>`;
  box.hidden = false;
  $('#team-secret-copy').addEventListener('click', () => {
    const text = `Agent Factory\nSign in: ${loginUrl}\nEmail: ${email}\nTemporary password: ${password}`;
    void navigator.clipboard?.writeText(text).then(() => { $('#team-secret-copy').textContent = 'Copied'; }).catch(() => undefined);
  });
  $('#team-secret-close').addEventListener('click', () => {
    box.hidden = true;
    box.innerHTML = '';
  });
}

$('#team-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.currentTarget as HTMLFormElement;
  const data = new FormData(f);
  const btn = $<HTMLButtonElement>('#team-create');
  btn.disabled = true;
  showTeamError(null);
  const invite = data.get('invite') === 'on';
  type Created = {member: TeamMember; temporary_password?: string; invite_url?: string; expires_in_days: number; email_sent: boolean; email_error: string | null};
  void api<Created>('/team', {method: 'POST', body: {
    email: data.get('email'), name: data.get('name'), role: data.get('role'), invite, send_email: invite,
  }}).then((res) => {
    f.reset();
    if (res.invite_url) showTeamInvite(res.member.email, {...res, invite_url: res.invite_url});
    else if (res.temporary_password) showTeamSecret(res.member.email, res.temporary_password, true);
    return loadTeam();
  }).catch((err) => showTeamError((err as Error).message)).finally(() => { btn.disabled = false; });
});

$('#team-rows').addEventListener('change', (e) => {
  const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('select[data-role-of]');
  if (!sel) return;
  showTeamError(null);
  void api<{members: TeamMember[]}>(`/team/${sel.dataset.roleOf}`, {method: 'PATCH', body: {role: sel.value}})
    .then((res) => { teamMembers = res.members; renderTeam(); renderOwnerFilter(); })
    .catch((err) => { showTeamError((err as Error).message); renderTeam(); });
});

$('#team-rows').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-team-act]');
  const row = btn?.closest<HTMLElement>('tr[data-member]');
  const m = teamMembers.find((x) => x.id === row?.dataset.member);
  if (!btn || !m) return;
  showTeamError(null);
  if (btn.dataset.teamAct === 'invite') {
    btn.disabled = true;
    type Invite = {email: string; invite_url: string; expires_in_days: number; email_sent: boolean; email_error: string | null};
    void api<Invite>(`/team/${m.id}/invite`, {method: 'POST', body: {send_email: true}})
      .then((res) => showTeamInvite(res.email, res))
      .catch((err) => showTeamError((err as Error).message))
      .finally(() => { btn.disabled = false; });
  } else if (btn.dataset.teamAct === 'reset') {
    if (!confirm(`Give ${m.email} a new temporary password? Their current password stops working.`)) return;
    void api<{email: string; temporary_password: string}>(`/team/${m.id}/reset-password`, {method: 'POST'})
      .then((res) => { showTeamSecret(res.email, res.temporary_password, false); return loadTeam(); })
      .catch((err) => showTeamError((err as Error).message));
  } else if (btn.dataset.teamAct === 'remove') {
    const n = m.agents;
    if (!confirm(`Remove ${m.email}? They can no longer sign in.${n ? ` Their ${n} agent${n > 1 ? 's' : ''} will be yours (they keep running).` : ''}`)) return;
    void api<{members: TeamMember[]}>(`/team/${m.id}`, {method: 'DELETE'})
      .then((res) => { teamMembers = res.members; renderTeam(); renderOwnerFilter(); return refresh(); })
      .catch((err) => showTeamError((err as Error).message));
  }
});

$('#agents-owner-filter').addEventListener('change', (e) => {
  agentsOwnerFilter = (e.target as HTMLSelectElement).value;
  renderAgents();
});

$('#rows').addEventListener('change', (e) => {
  const box = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-people-of]');
  if (!box || !peopleEdit || peopleEdit.agentId !== box.dataset.peopleOf) return;
  if (box.checked) peopleEdit.ids.add(box.value);
  else peopleEdit.ids.delete(box.value);
});

$('#rows').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const toggle = t.closest<HTMLButtonElement>('[data-people-toggle]');
  const save = t.closest<HTMLButtonElement>('[data-people-save]');
  const cancel = t.closest<HTMLButtonElement>('[data-people-cancel]');
  if (toggle) {
    const a = agents.find((x) => x.id === toggle.dataset.peopleToggle);
    peopleEdit = a && peopleEdit?.agentId !== a.id ? {agentId: a.id, ids: new Set(a.member_ids ?? [])} : null;
    renderAgents();
  } else if (cancel) {
    peopleEdit = null;
    renderAgents();
  } else if (save && peopleEdit && peopleEdit.agentId === save.dataset.peopleSave) {
    const edit = peopleEdit;
    // Keep the company's order (the first ticked person becomes the agent's main owner).
    const ids = teamMembers.map((m) => m.id).filter((id) => edit.ids.has(id));
    save.disabled = true;
    void api(`/agents/${edit.agentId}/members`, {method: 'PUT', body: {members: ids}})
      .then(() => { peopleEdit = null; return Promise.all([refresh(), loadTeam()]); })
      .catch((err) => { alert((err as Error).message); save.disabled = false; });
  }
});

// ---------------------------------------------------------------- change password
function openPasswordDialog(forced = false): void {
  const dlg = $<HTMLDialogElement>('#pw-dialog');
  $<HTMLFormElement>('#pw-form').reset();
  $('#pw-err').hidden = true;
  $('#pw-hint').hidden = !forced;
  if (!dlg.open) dlg.showModal();
}

$('#acc-password').addEventListener('click', () => {
  closeSidebarPopovers();
  openPasswordDialog();
});
$('#pw-cancel').addEventListener('click', () => $<HTMLDialogElement>('#pw-dialog').close());
$('#pw-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = new FormData(e.currentTarget as HTMLFormElement);
  const btn = $<HTMLButtonElement>('#pw-save');
  btn.disabled = true;
  $('#pw-err').hidden = true;
  void api('/me/password', {method: 'PUT', body: {current_password: data.get('current_password'), new_password: data.get('new_password')}})
    .then(() => $<HTMLDialogElement>('#pw-dialog').close())
    .catch((err) => { $('#pw-err').textContent = (err as Error).message; $('#pw-err').hidden = false; })
    .finally(() => { btn.disabled = false; });
});

// ---------------------------------------------------------------- knowledge (files + circles)
interface KnDoc { id: string; title: string; filename: string; chars: number; created_at: string; agent_id: string | null; circle_id: string | null }
interface KnLearn { id: string; title: string; source: string; status: 'full' | 'cut' | 'left_out'; chars: number }
interface KnAgentSync { status: 'pending' | 'syncing' | 'synced' | 'error'; pending: boolean; attempts: number; error: string | null; last_synced_at: string | null }
interface KnAgent {
  id: string; name: string; job: string; state: AgentState; used: number; budget: number; learns: KnLearn[];
  teammates: number; up_to_date: boolean; docs: KnDoc[]; memory: {reviewed_at: string | null; error: string | null; sync?: KnAgentSync | null} | null;
}
interface KnFact { id: string; fact: string; by: string | null; hidden_from?: string[]; created_at: string }
interface KnCircle {
  id: string; name: string; color: string; pool: boolean; memory: boolean; memory_personal: boolean; live?: boolean; agents: {id: string; name: string}[]; docs: KnDoc[];
  facts: KnFact[]; facts_total: number; sync?: {synced: number; pending: number; error: number};
}
interface KnOverview {
  circles: KnCircle[]; agents: KnAgent[]; can_manage_circles: boolean; budget: number; colors: string[];
  max_file_mb: number; extensions: string[];
}

const KN_COLORS: Record<string, string> = {
  violet: '#a78bfa', blue: '#7ab0ff', teal: '#2dd4bf', green: '#4ade80', amber: '#f5bf4f', rose: '#fb7185',
};
let knData: KnOverview | null = null;
let knEditCircle: string | null = null; // 'new', a circle id, or null
let knUploadTarget: string | null = null; // "agent:<id>" or "circle:<id>"
let knNoteOpen: string | null = null;
let knFactVisOpen: string | null = null; // fact id whose per-agent visibility chips are expanded
const knImportSelected = new Set<string>(); // shared memory fact ids to copy into a newly created circle
let knImportAgent: string | null = null; // agent id whose known facts are currently expanded
let knImportFilter = '';
const knImportDocs = new Set<string>(); // knowledge file ids to copy into a newly created circle
let knImportMode: 'selected' | 'live' = 'selected'; // share only what is ticked, or everything live
/** What each agent knows (loaded when its chip is clicked). */
interface KnKnown {
  facts: {id: string; fact: string; by: string | null; circle: string; color: string; personal: boolean}[];
  docs: {id: string; title: string; filename: string; chars: number; source: string}[];
}
const knKnown = new Map<string, KnKnown | 'loading' | {error: string}>();
/** What each agent recalled from its own conversations (read on demand). */
type KnRecalled = {fact: string; personal: boolean}[];
const knRecall = new Map<string, KnRecalled | 'loading' | {error: string}>();
/** Recalled facts ticked for the new circle, by "agentId|fact". */
const knImportNew = new Map<string, {fact: string; agent_id: string; personal: boolean}>();
const knResetImport = (): void => {
  knImportSelected.clear();
  knImportDocs.clear();
  knImportNew.clear();
  knRecall.clear();
  knImportAgent = null;
  knImportFilter = '';
  knImportMode = 'selected';
  knKnown.clear();
};
const knBusy = new Map<string, string>(); // target -> what is happening

const knColor = (c: string): string => KN_COLORS[c] ?? KN_COLORS.violet;
/** Postgres timestamps ("2026-12-14 13:38:02.42+00") as ISO, which every browser parses. */
const knIso = (ts: string | null): string | null => ts ? ts.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00') : null;
const knChars = (n: number): string => n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k characters` : `${n} characters`;

async function openKnowledge(scrollToFineTuning = false): Promise<void> {
  showView('knowledge');
  if (knData) renderKnowledge();
  if (ftData) renderFineTuning();
  await Promise.all([loadKnowledge(), loadFineTuning()]);
  if (scrollToFineTuning) {
    document.getElementById('kn-ft-section')?.scrollIntoView({behavior: 'smooth', block: 'start'});
  }
}

async function loadKnowledge(): Promise<void> {
  try {
    knData = await api<KnOverview>('/knowledge');
    showKnError(null);
  } catch (e) {
    showKnError((e as Error).message);
    return;
  }
  renderKnowledge();
}

function showKnError(msg: string | null): void {
  $('#kn-err').textContent = msg ?? '';
  $('#kn-err').hidden = !msg;
}

function renderKnowledge(): void {
  if (!knData) return;
  $('#kn-new-circle').hidden = !knData.can_manage_circles;
  renderKnSync();
  renderKnCircleForm();
  renderKnMap();
  renderKnCircles();
  renderKnAgents();
}

/** Agents whose knowledge changed since they last learned it, with the button that teaches them. */
function renderKnSync(): void {
  const box = $('#kn-sync');
  const stale = (knData?.agents ?? []).filter((a) => !a.up_to_date);
  if (stale.length === 0) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const running = stale.filter((a) => a.state === 'active' || a.state === 'unhealthy');
  const learning = stale.filter((a) => a.state === 'starting' || a.state === 'stopping');
  const names = stale.map((a) => esc(a.name)).join(', ');
  box.hidden = false;
  box.innerHTML = `<span class="kn-sync-ico" aria-hidden="true">🧠</span>
    <div><b>${stale.length === 1 ? '1 agent has' : `${stale.length} agents have`} new knowledge to learn:</b> ${names}.
      <div class="muted small">${running.length > 0
        ? 'They restart for a few seconds to learn it. Conversations and memory are kept.'
        : learning.length > 0
          ? 'Learning it now: this takes a few seconds.'
          : 'They are switched off or failed: they will learn it when they are switched on again.'}</div></div>
    ${running.length > 0 ? `<button class="btn primary small" type="button" data-kn-sync>Teach them now</button>` : ''}`;
}

/** A constellation: agents on a ring, one coloured line per pair of agents sharing a circle. */
function renderKnMap(): void {
  const svg = $('#kn-map');
  const agents = knData?.agents ?? [];
  const circles = knData?.circles ?? [];
  const w = Math.max(320, Math.round(svg.getBoundingClientRect().width || 720));
  const h = agents.length > 6 ? 340 : 280;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  if (agents.length === 0) {
    svg.innerHTML = `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" class="kn-map-empty">No agents yet: create one with Agent Father.</text>`;
    $('#kn-legend').innerHTML = '';
    return;
  }
  const cx = w / 2;
  const cy = h / 2 - 8;
  const rx = Math.min(w / 2 - 70, 320);
  const ry = h / 2 - 54;
  const pos = new Map<string, {x: number; y: number; r: number}>();
  agents.forEach((a, i) => {
    const t = agents.length === 1 ? -Math.PI / 2 : -Math.PI / 2 + (2 * Math.PI * i) / agents.length;
    const r = 9 + 14 * Math.sqrt(Math.min(1, a.used / Math.max(1, a.budget)));
    pos.set(a.id, {x: agents.length === 1 ? cx : cx + rx * Math.cos(t), y: agents.length === 1 ? cy : cy + ry * Math.sin(t), r});
  });
  const lines: string[] = [];
  circles.forEach((c, ci) => {
    const ids = c.agents.map((x) => x.id).filter((id) => pos.has(id));
    const off = (ci - (circles.length - 1) / 2) * 4;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const p = pos.get(ids[i])!;
        const q = pos.get(ids[j])!;
        const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const nx = (-(q.y - p.y) / len) * off;
        const ny = ((q.x - p.x) / len) * off;
        lines.push(`<line x1="${p.x + nx}" y1="${p.y + ny}" x2="${q.x + nx}" y2="${q.y + ny}" stroke="${knColor(c.color)}" class="kn-edge${c.pool ? '' : ' dashed'}"><title>${esc(c.name)}</title></line>`);
        if (c.memory) {
          // Shared memory: little pulses travelling both ways along the link.
          lines.push(`<line x1="${p.x + nx}" y1="${p.y + ny}" x2="${q.x + nx}" y2="${q.y + ny}" stroke="${knColor(c.color)}" class="kn-flow"/>`
            + `<line x1="${q.x + nx}" y1="${q.y + ny}" x2="${p.x + nx}" y2="${p.y + ny}" stroke="${knColor(c.color)}" class="kn-flow late"/>`);
        }
      }
    }
  });
  const nodes = agents.map((a) => {
    const p = pos.get(a.id)!;
    const inCircles = circles.filter((c) => c.agents.some((x) => x.id === a.id));
    const fill = inCircles.length > 0 ? knColor(inCircles[0].color) : '#5b5b66';
    const files = a.docs.length;
    return `<g class="kn-node${a.up_to_date ? '' : ' stale'}" data-kn-focus="${esc(a.id)}" tabindex="0">
      <circle cx="${p.x}" cy="${p.y}" r="${p.r + 5}" class="kn-halo" stroke="${fill}"/>
      <circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="${fill}"/>
      <text x="${p.x}" y="${p.y + p.r + 18}" text-anchor="middle" class="kn-label">${esc(a.name)}</text>
      <text x="${p.x}" y="${p.y + p.r + 32}" text-anchor="middle" class="kn-sub">${files} file${files === 1 ? '' : 's'}${a.teammates ? ` · ${a.teammates} teammate${a.teammates === 1 ? '' : 's'}` : ''}</text>
      <title>${esc(a.name)}: knows ${esc(knChars(a.used))} of documents</title></g>`;
  });
  svg.innerHTML = lines.join('') + nodes.join('');
  $('#kn-legend').innerHTML = circles.length === 0
    ? '<span class="muted small">No circle yet: agents only know their own files.</span>'
    : circles.map((c) => `<span class="kn-leg"><i style="background:${knColor(c.color)}"></i>${esc(c.name)}</span>`).join('')
      + '<span class="kn-leg muted"><i class="dash"></i>dashed = shared files only</span>'
      + (circles.some((c) => c.memory) ? '<span class="kn-leg muted"><i class="flow"></i>moving dots = shared memory, live</span>' : '');
}

function knDocRow(d: KnDoc, canRemove: boolean, learn?: KnLearn): string {
  const badge = learn?.status === 'cut' ? '<span class="kn-badge warn" title="Only the beginning fits in what this agent can learn">partly learned</span>'
    : learn?.status === 'left_out' ? '<span class="kn-badge bad" title="This agent has no room left for this file">not learned: too much</span>' : '';
  return `<li class="kn-doc">
    <span class="kn-doc-ico" aria-hidden="true">${d.filename ? '📄' : '📝'}</span>
    <button type="button" class="kn-doc-title" data-kn-view="${esc(d.id)}" title="${esc(d.filename || 'Note')}">${esc(d.title)}</button>
    <span class="kn-doc-size">${esc(knChars(d.chars))}</span>${badge}
    ${canRemove ? `<button type="button" class="kn-doc-x" data-kn-remove="${esc(d.id)}" aria-label="Remove ${esc(d.title)}">✕</button>` : ''}
  </li>`;
}

function knDrop(target: string): string {
  const busy = knBusy.get(target);
  const exts = 'PDF, Word, PowerPoint, Excel, text, CSV…';
  return `<div class="kn-drop${busy ? ' busy' : ''}" data-kn-drop="${esc(target)}">
      ${busy ? `<span class="kn-spin" aria-hidden="true"></span> ${esc(busy)}` : `<span>Drop files here, <button type="button" class="link-btn" data-kn-browse="${esc(target)}">browse</button>
      or <button type="button" class="link-btn" data-kn-note="${esc(target)}">write a note</button></span>
      <small class="muted">${exts} · up to ${knData?.max_file_mb ?? 15} MB</small>`}
    </div>
    ${knNoteOpen === target ? `<form class="kn-note-form" data-kn-note-form="${esc(target)}">
      <input name="title" maxlength="120" required placeholder="Title, e.g. Opening hours">
      <textarea name="text" rows="4" required placeholder="What the agents should know…"></textarea>
      <div class="row-btns"><button class="btn primary small" type="submit">Add note</button><button class="btn small" type="button" data-kn-note-cancel>Cancel</button></div>
    </form>` : ''}`;
}

function renderKnCircles(): void {
  const d = knData!;
  if (d.circles.length === 0) {
    $('#kn-circles').innerHTML = `<div class="panel kn-empty">
      <p><b>No circle yet.</b> A circle is a group of agents that share knowledge: for example <i>Front desk</i> (bookings + support agents)
      or <i>Sales</i>. Each member learns the circle's files${d.can_manage_circles ? ', and their own files are shared with the others' : ''}.</p>
      ${d.can_manage_circles ? '<button class="btn primary small" type="button" data-kn-new>Create the first circle</button>' : '<p class="muted small">A manager can create circles.</p>'}
    </div>`;
    return;
  }
  $('#kn-circles').innerHTML = d.circles.map((c) => {
    const color = knColor(c.color);
    return `<article class="panel kn-card" style="--kn-c:${color}">
      <header class="kn-card-head">
        <span class="kn-dot" aria-hidden="true"></span>
        <h3>${esc(c.name)}</h3>
        ${d.can_manage_circles ? `<button class="btn small" type="button" data-kn-edit="${esc(c.id)}">Edit</button>` : ''}
      </header>
      <p class="kn-mode">${c.pool ? '🔄 Members share their own files with each other' : '📌 Members share only the files below'}</p>
      <div class="kn-members">${c.agents.length
        ? c.agents.map((a) => `<span class="kn-chip" data-kn-focus="${esc(a.id)}">${esc(a.name)}</span>`).join('')
        : '<span class="muted small">No agent in this circle yet.</span>'}</div>
      <h4>Shared files</h4>
      <ul class="kn-docs">${c.docs.map((doc) => knDocRow(doc, d.can_manage_circles)).join('') || '<li class="muted small">None yet.</li>'}</ul>
      ${d.can_manage_circles ? knDrop(`circle:${c.id}`) : ''}
      ${knMemoryBlock(c, d.can_manage_circles)}
    </article>`;
  }).join('');
}

/** A circle's shared memory: the facts its agents learned in conversations, live. */
function knMemoryBlock(c: KnCircle, manage: boolean): string {
  if (!c.memory) {
    return manage ? `<p class="muted small kn-mem-off">🧠 Shared memory is off. <button type="button" class="link-btn" data-kn-memory-on="${esc(c.id)}">Turn it on</button>
      so what one agent learns in conversations, the others know too.</p>` : '';
  }
  const facts = c.facts.map((f) => {
    const hidden = new Set(f.hidden_from ?? []);
    const hiddenNames = c.agents.filter((a) => hidden.has(a.id)).map((a) => a.name);
    const visOpen = manage && knFactVisOpen === f.id;
    const hiddenNote = hiddenNames.length
      ? ` · <span class="kn-fact-hidden">hidden from ${esc(hiddenNames.length <= 2 ? hiddenNames.join(', ') : `${hiddenNames.length} agents`)}</span>`
      : '';
    const chips = visOpen && c.agents.length
      ? `<div class="kn-fact-vis">${c.agents.map((a) => {
          const isHidden = hidden.has(a.id);
          return `<button type="button" class="kn-vis-chip${isHidden ? ' hidden' : ''}" data-kn-vis-agent="${esc(a.id)}" data-kn-vis-fact="${esc(f.id)}" title="${isHidden ? `Hidden from ${esc(a.name)} — click to share again` : `Shared with ${esc(a.name)} — click to hide`}">${isHidden ? '🚫' : '✓'} ${esc(a.name)}</button>`;
        }).join('')}</div>`
      : '';
    return `<li class="kn-fact${hiddenNames.length ? ' has-hidden' : ''}">
      <span class="kn-fact-text">${esc(f.fact)}</span>
      <span class="kn-fact-meta">${f.by ? `learned by ${esc(f.by)}` : 'added by your team'} · ${timeAgo(knIso(f.created_at))}${hiddenNote}</span>
      ${manage ? `<div class="kn-fact-actions">
        ${c.agents.length ? `<button type="button" class="kn-vis-btn${hiddenNames.length ? ' active' : ''}" data-kn-vis-toggle="${esc(f.id)}" aria-expanded="${visOpen ? 'true' : 'false'}" title="Hide from specific agents">${hiddenNames.length ? `Hidden (${hiddenNames.length})` : 'Hide'}</button>` : ''}
        <button type="button" class="kn-doc-x" data-kn-forget="${esc(f.id)}" aria-label="Forget this" title="Delete for all agents">✕</button>
      </div>` : ''}
      ${chips}
    </li>`;
  }).join('');
  const sync = c.sync;
  const syncBadge = sync && (sync.pending > 0 || sync.error > 0)
    ? `<span class="kn-badge ${sync.error > 0 ? 'bad' : 'warn'}">${sync.error > 0 ? `${sync.error} retrying` : `syncing ${sync.pending}`}</span>`
    : (c.live === false ? '<span class="kn-badge">selected only</span>' : `<span class="kn-live">live</span>`);
  return `<div class="kn-memory">
    <h4>🧠 Shared memory ${syncBadge}${manage && sync && (sync.pending > 0 || sync.error > 0) ? ` <button type="button" class="link-btn small" data-kn-circle-sync="${esc(c.id)}">Retry sync</button>` : ''}</h4>
    <p class="small kn-mem-scope">${c.memory_personal ? '👥 Internal team: also what people say about themselves' : '🏢 Business knowledge only (nothing personal about customers)'}</p>
    <p class="muted small">${c.live === false
      ? 'Only the facts and files chosen for this circle are shared with its members; nothing new is learned from conversations.'
      : `What ${c.agents.length > 1 ? 'these agents learn' : 'this agent learns'} in conversations is shared asynchronously with the others in parallel within seconds, without restarting them.`}</p>
    <ul class="kn-facts">${facts || '<li class="muted small">Nothing learned yet. Talk to one of these agents: the others will know it soon.</li>'}</ul>
    ${c.facts_total > c.facts.length ? `<p class="muted small">… and ${c.facts_total - c.facts.length} older facts.</p>` : ''}
    ${manage ? `<form class="kn-fact-form" data-kn-fact-form="${esc(c.id)}">
      <input name="fact" maxlength="300" required placeholder="Teach them something, e.g. We are closed on 24 December">
      <button class="btn small" type="submit">Add</button></form>` : ''}
  </div>`;
}

function renderKnAgents(): void {
  // Replaced by the embedded Fine Tuning section (#kn-ft-section) below Circles.
}

/** What an agent knows, once loaded (null while loading or if it failed). */
function knKnownOf(agentId: string): KnKnown | null {
  const k = knKnown.get(agentId);
  return k && k !== 'loading' && !('error' in k) ? k : null;
}

async function knLoadKnown(agentId: string): Promise<void> {
  if (knKnown.has(agentId) && knKnown.get(agentId) !== 'loading' && !('error' in (knKnown.get(agentId) as object))) return;
  knKnown.set(agentId, 'loading');
  try {
    knKnown.set(agentId, await api<KnKnown>(`/knowledge/agents/${encodeURIComponent(agentId)}/known`));
  } catch (e) {
    knKnown.set(agentId, {error: (e as Error).message});
  }
}

function knImportListHtml(agentId: string): string {
  const k = knKnownOf(agentId);
  const q = knImportFilter.trim().toLowerCase();
  if (!k) return '';
  if (!k.docs.length && !k.facts.length) return knRecallHtml(agentId);
  const docs = q ? k.docs.filter((d) => d.title.toLowerCase().includes(q) || d.source.toLowerCase().includes(q)) : k.docs;
  const facts = q ? k.facts.filter((f) => f.fact.toLowerCase().includes(q) || f.circle.toLowerCase().includes(q) || (f.by ?? '').toLowerCase().includes(q)) : k.facts;
  if (!docs.length && !facts.length && q) return `<p class="muted small kn-import-empty">Nothing matches.</p>${knRecallHtml(agentId)}`;
  const docHtml = docs.map((d) => `<label class="kn-import-opt">
    <input type="checkbox" name="import_doc_ids" value="${esc(d.id)}" ${knImportDocs.has(d.id) ? 'checked' : ''}>
    <span class="kn-import-body">
      <span class="kn-import-text">📄 ${esc(d.title)}</span>
      <span class="kn-import-meta"><span>${esc(d.source)}</span><span>${knChars(d.chars)}</span></span>
    </span>
  </label>`).join('');
  const factHtml = facts.map((f) => `<label class="kn-import-opt">
    <input type="checkbox" name="import_memory_ids" value="${esc(f.id)}" ${knImportSelected.has(f.id) ? 'checked' : ''}>
    <span class="kn-import-body">
      <span class="kn-import-text">${esc(f.fact)}</span>
      <span class="kn-import-meta">
        <span class="kn-import-circle" style="--kn-c:${knColor(f.color)}">● ${esc(f.circle)}</span>
        <span>${f.by ? `learned by ${esc(f.by)}` : 'added by your team'}${f.personal ? ' · personal' : ''}</span>
      </span>
    </span>
  </label>`).join('');
  return `${docs.length ? `<p class="kn-import-group">Files <span class="muted small">(${docs.length})</span></p>${docHtml}` : ''}
    ${facts.length ? `<p class="kn-import-group">Shared facts <span class="muted small">(${facts.length})</span></p>${factHtml}` : ''}
    ${knRecallHtml(agentId)}`;
}

/** "From its conversations": what the agent learned talking to people, even what was never shared. */
function knRecallHtml(agentId: string): string {
  const r = knRecall.get(agentId);
  const name = knData?.agents.find((a) => a.id === agentId)?.name ?? 'this agent';
  const q = knImportFilter.trim().toLowerCase();
  let body: string;
  if (!r) {
    body = `<button type="button" class="btn small" data-kn-recall="${esc(agentId)}">📖 Read ${esc(name)}'s conversations</button>
      <span class="muted small">${esc(name)} lists everything it learned talking to people (also what they said about themselves). Takes a few seconds.</span>`;
  } else if (r === 'loading') {
    body = `<span class="muted small">${esc(name)} is reading its conversations…</span>`;
  } else if ('error' in r) {
    body = `<span class="small">${esc(r.error)}</span> <button type="button" class="link-btn small" data-kn-recall="${esc(agentId)}">Try again</button>`;
  } else if (!r.length) {
    body = `<span class="muted small">Nothing learned in its recent conversations.</span> <button type="button" class="link-btn small" data-kn-recall="${esc(agentId)}">Read again</button>`;
  } else {
    const shown = q ? r.filter((f) => f.fact.toLowerCase().includes(q)) : r;
    body = shown.map((f) => {
      const key = `${agentId}|${f.fact}`;
      return `<label class="kn-import-opt">
        <input type="checkbox" name="import_new" value="${esc(key)}" data-personal="${f.personal ? '1' : ''}" ${knImportNew.has(key) ? 'checked' : ''}>
        <span class="kn-import-body">
          <span class="kn-import-text">${esc(f.fact)}</span>
          <span class="kn-import-meta"><span>from ${esc(name)}'s conversations${f.personal ? ' · personal' : ''}</span></span>
        </span>
      </label>`;
    }).join('') || '<p class="muted small kn-import-empty">Nothing matches.</p>';
  }
  const n = r && r !== 'loading' && !('error' in r) ? r.length : null;
  return `<p class="kn-import-group">From its conversations ${n !== null ? `<span class="muted small">(${n})</span>` : ''}</p><div class="kn-recall">${body}</div>`;
}

async function knLoadRecall(agentId: string): Promise<void> {
  knRecall.set(agentId, 'loading');
  try {
    const out = await api<{facts: KnRecalled}>(`/knowledge/agents/${encodeURIComponent(agentId)}/recall`, {method: 'POST', body: {}});
    knRecall.set(agentId, out.facts);
  } catch (e) {
    knRecall.set(agentId, {error: (e as Error).message});
  }
}

const knRecalledOf = (agentId: string): KnRecalled => {
  const r = knRecall.get(agentId);
  return r && r !== 'loading' && !('error' in r) ? r : [];
};

/** Count on an agent's card: what is ticked of what it knows (once its list was opened). */
function knAgentBadgeText(agentId: string): string {
  const k = knKnownOf(agentId);
  if (!k) return '';
  const rec = knRecalledOf(agentId);
  const total = k.facts.length + k.docs.length + rec.length;
  const sel = k.facts.filter((f) => knImportSelected.has(f.id)).length + k.docs.filter((x) => knImportDocs.has(x.id)).length
    + rec.filter((f) => knImportNew.has(`${agentId}|${f.fact}`)).length;
  return sel > 0 ? `${sel}/${total}` : String(total);
}

/** Opens an agent's list (what it knows) under the agent cards, loading it the first time. */
function knOpenAgent(agentId: string | null): void {
  const d = knData;
  if (!d) return;
  knImportAgent = agentId;
  knImportFilter = '';
  knImportSyncUi(d);
  if (agentId && !knKnownOf(agentId)) void knLoadKnown(agentId).then(() => knImportSyncUi(d));
}

function knImportPanelHtml(d: KnOverview): string {
  if (!knImportAgent) return '';
  const agent = d.agents.find((a) => a.id === knImportAgent);
  if (!agent) return '';
  const raw = knKnown.get(agent.id);
  const head = (extra: string) => `<div class="kn-import-panel-head">
      <span class="kn-import-panel-title">What <b>${esc(agent.name)}</b> knows ${extra}</span>
      <div class="kn-import-actions">${raw && raw !== 'loading' && !('error' in raw) && (raw.facts.length + raw.docs.length + knRecalledOf(agent.id).length) ? `<button type="button" class="btn small" data-kn-import-agent-all="${esc(agent.id)}">${knAgentAllSelected(agent.id) ? 'Clear' : 'Select all'}</button>` : ''}
        <button type="button" class="kn-doc-x" data-kn-import-close aria-label="Close">✕</button></div>
    </div>`;
  if (!raw || raw === 'loading') return `<div class="kn-import-panel">${head('')}<p class="muted small kn-import-empty">Loading…</p></div>`;
  if ('error' in raw) return `<div class="kn-import-panel">${head('')}<p class="small kn-import-empty">${esc(raw.error)}</p></div>`;
  const n = raw.facts.length + raw.docs.length + knRecalledOf(agent.id).length;
  return `<div class="kn-import-panel">
    ${head(`<span class="muted small">(${knPlural(raw.docs.length, 'file')} · ${knPlural(raw.facts.length + knRecalledOf(agent.id).length, 'fact')})</span>`)}
    ${n > 5 ? `<input type="search" class="kn-import-search" id="kn-import-search" value="${esc(knImportFilter)}" placeholder="Filter what ${esc(agent.name)} knows…">` : ''}
    <div class="kn-import-list" id="kn-import-list">${knImportListHtml(agent.id)}</div>
  </div>`;
}

const knPlural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const knSelectedText = (): string => `${knPlural(knImportDocs.size, 'file')} · ${knPlural(knImportSelected.size + knImportNew.size, 'fact')} selected`;

function knAgentAllSelected(agentId: string): boolean {
  const k = knKnownOf(agentId);
  const rec = knRecalledOf(agentId);
  return !!k && (k.facts.length + k.docs.length + rec.length) > 0 && k.facts.every((f) => knImportSelected.has(f.id))
    && k.docs.every((x) => knImportDocs.has(x.id)) && rec.every((f) => knImportNew.has(`${agentId}|${f.fact}`));
}

function knImportSyncUi(d: KnOverview): void {
  const cnt = document.getElementById('kn-import-count');
  if (cnt) cnt.textContent = knSelectedText();
  // Agent cards: which one is open, and how much is ticked in each.
  document.querySelectorAll<HTMLElement>('#kn-circle-form .kn-pick-opt[data-kn-member]').forEach((card) => {
    const id = card.dataset.knMember ?? '';
    card.classList.toggle('kn-pick-active', knImportAgent === id);
    const badge = card.querySelector<HTMLElement>('.kn-pick-cnt');
    if (badge) {
      const t = knAgentBadgeText(id);
      badge.textContent = t;
      badge.hidden = t === '';
      badge.classList.toggle('has-sel', t.includes('/'));
    }
  });
  const wrap = document.getElementById('kn-import-panel-wrap');
  if (wrap && !document.getElementById('kn-import-search')?.matches(':focus')) wrap.innerHTML = knImportPanelHtml(d);
  const share = document.querySelector<HTMLButtonElement>('#kn-circle-form button[type=submit]');
  if (share && knEditCircle === 'new') {
    const n = knImportDocs.size + knImportSelected.size + knImportNew.size;
    share.textContent = knImportMode === 'selected' ? (n ? `Share ${n} selected` : 'Share') : 'Create and share live';
  }
}

function knModeHtml(): string {
  return `<fieldset class="kn-mode"><legend>What to share</legend>
      <label><input type="radio" name="share_mode" value="selected" ${knImportMode === 'selected' ? 'checked' : ''}>
        <span><b>Only what I select</b><small>Click an agent below, tick the files and facts you want, click another agent and tick more, then Share. Only those are shared; nothing new is learned automatically.</small></span></label>
      <label><input type="radio" name="share_mode" value="live" ${knImportMode === 'live' ? 'checked' : ''}>
        <span><b>Everything, live</b><small>Members share all their files and everything they already know (also from their recent conversations), and what one learns from now on the others know within seconds.</small></span></label>
    </fieldset>`;
}

function renderKnCircleForm(): void {
  const f = $<HTMLFormElement>('#kn-circle-form');
  const d = knData;
  if (!d || knEditCircle === null) {
    f.hidden = true;
    f.innerHTML = '';
    return;
  }
  const c = knEditCircle === 'new' ? null : d.circles.find((x) => x.id === knEditCircle) ?? null;
  const members = new Set((c?.agents ?? []).map((a) => a.id));
  const color = c?.color ?? d.colors[d.circles.length % d.colors.length] ?? 'violet';
  f.hidden = false;
  f.innerHTML = `<h3>${c ? `Edit “${esc(c.name)}”` : 'New knowledge circle'}</h3>
    <div class="kn-form-row">
      <label>Name<input name="name" required minlength="2" maxlength="40" value="${esc(c?.name ?? '')}" placeholder="e.g. Front desk"></label>
      <fieldset class="kn-colors"><legend>Colour</legend>${d.colors.map((k) => `<label class="kn-swatch" style="--kn-c:${knColor(k)}">
        <input type="radio" name="color" value="${esc(k)}" ${k === color ? 'checked' : ''}><span aria-label="${esc(k)}"></span></label>`).join('')}</fieldset>
    </div>
    ${c ? '' : knModeHtml()}
    <fieldset class="kn-pick"><legend>Agents in this circle${c ? '' : ` <span class="kn-import-count" id="kn-import-count">${knSelectedText()}</span>`}</legend>
      ${d.agents.map((a) => `<label class="kn-pick-opt${!c && knImportAgent === a.id ? ' kn-pick-active' : ''}" ${c ? '' : `data-kn-member="${esc(a.id)}"`}><input type="checkbox" name="agents" value="${esc(a.id)}" ${members.has(a.id) ? 'checked' : ''}>
        <span><b>${esc(a.name)}</b><small>${esc(a.job)}</small></span>${c ? '' : `<em class="kn-pick-cnt" ${knAgentBadgeText(a.id) ? '' : 'hidden'}>${knAgentBadgeText(a.id)}</em>`}</label>`).join('') || '<p class="muted small">No agents yet.</p>'}
    </fieldset>
    ${c ? '' : `<p class="muted small kn-import-sub">Click an agent to add it to the circle and see everything it knows (files, shared facts, its conversations). Tick what to share, then click another agent. Click the open agent again to take it out.</p>
    <div id="kn-import-panel-wrap">${knImportPanelHtml(d)}</div>`}
    <div id="kn-live-opts" ${!c && knImportMode === 'selected' ? 'hidden' : ''}>
    <label class="tog team-invite-tog"><input type="checkbox" name="pool" ${c ? (c.pool ? 'checked' : '') : 'checked'}>
      <span>Members also share their own files with each other <small class="muted">(otherwise they only share the circle's files and know each other)</small></span></label>
    <label class="tog team-invite-tog"><input type="checkbox" name="memory" ${c ? (c.memory ? 'checked' : '') : 'checked'}>
      <span>🧠 Shared memory <small class="muted">(what one member learns in its conversations, the others know too: shared live, no restart)</small></span></label>
    ${c ? `<label class="tog team-invite-tog"><input type="checkbox" name="live" ${c.live !== false ? 'checked' : ''}>
      <span>🔴 Live <small class="muted">(keeps learning from conversations; off: only the facts and files already in the circle)</small></span></label>` : ''}
    <fieldset class="kn-scope"><legend>What the shared memory keeps</legend>
      <label><input type="radio" name="memory_personal" value="no" ${c?.memory_personal ? '' : 'checked'}>
        <span><b>Business knowledge only</b><small>Prices, offers, hours, procedures, what the team decides. For agents that talk to customers: nothing a person says about themselves is shared.</small></span></label>
      <label><input type="radio" name="memory_personal" value="yes" ${c?.memory_personal ? 'checked' : ''}>
        <span><b>Everything, including what people say about themselves</b><small>For an internal team: “my favourite colour is blue” told to one agent, the others know it too.</small></span></label>
    </fieldset>
    </div>
    <div class="row-btns">
      <button class="btn primary" type="submit">${c ? 'Save' : (knImportMode === 'selected' ? 'Share' : 'Create and share live')}</button>
      <button class="btn" type="button" data-kn-cancel>Cancel</button>
      ${c ? `<button class="btn kn-danger" type="button" data-kn-delete="${esc(c.id)}">Delete circle</button>` : ''}
    </div>`;
  f.querySelector<HTMLInputElement>('input[name=name]')?.focus();
}

function knReadBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error(`Could not read ${file.name}`));
    r.readAsDataURL(file);
  });
}

function knTargetPath(target: string): string {
  const [kind, id] = target.split(':');
  return kind === 'circle' ? `/knowledge/circles/${encodeURIComponent(id)}/docs` : `/agents/${encodeURIComponent(id)}/knowledge`;
}

async function knUpload(target: string, files: File[]): Promise<void> {
  const max = (knData?.max_file_mb ?? 15) * 1048576;
  const errors: string[] = [];
  for (const file of files) {
    if (file.size > max) {
      errors.push(`${file.name}: larger than ${knData?.max_file_mb ?? 15} MB`);
      continue;
    }
    knBusy.set(target, `Reading ${file.name}…`);
    renderKnowledge();
    try {
      await api(knTargetPath(target), {method: 'POST', body: {filename: file.name, data_base64: await knReadBase64(file)}});
    } catch (e) {
      errors.push(`${file.name}: ${(e as Error).message}`);
    }
  }
  knBusy.delete(target);
  showKnError(errors.length ? errors.join(' · ') : null);
  await loadKnowledge();
  if (errors.length) showKnError(errors.join(' · '));
}

async function knShowDoc(id: string): Promise<void> {
  try {
    const d = await api<KnDoc & {content: string}>(`/knowledge/docs/${encodeURIComponent(id)}`);
    $('#kn-doc-title').textContent = d.title;
    $('#kn-doc-meta').textContent = `${d.filename || 'Note'} · ${knChars(d.chars)} · this is the text the agents learn`;
    $('#kn-doc-body').textContent = d.content;
    $<HTMLDialogElement>('#kn-doc-dialog').showModal();
  } catch (e) {
    showKnError((e as Error).message);
  }
}

$('#kn-doc-close').addEventListener('click', () => $<HTMLDialogElement>('#kn-doc-dialog').close());
$('#kn-new-circle').addEventListener('click', () => { knResetImport(); knEditCircle = 'new'; renderKnCircleForm(); });
$('#kn-file').addEventListener('change', () => {
  const input = $<HTMLInputElement>('#kn-file');
  const files = Array.from(input.files ?? []);
  input.value = '';
  if (knUploadTarget && files.length) void knUpload(knUploadTarget, files);
});

$('#kn-circle-form').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  if (!knData) return;
  if (input.name === 'share_mode') {
    knImportMode = input.value === 'live' ? 'live' : 'selected';
    const opts = document.getElementById('kn-live-opts');
    if (opts) opts.hidden = knImportMode === 'selected';
    knImportSyncUi(knData);
    return;
  }
  if (input.name === 'agents' && knEditCircle === 'new') {
    if (input.checked) knOpenAgent(input.value);
    else if (knImportAgent === input.value) knOpenAgent(null);
    return;
  }
  if (input.name === 'import_new') {
    const [aid, ...rest] = input.value.split('|');
    if (input.checked) knImportNew.set(input.value, {fact: rest.join('|'), agent_id: aid, personal: input.dataset.personal === '1'});
    else knImportNew.delete(input.value);
    knImportSyncUi(knData);
    return;
  }
  const set = input.name === 'import_memory_ids' ? knImportSelected : input.name === 'import_doc_ids' ? knImportDocs : null;
  if (!set) return;
  if (input.checked) set.add(input.value);
  else set.delete(input.value);
  knImportSyncUi(knData);
});

$('#kn-circle-form').addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement;
  if (input.id !== 'kn-import-search' || !knData || !knImportAgent) return;
  knImportFilter = input.value;
  const list = document.getElementById('kn-import-list');
  if (list) list.innerHTML = knImportListHtml(knImportAgent);
});

$('#kn-circle-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.currentTarget as HTMLFormElement;
  const data = new FormData(f);
  const editing = knEditCircle && knEditCircle !== 'new' ? knEditCircle : null;
  const body: Record<string, unknown> = {
    name: String(data.get('name') ?? ''), color: String(data.get('color') ?? 'violet'),
    pool: data.get('pool') === 'on', memory: data.get('memory') === 'on', memory_personal: data.get('memory_personal') === 'yes', agents: data.getAll('agents').map(String),
  };
  if (editing) body.live = data.get('live') === 'on';
  else if (knImportMode === 'selected') {
    // Only what was ticked: the facts are shared (memory on) but nothing new is learned (not live).
    Object.assign(body, {pool: false, memory: true, live: false});
    if (!knImportSelected.size && !knImportDocs.size && !knImportNew.size) {
      showKnError('Tick at least one file or fact to share, or choose “Everything, live”.');
      return;
    }
  } else body.live = true;
  if (!editing && knImportSelected.size > 0) body.import_memory_ids = Array.from(knImportSelected);
  if (!editing && knImportDocs.size > 0) body.import_doc_ids = Array.from(knImportDocs);
  if (!editing && knImportNew.size > 0) {
    body.new_facts = Array.from(knImportNew.values());
    // A personal fact needs a circle that may keep what people say about themselves.
    if (Array.from(knImportNew.values()).some((f) => f.personal)) body.memory_personal = true;
  }
  const btn = f.querySelector<HTMLButtonElement>('button[type=submit]');
  if (btn) btn.disabled = true;
  void api(editing ? `/knowledge/circles/${encodeURIComponent(editing)}` : '/knowledge/circles', {method: editing ? 'PATCH' : 'POST', body})
    .then(async () => { knResetImport(); knEditCircle = null; await loadKnowledge(); })
    .catch((err) => { showKnError((err as Error).message); if (btn) btn.disabled = false; });
});

const knView = $('#view-knowledge');
knView.addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const hit = <T extends HTMLElement = HTMLElement>(sel: string): T | null => el.closest<T>(sel);
  if (hit('[data-kn-new]')) { knResetImport(); knEditCircle = 'new'; renderKnCircleForm(); return; }
  if (hit('[data-kn-cancel]')) { knResetImport(); knEditCircle = null; renderKnCircleForm(); return; }
  // New circle: clicking an agent card adds it and opens what it knows; clicking the open one takes it out.
  const member = knEditCircle === 'new' ? hit('.kn-pick-opt[data-kn-member]') : null;
  if (member && knData) {
    const input = member.querySelector<HTMLInputElement>('input[name=agents]');
    if (!input || el === input) return; // the checkbox itself: its change event does it
    e.preventDefault();
    const id = member.dataset.knMember ?? '';
    if (!input.checked) {
      input.checked = true;
      knOpenAgent(id);
    } else if (knImportAgent !== id) knOpenAgent(id);
    else {
      input.checked = false;
      knOpenAgent(null);
    }
    return;
  }
  // "Read <agent>'s conversations": the agent lists what it learned.
  const recallBtn = hit('[data-kn-recall]');
  if (recallBtn && knData) {
    const aid = recallBtn.dataset.knRecall ?? '';
    const d = knData;
    void knLoadRecall(aid).then(() => knImportSyncUi(d));
    knImportSyncUi(d);
    return;
  }
  if (hit('[data-kn-import-close]') && knData) {
    knImportAgent = null;
    knImportFilter = '';
    knImportSyncUi(knData);
    return;
  }
  const importAgentAll = hit('[data-kn-import-agent-all]');
  if (importAgentAll && knData) {
    const aid = importAgentAll.dataset.knImportAgentAll ?? '';
    const k = knKnownOf(aid);
    if (k) {
      const all = knAgentAllSelected(aid);
      for (const f of k.facts) { if (all) knImportSelected.delete(f.id); else knImportSelected.add(f.id); }
      for (const x of k.docs) { if (all) knImportDocs.delete(x.id); else knImportDocs.add(x.id); }
      for (const f of knRecalledOf(aid)) {
        const key = `${aid}|${f.fact}`;
        if (all) knImportNew.delete(key); else knImportNew.set(key, {fact: f.fact, agent_id: aid, personal: f.personal});
      }
    }
    knImportSyncUi(knData);
    return;
  }
  const edit = hit('[data-kn-edit]');
  if (edit) { knEditCircle = edit.dataset.knEdit ?? null; renderKnCircleForm(); $('#kn-circle-form').scrollIntoView({block: 'nearest', behavior: 'smooth'}); return; }
  const del = hit('[data-kn-delete]');
  if (del) {
    const c = knData?.circles.find((x) => x.id === del.dataset.knDelete);
    if (c && confirm(`Delete the circle “${c.name}” and its shared files? The agents keep their own files.`)) {
      void api(`/knowledge/circles/${encodeURIComponent(c.id)}`, {method: 'DELETE'})
        .then(async () => { knEditCircle = null; await loadKnowledge(); })
        .catch((err) => showKnError((err as Error).message));
    }
    return;
  }
  const browse = hit('[data-kn-browse]');
  if (browse) { knUploadTarget = browse.dataset.knBrowse ?? null; $<HTMLInputElement>('#kn-file').click(); return; }
  const note = hit('[data-kn-note]');
  if (note) { knNoteOpen = note.dataset.knNote ?? null; renderKnowledge(); knView.querySelector<HTMLInputElement>('.kn-note-form input')?.focus(); return; }
  if (hit('[data-kn-note-cancel]')) { knNoteOpen = null; renderKnowledge(); return; }
  const view = hit('[data-kn-view]');
  if (view) { void knShowDoc(view.dataset.knView ?? ''); return; }
  const rm = hit('[data-kn-remove]');
  if (rm) {
    if (confirm('Remove this file? The agents forget it at their next sync.')) {
      void api(`/knowledge/docs/${encodeURIComponent(rm.dataset.knRemove ?? '')}`, {method: 'DELETE'})
        .then(loadKnowledge).catch((err) => showKnError((err as Error).message));
    }
    return;
  }
  const visToggle = hit('[data-kn-vis-toggle]');
  if (visToggle) {
    const fid = visToggle.dataset.knVisToggle ?? '';
    knFactVisOpen = knFactVisOpen === fid ? null : fid;
    renderKnCircles();
    return;
  }
  const visAgent = hit<HTMLButtonElement>('[data-kn-vis-agent]');
  if (visAgent && knData) {
    const fid = visAgent.dataset.knVisFact ?? '';
    const aid = visAgent.dataset.knVisAgent ?? '';
    const factObj = knData.circles.flatMap((c) => c.facts).find((f) => f.id === fid);
    if (!factObj || !aid) return;
    const prev = [...(factObj.hidden_from ?? [])];
    const next = prev.includes(aid) ? prev.filter((x) => x !== aid) : [...prev, aid];
    // Optimistic update for instant feel; rollback on error.
    factObj.hidden_from = next;
    renderKnCircles();
    void api<{ok: boolean; hidden_from: string[]}>(`/knowledge/memories/${encodeURIComponent(fid)}`, {method: 'PATCH', body: {hidden_from: next}})
      .then((res) => {
        factObj.hidden_from = res.hidden_from;
        showKnError(null);
        renderKnCircles();
      })
      .catch((err) => {
        factObj.hidden_from = prev;
        showKnError((err as Error).message);
        renderKnCircles();
      });
    return;
  }
  const forget = hit('[data-kn-forget]');
  if (forget) {
    const fid = forget.dataset.knForget ?? '';
    if (knFactVisOpen === fid) knFactVisOpen = null;
    void api(`/knowledge/memories/${encodeURIComponent(fid)}`, {method: 'DELETE'})
      .then(loadKnowledge).catch((err) => showKnError((err as Error).message));
    return;
  }
  const memOn = hit('[data-kn-memory-on]');
  if (memOn) {
    void api(`/knowledge/circles/${encodeURIComponent(memOn.dataset.knMemoryOn ?? '')}`, {method: 'PATCH', body: {memory: true}})
      .then(loadKnowledge).catch((err) => showKnError((err as Error).message));
    return;
  }
  const cSync = hit('[data-kn-circle-sync]');
  if (cSync) {
    void api(`/knowledge/circles/${encodeURIComponent(cSync.dataset.knCircleSync ?? '')}/sync`, {method: 'POST'})
      .then(loadKnowledge).catch((err) => showKnError((err as Error).message));
    return;
  }
  const sync = hit<HTMLButtonElement>('[data-kn-sync]');
  if (sync) {
    sync.disabled = true;
    sync.textContent = 'Teaching…';
    void api<{synced: string[]; skipped: {name: string; reason: string}[]}>('/knowledge/sync', {method: 'POST'})
      .then((r) => {
        showKnError(r.skipped.length ? `Not updated: ${r.skipped.map((x) => `${x.name} (${x.reason})`).join(', ')}` : null);
        void refresh();
        // The agents restart; they are up to date once their new container is created.
        for (const ms of [4000, 12000, 25000]) setTimeout(() => { if (currentView === 'knowledge') void loadKnowledge(); }, ms);
        return loadKnowledge();
      })
      .catch((err) => { showKnError((err as Error).message); sync.disabled = false; sync.textContent = 'Teach them now'; });
    return;
  }
  const focus = hit('[data-kn-focus]');
  if (focus) {
    const aid = focus.dataset.knFocus ?? '';
    if (aid && ftData?.agents.some((a) => a.id === aid)) {
      ftAgentId = aid;
      ftRunId = null;
      resetFtTransient();
      try { localStorage.setItem('ft-agent-id', aid); } catch { /* ignore */ }
      void syncFtRun(false).then(() => renderFineTuning());
    }
    const section = document.getElementById('kn-ft-section');
    section?.scrollIntoView({block: 'start', behavior: 'smooth'});
  }
});

knView.addEventListener('submit', (e) => {
  const ff = (e.target as HTMLElement).closest<HTMLFormElement>('[data-kn-fact-form]');
  if (ff) {
    e.preventDefault();
    const fact = String(new FormData(ff).get('fact') ?? '');
    void api(`/knowledge/circles/${encodeURIComponent(ff.dataset.knFactForm ?? '')}/memories`, {method: 'POST', body: {fact}})
      .then(loadKnowledge).catch((err) => showKnError((err as Error).message));
    return;
  }
  const f = (e.target as HTMLElement).closest<HTMLFormElement>('[data-kn-note-form]');
  if (!f) return;
  e.preventDefault();
  const target = f.dataset.knNoteForm ?? '';
  const data = new FormData(f);
  void api(knTargetPath(target), {method: 'POST', body: {title: String(data.get('title') ?? ''), text: String(data.get('text') ?? '')}})
    .then(async () => { knNoteOpen = null; await loadKnowledge(); })
    .catch((err) => showKnError((err as Error).message));
});

knView.addEventListener('dragover', (e) => {
  const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-kn-drop]');
  if (!zone) return;
  e.preventDefault();
  zone.classList.add('over');
});
knView.addEventListener('dragleave', (e) => {
  (e.target as HTMLElement).closest<HTMLElement>('[data-kn-drop]')?.classList.remove('over');
});
knView.addEventListener('drop', (e) => {
  const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-kn-drop]');
  if (!zone) return;
  e.preventDefault();
  zone.classList.remove('over');
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (files.length) void knUpload(zone.dataset.knDrop ?? '', files);
});
window.addEventListener('resize', () => { if (currentView === 'knowledge') renderKnMap(); });
// New facts arrive on their own (shared memory): refresh the page while it is open and idle.
setInterval(() => {
  const typing = knView.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
  if (currentView === 'knowledge' && !document.hidden && knEditCircle === null && knNoteOpen === null && knFactVisOpen === null && knBusy.size === 0 && !typing) {
    void loadKnowledge();
  }
}, 20000);

// ---------------------------------------------------------------- Fine Tuning (per-agent training pipeline)
interface FtDoc { id: string; title: string; filename: string; chars: number; content_hash?: string; created_at: string }
interface FtStep {
  key: string; label: string; status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  detail: string; progress: number; duration_ms: number | null;
}
interface FtCheck {
  id: string; kind: 'fact' | 'negative'; custom?: boolean; question: string; expected: string; answer: string;
  passed: boolean; score: number; evidence: unknown;
  live_reply: string | null; live_passed: boolean | null; live_at: string | null;
}
interface FtSummary {
  docs?: number; chars?: number; budget_chars?: number; docs_truncated?: number;
  chunks?: number; total_chunks?: number; dropped_chunks?: number; runtime_dropped_chunks?: number;
  manifest_docs?: number; manifest_chunks?: number;
  indexed_terms?: number; bm25_terms?: number; duplicates_skipped?: number;
  dense_indexed?: boolean; dense_vectors?: number; qdrant_points?: number; rag_mode?: string;
  checks?: number; fact_checks?: number; custom_checks?: number; negative_checks?: number;
  verification_score?: number; threshold?: number; acceptable?: boolean;
  published?: boolean; pending_deploy?: boolean;
}
type FtStatus = 'draft' | 'queued' | 'running' | 'completed' | 'failed';
interface FtRun {
  id: string; agent_id: string; status: FtStatus; note: string; summary: FtSummary | null; error: string | null;
  manifest_hash: string; created_at: string; updated_at: string; completed_at: string | null; applied_at: string | null;
  docs?: FtDoc[]; steps?: FtStep[]; checks?: FtCheck[];
}
interface FtAgent {
  id: string; name: string; job: string; state: AgentState; runtime: Runtime; fine_tune_hash: string;
  up_to_date: boolean; pending_deploy: boolean; has_training: boolean; own_docs?: number; latest_run: FtRun | null; runs: FtRun[];
}
interface FtOverview {
  agents: FtAgent[]; budget: number; max_file_mb: number; max_chunks: number; extensions: string[];
  threshold: number; pass_score: number;
}
interface FtRetrieveResult {
  query: string; rag_mode?: string;
  matches: Array<{id: string; seq: number; title: string; content: string; score: number;
    dense_score?: number | null; bm25_score?: number | null; tfidf_score?: number | null; fused_score?: number | null}>;
  answer: string; abstained: boolean; sources: unknown[]; score: number; context?: string;
}
interface FtVerifyResult {
  check_id: string; kind: string; question: string; expected: string;
  reply: string; passed: boolean; score: number; live: boolean;
}
interface FtAskResult { question: string; reply: string; live: boolean }

const FT_STEPS: Array<{key: string; label: string; hint: string}> = [
  {key: 'extract', label: 'Extract & deduplicate', hint: 'Read files, clean text, skip duplicates'},
  {key: 'chunk', label: 'Chunk & metadata', hint: 'Sentence-aware chunks with source metadata'},
  {key: 'index', label: 'Embed, Qdrant & BM25', hint: 'Dense vectors in Qdrant + BM25/TF-IDF index'},
  {key: 'train', label: 'Generate checks', hint: 'Grounded facts + negative controls'},
  {key: 'verify', label: 'Hybrid verify & rerank', hint: 'Fused retrieval answers the checks'},
  {key: 'publish', label: 'Publish context', hint: 'Verified context package to the agent'},
];

let ftData: FtOverview | null = null;
let ftAgentId: string | null = null;
let ftRunId: string | null = null;
let ftRun: FtRun | null = null;
let ftWorking: string | null = null;
let ftUploading: string | null = null;
let ftNoteOpen = false;
let ftNoteTitle = '';
let ftNoteText = '';
let ftRetrieveQuery = '';
let ftRetrieve: FtRetrieveResult | null = null;
let ftAskQuestion = '';
let ftAsk: FtAskResult | null = null;
let ftVerify: FtVerifyResult | null = null;
let ftPollTimer: number | null = null;
let ftPollGen = 0;
let ftFileTarget: string | null = null;
let ftDetailsOpen = false;
let ftHistoryOpen = false;

const ftPill = (text: string, cls: string): string => `<span class="ft-pill ${cls}">${esc(text)}</span>`;
const ftAgent = (): FtAgent | null => ftData?.agents.find((a) => a.id === ftAgentId) ?? null;
const ftAgentLive = (a: FtAgent | null): boolean => !!a && (a.state === 'active' || a.state === 'unhealthy');
const ftCanEdit = (run: FtRun | null): boolean => !!run && (run.status === 'draft' || run.status === 'failed');

function showFtError(msg: string | null): void {
  $('#ft-err').textContent = msg ?? '';
  $('#ft-err').hidden = !msg;
}
function showFtNotice(msg: string | null): void {
  $('#ft-notice').textContent = msg ?? '';
  $('#ft-notice').hidden = !msg;
}
function resetFtTransient(): void {
  ftNoteOpen = false;
  ftNoteTitle = '';
  ftNoteText = '';
  ftRetrieveQuery = '';
  ftRetrieve = null;
  ftAskQuestion = '';
  ftAsk = null;
  ftVerify = null;
}

async function openFineTuning(): Promise<void> {
  await openKnowledge(true);
}

async function loadFineTuning(forceRun = false): Promise<void> {
  try {
    ftData = await api<FtOverview>('/fine-tuning');
    showFtError(null);
  } catch (e) {
    showFtError((e as Error).message);
    return;
  }
  if (ftAgentId && !ftData.agents.some((a) => a.id === ftAgentId)) {
    ftAgentId = null; ftRunId = null; ftRun = null;
  }
  if (!ftAgentId) {
    try {
      const saved = localStorage.getItem('ft-agent-id');
      if (saved && ftData.agents.some((a) => a.id === saved)) ftAgentId = saved;
    } catch { /* storage unavailable */ }
  }
  if (!ftAgentId && ftData.agents.length > 0) ftAgentId = ftData.agents[0].id;
  await syncFtRun(forceRun);
  renderFineTuning();
  ftSchedulePoll();
}

async function ftRefreshOverview(): Promise<void> {
  try {
    ftData = await api<FtOverview>('/fine-tuning');
    showFtError(null);
  } catch (e) {
    showFtError((e as Error).message);
  }
}

async function syncFtRun(force: boolean): Promise<void> {
  const a = ftAgent();
  if (!a) { ftRunId = null; ftRun = null; return; }
  if (ftRunId) {
    const sum = a.runs.find((r) => r.id === ftRunId) ?? (a.latest_run?.id === ftRunId ? a.latest_run : null);
    if (!sum) {
      ftRunId = null;
      ftRun = a.latest_run ?? null;
      return;
    }
    if (force || !ftRun || ftRun.id !== ftRunId || ftRun.status !== sum.status || (ftRun.updated_at ?? '') !== (sum.updated_at ?? '')) {
      try {
        ftRun = await api<FtRun>(`/fine-tuning/runs/${encodeURIComponent(ftRunId)}`);
      } catch (e) {
        showFtError((e as Error).message);
        ftRunId = null;
        ftRun = a.latest_run ?? null;
      }
    }
    return;
  }
  ftRun = a.latest_run ?? null;
}

function ftPatchOverviewRun(run: FtRun): void {
  const a = ftAgent();
  if (!a) return;
  const light: FtRun = {...run, docs: undefined, steps: undefined, checks: undefined};
  const idx = a.runs.findIndex((r) => r.id === run.id);
  if (idx >= 0) a.runs[idx] = {...a.runs[idx], ...light};
  else a.runs.unshift(light);
  if (!a.latest_run || a.latest_run.id === run.id) a.latest_run = run;
}

function ftSchedulePoll(delay = 1200): void {
  if (ftPollTimer !== null) {
    clearTimeout(ftPollTimer);
    ftPollTimer = null;
  }
  const active = !!ftRun && (ftRun.status === 'queued' || ftRun.status === 'running');
  if (!active || currentView !== 'knowledge') return;
  const gen = ++ftPollGen;
  ftPollTimer = window.setTimeout(() => { ftPollTimer = null; void ftPoll(gen); }, delay);
}

async function ftPoll(gen: number): Promise<void> {
  if (currentView !== 'knowledge' || !ftRun) return;
  const id = ftRun.id;
  try {
    const run = await api<FtRun>(`/fine-tuning/runs/${encodeURIComponent(id)}`);
    if (gen !== ftPollGen || !ftRun || ftRun.id !== id) return;
    ftRun = run;
    ftPatchOverviewRun(run);
    if (run.status === 'completed') {
      showFtError(null);
      showFtNotice(run.summary?.pending_deploy
        ? 'Training completed and verified. Publish it or redeploy the agent to go live.'
        : 'Training completed, verified and published live to the agent.');
      await ftRefreshOverview();
      renderFineTuning();
      return;
    }
    if (run.status === 'failed') {
      showFtError(run.error || 'Training failed. Review the files and try again.');
      await ftRefreshOverview();
      renderFineTuning();
      return;
    }
    renderFineTuning();
    ftSchedulePoll();
  } catch {
    if (gen === ftPollGen && ftRun && (ftRun.status === 'queued' || ftRun.status === 'running')) {
      ftSchedulePoll(2500);
    }
  }
}

function ftAgentPill(a: FtAgent): string {
  const r = a.latest_run;
  if (r && (r.status === 'queued' || r.status === 'running')) return ftPill(r.status === 'running' ? 'Training…' : 'Queued', 'running');
  if (r && r.status === 'draft') return ftPill('Draft run', 'neutral');
  if (r && r.status === 'failed') return ftPill('Last run failed', 'bad');
  if (a.pending_deploy) return ftPill('Trained · pending deploy', 'warn');
  if (a.has_training && a.up_to_date) return ftPill('Trained · live', 'ok');
  if (a.has_training) return ftPill('Trained', 'ok');
  return ftPill('Not trained', 'neutral');
}

function ftStatusPill(run: FtRun): string {
  if (run.status === 'completed') {
    const s = run.summary ?? {};
    if (s.pending_deploy) return ftPill('Verified · pending deploy', 'warn');
    if (s.published) return ftPill('Verified · live', 'ok');
    return ftPill('Verified', 'ok');
  }
  if (run.status === 'failed') return ftPill('Failed', 'bad');
  if (run.status === 'draft') return ftPill('Draft', 'neutral');
  if (run.status === 'queued') return ftPill('Queued', 'running');
  return ftPill('Training…', 'running');
}

function renderFineTuning(): void {
  const d = ftData;
  if (!d) return;
  const stats = document.getElementById('ft-stats');
  if (stats) {
    const total = d.agents.length;
    const trained = d.agents.filter((a) => a.has_training).length;
    const live = d.agents.filter((a) => a.has_training && a.up_to_date && !a.pending_deploy).length;
    const running = d.agents.filter((a) => a.latest_run && (a.latest_run.status === 'queued' || a.latest_run.status === 'running')).length;
    stats.innerHTML = `<span class="kn-ft-stat"><b>${total}</b> agent${total === 1 ? '' : 's'}</span>`
      + `<span class="kn-ft-stat"><b>${trained}</b> trained</span>`
      + `<span class="kn-ft-stat${live > 0 ? ' ok' : ''}"><b>${live}</b> live</span>`
      + (running > 0 ? `<span class="kn-ft-stat running"><b>${running}</b> training…</span>` : '');
  }
  $('#ft-limits').textContent = `${d.extensions.length} file types · up to ${d.max_file_mb} MB each · ${d.max_chunks} indexed chunks · pass score ${d.pass_score}%`;
  renderFtAgents();
  renderFtWorkspace();
}

function ftCardProgress(a: FtAgent): string {
  const r = a.latest_run;
  if (!r || (r.status !== 'queued' && r.status !== 'running')) return '';
  const steps = r.steps ?? [];
  const pct = r.status === 'queued' ? 0 : Math.max(0, ...steps.map((s) => s.progress || 0));
  const current = [...steps].reverse().find((s) => s.status === 'running') ?? [...steps].reverse().find((s) => s.status === 'completed');
  return `<div class="ft-card-progress">
    <div class="ft-card-bar"><i style="width:${pct}%"></i></div>
    <span class="muted small">${esc(current?.label ?? (r.status === 'queued' ? 'Queued' : 'Training'))} · ${pct}%</span>
  </div>`;
}

function renderFtAgents(): void {
  const d = ftData!;
  const box = $('#ft-agents');
  if (d.agents.length === 0) {
    box.innerHTML = `<div class="ft-empty-agents"><p><b>No agents yet.</b> Create an agent first, then add files here to train it.</p></div>`;
    return;
  }
  box.innerHTML = d.agents.map((a) => {
    const active = a.id === ftAgentId;
    const completed = a.runs.find((r) => r.status === 'completed');
    const score = completed?.summary?.verification_score;
    const files = a.latest_run?.docs?.length ?? completed?.summary?.docs;
    const busy = a.latest_run && (a.latest_run.status === 'queued' || a.latest_run.status === 'running');
    return `<article class="ft-agent-card${active ? ' active' : ''}" data-ft-agent="${esc(a.id)}" role="button" tabindex="0" aria-pressed="${active}" aria-label="${esc(a.name)} — open fine tuning">
      <span class="ft-agent-top">
        <span class="state-dot ${esc(a.state)}" aria-hidden="true"></span>
        <b>${esc(a.name)}</b>
        ${ftAgentPill(a)}
        <button type="button" class="ft-add" data-ft-add-files="${esc(a.id)}" aria-label="Add files for ${esc(a.name)}" title="Add files" ${ftUploading ? 'disabled' : ''}>+</button>
      </span>
      <span class="ft-agent-job">${esc(a.job)}</span>
      <span class="ft-agent-meta">${esc(RUNTIME_LABEL[a.runtime] ?? a.runtime)}${files ? ` · ${files} file${files === 1 ? '' : 's'}` : ''}${score != null ? ` · ${score}% verified` : ''}${completed?.summary?.rag_mode === 'hybrid' ? ' · Hybrid RAG' : ''}</span>
      ${busy ? ftCardProgress(a) : ''}
    </article>`;
  }).join('');
}

function ftDropzone(): string {
  if (ftUploading) {
    return `<div class="ft-drop busy"><span class="ft-spin" aria-hidden="true"></span> Reading &amp; extracting ${esc(ftUploading)}…</div>`;
  }
  return `<div class="ft-drop" data-ft-drop>
    <button type="button" class="ft-add-row" data-ft-browse ${ftWorking ? 'disabled' : ''}><span class="ft-add" aria-hidden="true">+</span><span>Add files</span><small class="muted">or drop them here</small></button>
    <button type="button" class="link-btn ft-note-link" data-ft-note-toggle>${ftNoteOpen ? 'Close note' : 'Add a written note'}</button>
  </div>`;
}

function ftNoteForm(): string {
  if (!ftNoteOpen) return '';
  return `<form class="ft-note-form" data-ft-note-form>
    <input name="title" maxlength="120" required placeholder="Title, e.g. Pricing policy" value="${esc(ftNoteTitle)}" data-ft-note-title>
    <textarea name="text" rows="4" required placeholder="What should the agent learn?" data-ft-note-text>${esc(ftNoteText)}</textarea>
    <div class="row-btns">
      <button class="btn primary small" type="submit" ${ftWorking === 'note' ? 'disabled' : ''}>${ftWorking === 'note' ? 'Adding…' : 'Add note'}</button>
      <button class="btn small" type="button" data-ft-note-cancel>Cancel</button>
    </div>
  </form>`;
}

function ftDocBadge(d: FtDoc): string {
  if (!d.filename) return 'NOTE';
  const ext = d.filename.split('.').pop() ?? 'FILE';
  return ext.toUpperCase().slice(0, 4);
}

function ftDocsBlock(run: FtRun | null): string {
  const docs = run?.docs ?? [];
  const editable = run === null || ftCanEdit(run);
  return `<div class="ft-block ft-files">
    <div class="ft-block-head">
      <h3>Files</h3>
      <span class="muted small">${docs.length} file${docs.length === 1 ? '' : 's'}</span>
    </div>
    ${docs.length ? `<ul class="ft-docs">
      ${docs.map((d) => `<li class="ft-doc">
        <span class="ft-doc-ico" aria-hidden="true">${esc(ftDocBadge(d))}</span>
        <span class="ft-doc-main"><b>${esc(d.title)}</b><small class="muted">${esc(d.filename || 'Written note')} · ${esc(knChars(d.chars))}</small></span>
        ${run ? `<div class="ft-doc-actions">
          <button type="button" class="btn small ft-doc-btn" data-ft-doc-view="${esc(d.id)}" data-ft-doc-run="${esc(run.id)}" title="Preview extracted text">View</button>
          <button type="button" class="btn small ft-doc-btn" data-ft-doc-share="${esc(d.id)}" data-ft-doc-run="${esc(run.id)}" title="Copy to this agent's circle-shared files" ${ftWorking ? 'disabled' : ''}>Share</button>
          ${editable ? `<button type="button" class="ft-doc-x" data-ft-doc-remove="${esc(d.id)}" aria-label="Remove ${esc(d.title)}" ${ftWorking ? 'disabled' : ''}>✕</button>` : ''}
        </div>` : ''}
      </li>`).join('')}
    </ul>` : `<p class="ft-docs-empty muted small">No files yet.</p>`}
    ${editable ? ftDropzone() + ftNoteForm() : ''}
  </div>`;
}

function ftTruncationBanner(summary: FtSummary): string {
  const dropped = Number(summary.dropped_chunks ?? 0);
  const rtDropped = Number(summary.runtime_dropped_chunks ?? 0);
  const docsTrunc = Number(summary.docs_truncated ?? 0);
  if (dropped <= 0 && rtDropped <= 0 && docsTrunc <= 0) return '';
  const parts: string[] = [];
  if (dropped > 0) parts.push(`${dropped} unique chunk${dropped === 1 ? '' : 's'} exceeded the ${summary.chunks ?? 120}-chunk index limit and were skipped`);
  if (rtDropped > 0) parts.push(`${rtDropped} chunk${rtDropped === 1 ? '' : 's'} could not fit in the runtime package`);
  if (docsTrunc > 0) parts.push(`${docsTrunc} document${docsTrunc === 1 ? '' : 's'} exceeded the ${knChars(summary.budget_chars ?? 18000)} prompt budget and were shortened`);
  return `<p class="ft-warn-banner">⚠️ <b>Partial ingestion:</b> ${esc(parts.join(' · '))}. Split or trim very large files for full coverage.</p>`;
}

function ftStepsHtml(run: FtRun): string {
  const byKey = new Map((run.steps ?? []).map((s) => [s.key, s]));
  const overall = run.status === 'completed' ? 100 : Math.max(0, ...Array.from(byKey.values()).map((s) => s.progress || 0));
  const rows = FT_STEPS.map((def, i) => {
    const s = byKey.get(def.key);
    const status = s?.status ?? 'pending';
    const label = s?.label ?? def.label;
    const detail = s?.detail || (status === 'pending' ? def.hint : '');
    const dur = s?.duration_ms != null ? `${(s.duration_ms / 1000).toFixed(1)}s` : '';
    const ico = status === 'completed' ? '✓' : status === 'failed' ? '✕' : status === 'running' ? '<span class="ft-spin" aria-hidden="true"></span>' : status === 'skipped' ? '–' : String(i + 1);
    const bar = status === 'completed' || status === 'skipped' ? 100 : status === 'failed' ? 100 : status === 'running' ? 55 : 0;
    return `<li class="ft-step ${status}">
      <span class="ft-step-ico" aria-hidden="true">${ico}</span>
      <div class="ft-step-body">
        <div class="ft-step-top"><b>${esc(label)}</b>${dur ? `<span class="ft-step-dur">${esc(dur)}</span>` : ''}</div>
        <span class="ft-step-detail">${esc(detail)}</span>
        <div class="ft-step-bar"><i style="width:${bar}%"></i></div>
      </div>
    </li>`;
  }).join('');
  return `<div class="ft-pipeline">
    <div class="ft-pipeline-head">
      <h3>Training pipeline</h3>
      <span class="muted small">${run.status === 'draft' ? 'Ready when you start training' : `Progress ${overall}%`}</span>
    </div>
    <div class="ft-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${overall}"><i style="width:${overall}%"></i></div>
    <ol class="ft-steps">${rows}</ol>
  </div>`;
}

function ftVerifySummary(run: FtRun): string {
  const checks = run.checks ?? [];
  if (checks.length === 0) return '';
  const summary = run.summary ?? {};
  const facts = checks.filter((c) => c.kind === 'fact');
  const negs = checks.filter((c) => c.kind === 'negative');
  const factPass = facts.filter((c) => c.passed).length;
  const negPass = negs.filter((c) => c.passed).length;
  const score = Number(summary.verification_score ?? Math.round((100 * (factPass + negPass)) / Math.max(1, checks.length)));
  const threshold = Number(summary.threshold ?? ftData?.pass_score ?? 65);
  const acceptable = summary.acceptable ?? run.status === 'completed';
  return `<div class="ft-verify-card ${acceptable ? 'ok' : 'bad'}">
    <div class="ft-score">
      <b>${score}%</b>
      <small>verification score</small>
    </div>
    <div class="ft-verify-main">
      <div class="ft-score-meter"><i style="width:${Math.max(0, Math.min(100, score))}%"></i><span class="ft-thresh" style="left:${Math.max(0, Math.min(100, threshold))}%" title="Minimum ${threshold}%"></span></div>
      <div class="ft-verify-stats">
        ${ftPill(`${factPass}/${facts.length} factual checks`, factPass > 0 && factPass / Math.max(1, facts.length) >= 0.6 ? 'ok' : 'bad')}
        ${ftPill(`${negPass}/${negs.length} negative controls`, negPass / Math.max(1, negs.length) >= 0.5 ? 'ok' : 'bad')}
        <span class="muted small">Minimum ${threshold}%</span>
      </div>
    </div>
  </div>`;
}

function ftChecksHtml(run: FtRun, agent: FtAgent): string {
  const checks = run.checks ?? [];
  const live = ftAgentLive(agent);
  return `<div class="ft-block ft-checks-block">
    <div class="ft-block-head">
      <h3>Verification checks</h3>
      <span class="muted small">${checks.length} check${checks.length === 1 ? '' : 's'} (auto + custom Q&amp;A)</span>
    </div>
    ${ftVerify ? `<div class="ft-live-result ${ftVerify.passed ? 'ok' : 'bad'}">
      <div class="ft-live-head"><b>Live verification · ${esc(ftVerify.question)}</b><span class="ft-pill ${ftVerify.passed ? 'ok' : 'bad'}">${ftVerify.passed ? 'Live passed' : 'Live failed'} · ${ftVerify.score}%</span></div>
      <p><b>Expected:</b> ${esc(ftVerify.expected)}</p>
      <p><b>Agent reply:</b> ${esc(ftVerify.reply || '—')}</p>
    </div>` : ''}
    <form class="ft-custom-check-form" data-ft-custom-check-form>
      <input name="question" maxlength="500" required placeholder="Add custom test question, e.g. What is our refund policy?">
      <input name="expected" maxlength="500" required placeholder="Expected answer / keywords, e.g. 14 days full refund">
      <button class="btn small" type="submit" ${ftWorking ? 'disabled' : ''}>+ Add check</button>
    </form>
    ${checks.length ? `<ul class="ft-check-list">
      ${checks.map((c) => `<li class="ft-check ${c.passed ? 'ok' : 'bad'}">
        <div class="ft-check-head">
          <span class="ft-kind ${c.kind}">${c.custom ? 'Custom Q&amp;A' : c.kind === 'fact' ? 'Factual check' : 'Negative control'}</span>
          <span class="ft-check-score">${c.score}%</span>
          ${ftPill(c.passed ? 'Passed' : 'Failed', c.passed ? 'ok' : 'bad')}
          ${c.custom ? `<button type="button" class="ft-doc-x" data-ft-check-remove="${esc(c.id)}" aria-label="Delete check" title="Delete custom check">✕</button>` : ''}
        </div>
        <p class="ft-q">${esc(c.question)}</p>
        ${c.expected ? `<p class="muted small ft-exp">Expected: ${esc(c.expected)}</p>` : ''}
        <p class="ft-ans"><b>Index answer:</b> ${esc(c.answer || '—')}</p>
        ${c.live_reply !== null ? `<div class="ft-live-reply">
          <div class="ft-live-head"><b>Live agent reply</b>${ftPill(c.live_passed ? 'Live passed' : 'Live failed', c.live_passed ? 'ok' : 'bad')}<span class="muted small">${timeAgo(knIso(c.live_at))}</span></div>
          <p>${esc(c.live_reply || '—')}</p>
        </div>` : ''}
        ${run.status === 'completed' && live ? `<button type="button" class="btn small" data-ft-verify-check="${esc(c.id)}" ${ftWorking === 'verify' ? 'disabled' : ''}>Ask live agent</button>` : ''}
      </li>`).join('')}
    </ul>` : '<p class="muted small">No verification checks yet. Train the run or add a custom Q&amp;A check above.</p>'}
  </div>`;
}

function ftTestersHtml(run: FtRun, agent: FtAgent): string {
  if (run.status !== 'completed') return '';
  const live = ftAgentLive(agent);
  const r = ftRetrieve;
  const ask = ftAsk;
  return `<div class="ft-testers">
    <div class="ft-tester">
      <h3>Test retrieval</h3>
      <p class="muted small">Search the trained index directly and inspect the chunks that ground the answer.</p>
      <form class="ft-inline-form" data-ft-retrieve-form>
        <input name="query" maxlength="1000" required placeholder="Ask something from the training files…" value="${esc(ftRetrieveQuery)}" data-ft-retrieve-input ${ftWorking === 'retrieve' ? 'disabled' : ''}>
        <button class="btn small" type="submit" ${ftWorking === 'retrieve' ? 'disabled' : ''}>${ftWorking === 'retrieve' ? 'Searching…' : 'Search'}</button>
      </form>
      ${r ? `<div class="ft-retrieval">
        <div class="ft-answer-head">
          <b>Index answer</b>
          ${r.abstained ? ftPill('Abstained · not in training data', 'warn') : ftPill(`Grounded · ${Math.round(r.score * 100)}%`, 'ok')}
        </div>
        <p>${esc(r.answer)}</p>
        ${r.matches.length ? `<details class="ft-matches"><summary>${r.matches.length} matching chunk${r.matches.length === 1 ? '' : 's'}</summary>
          <ul>${r.matches.map((m) => `<li>
            <div class="ft-match-head"><b>${esc(m.title)}</b><span class="muted small">chunk #${m.seq} · score ${Math.round(m.score * 100)}%${m.dense_score != null ? ` · dense ${Math.round(m.dense_score * 100)}%` : ''}${m.bm25_score != null ? ` · BM25 ${Number(m.bm25_score).toFixed(2)}` : ''}</span></div>
            <p>${esc(m.content)}</p>
          </li>`).join('')}</ul>
        </details>` : '<p class="muted small">No matching chunks found.</p>'}
      </div>` : ''}
    </div>
    <div class="ft-tester">
      <h3>Ask the live agent</h3>
      <p class="muted small">${live ? 'Send a question to the running agent and check it answers from its training.' : 'Start the agent first to ask it live questions.'}</p>
      <form class="ft-inline-form" data-ft-ask-form>
        <input name="question" maxlength="4000" required placeholder="Ask the running agent…" value="${esc(ftAskQuestion)}" data-ft-ask-input ${!live || ftWorking === 'ask' ? 'disabled' : ''}>
        <button class="btn small" type="submit" ${!live || ftWorking === 'ask' ? 'disabled' : ''}>${ftWorking === 'ask' ? 'Asking…' : 'Ask'}</button>
      </form>
      ${ask ? `<div class="ft-retrieval">
        <div class="ft-answer-head"><b>Live agent reply</b>${ftPill('Live', 'ok')}</div>
        <p>${esc(ask.reply || '—')}</p>
      </div>` : ''}
    </div>
  </div>`;
}

function ftRunPanel(run: FtRun, agent: FtAgent): string {
  const editable = ftCanEdit(run);
  const active = run.status === 'queued' || run.status === 'running';
  const completed = run.status === 'completed';
  const docs = run.docs ?? [];
  const live = ftAgentLive(agent);
  const summary = run.summary ?? {};
  const actions: string[] = [];
  actions.push(`<button type="button" class="btn small" data-ft-add-files="${esc(agent.id)}" ${active || ftWorking || ftUploading ? 'disabled' : ''}>+ Add files</button>`);
  if (editable) {
    actions.push(`<button type="button" class="btn primary small" data-ft-train ${!docs.length || ftWorking ? 'disabled' : ''} title="${!docs.length ? 'Add at least one file or note first' : ''}">${ftWorking === 'train' ? 'Starting…' : run.status === 'failed' ? 'Train again' : 'Start training'}</button>`);
  }
  if (active) {
    actions.push(`<button type="button" class="btn primary small" disabled><span class="ft-spin" aria-hidden="true"></span> Training…</button>`);
  }
  if (completed) {
    actions.push(`<button type="button" class="btn primary small" data-ft-apply ${ftWorking ? 'disabled' : ''}>${summary.published ? 'Re-publish' : 'Publish'}</button>`);
    actions.push(`<button type="button" class="btn small" data-ft-verify ${!live || ftWorking === 'verify' ? 'disabled' : ''} title="${live ? 'Ask the running agent a verification check' : 'Start the agent to verify live'}">${ftWorking === 'verify' ? 'Verifying…' : 'Verify live'}</button>`);
  }
  if (agent.has_training && agent.fine_tune_hash) {
    actions.push(`<button type="button" class="btn small danger-outline" data-ft-unpublish="${esc(agent.id)}" ${active || ftWorking ? 'disabled' : ''} title="Remove active training from this agent">Unpublish</button>`);
  }
  actions.push(`<button type="button" class="btn small danger-outline" data-ft-delete-run="${esc(run.id)}" ${active || ftWorking ? 'disabled' : ''}>Delete run</button>`);
  const meta = [
    run.note ? `“${esc(run.note)}”` : '',
    `created ${timeAgo(knIso(run.created_at))}`,
    run.completed_at ? `completed ${timeAgo(knIso(run.completed_at))}` : '',
    run.applied_at ? `applied ${timeAgo(knIso(run.applied_at))}` : '',
  ].filter(Boolean).join(' · ');
  const ragLine = summary.rag_mode === 'hybrid'
    ? ` · Hybrid RAG · ${summary.dense_vectors ?? summary.qdrant_points ?? 0} vectors`
    : summary.rag_mode === 'lexical' ? ' · BM25/TF-IDF' : '';
  const summaryLine = completed
    ? `${summary.docs ?? docs.length} file${(summary.docs ?? docs.length) === 1 ? '' : 's'} · ${summary.chunks ?? '—'} chunks · ${summary.bm25_terms ?? summary.indexed_terms ?? '—'} terms${ragLine}`
    : '';
  const showSteps = active || run.status === 'failed';
  const showDetails = completed && ((run.checks ?? []).length > 0 || ftAgentLive(agent));
  return `<section class="panel ft-run-panel">
    <div class="ft-run-head">
      <div class="ft-run-title">
        <h2>${esc(agent.name)}</h2>
        ${ftStatusPill(run)}
        ${summaryLine ? `<span class="muted small">${esc(summaryLine)}</span>` : ''}
      </div>
      <div class="ft-run-actions">${actions.join('')}</div>
    </div>
    ${meta ? `<p class="ft-run-meta muted small">${meta}</p>` : ''}
    ${run.error ? `<p class="ft-run-error">${esc(run.error)}</p>` : ''}
    ${completed && summary.pending_deploy ? '<p class="ft-hint">Saved for the next deploy. Start or redeploy the agent to load it, or use Publish if it is already running.</p>' : ''}
    ${completed && !live ? '<p class="ft-hint">The agent is not running: start it before live verification or asking it questions.</p>' : ''}
    ${completed ? ftTruncationBanner(summary) : ''}
    ${showSteps ? ftStepsHtml(run) : ''}
    ${ftDocsBlock(run)}
    ${completed ? ftVerifySummary(run) : ''}
    ${showDetails ? `<details class="ft-more"${ftDetailsOpen ? ' open' : ''}>
      <summary>Verification details and testing</summary>
      <div class="ft-more-body">
        ${ftChecksHtml(run, agent)}
        ${ftTestersHtml(run, agent)}
      </div>
    </details>` : ''}
  </section>`;
}

function ftHistoryPanel(agent: FtAgent): string {
  const runs = agent.runs ?? [];
  if (runs.length < 2) return '';
  return `<details class="panel ft-history-panel"${ftHistoryOpen ? ' open' : ''}>
    <summary>Previous runs <span class="muted small">(${runs.length})</span></summary>
    <div class="ft-history-list">
      ${runs.map((r) => {
        const current = ftRun?.id === r.id;
        const score = r.summary?.verification_score;
        return `<div class="ft-history-row${current ? ' current' : ''}">
          <button type="button" class="ft-history-main" data-ft-open-run="${esc(r.id)}">
            <span class="ft-pill ${r.status === 'completed' ? 'ok' : r.status === 'failed' ? 'bad' : r.status === 'draft' ? 'neutral' : 'running'}">${esc(r.status === 'completed' ? 'Verified' : r.status === 'queued' ? 'Queued' : r.status === 'running' ? 'Training…' : r.status === 'failed' ? 'Failed' : 'Draft')}</span>
            <span class="ft-history-note">${esc(r.note || 'Training run')}${current ? ' <em>· viewing</em>' : ''}</span>
            <span class="muted small ft-history-meta">${score != null ? `${score}% · ` : ''}${timeAgo(knIso(r.created_at))}</span>
          </button>
          <button type="button" class="ft-doc-x" data-ft-delete-run="${esc(r.id)}" ${r.status === 'queued' || r.status === 'running' || ftWorking ? 'disabled' : ''} aria-label="Delete training run">✕</button>
        </div>`;
      }).join('')}
    </div>
  </details>`;
}

function renderFtWorkspace(): void {
  const box = $('#ft-workspace');
  const a = ftAgent();
  if (!a) {
    box.innerHTML = '';
    return;
  }
  const run = ftRun;
  box.innerHTML = `${run ? ftRunPanel(run, a) : ''}${ftHistoryPanel(a)}`;
}

async function ftNewRun(agent?: FtAgent | null): Promise<FtRun | null> {
  const a = agent ?? ftAgent();
  if (!a || ftWorking) return null;
  if (a.id !== ftAgentId) {
    ftAgentId = a.id;
    ftRunId = null;
    ftRun = null;
    resetFtTransient();
  }
  ftWorking = 'new';
  showFtError(null);
  showFtNotice(null);
  renderFineTuning();
  try {
    const res = await api<{run: FtRun}>(`/agents/${encodeURIComponent(a.id)}/fine-tuning/runs`, {method: 'POST', body: {}});
    ftRunId = res.run.id;
    ftRun = res.run;
    resetFtTransient();
    await ftRefreshOverview();
    showFtNotice('New training run created. Add files or notes, then start training.');
    return res.run;
  } catch (e) {
    showFtError((e as Error).message);
    return null;
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

function ftPickFiles(agentId?: string | null): void {
  if (ftUploading || ftWorking === 'new') return;
  ftFileTarget = agentId ?? ftAgentId;
  const input = $<HTMLInputElement>('#ft-file');
  input.value = '';
  input.click();
}

async function ftUploadFiles(files: File[], agentId?: string): Promise<void> {
  if (files.length === 0 || ftUploading || ftWorking === 'new') return;
  const target = (agentId ? ftData?.agents.find((a) => a.id === agentId) : ftAgent()) ?? ftAgent();
  if (!target) return;
  if (target.id !== ftAgentId) {
    ftAgentId = target.id;
    const editable = target.latest_run && ftCanEdit(target.latest_run) ? target.latest_run : null;
    ftRunId = editable?.id ?? null;
    ftRun = editable;
    resetFtTransient();
  }
  showFtError(null);
  showFtNotice(null);
  let run = ftRun && ftRun.agent_id === target.id && ftCanEdit(ftRun) ? ftRun : await ftNewRun(target);
  if (!run) return;
  const max = (ftData?.max_file_mb ?? 15) * 1048576;
  const errors: string[] = [];
  let added = 0;
  for (const file of files) {
    if (!run) break;
    if (file.size > max) {
      errors.push(`${file.name}: larger than ${ftData?.max_file_mb ?? 15} MB`);
      continue;
    }
    const targetRunId = run.id;
    ftUploading = file.name;
    renderFineTuning();
    try {
      const data = await knReadBase64(file);
      const res: {doc: FtDoc; run: FtRun} = await api<{doc: FtDoc; run: FtRun}>(`/fine-tuning/runs/${encodeURIComponent(targetRunId)}/docs`, {method: 'POST', body: {filename: file.name, data_base64: data}});
      run = res.run;
      ftRunId = run.id;
      ftRun = run;
      added++;
    } catch (e) {
      errors.push(`${file.name}: ${(e as Error).message}`);
    }
  }
  ftUploading = null;
  await ftRefreshOverview();
  if (errors.length) showFtError(errors.join(' · '));
  if (added > 0) showFtNotice(`${added} file${added === 1 ? '' : 's'} added to the run.`);
  renderFineTuning();
}

async function ftAddNote(title: string, text: string): Promise<void> {
  if (!ftAgent()) return;
  showFtError(null);
  showFtNotice(null);
  const run = ftRun && ftCanEdit(ftRun) ? ftRun : await ftNewRun();
  if (!run) return;
  ftWorking = 'note';
  renderFineTuning();
  try {
    const res = await api<{doc: FtDoc; run: FtRun}>(`/fine-tuning/runs/${encodeURIComponent(run.id)}/docs`, {method: 'POST', body: {title, text}});
    ftRunId = res.run.id;
    ftRun = res.run;
    resetFtTransient();
    await ftRefreshOverview();
    showFtNotice(`Added note “${title || 'Note'}”.`);
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftRemoveDoc(docId: string): Promise<void> {
  if (!ftRun || ftWorking) return;
  ftWorking = 'doc';
  showFtError(null);
  showFtNotice(null);
  renderFineTuning();
  try {
    const res = await api<{ok: boolean; run: FtRun}>(`/fine-tuning/runs/${encodeURIComponent(ftRun.id)}/docs/${encodeURIComponent(docId)}`, {method: 'DELETE'});
    ftRun = res.run;
    await ftRefreshOverview();
    showFtNotice('File removed from the run.');
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftTrain(): Promise<void> {
  if (!ftRun || ftWorking) return;
  ftWorking = 'train';
  showFtError(null);
  showFtNotice(null);
  renderFineTuning();
  try {
    const res = await api<{run: FtRun}>(`/fine-tuning/runs/${encodeURIComponent(ftRun.id)}/train`, {method: 'POST'});
    ftRun = res.run;
    ftRunId = res.run.id;
    resetFtTransient();
    ftPatchOverviewRun(ftRun);
    showFtNotice('Training queued. The trainer is starting the pipeline…');
    await ftRefreshOverview();
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
    ftSchedulePoll(400);
  }
}

async function ftApply(): Promise<void> {
  if (!ftRun || ftWorking) return;
  ftWorking = 'apply';
  showFtError(null);
  showFtNotice(null);
  renderFineTuning();
  try {
    const res = await api<{applied: boolean; live: boolean; pending_deploy: boolean; message?: string; run: FtRun}>(`/fine-tuning/runs/${encodeURIComponent(ftRun.id)}/apply`, {method: 'POST'});
    ftRun = res.run;
    ftRunId = res.run.id;
    await ftRefreshOverview();
    showFtNotice(res.live ? 'Training published live to the agent.' : (res.message ?? 'Training saved and will be applied at the next deploy.'));
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftDeleteRun(id: string): Promise<void> {
  if (ftWorking) return;
  if (!confirm('Delete this training run with its files, steps and checks? This cannot be undone.')) return;
  ftWorking = 'delete';
  showFtError(null);
  showFtNotice(null);
  renderFineTuning();
  try {
    await api(`/fine-tuning/runs/${encodeURIComponent(id)}`, {method: 'DELETE'});
    if (ftRun?.id === id) ftRun = null;
    if (ftRunId === id) ftRunId = null;
    resetFtTransient();
    ftWorking = null;
    await loadFineTuning(true);
    showFtNotice('Training run deleted.');
  } catch (e) {
    showFtError((e as Error).message);
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftOpenRun(id: string): Promise<void> {
  ftRunId = id;
  resetFtTransient();
  showFtError(null);
  showFtNotice(null);
  renderFineTuning();
  try {
    ftRun = await api<FtRun>(`/fine-tuning/runs/${encodeURIComponent(id)}`);
  } catch (e) {
    showFtError((e as Error).message);
    ftRunId = null;
    ftRun = ftAgent()?.latest_run ?? null;
  }
  renderFineTuning();
  ftSchedulePoll();
}

async function ftVerifyCheck(checkId?: string): Promise<void> {
  if (!ftRun || ftWorking) return;
  const id = ftRun.id;
  ftWorking = 'verify';
  showFtError(null);
  showFtNotice(null);
  renderFineTuning();
  try {
    const res = await api<FtVerifyResult>(`/fine-tuning/runs/${encodeURIComponent(id)}/verify`, {method: 'POST', body: checkId ? {check_id: checkId} : {}});
    ftVerify = res;
    showFtNotice(res.passed
      ? `Live verification passed (${res.score}%): the running agent answered from its training.`
      : `Live verification failed (${res.score}%). The agent replied: “${res.reply || 'no reply'}”`);
    try {
      ftRun = await api<FtRun>(`/fine-tuning/runs/${encodeURIComponent(id)}`);
    } catch {
      // Keep the previous run view; the live result was already stored.
    }
    await ftRefreshOverview();
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftSearchIndex(query: string): Promise<void> {
  if (!ftRun || ftWorking) return;
  ftRetrieveQuery = query;
  ftWorking = 'retrieve';
  showFtError(null);
  renderFineTuning();
  try {
    ftRetrieve = await api<FtRetrieveResult>(`/fine-tuning/runs/${encodeURIComponent(ftRun.id)}/retrieve`, {method: 'POST', body: {query, limit: 4}});
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftAskAgent(question: string): Promise<void> {
  if (!ftRun || ftWorking) return;
  ftAskQuestion = question;
  ftWorking = 'ask';
  showFtError(null);
  renderFineTuning();
  try {
    ftAsk = await api<FtAskResult>(`/fine-tuning/runs/${encodeURIComponent(ftRun.id)}/ask`, {method: 'POST', body: {question}});
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftPreviewDoc(runId: string, docId: string): Promise<void> {
  try {
    const d = await api<FtDoc & {content: string}>(`/fine-tuning/runs/${encodeURIComponent(runId)}/docs/${encodeURIComponent(docId)}`);
    $('#kn-doc-title').textContent = d.title;
    $('#kn-doc-meta').textContent = `${d.filename || 'Written note'} · ${knChars(d.chars)} · extracted training text`;
    $('#kn-doc-body').textContent = d.content;
    $<HTMLDialogElement>('#kn-doc-dialog').showModal();
  } catch (e) {
    showFtError((e as Error).message);
  }
}

async function ftShareDoc(runId: string, docId: string): Promise<void> {
  if (ftWorking) return;
  ftWorking = 'share';
  showFtError(null);
  showFtNotice(null);
  renderFineTuning();
  try {
    const res = await api<{doc: {title: string}; already_shared?: boolean}>(`/fine-tuning/runs/${encodeURIComponent(runId)}/docs/${encodeURIComponent(docId)}/share`, {method: 'POST'});
    showFtNotice(res.already_shared
      ? `“${res.doc.title}” is already shared in this agent's circle files.`
      : `“${res.doc.title}” copied to this agent's circle files. Use “Teach them now” at the top to sync teammates.`);
    void loadKnowledge();
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftUnpublish(agentId: string): Promise<void> {
  const a = ftData?.agents.find((x) => x.id === agentId);
  if (!a || ftWorking) return;
  if (!confirm(`Remove active training from “${a.name}”? Its past runs stay saved so you can re-publish later.`)) return;
  ftWorking = 'unpublish';
  showFtError(null);
  showFtNotice(null);
  renderFineTuning();
  try {
    const res = await api<{ok: boolean; live: boolean}>(`/agents/${encodeURIComponent(agentId)}/fine-tuning/unpublish`, {method: 'POST'});
    await ftRefreshOverview();
    if (ftRunId) {
      ftRun = await api<FtRun>(`/fine-tuning/runs/${encodeURIComponent(ftRunId)}`).catch(() => ftRun);
    }
    showFtNotice(res.live
      ? `Active training removed live from ${a.name}.`
      : `Active training removed from ${a.name} (will take effect on next start).`);
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftAddCustomCheck(question: string, expected: string): Promise<void> {
  if (!ftRun || ftWorking) return;
  ftWorking = 'check';
  showFtError(null);
  renderFineTuning();
  try {
    const res = await api<{check: FtCheck}>(`/fine-tuning/runs/${encodeURIComponent(ftRun.id)}/checks`, {method: 'POST', body: {question, expected}});
    ftRun.checks = [res.check, ...(ftRun.checks ?? [])];
    ftDetailsOpen = true;
    showFtNotice(`Custom check added (${res.check.passed ? 'passed' : 'failed'} index check · ${res.check.score}%).`);
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

async function ftDeleteCheck(checkId: string): Promise<void> {
  if (!ftRun || ftWorking || !checkId) return;
  ftWorking = 'check';
  showFtError(null);
  renderFineTuning();
  try {
    await api(`/fine-tuning/runs/${encodeURIComponent(ftRun.id)}/checks/${encodeURIComponent(checkId)}`, {method: 'DELETE'});
    ftRun.checks = (ftRun.checks ?? []).filter((c) => c.id !== checkId);
  } catch (e) {
    showFtError((e as Error).message);
  } finally {
    ftWorking = null;
    renderFineTuning();
  }
}

const ftView = $('#view-fine-tuning');
$('#ft-file').addEventListener('change', () => {
  const input = $<HTMLInputElement>('#ft-file');
  const files = Array.from(input.files ?? []);
  const target = ftFileTarget;
  ftFileTarget = null;
  input.value = '';
  if (files.length) void ftUploadFiles(files, target ?? undefined);
});

function ftSelectAgent(id: string): void {
  if (!id || id === ftAgentId) return;
  ftAgentId = id;
  try { localStorage.setItem('ft-agent-id', id); } catch { /* storage unavailable */ }
  ftRunId = null;
  ftRun = null;
  resetFtTransient();
  showFtError(null);
  showFtNotice(null);
  void loadFineTuning();
}

ftView.addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  const hit = <T extends HTMLElement = HTMLElement>(sel: string): T | null => el.closest<T>(sel);
  const addFiles = hit('[data-ft-add-files]');
  if (addFiles) {
    e.preventDefault();
    e.stopPropagation();
    ftPickFiles(addFiles.dataset.ftAddFiles ?? null);
    return;
  }
  const agentBtn = hit('[data-ft-agent]');
  if (agentBtn) {
    ftSelectAgent(agentBtn.dataset.ftAgent ?? '');
    return;
  }
  if (hit('[data-ft-browse]')) { ftPickFiles(); return; }
  if (hit('[data-ft-note-toggle]')) {
    ftNoteOpen = !ftNoteOpen;
    renderFineTuning();
    if (ftNoteOpen) ftView.querySelector<HTMLInputElement>('[data-ft-note-title]')?.focus();
    return;
  }
  if (hit('[data-ft-note-cancel]')) {
    ftNoteOpen = false;
    ftNoteTitle = '';
    ftNoteText = '';
    renderFineTuning();
    return;
  }
  const viewDoc = hit('[data-ft-doc-view]');
  if (viewDoc) { void ftPreviewDoc(viewDoc.dataset.ftDocRun ?? '', viewDoc.dataset.ftDocView ?? ''); return; }
  const shareDoc = hit('[data-ft-doc-share]');
  if (shareDoc) { void ftShareDoc(shareDoc.dataset.ftDocRun ?? '', shareDoc.dataset.ftDocShare ?? ''); return; }
  const rmDoc = hit('[data-ft-doc-remove]');
  if (rmDoc) { void ftRemoveDoc(rmDoc.dataset.ftDocRemove ?? ''); return; }
  const rmCheck = hit('[data-ft-check-remove]');
  if (rmCheck) { void ftDeleteCheck(rmCheck.dataset.ftCheckRemove ?? ''); return; }
  if (hit('[data-ft-train]')) { void ftTrain(); return; }
  if (hit('[data-ft-apply]')) { void ftApply(); return; }
  const unpub = hit('[data-ft-unpublish]');
  if (unpub) { void ftUnpublish(unpub.dataset.ftUnpublish ?? ''); return; }
  const delRun = hit<HTMLButtonElement>('[data-ft-delete-run]');
  if (delRun) { void ftDeleteRun(delRun.dataset.ftDeleteRun ?? ''); return; }
  const openRun = hit('[data-ft-open-run]');
  if (openRun) { void ftOpenRun(openRun.dataset.ftOpenRun ?? ''); return; }
  const verifyCheck = hit('[data-ft-verify-check]');
  if (verifyCheck) { void ftVerifyCheck(verifyCheck.dataset.ftVerifyCheck ?? ''); return; }
  if (hit('[data-ft-verify]')) { void ftVerifyCheck(); return; }
});

// <details> toggle events do not bubble; capture them to keep sections open across re-renders.
ftView.addEventListener('toggle', (e) => {
  const t = e.target as HTMLDetailsElement;
  if (t.classList?.contains('ft-more')) ftDetailsOpen = t.open;
  else if (t.classList?.contains('ft-history-panel')) ftHistoryOpen = t.open;
}, true);

ftView.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target as HTMLElement;
  if (el.closest('[data-ft-add-files]')) return;
  const card = el.closest<HTMLElement>('[data-ft-agent]');
  if (!card) return;
  e.preventDefault();
  ftSelectAgent(card.dataset.ftAgent ?? '');
});

ftView.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  if (form.matches('[data-ft-note-form]')) {
    e.preventDefault();
    const data = new FormData(form);
    const title = String(data.get('title') ?? '').trim();
    const text = String(data.get('text') ?? '').trim();
    if (text) void ftAddNote(title, text);
    return;
  }
  if (form.matches('[data-ft-retrieve-form]')) {
    e.preventDefault();
    ftDetailsOpen = true;
    const query = String(new FormData(form).get('query') ?? '').trim();
    if (query) void ftSearchIndex(query);
    return;
  }
  if (form.matches('[data-ft-custom-check-form]')) {
    e.preventDefault();
    ftDetailsOpen = true;
    const data = new FormData(form);
    const question = String(data.get('question') ?? '').trim();
    const expected = String(data.get('expected') ?? '').trim();
    if (question && expected) void ftAddCustomCheck(question, expected);
    return;
  }
  if (form.matches('[data-ft-ask-form]')) {
    e.preventDefault();
    ftDetailsOpen = true;
    const question = String(new FormData(form).get('question') ?? '').trim();
    if (question) void ftAskAgent(question);
  }
});

ftView.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement;
  if (el.matches('[data-ft-note-title]')) ftNoteTitle = el.value;
  else if (el.matches('[data-ft-note-text]')) ftNoteText = el.value;
  else if (el.matches('[data-ft-retrieve-input]')) ftRetrieveQuery = el.value;
  else if (el.matches('[data-ft-ask-input]')) ftAskQuestion = el.value;
});

ftView.addEventListener('dragover', (e) => {
  const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-ft-drop]');
  if (!zone) return;
  e.preventDefault();
  zone.classList.add('over');
});
ftView.addEventListener('dragleave', (e) => {
  (e.target as HTMLElement).closest<HTMLElement>('[data-ft-drop]')?.classList.remove('over');
});
ftView.addEventListener('drop', (e) => {
  const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-ft-drop]');
  if (!zone) return;
  e.preventDefault();
  zone.classList.remove('over');
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (files.length) void ftUploadFiles(files);
});

function syncRoute(hash: string): void {
  if (hash === '#agents') showView('agents');
  else if (hash === '#company') openCompany();
  else if (hash === '#skills') void openSkills();
  else if (hash === '#providers') void openProviders();
  else if (hash === '#team') void openTeam();
  else if (hash === '#knowledge') void openKnowledge();
  else if (hash === '#fine-tuning') void openFineTuning();
  else void openAgentFather();
}

window.addEventListener('hashchange', () => syncRoute(location.hash));

void (async () => {
  try {
    if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1' && window.innerWidth > 900) {
      setSidebarCollapsed(true);
    }
  } catch {
    // Ignore storage restrictions.
  }

  const initialHash = location.hash;
  if (initialHash === '#agents' || initialHash === '#company' || initialHash === '#skills' || initialHash === '#providers' || initialHash === '#team' || initialHash === '#knowledge' || initialHash === '#fine-tuning') {
    $('#view-agentfather').hidden = true;
  }
  try {
    const me = await api<{email: string; csrf_token?: string; company?: Company | null; af_channels?: boolean; whatsapp_number?: string | null;
      id?: string; role?: 'manager' | 'employee'; name?: string; must_change_password?: boolean}>('/me');
    backendNotice = null;
    userRole = me.role === 'employee' ? 'employee' : 'manager';
    userId = me.id ?? '';
    applyRoleUi(Boolean(me.must_change_password));
    whatsappNumber = me.whatsapp_number && /^\d{7,15}$/.test(me.whatsapp_number) ? me.whatsapp_number : null;
    // Agent Father on Telegram/WhatsApp is the platform owner's (one bot for the server).
    afChannelsAllowed = me.af_channels !== false && isManager();
    $('#af-chan-section').hidden = !afChannelsAllowed;
    csrfToken = me.csrf_token ?? '';
    company = me.company ?? null;
    userEmail = me.email ?? '';
    renderSidebarUser();
  } catch (err) {
    backendNotice = (err as Error).message;
    userEmail = '';
    renderSidebarUser();
  }
  renderSidebarBadges();
  renderAfChannelButtons();
  await Promise.all([
    refresh(),
    loadTeam().catch(() => null),
    loadProviders().catch(() => [] as ProviderStatus[]),
    loadAfProvider().catch(() => null),
    loadAfChannels().catch(() => null),
    loadConnectors().catch(() => null),
  ]);
  // Always land on Agent Father after sign in / login unless another section hash was explicitly requested.
  // A page opened from the sidebar while this was loading wins (it changed the hash).
  syncRoute(location.hash !== initialHash ? location.hash : initialHash);
  let tick = 0;
  setInterval(() => {
    void refresh();
    tick++;
    if (currentView === 'agentfather' && tick % 3 === 0) {
      void loadAfChannels().catch(() => undefined);
    }
  }, 2000);
})();
