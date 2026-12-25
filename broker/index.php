<?php
declare(strict_types=1);
ini_set('display_errors', '0');
ini_set('log_errors', '1');
/*
 * Deployment Broker: the only component allowed to talk to Docker.
 * Narrow API: secrets, create, start, stop, delete, status, health.
 * Every request is authenticated with BROKER_TOKEN and validated against the agent
 * manifest schema before any Docker call. Secrets never leave this service except as
 * env vars injected into the one agent container that owns them.
 */

require_once __DIR__ . '/lib.php';

function out(mixed $data, int $code = 200): never
{
    http_response_code($code);
    header('Content-Type: application/json');
    echo json_encode($data, JSON_UNESCAPED_SLASHES);
    exit;
}

set_exception_handler(function (Throwable $e) {
    if ($e instanceof HttpError) {
        out(['detail' => $e->getMessage()], $e->getCode());
    }
    logline('error: ' . get_class($e) . ': ' . $e->getMessage());
    out(['detail' => 'Deployment broker internal error'], 500);
});

assert_broker_config();

$method = $_SERVER['REQUEST_METHOD'];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);

$isInternalChannelCredRoute = ($method === 'GET' && $path === '/internal/channels/telegram-credential');
if ($isInternalChannelCredRoute) {
    $expectedCh = getenv('CHANNELS_TOKEN');
    $providedCh = $_SERVER['HTTP_X_CHANNELS_TOKEN'] ?? '';
    if (!broker_authenticate(is_string($expectedCh) ? $expectedCh : null, $providedCh)) {
        fail(401, 'unauthorized');
    }
} elseif ($path !== '/health' || $method !== 'GET') {
    $expected = getenv('BROKER_TOKEN');
    $provided = $_SERVER['HTTP_X_BROKER_TOKEN'] ?? '';
    if (!broker_authenticate(is_string($expected) ? $expected : null, $provided)) {
        fail(401, 'unauthorized');
    }
}

const DEFAULT_BROKER_BODY_BYTES = 1048576; // 1 MB default JSON ceiling
const VOICE_BROKER_BODY_BYTES = 18874368; // 18 MB ceiling for /voice/transcribe

function body(int $maxBytes = DEFAULT_BROKER_BODY_BYTES): array
{
    $lenHeader = $_SERVER['CONTENT_LENGTH'] ?? '';
    if (is_string($lenHeader) && ctype_digit($lenHeader) && (int)$lenHeader > $maxBytes) {
        fail(413, 'Request body is too large.');
    }
    $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
    if ($raw !== false && strlen($raw) > $maxBytes) {
        fail(413, 'Request body is too large.');
    }
    $d = json_decode($raw !== false ? $raw : '', true);
    if (!is_array($d)) {
        fail(400, 'body must be a JSON object');
    }
    return $d;
}

$m = [];
$route = function (string $verb, string $p) use ($method, $path, &$m): bool {
    return $method === $verb && (bool)preg_match("#^$p$#", $path, $m);
};

if ($route('GET', '/health')) {
    docker_ok('GET', '/_ping');
    // Self-heal agent egress links at most every 30 s (the compose healthcheck calls this every 5 s).
    $stamp = sys_get_temp_dir() . '/af-egress-check';
    if (!is_file($stamp) || time() - (int)@filemtime($stamp) >= 30) {
        @touch($stamp);
        try {
            $fixed = ensure_egress_links();
            if ($fixed > 0) {
                logline("re-attached egress to $fixed agent network(s)");
            }
        } catch (Throwable $e) {
            logline('egress self-heal failed: ' . get_class($e));
        }
    }
    out(['ok' => true]);
}

if ($route('POST', '/secrets')) {
    $b = body();
    if (($b['kind'] ?? '') !== 'telegram' || !is_string($b['value'] ?? null)) {
        fail(422, 'invalid secret');
    }
    $res = store_telegram_secret($b['value'], 'verify_telegram_token_live');
    logline("stored secret {$res['secret_ref']} for telegram bot {$res['account']}");
    out($res);
}

// Model keys and Agent Father belong to one account: `scope` (query) is the account, '' the owner's.
$scope = key_scope($_GET['scope'] ?? '');

if ($route('GET', '/providers')) {
    out(providers_status(SECRETS_DIR, $scope));
}

if ($route('PUT', '/providers/([a-z]+)')) {
    $p = provider_id($m[1]);
    $b = body();
    if (!is_string($b['value'] ?? null) || strlen($b['value']) > 400) {
        fail(422, 'invalid key');
    }
    store_provider_credential($p, $b['value'], 'verify_provider_live', SECRETS_DIR, $scope);
    logline("provider $p connected from the page" . ($scope !== '' ? " (account $scope)" : ''));
    out(providers_status(SECRETS_DIR, $scope));
}

if ($route('DELETE', '/providers/([a-z]+)')) {
    $p = provider_id($m[1]);
    delete_provider_credential($p, SECRETS_DIR, $scope);
    logline("provider $p disconnected from the page" . ($scope !== '' ? " (account $scope)" : ''));
    out(providers_status(SECRETS_DIR, $scope));
}

if ($route('GET', '/connectors')) {
    out(connectors_status(SECRETS_DIR, $scope));
}

if ($route('PUT', '/connectors/github')) {
    $b = body();
    if (!is_string($b['token'] ?? null) || strlen($b['token']) > 400) {
        fail(422, 'invalid GitHub token');
    }
    $st = store_github_connector($b['token'], null, SECRETS_DIR, $scope);
    logline('github connector linked' . ($scope !== '' ? " (account $scope)" : ''));
    out($st);
}

if ($route('DELETE', '/connectors/github')) {
    delete_connector_secret('github', SECRETS_DIR, $scope);
    logline('github connector disconnected' . ($scope !== '' ? " (account $scope)" : ''));
    out(connectors_status(SECRETS_DIR, $scope)['github']);
}

if ($route('POST', '/connectors/github/action')) {
    $b = body();
    $action = is_string($b['action'] ?? null) ? $b['action'] : '';
    $args = is_array($b['args'] ?? null) ? $b['args'] : [];
    out(github_connector_action($action, $args, SECRETS_DIR, $scope));
}

if ($route('PUT', '/connectors/email')) {
    $st = store_email_connector(body(), null, null, SECRETS_DIR, $scope);
    logline('email connector linked' . ($scope !== '' ? " (account $scope)" : ''));
    out($st);
}

if ($route('DELETE', '/connectors/email')) {
    delete_connector_secret('email', SECRETS_DIR, $scope);
    logline('email connector disconnected' . ($scope !== '' ? " (account $scope)" : ''));
    out(connectors_status(SECRETS_DIR, $scope)['email']);
}

if ($route('POST', '/connectors/email/list')) {
    $b = body();
    $limit = (int)($b['limit'] ?? 8);
    out(email_connector_list_recent($limit, SECRETS_DIR, $scope));
}

if ($route('POST', '/connectors/email/send')) {
    out(email_connector_send(body(), SECRETS_DIR, $scope));
}

if ($route('GET', '/agentfather/provider')) {
    out(af_provider_status(SECRETS_DIR, $scope));
}

if ($route('PUT', '/agentfather/provider')) {
    $b = body();
    $p = af_provider_id((string)($b['provider'] ?? ''));
    $model = is_string($b['model'] ?? null) ? $b['model'] : null;
    if (!is_string($b['value'] ?? null) || strlen($b['value']) > 400) {
        fail(422, 'invalid key');
    }
    store_af_provider_credential($p, $model, $b['value'], 'verify_provider_live', SECRETS_DIR, $scope);
    try {
        remove_agentfather_container(af_container_name($scope));
    } catch (Throwable) {
        // Container will be recreated on next ensure call.
    }
    logline("agentfather provider $p connected from the page");
    out(af_provider_status(SECRETS_DIR, $scope));
}

if ($route('DELETE', '/agentfather/provider')) {
    delete_af_provider_credential(SECRETS_DIR, $scope);
    try {
        remove_agentfather_container(af_container_name($scope));
    } catch (Throwable) {
        // Best-effort stop.
    }
    logline('agentfather provider disconnected from the page');
    out(af_provider_status(SECRETS_DIR, $scope));
}

if ($route('GET', '/agentfather/runtime/status')) {
    out(agentfather_runtime_status(SECRETS_DIR, null, $scope));
}

if ($route('POST', '/agentfather/runtime/ensure')) {
    $b = body();
    $mcpUrl = is_string($b['mcp_url'] ?? null) ? $b['mcp_url'] : '';
    $mcpToken = is_string($b['mcp_token'] ?? null) ? $b['mcp_token'] : '';
    out(ensure_agentfather_runtime($mcpUrl, $mcpToken, SECRETS_DIR, null, $scope));
}

if ($route('GET', '/internal/channels/telegram-credential')) {
    $cred = af_telegram_credential();
    if ($cred === null) {
        out(['configured' => false, 'token' => null, 'account' => null, 'username' => null]);
    }
    out([
        'configured' => true,
        'token' => $cred['value'],
        'account' => $cred['account'],
        'username' => $cred['username'],
    ]);
}

if ($route('GET', '/agentfather/channels')) {
    $tgSecret = af_telegram_status();
    $gatewayReachable = true;
    $gwStatus = [];
    try {
        $gwStatus = channels_call('GET', '/internal/status', null, 5);
    } catch (HttpError) {
        $gatewayReachable = false;
    }
    $tgGw = is_array($gwStatus['telegram'] ?? null) ? $gwStatus['telegram'] : [];
    $waGw = is_array($gwStatus['whatsapp'] ?? null) ? $gwStatus['whatsapp'] : [];
    out([
        'gateway_reachable' => $gatewayReachable,
        'telegram' => [
            'configured' => $tgSecret['configured'],
            'account' => $tgSecret['account'],
            'username' => $tgSecret['username'],
            'running' => (bool)($tgGw['running'] ?? false),
            'last_error' => $tgGw['last_error'] ?? null,
        ],
        'whatsapp' => [
            'status' => (string)($waGw['status'] ?? 'disconnected'),
            'connected' => (bool)($waGw['connected'] ?? false),
            'qr' => $waGw['qr'] ?? null,
            'phone' => $waGw['phone'] ?? null,
            'name' => $waGw['name'] ?? null,
            'error' => $waGw['error'] ?? null,
            'access_mode' => $waGw['access_mode'] ?? 'self_chat',
            'allowed_users' => $waGw['allowed_users'] ?? [],
        ],
    ]);
}

if ($route('PUT', '/agentfather/channels/telegram')) {
    $b = body();
    if (!is_string($b['value'] ?? null) || strlen($b['value']) > 400) {
        fail(422, 'invalid token');
    }
    $hadPrev = af_telegram_credential();
    $res = store_af_telegram_secret($b['value'], 'verify_telegram_token_live');
    $cred = af_telegram_credential();
    try {
        $gw = channels_call('PUT', '/internal/telegram', [
            'token' => $cred['value'] ?? '',
            'bot_username' => $res['username'],
        ]);
    } catch (Throwable $e) {
        if ($hadPrev === null) {
            delete_af_telegram_secret();
        }
        throw $e;
    }
    logline("agentfather telegram bot {$res['account']} connected");
    out([
        'configured' => true,
        'account' => $res['account'],
        'username' => $res['username'],
        'running' => (bool)($gw['running'] ?? true),
    ]);
}

if ($route('DELETE', '/agentfather/channels/telegram')) {
    try {
        channels_call('DELETE', '/internal/telegram');
    } catch (HttpError) {
        // Still delete local secret even if channels container is offline.
    }
    delete_af_telegram_secret();
    logline('agentfather telegram bot disconnected');
    out(['configured' => false, 'account' => null, 'username' => null, 'running' => false]);
}

if ($route('POST', '/agentfather/channels/whatsapp/connect')) {
    $b = body();
    out(channels_call('POST', '/internal/whatsapp/connect', $b, 20));
}

if ($route('PUT', '/agentfather/channels/whatsapp/policy')) {
    $b = body();
    out(channels_call('PUT', '/internal/whatsapp/policy', $b, 10));
}

if ($route('DELETE', '/agentfather/channels/whatsapp')) {
    out(channels_call('DELETE', '/internal/whatsapp', null, 15));
}

if ($route('DELETE', '/secrets/(sec_[a-f0-9]{32})')) {
    delete_secret($m[1]);
    logline("deleted secret {$m[1]}");
    out(['deleted' => true]);
}

if ($route('POST', '/images/([a-z]+)/pull')) {
    $image = runtime_image($m[1]);
    $pulled = ensure_image($image);
    if ($pulled) {
        logline("pulled runtime image for {$m[1]}");
    }
    out(['pulled' => $pulled]);
}

if ($route('POST', '/agents/([0-9a-f-]+)/create')) {
    $id = agent_id($m[1]);
    $man = validate_manifest(body(), $id);
    $token = $man['secret_ref'] !== '' ? read_secret($man['secret_ref']) : '';
    [$cname, $vname, $nname] = names($id);
    $spec = runtime_spec($man, $vname);
    $image = $spec['image'];
    $egress = getenv('EGRESS_CONTAINER');
    $labels = ['af.managed' => 'true', 'af.agent_id' => $id];

    // The image is pulled by its own step (POST /images/{runtime}/pull). Creating never pulls,
    // so this request stays short and cannot outlive the API's timeout and rollback.
    if (docker('GET', '/images/' . rawurlencode($image) . '/json', null, 'application/json', 30)[0] === 404) {
        fail(409, 'Runtime image is not on the host yet; retry the deployment.');
    }

    // Idempotent: whatever a previous (possibly interrupted) attempt left is removed,
    // so a retry can never produce a second container for this agent. The data volume is
    // reused as is (creating an existing volume is a no-op in Docker).
    $keepData = ($_GET['keep_data'] ?? '') === 'true';
    remove_all($id, keepVolume: true);

    try {
        // Agents with open-internet tools (web pages, browser) go through the open proxy, which still
        // blocks private and internal addresses; the others only reach the allowlisted APIs.
        $internet = needs_open_internet($man);
        docker_ok('POST', '/networks/create', ['Name' => $nname, 'Driver' => 'bridge', 'Internal' => true,
            'Labels' => $labels + ['af.egress' => $egress, 'af.internet' => $internet ? 'true' : 'false']]);
        docker_ok('POST', "/networks/$nname/connect", ['Container' => $egress]);
        if ($internet) {
            docker_ok('POST', "/networks/$nname/connect", ['Container' => open_egress_container()]);
        }
        docker_ok('POST', '/volumes/create', ['Name' => $vname, 'Labels' => $labels]);
        $proxy = 'http://' . ($internet ? open_egress_container() : $egress) . ':8888';
        $env = [
            ...$spec['env'],
            ...($token !== '' ? ["TELEGRAM_BOT_TOKEN=$token"] : []),
            "HTTPS_PROXY=$proxy", "HTTP_PROXY=$proxy", "https_proxy=$proxy", "http_proxy=$proxy",
            'NO_PROXY=127.0.0.1,localhost', 'no_proxy=127.0.0.1,localhost',
        ];
        $uid = $spec['uid'];
        $create = [
            'Image' => $image,
            'User' => "$uid:$uid",
            'Env' => $env,
            'Labels' => $labels + ['af.runtime' => $man['runtime']],
            'Healthcheck' => [
                'Test' => $spec['health'],
                ...AGENT_HEALTHCHECK_TIMING,
            ],
            'HostConfig' => [
                // Fixed by the platform, never by the request.
                'NanoCpus' => 1_000_000_000, 'Memory' => 2 * 1024 ** 3, 'PidsLimit' => 512,
                'ReadonlyRootfs' => true, 'Tmpfs' => $spec['tmpfs'], 'Init' => true,
                'CapDrop' => ['ALL'], 'SecurityOpt' => ['no-new-privileges'], 'Privileged' => false,
                'NetworkMode' => $nname,
                'Mounts' => [['Type' => 'volume', 'Source' => $vname, 'Target' => $spec['dir']]],
                'RestartPolicy' => ['Name' => 'unless-stopped'],
            ],
        ];
        if ($spec['entrypoint']) {
            $create['Entrypoint'] = $spec['entrypoint'];
        }
        if ($spec['cmd']) {
            $create['Cmd'] = $spec['cmd'];
        }
        $c = docker_ok('POST', '/containers/create?name=' . $cname, $create);
        docker_ok('PUT', "/containers/{$c['Id']}/archive?path=" . rawurlencode($spec['dir']), tar($spec['files'], $uid), 'application/x-tar');
        logline('created container ' . substr($c['Id'], 0, 12) . " for agent $id");
        out(['container_id' => $c['Id']]);
    } catch (Throwable $e) {
        try {
            remove_all($id, keepVolume: $keepData);
        } catch (Throwable) {
            // Preserve the original failure while attempting best-effort cleanup.
        }
        throw $e;
    }
}

if ($route('POST', '/agents/([0-9a-f-]+)/start')) {
    $id = agent_id($m[1]);
    [$cname] = names($id);
    if (!container($cname)) {
        fail(404, 'Container does not exist.');
    }
    docker_ok('POST', "/containers/$cname/start");
    // OpenClaw runs its own `doctor --fix` before listening, which can take over 2 min on a busy host.
    $deadline = time() + 240;
    while (time() < $deadline) {
        $st = container($cname)['State'] ?? [];
        if (($st['Health']['Status'] ?? '') === 'healthy') {
            logline("agent $id healthy");
            out(['health' => 'healthy']);
        }
        if (in_array($st['Status'] ?? '', ['exited', 'dead'], true)) {
            fail(500, 'Agent runtime exited during start (exit code ' . ($st['ExitCode'] ?? '?') . ').');
        }
        sleep(1);
    }
    fail(504, 'Agent runtime did not become healthy within 240 seconds.');
}

if ($route('POST', '/agents/([0-9a-f-]+)/stop')) {
    $id = agent_id($m[1]);
    [$cname] = names($id);
    if (!container($cname)) {
        out(['status' => 'missing']);
    }
    docker_ok('POST', "/containers/$cname/stop?t=10", null, 'application/json', 30);
    logline("agent $id stopped");
    out(['status' => container($cname)['State']['Status'] ?? 'unknown']);
}

if ($route('DELETE', '/agents/([0-9a-f-]+)')) {
    $id = agent_id($m[1]);
    $keepData = ($_GET['keep_data'] ?? '') === 'true';
    remove_all($id, keepVolume: $keepData);
    $ref = $_GET['secret_ref'] ?? '';
    $keep = ($_GET['keep_secret'] ?? '') === 'true';
    if ($ref !== '' && !$keep) {
        delete_secret($ref);
    }
    logline("agent $id removed (secret kept=" . ($keep ? 'true' : 'false') . ', data kept=' . ($keepData ? 'true' : 'false') . ')');
    out(['deleted' => true]);
}

if ($route('GET', '/agents/([0-9a-f-]+)/status')) {
    $id = agent_id($m[1]);
    [$cname] = names($id);
    $c = container($cname);
    if (!$c) {
        out(['exists' => false, 'running' => false, 'health' => null, 'last_activity' => null]);
    }
    $last = null;
    if ($c['State']['Running']) {
        // Real platform-side signal: newest session-transcript write inside the agent volume.
        $stdout = exec_stdout($cname, ['sh', '-c', "find " . STATE_DIR . "/agents /opt/data/sessions -type f -printf '%T@\\n' 2>/dev/null | sort -n | tail -1"],
            $c['Config']['User'] ?: '1000:1000', false);
        $last = trim($stdout) !== '' ? (float)trim($stdout) : null;
    }
    out([
        'exists' => true,
        'running' => $c['State']['Running'],
        'health' => $c['State']['Health']['Status'] ?? null,
        'last_activity' => $last,
    ]);
}

// Real activity of a running agent, read from the runtime's own transcript (read-only).
if ($route('GET', '/agents/([0-9a-f-]+)/activity')) {
    $id = agent_id($m[1]);
    [$cname] = names($id);
    $c = container($cname);
    if (!$c || !$c['State']['Running']) {
        fail(409, 'Agent is not running');
    }
    $after = preg_match('/^\d{1,16}$/', (string)($_GET['after'] ?? '')) ? (string)$_GET['after'] : '0';
    out(read_activity($cname, $c['Config']['Labels']['af.runtime'] ?? 'openclaw', $after, $c['Config']['User'] ?: '1000:1000'));
}

// Agent Father's own activity (its Hermes transcript, read-only). Events carry their conversation id;
// the API keeps only those of the caller's conversations.
if ($route('GET', '/agentfather/activity')) {
    $cname = af_container_name($scope);
    $c = container($cname);
    if (!$c || !$c['State']['Running']) {
        fail(409, 'Agent Father is not running');
    }
    $after = preg_match('/^\d{1,16}$/', (string)($_GET['after'] ?? '')) ? (string)$_GET['after'] : '0';
    out(read_activity($cname, 'hermes', $after, $c['Config']['User'] ?: '10000:10000'));
}

// A message typed in the 3D office, answered by the real agent.
if ($route('POST', '/agents/([0-9a-f-]+)/message')) {
    $id = agent_id($m[1]);
    [$cname] = names($id);
    $b = body();
    $text = $b['text'] ?? null;
    $session = $b['session'] ?? 'office';
    $ragContext = isset($b['rag_context']) && is_string($b['rag_context']) ? mb_substr(trim($b['rag_context']), 0, 6000) : null;
    if (!is_string($text) || trim($text) === '' || mb_strlen($text) > 8000 || str_starts_with(ltrim($text), '/')
        || !is_string($session) || !preg_match('/^[a-z0-9-]{1,40}$/', $session)) {
        fail(422, 'Invalid message');
    }
    $c = container($cname);
    if (!$c || !$c['State']['Running']) {
        fail(409, 'Agent is not running');
    }
    try {
        $reply = message_agent($cname, $c['Config']['Labels']['af.runtime'] ?? 'openclaw', trim($text), $c['Config']['User'] ?: '1000:1000', null, $session, $ragContext);
    } catch (RuntimeException $e) {
        logline("office message to agent $id failed");
        fail(502, 'The agent could not answer right now.');
    }
    logline("office message answered by agent $id");
    out(['reply' => $reply]);
}

// Applies a verified fine-tuning package live: rewrites the instructions file section and, for Hermes,
// writes the retrieval chunks and guide read fresh on every message by the af-fine-tune plugin.
// A null fine_tune removes the training package.
if ($route('PUT', '/agents/([0-9a-f-]+)/fine-tune')) {
    $id = agent_id($m[1]);
    [$cname] = names($id);
    $b = body();
    if (!array_key_exists('fine_tune', $b)) {
        fail(422, 'fine_tune is required');
    }
    $ft = $b['fine_tune'] === null ? null : validate_fine_tune($b['fine_tune']);
    $c = container($cname);
    if (!$c || !$c['State']['Running']) {
        fail(409, 'Agent is not running');
    }
    $runtime = $c['Config']['Labels']['af.runtime'] ?? 'openclaw';
    $user = $c['Config']['User'] ?: '1000:1000';
    [$dir, $file] = instructions_path($runtime);
    $doc = exec_stdout($cname, ['cat', "$dir/$file"], $user, false);
    if (!str_contains($doc, '## Instructions')) {
        fail(409, 'The agent instructions file is missing: redeploy the agent.');
    }
    $uid = (int)explode(':', $user)[0];
    $write = [];
    if ($runtime === 'hermes') {
        // Always sync the plugin code too so agents deployed before Fine Tuning get the upgraded RAG plugin live.
        $write += hermes_fine_tune_plugin_files();
        $write[HERMES_FINE_TUNE_CHUNKS] = json_encode($ft['chunks'] ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $write[HERMES_FINE_TUNE_FILE] = $ft === null ? '' : implode("\n", fine_tuning_md($ft)) . "\n";
        // Ensure config.yaml enables af-fine-tune and keeps a large context_file_max_chars on older containers.
        $cfgRaw = exec_stdout($cname, ['cat', "$dir/config.yaml"], $user, false);
        if ($cfgRaw !== '') {
            $cfgNext = $cfgRaw;
            if (!str_contains($cfgNext, 'context_file_max_chars:')) {
                $cfgNext = rtrim($cfgNext) . "\ncontext_file_max_chars: 70000\n";
            }
            if (!str_contains($cfgNext, HERMES_FINE_TUNE_PLUGIN)) {
                $cfgNext = (string)preg_replace(
                    '/(enabled:\s*\[)([^\]]*)(\])/',
                    '$1$2, ' . HERMES_FINE_TUNE_PLUGIN . '$3',
                    $cfgNext,
                    1
                );
            }
            if ($cfgNext !== $cfgRaw) {
                $write['config.yaml'] = $cfgNext;
            }
        }
    }
    $next = replace_fine_tune($doc, $ft);
    if ($next !== $doc) {
        $write[$file] = $next;
    }
    if ($write !== []) {
        docker_ok('PUT', "/containers/{$c['Id']}/archive?path=" . rawurlencode($dir), tar($write, $uid), 'application/x-tar');
    }
    out(['ok' => true, 'chunks' => count($ft['chunks'] ?? []), 'changed' => $write !== []]);
}

// Rewrites the agent's shared memory (facts learned by its circle) in its instructions, live: both
// runtimes read the file again for the next message. Written in one piece (archive), never truncated.
if ($route('PUT', '/agents/([0-9a-f-]+)/shared-memory')) {
    $id = agent_id($m[1]);
    [$cname] = names($id);
    $b = body();
    $facts = validate_shared_memory($b['facts'] ?? null);
    $allFacts = isset($b['all_facts']) && is_array($b['all_facts'])
        ? validate_shared_memory($b['all_facts'], 600, 120000)
        : $facts;
    $circleNames = validate_memory_circles($b['circles'] ?? []);
    $c = container($cname);
    if (!$c || !$c['State']['Running']) {
        fail(409, 'Agent is not running');
    }
    $runtime = $c['Config']['Labels']['af.runtime'] ?? 'openclaw';
    $user = $c['Config']['User'] ?: '1000:1000';
    $personal = ($b['personal'] ?? false) === true;
    [$dir, $file] = instructions_path($runtime);
    $doc = exec_stdout($cname, ['cat', "$dir/$file"], $user, false);
    if (!str_contains($doc, '## Instructions')) {
        fail(409, 'The agent instructions file is missing: redeploy the agent.');
    }
    $uid = (int)explode(':', $user)[0];
    $write = [];
    if ($runtime === 'hermes') {
        // Read on every message by the af-shared-memory plugin; SOUL.md keeps no copy (Hermes caches it per conversation).
        $write[HERMES_MEMORY_FILE] = shared_memory_md($facts, $circleNames, $personal);
        $write[HERMES_MEMORY_INDEX_FILE] = json_encode($allFacts, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $next = replace_shared_memory($doc, [], []);
    } else {
        $next = replace_shared_memory($doc, $facts, $circleNames, $personal);
    }
    if ($next !== $doc) {
        $write[$file] = $next;
    }
    if ($write !== []) {
        docker_ok('PUT', "/containers/{$c['Id']}/archive?path=" . rawurlencode($dir), tar($write, $uid), 'application/x-tar');
    }
    out(['ok' => true, 'facts' => count($facts), 'indexed' => count($allFacts), 'changed' => $write !== []]);
}

// Last lines of the agent's own output (its execution log).
if ($route('GET', '/agents/([0-9a-f-]+)/logs')) {
    $id = agent_id($m[1]);
    [$cname] = names($id);
    if (!container($cname)) {
        fail(404, 'Container does not exist.');
    }
    out(['lines' => container_logs($cname, max(1, min(200, (int)($_GET['tail'] ?? 80))))]);
}

if ($route('POST', '/voice/transcribe')) {
    out(voice_transcribe(body(VOICE_BROKER_BODY_BYTES), SECRETS_DIR, $scope));
}

fail(404, 'not found');
