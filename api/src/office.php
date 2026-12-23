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
/** Seconds between two activity reads of an agent that has been quiet for a few reads. */
const OFFICE_IDLE_POLL = 30;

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
    // Adaptive polling (each read starts a process in the agent's container): every 2 s while the
    // agent is busy or was just written to, backing off to every OFFICE_IDLE_POLL s when it is quiet.
    static $nextPoll = [];
    static $quiet = [];
    $now = microtime(true);
    $hot = array_flip(array_column(q(
        "SELECT DISTINCT agent_id FROM events WHERE agent_id IS NOT NULL AND timestamp > now() - interval '90 seconds'"
    ), 'agent_id'));
    $added = 0;
    $rows = q("SELECT a.id, a.tenant_id, COALESCE(c.cursor, '0') AS cursor FROM agents a
               LEFT JOIN agent_activity_cursor c ON c.agent_id = a.id
               WHERE a.state IN ('active', 'unhealthy')");
    foreach ($rows as $a) {
        $id = $a['id'];
        if (!isset($hot[$id]) && ($nextPoll[$id] ?? 0) > $now) {
            continue;
        }
        $nextPoll[$id] = $now + 10; // retried in 10 s if the read fails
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
            $text = (string)($e['text'] ?? '');
            if (($e['kind'] ?? '') === 'task.started' && str_starts_with(ltrim($text), '[memory-review]')) {
                // The platform asking the agent what it learned: marked, and shown as such in the office.
                $meta['memory_review'] = true;
                $text = 'Reviewing its recent conversations to share what it learned with its circle';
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
                redact($text),
                json_encode($meta)
            );
            $added += count($done);
        }
        $quiet[$id] = !empty($res['events']) ? 0 : ($quiet[$id] ?? 0) + 1;
        $nextPoll[$id] = $now + ($quiet[$id] < 3 ? 2 : OFFICE_IDLE_POLL);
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
function office_snapshot(string $tenant, int $after, ?array $viewer = null): array
{
    $now = time();
    // Employees see only their own agents (and their activity); managers the whole company.
    [$ownSql, $ownArgs] = $viewer !== null ? agent_owner_filter($viewer, 'a.') : ['', []];
    $agents = q(
        "SELECT a.*, c.live, extract(epoch from c.checked_at)::bigint AS checked_at, c.error AS live_error
         FROM agents a LEFT JOIN agent_activity_cursor c ON c.agent_id = a.id
         WHERE a.tenant_id=? AND a.state <> 'deleted'$ownSql ORDER BY a.created_at",
        $tenant,
        ...$ownArgs
    );
    $visible = array_flip(array_column($agents, 'id'));
    $latest = function (string $where) use ($tenant): array {
        $rows = q(
            "SELECT DISTINCT ON (agent_id) id, agent_id, kind, text, meta, ts, extract(epoch from ts)::bigint AS ts_unix
             FROM agent_activity WHERE tenant_id=? $where ORDER BY agent_id, ts DESC, id DESC",
            $tenant
        );
        return array_column($rows, null, 'agent_id');
    };
    // The memory review Hermes runs on its own after a reply is background work: it never ends with
    // a reply, so it must not turn the agent back to "thinking" (it stays in the feed).
    $notReview = "AND COALESCE(meta->>'memory_review', '') <> 'true'";
    $last = $latest($notReview);
    $lastTask = $latest("AND kind='task.started' $notReview");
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
            'office_room' => $a['office_room'] ?? null,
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
        ? array_map('office_event_out', array_values(array_filter(
            q('SELECT * FROM agent_activity WHERE tenant_id=? AND id > ? ORDER BY id LIMIT 300', $tenant, $after),
            fn($e) => isset($visible[$e['agent_id']])
        )))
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

// ---------------------------------------------------------------- Agent Father's office
/** Cursor key for Agent Father's transcript in agent_activity_cursor (it is not an agent row). */
const OFFICE_AF_CURSOR = '00000000-0000-4000-8000-00000000af00';

/**
 * Reads new events from each account's Agent Father container and files each one under that account
 * (matched by Hermes session id; events of unknown sessions are dropped). The owner's account keeps the
 * original container, cursor and event keys; other accounts' keys are prefixed with the account id.
 * Adaptive polling avoids spawning a Python process inside an idle Agent Father container every few seconds.
 */
function office_ingest_agentfather(bool $force = false): int
{
    static $nextPoll = [];
    static $quiet = [];
    $now = microtime(true);
    $chats = q('SELECT id, tenant_id, hermes_session_id, active_turn_id, updated_at FROM agentfather_chats');
    $byTenant = [];
    $hotTenants = [];
    foreach ($chats as $c) {
        $tid = $c['tenant_id'];
        $byTenant[$tid][$c['hermes_session_id']] = $c;
        $updated = isset($c['updated_at']) ? strtotime((string)$c['updated_at']) : 0;
        if (!empty($c['active_turn_id']) || ($updated !== false && $updated > time() - 90)) {
            $hotTenants[$tid] = true;
        }
    }
    $added = 0;
    foreach ($byTenant as $tenant => $bySession) {
        $scope = key_scope_for((string)$tenant);
        $key = $scope === '' ? OFFICE_AF_CURSOR : $scope;
        if (!$force && !isset($hotTenants[$tenant]) && ($nextPoll[$key] ?? 0) > $now) {
            continue;
        }
        $n = office_ingest_agentfather_scope($scope, $bySession);
        $added += $n;
        $quiet[$key] = $n > 0 ? 0 : ($quiet[$key] ?? 0) + 1;
        $nextPoll[$key] = $now + (isset($hotTenants[$tenant]) || $quiet[$key] < 3 ? 3 : OFFICE_IDLE_POLL);
    }
    return $added;
}

/** @param array<string, array> $bySession this account's conversations, by Hermes session id */
function office_ingest_agentfather_scope(string $scope, array $bySession): int
{
    $cursorKey = $scope === '' ? OFFICE_AF_CURSOR : $scope;
    $cursor = q1('SELECT cursor FROM agent_activity_cursor WHERE agent_id=?', $cursorKey)['cursor'] ?? '0';
    try {
        $res = broker('GET', '/agentfather/activity', null, ['after' => $cursor, 'scope' => $scope], 30);
    } catch (StepError $e) {
        q(
            "INSERT INTO agent_activity_cursor(agent_id, live, checked_at, error) VALUES (?, false, now(), ?)
             ON CONFLICT (agent_id) DO UPDATE SET live=false, checked_at=now(), error=EXCLUDED.error",
            $cursorKey,
            mb_substr($e->getMessage(), 0, 300)
        );
        return 0;
    }
    $added = 0;
    foreach ($res['events'] ?? [] as $e) {
        $meta = is_array($e['meta'] ?? null) ? $e['meta'] : [];
        $chat = $bySession[(string)($meta['session'] ?? '')] ?? null;
        if ($chat === null) {
            continue;
        }
        unset($meta['session']);
        if (isset($meta['args'])) {
            $meta['args'] = redact((string)$meta['args']);
        }
        $added += count(q(
            'INSERT INTO agentfather_activity(tenant_id, chat_id, source_key, ts, kind, text, meta)
             VALUES (?, ?, ?, to_timestamp(? / 1000.0), ?, ?, ?::jsonb) ON CONFLICT (source_key) DO NOTHING RETURNING id',
            $chat['tenant_id'],
            $chat['id'],
            ($scope === '' ? '' : "$scope:") . (string)$e['key'],
            (int)$e['ts'],
            (string)$e['kind'],
            redact((string)($e['text'] ?? '')),
            json_encode($meta)
        ));
    }
    q(
        "INSERT INTO agent_activity_cursor(agent_id, cursor, live, checked_at, error) VALUES (?, ?, true, now(), NULL)
         ON CONFLICT (agent_id) DO UPDATE SET cursor=EXCLUDED.cursor, live=true, checked_at=now(), error=NULL",
        $cursorKey,
        (string)($res['cursor'] ?? $cursor)
    );
    return $added;
}

/** Agent Father's tool names are long MCP ids ("mcp__agent_factory__propose_create_agent"): keep the action. */
function office_af_tool(?string $tool): string
{
    $t = (string)preg_replace('/^mcp__[a-z0-9_]+?__/', '', (string)$tool);
    return str_replace('_', ' ', $t ?: 'a tool');
}

function office_af_event_out(array $e): array
{
    $meta = is_array($e['meta']) ? $e['meta'] : (json_decode((string)$e['meta'], true) ?: []);
    return [
        'id' => (int)$e['id'],
        'agent_id' => 'agent-father',
        'ts' => (new DateTimeImmutable($e['ts']))->format('Y-m-d\TH:i:s.vP'),
        'kind' => $e['kind'],
        'text' => (string)$e['text'],
        'tool' => isset($meta['tool']) ? office_af_tool($meta['tool']) : null,
        'error' => (bool)($meta['error'] ?? false),
        'reasoning' => (bool)($meta['reasoning'] ?? false),
    ];
}

/**
 * Agent Father as seen by one account: its status from real signals only — a turn in progress,
 * a question or proposals waiting for the owner, a proposal just applied, its container state.
 */
function office_agentfather(array $u, int $after): array
{
    $now = time();
    $chat = q1(
        "SELECT *, (active_turn_id IS NOT NULL AND active_turn_expires_at > now()) AS busy
         FROM agentfather_chats WHERE tenant_id=? AND user_id=? ORDER BY updated_at DESC LIMIT 1",
        $u['tenant_id'],
        $u['id']
    );
    $pending = q(
        "SELECT id, action_type, title, created_at FROM agentfather_proposals
         WHERE tenant_id=? AND user_id=? AND status='pending' ORDER BY created_at DESC LIMIT 10",
        $u['tenant_id'],
        $u['id']
    );
    $applied = q1(
        "SELECT title, extract(epoch from applied_at)::bigint AS at, applied_at FROM agentfather_proposals
         WHERE tenant_id=? AND user_id=? AND status='applied' ORDER BY applied_at DESC LIMIT 1",
        $u['tenant_id'],
        $u['id']
    );
    $cur = q1('SELECT live, extract(epoch from checked_at)::bigint AS checked_at, error FROM agent_activity_cursor WHERE agent_id=?', OFFICE_AF_CURSOR);
    $live = $cur !== null && in_array($cur['live'], [true, 't', 'true', 1, '1'], true) && $now - (int)$cur['checked_at'] <= OFFICE_LIVE_MAX_AGE;
    [$afSql, $afArgs] = office_af_filter($u);
    $last = q1("SELECT * FROM agentfather_activity WHERE tenant_id=?$afSql ORDER BY ts DESC, id DESC LIMIT 1", $u['tenant_id'], ...$afArgs);
    $msgs = $chat ? (is_string($chat['messages']) ? json_decode($chat['messages'], true) : $chat['messages']) : [];
    $msgs = is_array($msgs) ? $msgs : [];
    $lastUser = null;
    $lastReply = null;
    foreach ($msgs as $m) {
        if (($m['role'] ?? '') === 'user') {
            $lastUser = (string)($m['content'] ?? '');
        } elseif (($m['role'] ?? '') === 'assistant') {
            $lastReply = (string)($m['content'] ?? '');
        }
    }
    $busy = $chat !== null && in_array($chat['busy'], [true, 't', 'true', 1, '1'], true);
    $question = $chat && $chat['pending_question'] !== null
        ? (is_string($chat['pending_question']) ? json_decode($chat['pending_question'], true) : $chat['pending_question'])
        : null;
    $lastMeta = $last ? (is_array($last['meta']) ? $last['meta'] : (json_decode((string)$last['meta'], true) ?: [])) : [];
    [$status, $detail] = match (true) {
        $busy && $last !== null && $last['kind'] === 'agent.action_started' => ['working', 'Using ' . office_af_tool($lastMeta['tool'] ?? null)],
        $busy => ['thinking', 'Answering you'],
        is_array($question) => ['waiting', 'Waiting for your answer'],
        count($pending) > 0 => ['waiting', 'Waiting for your confirmation'],
        $applied !== null && $now - (int)$applied['at'] < OFFICE_COMPLETED_HOLD => ['completed', 'Applied: ' . $applied['title']],
        $chat === null => ['waiting', 'Ready to help'],
        default => ['waiting', 'Ready'],
    };
    $events = $after > 0
        ? array_map('office_af_event_out', q("SELECT * FROM agentfather_activity WHERE tenant_id=? AND id > ?$afSql ORDER BY id LIMIT 200", $u['tenant_id'], $after, ...$afArgs))
        : [];
    $maxId = (int)(q1('SELECT COALESCE(max(id), 0) AS m FROM agentfather_activity WHERE tenant_id=?', $u['tenant_id'])['m'] ?? 0);
    return [
        'status' => $status,
        'status_detail' => $detail,
        'live' => $live,
        'live_reason' => $live ? null : ($cur === null ? 'Starts with your first message' : 'Its container is stopped; it starts on your next message'),
        'chat_id' => $chat['id'] ?? null,
        'current_task' => $busy && $lastUser !== null ? $lastUser : null,
        'question' => is_array($question) ? (string)($question['question'] ?? $question['text'] ?? '') : null,
        'pending' => array_map(fn($p) => ['id' => $p['id'], 'action' => $p['action_type'], 'title' => $p['title']], $pending),
        'last_applied' => $applied ? ['title' => $applied['title'], 'ts' => (new DateTimeImmutable($applied['applied_at']))->format(DATE_ATOM)] : null,
        'last_user' => $lastUser,
        'last_reply' => $lastReply,
        'events' => $events,
        'cursor' => max($after, $maxId),
    ];
}

/** Employees only see Agent Father's activity in their own conversations; managers the company's. */
function office_af_filter(?array $u): array
{
    return $u !== null && !is_manager($u)
        ? [' AND chat_id IN (SELECT id FROM agentfather_chats WHERE tenant_id=? AND user_id=?)', [$u['tenant_id'], $u['id']]]
        : ['', []];
}

/** Agent Father's recent activity for one account (oldest first). */
function office_agentfather_history(string $tenant, int $limit = 120, ?array $viewer = null): array
{
    [$afSql, $afArgs] = office_af_filter($viewer);
    $rows = q("SELECT * FROM agentfather_activity WHERE tenant_id=?$afSql ORDER BY ts DESC, id DESC LIMIT ?", $tenant, ...[...$afArgs, $limit]);
    return array_map('office_af_event_out', array_reverse($rows));
}
