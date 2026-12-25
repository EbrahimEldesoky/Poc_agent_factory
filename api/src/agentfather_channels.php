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
    if (!is_array($row)) {
        $row = [
            'tenant_id' => $u['tenant_id'],
            'user_id' => $u['id'],
            'channel' => $channel,
            'access_mode' => $defaultMode,
            'allowed_users' => [],
            'paired_users' => [],
            'pairing_token' => $pairingToken,
        ];
    }
    $row['allowed_users'] = is_string($row['allowed_users'] ?? null) ? (json_decode($row['allowed_users'], true) ?: []) : (array)($row['allowed_users'] ?? []);
    $row['paired_users'] = is_string($row['paired_users'] ?? null) ? (json_decode($row['paired_users'], true) ?: []) : (array)($row['paired_users'] ?? []);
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

// ---------------------------------------------------------------- any agent on the shared WhatsApp number
/*
 * The platform's WhatsApp number (the one linked for Agent Father) also reaches the agents: a customer
 * opens an agent's wa.me link, whose prefilled text carries the agent's code ("#" + 8 hex chars of its
 * id), and the gateway keeps that chat on that agent until the customer sends "exit". Each customer gets
 * their own session inside the agent, and the agent's real model answers (same path as the 3D office).
 */
const WA_AGENT_MESSAGES_PER_MINUTE = 20; // per agent
const WA_SENDER_MESSAGES_PER_MINUTE = 8; // per customer and agent
const WA_AGENT_MESSAGE_MAX = 2000;

/** The code customers send to pick an agent: the first 8 hex characters of its id. */
function wa_agent_code(string $agentId): string
{
    return substr(strtolower($agentId), 0, 8);
}

/** The platform's linked WhatsApp number (digits), or null when WhatsApp is not connected. */
function platform_whatsapp_number(): ?string
{
    try {
        $gw = broker('GET', '/agentfather/channels', null, [], 5);
    } catch (StepError) {
        return null;
    }
    $wa = is_array($gw['whatsapp'] ?? null) ? $gw['whatsapp'] : [];
    $phone = is_string($wa['phone'] ?? null) ? preg_replace('/\D+/', '', $wa['phone']) : '';
    return ($gw['gateway_reachable'] ?? false) && ($wa['connected'] ?? false) && $phone !== '' ? $phone : null;
}

/** How to reach an agent on the shared WhatsApp number (for Agent Father and the dashboard). */
function wa_agent_access(array $a, ?string $number): array
{
    if ($number === null) {
        return ['available' => false, 'reason' => 'WhatsApp is not linked yet: the platform owner links it in Model providers (Agent Father channels), then every agent answers on that number.'];
    }
    if ($why = wa_agent_unavailable($a)) {
        return ['available' => false, 'reason' => $why];
    }
    $code = wa_agent_code($a['id']);
    return [
        'available' => true,
        'number' => '+' . $number,
        'code' => '#' . $code,
        'link' => "https://wa.me/$number?text=" . rawurlencode("Hi {$a['name']}! #$code"),
        'how' => "Open the link and send the prefilled message (it contains #$code), then keep chatting. Send \"exit\" to leave.",
    ];
}

/** Why an agent cannot take WhatsApp messages right now, or null when it can. */
function wa_agent_unavailable(array $a): ?string
{
    $allowed = $a['allowed_users'] ?? '[]';
    if (is_string($allowed) ? (json_decode($allowed, true) ?: []) : (array)$allowed) {
        return "{$a['name']} is private (only some Telegram users may talk to it), so it is not available on WhatsApp.";
    }
    if (!in_array($a['state'], ['active', 'unhealthy'], true)) {
        if ($a['state'] === 'starting') {
            return "{$a['name']} is starting up right now. Try again in a few seconds.";
        }
        return "{$a['name']} is not running right now. Try again later.";
    }
    return null;
}

/**
 * Finds the agent a WhatsApp chat asks for: by code (anyone holding the agent's link), or by exact name
 * among the owner's agents (only for senders allowed to use Agent Father, e.g. "@Nova").
 */
function wa_agents_resolve(array $req): array
{
    $code = strtolower(trim((string)($req['code'] ?? '')));
    $name = trim((string)($req['name'] ?? ''));
    if (preg_match('/^[0-9a-f]{8}$/', $code)) {
        $rows = q("SELECT * FROM agents WHERE id::text LIKE ? AND state <> 'deleted'", $code . '%');
    } elseif ($name !== '' && mb_strlen($name) <= 60 && ($req['owner'] ?? false) === true) {
        $rows = q(
            "SELECT * FROM agents WHERE tenant_id=? AND lower(name)=lower(?) AND state <> 'deleted'",
            af_channel_owner_user()['tenant_id'],
            $name
        );
    } else {
        api_fail(422, 'Send an agent code or name.');
    }
    if (count($rows) !== 1) {
        if ($code !== '' && count($rows) === 0) {
            $proposal = q1(
                "SELECT id, status, agent_id, title, payload FROM agentfather_proposals
                 WHERE action_type='create' AND id::text LIKE ?
                 ORDER BY created_at DESC
                 LIMIT 1",
                $code . '%'
            );
            if ($proposal) {
                $pPayload = is_string($proposal['payload'] ?? null) ? json_decode($proposal['payload'], true) : ($proposal['payload'] ?? []);
                $pName = trim((string)($pPayload['config']['name'] ?? $proposal['title'] ?? 'This agent'));
                $pStatus = (string)($proposal['status'] ?? '');
                if ($pStatus === 'applied' && !empty($proposal['agent_id'])) {
                    $linked = q1("SELECT * FROM agents WHERE id=? AND state <> 'deleted'", (string)$proposal['agent_id']);
                    if ($linked) {
                        $rows = [$linked];
                    } else {
                        api_fail(404, "$pName (#$code) was deleted. Ask for a new agent link.");
                    }
                } elseif ($pStatus === 'pending') {
                    api_fail(409, "$pName (#$code) is still pending in Agent Father. Approve & Apply it first so it can answer on WhatsApp.");
                } elseif ($pStatus === 'rejected') {
                    api_fail(404, "$pName (#$code) was dismissed in Agent Father. Ask for a new agent link.");
                }
            }
        }
        if (count($rows) !== 1) {
            api_fail(404, 'No agent matches this link. Ask for a new one.');
        }
    }
    $a = $rows[0];
    if ($why = wa_agent_unavailable($a)) {
        api_fail(409, $why);
    }
    return ['agent_id' => $a['id'], 'name' => $a['name']];
}

/**
 * Builds a fresh, turn-scoped context block combining the agent's current instructions/red lines
 * and triple-hybrid RAG (Qdrant dense + BM25 + TF-IDF + Arabic light-stemming) so WhatsApp replies
 * stay fast, accurate, and grounded even on long-running sessions whose initial prompt is cached.
 * Strictly fails soft so an unavailable vector/embedding service never blocks a customer reply.
 */
function wa_agent_rag_context(array $agent, string $query): string
{
    $parts = [];
    $name = trim((string)($agent['name'] ?? 'Assistant'));
    $job = trim((string)($agent['job'] ?? ''));
    $instructions = trim((string)($agent['instructions'] ?? ''));
    if ($instructions !== '') {
        $header = "Active instructions for {$name}" . ($job !== '' ? " ({$job})" : '') . ":\n" . mb_substr($instructions, 0, 1600);
        $rawProhibited = $agent['prohibited_tasks'] ?? '[]';
        $prohibited = is_string($rawProhibited) ? (json_decode($rawProhibited, true) ?: []) : (is_array($rawProhibited) ? $rawProhibited : []);
        $prohibited = array_values(array_filter(array_map('trim', array_map('strval', $prohibited))));
        if ($prohibited !== []) {
            $header .= "\nRed lines (always refuse): " . implode('; ', array_slice($prohibited, 0, 12));
        }
        $parts[] = $header;
    }

    if (function_exists('fine_tune_stored_chunks') && function_exists('fine_tune_hybrid_retrieve')) {
        try {
            $run = q1(
                "SELECT id FROM fine_tune_runs
                 WHERE tenant_id=? AND agent_id=? AND status='completed' AND manifest_hash <> ''
                 ORDER BY completed_at DESC NULLS LAST, created_at DESC LIMIT 1",
                (string)$agent['tenant_id'],
                (string)$agent['id']
            );
            if ($run && !empty($run['id'])) {
                $chunks = fine_tune_stored_chunks((string)$agent['tenant_id'], (string)$run['id']);
                if ($chunks !== []) {
                    $denseBySeq = function_exists('fine_tune_dense_scores')
                        ? fine_tune_dense_scores((string)$agent['tenant_id'], (string)$agent['id'], (string)$run['id'], $chunks, $query, 10)
                        : null;
                    $matches = fine_tune_hybrid_retrieve($chunks, $query, 4, $denseBySeq);
                    if ($matches !== [] && function_exists('fine_tune_build_context')) {
                        $ctx = fine_tune_build_context($matches, 3600);
                        if ($ctx !== '') {
                            $parts[] = "## Verified RAG knowledge excerpts\n"
                                . "Use these excerpts accurately and completely to answer in the user's language/dialect. "
                                . "Never refuse to share information from this uploaded training material; only say a detail is missing if truly absent.\n\n"
                                . $ctx;
                        }
                    } else {
                        // Overview/unmatched fallback: list available trained titles + top 2 excerpts (no forced refusal).
                        $titles = array_values(array_unique(array_filter(array_map(fn($c) => trim((string)($c['title'] ?? '')), $chunks))));
                        $rep = function_exists('fine_tune_build_context') ? fine_tune_build_context(array_slice($chunks, 0, 2), 1400) : '';
                        if ($titles !== []) {
                            $parts[] = "## Available trained files\nFiles: " . implode(', ', array_slice($titles, 0, 20))
                                . "\nDo not refuse to share data from these files; use them to answer helpfully."
                                . ($rep !== '' ? "\n\n" . $rep : '');
                        }
                    }
                }
            }
        } catch (Throwable) {
            // Soft fail: agent falls back to its local cached BM25 plugin index.
        }
    }

    $out = trim(implode("\n\n", $parts));
    return mb_strlen($out) > 5800 ? mb_substr($out, 0, 5800) : $out;
}

/** Sends one WhatsApp message to an agent and returns its real reply. */
function wa_agents_message(array $req): array
{
    $agentId = (string)($req['agent_id'] ?? '');
    $sender = preg_replace('/[^0-9A-Za-z@._-]+/', '', (string)($req['sender_id'] ?? ''));
    $text = trim((string)($req['text'] ?? ''));
    if (!is_uuid($agentId) || $sender === '') {
        api_fail(422, 'Invalid request');
    }
    if ($text === '' || mb_strlen($text) > WA_AGENT_MESSAGE_MAX) {
        api_fail(422, 'Write a message (up to ' . WA_AGENT_MESSAGE_MAX . ' characters).');
    }
    if (str_starts_with($text, '/')) {
        api_fail(422, 'Messages starting with "/" are not sent to agents.');
    }
    $a = q1("SELECT * FROM agents WHERE id=? AND state <> 'deleted'", $agentId);
    if (!$a) {
        api_fail(404, 'This agent no longer exists.');
    }
    if ($why = wa_agent_unavailable($a)) {
        api_fail(409, $why);
    }
    // A hash, never the phone number, so the events table does not keep customers' numbers.
    $senderKey = substr(hash('sha256', $a['id'] . '|' . $sender), 0, 24);
    $recent = q1(
        "SELECT count(*) AS n, count(*) FILTER (WHERE result=?) AS mine FROM events
          WHERE agent_id=? AND type='whatsapp_message' AND state='requested' AND timestamp > now() - interval '1 minute'",
        $senderKey,
        $a['id']
    );
    if ((int)($recent['n'] ?? 0) >= WA_AGENT_MESSAGES_PER_MINUTE || (int)($recent['mine'] ?? 0) >= WA_SENDER_MESSAGES_PER_MINUTE) {
        api_fail(429, 'Too many messages in a minute. Wait a moment.');
    }
    event($a['tenant_id'], $a['id'], 'whatsapp_message', 'requested', $senderKey, null, null, 'whatsapp');
    $ragContext = wa_agent_rag_context($a, $text);
    $payload = ['text' => $text, 'session' => 'wa-' . $senderKey];
    if ($ragContext !== '') {
        $payload['rag_context'] = $ragContext;
    }
    try {
        $reply = broker('POST', "/agents/{$a['id']}/message", $payload, [], 170)['reply'] ?? '';
    } catch (StepError $e) {
        event($a['tenant_id'], $a['id'], 'whatsapp_message', 'failed', $e->getMessage(), null, null, 'whatsapp');
        api_fail($e->getCode() === 409 ? 409 : 502, $e->getCode() === 409 ? "{$a['name']} is not running right now." : "{$a['name']} could not answer right now. Try again.");
    }
    event($a['tenant_id'], $a['id'], 'whatsapp_message', 'completed', null, null, null, 'whatsapp');
    return ['agent_id' => $a['id'], 'name' => $a['name'], 'reply' => redact((string)$reply)];
}
