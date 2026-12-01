<?php
declare(strict_types=1);
/*
 * 3D office: real-time activity of each agent.
 *
 * The worker pulls new events from every running agent (the broker reads the runtime's own
 * transcript, read-only) and stores them in agent_activity. The office page polls
 * GET /api/office?after=<last event id>. Nothing here is synthesized: an agent's status is
 * derived only from its platform state and the events it really produced.
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/agentfather.php'; // redact()
require_once __DIR__ . '/security.php';  // api_fail()

/** An in-progress turn older than this is considered abandoned (no reply ever came). */
const OFFICE_TURN_TIMEOUT = 600;
/** How long "Completed" stays on before the agent goes back to "Waiting". */
const OFFICE_COMPLETED_HOLD = 45;
/** Live data older than this means the activity feed is not reaching us. */
const OFFICE_LIVE_MAX_AGE = 30;

/** Tools that browse or search the web are shown as "Searching" (with their real query/URL). */
function office_is_search_tool(?string $tool): bool
{
    return $tool !== null && (bool)preg_match('/search|brows|web|fetch|navigat|google|url/i', $tool);
}

/** Query or URL a search/browse tool was really called with (from its arguments), if any. */
function office_search_target(array $meta): array
{
    $args = json_decode((string)($meta['args'] ?? ''), true);
    if (!is_array($args)) {
        return ['query' => null, 'url' => null];
    }
    $pick = function (array $keys) use ($args): ?string {
        foreach ($keys as $k) {
            if (is_string($args[$k] ?? null) && $args[$k] !== '') {
                return mb_substr($args[$k], 0, 300);
            }
        }
        return null;
    };
    return ['query' => $pick(['query', 'q', 'search', 'search_query', 'term']), 'url' => $pick(['url', 'href', 'link'])];
}

/** Pulls new events from every running agent into agent_activity (called by the worker). */
function office_ingest(): int
{
    $added = 0;
    $rows = q("SELECT a.id, a.tenant_id, COALESCE(c.cursor, '0') AS cursor FROM agents a
               LEFT JOIN agent_activity_cursor c ON c.agent_id = a.id
               WHERE a.state IN ('active', 'unhealthy')");
    foreach ($rows as $a) {
        try {
            $res = broker('GET', "/agents/{$a['id']}/activity", null, ['after' => $a['cursor']], 30);
        } catch (StepError $e) {
            q(
                "INSERT INTO agent_activity_cursor(agent_id, live, checked_at, error) VALUES (?, false, now(), ?)
                 ON CONFLICT (agent_id) DO UPDATE SET live=false, checked_at=now(), error=EXCLUDED.error",
                $a['id'],
                mb_substr($e->getMessage(), 0, 300)
            );
            continue;
        }
        foreach ($res['events'] ?? [] as $e) {
            $meta = is_array($e['meta'] ?? null) ? $e['meta'] : [];
            if (isset($meta['args'])) {
                $meta['args'] = redact((string)$meta['args']);
            }
            $done = q(
                'INSERT INTO agent_activity(tenant_id, agent_id, source_key, ts, kind, text, meta)
                 VALUES (?, ?, ?, to_timestamp(? / 1000.0), ?, ?, ?::jsonb)
                 ON CONFLICT (agent_id, source_key) DO NOTHING RETURNING id',
                $a['tenant_id'],
                $a['id'],
                (string)$e['key'],
                (int)$e['ts'],
                (string)$e['kind'],
                redact((string)($e['text'] ?? '')),
                json_encode($meta)
            );
            $added += count($done);
        }
        q(
            "INSERT INTO agent_activity_cursor(agent_id, cursor, live, checked_at, error) VALUES (?, ?, true, now(), NULL)
             ON CONFLICT (agent_id) DO UPDATE SET cursor=EXCLUDED.cursor, live=true, checked_at=now(), error=NULL",
            $a['id'],
            (string)($res['cursor'] ?? $a['cursor'])
        );
    }
    return $added;
}

/**
 * Office status of one agent, from its platform state and its latest REAL event.
 * @param array|null $last latest activity row (kind, ts as unix seconds, meta) or null
 * @return array{status: string, detail: string}
 */
function office_status(string $state, ?array $last, bool $live, int $now): array
{
    $platform = match ($state) {
        'inactive' => ['paused', 'Switched off'],
        'starting' => ['starting', 'Starting its container'],
        'stopping' => ['stopping', 'Stopping'],
        'failed', 'delete_failed' => ['failed', 'The agent is not running'],
        'unhealthy' => ['unavailable', 'Health check failing'],
        default => null,
    };
    if ($platform !== null) {
        return ['status' => $platform[0], 'detail' => $platform[1]];
    }
    if (!$live) {
        return ['status' => 'unavailable', 'detail' => 'Live activity unavailable'];
    }
    if ($last === null) {
        return ['status' => 'waiting', 'detail' => 'Waiting for messages'];
    }
    $age = $now - (int)$last['ts'];
    $meta = is_array($last['meta']) ? $last['meta'] : (json_decode((string)$last['meta'], true) ?: []);
    $inProgress = $age < OFFICE_TURN_TIMEOUT;
    return match (true) {
        $last['kind'] === 'agent.completed' && $age < OFFICE_COMPLETED_HOLD => ['status' => 'completed', 'detail' => 'Replied'],
        $last['kind'] === 'agent.failed' && $inProgress => ['status' => 'failed', 'detail' => 'Last turn failed'],
        $last['kind'] === 'task.started' && $inProgress => ['status' => 'thinking', 'detail' => 'Reading a new message'],
        $last['kind'] === 'agent.thinking' && $inProgress => ['status' => 'thinking', 'detail' => !empty($meta['reasoning']) ? 'Reasoning' : 'Waiting for the model'],
        $last['kind'] === 'agent.action_started' && $inProgress => office_is_search_tool($meta['tool'] ?? null)
            ? ['status' => 'searching', 'detail' => 'Using ' . ($meta['tool'] ?? 'a web tool')]
            : ['status' => 'working', 'detail' => 'Using ' . ($meta['tool'] ?? 'a tool')],
        $last['kind'] === 'agent.action_completed' && $inProgress => ['status' => 'working', 'detail' => 'Reading the result of ' . ($meta['tool'] ?? 'a tool')],
        default => ['status' => 'waiting', 'detail' => 'Waiting for messages'],
    };
}

function office_event_out(array $e): array
{
    $meta = is_array($e['meta']) ? $e['meta'] : (json_decode((string)$e['meta'], true) ?: []);
    $out = [
        'id' => (int)$e['id'],
        'agent_id' => $e['agent_id'],
        'ts' => (new DateTimeImmutable($e['ts']))->format('Y-m-d\TH:i:s.vP'),
        'kind' => $e['kind'],
        'text' => (string)$e['text'],
        'tool' => $meta['tool'] ?? null,
        'error' => (bool)($meta['error'] ?? false),
        'reasoning' => (bool)($meta['reasoning'] ?? false),
    ];
    if (in_array($e['kind'], ['agent.action_started', 'agent.action_completed'], true) && office_is_search_tool($meta['tool'] ?? null)) {
        $out['search'] = office_search_target($meta);
    }
    if (isset($meta['args'])) {
        $out['args'] = (string)$meta['args'];
    }
    if (isset($meta['progress']) && is_numeric($meta['progress'])) {
        $out['progress'] = max(0, min(100, (int)$meta['progress']));
    }
    return $out;
}

/**
 * Everything the office page needs in one poll: the tenant's agents with their derived status,
 * and the events added since $after (by id). Tenant-scoped: other users' agents never appear.
 */
function office_snapshot(string $tenant, int $after): array
{
    $now = time();
    $agents = q(
        "SELECT a.*, c.live, extract(epoch from c.checked_at)::bigint AS checked_at, c.error AS live_error
         FROM agents a LEFT JOIN agent_activity_cursor c ON c.agent_id = a.id
         WHERE a.tenant_id=? AND a.state <> 'deleted' ORDER BY a.created_at",
        $tenant
    );
    $latest = function (string $where) use ($tenant): array {
        $rows = q(
            "SELECT DISTINCT ON (agent_id) id, agent_id, kind, text, meta, ts, extract(epoch from ts)::bigint AS ts_unix
             FROM agent_activity WHERE tenant_id=? $where ORDER BY agent_id, ts DESC, id DESC",
            $tenant
        );
        return array_column($rows, null, 'agent_id');
    };
    $last = $latest('');
    $lastTask = $latest("AND kind='task.started'");
    $lastDone = $latest("AND kind='agent.completed'");
    $lastSearch = $latest("AND kind IN ('agent.action_started','agent.action_completed') AND meta->>'tool' ~* 'search|brows|web|fetch|navigat|google|url'");
    // A message sent from the office and not answered yet: the agent is answering it right now
    // (known immediately, before its transcript is read).
    $inFlight = [];
    foreach (q(
        "SELECT DISTINCT ON (agent_id) agent_id, state, extract(epoch from timestamp)::bigint AS ts FROM events
         WHERE tenant_id=? AND type='office_message' AND timestamp > now() - interval '3 minutes' ORDER BY agent_id, id DESC",
        $tenant
    ) as $r) {
        if ($r['state'] === 'requested' && $now - (int)$r['ts'] < 170) {
            $inFlight[$r['agent_id']] = true;
        }
    }
    $counts = array_column(
        q("SELECT agent_id, count(*) AS n FROM agent_activity WHERE tenant_id=? AND kind='agent.completed' GROUP BY agent_id", $tenant),
        'n',
        'agent_id'
    );

    $out = [];
    foreach ($agents as $a) {
        $id = $a['id'];
        $running = in_array($a['state'], ['active', 'unhealthy'], true);
        $live = $running && in_array($a['live'], [true, 't', 'true', 1, '1'], true) && $a['checked_at'] !== null && $now - (int)$a['checked_at'] <= OFFICE_LIVE_MAX_AGE;
        $l = isset($last[$id]) ? ['kind' => $last[$id]['kind'], 'ts' => (int)$last[$id]['ts_unix'], 'meta' => $last[$id]['meta']] : null;
        $st = office_status($a['state'], $l, $live, $now);
        if (isset($inFlight[$id]) && in_array($st['status'], ['waiting', 'completed', 'unavailable'], true) && $running) {
            $st = ['status' => 'thinking', 'detail' => 'Answering your message'];
        }
        $task = $lastTask[$id] ?? null;
        $done = $lastDone[$id] ?? null;
        $taskOpen = $task !== null && $now - (int)$task['ts_unix'] < OFFICE_TURN_TIMEOUT
            && in_array($st['status'], ['thinking', 'working', 'searching', 'failed'], true);
        $lastCompleted = null;
        if ($done !== null) {
            $asked = q1(
                "SELECT text FROM agent_activity WHERE agent_id=? AND kind='task.started' AND ts <= ? ORDER BY ts DESC, id DESC LIMIT 1",
                $id,
                $done['ts']
            );
            $lastCompleted = ['task' => $asked['text'] ?? null, 'reply' => (string)$done['text'], 'ts' => office_event_out($done)['ts']];
        }
        $progress = isset($last[$id]) ? (office_event_out($last[$id])['progress'] ?? null) : null;
        $out[] = [
            'id' => $id,
            'name' => $a['name'],
            'job' => $a['job'],
            'runtime' => $a['runtime'],
            'model' => $a['model'],
            'channel_account' => $a['channel_account'],
            'state' => $a['state'],
            'state_reason' => $a['state_reason'],
            'status' => $st['status'],
            'status_detail' => $st['detail'],
            'live' => $live,
            'live_reason' => $live ? null : match (true) {
                !$running => 'The agent is not running',
                $a['live'] === null => 'Waiting for the first activity read',
                default => 'Cannot read its activity right now',
            },
            'current_task' => $taskOpen ? ['text' => (string)$task['text'], 'ts' => office_event_out($task)['ts']] : null,
            'current_action' => isset($last[$id]) ? office_event_out($last[$id]) : null,
            'last_completed' => $lastCompleted,
            'last_search' => isset($lastSearch[$id]) ? office_event_out($lastSearch[$id]) : null,
            'completed_count' => (int)($counts[$id] ?? 0),
            'progress' => $progress,
        ];
    }

    $events = $after > 0
        ? array_map('office_event_out', q('SELECT * FROM agent_activity WHERE tenant_id=? AND id > ? ORDER BY id LIMIT 300', $tenant, $after))
        : [];
    $maxId = (int)(q1('SELECT COALESCE(max(id), 0) AS m FROM agent_activity WHERE tenant_id=?', $tenant)['m'] ?? 0);
    return [
        'server_time' => gmdate('Y-m-d\TH:i:s\Z', $now),
        'agents' => $out,
        'events' => $events,
        'cursor' => max($after, $maxId),
        'stats' => [
            'agents' => count($out),
            'active' => count(array_filter($out, fn($x) => $x['state'] === 'active')),
            'completed_tasks' => array_sum(array_map('intval', $counts)),
        ],
    ];
}

/** Recent history of one agent (oldest first), for its live panel. */
function office_history(string $agentId, int $limit = 120): array
{
    $rows = q('SELECT * FROM agent_activity WHERE agent_id=? ORDER BY ts DESC, id DESC LIMIT ?', $agentId, $limit);
    return array_map('office_event_out', array_reverse($rows));
}

/** Messages a tenant may send from the office per minute (each one is a real model call). */
const OFFICE_MESSAGES_PER_MINUTE = 30;

/**
 * Sends a message typed in the office to one of the tenant's agents and returns its real reply.
 * The exchange also lands in the agent's own transcript, so the office shows it like any other turn.
 */
function office_message(array $agent, string $text, string $session = 'office'): array
{
    $text = trim($text);
    // Meetings relay what the other agents said, so their messages may be longer than a typed one.
    $max = $session === 'office' ? 2000 : 8000;
    if ($text === '' || mb_strlen($text) > $max) {
        api_fail(422, "Write a message (up to $max characters).");
    }
    if (!preg_match('/^(office|meet-[a-z0-9]{4,30})$/', $session)) {
        api_fail(422, 'Invalid conversation');
    }
    if (str_starts_with($text, '/')) {
        api_fail(422, 'Messages starting with "/" are runtime commands and are not sent to agents.');
    }
    if (!in_array($agent['state'], ['active', 'unhealthy'], true)) {
        api_fail(409, "{$agent['name']} is not running, so it cannot answer. Switch it on first.");
    }
    $recent = q1(
        "SELECT count(*) AS n FROM events WHERE tenant_id=? AND type='office_message' AND timestamp > now() - interval '1 minute'",
        $agent['tenant_id']
    );
    if ((int)($recent['n'] ?? 0) >= OFFICE_MESSAGES_PER_MINUTE) {
        api_fail(429, 'Too many messages in a minute. Wait a moment.');
    }
    event($agent['tenant_id'], $agent['id'], 'office_message', 'requested');
    try {
        $reply = broker('POST', "/agents/{$agent['id']}/message", ['text' => $text, 'session' => $session], [], 170)['reply'] ?? '';
    } catch (StepError $e) {
        event($agent['tenant_id'], $agent['id'], 'office_message', 'failed', $e->getMessage());
        api_fail($e->getCode() === 409 ? 409 : 502, $e->getCode() === 409 ? "{$agent['name']} is not running." : "{$agent['name']} could not answer right now.");
    }
    event($agent['tenant_id'], $agent['id'], 'office_message', 'completed');
    return ['agent_id' => $agent['id'], 'reply' => redact((string)$reply)];
}
