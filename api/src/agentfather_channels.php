<?php
declare(strict_types=1);
/*
 * Agent Father remote channel management & inbound message bridge (Telegram & WhatsApp).
 * Keeps secrets in the broker/channels gateway and stores only non-secret access policies in Postgres.
 */

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/agentfather_hermes.php';

const AF_CHANNEL_NAMES = ['telegram', 'whatsapp'];
const AF_TELEGRAM_ACCESS_MODES = ['pairing', 'allowlist', 'open'];
const AF_WHATSAPP_ACCESS_MODES = ['self_chat', 'allowlist', 'open'];

function af_channels_authorize(?string $provided): bool
{
    $expected = getenv('CHANNELS_TOKEN');
    if (!is_string($expected) || is_weak_secret($expected, 16)) {
        return false;
    }
    return verify_csrf_token($expected, $provided);
}

/**
 * The Telegram bot and the WhatsApp session of Agent Father are the platform's own (one gateway for the
 * server): they act for the platform owner's account (OWNER_EMAIL), never for another account.
 */
function af_channel_owner_user(): array
{
    $email = strtolower(trim((string)(getenv('OWNER_EMAIL') ?: 'owner@acme.test')));
    $u = q1('SELECT id, tenant_id, email, role FROM users WHERE email=?', $email);
    if (!$u) {
        api_fail(409, 'Platform owner account is not initialized yet.');
    }
    return $u;
}

function af_normalize_telegram_users(mixed $raw): array
{
    if (is_string($raw)) {
        $raw = preg_split('/[\s,;]+/', trim($raw)) ?: [];
    }
    if (!is_array($raw)) {
        api_fail(422, 'Allowed Telegram users must be a list of numeric user IDs.');
    }
    $clean = [];
    foreach ($raw as $item) {
        $id = trim((string)$item);
        if ($id === '') {
            continue;
        }
        if (!preg_match('/^\d{3,15}$/', $id)) {
            api_fail(422, "Invalid Telegram user ID '$id'. Use numeric IDs from @userinfobot.");
        }
        $clean[$id] = $id;
    }
    if (count($clean) > 50) {
        api_fail(422, 'At most 50 allowed Telegram users.');
    }
    return array_values($clean);
}

function af_normalize_whatsapp_users(mixed $raw): array
{
    if (is_string($raw)) {
        $raw = preg_split('/[\r\n,;]+/', trim($raw)) ?: [];
    }
    if (!is_array($raw)) {
        api_fail(422, 'Allowed WhatsApp numbers must be a list.');
    }
    $clean = [];
    foreach ($raw as $item) {
        $trimmed = trim((string)$item);
        if ($trimmed === '') {
            continue;
        }
        $digits = preg_replace('/\D+/', '', $trimmed);
        if (!preg_match('/^\d{7,15}$/', (string)$digits)) {
            api_fail(422, 'WhatsApp phone numbers must have 7–15 digits including country code (e.g. 201012345678).');
        }
        $clean[$digits] = $digits;
    }
    if (count($clean) > 50) {
        api_fail(422, 'At most 50 allowed WhatsApp numbers.');
    }
    return array_values($clean);
}

function af_channel_policy_row(array $u, string $channel): array
{
    if (!in_array($channel, AF_CHANNEL_NAMES, true)) {
        api_fail(404, 'Unknown channel');
    }
    $row = q1(
        'SELECT * FROM agentfather_channels WHERE tenant_id=? AND user_id=? AND channel=?',
        $u['tenant_id'],
        $u['id'],
        $channel
    );
    if (!$row) {
        $defaultMode = $channel === 'telegram' ? 'pairing' : 'self_chat';
        $pairingToken = $channel === 'telegram' ? bin2hex(random_bytes(16)) : null;
        q(
            "INSERT INTO agentfather_channels(tenant_id, user_id, channel, access_mode, allowed_users, paired_users, pairing_token)
             VALUES (?,?,?,?,'[]'::jsonb,'[]'::jsonb,?) ON CONFLICT DO NOTHING",
            $u['tenant_id'],
            $u['id'],
            $channel,
            $defaultMode,
            $pairingToken
        );
        $row = q1(
            'SELECT * FROM agentfather_channels WHERE tenant_id=? AND user_id=? AND channel=?',
            $u['tenant_id'],
            $u['id'],
            $channel
        );
    }
    $row['allowed_users'] = is_string($row['allowed_users']) ? (json_decode($row['allowed_users'], true) ?: []) : (array)$row['allowed_users'];
    $row['paired_users'] = is_string($row['paired_users']) ? (json_decode($row['paired_users'], true) ?: []) : (array)$row['paired_users'];
    if ($channel === 'telegram' && empty($row['pairing_token'])) {
        $tok = bin2hex(random_bytes(16));
        q(
            'UPDATE agentfather_channels SET pairing_token=?, updated_at=now() WHERE tenant_id=? AND user_id=? AND channel=?',
            $tok,
            $u['tenant_id'],
            $u['id'],
            'telegram'
        );
        $row['pairing_token'] = $tok;
    }
    return $row;
}

function af_channels_status(array $u): array
{
    try {
        $gw = broker('GET', '/agentfather/channels');
    } catch (StepError) {
        api_fail(502, 'Deployment broker unreachable');
    }
    $tgPolicy = af_channel_policy_row($u, 'telegram');
    $waPolicy = af_channel_policy_row($u, 'whatsapp');

    $reachable = (bool)($gw['gateway_reachable'] ?? false);
    $tg = is_array($gw['telegram'] ?? null) ? $gw['telegram'] : [];
    $wa = is_array($gw['whatsapp'] ?? null) ? $gw['whatsapp'] : [];

    $tgConfigured = (bool)($tg['configured'] ?? false);
    $tgUser = is_string($tg['username'] ?? null) ? $tg['username'] : '';
    $tgRunning = (bool)($tg['running'] ?? false);
    $tgActive = $tgConfigured && $tgUser !== '' && $reachable && $tgRunning;
    $tgLink = null;
    if ($tgConfigured && $tgUser !== '') {
        $tgLink = $tgPolicy['access_mode'] === 'pairing' && !empty($tgPolicy['pairing_token'])
            ? "https://t.me/{$tgUser}?start={$tgPolicy['pairing_token']}"
            : "https://t.me/{$tgUser}";
    }

    $waConnected = (bool)($wa['connected'] ?? false);
    $waPhone = is_string($wa['phone'] ?? null) ? preg_replace('/\D+/', '', $wa['phone']) : '';
    $waActive = $reachable && $waConnected && $waPhone !== '';
    $waLink = $waActive ? "https://wa.me/{$waPhone}" : null;

    return [
        'gateway_reachable' => $reachable,
        'telegram' => [
            'configured' => $tgConfigured,
            'active' => $tgActive,
            'running' => $tgRunning,
            'bot_username' => $tgUser !== '' ? $tgUser : null,
            'account' => $tg['account'] ?? null,
            'deep_link' => $tgLink,
            'access_mode' => $tgPolicy['access_mode'],
            'allowed_users' => $tgPolicy['allowed_users'],
            'paired_users' => $tgPolicy['paired_users'],
            'last_error' => $tg['last_error'] ?? null,
        ],
        'whatsapp' => [
            'status' => (string)($wa['status'] ?? 'disconnected'),
            'connected' => $waConnected,
            'active' => $waActive,
            'qr' => $wa['qr'] ?? null,
            'phone' => $waPhone !== '' ? $waPhone : null,
            'name' => $wa['name'] ?? null,
            'deep_link' => $waLink,
            'access_mode' => $waPolicy['access_mode'],
            'allowed_users' => $waPolicy['allowed_users'],
            'error' => $wa['error'] ?? null,
        ],
    ];
}

function af_channels_update_telegram(array $u, array $body): array
{
    $allowedKeys = ['key', 'access_mode', 'allowed_users'];
    if ($extra = array_diff(array_keys($body), $allowedKeys)) {
        api_fail(422, 'Unknown fields: ' . implode(', ', $extra));
    }
    $policy = af_channel_policy_row($u, 'telegram');
    $mode = array_key_exists('access_mode', $body)
        ? trim((string)$body['access_mode'])
        : $policy['access_mode'];
    if (!in_array($mode, AF_TELEGRAM_ACCESS_MODES, true)) {
        api_fail(422, 'Invalid Telegram access mode.');
    }
    $allowedUsers = array_key_exists('allowed_users', $body)
        ? af_normalize_telegram_users($body['allowed_users'])
        : $policy['allowed_users'];

    $hasKey = array_key_exists('key', $body) && is_string($body['key']) && trim($body['key']) !== '';
    if ($hasKey) {
        $key = trim((string)$body['key']);
        if (strlen($key) > 400) {
            api_fail(422, 'Invalid Telegram bot token.');
        }
        try {
            broker('PUT', '/agentfather/channels/telegram', ['value' => $key]);
        } catch (StepError $e) {
            $code = $e->getCode();
            api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
        }
        event($u['tenant_id'], null, 'af_telegram_connected', 'completed');
    }

    q(
        'UPDATE agentfather_channels SET access_mode=?, allowed_users=?::jsonb, updated_at=now() WHERE tenant_id=? AND user_id=? AND channel=?',
        $mode,
        json_encode($allowedUsers),
        $u['tenant_id'],
        $u['id'],
        'telegram'
    );
    if (!$hasKey) {
        event($u['tenant_id'], null, 'af_telegram_policy_updated', 'completed', $mode);
    }
    return af_channels_status($u);
}

function af_channels_rotate_telegram_link(array $u): array
{
    af_channel_policy_row($u, 'telegram');
    q(
        'UPDATE agentfather_channels SET pairing_token=?, updated_at=now() WHERE tenant_id=? AND user_id=? AND channel=?',
        bin2hex(random_bytes(16)),
        $u['tenant_id'],
        $u['id'],
        'telegram'
    );
    return af_channels_status($u);
}

function af_channels_revoke_telegram_user(array $u, string $tgUserId): array
{
    if (!preg_match('/^\d{3,15}$/', $tgUserId)) {
        api_fail(422, 'Invalid Telegram user ID.');
    }
    $policy = af_channel_policy_row($u, 'telegram');
    $remaining = array_values(array_filter(
        $policy['paired_users'],
        fn($p) => is_array($p) && (string)($p['id'] ?? '') !== $tgUserId
    ));
    q(
        'UPDATE agentfather_channels SET paired_users=?::jsonb, updated_at=now() WHERE tenant_id=? AND user_id=? AND channel=?',
        json_encode($remaining, JSON_UNESCAPED_UNICODE),
        $u['tenant_id'],
        $u['id'],
        'telegram'
    );
    return af_channels_status($u);
}

function af_channels_disconnect_telegram(array $u): array
{
    try {
        broker('DELETE', '/agentfather/channels/telegram');
    } catch (StepError $e) {
        api_fail(502, $e->getMessage());
    }
    q(
        "UPDATE agentfather_channels SET paired_users='[]'::jsonb, pairing_token=?, updated_at=now() WHERE tenant_id=? AND user_id=? AND channel=?",
        bin2hex(random_bytes(16)),
        $u['tenant_id'],
        $u['id'],
        'telegram'
    );
    event($u['tenant_id'], null, 'af_telegram_disconnected', 'completed');
    return af_channels_status($u);
}

function af_channels_connect_whatsapp(array $u, array $body): array
{
    $allowedKeys = ['access_mode', 'allowed_users', 'reset'];
    if ($extra = array_diff(array_keys($body), $allowedKeys)) {
        api_fail(422, 'Unknown fields: ' . implode(', ', $extra));
    }
    $policy = af_channel_policy_row($u, 'whatsapp');
    $mode = array_key_exists('access_mode', $body)
        ? trim((string)$body['access_mode'])
        : $policy['access_mode'];
    if (!in_array($mode, AF_WHATSAPP_ACCESS_MODES, true)) {
        api_fail(422, 'Invalid WhatsApp access mode.');
    }
    $allowedUsers = array_key_exists('allowed_users', $body)
        ? af_normalize_whatsapp_users($body['allowed_users'])
        : $policy['allowed_users'];

    q(
        'UPDATE agentfather_channels SET access_mode=?, allowed_users=?::jsonb, updated_at=now() WHERE tenant_id=? AND user_id=? AND channel=?',
        $mode,
        json_encode($allowedUsers),
        $u['tenant_id'],
        $u['id'],
        'whatsapp'
    );

    try {
        broker('POST', '/agentfather/channels/whatsapp/connect', [
            'reset' => (bool)($body['reset'] ?? true),
            'access_mode' => $mode,
            'allowed_users' => $allowedUsers,
        ], [], 30);
    } catch (StepError $e) {
        $code = $e->getCode();
        api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'af_whatsapp_connect_requested', 'completed', $mode);
    return af_channels_status($u);
}

function af_channels_update_whatsapp(array $u, array $body): array
{
    $allowedKeys = ['access_mode', 'allowed_users'];
    if ($extra = array_diff(array_keys($body), $allowedKeys)) {
        api_fail(422, 'Unknown fields: ' . implode(', ', $extra));
    }
    $policy = af_channel_policy_row($u, 'whatsapp');
    $mode = array_key_exists('access_mode', $body)
        ? trim((string)$body['access_mode'])
        : $policy['access_mode'];
    if (!in_array($mode, AF_WHATSAPP_ACCESS_MODES, true)) {
        api_fail(422, 'Invalid WhatsApp access mode.');
    }
    $allowedUsers = array_key_exists('allowed_users', $body)
        ? af_normalize_whatsapp_users($body['allowed_users'])
        : $policy['allowed_users'];

    q(
        'UPDATE agentfather_channels SET access_mode=?, allowed_users=?::jsonb, updated_at=now() WHERE tenant_id=? AND user_id=? AND channel=?',
        $mode,
        json_encode($allowedUsers),
        $u['tenant_id'],
        $u['id'],
        'whatsapp'
    );
    try {
        broker('PUT', '/agentfather/channels/whatsapp/policy', [
            'access_mode' => $mode,
            'allowed_users' => $allowedUsers,
        ]);
    } catch (StepError $e) {
        $code = $e->getCode();
        api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'af_whatsapp_policy_updated', 'completed', $mode);
    return af_channels_status($u);
}

function af_channels_disconnect_whatsapp(array $u): array
{
    try {
        broker('DELETE', '/agentfather/channels/whatsapp');
    } catch (StepError $e) {
        api_fail(502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'af_whatsapp_disconnected', 'completed');
    return af_channels_status($u);
}

function af_channels_internal_policy(): array
{
    $u = af_channel_owner_user();
    $wa = af_channel_policy_row($u, 'whatsapp');
    return [
        'whatsapp' => [
            'access_mode' => $wa['access_mode'],
            'allowed_users' => $wa['allowed_users'],
        ],
    ];
}

function af_channel_authorize_sender(array $u, string $channel, array $req): array
{
    if (!in_array($channel, AF_CHANNEL_NAMES, true)) {
        api_fail(422, 'Unsupported channel');
    }
    $senderId = trim((string)($req['sender_id'] ?? ''));
    if ($senderId === '') {
        api_fail(403, 'Sender identity missing');
    }

    if ($channel === 'whatsapp') {
        $policy = af_channel_policy_row($u, 'whatsapp');
        $mode = $policy['access_mode'];
        $isSelfChat = (bool)($req['is_self_chat'] ?? false);
        if ($mode === 'open') {
            return ['authorized' => true, 'paired_now' => false];
        }
        if ($mode === 'self_chat') {
            if (!$isSelfChat) {
                api_fail(403, 'WhatsApp is set to self-chat only.');
            }
            return ['authorized' => true, 'paired_now' => false];
        }
        $digits = preg_replace('/\D+/', '', $senderId);
        if ($isSelfChat || ($digits !== '' && in_array($digits, $policy['allowed_users'], true))) {
            return ['authorized' => true, 'paired_now' => false];
        }
        api_fail(403, 'This WhatsApp number is not in the Agent Father allowlist.');
    }

    // Telegram authorization (+ optional one-click pairing token from dashboard deep link)
    $startToken = is_string($req['start_token'] ?? null) ? trim($req['start_token']) : '';
    $pdo = pdo();
    $ownTx = !$pdo->inTransaction();
    if ($ownTx) {
        $pdo->beginTransaction();
    }
    try {
        af_channel_policy_row($u, 'telegram');
        $row = q1(
            'SELECT * FROM agentfather_channels WHERE tenant_id=? AND user_id=? AND channel=? FOR UPDATE',
            $u['tenant_id'],
            $u['id'],
            'telegram'
        );
        $mode = (string)$row['access_mode'];
        $allowed = is_string($row['allowed_users']) ? (json_decode($row['allowed_users'], true) ?: []) : (array)$row['allowed_users'];
        $paired = is_string($row['paired_users']) ? (json_decode($row['paired_users'], true) ?: []) : (array)$row['paired_users'];
        $pairingToken = (string)($row['pairing_token'] ?? '');

        $pairedIds = array_map(fn($p) => (string)($p['id'] ?? ''), array_filter($paired, 'is_array'));
        $pairedNow = false;

        if ($startToken !== '' && $pairingToken !== '' && hash_equals($pairingToken, $startToken) && $mode !== 'allowlist') {
            if (!in_array($senderId, $pairedIds, true)) {
                $paired[] = [
                    'id' => $senderId,
                    'username' => trim((string)($req['sender_username'] ?? '')),
                    'name' => mb_substr(trim((string)($req['sender_name'] ?? '')), 0, 80),
                    'paired_at' => gmdate(DATE_ATOM),
                ];
                $paired = array_slice($paired, -50);
                $pairedIds[] = $senderId;
                $pairedNow = true;
            }
            $nextToken = bin2hex(random_bytes(16));
            q(
                'UPDATE agentfather_channels SET paired_users=?::jsonb, pairing_token=?, updated_at=now() WHERE tenant_id=? AND user_id=? AND channel=?',
                json_encode($paired, JSON_UNESCAPED_UNICODE),
                $nextToken,
                $u['tenant_id'],
                $u['id'],
                'telegram'
            );
            event($u['tenant_id'], null, 'af_telegram_user_paired', 'completed', $senderId);
        }

        if ($ownTx) {
            $pdo->commit();
        }

        if ($mode === 'open') {
            return ['authorized' => true, 'paired_now' => $pairedNow];
        }
        if ($mode === 'allowlist') {
            if (in_array($senderId, $allowed, true)) {
                return ['authorized' => true, 'paired_now' => false];
            }
            api_fail(403, "🔒 Access restricted. Ask the owner to add your Telegram ID ($senderId) in Model providers.");
        }
        if (in_array($senderId, $allowed, true) || in_array($senderId, $pairedIds, true)) {
            return ['authorized' => true, 'paired_now' => $pairedNow];
        }
        api_fail(403, "🔒 Access restricted. Click the Telegram button inside Agent Factory → Agent Father to pair your account, or add your Telegram ID ($senderId) in Model providers.");
    } catch (Throwable $e) {
        if ($ownTx && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

function af_channels_chat_title(string $channel, array $req): string
{
    $label = $channel === 'telegram' ? 'Telegram' : 'WhatsApp';
    $uname = trim((string)($req['sender_username'] ?? ''));
    $name = trim((string)($req['sender_name'] ?? ''));
    $sid = trim((string)($req['sender_id'] ?? ''));
    if ($uname !== '') {
        return "$label · @" . ltrim($uname, '@');
    }
    if ($name !== '') {
        return "$label · " . mb_substr($name, 0, 32);
    }
    return $sid !== '' ? "$label · $sid" : $label;
}

function af_channels_get_or_create_chat(array $u, string $channel, string $externalChatId, string $title): array
{
    $row = q1(
        'SELECT * FROM agentfather_chats WHERE tenant_id=? AND user_id=? AND channel=? AND external_chat_id=? LIMIT 1',
        $u['tenant_id'],
        $u['id'],
        $channel,
        $externalChatId
    );
    if ($row) {
        return $row;
    }
    try {
        return af_chat_create($u, $channel, $externalChatId, $title);
    } catch (PDOException $e) {
        if ((string)$e->getCode() === '23505') {
            $again = q1(
                'SELECT * FROM agentfather_chats WHERE tenant_id=? AND user_id=? AND channel=? AND external_chat_id=? LIMIT 1',
                $u['tenant_id'],
                $u['id'],
                $channel,
                $externalChatId
            );
            if ($again) {
                return $again;
            }
        }
        throw $e;
    }
}

function af_channels_handle_turn(array $req): array
{
    $channel = trim((string)($req['channel'] ?? ''));
    $extChatId = trim((string)($req['external_chat_id'] ?? ''));
    $rawMsg = (string)($req['message'] ?? '');
    $msg = trim(redact($rawMsg));
    if (!in_array($channel, AF_CHANNEL_NAMES, true) || $extChatId === '') {
        api_fail(422, 'Invalid channel turn request');
    }
    if ($msg === '') {
        api_fail(422, 'Empty message');
    }

    $u = af_channel_owner_user();
    $auth = af_channel_authorize_sender($u, $channel, $req);
    $title = af_channels_chat_title($channel, $req);
    $lower = strtolower($msg);

    if ($auth['paired_now'] && $lower === '/start') {
        $chat = af_channels_get_or_create_chat($u, $channel, $extChatId, $title);
        return [
            'ok' => true,
            'chat_id' => $chat['id'],
            'paired_now' => true,
            'reply' => "✅ Connected! You are now paired with **Agent Father**.\n\nAsk me anything to inspect, create, edit, switch, or manage your AI agents — or send `/agents` or `/new` anytime.",
            'pending_question' => null,
            'pending_proposals' => [],
        ];
    }

    if ($lower === '/start' || $lower === '/help') {
        $chat = af_channels_get_or_create_chat($u, $channel, $extChatId, $title);
        return [
            'ok' => true,
            'chat_id' => $chat['id'],
            'reply' => "⚡ **Agent Father** is ready.\n\nYou can manage your Agent Factory naturally in any language, or use:\n- `/agents` — list all agents & states\n- `/new` — start a fresh conversation\n- `/help` — show this help",
            'pending_question' => null,
            'pending_proposals' => [],
        ];
    }

    if (in_array($lower, ['/new', '/newchat', '/reset'], true)) {
        q(
            'UPDATE agentfather_chats SET external_chat_id=NULL, pending_question=NULL, updated_at=now() WHERE tenant_id=? AND user_id=? AND channel=? AND external_chat_id=?',
            $u['tenant_id'],
            $u['id'],
            $channel,
            $extChatId
        );
        $chat = af_chat_create($u, $channel, $extChatId, $title);
        return [
            'ok' => true,
            'chat_id' => $chat['id'],
            'reply' => '🆕 Started a fresh Agent Father session. What would you like to build or update?',
            'pending_question' => null,
            'pending_proposals' => [],
        ];
    }

    if ($lower === '/agents') {
        $chat = af_channels_get_or_create_chat($u, $channel, $extChatId, $title);
        $rows = q("SELECT name, state, runtime, model, channel_account FROM agents WHERE tenant_id=? AND state <> 'deleted' ORDER BY created_at DESC", $u['tenant_id']);
        if ($rows === []) {
            $text = 'No agents created yet. Tell me what kind of agent you want to build!';
        } else {
            $lines = ['**Your Agents:**'];
            foreach ($rows as $a) {
                $acct = $a['channel_account'] ?: '—';
                $lines[] = "• **{$a['name']}** (`{$a['state']}`) — {$a['runtime']} · {$a['model']} · {$acct}";
            }
            $text = implode("\n", $lines);
        }
        return [
            'ok' => true,
            'chat_id' => $chat['id'],
            'reply' => $text,
            'pending_question' => null,
            'pending_proposals' => [],
        ];
    }

    $chat = af_channels_get_or_create_chat($u, $channel, $extChatId, $title);
    if (!array_key_exists('af_enabled_providers', $GLOBALS) && function_exists('enabled_providers')) {
        $GLOBALS['af_enabled_providers'] = enabled_providers();
    }
    $out = af_chat_send_message($chat['id'], $u, $msg);

    $msgs = $out['messages'] ?? [];
    $lastReply = 'Done.';
    for ($i = count($msgs) - 1; $i >= 0; $i--) {
        if (($msgs[$i]['role'] ?? '') === 'assistant') {
            $lastReply = (string)$msgs[$i]['content'];
            break;
        }
    }
    $pendingProposals = array_values(array_filter(
        $out['proposals'] ?? [],
        fn($p) => is_array($p) && ($p['status'] ?? '') === 'pending'
    ));

    return [
        'ok' => true,
        'chat_id' => $out['id'],
        'reply' => $lastReply,
        'pending_question' => $out['pending_question'],
        'pending_proposals' => $pendingProposals,
    ];
}

function af_channels_handle_proposal(string $proposalId, string $action, array $req): array
{
    $channel = trim((string)($req['channel'] ?? ''));
    if (!in_array($channel, AF_CHANNEL_NAMES, true)) {
        api_fail(422, 'Invalid channel');
    }
    $u = af_channel_owner_user();
    af_channel_authorize_sender($u, $channel, $req);

    if ($action === 'apply') {
        if (!array_key_exists('af_enabled_providers', $GLOBALS) && function_exists('enabled_providers')) {
            $GLOBALS['af_enabled_providers'] = enabled_providers();
        }
        $applyBody = [];
        if (isset($req['telegram_token']) && is_string($req['telegram_token'])) {
            $applyBody['telegram_token'] = $req['telegram_token'];
        }
        return af_apply_proposal($proposalId, $u, $applyBody);
    }
    if ($action === 'reject') {
        return af_reject_proposal($proposalId, $u);
    }
    api_fail(404, 'Unknown proposal action');
}
