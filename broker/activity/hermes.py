# Runs INSIDE a Hermes agent container (python3 -I -c), read-only.
# Turns the runtime's own SQLite message log into normalized activity events.
# argv[1] = cursor (last message id seen, exclusive).
# Prints {"cursor": <id>, "events": [...]}. Never writes anything.
import json
import sqlite3
import sys

DB = "file:/opt/data/state.db?mode=ro"
LIMIT = 300


def clip(s, n=600):
    s = s if isinstance(s, str) else ""
    return s[:n] + "…" if len(s) > n else s


def text_of(content):
    if isinstance(content, str):
        try:
            parsed = json.loads(content)
        except ValueError:
            return content
        content = parsed
    if isinstance(content, list):
        return "\n".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
    return content if isinstance(content, str) else ""


after = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 0
try:
    db = sqlite3.connect(DB, uri=True)
    cols = {r[1] for r in db.execute("PRAGMA table_info(messages)")}
except sqlite3.Error:
    print(json.dumps({"cursor": after, "events": [], "note": "no transcript yet"}))
    sys.exit(0)

reasoning = "reasoning" if "reasoning" in cols else "NULL"
rows = db.execute(
    f"SELECT id, role, content, tool_calls, tool_name, timestamp, finish_reason, {reasoning}, session_id "
    f"FROM messages WHERE id > ? ORDER BY id LIMIT {LIMIT}",
    (after,),
).fetchall()

events = []
cursor = after
for mid, role, content, tool_calls, tool_name, ts, finish, reason, session in rows:
    cursor = max(cursor, mid)
    first = len(events)
    ts_ms = int(float(ts) * 1000) if ts else 0
    key = f"m:{mid}"
    if role == "user":
        events.append({"key": key, "ts": ts_ms, "kind": "task.started", "text": clip(text_of(content), 1000), "meta": {}})
    elif role == "assistant":
        if reason:
            events.append({"key": key + ":r", "ts": ts_ms, "kind": "agent.thinking", "text": clip(str(reason), 400), "meta": {"reasoning": True}})
        calls = []
        if tool_calls:
            try:
                calls = json.loads(tool_calls) or []
            except ValueError:
                calls = []
        for i, call in enumerate(calls if isinstance(calls, list) else []):
            fn = (call or {}).get("function") or {}
            name = fn.get("name") or (call or {}).get("name") or "tool"
            events.append({"key": f"{key}:t{i}", "ts": ts_ms, "kind": "agent.action_started", "text": clip(name, 80),
                           "meta": {"tool": name, "args": clip(str(fn.get("arguments", "")), 500)}})
        if finish in ("error", "aborted"):
            events.append({"key": key + ":err", "ts": ts_ms, "kind": "agent.failed", "text": clip(text_of(content) or f"Stopped: {finish}", 500), "meta": {}})
        elif not calls:
            reply = text_of(content)
            if reply:
                events.append({"key": key, "ts": ts_ms, "kind": "agent.completed", "text": clip(reply, 2000), "meta": {}})
    elif role == "tool":
        events.append({"key": key, "ts": ts_ms, "kind": "agent.action_completed", "text": clip(text_of(content), 1500),
                       "meta": {"tool": tool_name, "error": False}})
    # Which conversation each event belongs to (the Agent Father container serves several accounts).
    for e in events[first:]:
        e["meta"]["session"] = session

print(json.dumps({"cursor": cursor, "events": events}))
