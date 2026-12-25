<?php
declare(strict_types=1);
ini_set('display_errors', '0');
ini_set('log_errors', '1');
/* Agent Factory API. The web app talks only to this. No Docker socket, no secrets store. */

require_once __DIR__ . '/../src/config.php';
require_once __DIR__ . '/../src/db.php';
require_once __DIR__ . '/../src/jobs.php';
require_once __DIR__ . '/../src/agentfather.php';
require_once __DIR__ . '/../src/security.php';
require_once __DIR__ . '/../src/office.php';
require_once __DIR__ . '/../src/agent_ops.php';
require_once __DIR__ . '/../src/agentfather_hermes.php';
require_once __DIR__ . '/../src/agentfather_channels.php';
require_once __DIR__ . '/../src/company.php';
require_once __DIR__ . '/../src/team.php';
require_once __DIR__ . '/../src/knowledge.php';
require_once __DIR__ . '/../src/fine_tuning.php';
require_once __DIR__ . '/../src/connectors.php';

const COOKIE = 'af_session';
const PROVIDER_IDS = ['anthropic', 'gemini', 'groq', 'tavily']; // tavily: web search key (Hermes agents)

function providers_list(): array
{
    try {
        $rows = broker('GET', '/providers', null, key_scope_query());
    } catch (StepError) {
        fail(502, 'Deployment broker unreachable');
    }
    return array_values(array_map(fn($r) => [
        'id' => (string)$r['id'], 'configured' => (bool)$r['configured'],
        'source' => $r['source'] ?? null, 'kind' => $r['kind'] ?? null,
    ], array_filter($rows, fn($r) => in_array($r['id'] ?? '', PROVIDER_IDS, true))));
}

function enabled_providers(): array
{
    return array_values(array_map(fn($r) => $r['id'], array_filter(providers_list(), fn($r) => $r['configured'])));
}

function json_out(mixed $data, int $code = 200): never
{
    http_response_code($code);
    header('Content-Type: application/json');
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function fail(int $code, string $detail): never
{
    throw new HttpError($detail, $code);
}

const DEFAULT_MAX_BODY_BYTES = 1048576; // 1 MB default JSON ceiling
const VOICE_MAX_BODY_BYTES = 18874368; // 18 MB ceiling reserved for /api/voice/transcribe

function read_raw_body(int $maxBytes = DEFAULT_MAX_BODY_BYTES): string
{
    $lenHeader = $_SERVER['CONTENT_LENGTH'] ?? '';
    if (is_string($lenHeader) && ctype_digit($lenHeader) && (int)$lenHeader > $maxBytes) {
        fail(413, 'Request body is too large.');
    }
    $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
    if ($raw === false) {
        return '';
    }
    if (strlen($raw) > $maxBytes) {
        fail(413, 'Request body is too large.');
    }
    return $raw;
}

/** Request body as an array. Bad input never echoes submitted values back (they may hold a token). */
function body(int $maxBytes = DEFAULT_MAX_BODY_BYTES): array
{
    $d = json_decode(read_raw_body($maxBytes), true);
    if (!is_array($d)) {
        fail(422, 'Invalid request: body must be a JSON object');
    }
    return $d;
}

function optional_body(int $maxBytes = DEFAULT_MAX_BODY_BYTES): array
{
    $raw = trim(read_raw_body($maxBytes));
    if ($raw === '') {
        return [];
    }
    $d = json_decode($raw, true);
    if (!is_array($d)) {
        fail(422, 'Invalid request: body must be a JSON object');
    }
    return $d;
}

set_exception_handler(function (Throwable $e) {
    if ($e instanceof HttpError) {
        json_out(['detail' => $e->getMessage()], $e->getCode());
    }
    if ($e instanceof StepError) {
        $code = $e->getCode();
        $httpCode = ($code >= 400 && $code < 600) ? $code : 502;
        json_out(['detail' => redact($e->getMessage())], $httpCode);
    }
    // SQLSTATE and the calling line help debugging; the message itself may quote data, so it is not logged.
    $caller = $e->getTrace()[1] ?? [];
    error_log('api error: ' . get_class($e) . ($e instanceof PDOException ? ' SQLSTATE ' . $e->getCode() : '') . ' at ' . basename($e->getFile()) . ':' . $e->getLine()
        . (isset($caller['file']) ? ' from ' . basename((string)$caller['file']) . ':' . ($caller['line'] ?? '?') : ''));
    json_out(['detail' => 'Internal error'], 500);
});

assert_api_config(true);

// Schema + seeded owner, once per container.
if (!file_exists('/tmp/.af-init')) {
    db_init();
    touch('/tmp/.af-init');
}

// ---------------------------------------------------------------- auth
function sign(string $payload): string
{
    $secret = (string)getenv('SESSION_SECRET');
    $mac = hash_hmac('sha256', $payload, $secret);
    return rtrim(strtr(base64_encode("$payload|$mac"), '+/', '-_'), '=');
}

function current_user(): array
{
    $secret = (string)getenv('SESSION_SECRET');
    $raw = base64_decode(strtr($_COOKIE[COOKIE] ?? '', '-_', '+/'), true) ?: '';
    $parts = explode('|', $raw);
    if (count($parts) !== 2) {
        fail(401, 'Not signed in');
    }
    [$payload, $mac] = $parts;
    if (!hash_equals(hash_hmac('sha256', $payload, $secret), $mac)) {
        fail(401, 'Not signed in');
    }
    [$uid, $expStr] = explode(':', $payload) + [1 => '0'];
    $exp = (int)$expStr;
    if ($exp < time() || !is_uuid($uid)) {
        fail(401, 'Not signed in');
    }
    $u = q1('SELECT id, tenant_id, email, role, display_name, must_change_password FROM users WHERE id=?', $uid);
    if (!$u) {
        fail(401, 'Not signed in');
    }
    $u['csrf_token'] = csrf_token_for_session($uid, $exp, $secret);
    return $u;
}

// ---------------------------------------------------------------- helpers
function get_agent(string $id, array $u): array
{
    if (!is_uuid($id)) {
        fail(404, 'Agent not found');
    }
    // Managers reach every agent of their company; employees only the agents assigned to them.
    return assert_agent_access(q1("SELECT * FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted'", $id, $u['tenant_id']), $u);
}

function get_session(string $sid, array $u): array
{
    if (!is_uuid($sid)) {
        fail(404, 'Session not found');
    }
    $s = q1('SELECT * FROM agentfather_sessions WHERE id=? AND tenant_id=? AND user_id=?', $sid, $u['tenant_id'], $u['id'])
        ?? fail(404, 'Session not found');
    $s['messages'] = json_decode($s['messages'], true);
    $s['draft_config'] = $s['draft_config'] !== null ? json_decode($s['draft_config'], true) : null;
    return $s;
}

function session_out(array $s, ?string $error = null): array
{
    $state = $s['draft_config'] ?? ['answers' => [], 'asking' => af_next([])];
    $asking = array_key_exists('asking', $state) ? $state['asking'] : af_next($state['answers'] ?? []);
    $cfg = $err = null;
    if ($asking === null) {
        [$cfg, $err] = validate_config(af_build_config($state['answers'] ?? []));
    }
    return [
        'id' => $s['id'],
        'messages' => $s['messages'],
        'status' => $s['status'],
        'question' => af_question($asking),
        'complete' => $asking === null && $cfg !== null,
        'config' => $cfg,
        'validation_error' => $err,
        'error' => $error,
    ];
}

// ---------------------------------------------------------------- CORS + routes
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$corsHeaders = evaluate_cors(
    $method,
    $_SERVER['HTTP_ORIGIN'] ?? null,
    $_SERVER['HTTP_HOST'] ?? null,
    (string)(getenv('CORS_ALLOWED_ORIGINS') ?: '')
);
foreach ($corsHeaders as $k => $v) {
    header("$k: $v");
}
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$m = [];
$route = function (string $verb, string $pattern) use ($method, $path, &$m): bool {
    return $method === $verb && (bool)preg_match("#^$pattern$#", $path, $m);
};

if ($route('GET', '/api/health')) {
    q1('SELECT 1');
    json_out(['ok' => true]);
}

$secureCookie = is_https_request();

if ($route('POST', '/api/login')) {
    $b = body();
    $email = strtolower(trim((string)($b['email'] ?? '')));
    $ip = client_ip();
    check_login_rate_limit($email, $ip);
    $u = q1('SELECT * FROM users WHERE email=?', $email);
    if (!$u || !password_verify((string)($b['password'] ?? ''), $u['password_hash'])) {
        record_login_failure($email, $ip);
        fail(401, 'Wrong email or password');
    }
    clear_login_failures($email, $ip);
    $exp = time() + 12 * 3600;
    setcookie(COOKIE, sign($u['id'] . ':' . $exp), cookie_options($exp, $secureCookie));
    json_out([
        'email' => $u['email'],
        'csrf_token' => csrf_token_for_session($u['id'], $exp, (string)getenv('SESSION_SECRET')),
    ]);
}

// Account creation: open to anyone. Each account brings its own model keys and is kept apart from
// the others. The new account is signed in right away, with its company profile ready for its agents.
if ($route('GET', '/api/signup')) {
    json_out(['open' => signup_open()]);
}

if ($route('POST', '/api/signup')) {
    $nu = signup(body(), client_ip());
    $exp = time() + 12 * 3600;
    setcookie(COOKIE, sign($nu['id'] . ':' . $exp), cookie_options($exp, $secureCookie));
    json_out([
        'email' => $nu['email'],
        'csrf_token' => csrf_token_for_session($nu['id'], $exp, (string)getenv('SESSION_SECRET')),
    ], 201);
}

// Invitation links (public: the token in the link is the proof). The invited person chooses a
// password and is signed in right away.
if ($route('GET', '/api/invite/([0-9a-f]{48})')) {
    json_out(invitation_info($m[1]));
}
if ($route('POST', '/api/invite/([0-9a-f]{48})')) {
    $uid = invitation_accept($m[1], body());
    $nu = q1('SELECT id, email FROM users WHERE id=?', $uid);
    $exp = time() + 12 * 3600;
    setcookie(COOKIE, sign($nu['id'] . ':' . $exp), cookie_options($exp, $secureCookie));
    json_out([
        'email' => $nu['email'],
        'csrf_token' => csrf_token_for_session($nu['id'], $exp, (string)getenv('SESSION_SECRET')),
    ]);
}

if ($route('POST', '/api/logout')) {
    // A signed-in user can only be logged out with their CSRF token (no cross-site logout).
    // Without a valid session there is nothing to protect, so the cookie is simply cleared.
    try {
        $session = current_user();
    } catch (HttpError) {
        $session = null;
    }
    if ($session !== null && !verify_csrf_token($session['csrf_token'], $_SERVER['HTTP_X_CSRF_TOKEN'] ?? null)) {
        fail(403, 'Invalid or missing CSRF token');
    }
    setcookie(COOKIE, '', cookie_options(1, $secureCookie));
    json_out(['ok' => true]);
}

// Internal Streamable HTTP MCP endpoint for the isolated Hermes Agent Father container.
if ($path === '/internal/mcp') {
    // The token names the account whose Agent Father is calling: it only ever acts for that account.
    $mcpTenant = af_mcp_authorize($_SERVER['HTTP_X_MCP_TOKEN'] ?? null);
    if ($mcpTenant === null) {
        fail(401, 'Unauthorized MCP request');
    }
    $GLOBALS['af_key_scope'] = key_scope_for($mcpTenant);
    if (in_array($method, ['HEAD', 'GET'], true)) {
        header('Allow: POST');
        json_out(['detail' => 'Use POST for MCP JSON-RPC'], 405);
    }
    if ($method !== 'POST') {
        fail(405, 'Method not allowed');
    }
    $rpc = body();
    $GLOBALS['af_enabled_providers'] = enabled_providers();
    $GLOBALS['af_mcp_tenant'] = $mcpTenant;
    $res = handle_mcp_payload($rpc);
    if ($res['status'] === 202 || $res['body'] === null) {
        http_response_code(202);
        exit;
    }
    json_out($res['body'], $res['status']);
}

// Internal endpoints for the isolated channels gateway (Telegram & WhatsApp).
if (str_starts_with((string)$path, '/internal/channels/')) {
    if (!af_channels_authorize($_SERVER['HTTP_X_CHANNELS_TOKEN'] ?? null)) {
        fail(401, 'Unauthorized channel gateway request');
    }
    $initChannelOwnerScope = static function (): void {
        $GLOBALS['af_key_scope'] = key_scope_for(af_channel_owner_user()['tenant_id']);
        $GLOBALS['af_enabled_providers'] = enabled_providers();
    };
    if ($route('GET', '/internal/channels/policy')) {
        json_out(af_channels_internal_policy());
    }
    if ($route('POST', '/internal/channels/turn')) {
        $initChannelOwnerScope();
        json_out(af_channels_handle_turn(body()));
    }
    if ($route('POST', '/internal/channels/proposals/([0-9a-f-]+)/(apply|reject)')) {
        $initChannelOwnerScope();
        json_out(af_channels_handle_proposal($m[1], $m[2], body()));
    }
    // Any agent on the shared WhatsApp number (the agent's own container and keys answer).
    if ($route('POST', '/internal/channels/agents/resolve')) {
        json_out(wa_agents_resolve(body()));
    }
    if ($route('POST', '/internal/channels/agents/message')) {
        json_out(wa_agents_message(body()));
    }
    fail(404, 'Not found');
}

$u = current_user();
$GLOBALS['af_key_scope'] = key_scope_for($u['tenant_id']); // this account's own model keys and Agent Father

if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'], true)) {
    if (!verify_csrf_token($u['csrf_token'], $_SERVER['HTTP_X_CSRF_TOKEN'] ?? null)) {
        fail(403, 'Invalid or missing CSRF token');
    }
}

// Company settings (profile, model keys, skills library, connectors, channels, team) are the managers'.
if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'], true)
    && preg_match('#^/api/(company|providers|skills|connectors|agent-father/provider|agent-father/channels|team)(/|$)#', (string)$path)) {
    require_manager($u, 'change company settings');
}

if ($route('GET', '/api/me')) {
    json_out([
        'email' => $u['email'], 'role' => is_manager($u) ? 'manager' : 'employee', 'csrf_token' => $u['csrf_token'],
        'id' => $u['id'], 'name' => (string)($u['display_name'] ?? ''),
        'must_change_password' => in_array($u['must_change_password'] ?? false, [true, 't', 'true', 1, '1'], true),
        'company' => company_profile($u['tenant_id']),
        'af_channels' => key_scope_for($u['tenant_id']) === '',
        // The platform's WhatsApp number: every agent can be reached on it with its code.
        'whatsapp_number' => platform_whatsapp_number(),
    ]);
}

// ---------------------------------------------------------------- company profile
if ($route('GET', '/api/company')) {
    json_out(['company' => company_profile($u['tenant_id'])]);
}

if ($route('PUT', '/api/company')) {
    $b = body();
    [$company, $err] = validate_company($b);
    if ($company === null) {
        fail(422, $err ?? 'Describe your company.');
    }
    save_company($u['tenant_id'], $company);
    event($u['tenant_id'], null, 'company_profile_saved', 'completed');
    // Running agents learn it on their next deployment; on request, re-deploy them now.
    $queued = !empty($b['apply_to_agents']) ? apply_company_to_agents($u['tenant_id']) : 0;
    json_out(['company' => $company, 'agents_updating' => $queued]);
}



// ---------------------------------------------------------------- model providers
// Keys go straight to the broker's secrets store; the API only ever sees connected yes/no.

if ($route('GET', '/api/providers')) {
    json_out(providers_list());
}

if ($route('PUT', '/api/providers/([a-z]+)')) {
    if (!in_array($m[1], PROVIDER_IDS, true)) {
        fail(404, 'Unknown provider');
    }
    $key = body()['key'] ?? null;
    if (!is_string($key) || trim($key) === '' || strlen($key) > 400) {
        fail(422, 'Paste the API key.');
    }
    try {
        broker('PUT', '/providers/' . $m[1], ['value' => $key], key_scope_query());
    } catch (StepError $e) {
        $code = $e->getCode();
        fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'provider_connected', 'completed', $m[1]);
    json_out(providers_list());
}

if ($route('DELETE', '/api/providers/([a-z]+)')) {
    if (!in_array($m[1], PROVIDER_IDS, true)) {
        fail(404, 'Unknown provider');
    }
    try {
        broker('DELETE', '/providers/' . $m[1], null, key_scope_query());
    } catch (StepError $e) {
        fail(502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'provider_disconnected', 'completed', $m[1]);
    json_out(providers_list());
}

if (str_starts_with((string)$path, '/api/agentfather/') || str_starts_with((string)$path, '/api/agent-father/')) {
    $GLOBALS['af_enabled_providers'] = enabled_providers();
}

if ($route('GET', '/api/agents')) {
    [$ownSql, $ownArgs] = agent_owner_filter($u);
    $rows = q("SELECT * FROM agents WHERE tenant_id=? AND state <> 'deleted'$ownSql ORDER BY created_at DESC", $u['tenant_id'], ...$ownArgs);
    // Managers see who each agent is assigned to.
    $membersOf = is_manager($u) ? agent_member_ids($u['tenant_id'], array_column($rows, 'id')) : [];
    json_out(array_map(fn($a) => public_agent($a, active_job($a['id'], $u['tenant_id']))
        + (is_manager($u) ? ['member_ids' => $membersOf[$a['id']] ?? []] : []), $rows));
}

// ---------------------------------------------------------------- team (roles inside the company)
if ($route('PUT', '/api/me/password')) {
    json_out(change_own_password($u, body()));
}
if ($route('GET', '/api/team')) {
    json_out(team_list($u));
}
if ($route('POST', '/api/team')) {
    json_out(team_create($u, body()), 201);
}
if ($route('PATCH', '/api/team/([0-9a-f-]+)')) {
    json_out(team_update($u, $m[1], body()));
}
if ($route('POST', '/api/team/([0-9a-f-]+)/invite')) {
    json_out(team_reinvite($u, $m[1], (body()['send_email'] ?? true) !== false));
}
if ($route('POST', '/api/team/([0-9a-f-]+)/reset-password')) {
    json_out(team_reset_password($u, $m[1]));
}
if ($route('DELETE', '/api/team/([0-9a-f-]+)')) {
    json_out(team_delete($u, $m[1]));
}
// The people an agent is assigned to (managers only): {"members": [user ids or emails]}.
// Room of an agent in the 3D office: sales, marketing, operations, ai, or null (from its job).
if ($route('PUT', '/api/agents/([0-9a-f-]+)/office-room')) {
    $a = get_agent($m[1], $u);
    $room = body()['room'] ?? null;
    if ($room !== null && !in_array($room, ['sales', 'marketing', 'operations', 'ai'], true)) {
        fail(422, 'room: sales, marketing, operations, ai or null');
    }
    q('UPDATE agents SET office_room=? WHERE id=?', $room, $a['id']);
    json_out(['id' => $a['id'], 'office_room' => $room]);
}

if ($route('PUT', '/api/agents/([0-9a-f-]+)/members')) {
    $list = body()['members'] ?? null;
    if (!is_array($list)) {
        fail(422, 'members: a list of team members');
    }
    json_out(set_agent_members($u, $m[1], array_map('strval', $list)));
}

// ---------------------------------------------------------------- knowledge (files + circles)
if ($route('GET', '/api/knowledge')) {
    json_out(knowledge_overview($u));
}
if ($route('POST', '/api/agents/([0-9a-f-]+)/knowledge')) {
    json_out(knowledge_add_doc($u, $m[1], null, body(KNOWLEDGE_MAX_BODY_BYTES)), 201);
}
if ($route('POST', '/api/knowledge/circles/([0-9a-f-]+)/docs')) {
    json_out(knowledge_add_doc($u, null, $m[1], body(KNOWLEDGE_MAX_BODY_BYTES)), 201);
}
if ($route('GET', '/api/knowledge/docs/([0-9a-f-]+)')) {
    json_out(knowledge_doc_get($u, $m[1]));
}
if ($route('DELETE', '/api/knowledge/docs/([0-9a-f-]+)')) {
    json_out(knowledge_delete_doc($u, $m[1]));
}
if ($route('POST', '/api/knowledge/circles')) {
    json_out(knowledge_circle_create($u, body()), 201);
}
if ($route('PATCH', '/api/knowledge/circles/([0-9a-f-]+)')) {
    json_out(knowledge_circle_update($u, $m[1], body()));
}
if ($route('DELETE', '/api/knowledge/circles/([0-9a-f-]+)')) {
    json_out(knowledge_circle_delete($u, $m[1]));
}
if ($route('POST', '/api/knowledge/circles/([0-9a-f-]+)/memories')) {
    json_out(knowledge_memory_add_manual($u, $m[1], body()), 201);
}
if ($route('PATCH', '/api/knowledge/memories/([0-9a-f-]+)')) {
    json_out(knowledge_memory_update_visibility($u, $m[1], body()));
}
if ($route('DELETE', '/api/knowledge/memories/([0-9a-f-]+)')) {
    json_out(knowledge_memory_forget($u, $m[1]));
}
// What an agent learned in its own conversations (the agent reads them and lists the facts).
if ($route('POST', '/api/knowledge/agents/([0-9a-f-]+)/recall')) {
    json_out(knowledge_agent_recall($u, $m[1]));
}

// Everything an agent knows (shared facts and files), to choose what to share in a new circle.
if ($route('GET', '/api/knowledge/agents/([0-9a-f-]+)/known')) {
    json_out(knowledge_agent_known($u, $m[1]));
}

if ($route('POST', '/api/knowledge/sync')) {
    json_out(knowledge_sync($u));
}
if ($route('POST', '/api/knowledge/circles/([0-9a-f-]+)/sync')) {
    json_out(knowledge_circle_sync_now($u, $m[1]));
}
if ($route('GET', '/api/knowledge/search')) {
    $qText = (string)($_GET['q'] ?? '');
    $agentId = isset($_GET['agent_id']) && $_GET['agent_id'] !== '' ? (string)$_GET['agent_id'] : null;
    $limit = isset($_GET['limit']) ? (int)$_GET['limit'] : 15;
    json_out(knowledge_search($u, $qText, $agentId, $limit));
}
if ($route('GET', '/api/agents/([0-9a-f-]+)/knowledge/search')) {
    $qText = (string)($_GET['q'] ?? '');
    $limit = isset($_GET['limit']) ? (int)$_GET['limit'] : 15;
    json_out(knowledge_search($u, $qText, $m[1], $limit));
}

// ---------------------------------------------------------------- fine tuning (per-agent training pipeline)
if ($route('GET', '/api/fine-tuning')) {
    json_out(fine_tune_overview($u));
}
if ($route('POST', '/api/agents/([0-9a-f-]+)/fine-tuning/runs')) {
    json_out(fine_tune_create_run($u, $m[1], body(FINE_TUNE_MAX_BODY_BYTES)), 201);
}
if ($route('GET', '/api/fine-tuning/runs/([0-9a-f-]+)')) {
    json_out(fine_tune_run_get($u, $m[1]));
}
if ($route('DELETE', '/api/fine-tuning/runs/([0-9a-f-]+)')) {
    json_out(fine_tune_delete_run($u, $m[1]));
}
if ($route('POST', '/api/fine-tuning/runs/([0-9a-f-]+)/docs')) {
    json_out(fine_tune_add_doc($u, $m[1], body(FINE_TUNE_MAX_BODY_BYTES)), 201);
}
if ($route('GET', '/api/fine-tuning/runs/([0-9a-f-]+)/docs/([0-9a-f-]+)')) {
    json_out(fine_tune_doc_get($u, $m[1], $m[2]));
}
if ($route('POST', '/api/fine-tuning/runs/([0-9a-f-]+)/docs/([0-9a-f-]+)/share')) {
    json_out(fine_tune_share_doc_to_knowledge($u, $m[1], $m[2]), 201);
}
if ($route('DELETE', '/api/fine-tuning/runs/([0-9a-f-]+)/docs/([0-9a-f-]+)')) {
    json_out(fine_tune_delete_doc($u, $m[1], $m[2]));
}
if ($route('POST', '/api/fine-tuning/runs/([0-9a-f-]+)/checks')) {
    json_out(fine_tune_add_check($u, $m[1], body()), 201);
}
if ($route('DELETE', '/api/fine-tuning/runs/([0-9a-f-]+)/checks/([0-9a-f-]+)')) {
    json_out(fine_tune_delete_check($u, $m[1], $m[2]));
}
if ($route('POST', '/api/fine-tuning/runs/([0-9a-f-]+)/train')) {
    json_out(fine_tune_train_start($u, $m[1]), 202);
}
if ($route('POST', '/api/fine-tuning/runs/([0-9a-f-]+)/verify')) {
    json_out(fine_tune_verify_live($u, $m[1], optional_body()));
}
if ($route('POST', '/api/fine-tuning/runs/([0-9a-f-]+)/retrieve')) {
    json_out(fine_tune_retrieve_api($u, $m[1], body()));
}
if ($route('POST', '/api/fine-tuning/runs/([0-9a-f-]+)/ask')) {
    json_out(fine_tune_ask_live($u, $m[1], body()));
}
if ($route('POST', '/api/fine-tuning/runs/([0-9a-f-]+)/apply')) {
    json_out(fine_tune_apply($u, $m[1]));
}
if ($route('POST', '/api/agents/([0-9a-f-]+)/fine-tuning/unpublish')) {
    json_out(fine_tune_unpublish($u, $m[1]));
}

if ($route('GET', '/api/agents/([0-9a-f-]+)')) {
    $a = get_agent($m[1], $u);
    json_out(agent_detail_payload($a, $u));
}

if ($route('PATCH', '/api/agents/([0-9a-f-]+)')) {
    $GLOBALS['af_enabled_providers'] = enabled_providers();
    json_out(edit_agent($m[1], $u, body()));
}

if ($route('POST', '/api/agents/([0-9a-f-]+)/redeploy')) {
    json_out(redeploy_agent($m[1], $u));
}

// ---------------------------------------------------------------- skills library (per account)
$library = fn() => account_skill_library($u['tenant_id'], enabled_providers());

if ($route('GET', '/api/skills')) {
    json_out($library());
}

// Turn a tool ("tools/web-search") or a skill (catalog or custom id) on or off for this account.
if ($route('PUT', '/api/skills/(tools/)?([a-z0-9][a-z0-9-]{1,49})')) {
    $b = body();
    if (!is_bool($b['active'] ?? null)) {
        fail(422, 'Send {"active": true|false}.');
    }
    $id = ($m[1] ? 'tool:' : '') . $m[2];
    set_account_skill($u['tenant_id'], $id, $b['active']);
    event($u['tenant_id'], null, $b['active'] ? 'skill_activated' : 'skill_deactivated', 'completed', $id);
    json_out($library());
}

// Custom skills: the account's own instructions, offered to its agents like the catalog.
if ($route('POST', '/api/skills/custom')) {
    $sk = save_custom_skill($u['tenant_id'], body());
    event($u['tenant_id'], null, 'custom_skill_created', 'completed', $sk['id']);
    json_out($library(), 201);
}

if ($route('PUT', '/api/skills/custom/(my-[a-z0-9-]{1,47})')) {
    save_custom_skill($u['tenant_id'], body(), $m[1]);
    event($u['tenant_id'], null, 'custom_skill_updated', 'completed', $m[1]);
    json_out($library());
}

if ($route('DELETE', '/api/skills/custom/(my-[a-z0-9-]{1,47})')) {
    delete_custom_skill($u['tenant_id'], $m[1]);
    event($u['tenant_id'], null, 'custom_skill_deleted', 'completed', $m[1]);
    json_out($library());
}

if ($route('GET', '/api/skills/catalog')) {
    json_out([
        'skills' => active_skill_catalog($u['tenant_id']),
        'features' => feature_catalog(),
        'models' => AF_MODELS,
        'model_providers' => AF_MODEL_PROVIDER,
        'runtimes' => AF_RUNTIMES,
        'enabled_providers' => enabled_providers(),
    ]);
}

// ---------------------------------------------------------------- Connect apps (live connectors & Coming soon catalog)
if ($route('GET', '/api/connectors')) {
    json_out(connectors_summary($u));
}

if ($route('PUT', '/api/connectors/browser')) {
    $b = body();
    if (!is_bool($b['enabled'] ?? null)) {
        fail(422, 'Send {"enabled": true|false}.');
    }
    json_out(connectors_set_browser($u, $b['enabled']));
}

if ($route('PUT', '/api/connectors/github')) {
    json_out(connectors_connect_github($u, body()));
}

if ($route('DELETE', '/api/connectors/github')) {
    json_out(connectors_disconnect_github($u));
}

if ($route('PUT', '/api/connectors/email')) {
    json_out(connectors_connect_email($u, body()));
}

if ($route('DELETE', '/api/connectors/email')) {
    json_out(connectors_disconnect_email($u));
}

// ---------------------------------------------------------------- Agent Father provider & Hermes workspace
if ($route('GET', '/api/agent-father/provider')) {
    try {
        json_out(broker('GET', '/agentfather/provider', null, key_scope_query()));
    } catch (StepError) {
        fail(502, 'Deployment broker unreachable');
    }
}

if ($route('PUT', '/api/agent-father/provider')) {
    $b = body();
    $provider = strtolower(trim((string)($b['provider'] ?? '')));
    $model = is_string($b['model'] ?? null) ? trim($b['model']) : null;
    $key = $b['key'] ?? null;
    if (!in_array($provider, ['anthropic', 'gemini', 'groq', 'openai'], true)) {
        fail(422, 'Select a valid Agent Father provider.');
    }
    if (!is_string($key) || trim($key) === '' || strlen($key) > 400) {
        fail(422, 'Paste the API key.');
    }
    try {
        $res = broker('PUT', '/agentfather/provider', ['provider' => $provider, 'model' => $model, 'value' => $key], key_scope_query());
    } catch (StepError $e) {
        $code = $e->getCode();
        fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'af_provider_connected', 'completed', $provider);
    json_out($res);
}

if ($route('DELETE', '/api/agent-father/provider')) {
    try {
        $res = broker('DELETE', '/agentfather/provider', null, key_scope_query());
    } catch (StepError $e) {
        fail(502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'af_provider_disconnected', 'completed');
    json_out($res);
}

if ($route('GET', '/api/agent-father/runtime')) {
    try {
        json_out(broker('GET', '/agentfather/runtime/status', null, key_scope_query()));
    } catch (StepError) {
        fail(502, 'Deployment broker unreachable');
    }
}

if ($route('GET', '/api/agent-father/chats')) {
    json_out(af_chat_out(af_chat_get_or_create($u)));
}

if ($route('GET', '/api/agent-father/sessions')) {
    json_out(af_chat_list($u));
}

if ($route('POST', '/api/agent-father/chats')) {
    json_out(af_chat_out(af_chat_create($u)));
}

if ($route('GET', '/api/agent-father/chats/([0-9a-f-]+)')) {
    json_out(af_chat_out(af_chat_row($m[1], $u)));
}

if ($route('DELETE', '/api/agent-father/chats/([0-9a-f-]+)')) {
    json_out(af_chat_delete($m[1], $u));
}

if ($route('POST', '/api/agent-father/extract')) {
    [$title, $filename, $text] = knowledge_doc_input(body(KNOWLEDGE_MAX_BODY_BYTES));
    $trimmed = mb_substr($text, 0, 18000);
    json_out([
        'title' => $title,
        'filename' => $filename,
        'chars' => mb_strlen($text),
        'truncated' => mb_strlen($text) > mb_strlen($trimmed),
        'text' => $trimmed,
    ]);
}

if ($route('POST', '/api/agent-father/chats/([0-9a-f-]+)/messages')) {
    $b = body(12 * 1024 * 1024);
    $msg = is_string($b['message'] ?? null) ? $b['message'] : '';
    $images = is_array($b['images'] ?? null) ? $b['images'] : [];
    json_out(af_chat_send_message($m[1], $u, $msg, $images));
}

if ($route('POST', '/api/voice/transcribe')) {
    $ct = strtolower(trim((string)($_SERVER['CONTENT_TYPE'] ?? '')));
    if (str_starts_with($ct, 'audio/')) {
        $raw = read_raw_body(12 * 1024 * 1024);
        $payload = [
            'audio_base64' => base64_encode($raw),
            'mime_type' => $ct,
            'provider' => is_string($_GET['provider'] ?? null) ? $_GET['provider'] : 'auto',
            'language' => is_string($_GET['language'] ?? null) ? $_GET['language'] : '',
        ];
    } else {
        $b = body(VOICE_MAX_BODY_BYTES);
        $payload = [
            'audio_base64' => is_string($b['audio_base64'] ?? null) ? $b['audio_base64'] : '',
            'mime_type' => is_string($b['mime_type'] ?? null) ? $b['mime_type'] : 'audio/webm',
            'provider' => is_string($b['provider'] ?? null) ? $b['provider'] : 'auto',
            'language' => is_string($b['language'] ?? null) ? $b['language'] : '',
        ];
    }
    json_out(broker('POST', '/voice/transcribe', $payload, key_scope_query(), 45));
}

if ($route('PATCH', '/api/agent-father/proposals/([0-9a-f-]+)')) {
    json_out(af_update_proposal($m[1], $u, body()));
}
if ($route('POST', '/api/agent-father/proposals/([0-9a-f-]+)/apply')) {
    $GLOBALS['af_enabled_providers'] = enabled_providers();
    json_out(af_apply_proposal($m[1], $u, optional_body()));
}

if ($route('POST', '/api/agent-father/proposals/([0-9a-f-]+)/reject')) {
    json_out(af_reject_proposal($m[1], $u));
}

// ---------------------------------------------------------------- Agent Father remote channels (Telegram & WhatsApp)
// One Telegram bot and one WhatsApp session for the whole server: they belong to the platform owner's
// account. Other accounts can neither see nor change them.
if (str_starts_with((string)$path, '/api/agent-father/channels') && key_scope_for($u['tenant_id']) !== '') {
    fail(403, 'Agent Father on Telegram and WhatsApp is only available on the platform owner account.');
}
if ($route('GET', '/api/agent-father/channels')) {
    json_out(af_channels_status($u));
}

if ($route('PUT', '/api/agent-father/channels/telegram')) {
    json_out(af_channels_update_telegram($u, body()));
}

if ($route('POST', '/api/agent-father/channels/telegram/rotate-link')) {
    json_out(af_channels_rotate_telegram_link($u));
}

if ($route('DELETE', '/api/agent-father/channels/telegram/paired/(\d{3,15})')) {
    json_out(af_channels_revoke_telegram_user($u, $m[1]));
}

if ($route('DELETE', '/api/agent-father/channels/telegram')) {
    json_out(af_channels_disconnect_telegram($u));
}

if ($route('POST', '/api/agent-father/channels/whatsapp/connect')) {
    json_out(af_channels_connect_whatsapp($u, optional_body()));
}

if ($route('PUT', '/api/agent-father/channels/whatsapp')) {
    json_out(af_channels_update_whatsapp($u, body()));
}

if ($route('DELETE', '/api/agent-father/channels/whatsapp')) {
    json_out(af_channels_disconnect_whatsapp($u));
}

// ---------------------------------------------------------------- 3D office (real activity only)
if ($route('GET', '/api/office')) {
    $after = (int)($_GET['after'] ?? 0);
    $snap = office_snapshot($u['tenant_id'], max(0, $after), $u);
    $snap['agent_father'] = office_agentfather($u, max(0, (int)($_GET['after_af'] ?? 0)));
    json_out($snap);
}

if ($route('GET', '/api/office/agent-father/activity')) {
    json_out(office_agentfather_history($u['tenant_id'], 120, $u));
}

if ($route('GET', '/api/agents/([0-9a-f-]+)/activity')) {
    $a = get_agent($m[1], $u);
    json_out(office_history($a['id']));
}

// Talk to an agent from the office: its real model answers (separate "office" session).
if ($route('POST', '/api/agents/([0-9a-f-]+)/message')) {
    $a = get_agent($m[1], $u);
    $b = body();
    $text = $b['text'] ?? null;
    $session = $b['session'] ?? 'office';
    if (!is_string($text) || !is_string($session)) {
        fail(422, 'Invalid request: text');
    }
    json_out(office_message($a, $text, $session));
}

// The agent's own execution log (last lines), secrets masked.
if ($route('GET', '/api/agents/([0-9a-f-]+)/logs')) {
    $a = get_agent($m[1], $u);
    try {
        $lines = broker('GET', "/agents/{$a['id']}/logs", null, ['tail' => 80])['lines'] ?? [];
    } catch (StepError $e) {
        fail($e->getCode() === 404 ? 404 : 502, 'Logs unavailable: ' . $e->getMessage());
    }
    json_out(['lines' => array_map(fn($l) => redact((string)$l), $lines)]);
}

if ($route('POST', '/api/agents/([0-9a-f-]+)/switch')) {
    $a = get_agent($m[1], $u);
    $b = body();
    if (!is_bool($b['enabled'] ?? null)) {
        fail(422, 'Invalid request: enabled');
    }
    json_out(switch_agent($a['id'], $u, $b['enabled']));
}

if ($route('DELETE', '/api/agents/([0-9a-f-]+)')) {
    $a = get_agent($m[1], $u);
    if (enqueue($a, 'delete') === null) {
        fail(409, 'A change is already in progress for this agent');
    }
    event($a['tenant_id'], $a['id'], 'delete', 'requested');
    json_out(['ok' => true]);
}

if ($route('POST', '/api/agentfather/sessions')) {
    if ($GLOBALS['af_enabled_providers'] === []) {
        fail(409, 'Connect a model provider first (Claude, Gemini or Groq).');
    }
    $sid = uuid4();
    $first = af_next([]);
    $msgs = [['role' => 'assistant', 'content' => AF_GREETING], ['role' => 'assistant', 'content' => af_prompt($first)]];
    q(
        'INSERT INTO agentfather_sessions(id, tenant_id, user_id, messages, draft_config) VALUES (?,?,?,?::jsonb,?::jsonb)',
        $sid,
        $u['tenant_id'],
        $u['id'],
        json_encode($msgs),
        json_encode(['answers' => new stdClass(), 'asking' => $first])
    );
    json_out(session_out(get_session($sid, $u)));
}

// Re-read a session, e.g. after connecting a model provider: the model choices are recomputed.
if ($route('GET', '/api/agentfather/sessions/([0-9a-f-]+)')) {
    json_out(session_out(get_session($m[1], $u)));
}

if ($route('POST', '/api/agentfather/sessions/([0-9a-f-]+)/messages')) {
    $s = get_session($m[1], $u);
    if ($s['status'] !== 'open') {
        fail(409, 'This conversation is closed');
    }
    $b = body();
    $state = $s['draft_config'] ?? ['answers' => [], 'asking' => af_next([])];
    $state['answers'] = (array)($state['answers'] ?? []);
    if (($b['action'] ?? '') === 'change') {
        $new = ['answers' => $state['answers'], 'asking' => CHANGE_Q];
        $shown = 'I want to change something.';
    } else {
        $choices = $b['choices'] ?? [];
        $text = $b['text'] ?? '';
        if (!is_array($choices) || !is_string($text) || mb_strlen($text) > 4000) {
            fail(422, 'Invalid request');
        }
        $choices = array_values(array_filter($choices, 'is_string'));
        [$new, $err, $shown] = af_answer($state, $choices, $text);
        if ($err !== null) {
            json_out(session_out($s, $err));
        }
    }
    $msgs = [...$s['messages'], ['role' => 'user', 'content' => $shown], ['role' => 'assistant', 'content' => af_prompt($new['asking'])]];
    q(
        'UPDATE agentfather_sessions SET messages=?::jsonb, draft_config=?::jsonb WHERE id=? AND tenant_id=? AND user_id=?',
        json_encode($msgs),
        json_encode(['answers' => (object)$new['answers'], 'asking' => $new['asking']]),
        $s['id'],
        $u['tenant_id'],
        $u['id']
    );
    json_out(session_out(get_session($s['id'], $u)));
}

if ($route('POST', '/api/agentfather/sessions/([0-9a-f-]+)/confirm')) {
    json_out(confirm_agent_session($m[1], $u, body()));
}

if ($route('POST', '/api/agentfather/sessions/([0-9a-f-]+)/cancel')) {
    $s = get_session($m[1], $u);
    q("UPDATE agentfather_sessions SET status='cancelled' WHERE id=? AND tenant_id=? AND user_id=? AND status='open'", $s['id'], $u['tenant_id'], $u['id']);
    json_out(['ok' => true]);
}

fail(404, 'Not found');
