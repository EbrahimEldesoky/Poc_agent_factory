/**
 * Routing WhatsApp chats to agents on the shared number.
 * A chat picks an agent by sending its code ("#" + 8 hex chars, prefilled by the agent's wa.me link)
 * or, for people allowed to use Agent Father, "@AgentName". The chat then stays on that agent until
 * it sends "exit". Pure helpers are exported for unit tests; the store persists the chat → agent map.
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const CODE_RE = /(?:^|\s)#([0-9a-f]{8})(?=$|[\s.,!?)])/i;
const EXIT_RE = /^\s*[#/]?(exit|quit|leave|stop agent|quitter|sortir)\s*[.!]?\s*$/i;
const MENTION_RE = /^@([^\n:,]{2,60}?)\s*(?:[:,\n]\s*([\s\S]*))?$/;

/** Prefix of agent replies in the owner's own "message yourself" chat (also used as an echo guard). */
export const AGENT_REPLY_PREFIX_RE = /^🤖 \*[^*\n]{1,60}\*\n/;

export function agentReplyPrefix(name) {
  return `🤖 *${String(name).replace(/[*\n]/g, '').slice(0, 60)}*\n`;
}

/** The agent code in a message ("Hi Nova! #1a2b3c4d" → "1a2b3c4d"), or null. */
export function parseAgentCode(text) {
  const m = CODE_RE.exec(String(text ?? ''));
  return m ? m[1].toLowerCase() : null;
}

/** The message without the agent code, trimmed ("Hi Nova! #1a2b3c4d" → "Hi Nova!"). */
export function stripAgentCode(text) {
  return String(text ?? '').replace(/(^|\s)#[0-9a-f]{8}(?=$|[\s.,!?)])/gi, '$1').replace(/\s{2,}/g, ' ').trim();
}

/** "@Nova: hello" → { name: "Nova", rest: "hello" }; "@Nova" → { name: "Nova", rest: "" }. */
export function parseAgentMention(text) {
  const m = MENTION_RE.exec(String(text ?? '').trim());
  if (!m) return null;
  return { name: m[1].trim(), rest: (m[2] ?? '').trim() };
}

export function isExitText(text) {
  return EXIT_RE.test(String(text ?? ''));
}

/** Persistent chat → agent map (a small JSON file in the gateway's data volume). */
export function createAgentRouteStore(dataDir, max = 5000) {
  const file = join(dataDir, 'whatsapp-agent-routes.json');
  const routes = new Map();
  try {
    if (existsSync(file)) {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      for (const [chatId, r] of Object.entries(saved || {})) {
        if (r && typeof r.agent_id === 'string' && typeof r.name === 'string') routes.set(chatId, r);
      }
    }
  } catch {
    // A corrupt file only forgets which chat talked to which agent.
  }

  function save() {
    try {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(routes)), { mode: 0o600 });
      renameSync(tmp, file);
    } catch {
      // Not fatal: routes still work until the gateway restarts.
    }
  }

  return {
    get: (chatId) => routes.get(chatId) || null,
    has: (chatId) => routes.has(chatId),
    set(chatId, route) {
      routes.delete(chatId);
      routes.set(chatId, { agent_id: route.agent_id, name: route.name, at: Date.now() });
      while (routes.size > max) routes.delete(routes.keys().next().value);
      save();
    },
    delete(chatId) {
      if (routes.delete(chatId)) save();
    },
    clear() {
      routes.clear();
      save();
    },
  };
}
