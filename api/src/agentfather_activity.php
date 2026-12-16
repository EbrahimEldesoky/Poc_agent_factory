<?php
declare(strict_types=1);
/* Read-only Agent Father activity for the workspace's thinking/status indicator. */
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/agentfather.php';
require_once __DIR__ . '/security.php';

const AF_ACTIVITY_CURSOR = '00000000-0000-4000-8000-00000000af00';
const AF_ACTIVITY_LIVE_MAX_AGE = 30;
const AF_ACTIVITY_COMPLETED_HOLD = 45;

// Cursor key for Agent Father's transcript in agent_activity_cursor (it is not an agent row).
/**
 * Reads new events from each account's Agent Father container and files each one under that account
 * (matched by Hermes session id; events of unknown sessions are dropped). The owner's account keeps the
 * original container, cursor and event keys; other accounts' keys are prefixed with the account id.
 */
function agentfather_activity_ingest(): int
{
    $chats = q('SELECT id, tenant_id, hermes_session_id FROM agentfather_chats');
    $byTenant = [];
    foreach ($chats as $c) {
        $byTenant[$c['tenant_id']][$c['hermes_session_id']] = $c;
    }
    $added = 0;
    foreach ($byTenant as $tenant => $bySession) {
        $scope = key_scope_for((string)$tenant);
        $added += agentfather_activity_ingest_scope($scope, $bySession);
    }
    return $added;
}

/** @param array<string, array> $bySession this account's conversations, by Hermes session id */
function agentfather_activity_ingest_scope(string $scope, array $bySession): int
{
    $cursorKey = $scope === '' ? AF_ACTIVITY_CURSOR : $scope;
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
function agentfather_activity_tool(?string $tool): string
{
    $t = (string)preg_replace('/^mcp__[a-z0-9_]+?__/', '', (string)$tool);
    return str_replace('_', ' ', $t ?: 'a tool');
}

function agentfather_activity_event_out(array $e): array
{
    $meta = is_array($e['meta']) ? $e['meta'] : (json_decode((string)$e['meta'], true) ?: []);
    return [
        'id' => (int)$e['id'],
        'agent_id' => 'agent-father',
        'ts' => (new DateTimeImmutable($e['ts']))->format('Y-m-d\TH:i:s.vP'),
        'kind' => $e['kind'],
        'text' => (string)$e['text'],
        'tool' => isset($meta['tool']) ? agentfather_activity_tool($meta['tool']) : null,
        'error' => (bool)($meta['error'] ?? false),
        'reasoning' => (bool)($meta['reasoning'] ?? false),
    ];
}

/**
 * Agent Father as seen by one account: its status from real signals only — a turn in progress,
 * a question or proposals waiting for the owner, a proposal just applied, its container state.
 */
function agentfather_activity_snapshot(array $u, int $after): array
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
    $cur = q1('SELECT live, extract(epoch from checked_at)::bigint AS checked_at, error FROM agent_activity_cursor WHERE agent_id=?', AF_ACTIVITY_CURSOR);
    $live = $cur !== null && in_array($cur['live'], [true, 't', 'true', 1, '1'], true) && $now - (int)$cur['checked_at'] <= AF_ACTIVITY_LIVE_MAX_AGE;
    [$afSql, $afArgs] = agentfather_activity_filter($u);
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
        $busy && $last !== null && $last['kind'] === 'agent.action_started' => ['working', 'Using ' . agentfather_activity_tool($lastMeta['tool'] ?? null)],
        $busy => ['thinking', 'Answering you'],
        is_array($question) => ['waiting', 'Waiting for your answer'],
        count($pending) > 0 => ['waiting', 'Waiting for your confirmation'],
        $applied !== null && $now - (int)$applied['at'] < AF_ACTIVITY_COMPLETED_HOLD => ['completed', 'Applied: ' . $applied['title']],
        $chat === null => ['waiting', 'Ready to help'],
        default => ['waiting', 'Ready'],
    };
    $events = $after > 0
        ? array_map('agentfather_activity_event_out', q("SELECT * FROM agentfather_activity WHERE tenant_id=? AND id > ?$afSql ORDER BY id LIMIT 200", $u['tenant_id'], $after, ...$afArgs))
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
function agentfather_activity_filter(?array $u): array
{
    return $u !== null && !is_manager($u)
        ? [' AND chat_id IN (SELECT id FROM agentfather_chats WHERE tenant_id=? AND user_id=?)', [$u['tenant_id'], $u['id']]]
        : ['', []];
}
