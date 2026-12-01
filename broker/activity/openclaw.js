// Runs INSIDE an OpenClaw agent container (node -e), read-only.
// Turns the runtime's own SQLite transcript + run trace into normalized activity events.
// argv[1] = cursor (created_at in ms, inclusive; the API de-duplicates by key).
// Prints {"cursor": <ms>, "events": [...]}. Never writes anything.
const {DatabaseSync} = require('node:sqlite');

const DB = '/home/node/.openclaw/agents/main/agent/openclaw-agent.sqlite';
const after = Number(process.argv[1] || 0) || 0;
const LIMIT = 300;
const clip = (s, n = 600) => (typeof s === 'string' ? (s.length > n ? s.slice(0, n) + '…' : s) : '');
const textOf = (content) => typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter((p) => p && p.type === 'text').map((p) => p.text || '').join('\n') : '';

let db;
try {
  db = new DatabaseSync(DB, {readOnly: true});
} catch {
  process.stdout.write(JSON.stringify({cursor: after, events: [], note: 'no transcript yet'}));
  process.exit(0);
}

const rows = db.prepare(
  `SELECT 't' AS src, session_id AS sid, seq, created_at AS ts, event_json AS j FROM transcript_events
     WHERE created_at >= ? AND event_json IS NOT NULL AND message_role IN ('user', 'assistant', 'toolResult')
   UNION ALL
   SELECT 'r', session_id, seq, created_at, event_json FROM trajectory_runtime_events
     WHERE created_at >= ? AND event_json IS NOT NULL
       AND (event_json LIKE '%"type":"prompt.submitted"%' OR event_json LIKE '%"type":"model.completed"%')
   ORDER BY ts, src, seq LIMIT ${LIMIT}`,
).all(after, after);

const events = [];
let cursor = after;
for (const r of rows) {
  cursor = Math.max(cursor, Number(r.ts));
  let e;
  try {
    e = JSON.parse(r.j);
  } catch {
    continue;
  }
  const key = `${r.src}:${r.sid}:${r.seq}`;
  const ts = Number(r.ts);
  if (r.src === 'r') {
    if (e.type === 'prompt.submitted') {
      events.push({key, ts, kind: 'agent.thinking', text: 'Sent the conversation to the model', meta: {model: e.modelId || null}});
    } else if (e.type === 'model.completed') {
      const d = e.data || {};
      const why = d.aborted ? 'aborted' : d.timedOut ? 'timed out' : d.promptErrorSource ? `error (${d.promptErrorSource})` : null;
      if (why) events.push({key, ts, kind: 'agent.failed', text: `Model call ${why}`, meta: {}});
    }
    continue;
  }
  const m = e.message || {};
  if (m.role === 'user') {
    events.push({key, ts, kind: 'task.started', text: clip(textOf(m.content), 1000), meta: {}});
  } else if (m.role === 'assistant') {
    const parts = Array.isArray(m.content) ? m.content : [{type: 'text', text: textOf(m.content)}];
    parts.forEach((p, i) => {
      if (!p) return;
      if (p.type === 'thinking' && p.thinking) {
        events.push({key: `${key}:${i}`, ts, kind: 'agent.thinking', text: clip(p.thinking, 400), meta: {reasoning: true}});
      } else if (p.type === 'toolCall') {
        events.push({key: `${key}:${i}`, ts, kind: 'agent.action_started', text: clip(p.name || 'tool', 80),
          meta: {tool: p.name || null, args: clip(JSON.stringify(p.arguments ?? {}), 500)}});
      }
    });
    if (m.stopReason === 'error' || m.stopReason === 'aborted' || m.errorMessage) {
      events.push({key: `${key}:err`, ts, kind: 'agent.failed', text: clip(m.errorMessage || `Stopped: ${m.stopReason}`, 500), meta: {}});
    } else if (m.stopReason !== 'toolUse') {
      const reply = textOf(m.content);
      if (reply) events.push({key: `${key}:reply`, ts, kind: 'agent.completed', text: clip(reply, 2000), meta: {}});
    }
  } else if (m.role === 'toolResult') {
    events.push({key, ts, kind: 'agent.action_completed', text: clip(textOf(m.content), 1500),
      meta: {tool: m.toolName || null, error: !!m.isError}});
  }
}
process.stdout.write(JSON.stringify({cursor, events}));
