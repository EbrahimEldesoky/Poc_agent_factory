<?php
declare(strict_types=1);
/*
 * Hermes-backed Agent Father orchestrator + Streamable HTTP MCP server.
 *
 * Agent Father runs in its own isolated Hermes container (unmodified nousresearch/hermes-agent image)
 * and communicates with this API strictly over POST /internal/mcp using a session-derived token.
 * Every mutating request stages a validated proposal for explicit owner confirmation.
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/agent_ops.php';
require_once __DIR__ . '/connectors.php';
require_once __DIR__ . '/workflow.php';

/** Advisory lock class for Agent Father turns (the second key is the account). */
const AF_TURN_LOCK_CLASS = 74_062_211;
const AF_HERMES_LEGACY_GREETING = "Hi, I'm Agent Father. Tell me what kind of agent you'd like to build or update, and I'll walk through the options with you.";

/** @internal Allows unit/contract tests to mock the isolated Hermes HTTP API server. */
function set_hermes_handler(?callable $handler): void
{
    hermes_handler($handler, true);
}

function hermes_handler(?callable $override = null, bool $replace = false): ?callable
{
    static $handler = null;
    if ($replace) {
        $handler = $override;
    }
    return $handler;
}

/**
 * Each account's Agent Father gets its own MCP token, naming the account: "<tenant id>.<hmac>".
 * Its tool calls can then only read or change that account's agents.
 */
function af_mcp_token(string $tenantId): string
{
    $secret = (string)getenv('SESSION_SECRET');
    return $tenantId . '.' . hash_hmac('sha256', "agentfather-mcp-v2:$tenantId", $secret);
}

/** The account a valid MCP token belongs to, or null. */
function af_mcp_authorize(?string $provided): ?string
{
    $tenant = explode('.', (string)$provided, 2)[0];
    if (!is_uuid($tenant)) {
        return null;
    }
    return verify_csrf_token(af_mcp_token($tenant), $provided) ? $tenant : null;
}

function hermes_api_call(array $runtime, string $method, string $path, ?array $json = null, int $timeout = 150): array
{
    $custom = hermes_handler();
    if ($custom !== null) {
        return $custom($runtime, $method, $path, $json, $timeout);
    }

    $url = rtrim((string)$runtime['url'], '/') . $path;
    $ch = curl_init($url);
    $headers = ['Authorization: Bearer ' . (string)$runtime['api_key']];
    $opts = [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_CONNECTTIMEOUT => 5,
    ];
    if ($json !== null) {
        $headers[] = 'Content-Type: application/json';
        $opts[CURLOPT_POSTFIELDS] = json_encode($json, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }
    $opts[CURLOPT_HTTPHEADER] = $headers;
    curl_setopt_array($ch, $opts);
    $body = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if ($body === false || $code === 0) {
        throw new StepError('Agent Father runtime is unreachable', 502);
    }
    $data = json_decode($body, true);
    return [$code, is_array($data) ? $data : ['raw' => $body]];
}

function ensure_hermes_session(array $runtime, string $hermesSessionId): void
{
    [$code] = hermes_api_call($runtime, 'GET', '/api/sessions/' . rawurlencode($hermesSessionId), null, 15);
    if ($code === 200) {
        return;
    }
    $title = 'Agent Father · ' . $hermesSessionId;
    [$createCode, $createBody] = hermes_api_call($runtime, 'POST', '/api/sessions', [
        'id' => $hermesSessionId,
        'title' => $title,
        'source' => 'api_server',
    ], 15);
    if ($createCode === 400 && (($createBody['error']['code'] ?? '') === 'invalid_title')) {
        $title .= '-' . bin2hex(random_bytes(3));
        [$createCode, $createBody] = hermes_api_call($runtime, 'POST', '/api/sessions', [
            'id' => $hermesSessionId,
            'title' => $title,
            'source' => 'api_server',
        ], 15);
    }
    if ($createCode >= 400 && $createCode !== 409) {
        $msg = $createBody['error']['message'] ?? $createBody['detail'] ?? "HTTP $createCode";
        throw new StepError("Could not start Agent Father session: $msg", 502);
    }
}

function send_hermes_chat_turn(array $runtime, string $hermesSessionId, string $message): string
{
    ensure_hermes_session($runtime, $hermesSessionId);
    [$code, $resp] = hermes_api_call(
        $runtime,
        'POST',
        '/api/sessions/' . rawurlencode($hermesSessionId) . '/chat',
        ['message' => $message],
        150
    );
    if ($code === 404) {
        ensure_hermes_session($runtime, $hermesSessionId);
        [$code, $resp] = hermes_api_call(
            $runtime,
            'POST',
            '/api/sessions/' . rawurlencode($hermesSessionId) . '/chat',
            ['message' => $message],
            150
        );
    }
    if ($code >= 400) {
        $msg = $resp['error']['message'] ?? $resp['detail'] ?? "Hermes returned HTTP $code";
        throw new StepError("Agent Father failed: $msg", 502);
    }
    $status = (string)($resp['status'] ?? 'completed');
    $content = trim((string)($resp['message']['content'] ?? ''));
    if ($status === 'failed' && $content === '') {
        $errDetail = $resp['error']['message'] ?? $resp['error'] ?? '';
        $suffix = is_string($errDetail) && $errDetail !== '' ? " ($errDetail)" : ' (check your provider API key or model).';
        throw new StepError('Agent Father could not complete this turn' . $suffix, 502);
    }
    return $content !== '' ? $content : 'Done.';
}

// ---------------------------------------------------------------- Chat + Proposal Persistence

function af_chat_list(array $u): array
{
    $rows = q(
        'SELECT id, title, channel, messages, created_at, updated_at FROM agentfather_chats WHERE tenant_id=? AND user_id=? ORDER BY updated_at DESC LIMIT 50',
        $u['tenant_id'],
        $u['id']
    );
    return array_map(function (array $r): array {
        $msgs = is_string($r['messages']) ? json_decode($r['messages'], true) : $r['messages'];
        return [
            'id' => $r['id'],
            'title' => $r['title'],
            'channel' => $r['channel'] ?? 'web',
            'message_count' => is_array($msgs) ? count($msgs) : 0,
            'created_at' => (new DateTimeImmutable($r['created_at']))->format(DATE_ATOM),
            'updated_at' => (new DateTimeImmutable($r['updated_at']))->format(DATE_ATOM),
        ];
    }, $rows);
}

function af_chat_delete(string $chatId, array $u): array
{
    $chat = af_chat_row($chatId, $u);
    $pdo = pdo();
    $pdo->beginTransaction();
    try {
        q('DELETE FROM agentfather_proposals WHERE chat_id=? AND tenant_id=? AND user_id=?', $chat['id'], $u['tenant_id'], $u['id']);
        q('DELETE FROM agentfather_chats WHERE id=? AND tenant_id=? AND user_id=?', $chat['id'], $u['tenant_id'], $u['id']);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    return ['deleted' => true];
}

function af_chat_title_from_text(string $text): string
{
    $line = trim((string)preg_replace('/\s+/', ' ', $text));
    if (mb_strlen($line) <= 48) {
        return $line;
    }
    return mb_substr($line, 0, 45) . '…';
}

function af_chat_get_or_create(array $u): array
{
    $row = q1(
        'SELECT * FROM agentfather_chats WHERE tenant_id=? AND user_id=? ORDER BY updated_at DESC LIMIT 1',
        $u['tenant_id'],
        $u['id']
    );
    if ($row) {
        return $row;
    }
    return af_chat_create($u);
}

function af_chat_create(array $u, string $channel = 'web', ?string $externalChatId = null, string $title = 'Agent Father'): array
{
    $id = uuid4();
    $hermesSid = 'af_' . str_replace('-', '', $id);
    $msgs = [];
    q(
        'INSERT INTO agentfather_chats(id, tenant_id, user_id, title, channel, external_chat_id, hermes_session_id, messages) VALUES (?,?,?,?,?,?,?,?::jsonb)',
        $id,
        $u['tenant_id'],
        $u['id'],
        $title,
        $channel,
        $externalChatId,
        $hermesSid,
        json_encode($msgs, JSON_UNESCAPED_UNICODE)
    );
    return q1('SELECT * FROM agentfather_chats WHERE id=? AND tenant_id=? AND user_id=?', $id, $u['tenant_id'], $u['id']);
}

function af_chat_row(string $chatId, array $u): array
{
    if (!is_uuid($chatId)) {
        api_fail(404, 'Chat not found');
    }
    return q1('SELECT * FROM agentfather_chats WHERE id=? AND tenant_id=? AND user_id=?', $chatId, $u['tenant_id'], $u['id'])
        ?? api_fail(404, 'Chat not found');
}

function af_proposal_out(array $p): array
{
    return [
        'id' => $p['id'],
        'chat_id' => $p['chat_id'],
        'agent_id' => $p['agent_id'],
        'action_type' => $p['action_type'],
        'title' => $p['title'],
        'summary' => $p['summary'],
        'payload' => is_string($p['payload']) ? json_decode($p['payload'], true) : $p['payload'],
        'status' => $p['status'],
        'result_note' => $p['result_note'],
        'created_at' => (new DateTimeImmutable($p['created_at']))->format(DATE_ATOM),
        'applied_at' => $p['applied_at'] ? (new DateTimeImmutable($p['applied_at']))->format(DATE_ATOM) : null,
    ];
}

function af_chat_out(array $chat): array
{
    $proposals = q(
        'SELECT * FROM agentfather_proposals WHERE chat_id=? AND tenant_id=? AND user_id=? ORDER BY created_at ASC',
        $chat['id'],
        $chat['tenant_id'],
        $chat['user_id']
    );
    $pendingQ = isset($chat['pending_question']) && $chat['pending_question'] !== null
        ? (is_string($chat['pending_question']) ? json_decode($chat['pending_question'], true) : $chat['pending_question'])
        : null;
    $sessions = af_chat_list(['id' => $chat['user_id'], 'tenant_id' => $chat['tenant_id']]);
    $msgs = is_string($chat['messages']) ? json_decode($chat['messages'], true) : $chat['messages'];
    if (!is_array($msgs)) {
        $msgs = [];
    }
    if (($msgs[0]['role'] ?? '') === 'assistant' && ($msgs[0]['content'] ?? '') === AF_HERMES_LEGACY_GREETING) {
        array_shift($msgs);
    }
    return [
        'id' => $chat['id'],
        'title' => $chat['title'],
        'channel' => $chat['channel'] ?? 'web',
        'messages' => array_values($msgs),
        'pending_question' => is_array($pendingQ) ? $pendingQ : null,
        'proposals' => array_map('af_proposal_out', $proposals),
        'sessions' => $sessions,
        'created_at' => (new DateTimeImmutable($chat['created_at']))->format(DATE_ATOM),
        'updated_at' => (new DateTimeImmutable($chat['updated_at']))->format(DATE_ATOM),
    ];
}

function af_chat_send_message(string $chatId, array $u, string $rawText, ?array $workflowCtx = null): array
{
    $text = trim(redact($rawText));
    if ($text === '') {
        api_fail(422, 'Type a message for Agent Father.');
    }
    if (mb_strlen($text) > 4000) {
        api_fail(422, 'Message must be under 4000 characters.');
    }
    $chat = af_chat_row($chatId, $u);

    // Persist the user's message & chat title right away so switching views never loses it.
    $msgs = is_string($chat['messages']) ? json_decode($chat['messages'], true) : $chat['messages'];
    if (!is_array($msgs)) {
        $msgs = [];
    }
    $msgs[] = ['role' => 'user', 'content' => $text];
    $nextTitle = $chat['title'] === 'Agent Father' ? af_chat_title_from_text($text) : $chat['title'];
    q(
        'UPDATE agentfather_chats SET title=?, messages=?::jsonb, pending_question=NULL, updated_at=now() WHERE id=? AND tenant_id=? AND user_id=?',
        $nextTitle,
        json_encode($msgs, JSON_UNESCAPED_UNICODE),
        $chat['id'],
        $u['tenant_id'],
        $u['id']
    );

    try {
        // This account's own Agent Father (its own container, model key and token).
        $runtime = broker('POST', '/agentfather/runtime/ensure', [
            'mcp_url' => 'http://api:8000/internal/mcp',
            'mcp_token' => af_mcp_token($u['tenant_id']),
        ], ['scope' => key_scope_for($u['tenant_id'])], 90);
    } catch (StepError $e) {
        $code = $e->getCode();
        api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }

    // Track workflow timestamps & exact MCP operations during this turn for live Ghost Cursor playback.
    $wfBefore = [];
    if ($workflowCtx !== null) {
        $GLOBALS['af_turn_wf_events'] = [];
        foreach (q('SELECT id, version, updated_at FROM workflows WHERE tenant_id=?', $u['tenant_id']) as $wr) {
            $wfBefore[(string)$wr['id']] = (int)$wr['version'];
        }
    }
    $turnPayloadText = $text;
    if ($workflowCtx !== null) {
        $turnPayloadText = workflow_context_prompt_block($u, $workflowCtx) . "\n\nUser request:\n" . $text;
    }

    // One turn at a time per account (the tool calls of a turn find it by account), accounts in parallel.
    q('SELECT pg_advisory_lock(' . AF_TURN_LOCK_CLASS . ', hashtext(?))', $u['tenant_id']);
    $turnId = uuid4();
    try {
        q(
            "UPDATE agentfather_chats SET active_turn_id=?, active_turn_expires_at = now() + interval '180 seconds', updated_at=now() WHERE id=? AND tenant_id=? AND user_id=?",
            $turnId,
            $chat['id'],
            $u['tenant_id'],
            $u['id']
        );
        $reply = redact(send_hermes_chat_turn($runtime, $chat['hermes_session_id'], $turnPayloadText));
    } finally {
        q(
            'UPDATE agentfather_chats SET active_turn_id=NULL, active_turn_expires_at=NULL WHERE id=? AND active_turn_id=?',
            $chat['id'],
            $turnId
        );
        q('SELECT pg_advisory_unlock(' . AF_TURN_LOCK_CLASS . ', hashtext(?))', $u['tenant_id']);
    }

    $fresh = af_chat_row($chat['id'], $u);
    $freshMsgs = is_string($fresh['messages']) ? json_decode($fresh['messages'], true) : $fresh['messages'];
    if (!is_array($freshMsgs)) {
        $freshMsgs = $msgs;
    }
    $freshMsgs[] = ['role' => 'assistant', 'content' => $reply];

    q(
        'UPDATE agentfather_chats SET messages=?::jsonb, updated_at=now() WHERE id=? AND tenant_id=? AND user_id=?',
        json_encode($freshMsgs, JSON_UNESCAPED_UNICODE),
        $chat['id'],
        $u['tenant_id'],
        $u['id']
    );
    $out = af_chat_out(af_chat_row($chat['id'], $u));
    if ($workflowCtx !== null) {
        $touched = [];
        foreach (q('SELECT id, name, version FROM workflows WHERE tenant_id=? ORDER BY updated_at DESC LIMIT 10', $u['tenant_id']) as $wr) {
            $wid = (string)$wr['id'];
            $ver = (int)$wr['version'];
            if (!isset($wfBefore[$wid]) || $wfBefore[$wid] !== $ver) {
                $touched[] = ['id' => $wid, 'name' => (string)$wr['name'], 'version' => $ver, 'created' => !isset($wfBefore[$wid])];
            }
        }
        $out['workflow_updates'] = $touched;
        $out['workflow_events'] = array_values((array)($GLOBALS['af_turn_wf_events'] ?? []));
        unset($GLOBALS['af_turn_wf_events']);
    }
    return $out;
}

function af_apply_proposal(string $proposalId, array $u, array $body = []): array
{
    if (!is_uuid($proposalId)) {
        api_fail(404, 'Proposal not found');
    }
    $pdo = pdo();
    $pdo->beginTransaction();
    try {
        $p = q1(
            'SELECT * FROM agentfather_proposals WHERE id=? AND tenant_id=? AND user_id=? FOR UPDATE',
            $proposalId,
            $u['tenant_id'],
            $u['id']
        );
        if (!$p) {
            api_fail(404, 'Proposal not found');
        }
        if ($p['status'] !== 'pending') {
            api_fail(409, 'This action has already been ' . $p['status']);
        }
        $payload = is_string($p['payload']) ? json_decode($p['payload'], true) : $p['payload'];
        $agent = null;
        $note = '';
        $targetAgentId = $p['agent_id'];

        switch ($p['action_type']) {
            case 'create':
                $token = trim((string)($body['telegram_token'] ?? ''));
                $agent = provision_new_agent(
                    $u,
                    $payload['config'],
                    $token,
                    $payload['skills'] ?? [],
                    $payload['features'] ?? [],
                    null,
                    $payload['member_ids'] ?? (isset($payload['owner_user_id']) ? (string)$payload['owner_user_id'] : null)
                );
                $targetAgentId = $agent['id'];
                $note = "Created agent {$agent['name']} ({$agent['channel_account']}). Deployment started.";
                break;
            case 'edit':
                $agent = edit_agent((string)$p['agent_id'], $u, $payload['patch']);
                $note = "Updated {$agent['name']}.";
                break;
            case 'skills':
                $agent = edit_agent((string)$p['agent_id'], $u, ['skills' => $payload['skills']]);
                $note = "Updated skills for {$agent['name']}.";
                break;
            case 'features':
                $agent = edit_agent((string)$p['agent_id'], $u, ['features' => $payload['features']]);
                $note = "Updated features for {$agent['name']}.";
                break;
            case 'switch':
                $agent = switch_agent((string)$p['agent_id'], $u, (bool)$payload['enabled']);
                $note = ((bool)$payload['enabled'] ? 'Switched On ' : 'Switched Off ') . $agent['name'] . '.';
                break;
            case 'redeploy':
                $agent = redeploy_agent((string)$p['agent_id'], $u);
                $note = "Redeploy queued for {$agent['name']}.";
                break;
            case 'delete':
                $res = delete_agent_now((string)$p['agent_id'], $u);
                $note = "Deletion queued for {$res['name']}.";
                break;
            case 'email_send':
                $sent = connectors_email_send($u, $payload);
                $note = "Email sent to {$sent['to']} from {$sent['from']}.";
                break;
            case 'workflow':
                $wid = (string)($payload['workflow_id'] ?? '');
                if (($payload['mode'] ?? '') === 'create') {
                    $wf = workflow_create($u, $payload['workflow'] ?? []);
                    $note = "Created workflow '{$wf['name']}'.";
                } elseif (($payload['mode'] ?? '') === 'set_graph') {
                    $wf = workflow_save($wid, $u, ['graph' => $payload['graph'] ?? [], 'name' => $payload['name'] ?? null]);
                    $note = "Updated graph of workflow '{$wf['name']}'.";
                } else {
                    $res = workflow_patch_ops($wid, $u, (array)($payload['ops'] ?? []));
                    $note = "Applied " . count($res['applied']) . " change(s) to workflow '{$res['workflow']['name']}'.";
                }
                break;
            default:
                api_fail(422, 'Unsupported proposal action');
        }

        $updated = q1(
            "UPDATE agentfather_proposals SET status='applied', agent_id=?, result_note=?, applied_at=now() WHERE id=? AND tenant_id=? AND user_id=? RETURNING *",
            $targetAgentId,
            $note,
            $p['id'],
            $u['tenant_id'],
            $u['id']
        );
        $pdo->commit();
        return ['proposal' => af_proposal_out($updated), 'agent' => $agent];
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

function af_reject_proposal(string $proposalId, array $u): array
{
    if (!is_uuid($proposalId)) {
        api_fail(404, 'Proposal not found');
    }
    $updated = q1(
        "UPDATE agentfather_proposals SET status='rejected', result_note='Dismissed by owner', applied_at=now()
         WHERE id=? AND tenant_id=? AND user_id=? AND status='pending' RETURNING *",
        $proposalId,
        $u['tenant_id'],
        $u['id']
    );
    if (!$updated) {
        $exists = q1('SELECT status FROM agentfather_proposals WHERE id=? AND tenant_id=? AND user_id=?', $proposalId, $u['tenant_id'], $u['id']);
        if (!$exists) {
            api_fail(404, 'Proposal not found');
        }
        api_fail(409, 'This action has already been ' . $exists['status']);
    }
    return ['proposal' => af_proposal_out($updated)];
}

// ---------------------------------------------------------------- Streamable HTTP MCP Server

function af_mcp_tools(): array
{
    return [
        [
            'name' => 'get_company_profile',
            'description' => "The user's company: name, field of activity and what it does. Read it before designing or editing agents, so they fit this business. Every deployed agent already receives it.",
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
        ],
        [
            'name' => 'list_team',
            'description' => "Managers only: the people of the user's company (email, name, role manager/employee, number of agents). Use it to create an agent for an employee (propose_create_agent.for_member).",
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
        ],
        [
            'name' => 'list_agents',
            'description' => "List the non-deleted AI agents this user may manage (a manager: every agent of the company, with its owner; an employee: only their own) with state, runtime, model, skills, features, channel, and (for a manager) the people it is assigned to.",
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
        ],
        [
            'name' => 'get_agent',
            'description' => 'Get full details of one agent (instructions, prohibited tasks, skills, features, allowed users, recent events) by UUID or name.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['agent' => ['type' => 'string', 'description' => 'Agent UUID or exact name']],
                'required' => ['agent'],
            ],
        ],
        [
            'name' => 'get_agent_logs',
            'description' => 'Read recent platform events/logs for an agent by UUID or name.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'agent' => ['type' => 'string', 'description' => 'Agent UUID or name'],
                    'limit' => ['type' => 'integer', 'description' => 'Max events (1-40, default 20)'],
                ],
                'required' => ['agent'],
            ],
        ],
        [
            'name' => 'list_connected_providers',
            'description' => 'List connected agent model providers, allowed model IDs, and supported runtimes.',
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
        ],
        [
            'name' => 'list_skill_catalog',
            'description' => "List what this account's Skills library offers: the skills turned on (catalog and the user's custom skills: the only ones you may attach, by catalog_id) and the built-in tools turned on (web search, memory: set them with features), with whether each runtime has the key it needs.",
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
        ],
        [
            'name' => 'propose_create_agent',
            'description' => 'Stage a validated proposal to create a new Telegram AI agent. Never ask for or pass a Telegram bot token here; the confirmation Action Card asks the owner securely.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'name' => ['type' => 'string', 'description' => '2-40 characters'],
                    'job' => ['type' => 'string', 'description' => 'Short 3-160 char role summary'],
                    'instructions' => ['type' => 'string', 'description' => 'System instructions (5-4000 chars)'],
                    'prohibited_tasks' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'runtime' => ['type' => 'string', 'enum' => ['openclaw', 'hermes']],
                    'model' => ['type' => 'string', 'description' => 'Model ID from list_connected_providers'],
                    'allowed_users' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Optional numeric Telegram user IDs (empty = anyone)'],
                    'skills' => ['type' => 'array', 'items' => ['type' => 'object']],
                    'features' => ['type' => 'object'],
                    'for_members' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Managers only: emails of the team members this agent is for (one or more, from list_team). Omit to create it for the current user.'],
                ],
                'required' => ['name', 'job', 'instructions', 'runtime', 'model'],
            ],
        ],
        [
            'name' => 'propose_edit_agent',
            'description' => 'Stage a proposal to edit an existing agent (name, job, instructions, prohibited_tasks, runtime, model, allowed_users).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'agent' => ['type' => 'string', 'description' => 'Agent UUID or name'],
                    'name' => ['type' => 'string'],
                    'job' => ['type' => 'string'],
                    'instructions' => ['type' => 'string'],
                    'prohibited_tasks' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'runtime' => ['type' => 'string', 'enum' => ['openclaw', 'hermes']],
                    'model' => ['type' => 'string'],
                    'allowed_users' => ['type' => 'array', 'items' => ['type' => 'string']],
                ],
                'required' => ['agent'],
            ],
        ],
        [
            'name' => 'propose_manage_skills',
            'description' => 'Stage a proposal to add, update, toggle, remove, or replace skills on an agent.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'agent' => ['type' => 'string', 'description' => 'Agent UUID or name'],
                    'operation' => ['type' => 'string', 'enum' => ['add', 'update', 'remove', 'toggle', 'replace']],
                    'catalog_id' => ['type' => 'string', 'description' => 'Optional ID from list_skill_catalog when adding'],
                    'skill_id' => ['type' => 'string', 'description' => 'Skill slug id for remove/toggle'],
                    'enabled' => ['type' => 'boolean'],
                    'skill' => ['type' => 'object', 'description' => 'Custom skill {id, name, description, instructions, enabled}'],
                    'skills' => ['type' => 'array', 'items' => ['type' => 'object']],
                ],
                'required' => ['agent', 'operation'],
            ],
        ],
        [
            'name' => 'propose_manage_features',
            'description' => 'Stage a proposal to toggle or configure platform features (memory, web_search, reasoning, auto_escalate, response_style, welcome_message).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'agent' => ['type' => 'string', 'description' => 'Agent UUID or name'],
                    'features' => ['type' => 'object'],
                ],
                'required' => ['agent', 'features'],
            ],
        ],
        [
            'name' => 'propose_switch_agent',
            'description' => 'Stage a proposal to switch an agent On (enabled=true) or Off (enabled=false).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'agent' => ['type' => 'string', 'description' => 'Agent UUID or name'],
                    'enabled' => ['type' => 'boolean'],
                ],
                'required' => ['agent', 'enabled'],
            ],
        ],
        [
            'name' => 'propose_redeploy_agent',
            'description' => 'Stage a proposal to restart/redeploy an agent container.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['agent' => ['type' => 'string', 'description' => 'Agent UUID or name']],
                'required' => ['agent'],
            ],
        ],
        [
            'name' => 'ask_user_question',
            'description' => 'Display 1 to 3 well-reformulated interactive clarification questions with clickable options (with the single best Recommended choice first) in the UI dock directly above the input box. Reformulate vague user requests into sharp, domain-specific decision questions with trade-off descriptions across key dimensions (purpose, workflow, audience, tone/dialect, runtime, model, access, skills, or features).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'questions' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'maxItems' => 3,
                        'items' => [
                            'type' => 'object',
                            'properties' => [
                                'question' => ['type' => 'string', 'description' => 'Clear question in the user language'],
                                'multi_select' => ['type' => 'boolean', 'description' => 'True to allow selecting multiple choices'],
                                'options' => [
                                    'type' => 'array',
                                    'minItems' => 2,
                                    'maxItems' => 5,
                                    'items' => [
                                        'type' => 'object',
                                        'properties' => [
                                            'label' => ['type' => 'string', 'description' => 'Concise option label'],
                                            'description' => ['type' => 'string', 'description' => 'Optional short note on this angle'],
                                            'recommended' => ['type' => 'boolean', 'description' => 'True on the best recommended choice'],
                                        ],
                                        'required' => ['label'],
                                    ],
                                ],
                            ],
                            'required' => ['question', 'options'],
                        ],
                    ],
                ],
                'required' => ['questions'],
            ],
        ],
        [
            'name' => 'propose_delete_agent',
            'description' => 'Stage a proposal to permanently delete an agent and its container/volume/token.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['agent' => ['type' => 'string', 'description' => 'Agent UUID or name']],
                'required' => ['agent'],
            ],
        ],
        [
            'name' => 'list_connected_apps',
            'description' => 'Inspect which external apps are connected in Connect apps (WhatsApp, Telegram, My Browser, Email SMTP/IMAP, GitHub) and which are Coming soon.',
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
        ],
        [
            'name' => 'github_list_repos',
            'description' => 'List repositories accessible to the connected GitHub account.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['limit' => ['type' => 'integer', 'description' => 'Max repositories (1-30, default 15)']],
            ],
        ],
        [
            'name' => 'github_list_issues',
            'description' => 'List issues or pull requests in a GitHub repository (owner/repo).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'repo' => ['type' => 'string', 'description' => 'Repository in owner/repo format'],
                    'state' => ['type' => 'string', 'enum' => ['open', 'closed', 'all']],
                    'limit' => ['type' => 'integer'],
                ],
                'required' => ['repo'],
            ],
        ],
        [
            'name' => 'github_create_issue',
            'description' => 'Create a new issue in a connected GitHub repository.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'repo' => ['type' => 'string', 'description' => 'Repository in owner/repo format'],
                    'title' => ['type' => 'string', 'description' => 'Issue title (1-250 chars)'],
                    'body' => ['type' => 'string', 'description' => 'Optional Markdown issue description'],
                ],
                'required' => ['repo', 'title'],
            ],
        ],
        [
            'name' => 'github_read_file',
            'description' => 'Read a file or directory listing from a connected GitHub repository.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'repo' => ['type' => 'string', 'description' => 'Repository in owner/repo format'],
                    'path' => ['type' => 'string', 'description' => 'File or directory path'],
                    'ref' => ['type' => 'string', 'description' => 'Optional branch or commit SHA'],
                ],
                'required' => ['repo', 'path'],
            ],
        ],
        [
            'name' => 'email_list_recent',
            'description' => 'Fetch headers (From, Subject, Date) of recent messages from the connected Email (IMAP) inbox.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['limit' => ['type' => 'integer', 'description' => 'Number of recent emails (1-15, default 8)']],
            ],
        ],
        [
            'name' => 'propose_send_email',
            'description' => 'Stage an Action Card proposal for owner approval to send an email via the connected Email (SMTP) account.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'to' => ['type' => 'string', 'description' => 'Recipient email address'],
                    'subject' => ['type' => 'string', 'description' => 'Single-line subject (1-200 chars)'],
                    'body' => ['type' => 'string', 'description' => 'Plain-text email message body'],
                ],
                'required' => ['to', 'subject', 'body'],
            ],
        ],
        [
            'name' => 'workflow_list',
            'description' => 'List visual Workflows in this workspace with node/edge counts and latest run status.',
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
        ],
        [
            'name' => 'workflow_get',
            'description' => 'Inspect a visual Workflow (nodes, edges, groups, validation report) by UUID or exact name.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['workflow' => ['type' => 'string', 'description' => 'Workflow UUID or name']],
                'required' => ['workflow'],
            ],
        ],
        [
            'name' => 'workflow_create',
            'description' => 'Create a new visual Workflow (blank, from a template_id like shared-knowledge-hub, lead-triage-condition, rag-fine-tune-pipeline, skills-and-model-studio, executive-multi-source, or with a custom graph).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'name' => ['type' => 'string'],
                    'description' => ['type' => 'string'],
                    'template_id' => ['type' => 'string'],
                    'graph' => ['type' => 'object'],
                ],
                'required' => ['name'],
            ],
        ],
        [
            'name' => 'workflow_apply_ops',
            'description' => 'Directly edit a Workflow graph using atomic ops: add_node, update_node, remove_node, move_node, replace_agent_node, connect_edge, disconnect_edge, add_group, update_group, remove_group, bypass_node, auto_layout, clear_graph. Applies immediately with client-side Undo unless require_approval=true (use when ACTIVE WORKFLOW CONTEXT sets apply_mode=proposal).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'workflow' => ['type' => 'string', 'description' => 'Workflow UUID or name'],
                    'ops' => ['type' => 'array', 'items' => ['type' => 'object']],
                    'require_approval' => ['type' => 'boolean'],
                ],
                'required' => ['workflow', 'ops'],
            ],
        ],
        [
            'name' => 'workflow_set_graph',
            'description' => 'Replace a Workflow graph cleanly with {nodes, edges, groups, viewport, settings}.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'workflow' => ['type' => 'string'],
                    'graph' => ['type' => 'object'],
                    'require_approval' => ['type' => 'boolean'],
                ],
                'required' => ['workflow', 'graph'],
            ],
        ],
        [
            'name' => 'workflow_validate',
            'description' => 'Validate a Workflow graph (port compatibility, execution cycles, missing agent/provider configs). Note: bidirectional Knowledge Endpoint links are allowed.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['workflow' => ['type' => 'string']],
                'required' => ['workflow'],
            ],
        ],
        [
            'name' => 'workflow_sync_knowledge',
            'description' => 'Managers only: sync every knowledge_endpoint node in a Workflow to real Knowledge Circles and live shared memory.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'workflow' => ['type' => 'string'],
                    'force_redeploy' => ['type' => 'boolean'],
                ],
                'required' => ['workflow'],
            ],
        ],
        [
            'name' => 'workflow_run',
            'description' => 'Execute a Workflow in dry_run (default safe validation), live (calls active agents), sync_knowledge, or from_node mode.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'workflow' => ['type' => 'string'],
                    'mode' => ['type' => 'string', 'enum' => ['dry_run', 'live', 'sync_knowledge', 'from_node']],
                    'input' => ['type' => 'string'],
                    'start_node_id' => ['type' => 'string'],
                ],
                'required' => ['workflow'],
            ],
        ],
    ];
}

/** An agent of the user's company that this user may see (employees: only their own). */
function mcp_resolve_agent(string $ref, array $u): array
{
    $needle = trim($ref);
    if ($needle === '') {
        api_fail(422, 'Specify an agent name or ID.');
    }
    if (is_uuid($needle)) {
        return assert_agent_access(
            q1("SELECT * FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted'", $needle, $u['tenant_id']),
            $u,
            "Agent '$needle' not found."
        );
    }
    [$ownSql, $ownArgs] = agent_owner_filter($u);
    $rows = q("SELECT * FROM agents WHERE tenant_id=? AND state <> 'deleted' AND LOWER(name)=LOWER(?)$ownSql", $u['tenant_id'], $needle, ...$ownArgs);
    if (count($rows) === 1) {
        return $rows[0];
    }
    if (count($rows) > 1) {
        api_fail(409, "Multiple agents are named '$needle'. Specify the agent UUID.");
    }
    api_fail(404, "Agent '$needle' not found.");
}

function mcp_create_proposal(array $ctx, ?string $agentId, string $actionType, string $title, string $summary, array $payload): array
{
    $pid = uuid4();
    q(
        'INSERT INTO agentfather_proposals(id, chat_id, tenant_id, user_id, agent_id, action_type, title, summary, payload) VALUES (?,?,?,?,?,?,?,?,?::jsonb)',
        $pid,
        $ctx['chat_id'],
        $ctx['tenant_id'],
        $ctx['user_id'],
        $agentId,
        $actionType,
        $title,
        $summary,
        json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)
    );
    return [
        'status' => 'pending_confirmation',
        'proposal_id' => $pid,
        'action_type' => $actionType,
        'title' => $title,
        'summary' => $summary,
        'note' => 'Action Card created for the owner. Summarize the proposal and ask them to click Approve & Apply.',
    ];
}

function validate_pending_questions(mixed $raw): array
{
    if (!is_array($raw) || count($raw) < 1 || count($raw) > 3) {
        api_fail(422, 'questions must be a list of 1 to 3 questions.');
    }
    $clean = [];
    foreach ($raw as $item) {
        if (!is_array($item)) {
            api_fail(422, 'Each question must be an object.');
        }
        $qText = trim(redact((string)($item['question'] ?? '')));
        if (mb_strlen($qText) < 2 || mb_strlen($qText) > 400) {
            api_fail(422, 'Question text must be 2-400 characters.');
        }
        $opts = $item['options'] ?? null;
        if (!is_array($opts) || count($opts) < 2 || count($opts) > 5) {
            api_fail(422, 'Each question must have 2 to 5 options.');
        }
        $cleanOpts = [];
        $hasRec = false;
        foreach ($opts as $opt) {
            if (!is_array($opt)) {
                api_fail(422, 'Each option must be an object.');
            }
            $label = trim(redact((string)($opt['label'] ?? '')));
            if (mb_strlen($label) < 1 || mb_strlen($label) > 140) {
                api_fail(422, 'Option label must be 1-140 characters.');
            }
            $desc = trim(redact((string)($opt['description'] ?? '')));
            if (mb_strlen($desc) > 240) {
                $desc = mb_substr($desc, 0, 240);
            }
            $rec = (bool)($opt['recommended'] ?? false);
            if ($rec && !$hasRec) {
                $hasRec = true;
            } else {
                $rec = false;
            }
            $cleanOpts[] = ['label' => $label, 'description' => $desc, 'recommended' => $rec];
        }
        if (!$hasRec) {
            $cleanOpts[0]['recommended'] = true;
        }
        // Always put the recommended choice first so the UI and user scan predictably.
        usort($cleanOpts, fn($a, $b) => ($b['recommended'] ? 1 : 0) <=> ($a['recommended'] ? 1 : 0));
        $clean[] = [
            'question' => $qText,
            'multi_select' => (bool)($item['multi_select'] ?? false),
            'options' => $cleanOpts,
        ];
    }
    return ['id' => uuid4(), 'questions' => $clean];
}

/** The turn in progress of the account whose Agent Father is calling (from its MCP token). */
function mcp_active_context(?string $tenantId = null): array
{
    $tenantId ??= $GLOBALS['af_mcp_tenant'] ?? null;
    if (!is_string($tenantId) || !is_uuid($tenantId)) {
        api_fail(401, 'Unknown Agent Father account.');
    }
    $row = q1(
        'SELECT id AS chat_id, tenant_id, user_id FROM agentfather_chats WHERE tenant_id=? AND active_turn_id IS NOT NULL AND active_turn_expires_at > now() ORDER BY updated_at DESC LIMIT 1',
        $tenantId
    );
    if (!$row) {
        api_fail(409, 'No active Agent Father turn context.');
    }
    return $row;
}

function mcp_call_tool(string $name, array $args, ?array $ctxOverride = null): array
{
    $ctx = $ctxOverride ?? mcp_active_context();
    $u = ['id' => $ctx['user_id'], 'tenant_id' => $ctx['tenant_id']] + (isset($ctx['role']) ? ['role' => $ctx['role']] : []);
    $enabledProviders = $GLOBALS['af_enabled_providers'] ?? [];

    switch ($name) {
        case 'list_team':
            return team_list($u) + ['you' => $u['id']];

        case 'list_agents':
            [$ownSql, $ownArgs] = agent_owner_filter($u);
            $rows = q("SELECT * FROM agents WHERE tenant_id=? AND state <> 'deleted'$ownSql ORDER BY created_at DESC", $u['tenant_id'], ...$ownArgs);
            $owners = array_column(q('SELECT id, email FROM users WHERE tenant_id=?', $u['tenant_id']), 'email', 'id');
            $membersOf = agent_member_ids($u['tenant_id'], array_column($rows, 'id'));
            $waNumber = $rows ? platform_whatsapp_number() : null;
            return array_map(fn($a) => public_agent($a, active_job($a['id'], $u['tenant_id'])) + [
                'skills' => decode_agent_skills($a),
                'whatsapp' => wa_agent_access($a, $waNumber),
                'assigned_to' => array_values(array_filter(array_map(fn($id) => $owners[$id] ?? null, $membersOf[$a['id']] ?? []))),
            ], $rows);

        case 'get_agent':
            $a = mcp_resolve_agent((string)($args['agent'] ?? ''), $u);
            return agent_detail_payload($a, $u) + ['whatsapp' => wa_agent_access($a, platform_whatsapp_number())];

        case 'get_agent_logs':
            $a = mcp_resolve_agent((string)($args['agent'] ?? ''), $u);
            $limit = max(1, min(40, (int)($args['limit'] ?? 20)));
            $events = q(
                "SELECT timestamp, type, state, result, duration_ms FROM events WHERE agent_id=? AND tenant_id=? ORDER BY id DESC LIMIT $limit",
                $a['id'],
                $u['tenant_id']
            );
            return ['agent_id' => $a['id'], 'name' => $a['name'], 'state' => $a['state'], 'events' => $events];

        case 'get_company_profile':
            return ['company' => company_profile($u['tenant_id'])
                ?? 'Not set yet: ask the user to fill in their company profile (Company in the dashboard).'];

        case 'list_connected_providers':
            $models = [];
            foreach (AF_MODELS as $label => $id) {
                $prov = AF_MODEL_PROVIDER[$id];
                $models[] = ['id' => $id, 'label' => $label, 'provider' => $prov, 'connected' => in_array($prov, $enabledProviders, true)];
            }
            return [
                'connected_providers' => $enabledProviders,
                'runtimes' => array_values(AF_RUNTIMES),
                'models' => $models,
            ];

        case 'list_skill_catalog':
            $lib = account_skill_library($u['tenant_id'], $enabledProviders);
            return [
                'skills' => array_map(
                    fn($sk) => array_intersect_key($sk, ['id' => 1, 'name' => 1, 'description' => 1, 'source' => 1]),
                    active_skill_catalog($u['tenant_id'])
                ),
                'tools' => array_values(array_map(fn($t) => [
                    'feature' => $t['feature'], 'name' => $t['name'], 'description' => $t['description'],
                    'ready_for' => array_keys(array_filter($t['ready'])),
                    'needs' => $t['how'],
                    'risk' => $t['risk'],
                ], array_filter($lib['tools'], fn($t) => $t['active']))),
                'note' => 'Offer only these skills and tools: the user turned the others off in the Skills tab. A tool not ready for the '
                    . "agent's runtime needs its key in Model providers first (say so).",
                'features' => feature_catalog(),
            ];

        case 'ask_user_question':
            $payload = validate_pending_questions($args['questions'] ?? null);
            q(
                'UPDATE agentfather_chats SET pending_question=?::jsonb, updated_at=now() WHERE id=? AND tenant_id=? AND user_id=?',
                json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                $ctx['chat_id'],
                $ctx['tenant_id'],
                $ctx['user_id']
            );
            return [
                'status' => 'question_displayed_to_user',
                'question_count' => count($payload['questions']),
                'note' => 'The interactive question card with clickable options (and Recommended badge) is now shown above the input box. Reply with 1-2 short sentences: first restate/reformulate what you understood the owner wants for their company, then invite them to pick from the choices below (never repeat the options in text).',
            ];

        case 'propose_create_agent':
            $cfgInput = [
                'name' => trim((string)($args['name'] ?? '')),
                'job' => trim((string)($args['job'] ?? '')),
                'instructions' => trim((string)($args['instructions'] ?? '')),
                'prohibited_tasks' => $args['prohibited_tasks'] ?? [],
                'channel_type' => 'telegram',
                'runtime' => (string)($args['runtime'] ?? 'openclaw'),
                'model' => (string)($args['model'] ?? ''),
                'allowed_users' => array_values(array_map('strval', (array)($args['allowed_users'] ?? []))),
            ];
            [$validCfg, $cfgErr] = validate_config($cfgInput);
            if (!$validCfg) {
                api_fail(422, $cfgErr ?? 'Invalid configuration');
            }
            if (!in_array(AF_MODEL_PROVIDER[$validCfg['model']], $enabledProviders, true)) {
                api_fail(422, "Model '{$validCfg['model']}' requires a connected provider (" . AF_MODEL_PROVIDER[$validCfg['model']] . ').');
            }
            $skills = [];
            foreach ((array)($args['skills'] ?? []) as $skItem) {
                if (is_array($skItem)) {
                    $skills = apply_skill_operation($skills, 'add', $skItem, $u['tenant_id']);
                }
            }
            [$cleanFeatures, $ftErr] = validate_features($args['features'] ?? []);
            if ($cleanFeatures === null) {
                api_fail(422, $ftErr ?? 'Invalid features');
            }
            assert_tools_allowed($u['tenant_id'], $cleanFeatures);
            // A manager may create the agent for one or more members of the company (it appears in their lists).
            $memberIds = resolve_agent_members($u, $args['for_members'] ?? (string)($args['for_member'] ?? ''));
            $forEmails = $memberIds === [$u['id']] ? [] : array_map(fn($id) => team_member($u, $id)['email'] ?? $id, $memberIds);
            $summary = "Create {$validCfg['name']} ({$validCfg['runtime']} · {$validCfg['model']}) on Telegram"
                . ($skills ? ' with ' . count($skills) . ' skill(s)' : '')
                . ($forEmails ? ' for ' . implode(', ', $forEmails) : '') . '.';
            return mcp_create_proposal($ctx, null, 'create', "Create agent: {$validCfg['name']}", $summary, [
                'config' => $validCfg,
                'skills' => $skills,
                'features' => (object)$cleanFeatures,
                'member_ids' => $memberIds,
            ]);

        case 'propose_edit_agent':
            $a = mcp_resolve_agent((string)($args['agent'] ?? ''), $u);
            $patch = [];
            foreach (['name', 'job', 'instructions', 'prohibited_tasks', 'runtime', 'model', 'allowed_users'] as $k) {
                if (array_key_exists($k, $args)) {
                    $patch[$k] = $k === 'allowed_users' ? array_values(array_map('strval', (array)$args[$k])) : $args[$k];
                }
            }
            if ($patch === []) {
                api_fail(422, 'Provide at least one field to update.');
            }
            $merged = [
                'name' => $patch['name'] ?? $a['name'],
                'job' => $patch['job'] ?? $a['job'],
                'instructions' => $patch['instructions'] ?? $a['instructions'],
                'prohibited_tasks' => $patch['prohibited_tasks'] ?? (json_decode((string)$a['prohibited_tasks'], true) ?: []),
                'channel_type' => $a['channel_type'],
                'runtime' => $patch['runtime'] ?? $a['runtime'],
                'model' => $patch['model'] ?? $a['model'],
                'allowed_users' => $patch['allowed_users'] ?? (json_decode((string)$a['allowed_users'], true) ?: []),
            ];
            [$validCfg, $cfgErr] = validate_config($merged);
            if (!$validCfg) {
                api_fail(422, $cfgErr ?? 'Invalid agent configuration');
            }
            if (array_key_exists('model', $patch) && !in_array(AF_MODEL_PROVIDER[$validCfg['model']], $enabledProviders, true)) {
                api_fail(422, "Model '{$validCfg['model']}' requires a connected provider.");
            }
            $summary = "Update " . implode(', ', array_keys($patch)) . " on {$a['name']}"
                . (in_array($a['state'], ['active', 'unhealthy'], true) ? ' and redeploy container.' : '.');
            return mcp_create_proposal($ctx, $a['id'], 'edit', "Edit agent: {$a['name']}", $summary, [
                'agent_name' => $a['name'],
                'patch' => $patch,
            ]);

        case 'propose_manage_skills':
            $a = mcp_resolve_agent((string)($args['agent'] ?? ''), $u);
            $op = (string)($args['operation'] ?? '');
            $nextSkills = apply_skill_operation(decode_agent_skills($a), $op, $args, $u['tenant_id']);
            $names = array_map(fn($s) => $s['name'] . (($s['enabled'] ?? true) ? '' : ' (off)'), $nextSkills);
            $summary = "Apply skill change ($op) on {$a['name']}. Active skills: " . ($names ? implode(', ', $names) : 'none') . '.';
            return mcp_create_proposal($ctx, $a['id'], 'skills', "Update skills: {$a['name']}", $summary, [
                'agent_name' => $a['name'],
                'operation' => $op,
                'skills' => $nextSkills,
            ]);

        case 'propose_manage_features':
            $a = mcp_resolve_agent((string)($args['agent'] ?? ''), $u);
            $incoming = $args['features'] ?? null;
            if (!is_array($incoming) || $incoming === []) {
                api_fail(422, 'Provide features to update.');
            }
            $merged = array_merge(decode_agent_features($a), $incoming);
            if (array_key_exists('welcome_message', $merged) && trim((string)$merged['welcome_message']) === '') {
                unset($merged['welcome_message']);
            }
            [$cleanFeatures, $ftErr] = validate_features($merged);
            if ($cleanFeatures === null) {
                api_fail(422, $ftErr ?? 'Invalid features');
            }
            assert_tools_allowed($u['tenant_id'], $cleanFeatures, decode_agent_features($a));
            $summary = "Update features (" . implode(', ', array_keys($incoming)) . ") on {$a['name']}.";
            return mcp_create_proposal($ctx, $a['id'], 'features', "Update features: {$a['name']}", $summary, [
                'agent_name' => $a['name'],
                'features' => (object)$cleanFeatures,
            ]);

        case 'propose_switch_agent':
            $a = mcp_resolve_agent((string)($args['agent'] ?? ''), $u);
            $on = $args['enabled'] ?? null;
            if (!is_bool($on)) {
                api_fail(422, 'enabled must be boolean.');
            }
            $jobType = switch_job_type($a['state'], $on);
            if ($jobType === null) {
                api_fail(409, "{$a['name']} is already " . ($on ? 'on' : 'off') . '.');
            }
            $label = $on ? 'Turn On' : 'Turn Off';
            return mcp_create_proposal($ctx, $a['id'], 'switch', "$label: {$a['name']}", "$label agent {$a['name']} ({$a['channel_account']}).", [
                'agent_name' => $a['name'],
                'enabled' => $on,
            ]);

        case 'propose_redeploy_agent':
            $a = mcp_resolve_agent((string)($args['agent'] ?? ''), $u);
            return mcp_create_proposal($ctx, $a['id'], 'redeploy', "Redeploy: {$a['name']}", "Rebuild and restart {$a['name']} keeping its data volume.", [
                'agent_name' => $a['name'],
            ]);

        case 'propose_delete_agent':
            $a = mcp_resolve_agent((string)($args['agent'] ?? ''), $u);
            return mcp_create_proposal($ctx, $a['id'], 'delete', "Delete agent: {$a['name']}", "Permanently stop {$a['name']} ({$a['channel_account']}) and remove its container, volume, and bot token.", [
                'agent_name' => $a['name'],
            ]);

        case 'list_connected_apps':
            return connectors_summary($u);

        case 'github_list_repos':
            return connectors_github_action($u, 'list_repos', ['limit' => (int)($args['limit'] ?? 15)]);

        case 'github_list_issues':
            return connectors_github_action($u, 'list_issues', [
                'repo' => (string)($args['repo'] ?? ''),
                'state' => (string)($args['state'] ?? 'open'),
                'limit' => (int)($args['limit'] ?? 15),
            ]);

        case 'github_create_issue':
            return connectors_github_action($u, 'create_issue', [
                'repo' => (string)($args['repo'] ?? ''),
                'title' => (string)($args['title'] ?? ''),
                'body' => (string)($args['body'] ?? ''),
            ]);

        case 'github_read_file':
            return connectors_github_action($u, 'read_file', [
                'repo' => (string)($args['repo'] ?? ''),
                'path' => (string)($args['path'] ?? ''),
                'ref' => (string)($args['ref'] ?? ''),
            ]);

        case 'email_list_recent':
            return connectors_email_list($u, (int)($args['limit'] ?? 8));

        case 'propose_send_email':
            $to = trim((string)($args['to'] ?? ''));
            $subject = trim((string)($args['subject'] ?? ''));
            $emailBody = trim((string)($args['body'] ?? ''));
            if ($to === '' || preg_match('/[\r\n\0]/', $to) || filter_var($to, FILTER_VALIDATE_EMAIL) === false) {
                api_fail(422, 'Specify a valid recipient email address.');
            }
            if ($subject === '' || preg_match('/[\r\n\0]/', $subject) || mb_strlen($subject) > 200) {
                api_fail(422, 'Subject must be 1–200 characters on a single line.');
            }
            if ($emailBody === '' || mb_strlen($emailBody) > 10000) {
                api_fail(422, 'Email body must be 1–10000 characters.');
            }
            $summary = connectors_summary($u);
            if (empty($summary['email']['configured'])) {
                api_fail(409, 'Email is not connected yet. Open Connect apps to connect Email (SMTP/IMAP) first.');
            }
            return mcp_create_proposal($ctx, null, 'email_send', "Send email: $subject", "Send email from {$summary['email']['account']} to $to.", [
                'to' => $to,
                'subject' => $subject,
                'body' => redact($emailBody),
            ]);

        case 'workflow_list':
            return ['workflows' => workflow_list($u)];

        case 'workflow_get':
            $wfRow = wf_resolve((string)($args['workflow'] ?? ''), $u);
            $wf = workflow_get((string)$wfRow['id'], $u);
            return [
                'workflow' => $wf,
                'validation' => workflow_validate_graph($wf['graph'], wf_agents_map($u), $enabledProviders),
            ];

        case 'workflow_create':
            $wf = workflow_create($u, [
                'name' => (string)($args['name'] ?? 'New Workflow'),
                'description' => (string)($args['description'] ?? ''),
                'template_id' => !empty($args['template_id']) ? (string)$args['template_id'] : null,
                'graph' => is_array($args['graph'] ?? null) ? $args['graph'] : null,
            ]);
            if (isset($GLOBALS['af_turn_wf_events']) && is_array($GLOBALS['af_turn_wf_events'])) {
                $GLOBALS['af_turn_wf_events'][] = ['tool' => 'workflow_create', 'workflow_id' => $wf['id'], 'ops' => [['op' => 'set_graph']]];
            }
            return ['status' => 'created', 'workflow' => $wf];

        case 'workflow_apply_ops':
            $wfRow = wf_resolve((string)($args['workflow'] ?? ''), $u);
            $ops = $args['ops'] ?? null;
            if (!is_array($ops) || $ops === []) {
                api_fail(422, 'Provide a non-empty ops array.');
            }
            if (!empty($args['require_approval'])) {
                return mcp_create_proposal($ctx, null, 'workflow', "Update workflow: {$wfRow['name']}", "Apply " . count($ops) . " graph operation(s) to '{$wfRow['name']}'.", [
                    'workflow_id' => (string)$wfRow['id'],
                    'workflow_name' => (string)$wfRow['name'],
                    'mode' => 'ops',
                    'ops' => $ops,
                ]);
            }
            $res = workflow_patch_ops((string)$wfRow['id'], $u, $ops);
            if (isset($GLOBALS['af_turn_wf_events']) && is_array($GLOBALS['af_turn_wf_events'])) {
                $GLOBALS['af_turn_wf_events'][] = ['tool' => 'workflow_apply_ops', 'workflow_id' => (string)$wfRow['id'], 'ops' => $ops];
            }
            return ['status' => 'applied', 'workflow_id' => (string)$wfRow['id'], 'applied' => $res['applied'], 'validation' => $res['validation'], 'version' => $res['workflow']['version']];

        case 'workflow_set_graph':
            $wfRow = wf_resolve((string)($args['workflow'] ?? ''), $u);
            $g = $args['graph'] ?? null;
            if (!is_array($g)) {
                api_fail(422, 'Provide a graph object with nodes, edges, and groups.');
            }
            if (!empty($args['require_approval'])) {
                return mcp_create_proposal($ctx, null, 'workflow', "Replace graph: {$wfRow['name']}", "Replace nodes & edges of '{$wfRow['name']}'.", [
                    'workflow_id' => (string)$wfRow['id'],
                    'workflow_name' => (string)$wfRow['name'],
                    'mode' => 'set_graph',
                    'graph' => $g,
                ]);
            }
            $saved = workflow_save((string)$wfRow['id'], $u, ['graph' => $g]);
            if (isset($GLOBALS['af_turn_wf_events']) && is_array($GLOBALS['af_turn_wf_events'])) {
                $GLOBALS['af_turn_wf_events'][] = ['tool' => 'workflow_set_graph', 'workflow_id' => (string)$saved['id'], 'ops' => [['op' => 'set_graph']]];
            }
            return ['status' => 'updated', 'workflow_id' => (string)$saved['id'], 'version' => $saved['version'], 'validation' => workflow_validate_graph($saved['graph'], wf_agents_map($u), $enabledProviders)];

        case 'workflow_validate':
            $wfRow = wf_resolve((string)($args['workflow'] ?? ''), $u);
            $g = json_decode((string)$wfRow['graph'], true) ?: [];
            if (isset($GLOBALS['af_turn_wf_events']) && is_array($GLOBALS['af_turn_wf_events'])) {
                $GLOBALS['af_turn_wf_events'][] = ['tool' => 'workflow_validate', 'workflow_id' => (string)$wfRow['id'], 'ops' => [['op' => 'validate']]];
            }
            return workflow_validate_graph($g, wf_agents_map($u), $enabledProviders);

        case 'workflow_sync_knowledge':
            $wfRow = wf_resolve((string)($args['workflow'] ?? ''), $u);
            $syncRes = workflow_sync_knowledge_endpoints((string)$wfRow['id'], $u, !empty($args['force_redeploy']));
            if (isset($GLOBALS['af_turn_wf_events']) && is_array($GLOBALS['af_turn_wf_events'])) {
                $GLOBALS['af_turn_wf_events'][] = ['tool' => 'workflow_sync_knowledge', 'workflow_id' => (string)$wfRow['id'], 'ops' => [['op' => 'sync_knowledge']]];
            }
            return $syncRes;

        case 'workflow_run':
            $wfRow = wf_resolve((string)($args['workflow'] ?? ''), $u);
            $mode = in_array((string)($args['mode'] ?? 'dry_run'), ['live', 'dry_run', 'sync_knowledge', 'from_node'], true)
                ? (string)($args['mode'] ?? 'dry_run')
                : 'dry_run';
            $runRes = workflow_execute((string)$wfRow['id'], $u, [
                'mode' => $mode,
                'input' => (string)($args['input'] ?? ''),
                'start_node_id' => is_string($args['start_node_id'] ?? null) ? $args['start_node_id'] : null,
            ], $enabledProviders);
            if (isset($GLOBALS['af_turn_wf_events']) && is_array($GLOBALS['af_turn_wf_events'])) {
                $GLOBALS['af_turn_wf_events'][] = ['tool' => 'workflow_run', 'workflow_id' => (string)$wfRow['id'], 'ops' => [['op' => 'run', 'mode' => $mode]]];
            }
            return $runRes;

        default:
            api_fail(404, "Unknown MCP tool: $name");
    }
}

/** Handles one JSON-RPC 2.0 MCP message and returns ['status' => int, 'body' => ?array]. */
function handle_mcp_payload(array $rpc, ?array $ctxOverride = null): array
{
    $id = $rpc['id'] ?? null;
    $method = (string)($rpc['method'] ?? '');
    $params = is_array($rpc['params'] ?? null) ? $rpc['params'] : [];

    if ($id === null && str_starts_with($method, 'notifications/')) {
        return ['status' => 202, 'body' => null];
    }

    $ok = fn(mixed $result) => ['status' => 200, 'body' => ['jsonrpc' => '2.0', 'id' => $id, 'result' => $result]];
    $err = fn(int $code, string $msg) => ['status' => 200, 'body' => ['jsonrpc' => '2.0', 'id' => $id, 'error' => ['code' => $code, 'message' => $msg]]];

    switch ($method) {
        case 'initialize':
            $reqVersion = (string)($params['protocolVersion'] ?? '2025-03-26');
            $supported = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
            $version = in_array($reqVersion, $supported, true) ? $reqVersion : '2025-03-26';
            return $ok([
                'protocolVersion' => $version,
                'capabilities' => ['tools' => new stdClass()],
                'serverInfo' => ['name' => 'agent-factory-mcp', 'version' => '1.0.0'],
            ]);
        case 'ping':
            return $ok(new stdClass());
        case 'tools/list':
            return $ok(['tools' => af_mcp_tools()]);
        case 'tools/call':
            $toolName = (string)($params['name'] ?? '');
            $toolArgs = is_array($params['arguments'] ?? null) ? $params['arguments'] : [];
            try {
                $res = mcp_call_tool($toolName, $toolArgs, $ctxOverride);
                return $ok([
                    'content' => [['type' => 'text', 'text' => json_encode($res, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)]],
                    'isError' => false,
                ]);
            } catch (HttpError $e) {
                return $ok([
                    'content' => [['type' => 'text', 'text' => $e->getMessage()]],
                    'isError' => true,
                ]);
            }
        default:
            return $err(-32601, "Method not found: $method");
    }
}
