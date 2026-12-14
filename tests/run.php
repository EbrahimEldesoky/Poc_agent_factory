<?php
declare(strict_types=1);

require_once __DIR__ . '/mock_pdo.php';
require_once __DIR__ . '/../api/src/config.php';
require_once __DIR__ . '/../api/src/db.php';
require_once __DIR__ . '/../api/src/agentfather.php';
require_once __DIR__ . '/../api/src/agent_ops.php';
require_once __DIR__ . '/../api/src/agentfather_hermes.php';
require_once __DIR__ . '/../api/src/agentfather_channels.php';
require_once __DIR__ . '/../api/src/connectors.php';
require_once __DIR__ . '/../api/src/jobs.php';
require_once __DIR__ . '/../api/src/security.php';
require_once __DIR__ . '/../api/src/team.php';
require_once __DIR__ . '/../api/src/knowledge.php';
require_once __DIR__ . '/../api/src/office.php';
require_once __DIR__ . '/../broker/lib.php';

$passed = 0;
$failed = 0;

function test(string $name, callable $fn): void
{
    global $passed, $failed;
    try {
        $fn();
        $passed++;
        echo "PASS: $name\n";
    } catch (Throwable $e) {
        $failed++;
        echo "FAIL: $name -- {$e->getMessage()}\n";
    }
}

function assert_true(bool $cond, string $msg = 'Expected true'): void
{
    if (!$cond) {
        throw new RuntimeException($msg);
    }
}

function assert_eq(mixed $expected, mixed $actual, string $msg = ''): void
{
    if ($expected !== $actual) {
        throw new RuntimeException(($msg ? "$msg: " : '') . 'expected ' . var_export($expected, true) . ', got ' . var_export($actual, true));
    }
}

function assert_throws(string $class, callable $fn, ?int $code = null): Throwable
{
    try {
        $fn();
    } catch (Throwable $e) {
        if (!$e instanceof $class) {
            throw new RuntimeException("Expected $class, got " . get_class($e) . ": {$e->getMessage()}");
        }
        if ($code !== null && $e->getCode() !== $code) {
            throw new RuntimeException("Expected code $code, got {$e->getCode()}: {$e->getMessage()}");
        }
        return $e;
    }
    throw new RuntimeException("Expected $class to be thrown");
}

function complete_answers(): array
{
    return [
        'purpose' => 'Customer support',
        'company' => 'Acme Bakery',
        'name' => 'Nova',
        'knowledge' => 'Open 8am to 6pm daily.',
        'tone' => ['Friendly and warm'],
        'language' => 'English only',
        'prohibited' => ['Promise refunds or discounts'],
        'fallback' => "Simply say it doesn't know",
        'runtime' => 'OpenClaw (recommended)',
        'model' => 'Claude Sonnet 4.6',
        'channel' => 'Telegram',
        'access' => AF_ACCESS_ANYONE,
    ];
}

// ---------------------------------------------------------------- 1. Config validation
test('config validation rejects missing, empty, and weak secrets without leaking values', function () {
    $bad = [
        'BROKER_TOKEN' => 'changeme',
        'SESSION_SECRET' => '',
        'OWNER_PASSWORD' => 'changeme',
        'DATABASE_URL' => 'postgresql://agentfactory:@db:5432/agentfactory',
        'BROKER_URL' => 'not-a-url',
    ];
    $errs = validate_api_env($bad, true);
    assert_eq(5, count($errs));
    $joined = implode(' ', $errs);
    assert_true(!str_contains($joined, 'changeme'), 'Error must not echo secret value');

    $brokerErrs = validate_broker_env(['BROKER_TOKEN' => 'short']);
    assert_eq(1, count($brokerErrs));

    $good = [
        'BROKER_TOKEN' => '0123456789abcdef0123456789abcdef',
        'SESSION_SECRET' => 'fedcba9876543210fedcba9876543210',
        'OWNER_PASSWORD' => 'Str0ngPass!2026',
        'DATABASE_URL' => 'postgresql://agentfactory:dbpass123@db:5432/agentfactory',
        'BROKER_URL' => 'http://broker:8100',
    ];
    assert_eq([], validate_api_env($good, true));
    assert_eq([], validate_broker_env(['BROKER_TOKEN' => $good['BROKER_TOKEN']]));
});

// ---------------------------------------------------------------- 2. AgentFather & input validation
test('AgentFather progression, redaction, and invalid input rejection', function () {
    $redacted = redact('my bot 123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef1234 and sk-proj-1234567890abcdefghij');
    assert_true(!str_contains($redacted, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'), 'Telegram token must be redacted');
    assert_true(!str_contains($redacted, '1234567890abcdefghij'), 'Provider key must be redacted');

    $state = ['answers' => [], 'asking' => af_next([])];
    assert_eq('purpose', $state['asking']);

    [$badNameState, $err] = af_answer(['answers' => ['purpose' => 'Support', 'company' => 'Acme'], 'asking' => 'name'], [], '!');
    assert_true($err !== null);
    assert_eq('name', $badNameState['asking']);

    [$waState, $waErr] = af_answer(['answers' => [], 'asking' => 'channel'], ['WhatsApp (coming soon)'], '');
    assert_true($waErr !== null);

    $cfg = af_build_config(complete_answers());
    assert_true($cfg !== null);
    [$valid, $verr] = validate_config($cfg);
    assert_eq(null, $verr);
    assert_eq('openclaw', $valid['runtime']);

    [$badCfg, $badErr] = validate_config($cfg + ['extra' => 'nope']);
    assert_eq(null, $badCfg);
    assert_true($badErr !== null);
});

// ---------------------------------------------------------------- 3. Auth, cookies, CSRF, CORS, rate limiting
test('broker_authenticate rejects empty and wrong tokens', function () {
    assert_true(!broker_authenticate('', ''));
    assert_true(!broker_authenticate(null, 'anything'));
    $tok = '0123456789abcdef0123456789abcdef';
    assert_true(!broker_authenticate($tok, ''));
    assert_true(!broker_authenticate($tok, 'wrong'));
    assert_true(broker_authenticate($tok, $tok));
});

test('HTTPS cookie detection, logout attributes, CSRF, and CORS', function () {
    assert_true(!is_https_request(['HTTPS' => 'off', 'SERVER_PORT' => '80'], ['COOKIE_SECURE' => 'auto', 'TRUST_PROXY' => 'false']));
    assert_true(is_https_request(['HTTPS' => 'on'], ['COOKIE_SECURE' => 'auto', 'TRUST_PROXY' => 'false']));
    assert_true(is_https_request(['HTTP_X_FORWARDED_PROTO' => 'https'], ['COOKIE_SECURE' => 'auto', 'TRUST_PROXY' => 'true']));
    assert_true(!is_https_request(['HTTP_X_FORWARDED_PROTO' => 'https'], ['COOKIE_SECURE' => 'auto', 'TRUST_PROXY' => 'false']));

    $opts = cookie_options(1, true);
    assert_true($opts['httponly'] && $opts['secure'] && $opts['samesite'] === 'Strict');

    $csrf = csrf_token_for_session('11111111-1111-4111-8111-111111111111', time() + 3600, 'secret-value-123456');
    assert_true(verify_csrf_token($csrf, $csrf));
    assert_true(!verify_csrf_token($csrf, 'invalid'));
    assert_true(!verify_csrf_token($csrf, null));

    assert_throws(HttpError::class, fn() => evaluate_cors('POST', 'https://evil.example', 'localhost:3000', ''), 403);
    $cors = evaluate_cors('POST', 'https://app.example.com', 'api.example.com', 'https://app.example.com');
    assert_eq('https://app.example.com', $cors['Access-Control-Allow-Origin']);
});

test('login rate limiting locks out after 5 failures', function () {
    $store = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$store): array {
        if (str_starts_with($sql, 'SELECT failures, locked_until')) {
            $k = $params[0] . '|' . $params[1];
            return ['rows' => isset($store[$k]) ? [$store[$k]] : []];
        }
        if (str_starts_with($sql, 'SELECT failures, updated_at')) {
            $k = $params[0] . '|' . $params[1];
            return ['rows' => isset($store[$k]) ? [$store[$k]] : []];
        }
        if (str_starts_with($sql, 'INSERT INTO login_attempts')) {
            $k = $params[0] . '|' . $params[1];
            $store[$k] = [
                'failures' => $params[2],
                'locked_until' => $params[3],
                'updated_at' => gmdate('Y-m-d H:i:sP'),
            ];
            return ['rows' => []];
        }
        return ['rows' => []];
    }));

    for ($i = 0; $i < 5; $i++) {
        check_login_rate_limit('owner@acme.test', '127.0.0.1');
        record_login_failure('owner@acme.test', '127.0.0.1');
    }
    assert_throws(HttpError::class, fn() => check_login_rate_limit('owner@acme.test', '127.0.0.1'), 429);
});

test('client IP cannot be spoofed through X-Forwarded-For', function () {
    $peer = ['REMOTE_ADDR' => '172.20.0.9'];
    // Client-forged entries on the left are ignored; the proxy's (rightmost) entry wins.
    assert_eq('203.0.113.7', client_ip($peer + ['HTTP_X_FORWARDED_FOR' => '198.51.100.1, 203.0.113.7'], true));
    assert_eq('203.0.113.7', client_ip($peer + ['HTTP_X_FORWARDED_FOR' => '203.0.113.7'], true));
    // Garbage falls back to the socket peer, and the header is ignored when no proxy is trusted.
    assert_eq('172.20.0.9', client_ip($peer + ['HTTP_X_FORWARDED_FOR' => 'x" OR 1=1'], true));
    assert_eq('172.20.0.9', client_ip($peer + ['HTTP_X_FORWARDED_FOR' => '198.51.100.1'], false));
});

test('login is capped per account across IPs and old attempts are pruned', function () {
    $recentFailures = 0;
    $pruned = 0;
    set_pdo(new MockPdo(function (string $sql) use (&$recentFailures, &$pruned): array {
        if (str_starts_with($sql, 'SELECT COALESCE(SUM(failures)')) {
            return ['rows' => [['n' => $recentFailures]]];
        }
        if (str_starts_with($sql, 'DELETE FROM login_attempts WHERE updated_at')) {
            $pruned++;
        }
        return ['rows' => []];
    }));
    $recentFailures = LOGIN_ACCOUNT_MAX_FAILURES - 1;
    check_login_rate_limit('owner@acme.test', '198.51.100.99'); // fresh IP, under the account cap
    $recentFailures = LOGIN_ACCOUNT_MAX_FAILURES;
    assert_throws(HttpError::class, fn() => check_login_rate_limit('owner@acme.test', '198.51.100.100'), 429);
    record_login_failure('owner@acme.test', '198.51.100.100');
    assert_eq(1, $pruned);
});

// ---------------------------------------------------------------- 4. Manifest, secrets, and redaction
test('manifest building, broker validation, and secret atomic storage', function () {
    $aid = '11111111-1111-4111-8111-111111111111';
    $agentRow = [
        'id' => $aid,
        'name' => 'Nova',
        'job' => 'Support for Acme',
        'instructions' => 'Answer questions politely.',
        'prohibited_tasks' => json_encode(['Give legal advice']),
        'channel_type' => 'telegram',
        'secret_ref' => 'sec_' . str_repeat('a', 32),
        'runtime' => 'openclaw',
        'model' => 'claude-sonnet-4-6',
        'allowed_users' => json_encode(['123456789']),
    ];
    $m = manifest($agentRow);
    $validated = validate_manifest($m, $aid);
    assert_eq($aid, $validated['agent_id']);

    $oc = json_decode(openclaw_config($validated), true);
    assert_eq(['*'], $oc['tools']['deny']);
    assert_eq('allowlist', $oc['channels']['telegram']['dmPolicy']);

    $dir = sys_get_temp_dir() . '/af_test_secrets_' . bin2hex(random_bytes(4));
    mkdir($dir, 0700, true);
    try {
        $tok = '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef1234';
        $res = store_telegram_secret($tok, fn() => ['ok' => true, 'username' => 'novabot'], $dir);
        assert_eq('@novabot', $res['account']);
        $path = $dir . '/' . $res['secret_ref'];
        assert_true(is_file($path));
        assert_eq(0600, fileperms($path) & 0777);

        // Duplicate token refused
        assert_throws(HttpError::class, fn() => store_telegram_secret($tok, fn() => ['ok' => true, 'username' => 'novabot'], $dir), 409);

        delete_secret($res['secret_ref'], $dir);
        assert_true(!is_file($path));
    } finally {
        array_map('unlink', glob("$dir/*") ?: []);
        @unlink("$dir/.secrets.lock");
        @rmdir($dir);
    }

    assert_true(!str_contains(broker_redact('err 123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef1234'), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'));
});

test('skills library: tools, catalog and custom skills; turned-off ones are not offered to Agent Father', function () {
    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $custom = [['id' => 'my-refund-policy', 'name' => 'Refund policy', 'description' => 'Refund rules', 'instructions' => 'Refunds up to 14 days.']];
    $writes = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use ($custom, &$writes): array {
        if (str_starts_with($sql, 'SELECT skill_id, enabled FROM account_skills')) {
            return ['rows' => [['skill_id' => 'lead-qualification', 'enabled' => false], ['skill_id' => 'tool:web-search', 'enabled' => false]]];
        }
        if (str_starts_with($sql, 'SELECT skills, features FROM agents')) {
            return ['rows' => [['skills' => json_encode([['id' => 'faq-knowledge-base', 'name' => 'FAQ', 'description' => '', 'instructions' => 'x', 'enabled' => true]]), 'features' => json_encode(['memory' => true])]]];
        }
        if (str_starts_with($sql, 'SELECT id, name, description, instructions FROM account_custom_skills')) {
            return ['rows' => $custom];
        }
        if (str_starts_with($sql, 'INSERT INTO account_custom_skills') || str_starts_with($sql, 'INSERT INTO account_skills')) {
            $writes[] = $params;
        }
        return ['rows' => []];
    }));
    $lib = account_skill_library($tid, ['anthropic', 'tavily']);
    $skills = array_column($lib['skills'], null, 'id');
    $tools = array_column($lib['tools'], null, 'id');
    assert_eq(count(skill_catalog()) + 1, count($skills), 'catalog + custom skills');
    assert_true(count(skill_catalog()) >= 10 && isset($skills['hermes-meeting-action-items']), 'Hermes skills are in the catalog');
    assert_true(strlen($skills['hermes-meeting-action-items']['instructions']) > 500);
    assert_eq('Custom', $skills['my-refund-policy']['source']);
    assert_true($skills['my-refund-policy']['custom']);
    assert_eq(false, $skills['lead-qualification']['active']);
    assert_eq(1, $skills['faq-knowledge-base']['used_by']);
    assert_eq(false, $tools['web-search']['active']);
    assert_eq(['openclaw' => false, 'hermes' => true], $tools['web-search']['ready'], 'Hermes has its Tavily key, OpenClaw lacks Gemini');
    assert_eq(1, $tools['memory']['used_by']);
    assert_eq([], $lib['unavailable'], 'every tool is in the library: the owner turns it on or off');
    foreach (['code', 'files', 'web-pages', 'browser', 'media', 'voice', 'scheduled-tasks'] as $risky) {
        assert_eq(false, $tools[$risky]['active'], "$risky is off by default");
    }
    assert_true($tools['code']['risk'] !== null && $tools['files']['risk'] !== null, 'risky tools carry a warning');
    assert_eq(['openclaw' => false, 'hermes' => true], $tools['browser']['ready'], 'browser: Hermes only');
    assert_eq(['openclaw' => true, 'hermes' => true], $tools['code']['ready']);
    assert_eq(['openclaw' => false, 'hermes' => false], $tools['media']['ready'], 'media needs Gemini; Hermes not supported');

    $active = array_column(active_skill_catalog($tid), 'id');
    assert_true(in_array('my-refund-policy', $active, true) && !in_array('lead-qualification', $active, true));
    $tool = mcp_call_tool('list_skill_catalog', [], ['chat_id' => 'c', 'tenant_id' => $tid, 'user_id' => 'u']);
    assert_true(!in_array('lead-qualification', array_column($tool['skills'], 'id'), true), 'Agent Father only sees active skills');
    assert_eq(['memory'], array_column($tool['tools'], 'feature'), 'web search is turned off: not offered');

    // Attaching: custom skills by id; turned-off skills and tools are refused.
    assert_eq('Refunds up to 14 days.', apply_skill_operation([], 'add', ['catalog_id' => 'my-refund-policy'], $tid)[0]['instructions']);
    assert_throws(HttpError::class, fn() => apply_skill_operation([], 'add', ['catalog_id' => 'lead-qualification'], $tid), 422);
    assert_throws(HttpError::class, fn() => assert_tools_allowed($tid, ['web_search' => true]), 422);
    assert_tools_allowed($tid, ['web_search' => true], ['web_search' => true]); // already on: editing other things is fine
    assert_tools_allowed($tid, ['memory' => true]);
    assert_throws(HttpError::class, fn() => assert_tools_allowed($tid, ['code' => true]), 422); // off by default

    // Custom skills: "my-" ids, validated, no clash with the catalog.
    $saved = save_custom_skill($tid, ['name' => 'Opening hours!', 'description' => 'Hours', 'instructions' => 'Open 9-18.']);
    assert_eq('my-opening-hours', $saved['id']);
    assert_throws(HttpError::class, fn() => save_custom_skill($tid, ['name' => 'Refund policy', 'instructions' => 'x']), 409);
    assert_throws(HttpError::class, fn() => save_custom_skill($tid, ['name' => 'Empty', 'instructions' => '']), 422);
    set_account_skill($tid, 'tool:web-search', true);
    assert_throws(HttpError::class, fn() => set_account_skill($tid, 'tool:teleport', true), 404); // unknown tool
    assert_throws(HttpError::class, fn() => set_account_skill($tid, 'not-a-skill', true), 404);
});

test('agent tools survive the whole path: API validation, manifest, broker validation, runtime config', function () {
    // The broker validates manifests on its own: every tool feature the API accepts must pass it too.
    [$features] = validate_features(array_fill_keys(AGENT_TOOL_FEATURES, true));
    $aid = '11111111-1111-4111-8111-111111111111';
    $row = [
        'id' => $aid, 'name' => 'John', 'job' => 'Ops', 'instructions' => 'Help.', 'prohibited_tasks' => '[]',
        'channel_type' => 'telegram', 'secret_ref' => 'sec_' . str_repeat('a', 32), 'runtime' => 'openclaw',
        'model' => 'claude-sonnet-4-6', 'allowed_users' => '[]', 'features' => json_encode($features),
    ];
    $m = validate_manifest(manifest($row), $aid);
    assert_eq($features, $m['features'], 'all tool features reach the runtime');
    assert_true(in_array('web_fetch', json_decode(openclaw_config($m), true)['tools']['alsoAllow'], true));
    assert_throws(HttpError::class, fn() => validate_manifest(manifest(['features' => json_encode(['code' => 'yes'])] + $row), $aid), 422);
});

test('agent tools: each feature grants only its runtime tools; open internet only for web tools', function () {
    [$f, $err] = validate_features(['code' => true, 'files' => true, 'browser' => false, 'scheduled_tasks' => true]);
    assert_eq(null, $err);
    assert_eq(null, validate_features(['code' => 'yes'])[0], 'tool features are booleans');
    $base = [
        'agent_id' => '11111111-1111-4111-8111-111111111111', 'name' => 'Nova', 'job' => 'Ops', 'instructions' => 'Help.',
        'prohibited_tasks' => [], 'channel_type' => 'telegram', 'secret_ref' => 'sec_' . str_repeat('a', 32),
        'model' => 'claude-sonnet-4-6', 'allowed_users' => ['123456789'],
    ];
    $oc = $base + ['runtime' => 'openclaw', 'features' => ['code' => true, 'files' => true, 'scheduled_tasks' => true]];
    $cfg = json_decode(openclaw_config($oc), true)['tools'];
    assert_true(!isset($cfg['allow']), 'never `allow` on the minimal profile: it would remove every tool');
    foreach (['exec', 'process', 'read', 'write', 'edit', 'apply_patch', 'cron'] as $t) {
        assert_true(in_array($t, $cfg['alsoAllow'], true), "$t granted");
        assert_true(!in_array($t, $cfg['deny'], true), "$t not denied");
    }
    assert_true(in_array('gateway', $cfg['deny'], true) && in_array('browser', $cfg['deny'], true), 'runtime control and browser stay denied');
    assert_true(!in_array('web_fetch', $cfg['alsoAllow'], true));
    assert_true(!needs_open_internet($oc), 'commands do not need the open internet');
    $md = agents_md($oc);
    assert_true(str_contains($md, 'Never read, print or send environment variables'), 'the agent is told to protect its keys');
    assert_true(!str_contains($md, 'You have no tools'));

    $web = $base + ['runtime' => 'openclaw', 'features' => ['web_pages' => true]];
    assert_true(in_array('web_fetch', json_decode(openclaw_config($web), true)['tools']['alsoAllow'], true));
    assert_true(needs_open_internet($web), 'opening pages goes through the open-internet proxy');
    assert_true(!str_contains(agents_md($web), 'Never read, print'), 'no command tools: no extra warning');

    $he = $base + ['runtime' => 'hermes', 'features' => ['browser' => true, 'code' => true, 'files' => true, 'scheduled_tasks' => true]];
    $disabled = explode(',', trim(explode(']', explode('disabled_toolsets: [', hermes_config($he))[1])[0]));
    $disabled = array_map('trim', $disabled);
    foreach (['browser', 'terminal', 'code_execution', 'file', 'cronjob'] as $t) {
        assert_true(!in_array($t, $disabled, true), "Hermes $t enabled");
    }
    foreach (['computer_use', 'delegation', 'discord'] as $t) {
        assert_true(in_array($t, $disabled, true), "Hermes $t stays off");
    }
    assert_true(needs_open_internet($he), 'the Hermes browser needs the open internet');
    assert_true(!needs_open_internet($base + ['runtime' => 'hermes', 'features' => ['code' => true]]));
    // Without a Gemini key, media and voice are not granted (nothing would work).
    $media = $base + ['runtime' => 'openclaw', 'features' => ['media' => true, 'voice' => true]];
    assert_eq([], openclaw_tool_grants($media));
    putenv('GEMINI_API_KEY=AIza' . str_repeat('m', 35));
    assert_eq(['image_generate', 'video_generate', 'music_generate', 'tts'], openclaw_tool_grants($media));
    assert_eq(['GEMINI_API_KEY=AIza' . str_repeat('m', 35)], search_env($media));
    putenv('GEMINI_API_KEY');
});

test('search keys: Tavily key format, and another account never uses the owner\'s .env search keys', function () {
    assert_eq('api_key', provider_key_kind('tavily', 'tvly-' . str_repeat('k', 24)));
    assert_throws(HttpError::class, fn() => provider_key_kind('tavily', 'sk-nope'), 422);
    assert_true(in_array('tavily', PROVIDERS, true));
    putenv('TAVILY_API_KEY=tvly-' . str_repeat('o', 24));
    $m = [
        'runtime' => 'hermes', 'model' => 'claude-sonnet-4-6', 'features' => ['web_search' => true],
        'key_scope' => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    ];
    assert_eq([], search_env($m), 'the .env key belongs to the owner\'s account only');
    assert_true(!web_search_ready($m));
    unset($m['key_scope']);
    assert_true(web_search_ready($m));
    putenv('TAVILY_API_KEY');
});

test('company profile: validation, manifest, agent prompt, Agent Father tool', function () {
    [$ok, $err] = validate_company(['name' => '  Trip   Composer ', 'domain' => 'Travel agency', 'description' => 'Tailor-made trips.']);
    assert_eq(null, $err);
    assert_eq('Trip Composer', $ok['name']);
    assert_eq(null, validate_company(['name' => 'X', 'domain' => 'Travel'])[0], 'name too short');
    assert_eq(null, validate_company(['name' => 'Acme', 'domain' => ''])[0], 'domain required');
    assert_eq(null, validate_company(['name' => 'Acme', 'domain' => 'Travel', 'description' => str_repeat('a', 601)])[0]);

    $aid = '11111111-1111-4111-8111-111111111111';
    $row = [
        'id' => $aid, 'name' => 'Nova', 'job' => 'Bookings and reservations', 'instructions' => 'Help customers book trips.',
        'prohibited_tasks' => '[]', 'channel_type' => 'telegram', 'secret_ref' => 'sec_' . str_repeat('a', 32),
        'runtime' => 'hermes', 'model' => 'claude-sonnet-4-6', 'allowed_users' => '[]',
    ];
    // Without a profile the manifest is unchanged (older accounts keep working).
    assert_true(!array_key_exists('company', manifest($row)));
    $m = validate_manifest(manifest($row, $ok), $aid);
    $md = agents_md($m);
    assert_true(str_contains($md, 'working for **Trip Composer**'), 'agent knows its company');
    assert_true(str_contains($md, '- Field of activity: Travel agency'));
    assert_true(str_contains($md, '- What the company does: Tailor-made trips.'));
    // The broker refuses a malformed company block.
    assert_throws(HttpError::class, fn() => validate_manifest(manifest($row, ['name' => 'A', 'domain' => 'x', 'description' => '']), $aid), 422);
    assert_throws(HttpError::class, fn() => validate_manifest(manifest($row, $ok + ['extra' => 'x']), $aid), 422);

    $names = array_column(af_mcp_tools(), 'name');
    assert_true(in_array('get_company_profile', $names, true), 'Agent Father can read the company');
    assert_true(str_contains(af_soul_md(), 'get_company_profile'));
});

test('accounts are kept apart: own model keys, own Agent Father, open sign-up', function () {
    putenv('SIGNUP_ENABLED');
    assert_true(signup_open(), 'sign-up is open by default');
    putenv('SIGNUP_ENABLED=0');
    assert_true(!signup_open());
    assert_throws(HttpError::class, fn() => signup(['email' => 'a@b.co'], '1.2.3.4'), 403);
    putenv('SIGNUP_ENABLED');

    $tb = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    $tc = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    $dir = sys_get_temp_dir() . '/af_scope_' . bin2hex(random_bytes(4));
    mkdir($dir, 0700, true);
    putenv('GROQ_API_KEY=gsk_' . str_repeat('o', 30));
    try {
        // The .env key is the owner's only.
        assert_true(provider_credential('groq', $dir) !== null);
        assert_eq(null, provider_credential('groq', $dir, $tb));
        store_provider_credential('groq', 'gsk_' . str_repeat('b', 30), fn() => true, $dir, $tb);
        assert_eq('gsk_' . str_repeat('b', 30), provider_credential('groq', $dir, $tb)['value']);
        assert_eq(null, provider_credential('groq', $dir, $tc), 'account C does not see account B\'s key');
        assert_eq('gsk_' . str_repeat('o', 30), provider_credential('groq', $dir)['value'], 'the owner keeps its key');
        assert_true(str_contains(model_env(model_spec('groq-gpt-oss-120b'), 'hermes', $dir, $tb), str_repeat('b', 30)));
        assert_throws(HttpError::class, fn() => model_env(model_spec('groq-gpt-oss-120b'), 'hermes', $dir, $tc), 500);
        delete_provider_credential('groq', $dir, $tb);
        assert_eq(null, provider_credential('groq', $dir, $tb));
        assert_true(provider_credential('groq', $dir) !== null, 'removing B\'s key leaves the owner\'s');
        // Agent Father: own key and own container per account.
        store_af_provider_credential('groq', null, 'gsk_' . str_repeat('f', 30), fn() => true, $dir, $tb);
        assert_true(af_provider_status($dir, $tb)['configured']);
        assert_true(!af_provider_status($dir, $tc)['configured']);
        assert_true(af_container_name($tb) !== af_container_name($tc) && af_container_name($tb) !== af_container_name(''));
        assert_true(af_gateway_key($dir, $tb) !== af_gateway_key($dir, $tc));
    } finally {
        putenv('GROQ_API_KEY');
        array_map('unlink', glob("$dir/*") ?: []);
        @rmdir($dir);
    }
    assert_throws(HttpError::class, fn() => key_scope('../etc'), 422);

    // An agent of another account is deployed with that account's key scope.
    $aid = '11111111-1111-4111-8111-111111111111';
    $row = [
        'id' => $aid, 'name' => 'Nova', 'job' => 'Bookings', 'instructions' => 'Help customers.',
        'prohibited_tasks' => '[]', 'channel_type' => 'telegram', 'secret_ref' => 'sec_' . str_repeat('a', 32),
        'runtime' => 'hermes', 'model' => 'claude-sonnet-4-6', 'allowed_users' => '[]',
    ];
    assert_eq($tb, validate_manifest(manifest($row, null, $tb), $aid)['key_scope']);
    assert_true(!array_key_exists('key_scope', manifest($row)), 'the owner\'s agents are unchanged');

    // Broker calls fail closed when the request did not identify its account.
    unset($GLOBALS['af_key_scope']);
    assert_throws(RuntimeException::class, fn() => key_scope_query());
});

// ---------------------------------------------------------------- 5. Negative cases: confirm, tenant isolation, enqueue, cleanup, worker
test('negative cases: cross-tenant session, duplicate confirm, broker failure, DB failure + compensation', function () {
    $tenantA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $tenantB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    $userA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    $sid = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    $uA = ['id' => $userA, 'tenant_id' => $tenantA, 'email' => 'a@acme.test', 'role' => 'owner'];
    $uB = ['id' => 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'tenant_id' => $tenantB, 'email' => 'b@acme.test', 'role' => 'owner'];

    $draft = json_encode(['answers' => complete_answers(), 'asking' => null]);
    $sessionStatus = 'open';
    $failOnAgentInsert = false;
    $agents = [];

    $pdo = new MockPdo(function (string $sql, array $params) use ($sid, $tenantA, $userA, $draft, &$sessionStatus, &$failOnAgentInsert, &$agents): array {
        if (str_contains($sql, 'FROM agentfather_sessions')) {
            if ($params[0] === $sid && $params[1] === $tenantA && $params[2] === $userA) {
                return ['rows' => [[
                    'id' => $sid,
                    'tenant_id' => $tenantA,
                    'user_id' => $userA,
                    'status' => $sessionStatus,
                    'draft_config' => $draft,
                ]]];
            }
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'INSERT INTO agents')) {
            if ($failOnAgentInsert) {
                throw make_pdo_exception('23502', 'null value violates not-null constraint');
            }
            $agents[$params[0]] = [
                'id' => $params[0],
                'tenant_id' => $params[1],
                'name' => $params[2],
                'job' => $params[3],
                'instructions' => $params[4],
                'prohibited_tasks' => $params[5],
                'channel_type' => $params[6],
                'channel_account' => $params[7],
                'secret_ref' => $params[8],
                'enabled' => true,
                'state' => 'starting',
                'runtime' => $params[9],
                'model' => $params[10],
                'allowed_users' => $params[11],
                'state_reason' => null,
                'last_message_at' => null,
                'created_at' => gmdate(DATE_ATOM),
            ];
            return ['rows' => []];
        }
        if (str_starts_with($sql, "UPDATE agentfather_sessions SET status='confirmed'")) {
            $sessionStatus = 'confirmed';
            return ['rows' => [['id' => $sid]]];
        }
        if (str_starts_with($sql, 'SELECT * FROM agents WHERE id=?')) {
            return ['rows' => isset($agents[$params[0]]) ? [$agents[$params[0]]] : []];
        }
        return ['rows' => []];
    });
    set_pdo($pdo);

    // Cross-tenant session -> 404
    assert_throws(HttpError::class, fn() => confirm_agent_session($sid, $uB, ['telegram_token' => '123:abc']), 404);

    // Broker failure -> 502, transaction rolled back, no agent created
    set_broker_handler(function () {
        throw new StepError('Deployment broker unreachable', 502);
    });
    assert_throws(HttpError::class, fn() => confirm_agent_session($sid, $uA, ['telegram_token' => '123:abc']), 502);
    assert_eq(2, $pdo->rollbacks);
    assert_eq([], $agents);

    // DB failure after secret storage -> rollback + compensating DELETE /secrets/{ref}
    $deletedSecrets = [];
    $failOnAgentInsert = true;
    set_broker_handler(function (string $method, string $path) use (&$deletedSecrets): array {
        if ($method === 'POST' && $path === '/secrets') {
            return ['secret_ref' => 'sec_' . str_repeat('b', 32), 'account' => '@novabot'];
        }
        if ($method === 'DELETE' && str_starts_with($path, '/secrets/')) {
            $deletedSecrets[] = $path;
            return ['deleted' => true];
        }
        return [];
    });
    assert_throws(PDOException::class, fn() => confirm_agent_session($sid, $uA, ['telegram_token' => '123:abc']));
    assert_eq(['/secrets/sec_' . str_repeat('b', 32)], $deletedSecrets);
    assert_eq(3, $pdo->rollbacks);

    // Successful confirm -> commits, then duplicate confirm -> 409
    $failOnAgentInsert = false;
    $out = confirm_agent_session($sid, $uA, ['telegram_token' => '123:abc']);
    assert_eq('Nova', $out['name']);
    assert_eq(1, $pdo->commits);
    assert_throws(HttpError::class, fn() => confirm_agent_session($sid, $uA, ['telegram_token' => '123:abc']), 409);
    set_broker_handler(null);
});

test('enqueue maps only 23505 on one_active_job_per_agent to null', function () {
    $agent = ['id' => '11111111-1111-4111-8111-111111111111', 'tenant_id' => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'];

    set_pdo(new MockPdo(function () {
        throw make_pdo_exception('23505', 'duplicate key value violates unique constraint "one_active_job_per_agent"');
    }));
    assert_eq(null, enqueue($agent, 'enable'));

    set_pdo(new MockPdo(function () {
        throw make_pdo_exception('08006', 'connection failure');
    }));
    assert_throws(PDOException::class, fn() => enqueue($agent, 'enable'));
});

test('Docker cleanup failure throws instead of reporting success', function () {
    $id = '11111111-1111-4111-8111-111111111111';
    // Idempotent 404s succeed
    remove_all($id, fn() => [404, '{"message":"no such"}'], 'af-egress');

    // Docker 29: disconnecting egress from a network that does not exist yet answers 500 "not connected"
    remove_all($id, function (string $method, string $path): array {
        if (str_ends_with($path, '/disconnect')) {
            return [500, '{"message":"container abc is not connected to the network af-net-x"}'];
        }
        return [404, '{"message":"not found"}'];
    }, 'af-egress');

    // HTTP 500 on volume delete throws
    assert_throws(RuntimeException::class, function () use ($id) {
        remove_all($id, function (string $method, string $path): array {
            if (str_contains($path, '/volumes/')) {
                return [500, '{"message":"volume in use"}'];
            }
            return [404, '{"message":"not found"}'];
        }, 'af-egress');
    });
});

test('broker re-attaches egress only to its own agent networks', function () {
    $connected = [];
    $transport = function (string $method, string $path, mixed $body = null) use (&$connected): array {
        if ($method === 'GET' && str_starts_with($path, '/networks?')) {
            return [200, json_encode([
                ['Name' => 'af-net-a', 'Labels' => ['af.managed' => 'true', 'af.egress' => 'af-egress']],
                ['Name' => 'af-net-b', 'Labels' => ['af.managed' => 'true']],                          // legacy, unlabelled
                ['Name' => 'af-net-c', 'Labels' => ['af.managed' => 'true', 'af.egress' => 'af-egress']],
                ['Name' => 'af-net-other', 'Labels' => ['af.managed' => 'true', 'af.egress' => 'af-egress-ci']],
            ])];
        }
        if ($method === 'GET' && str_starts_with($path, '/networks/')) {
            $members = $path === '/networks/af-net-c' ? ['x' => ['Name' => 'af-egress']] : ['y' => ['Name' => 'af-agent-1']];
            return [200, json_encode(['Containers' => $members])];
        }
        if ($method === 'POST' && str_ends_with($path, '/connect')) {
            $connected[] = $path;
            return [200, ''];
        }
        return [404, '{}'];
    };
    assert_eq(2, ensure_egress_links($transport, 'af-egress'), 'networks fixed');
    assert_eq(['/networks/af-net-a/connect', '/networks/af-net-b/connect'], $connected);

    // Docker failure on connect is reported, not swallowed
    assert_throws(RuntimeException::class, fn() => ensure_egress_links(function (string $m, string $p) {
        if ($m === 'GET' && str_starts_with($p, '/networks?')) return [200, json_encode([['Name' => 'af-net-a', 'Labels' => ['af.egress' => 'af-egress']]])];
        if ($m === 'GET') return [200, json_encode(['Containers' => []])];
        return [500, '{"message":"boom"}'];
    }, 'af-egress'));
});

test('worker restart recovery re-queues interrupted running jobs without failing agents', function () {
    $aid = '11111111-1111-4111-8111-111111111111';
    $jid = '22222222-2222-4222-8222-222222222222';
    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $job = ['id' => $jid, 'tenant_id' => $tid, 'agent_id' => $aid, 'type' => 'create', 'state' => 'running'];
    $agentState = 'starting';
    $events = [];

    set_pdo(new MockPdo(function (string $sql, array $params) use (&$job, &$agentState, &$events): array {
        if (str_starts_with($sql, "SELECT * FROM jobs WHERE state='running'")) {
            return ['rows' => $job['state'] === 'running' ? [$job] : []];
        }
        if (str_starts_with($sql, "SELECT * FROM jobs WHERE state='rolling_back'")) {
            return ['rows' => []];
        }
        if (str_starts_with($sql, "UPDATE jobs SET state='queued'")) {
            $job['state'] = 'queued';
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'INSERT INTO events')) {
            $events[] = $params[3];
            return ['rows' => []];
        }
        return ['rows' => []];
    }));

    $count = recover_interrupted_jobs(true);
    assert_eq(1, $count);
    assert_eq('queued', $job['state']);
    assert_eq('starting', $agentState);
    assert_eq(['job_recovered'], $events);
});

test('create pulls the image in its own step, with a timeout and lease longer than the pull', function () {
    $aid = '11111111-1111-4111-8111-111111111111';
    $agent = [
        'id' => $aid, 'tenant_id' => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'name' => 'Nova', 'job' => 'support',
        'instructions' => 'Be helpful.', 'prohibited_tasks' => '[]', 'channel_type' => 'telegram',
        'secret_ref' => 'sec_' . str_repeat('a', 32), 'runtime' => 'hermes', 'model' => 'claude-haiku-5-5', 'allowed_users' => '[]',
    ];
    $leases = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use ($agent, &$leases): array {
        if (str_starts_with($sql, 'SELECT * FROM agents WHERE id=?')) {
            return ['rows' => [$agent]];
        }
        if (str_starts_with($sql, 'UPDATE jobs SET current_step=?')) {
            $leases[$params[0]] = $params[1];
        }
        return ['rows' => []];
    }));
    $calls = [];
    set_broker_handler(function (string $method, string $path, ?array $json, array $query, int $timeout) use (&$calls): array {
        $calls[] = "$method $path $timeout";
        return str_ends_with($path, '/create') ? ['container_id' => 'c1'] : [];
    });
    run_job(['id' => '22222222-2222-4222-8222-222222222222', 'agent_id' => $aid, 'type' => 'create']);
    set_broker_handler(null);

    assert_eq([
        'POST /images/hermes/pull ' . BROKER_PULL_TIMEOUT,
        "POST /agents/$aid/create " . BROKER_TIMEOUT,
        "POST /agents/$aid/start " . BROKER_TIMEOUT,
    ], $calls);
    // The API outwaits the broker's Docker pull, and the lease outlives the API's wait.
    assert_true(BROKER_PULL_TIMEOUT > IMAGE_PULL_TIMEOUT, 'API must wait longer than the broker pull');
    assert_true($leases['pull_image'] > BROKER_PULL_TIMEOUT, 'pull lease must outlive the pull call');
    assert_true($leases['create_container'] > BROKER_TIMEOUT, 'create lease must outlive the create call');
});

test('broker pulls a missing pinned image once and never pulls an existing one', function () {
    $image = 'nousresearch/hermes-agent:v1@sha256:' . str_repeat('a', 64);
    $calls = [];
    $present = false;
    $transport = function (string $method, string $path, mixed $body, string $ct, int $timeout) use (&$calls, &$present): array {
        $calls[] = "$method " . strtok($path, '?') . " $timeout";
        if ($method === 'GET') {
            return $present ? [200, '{}'] : [404, '{"message":"no such image"}'];
        }
        $present = true;
        return [200, '{}'];
    };
    assert_eq(true, ensure_image($image, $transport));
    assert_eq(['GET /images/' . rawurlencode($image) . '/json 30', 'POST /images/create ' . IMAGE_PULL_TIMEOUT], $calls);
    $calls = [];
    assert_eq(false, ensure_image($image, $transport));
    assert_eq(1, count($calls));
});

test('switch only queues valid transitions and is a no-op when already there', function () {
    assert_eq('enable', switch_job_type('inactive', true));
    assert_eq('create', switch_job_type('failed', true));
    assert_eq('disable', switch_job_type('active', false));
    assert_eq(null, switch_job_type('active', true));
    assert_eq(null, switch_job_type('inactive', false));
    assert_eq(null, switch_job_type('failed', false));
    assert_throws(HttpError::class, fn() => switch_job_type('starting', false), 409);
    assert_throws(HttpError::class, fn() => switch_job_type('stopping', true), 409);
});

test('switch queues the job and moves the agent in one transaction', function () {
    $aid = '11111111-1111-4111-8111-111111111111';
    $u = ['id' => 'u1', 'tenant_id' => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role' => 'owner'];
    $agent = [
        'id' => $aid, 'tenant_id' => $u['tenant_id'], 'state' => 'active', 'enabled' => true, 'name' => 'Nova', 'job' => 'x',
        'channel_type' => 'telegram', 'channel_account' => '@nova', 'runtime' => 'openclaw', 'model' => 'm',
        'state_reason' => null, 'last_message_at' => null, 'created_at' => '2026-01-01T00:00:00Z', 'allowed_users' => '[]',
    ];
    $log = [];
    $dupJob = false;
    $pdo = new MockPdo(function (string $sql, array $params) use (&$agent, &$log, &$dupJob, &$pdo): array {
        if (str_contains($sql, 'FROM agents WHERE id=?')) {
            $log[] = str_contains($sql, 'FOR UPDATE') ? 'lock' : 'read';
            return ['rows' => [$agent]];
        }
        if (str_starts_with($sql, 'INSERT INTO jobs')) {
            if ($dupJob) {
                throw make_pdo_exception('23505', 'duplicate key value violates unique constraint "one_active_job_per_agent"');
            }
            $log[] = 'job:' . $params[3] . ($pdo->inTransaction() ? ' (tx)' : '');
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'UPDATE agents SET enabled=?')) {
            $log[] = 'agent:' . $params[1] . ($pdo->inTransaction() ? ' (tx)' : '');
            $agent['state'] = $params[1];
        }
        return ['rows' => []];
    });
    set_pdo($pdo);

    $out = switch_agent($aid, $u, false);
    assert_eq(['lock', 'job:disable (tx)', 'agent:stopping (tx)', 'read'], $log);
    assert_eq(1, $pdo->commits);
    assert_eq('stopping', $out['state']);

    // Already active and switched on: nothing queued, nothing changed.
    $agent['state'] = 'active';
    $log = [];
    switch_agent($aid, $u, true);
    assert_eq(['lock', 'read'], $log);

    // Another job slipped in: 409 and the transaction is rolled back (agent not moved).
    $dupJob = true;
    assert_throws(HttpError::class, fn() => switch_agent($aid, $u, false), 409);
    assert_eq(1, $pdo->rollbacks);
    assert_eq('active', $agent['state']);
});

test('agents stuck in starting/stopping without a job are settled from the container', function () {
    $rows = [
        ['id' => 'a-run', 'tenant_id' => 't', 'state' => 'starting'],
        ['id' => 'a-stop', 'tenant_id' => 't', 'state' => 'stopping'],
        ['id' => 'a-dead', 'tenant_id' => 't', 'state' => 'starting'],
    ];
    $updates = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use ($rows, &$updates): array {
        if (str_starts_with($sql, "SELECT * FROM agents WHERE state IN ('starting','stopping')")) {
            return ['rows' => $rows];
        }
        if (str_starts_with($sql, 'UPDATE agents SET state=?')) {
            $updates[$params[3]] = [$params[0], $params[1], $params[4]];
            return ['rows' => [['id' => $params[3]]]];
        }
        return ['rows' => []];
    }));
    set_broker_handler(fn(string $m, string $path) => ['running' => $path === '/agents/a-run/status']);
    assert_eq(3, settle_stuck_agents());
    set_broker_handler(null);
    assert_eq(['active', 'true', 'starting'], $updates['a-run']);
    assert_eq(['inactive', 'false', 'stopping'], $updates['a-stop']);
    assert_eq(['failed', 'false', 'starting'], $updates['a-dead']);
});

test('AgentFather refuses an answer that would push the instructions over the limit', function () {
    $answers = complete_answers();
    unset($answers['knowledge'], $answers['tone'], $answers['language'], $answers['prohibited'], $answers['fallback'],
          $answers['runtime'], $answers['model'], $answers['channel'], $answers['access']);
    $answers['purpose'] = str_repeat('p', 160);
    $answers['company'] = str_repeat('c', 199);
    $state = ['answers' => $answers, 'asking' => 'knowledge'];

    // 3000 characters is fine on its own, but not with long purpose/company/tones: refused right away.
    $tooLong = str_repeat('k', 3000);
    $state1 = $state;
    $state1['answers']['tone'] = array_map(fn($i) => str_repeat("t$i", 140), range(1, 4));
    [$same, $err] = af_answer($state1, [], $tooLong);
    assert_true($err !== null && str_contains($err, 'shorten this answer by at least'), 'expected a length error');
    assert_eq('knowledge', $same['asking'], 'stays on the same question');

    // Without the long tones the same knowledge fits, and the finished config validates.
    [$next, $err] = af_answer($state, [], $tooLong);
    assert_eq(null, $err);
    $full = $next['answers'] + complete_answers();
    [$cfg, $verr] = validate_config(af_build_config($full));
    assert_eq(null, $verr);
    assert_true(mb_strlen($cfg['instructions']) <= AF_INSTRUCTIONS_MAX);
});

test('AgentFather offers no model choices when every provider is disconnected', function () {
    $GLOBALS['af_enabled_providers'] = [];
    $q = af_question('model');
    unset($GLOBALS['af_enabled_providers']);
    // The UI shows its recovery actions for exactly this shape: choice-only and empty.
    assert_eq([], $q['options']);
    assert_eq(false, $q['other']);
    assert_eq('single', $q['kind']);
});

test('broker keeps the data volume unless asked to drop it', function () {
    $id = '11111111-1111-4111-8111-111111111111';
    $deleted = [];
    $transport = function (string $method, string $path) use (&$deleted): array {
        if ($method === 'DELETE') {
            $deleted[] = strtok($path, '?');
        }
        return [404, '{"message":"no such"}'];
    };
    remove_all($id, $transport, 'af-egress', keepVolume: true);
    assert_eq(["/containers/af-agent-$id", "/networks/af-net-$id"], $deleted);
    $deleted = [];
    remove_all($id, $transport, 'af-egress');
    assert_eq("/volumes/af-data-$id", end($deleted));
});

test('Off/On and re-creating an agent that ran keep its data; a failed first create does not', function () {
    $aid = '11111111-1111-4111-8111-111111111111';
    $agent = [
        'id' => $aid, 'tenant_id' => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'name' => 'Nova', 'job' => 'support',
        'instructions' => 'Be helpful.', 'prohibited_tasks' => '[]', 'channel_type' => 'telegram',
        'secret_ref' => 'sec_' . str_repeat('a', 32), 'runtime' => 'openclaw', 'model' => 'claude-haiku-5-5', 'allowed_users' => '[]',
    ];
    $ranBefore = false;
    set_pdo(new MockPdo(function (string $sql) use ($agent, &$ranBefore): array {
        if (str_starts_with($sql, 'SELECT * FROM agents WHERE id=?')) {
            return ['rows' => [$agent]];
        }
        if (str_starts_with($sql, "SELECT 1 FROM events WHERE agent_id=? AND type='start_and_health_check'")) {
            return ['rows' => $ranBefore ? [['?column?' => 1]] : []];
        }
        if (str_starts_with($sql, 'SELECT current_step')) {
            return ['rows' => [['current_step' => 'start_and_health_check']]];
        }
        return ['rows' => []];
    }));
    $seen = [];
    set_broker_handler(function (string $method, string $path, ?array $json, array $query) use (&$seen): array {
        if (str_ends_with($path, '/start')) {
            throw new StepError('Agent runtime exited during start', 500);  // force a rollback
        }
        $seen["$method " . (str_ends_with($path, '/create') ? 'create' : (str_ends_with($path, '/pull') ? 'pull' : 'delete'))] = $query['keep_data'] ?? 'no';
        return ['container_id' => 'c1'];
    });
    $job = fn(string $type) => ['id' => '22222222-2222-4222-8222-222222222222', 'agent_id' => $aid, 'type' => $type];

    run_job($job('enable'));                       // Off -> On
    assert_eq(['true', 'true'], [$seen['POST create'], $seen['DELETE delete']]);

    $seen = [];
    run_job($job('create'));                       // first create that never ran: data may go
    assert_eq(['no', 'no'], [$seen['POST create'], $seen['DELETE delete']]);

    $seen = [];
    $ranBefore = true;
    run_job($job('create'));                       // re-create after a failure, agent had run before
    assert_eq(['true', 'true'], [$seen['POST create'], $seen['DELETE delete']]);
    set_broker_handler(null);
});

test('reconcile surfaces unhealthy agents after a grace period and only polls running ones', function () {
    $agent = ['id' => 'health-1', 'tenant_id' => 't', 'state' => 'active', 'last_message_at' => null, 'channel_type' => 'telegram'];
    $polledSql = null;
    $events = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$agent, &$polledSql, &$events): array {
        if (str_starts_with($sql, "SELECT * FROM agents WHERE state IN ('active','unhealthy')")) {
            $polledSql = $sql;
            return ['rows' => [$agent]];
        }
        if (str_starts_with($sql, 'UPDATE agents SET state=?')) {     // guarded transition
            $agent['state'] = $params[0];
            return ['rows' => [['id' => $agent['id']]]];
        }
        if (str_starts_with($sql, 'INSERT INTO events')) {
            $events[] = $params[3];
        }
        return ['rows' => []];
    }));
    $health = 'unhealthy';
    set_broker_handler(function () use (&$health): array {
        return ['running' => true, 'health' => $health, 'last_activity' => null];
    });

    reconcile();
    reconcile();
    assert_eq('active', $agent['state'], 'a short blip is not reported');
    reconcile();
    assert_eq('unhealthy', $agent['state'], 'reported after UNHEALTHY_CHECKS passes');
    $health = 'healthy';
    reconcile();
    assert_eq('active', $agent['state'], 'back to active once healthy');
    assert_eq(['health_degraded', 'health_recovered'], $events);
    // Inactive agents are no longer polled.
    assert_true(!str_contains((string)$polledSql, "'inactive'"), 'inactive agents must not be polled');
    set_broker_handler(null);
});

test('an unhealthy agent can still be switched off', function () {
    assert_eq('disable', switch_job_type('unhealthy', false));
    assert_eq(null, switch_job_type('unhealthy', true));
});

test('a failed delete switches the agent off and only Delete can retry it', function () {
    $aid = '11111111-1111-4111-8111-111111111111';
    $agent = ['id' => $aid, 'tenant_id' => 't', 'state' => 'active', 'enabled' => true, 'secret_ref' => 'sec_' . str_repeat('a', 32)];
    $set = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use ($agent, &$set): array {
        if (str_starts_with($sql, 'SELECT * FROM agents WHERE id=?')) {
            return ['rows' => [$agent]];
        }
        if (str_starts_with($sql, 'UPDATE agents SET')) {
            $set = $params;
        }
        return ['rows' => []];
    }));
    set_broker_handler(function (): array {
        throw new StepError('Docker cleanup DELETE /volumes/af-data-x failed: volume in use', 500);
    });
    run_job(['id' => '22222222-2222-4222-8222-222222222222', 'agent_id' => $aid, 'type' => 'delete']);
    set_broker_handler(null);
    // UPDATE agents SET state=?, enabled=?, state_reason=? WHERE id=?
    assert_eq('delete_failed', $set[0]);
    assert_eq('false', $set[1], 'switched off');
    assert_true(str_starts_with($set[2], 'Delete failed:'));
    assert_throws(HttpError::class, fn() => switch_job_type('delete_failed', false), 409);
    assert_throws(HttpError::class, fn() => switch_job_type('delete_failed', true), 409);
});

test('office status comes only from the platform state and real events', function () {
    $now = 1_800_000_000;
    $ev = fn(string $kind, int $age, array $meta = []) => ['kind' => $kind, 'ts' => $now - $age, 'meta' => $meta];
    // Platform state wins: a switched-off or failing agent never looks busy.
    assert_eq('paused', office_status('inactive', $ev('task.started', 1), true, $now)['status']);
    assert_eq('unavailable', office_status('unhealthy', $ev('agent.thinking', 1), true, $now)['status']);
    assert_eq('failed', office_status('delete_failed', null, false, $now)['status']);
    // No live feed: say so instead of guessing.
    assert_eq('unavailable', office_status('active', $ev('agent.thinking', 1), false, $now)['status']);
    // Live, real events.
    assert_eq('waiting', office_status('active', null, true, $now)['status']);
    assert_eq('thinking', office_status('active', $ev('task.started', 3), true, $now)['status']);
    assert_eq('thinking', office_status('active', $ev('agent.thinking', 3, ['reasoning' => true]), true, $now)['status']);
    assert_eq('working', office_status('active', $ev('agent.action_started', 2, ['tool' => 'read_file']), true, $now)['status']);
    assert_eq('searching', office_status('active', $ev('agent.action_started', 2, ['tool' => 'web_search']), true, $now)['status']);
    assert_eq('completed', office_status('active', $ev('agent.completed', 5), true, $now)['status']);
    assert_eq('waiting', office_status('active', $ev('agent.completed', OFFICE_COMPLETED_HOLD + 1), true, $now)['status']);
    assert_eq('failed', office_status('active', $ev('agent.failed', 5), true, $now)['status']);
    // A turn that never finished does not stay "thinking" forever.
    assert_eq('waiting', office_status('active', $ev('task.started', OFFICE_TURN_TIMEOUT + 1), true, $now)['status']);
});

test('office search details come from the tool arguments, never invented', function () {
    assert_eq(['query' => 'travel agencies albania', 'url' => null], office_search_target(['args' => '{"query":"travel agencies albania"}']));
    assert_eq(['query' => null, 'url' => 'https://example.org'], office_search_target(['args' => '{"url":"https://example.org"}']));
    assert_eq(['query' => null, 'url' => null], office_search_target(['args' => 'not json']));
    assert_true(office_is_search_tool('web_fetch') && !office_is_search_tool('read_file') && !office_is_search_tool(null));
});

test('broker validates what the activity reader returns', function () {
    $out = json_encode(['cursor' => '42', 'events' => [
        ['key' => 'm:1', 'ts' => 1, 'kind' => 'task.started', 'text' => 'hi', 'meta' => []],
        ['key' => 'm:2', 'ts' => 2, 'kind' => 'made.up', 'text' => 'x', 'meta' => []],       // unknown kind: dropped
        ['ts' => 3, 'kind' => 'agent.completed', 'text' => 'no key'],                        // no key: dropped
    ]]);
    $frame = fn(int $stream, string $data) => chr($stream) . "\0\0\0" . pack('N', strlen($data)) . $data;
    $transport = function (string $method, string $path) use ($out, $frame): array {
        return match (true) {
            str_ends_with($path, '/exec') => [201, '{"Id":"e1"}'],
            str_ends_with($path, '/start') => [200, $frame(1, $out) . $frame(2, 'warning on stderr')],
            str_ends_with($path, '/json') => [200, '{"ExitCode":0}'],
            default => [404, '{}'],
        };
    };
    $res = read_activity('af-agent-x', 'hermes', '0', '10000:10000', $transport);
    assert_eq('42', $res['cursor']);
    assert_eq(['task.started'], array_column($res['events'], 'kind'));
    assert_throws(RuntimeException::class, fn() => read_activity('af-agent-x', 'other', '0', 'u', $transport));
});

test('office messages: real reply parsing for both runtimes', function () {
    $frame = fn(string $data) => chr(1) . "\0\0\0" . pack('N', strlen($data)) . $data;
    $mk = function (string $stdout, int $exit = 0) use ($frame): callable {
        return function (string $method, string $path, mixed $body = null) use ($stdout, $exit, $frame): array {
            if (str_ends_with($path, '/exec')) {
                // The message is one argv element, never a shell string.
                assert_true(!in_array('sh', $body['Cmd'], true), 'no shell');
                return [201, '{"Id":"e1"}'];
            }
            return str_ends_with($path, '/start') ? [200, $frame($stdout)] : [200, json_encode(['ExitCode' => $exit])];
        };
    };
    $oc = '[gateway] noise' . "\n" . json_encode(['status' => 'ok', 'result' => ['payloads' => [['text' => 'Bonjour'], ['text' => 'Je suis Alex']]]]);
    assert_eq("Bonjour\n\nJe suis Alex", message_agent('c', 'openclaw', 'Hi', '1000:1000', $mk($oc)));
    // OpenClaw answers through its gateway's HTTP endpoint (a tiny node request, never a second OpenClaw process).
    $http = json_encode(['status' => 200, 'body' => json_encode(['choices' => [['message' => ['content' => 'Bonjour par HTTP']]]])]);
    assert_eq('Bonjour par HTTP', message_agent('c', 'openclaw', 'Hi', '1000:1000', $mk($http)));
    $calls = [];
    $fallback = function (string $method, string $path, mixed $body = null) use (&$calls, $frame, $oc): array {
        if (str_ends_with($path, '/exec')) {
            $calls[] = $body['Cmd'][0];
            return [201, json_encode(['Id' => 'e' . count($calls)])];
        }
        if (str_ends_with($path, '/start')) {
            return [200, $frame(end($calls) === 'node' ? json_encode(['status' => 404, 'body' => 'Not Found']) : $oc)];
        }
        return [200, '{"ExitCode":0}'];
    };
    assert_eq("Bonjour\n\nJe suis Alex", message_agent('c', 'openclaw', 'Hi', '1000:1000', $fallback), 'no endpoint yet: falls back to the CLI');
    assert_eq(['node', 'openclaw'], $calls);
    assert_eq('Bonjour !', message_agent('c', 'hermes', 'Hi', '10000:10000', $mk("Bonjour !\n\nsession_id: local-abc\n")));
    assert_throws(RuntimeException::class, fn() => message_agent('c', 'hermes', 'Hi', 'u', $mk("Hermes couldn't start the model connection")));
    assert_throws(RuntimeException::class, fn() => message_agent('c', 'openclaw', 'Hi', 'u', $mk(json_encode(['status' => 'error', 'summary' => 'x']))));
    assert_throws(RuntimeException::class, fn() => message_agent('c', 'openclaw', 'Hi', 'u', $mk('', 1)));
});

test('office messages: refused when empty, a runtime command, agent off, or too many', function () {
    $sent = 0;
    $recent = 0;
    set_pdo(new MockPdo(function (string $sql) use (&$recent): array {
        if (str_starts_with($sql, "SELECT count(*) AS n FROM events WHERE tenant_id=? AND type='office_message'")) {
            return ['rows' => [['n' => $recent]]];
        }
        return ['rows' => []];
    }));
    set_broker_handler(function () use (&$sent): array {
        $sent++;
        return ['reply' => 'Hello, my key is sk-ant-abcdefghijklmnopqrstuvwxyz'];
    });
    $agent = ['id' => 'a1', 'tenant_id' => 't1', 'name' => 'Alex', 'state' => 'active'];
    assert_throws(HttpError::class, fn() => office_message($agent, '   '), 422);
    assert_throws(HttpError::class, fn() => office_message($agent, '/model gpt'), 422);
    // Meetings get their own session; anything else is refused before reaching the agent.
    assert_throws(HttpError::class, fn() => office_message($agent, 'hi', 'telegram'), 422);
    assert_throws(HttpError::class, fn() => office_message($agent, 'hi', 'meet-../../x'), 422);
    assert_throws(HttpError::class, fn() => office_message($agent, str_repeat('a', 2001)), 422);
    assert_throws(HttpError::class, fn() => office_message(['state' => 'inactive'] + $agent, 'hi'), 409);
    $recent = OFFICE_MESSAGES_PER_MINUTE;
    assert_throws(HttpError::class, fn() => office_message($agent, 'hi'), 429);
    assert_eq(0, $sent, 'nothing reached the agent');
    $recent = 0;
    $out = office_message($agent, 'hi');
    assert_eq(1, $sent);
    assert_true(!str_contains($out['reply'], 'sk-ant-'), 'secrets in replies are masked');
    set_broker_handler(null);
});

// ---------------------------------------------------------------- 6. Agent Father provider, skills, features, edit, MCP & proposals
test('Agent Father provider validates OpenAI keys, stores 0600, never leaks secrets, and generates Hermes config', function () {
    $fakeOpenAI = 'sk-' . str_repeat('a', 24);
    assert_eq('api_key', provider_key_kind('openai', $fakeOpenAI));
    assert_throws(HttpError::class, fn() => provider_key_kind('openai', 'sk-ant-api03-' . str_repeat('b', 24)), 422);

    $dir = sys_get_temp_dir() . '/af_test_prov_' . bin2hex(random_bytes(4));
    mkdir($dir, 0700, true);
    try {
        store_af_provider_credential('openai', 'gpt-4.1', $fakeOpenAI, fn() => true, $dir);
        $st = af_provider_status($dir);
        assert_eq(true, $st['configured']);
        assert_eq('openai', $st['provider']);
        assert_eq('gpt-4.1', $st['model']);
        assert_true(!str_contains(json_encode($st), $fakeOpenAI), 'status must never contain secret key');
        assert_eq(0600, fileperms(af_provider_file($dir)) & 0777);

        delete_af_provider_credential($dir);
        assert_eq(false, af_provider_status($dir)['configured']);
        assert_true(is_file(af_provider_off_file($dir)));
    } finally {
        array_map('unlink', glob("$dir/*") ?: []);
        @unlink("$dir/.secrets.lock");
        @rmdir($dir);
    }

    $cfg = af_hermes_config('openai', 'gpt-4.1', 'http://api:8000/internal/mcp');
    assert_true(str_contains($cfg, 'provider: openai-api'));
    assert_true(str_contains($cfg, 'http://api:8000/internal/mcp'));
    assert_true(str_contains($cfg, '${AGENT_FATHER_MCP_TOKEN}'));
});

test('skills and features validate, preserve default-deny when off, and unlock cleanly when enabled', function () {
    $aid = '11111111-1111-4111-8111-111111111111';
    $sk = apply_skill_operation([], 'add', ['catalog_id' => 'faq-knowledge-base']);
    assert_eq(1, count($sk));
    $sk = apply_skill_operation($sk, 'toggle', ['skill_id' => 'faq-knowledge-base', 'enabled' => false]);
    assert_eq(false, $sk[0]['enabled']);
    $sk = apply_skill_operation($sk, 'toggle', ['skill_id' => 'faq-knowledge-base', 'enabled' => true]);

    $m = validate_manifest([
        'agent_id' => $aid,
        'name' => 'Nova',
        'job' => 'Support',
        'instructions' => 'Be helpful and accurate.',
        'prohibited_tasks' => ['Give legal advice'],
        'channel_type' => 'telegram',
        'secret_ref' => 'sec_' . str_repeat('a', 32),
        'runtime' => 'hermes',
        'model' => 'claude-sonnet-4-6',
        'allowed_users' => [],
        'skills' => $sk,
        'features' => ['memory' => true, 'web_search' => true, 'response_style' => 'concise'],
    ], $aid);

    $hc = hermes_config($m);
    assert_true(str_contains($hc, 'memory_enabled: true'));
    assert_true(!str_contains(explode('disabled_toolsets:', $hc)[1], 'skills,'));
    assert_true(str_contains(explode('disabled_toolsets:', $hc)[1], 'web'), 'no Tavily key: Hermes web tools stay off');
    putenv('TAVILY_API_KEY=tvly-' . str_repeat('t', 24));
    assert_true(!preg_match('/\bweb\b/', explode('disabled_toolsets:', hermes_config($m))[1]), 'Tavily key: web tools on');
    assert_eq(['TAVILY_API_KEY=tvly-' . str_repeat('t', 24)], search_env($m));
    assert_true(str_contains(agents_md($m), 'Web search is enabled'));
    putenv('TAVILY_API_KEY');

    $m['runtime'] = 'openclaw';
    $oc = json_decode(openclaw_config($m), true);
    assert_true(!in_array('web_search', $oc['tools']['alsoAllow'], true), 'no Gemini key: no web search');
    assert_true(in_array('exec', $oc['tools']['deny'], true));
    putenv('GEMINI_API_KEY=AIza' . str_repeat('g', 35));
    $oc = json_decode(openclaw_config($m), true);
    assert_true(in_array('web_search', $oc['tools']['alsoAllow'], true), 'Gemini key: web search through Google');
    assert_true(!in_array('web_fetch', $oc['tools']['alsoAllow'], true), 'pages are not fetched directly (firewall)');
    assert_eq('gemini', $oc['tools']['web']['search']['provider']);
    assert_eq(['GEMINI_API_KEY=AIza' . str_repeat('g', 35)], search_env($m));
    putenv('GEMINI_API_KEY');

    // Nested directory entries in tar() include every ancestor directory.
    $archive = tar(['workspace/skills/faq-knowledge-base/SKILL.md' => skill_md($sk[0])], 1000);
    assert_true(str_contains($archive, 'workspace/'));
    assert_true(str_contains($archive, 'workspace/skills/'));
    assert_true(str_contains($archive, 'workspace/skills/faq-knowledge-base/'));
});

test('edit_agent updates active agents with reconfigure job keeping data', function () {
    $aid = '11111111-1111-4111-8111-111111111111';
    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $u = ['id' => 'u1', 'tenant_id' => $tid, 'role' => 'owner'];
    $agent = [
        'id' => $aid, 'tenant_id' => $tid, 'name' => 'Nova', 'job' => 'Support',
        'instructions' => 'Old instructions.', 'prohibited_tasks' => '[]',
        'channel_type' => 'telegram', 'channel_account' => '@nova', 'secret_ref' => 'sec_' . str_repeat('a', 32),
        'enabled' => true, 'state' => 'active', 'runtime' => 'openclaw', 'model' => 'claude-sonnet-4-6',
        'allowed_users' => '[]', 'skills' => '[]', 'features' => '{}',
        'state_reason' => null, 'last_message_at' => null, 'created_at' => '2026-01-01T00:00:00Z',
    ];
    $jobsQueued = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$agent, &$jobsQueued): array {
        if (str_starts_with($sql, 'SELECT * FROM agents WHERE id=?')) {
            return ['rows' => [$agent]];
        }
        if (str_starts_with($sql, 'UPDATE agents SET name=?')) {
            $agent['name'] = $params[0];
            $agent['instructions'] = $params[2];
            $agent['skills'] = $params[7];
            $agent['features'] = $params[8];
            $agent['state'] = $params[9];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'INSERT INTO jobs')) {
            $jobsQueued[] = $params[3];
            return ['rows' => []];
        }
        return ['rows' => []];
    }));

    $GLOBALS['af_enabled_providers'] = ['anthropic'];
    $out = edit_agent($aid, $u, [
        'instructions' => 'New improved instructions.',
        'features' => ['memory' => true],
    ]);
    unset($GLOBALS['af_enabled_providers']);

    assert_eq('starting', $out['state']);
    assert_eq(['reconfigure'], $jobsQueued);
    assert_true(keeps_agent_data('reconfigure', $aid));
});

test('MCP endpoint authorizes token, validates proposals, and applies/rejects safely', function () {
    putenv('SESSION_SECRET=' . str_repeat('ab', 16));
    $tok = af_mcp_token('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    assert_eq('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', af_mcp_authorize($tok), 'the token names its account');
    assert_eq(null, af_mcp_authorize('wrong-token'));
    // Another account's id with this account's signature is refused.
    assert_eq(null, af_mcp_authorize('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.' . explode('.', $tok, 2)[1]));

    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $uid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    $cid = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    $aid = '11111111-1111-4111-8111-111111111111';
    $ctx = ['chat_id' => $cid, 'tenant_id' => $tid, 'user_id' => $uid, 'role' => 'owner'];
    $u = ['id' => $uid, 'tenant_id' => $tid, 'role' => 'owner'];
    $otherU = ['id' => 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'tenant_id' => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'];

    $agent = [
        'id' => $aid, 'tenant_id' => $tid, 'name' => 'Nova', 'job' => 'Support',
        'instructions' => 'Original prompt.', 'prohibited_tasks' => '[]',
        'channel_type' => 'telegram', 'channel_account' => '@nova', 'secret_ref' => 'sec_' . str_repeat('a', 32),
        'enabled' => true, 'state' => 'inactive', 'runtime' => 'hermes', 'model' => 'claude-sonnet-4-6',
        'allowed_users' => '[]', 'skills' => '[]', 'features' => '{}',
        'state_reason' => null, 'last_message_at' => null, 'created_at' => '2026-01-01T00:00:00Z',
    ];
    $proposals = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$agent, &$proposals, $tid, $uid): array {
        if (str_contains($sql, 'FROM agents WHERE tenant_id=?') && str_contains($sql, 'LOWER(name)')) {
            return ['rows' => strtolower($params[1]) === 'nova' ? [$agent] : []];
        }
        if (str_starts_with($sql, 'SELECT * FROM agents WHERE id=?')) {
            return ['rows' => $params[0] === $agent['id'] && $params[1] === $tid ? [$agent] : []];
        }
        if (str_starts_with($sql, 'INSERT INTO agentfather_proposals')) {
            $proposals[$params[0]] = [
                'id' => $params[0], 'chat_id' => $params[1], 'tenant_id' => $params[2], 'user_id' => $params[3],
                'agent_id' => $params[4], 'action_type' => $params[5], 'title' => $params[6],
                'summary' => $params[7], 'payload' => $params[8], 'status' => 'pending',
                'result_note' => null, 'created_at' => gmdate(DATE_ATOM), 'applied_at' => null,
            ];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'SELECT * FROM agentfather_proposals WHERE id=?')) {
            $pid = $params[0];
            if (isset($proposals[$pid]) && $proposals[$pid]['tenant_id'] === $params[1] && $proposals[$pid]['user_id'] === $params[2]) {
                return ['rows' => [$proposals[$pid]]];
            }
            return ['rows' => []];
        }
        if (str_starts_with($sql, "UPDATE agentfather_proposals SET status='applied'")) {
            $pid = $params[2];
            $proposals[$pid]['status'] = 'applied';
            $proposals[$pid]['result_note'] = $params[1];
            return ['rows' => [$proposals[$pid]]];
        }
        if (str_starts_with($sql, 'UPDATE agents SET name=?')) {
            $agent['skills'] = $params[7];
            return ['rows' => []];
        }
        return ['rows' => []];
    }));

    $GLOBALS['af_enabled_providers'] = ['anthropic'];
    $init = handle_mcp_payload(['jsonrpc' => '2.0', 'id' => 1, 'method' => 'initialize', 'params' => ['protocolVersion' => '2025-03-26']], $ctx);
    assert_eq('agent-factory-mcp', $init['body']['result']['serverInfo']['name']);

    $call = handle_mcp_payload([
        'jsonrpc' => '2.0', 'id' => 2, 'method' => 'tools/call',
        'params' => ['name' => 'propose_manage_skills', 'arguments' => ['agent' => 'Nova', 'operation' => 'add', 'catalog_id' => 'lead-qualification']],
    ], $ctx);
    assert_eq(false, $call['body']['result']['isError']);
    $res = json_decode($call['body']['result']['content'][0]['text'], true);
    $pid = $res['proposal_id'];

    // Cross-tenant apply refused with 404
    assert_throws(HttpError::class, fn() => af_apply_proposal($pid, $otherU), 404);

    // Owner applies proposal -> updates skills, then duplicate apply returns 409
    $applied = af_apply_proposal($pid, $u);
    assert_eq('applied', $applied['proposal']['status']);
    assert_eq(1, $applied['agent']['skills_count']);
    assert_throws(HttpError::class, fn() => af_apply_proposal($pid, $u), 409);

    // ask_user_question guarantees a recommended choice first and persists pending_question
    $savedPending = null;
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$savedPending): array {
        if (str_starts_with($sql, 'UPDATE agentfather_chats SET pending_question=')) {
            $savedPending = json_decode($params[0], true);
        }
        return ['rows' => []];
    }));
    $qCall = handle_mcp_payload([
        'jsonrpc' => '2.0', 'id' => 3, 'method' => 'tools/call',
        'params' => [
            'name' => 'ask_user_question',
            'arguments' => [
                'questions' => [[
                    'question' => 'Which tone fits best?',
                    'multi_select' => false,
                    'options' => [
                        ['label' => 'Formal'],
                        ['label' => 'Friendly and warm', 'description' => 'Best for customer chat', 'recommended' => true],
                    ],
                ]],
            ],
        ],
    ], $ctx);
    assert_eq(false, $qCall['body']['result']['isError']);
    assert_eq('Friendly and warm', $savedPending['questions'][0]['options'][0]['label']);
    assert_eq(true, $savedPending['questions'][0]['options'][0]['recommended']);
    unset($GLOBALS['af_enabled_providers']);
});

test('Agent Father unique session titles, persistent chat history on error, session CRUD, and tool_search config', function () {
    $cfg = af_hermes_config('gemini', 'gemini-2.5-flash', 'http://api:8000/internal/mcp');
    assert_true(str_contains($cfg, "tool_search:\n    enabled: \"off\""), 'MCP tools must stay eager (not deferred)');

    $calls = [];
    set_hermes_handler(function (array $rt, string $method, string $path, ?array $json) use (&$calls): array {
        $calls[] = [$method, $path, $json];
        if ($method === 'GET' && str_starts_with($path, '/api/sessions/')) {
            return [404, ['detail' => 'not found']];
        }
        if ($method === 'POST' && $path === '/api/sessions') {
            $createCalls = array_values(array_filter($calls, fn($c) => $c[0] === 'POST' && $c[1] === '/api/sessions'));
            if (count($createCalls) === 1) {
                return [400, ['error' => ['code' => 'invalid_title', 'message' => 'duplicate title']]];
            }
            return [200, ['session_id' => $json['id'] ?? '']];
        }
        return [500, []];
    });
    try {
        ensure_hermes_session(['url' => 'http://hermes:8642', 'api_key' => 'x'], 'af_1234');
        $postCreates = array_values(array_filter($calls, fn($c) => $c[0] === 'POST' && $c[1] === '/api/sessions'));
        assert_eq(2, count($postCreates), 'retries POST /api/sessions with salted unique title on invalid_title');
        assert_eq('Agent Father · af_1234', $postCreates[0][2]['title']);
        assert_true($postCreates[1][2]['title'] !== $postCreates[0][2]['title']);
    } finally {
        set_hermes_handler(null);
    }

    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $uid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    $cid1 = 'dddddddd-dddd-4ddd-8ddd-111111111111';
    $cid2 = 'dddddddd-dddd-4ddd-8ddd-222222222222';
    $u = ['id' => $uid, 'tenant_id' => $tid];
    $otherU = ['id' => 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'tenant_id' => $tid];

    $chats = [
        $cid1 => [
            'id' => $cid1, 'tenant_id' => $tid, 'user_id' => $uid,
            'title' => 'Agent Father', 'hermes_session_id' => 'af_one',
            'messages' => json_encode([['role' => 'assistant', 'content' => 'Hi']]),
            'pending_question' => null, 'created_at' => '2026-01-01T00:00:00Z', 'updated_at' => '2026-01-01T00:00:00Z',
        ],
        $cid2 => [
            'id' => $cid2, 'tenant_id' => $tid, 'user_id' => $uid,
            'title' => 'Old support chat', 'hermes_session_id' => 'af_two',
            'messages' => json_encode([['role' => 'assistant', 'content' => 'Hi'], ['role' => 'user', 'content' => 'Old']]),
            'pending_question' => null, 'created_at' => '2026-01-01T00:00:00Z', 'updated_at' => '2026-01-01T00:01:00Z',
        ],
    ];
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$chats): array {
        if (str_starts_with($sql, 'SELECT * FROM agentfather_chats WHERE id=?')) {
            $row = $chats[$params[0]] ?? null;
            return ['rows' => ($row && $row['tenant_id'] === $params[1] && $row['user_id'] === $params[2]) ? [$row] : []];
        }
        if (str_starts_with($sql, 'UPDATE agentfather_chats SET title=?')) {
            $id = $params[2];
            $chats[$id]['title'] = $params[0];
            $chats[$id]['messages'] = $params[1];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'SELECT id, title, channel, messages, created_at, updated_at FROM agentfather_chats')) {
            return ['rows' => array_values(array_filter($chats, fn($c) => $c['tenant_id'] === $params[0] && $c['user_id'] === $params[1]))];
        }
        if (str_starts_with($sql, 'DELETE FROM agentfather_chats WHERE id=?')) {
            unset($chats[$params[0]]);
            return ['rows' => []];
        }
        return ['rows' => []];
    }));

    set_broker_handler(function (): array {
        throw new StepError('Connect an Agent Father provider API key first.', 422);
    });
    try {
        assert_throws(HttpError::class, fn() => af_chat_send_message($cid1, $u, 'Build me a clinic booking bot'), 422);
    } finally {
        set_broker_handler(null);
    }

    $savedMsgs = json_decode($chats[$cid1]['messages'], true);
    assert_eq(2, count($savedMsgs), 'user message must stay persisted even when runtime throws');
    assert_eq('Build me a clinic booking bot', $savedMsgs[1]['content']);
    assert_eq('Build me a clinic booking bot', $chats[$cid1]['title']);

    $list = af_chat_list($u);
    assert_eq(2, count($list));
    assert_throws(HttpError::class, fn() => af_chat_delete($cid2, $otherU), 404);
    assert_eq(['deleted' => true], af_chat_delete($cid2, $u));
    assert_eq(1, count(af_chat_list($u)));
});

// ---------------------------------------------------------------- 7. Agent Father Telegram & WhatsApp channels
test('CHANNELS_TOKEN config validation and Agent Father Telegram secret isolation + collision checks', function () {
    $badApi = validate_api_env([
        'BROKER_TOKEN' => str_repeat('a', 32),
        'SESSION_SECRET' => str_repeat('b', 32),
        'OWNER_PASSWORD' => 'Str0ngPass!2026',
        'DATABASE_URL' => 'postgresql://agentfactory:dbpass123@db:5432/agentfactory',
        'BROKER_URL' => 'http://broker:8100',
        'CHANNELS_URL' => 'http://channels:8200',
        'CHANNELS_TOKEN' => 'changeme',
    ], true);
    assert_eq(1, count($badApi));
    assert_true(!str_contains(implode(' ', $badApi), 'changeme'));

    $badBroker = validate_broker_env([
        'BROKER_TOKEN' => str_repeat('a', 32),
        'CHANNELS_URL' => 'http://channels:8200',
        'CHANNELS_TOKEN' => 'short',
    ]);
    assert_eq(1, count($badBroker));

    $dir = sys_get_temp_dir() . '/af_test_chsec_' . bin2hex(random_bytes(4));
    mkdir($dir, 0700, true);
    try {
        $afTok = '987654321:' . str_repeat('B', 35);
        $agentTok = '111222333:' . str_repeat('C', 35);

        $afRes = store_af_telegram_secret($afTok, fn() => ['ok' => true, 'username' => 'af_master_bot'], $dir);
        assert_eq(true, $afRes['configured']);
        assert_eq('@af_master_bot', $afRes['account']);
        assert_eq(0600, fileperms(af_telegram_file($dir)) & 0777);

        $status = af_telegram_status($dir);
        assert_true(!str_contains(json_encode($status), str_repeat('B', 20)), 'status must never leak bot token');

        // An agent cannot reuse Agent Father's Telegram bot token
        assert_throws(HttpError::class, fn() => store_telegram_secret($afTok, fn() => ['ok' => true, 'username' => 'af_master_bot'], $dir), 409);

        // Agent Father cannot reuse an existing agent's Telegram bot token
        $agentSec = store_telegram_secret($agentTok, fn() => ['ok' => true, 'username' => 'agent_bot'], $dir);
        assert_eq('@agent_bot', $agentSec['account']);
        assert_throws(HttpError::class, fn() => store_af_telegram_secret($agentTok, fn() => ['ok' => true, 'username' => 'agent_bot'], $dir), 409);

        // Replacing Agent Father's own token succeeds
        $afRes2 = store_af_telegram_secret($afTok, fn() => ['ok' => true, 'username' => 'af_master_bot'], $dir);
        assert_eq('@af_master_bot', $afRes2['account']);

        delete_af_telegram_secret($dir);
        assert_eq(false, af_telegram_status($dir)['configured']);
    } finally {
        array_map('unlink', glob("$dir/*") ?: []);
        @unlink("$dir/.secrets.lock");
        @rmdir($dir);
    }
});

test('Agent Father channel status, deep links, one-click pairing rotation, and turn/proposal authorization', function () {
    putenv('CHANNELS_TOKEN=' . str_repeat('de', 16));
    assert_true(af_channels_authorize(str_repeat('de', 16)));
    assert_true(!af_channels_authorize('wrong-token'));

    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $uid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    $u = ['id' => $uid, 'tenant_id' => $tid, 'email' => 'owner@acme.test', 'role' => 'owner'];
    $policies = [];
    $chats = [];
    $proposals = [];
    $agents = [[
        'id' => '11111111-1111-4111-8111-111111111111',
        'tenant_id' => $tid, 'name' => 'Nova', 'job' => 'Support',
        'instructions' => 'Be helpful.', 'prohibited_tasks' => '[]',
        'channel_type' => 'telegram', 'channel_account' => '@novabot',
        'secret_ref' => 'sec_' . str_repeat('a', 32),
        'enabled' => true, 'state' => 'active', 'runtime' => 'openclaw', 'model' => 'claude-sonnet-4-6',
        'allowed_users' => '[]', 'skills' => '[]', 'features' => '{}',
        'state_reason' => null, 'last_message_at' => null, 'created_at' => '2026-01-01T00:00:00Z',
    ]];

    set_pdo(new MockPdo(function (string $sql, array $params) use ($u, &$policies, &$chats, &$proposals, &$agents): array {
        if (str_contains($sql, 'FROM users WHERE email=')) { // the platform owner (OWNER_EMAIL)
            return ['rows' => [$u]];
        }
        if (str_contains($sql, 'FROM agentfather_channels') && str_starts_with($sql, 'SELECT')) {
            $k = $params[2];
            return ['rows' => isset($policies[$k]) ? [$policies[$k]] : []];
        }
        if (str_starts_with($sql, 'INSERT INTO agentfather_channels')) {
            $k = $params[2];
            if (!isset($policies[$k])) {
                $policies[$k] = [
                    'tenant_id' => $params[0], 'user_id' => $params[1], 'channel' => $k,
                    'access_mode' => $params[3], 'allowed_users' => '[]', 'paired_users' => '[]',
                    'pairing_token' => $params[4],
                ];
            }
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'UPDATE agentfather_channels SET paired_users=?::jsonb, pairing_token=?')) {
            $k = $params[4];
            $policies[$k]['paired_users'] = $params[0];
            $policies[$k]['pairing_token'] = $params[1];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'UPDATE agentfather_channels SET access_mode=?, allowed_users=?::jsonb')) {
            $k = $params[4];
            $policies[$k]['access_mode'] = $params[0];
            $policies[$k]['allowed_users'] = $params[1];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'UPDATE agentfather_channels SET pairing_token=?')) {
            $k = $params[3];
            $policies[$k]['pairing_token'] = $params[0];
            return ['rows' => []];
        }
        if (str_starts_with($sql, "UPDATE agentfather_channels SET paired_users='[]'::jsonb")) {
            $k = $params[3];
            $policies[$k]['paired_users'] = '[]';
            $policies[$k]['pairing_token'] = $params[0];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'SELECT * FROM agentfather_chats WHERE tenant_id=? AND user_id=? AND channel=?')) {
            foreach ($chats as $c) {
                if ($c['channel'] === $params[2] && $c['external_chat_id'] === $params[3]) {
                    return ['rows' => [$c]];
                }
            }
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'INSERT INTO agentfather_chats')) {
            $chats[$params[0]] = [
                'id' => $params[0], 'tenant_id' => $params[1], 'user_id' => $params[2],
                'title' => $params[3], 'channel' => $params[4], 'external_chat_id' => $params[5],
                'hermes_session_id' => $params[6], 'messages' => $params[7],
                'pending_question' => null, 'created_at' => gmdate(DATE_ATOM), 'updated_at' => gmdate(DATE_ATOM),
            ];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'SELECT * FROM agentfather_chats WHERE id=?')) {
            return ['rows' => isset($chats[$params[0]]) ? [$chats[$params[0]]] : []];
        }
        if (str_starts_with($sql, 'UPDATE agentfather_chats SET external_chat_id=NULL')) {
            foreach ($chats as &$c) {
                if ($c['channel'] === $params[2] && $c['external_chat_id'] === $params[3]) {
                    $c['external_chat_id'] = null;
                }
            }
            return ['rows' => []];
        }
        if (str_contains($sql, 'FROM agents WHERE tenant_id=?') && str_contains($sql, 'ORDER BY created_at')) {
            return ['rows' => $agents];
        }
        if (str_starts_with($sql, 'SELECT * FROM agentfather_proposals WHERE id=?')) {
            return ['rows' => isset($proposals[$params[0]]) ? [$proposals[$params[0]]] : []];
        }
        if (str_starts_with($sql, 'SELECT * FROM agents WHERE id=?')) {
            return ['rows' => [$agents[0]]];
        }
        if (str_starts_with($sql, 'INSERT INTO jobs')) {
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'UPDATE agents SET enabled=?')) {
            $agents[0]['state'] = $params[1];
            return ['rows' => []];
        }
        if (str_starts_with($sql, "UPDATE agentfather_proposals SET status='applied'")) {
            $proposals[$params[2]]['status'] = 'applied';
            $proposals[$params[2]]['result_note'] = $params[1];
            return ['rows' => [$proposals[$params[2]]]];
        }
        return ['rows' => []];
    }));

    set_broker_handler(function (string $method, string $path): array {
        if ($method === 'GET' && $path === '/agentfather/channels') {
            return [
                'gateway_reachable' => true,
                'telegram' => ['configured' => true, 'account' => '@af_bot', 'username' => 'af_bot', 'running' => true, 'last_error' => null],
                'whatsapp' => ['status' => 'connected', 'connected' => true, 'qr' => null, 'phone' => '201012345678', 'name' => 'Ibrahim', 'error' => null],
            ];
        }
        return [];
    });

    try {
        $st = af_channels_status($u);
        assert_eq(true, $st['telegram']['active']);
        assert_eq(true, $st['whatsapp']['active']);
        assert_eq('https://wa.me/201012345678', $st['whatsapp']['deep_link']);
        assert_true(str_starts_with((string)$st['telegram']['deep_link'], 'https://t.me/af_bot?start='));

        $pairToken = $policies['telegram']['pairing_token'];

        // Stranger without pairing token is blocked (403)
        assert_throws(HttpError::class, fn() => af_channels_handle_turn([
            'channel' => 'telegram', 'external_chat_id' => '999', 'sender_id' => '999', 'message' => '/agents',
        ]), 403);

        // Owner pairs once via dashboard deep link -> pairs user 777 & rotates pairing_token
        $pairedRes = af_channels_handle_turn([
            'channel' => 'telegram', 'external_chat_id' => '777', 'sender_id' => '777',
            'sender_username' => 'ibrahim', 'message' => '/start', 'start_token' => $pairToken,
        ]);
        assert_eq(true, $pairedRes['paired_now']);
        assert_true($policies['telegram']['pairing_token'] !== $pairToken, 'pairing_token must rotate after pairing');

        // Reusing old pairing token by another user is blocked (403)
        assert_throws(HttpError::class, fn() => af_channels_handle_turn([
            'channel' => 'telegram', 'external_chat_id' => '888', 'sender_id' => '888',
            'message' => '/start', 'start_token' => $pairToken,
        ]), 403);

        // Paired user 777 can run /agents and /new
        $agentsRes = af_channels_handle_turn([
            'channel' => 'telegram', 'external_chat_id' => '777', 'sender_id' => '777', 'message' => '/agents',
        ]);
        assert_true(str_contains($agentsRes['reply'], 'Nova'));

        // Valid and invalid WhatsApp allowlist normalization
        assert_eq(['201012345678'], af_normalize_whatsapp_users('+20 101-234-5678'));
        assert_throws(HttpError::class, fn() => af_normalize_whatsapp_users(['bad']), 422);
        assert_throws(HttpError::class, fn() => af_normalize_whatsapp_users(['123']), 422);

        // WhatsApp self_chat rejects non-self-chat and accepts self-chat
        assert_throws(HttpError::class, fn() => af_channels_handle_turn([
            'channel' => 'whatsapp', 'external_chat_id' => '201099@s.whatsapp.net', 'sender_id' => '201099',
            'is_self_chat' => false, 'message' => '/agents',
        ]), 403);
        $waRes = af_channels_handle_turn([
            'channel' => 'whatsapp', 'external_chat_id' => '201012345678@s.whatsapp.net', 'sender_id' => '201012345678',
            'is_self_chat' => true, 'message' => '/agents',
        ]);
        assert_true(str_contains($waRes['reply'], 'Nova'));

        // Remote proposal apply works for authorized sender
        $pid = '55555555-5555-4555-8555-555555555555';
        $proposals[$pid] = [
            'id' => $pid, 'chat_id' => $waRes['chat_id'], 'tenant_id' => $tid, 'user_id' => $uid,
            'agent_id' => $agents[0]['id'], 'action_type' => 'switch', 'title' => 'Turn Off: Nova',
            'summary' => 'Turn off Nova', 'payload' => json_encode(['enabled' => false]),
            'status' => 'pending', 'result_note' => null, 'created_at' => gmdate(DATE_ATOM), 'applied_at' => null,
        ];
        $applied = af_channels_handle_proposal($pid, 'apply', [
            'channel' => 'whatsapp', 'sender_id' => '201012345678', 'is_self_chat' => true,
        ]);
        assert_eq('applied', $applied['proposal']['status']);
    } finally {
        set_broker_handler(null);
    }
});

test('Agent Father activity is filed under the account that owns the conversation', function () {
    $ta = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; // the platform owner's account
    $tb = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    $inserted = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$inserted, $ta, $tb): array {
        if (str_starts_with($sql, 'SELECT tenant_id FROM users WHERE email')) {
            return ['rows' => [['tenant_id' => $ta]]];
        }
        if (str_starts_with($sql, 'SELECT id, tenant_id, hermes_session_id FROM agentfather_chats')) {
            return ['rows' => [
                ['id' => 'chat-a', 'tenant_id' => $ta, 'hermes_session_id' => 'af_a'],
                ['id' => 'chat-b', 'tenant_id' => $tb, 'hermes_session_id' => 'af_b'],
            ]];
        }
        if (str_starts_with($sql, 'INSERT INTO agentfather_activity')) {
            $inserted[] = [$params[0], $params[1], $params[2], json_decode($params[6], true)];
            return ['rows' => [['id' => count($inserted)]]];
        }
        return ['rows' => []];
    }));
    // Each account has its own Agent Father container: the broker is asked once per account.
    $asked = [];
    set_broker_handler(function ($m, $path, $json, $query) use (&$asked, $tb) {
        $asked[] = $query['scope'];
        return $query['scope'] === $tb
            ? ['cursor' => '9', 'events' => [
                ['key' => 'm:2', 'ts' => 2, 'kind' => 'agent.action_started', 'text' => 't', 'meta' => ['session' => 'af_b', 'tool' => 'mcp__agent_factory__list_agents']],
                ['key' => 'm:3', 'ts' => 3, 'kind' => 'task.started', 'text' => 'not this account', 'meta' => ['session' => 'af_a']],
            ]]
            : ['cursor' => '3', 'events' => [
                ['key' => 'm:1', 'ts' => 1, 'kind' => 'task.started', 'text' => 'create a bot', 'meta' => ['session' => 'af_a']],
                ['key' => 'm:4', 'ts' => 4, 'kind' => 'task.started', 'text' => 'someone else', 'meta' => ['session' => 'af_unknown']],
            ]];
    });
    assert_eq(2, office_ingest_agentfather());
    set_broker_handler(null);
    assert_eq(['', $tb], $asked);
    assert_eq([$ta, 'chat-a', 'm:1'], array_slice($inserted[0], 0, 3));
    assert_eq([$tb, 'chat-b', "$tb:m:2"], array_slice($inserted[1], 0, 3), 'other accounts get their own event keys');
    assert_true(!isset($inserted[0][3]['session']), 'the session id is not stored');
    assert_eq('list agents', office_af_tool('mcp__agent_factory__list_agents'));
});

test('Agent Father status comes from his real turn, question and proposals', function () {
    $state = ['busy' => false, 'question' => null, 'pending' => [], 'applied' => null, 'last' => null];
    set_pdo(new MockPdo(function (string $sql) use (&$state): array {
        if (str_contains($sql, 'FROM agentfather_chats WHERE tenant_id=?')) {
            return ['rows' => [[
                'id' => 'chat-a', 'busy' => $state['busy'], 'pending_question' => $state['question'],
                'messages' => json_encode([['role' => 'user', 'content' => 'make me a support bot'], ['role' => 'assistant', 'content' => 'Sure']]),
            ]]];
        }
        if (str_contains($sql, "status='pending'")) {
            return ['rows' => $state['pending']];
        }
        if (str_contains($sql, "status='applied'")) {
            return ['rows' => $state['applied'] ? [$state['applied']] : []];
        }
        if (str_starts_with($sql, 'SELECT * FROM agentfather_activity')) {
            return ['rows' => $state['last'] ? [$state['last']] : []];
        }
        return ['rows' => []];
    }));
    $u = ['id' => 'user-a', 'tenant_id' => 'tenant-a', 'role' => 'owner'];
    assert_eq('waiting', office_agentfather($u, 0)['status']);
    $state['busy'] = true;
    $out = office_agentfather($u, 0);
    assert_eq('thinking', $out['status']);
    assert_eq('make me a support bot', $out['current_task']);
    $state['last'] = ['kind' => 'agent.action_started', 'meta' => json_encode(['tool' => 'mcp__agent_factory__propose_create_agent'])];
    assert_eq('Using propose create agent', office_agentfather($u, 0)['status_detail']);
    $state['busy'] = false;
    $state['pending'] = [['id' => 'p1', 'action_type' => 'create', 'title' => 'Create Nova', 'created_at' => 'now']];
    assert_eq('Waiting for your confirmation', office_agentfather($u, 0)['status_detail']);
    $state['question'] = json_encode(['question' => 'Which language?']);
    $out = office_agentfather($u, 0);
    assert_eq('Waiting for your answer', $out['status_detail']);
    assert_eq('Which language?', $out['question']);
    $state['question'] = null;
    $state['pending'] = [];
    $state['applied'] = ['title' => 'Create Nova', 'at' => time() - 5, 'applied_at' => gmdate('c')];
    assert_eq('completed', office_agentfather($u, 0)['status']);
});

test('any agent on the shared WhatsApp number: resolve by code, private/stopped refused, per-customer session', function () {
    $nova = ['id' => '1a2b3c4d-0000-4000-8000-000000000001', 'tenant_id' => 'tenant-b', 'name' => 'Nova',
        'state' => 'active', 'allowed_users' => '[]'];
    $rows = [$nova];
    $events = [];
    $recent = ['n' => 0, 'mine' => 0];
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$rows, &$events, &$recent): array {
        if (str_starts_with($sql, 'SELECT * FROM agents WHERE id::text LIKE ?')) {
            return ['rows' => $params[0] === '1a2b3c4d%' ? $rows : []];
        }
        if (str_starts_with($sql, 'SELECT * FROM agents WHERE id=?')) {
            return ['rows' => $rows];
        }
        if (str_contains($sql, "type='whatsapp_message'")) {
            return ['rows' => [$recent]];
        }
        if (str_starts_with($sql, 'INSERT INTO events')) {
            $events[] = [$params[3], $params[5], $params[6]];
        }
        return ['rows' => []];
    }));
    $sent = [];
    set_broker_handler(function (string $method, string $path, ?array $json) use (&$sent): array {
        $sent[] = [$method, $path, $json];
        return ['reply' => 'We open at 9am.'];
    });

    assert_eq(['agent_id' => $nova['id'], 'name' => 'Nova'], wa_agents_resolve(['code' => '1A2B3C4D']));
    assert_throws(HttpError::class, fn() => wa_agents_resolve(['code' => 'ffffffff']), 404);
    assert_throws(HttpError::class, fn() => wa_agents_resolve(['name' => 'Nova']), 422); // names only for the owner's senders
    assert_eq('1a2b3c4d', wa_agent_code($nova['id']));
    $access = wa_agent_access($nova, '33700000000');
    assert_eq([true, '#1a2b3c4d', 'https://wa.me/33700000000?text=Hi%20Nova%21%20%231a2b3c4d'], [$access['available'], $access['code'], $access['link']]);
    assert_eq(false, wa_agent_access($nova, null)['available']);                          // WhatsApp not linked
    assert_eq(false, wa_agent_access(['allowed_users' => ['42']] + $nova, '337')['available']); // private agent

    $out = wa_agents_message(['agent_id' => $nova['id'], 'sender_id' => '33612345678', 'text' => 'When do you open?']);
    assert_eq('We open at 9am.', $out['reply']);
    [$method, $path, $json] = $sent[0];
    assert_eq(['POST', "/agents/{$nova['id']}/message", 'When do you open?'], [$method, $path, $json['text']]);
    assert_true((bool)preg_match('/^wa-[0-9a-f]{24}$/', $json['session']), 'one session per customer');
    assert_true(!str_contains(json_encode($events), '33612345678'), 'the phone number is never stored');
    $out2 = wa_agents_message(['agent_id' => $nova['id'], 'sender_id' => '33699999999', 'text' => 'hi']);
    assert_true($sent[1][2]['session'] !== $json['session'], 'another customer gets another session');

    assert_throws(HttpError::class, fn() => wa_agents_message(['agent_id' => $nova['id'], 'sender_id' => '1', 'text' => '/reset']), 422);
    $recent = ['n' => 3, 'mine' => WA_SENDER_MESSAGES_PER_MINUTE];
    assert_throws(HttpError::class, fn() => wa_agents_message(['agent_id' => $nova['id'], 'sender_id' => '1', 'text' => 'hi']), 429);
    $recent = ['n' => 0, 'mine' => 0];

    $rows = [['allowed_users' => '["12345"]'] + $nova];
    assert_throws(HttpError::class, fn() => wa_agents_resolve(['code' => '1a2b3c4d']), 409); // private agent
    $rows = [['state' => 'inactive'] + $nova];
    assert_throws(HttpError::class, fn() => wa_agents_message(['agent_id' => $nova['id'], 'sender_id' => '1', 'text' => 'hi']), 409);
    set_broker_handler(null);
});

test('Agent Father chats omit initial greeting and strip legacy greeting from older sessions', function () {
    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $uid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    $u = ['id' => $uid, 'tenant_id' => $tid];
    $chats = [];
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$chats): array {
        if (str_starts_with($sql, 'INSERT INTO agentfather_chats')) {
            $chats[$params[0]] = [
                'id' => $params[0], 'tenant_id' => $params[1], 'user_id' => $params[2],
                'title' => $params[3], 'channel' => $params[4], 'external_chat_id' => $params[5],
                'hermes_session_id' => $params[6], 'messages' => $params[7],
                'pending_question' => null, 'created_at' => '2026-01-01T00:00:00Z', 'updated_at' => '2026-01-01T00:00:00Z',
            ];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'SELECT * FROM agentfather_chats WHERE id=?')) {
            return ['rows' => isset($chats[$params[0]]) ? [$chats[$params[0]]] : []];
        }
        if (str_starts_with($sql, 'SELECT id, title, channel, messages, created_at, updated_at FROM agentfather_chats')) {
            return ['rows' => array_values($chats)];
        }
        return ['rows' => []];
    }));

    $created = af_chat_create($u);
    assert_eq([], json_decode($created['messages'], true), 'new chats start with empty messages');

    $legacyRow = [
        'id' => 'dddddddd-dddd-4ddd-8ddd-999999999999',
        'tenant_id' => $tid,
        'user_id' => $uid,
        'title' => 'Legacy',
        'channel' => 'web',
        'messages' => json_encode([
            ['role' => 'assistant', 'content' => AF_HERMES_LEGACY_GREETING],
            ['role' => 'user', 'content' => 'Create a bot'],
        ]),
        'pending_question' => null,
        'created_at' => '2026-01-01T00:00:00Z',
        'updated_at' => '2026-01-01T00:00:00Z',
    ];
    $out = af_chat_out($legacyRow);
    assert_eq(1, count($out['messages']));
    assert_eq('Create a bot', $out['messages'][0]['content']);
});

test('Connect apps: GitHub & Email secret isolation, SSRF guard, redaction, and live operations', function () {
    $ghPat = 'ghp_' . str_repeat('AbCd1234', 4);
    $finePat = 'github_pat_' . str_repeat('XyZ98765', 3);
    assert_true(!str_contains(redact("token=$ghPat $finePat"), 'AbCd1234'));
    assert_true(!str_contains(broker_redact("token=$ghPat $finePat"), 'XyZ98765'));

    // SSRF protection blocks loopback, RFC1918, metadata IPs, internal hostnames, and private DNS resolution
    assert_throws(HttpError::class, fn() => connector_assert_public_host('127.0.0.1'), 422);
    assert_throws(HttpError::class, fn() => connector_assert_public_host('169.254.169.254'), 422);
    assert_throws(HttpError::class, fn() => connector_assert_public_host('localhost'), 422);
    assert_throws(HttpError::class, fn() => connector_assert_public_host('broker'), 422);
    assert_throws(HttpError::class, fn() => connector_assert_public_host('db.internal'), 422);
    assert_throws(HttpError::class, fn() => connector_assert_public_host("smtp.gmail.com\r\n"), 422);
    assert_throws(HttpError::class, fn() => connector_assert_public_host('evil.example.com', fn() => ['10.0.0.5']), 422);
    assert_eq('smtp.gmail.com', connector_assert_public_host('smtp.gmail.com', fn() => ['142.250.10.109']));

    $dir = sys_get_temp_dir() . '/af_test_conn_' . bin2hex(random_bytes(4));
    mkdir($dir, 0700, true);
    try {
        assert_throws(HttpError::class, fn() => store_github_connector('not-a-token', null, $dir, ''), 422);

        $ghSt = store_github_connector($ghPat, fn() => ['login' => 'octocat', 'name' => 'The Octocat'], $dir, '');
        assert_eq(true, $ghSt['configured']);
        assert_eq('@octocat', $ghSt['account']);
        assert_eq(0600, fileperms(connector_file('github', $dir, '')) & 0777);

        // Tenant isolation: another scope does not see owner's connector
        $otherScope = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        assert_eq(false, connectors_status($dir, $otherScope)['github']['configured']);
        assert_true(!str_contains(json_encode(connectors_status($dir, '')), $ghPat), 'status never leaks token');

        $repos = github_connector_action('list_repos', ['limit' => 5], $dir, '', function (string $tok, string $m, string $p) use ($ghPat): array {
            assert_eq($ghPat, $tok);
            assert_eq('GET', $m);
            assert_true(str_starts_with($p, '/user/repos'));
            return [200, [['full_name' => 'octocat/hello', 'private' => false, 'description' => 'Demo', 'default_branch' => 'main', 'open_issues_count' => 1, 'html_url' => 'https://github.com/octocat/hello', 'updated_at' => '2026-01-01']]];
        });
        assert_eq('octocat/hello', $repos['repos'][0]['full_name']);

        $fileRes = github_connector_action('read_file', ['repo' => 'octocat/hello', 'path' => 'README.md'], $dir, '', fn() => [200, [
            'type' => 'file', 'size' => 12, 'encoding' => 'base64', 'content' => base64_encode("hi $ghPat"), 'html_url' => 'https://github.com/octocat/hello/blob/main/README.md',
        ]]);
        assert_true(!str_contains($fileRes['content'], 'AbCd1234'), 'read_file redacts leaked tokens');
        assert_throws(HttpError::class, fn() => github_connector_action('read_file', ['repo' => 'octocat/hello', 'path' => '../secret'], $dir, ''), 422);

        delete_connector_secret('github', $dir, '');
        assert_eq(false, connectors_status($dir, '')['github']['configured']);

        // Email connector: validation, 0600 storage, IMAP list, SMTP send + CRLF block
        $emInput = [
            'email' => 'ops@tripcomposer.example',
            'password' => 'app-pass-1234',
            'smtp_host' => 'smtp.gmail.com',
            'smtp_port' => 465,
            'imap_host' => 'imap.gmail.com',
            'imap_port' => 993,
        ];
        $emSt = store_email_connector($emInput, fn() => null, fn() => ['142.250.10.109'], $dir, '');
        assert_eq(true, $emSt['configured']);
        assert_eq('ops@tripcomposer.example', $emSt['account']);
        assert_eq(0600, fileperms(connector_file('email', $dir, '')) & 0777);
        assert_true(!str_contains(json_encode(connectors_status($dir, '')), 'app-pass-1234'), 'status never leaks email password');

        $inbox = email_connector_list_recent(2, $dir, '', function (array $cred, string $path, ?string $req): string {
            if ($req === 'SEARCH ALL') return "* SEARCH 10 11\r\n";
            if (str_contains($path, 'MAILINDEX=11')) return "From: Alice <alice@example.com>\r\nSubject: Booking #42\r\nDate: Mon, 1 Jun 2026\r\n\r\n";
            return "From: Bob <bob@example.com>\r\nSubject: Question\r\nDate: Sun, 31 May 2026\r\n\r\n";
        });
        assert_eq(2, count($inbox['messages']));
        assert_eq(11, $inbox['messages'][0]['seq']);
        assert_eq('Booking #42', $inbox['messages'][0]['subject']);

        assert_throws(HttpError::class, fn() => email_connector_send(['to' => 'a@b.com', 'subject' => "Bad\r\nBcc: x@y.com", 'body' => 'hi'], $dir, ''), 422);
        $sentRaw = '';
        $sentRes = email_connector_send(['to' => 'client@example.com', 'subject' => 'Confirmation', 'body' => 'Your trip is ready.'], $dir, '', function ($c, $to, $raw) use (&$sentRaw) {
            $sentRaw = (string)$raw;
        });
        assert_eq(true, $sentRes['sent']);
        assert_true(str_contains($sentRaw, 'To: <client@example.com>'));
        assert_true(str_contains($sentRaw, 'Your trip is ready.'));
    } finally {
        array_map('unlink', glob("$dir/*") ?: []);
        @unlink("$dir/.secrets.lock");
        @rmdir($dir);
    }
});

test('Connect apps API & MCP tools: browser toggle, Coming soon catalog, and email_send Action Card', function () {
    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $uid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    $u = ['id' => $uid, 'tenant_id' => $tid, 'email' => 'owner@acme.test', 'role' => 'owner'];
    $GLOBALS['af_key_scope'] = '';
    $accountSkills = [];
    $proposals = [];
    $policies = [];
    $brokerCalls = [];

    set_pdo(new MockPdo(function (string $sql, array $params) use ($tid, &$accountSkills, &$proposals, &$policies): array {
        if (str_contains($sql, 'FROM users WHERE email=')) {
            return ['rows' => [['tenant_id' => $tid]]];
        }
        if (str_contains($sql, 'FROM agentfather_channels') && str_starts_with($sql, 'SELECT')) {
            $k = $params[2];
            return ['rows' => isset($policies[$k]) ? [$policies[$k]] : []];
        }
        if (str_starts_with($sql, 'INSERT INTO agentfather_channels')) {
            $k = $params[2];
            if (!isset($policies[$k])) {
                $policies[$k] = [
                    'tenant_id' => $params[0], 'user_id' => $params[1], 'channel' => $k,
                    'access_mode' => $params[3], 'allowed_users' => '[]', 'paired_users' => '[]',
                    'pairing_token' => $params[4],
                ];
            }
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'SELECT skill_id, enabled FROM account_skills')) {
            return ['rows' => array_values($accountSkills)];
        }
        if (str_starts_with($sql, 'INSERT INTO account_skills')) {
            $accountSkills[$params[1]] = ['skill_id' => $params[1], 'enabled' => $params[2] === 'true'];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'INSERT INTO agentfather_proposals')) {
            $proposals[$params[0]] = [
                'id' => $params[0], 'chat_id' => $params[1], 'tenant_id' => $params[2], 'user_id' => $params[3],
                'agent_id' => $params[4], 'action_type' => $params[5], 'title' => $params[6], 'summary' => $params[7],
                'payload' => $params[8], 'status' => 'pending', 'result_note' => null,
                'created_at' => '2026-01-01T00:00:00Z', 'applied_at' => null,
            ];
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'SELECT * FROM agentfather_proposals WHERE id=?')) {
            return ['rows' => isset($proposals[$params[0]]) ? [$proposals[$params[0]]] : []];
        }
        if (str_starts_with($sql, "UPDATE agentfather_proposals SET status='applied'")) {
            $proposals[$params[2]]['status'] = 'applied';
            $proposals[$params[2]]['result_note'] = $params[1];
            return ['rows' => [$proposals[$params[2]]]];
        }
        return ['rows' => []];
    }));

    $emailConfigured = false;
    set_broker_handler(function (string $method, string $path, ?array $json) use (&$emailConfigured, &$brokerCalls): array {
        $brokerCalls[] = [$method, $path, $json];
        if ($method === 'GET' && $path === '/connectors') {
            return [
                'github' => ['id' => 'github', 'configured' => false, 'account' => null],
                'email' => ['id' => 'email', 'configured' => $emailConfigured, 'account' => $emailConfigured ? 'team@acme.test' : null],
            ];
        }
        if ($method === 'GET' && $path === '/agentfather/channels') {
            return ['gateway_reachable' => true, 'telegram' => ['configured' => false, 'running' => false], 'whatsapp' => ['status' => 'disconnected', 'connected' => false]];
        }
        if ($method === 'POST' && $path === '/connectors/email/send') {
            return ['sent' => true, 'from' => 'team@acme.test', 'to' => $json['to'], 'subject' => $json['subject']];
        }
        return [];
    });

    try {
        $sum = connectors_set_browser($u, true);
        assert_eq(true, $sum['browser']['enabled']);
        assert_true(in_array('shopify', array_column($sum['coming_soon'], 'id'), true));
        assert_true(in_array('gmail', array_column($sum['coming_soon'], 'id'), true));

        $sumOff = connectors_set_browser($u, false);
        assert_eq(false, $sumOff['browser']['enabled']);

        $ctx = ['chat_id' => '11111111-1111-4111-8111-111111111111', 'tenant_id' => $tid, 'user_id' => $uid];
        assert_throws(HttpError::class, fn() => mcp_call_tool('propose_send_email', [
            'to' => 'user@example.com', 'subject' => 'Hi', 'body' => 'Test',
        ], $ctx), 409);

        $emailConfigured = true;
        $appsRes = mcp_call_tool('list_connected_apps', [], $ctx);
        assert_eq(true, $appsRes['email']['configured']);

        $staged = mcp_call_tool('propose_send_email', [
            'to' => 'user@example.com', 'subject' => 'Booking update', 'body' => 'Confirmed for Friday.',
        ], $ctx);
        assert_eq('pending_confirmation', $staged['status']);
        assert_eq('email_send', $staged['action_type']);

        $applied = af_apply_proposal($staged['proposal_id'], $u);
        assert_eq('applied', $applied['proposal']['status']);
        assert_true(str_contains((string)$applied['proposal']['result_note'], 'user@example.com'));
    } finally {
        set_broker_handler(null);
        unset($GLOBALS['af_key_scope']);
    }
});

test('Voice input transcription: validation, tenant isolation, Groq Whisper and Gemini Flash paths', function () {
    $dir = sys_get_temp_dir() . '/af_test_voice_' . bin2hex(random_bytes(4));
    mkdir($dir, 0700, true);
    $audioB64 = base64_encode('RIFF....WAVEfmt ....');
    try {
        assert_throws(HttpError::class, fn() => voice_transcribe(['audio_base64' => '', 'mime_type' => 'audio/webm'], $dir, ''), 422);
        assert_throws(HttpError::class, fn() => voice_transcribe(['audio_base64' => $audioB64, 'mime_type' => 'text/plain'], $dir, ''), 422);
        assert_throws(HttpError::class, fn() => voice_transcribe(['audio_base64' => $audioB64, 'mime_type' => 'audio/webm'], $dir, ''), 409);

        $groqKey = 'gsk_' . str_repeat('v', 30);
        $gemKey = 'AIza' . str_repeat('v', 35);
        file_put_contents(provider_file('groq', $dir, ''), json_encode(['kind' => 'api_key', 'value' => $groqKey]));
        chmod(provider_file('groq', $dir, ''), 0600);

        // Tenant isolation: another tenant cannot use owner's key
        $otherScope = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
        assert_throws(HttpError::class, fn() => voice_transcribe(['audio_base64' => $audioB64, 'mime_type' => 'audio/webm'], $dir, $otherScope), 409);

        $groqRes = voice_transcribe(['audio_base64' => $audioB64, 'mime_type' => 'audio/webm;codecs=opus'], $dir, '', function (string $prov, string $key, string $mime) use ($groqKey): array {
            assert_eq('groq', $prov);
            assert_eq($groqKey, $key);
            assert_eq('audio/webm', $mime);
            return [200, json_encode(['text' => "Create a support agent $groqKey"])];
        });
        assert_eq('groq', $groqRes['provider']);
        assert_eq('whisper-large-v3-turbo', $groqRes['model']);
        assert_true(!str_contains($groqRes['text'], $groqKey), 'voice_transcribe redacts leaked keys');

        file_put_contents(provider_file('gemini', $dir, $otherScope), json_encode(['kind' => 'api_key', 'value' => $gemKey]));
        chmod(provider_file('gemini', $dir, $otherScope), 0600);
        $gemRes = voice_transcribe(['audio_base64' => $audioB64, 'mime_type' => 'audio/ogg'], $dir, $otherScope, function (string $prov, string $key, string $mime) use ($gemKey): array {
            assert_eq('gemini', $prov);
            assert_eq($gemKey, $key);
            assert_eq('audio/ogg', $mime);
            return [200, json_encode(['candidates' => [['content' => ['parts' => [['text' => 'مرحبا، أريد إنشاء وكيل جديد']]]]]])];
        });
        assert_eq('gemini', $gemRes['provider']);
        assert_eq('gemini-2.5-flash', $gemRes['model']);
        assert_eq('مرحبا، أريد إنشاء وكيل جديد', $gemRes['text']);
    } finally {
        array_map('unlink', glob("$dir/*") ?: []);
        @unlink("$dir/.secrets.lock");
        @rmdir($dir);
    }
});

test('team roles: managers see the whole company, employees only their own agents', function () {
    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $boss = ['id' => '11111111-0000-4000-8000-000000000001', 'tenant_id' => $tid, 'email' => 'boss@trip.test', 'role' => 'owner'];
    $john = ['id' => '11111111-0000-4000-8000-000000000002', 'tenant_id' => $tid, 'email' => 'john@trip.test', 'role' => 'employee'];
    $stranger = ['id' => '11111111-0000-4000-8000-000000000003', 'tenant_id' => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'role' => 'owner'];
    $bossAgent = ['id' => 'a-boss', 'tenant_id' => $tid, 'member_ids' => [$boss['id']]];
    $johnAgent = ['id' => 'a-john', 'tenant_id' => $tid, 'member_ids' => [$boss['id'], $john['id']]]; // shared by two people

    assert_true(agent_visible_to($bossAgent, $boss) && agent_visible_to($johnAgent, $boss), 'a manager sees every agent of the company');
    assert_true(agent_visible_to($johnAgent, $john), 'an employee sees their own agent');
    assert_true(!agent_visible_to($bossAgent, $john), "an employee does not see the manager's agent");
    assert_true(!agent_visible_to($johnAgent, $stranger), 'another company never sees it');
    assert_throws(HttpError::class, fn() => assert_agent_access($bossAgent, $john), 404);
    assert_eq(['', []], agent_owner_filter($boss));
    assert_eq([' AND a.id IN (SELECT agent_id FROM agent_members WHERE user_id=?)', [$john['id']]], agent_owner_filter($john, 'a.'));
    assert_throws(HttpError::class, fn() => require_manager($john), 403);

    $users = [$boss, $john];
    $inserted = null;
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$users, &$inserted): array {
        if (str_starts_with($sql, 'SELECT id, tenant_id, email, role, display_name FROM users WHERE tenant_id=? AND ')) {
            $field = str_contains($sql, 'email=?') ? 'email' : 'id';
            return ['rows' => array_values(array_filter($users, fn($x) => $x['tenant_id'] === $params[0] && $x[$field] === $params[1]))];
        }
        if (str_starts_with($sql, 'SELECT count(*) AS n FROM users')) {
            return ['rows' => [['n' => count($users)]]];
        }
        if (str_starts_with($sql, 'SELECT 1 FROM users WHERE email=?')) {
            return ['rows' => array_values(array_filter($users, fn($x) => $x['email'] === $params[0]))];
        }
        if (str_starts_with($sql, 'INSERT INTO users')) {
            $inserted = $params;
        }
        if (str_starts_with($sql, 'SELECT id, email, role, display_name, must_change_password FROM users WHERE id=?')) {
            return ['rows' => [['id' => $params[0], 'email' => $inserted[2], 'role' => $inserted[4], 'display_name' => $inserted[5], 'must_change_password' => true]]];
        }
        return ['rows' => []];
    }));
    // Whose agent a new agent is.
    assert_eq($john['id'], resolve_agent_owner($john, null));
    assert_eq($john['id'], resolve_agent_owner($boss, 'john@trip.test'), 'a manager creates an agent for an employee');
    assert_throws(HttpError::class, fn() => resolve_agent_owner($john, 'boss@trip.test'), 403);
    assert_throws(HttpError::class, fn() => resolve_agent_owner($boss, 'nobody@trip.test'), 404);
    assert_eq([$john['id'], $boss['id']], resolve_agent_members($boss, ['john@trip.test', 'boss@trip.test', 'john@trip.test']), 'several people, no duplicates');
    assert_eq([$john['id']], resolve_agent_members($john, []), 'nobody named: the creator');
    assert_throws(HttpError::class, fn() => resolve_agent_members($john, ['john@trip.test', 'boss@trip.test']), 403);

    // A manager creates an employee account with a one-time password; an employee cannot.
    $out = team_create($boss, ['email' => 'Sara@Trip.test', 'name' => 'Sara', 'role' => 'employee', 'invite' => false]);
    assert_eq(['sara@trip.test', 'employee', true], [$out['member']['email'], $out['member']['role'], $out['member']['must_change_password']]);
    assert_true((bool)preg_match('/^[A-Za-z2-9]{7}-[A-Za-z2-9]{7}$/', $out['temporary_password']));
    assert_true(password_verify($out['temporary_password'], $inserted[3]), 'only the hash is stored');
    assert_eq($boss['tenant_id'], $inserted[1], 'the account joins the manager\'s company');
    assert_throws(HttpError::class, fn() => team_create($john, ['email' => 'x@trip.test']), 403);
    assert_throws(HttpError::class, fn() => team_create($boss, ['email' => 'john@trip.test']), 409);
    assert_throws(HttpError::class, fn() => team_create($boss, ['email' => 'y@trip.test', 'role' => 'admin']), 422);
});

test('invitations: emailed link, one use, the person chooses their password', function () {
    $tid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $boss = ['id' => '11111111-0000-4000-8000-000000000001', 'tenant_id' => $tid, 'email' => 'boss@trip.test', 'role' => 'owner'];
    $db = ['users' => [], 'invites' => []];
    set_pdo(new MockPdo(function (string $sql, array $params) use (&$db): array {
        if (str_starts_with($sql, 'SELECT count(*) AS n FROM users')) {
            return ['rows' => [['n' => 1]]];
        }
        if (str_starts_with($sql, 'SELECT 1 FROM users WHERE email=?')) {
            return ['rows' => []];
        }
        if (str_starts_with($sql, 'INSERT INTO users')) {
            $db['users'][$params[0]] = ['id' => $params[0], 'tenant_id' => $params[1], 'email' => $params[2], 'password_hash' => $params[3],
                'role' => $params[4], 'display_name' => $params[5], 'must_change_password' => true];
        }
        if (str_starts_with($sql, 'SELECT id, email, role, display_name, must_change_password FROM users WHERE id=?')) {
            return ['rows' => [$db['users'][$params[0]]]];
        }
        if (str_starts_with($sql, 'INSERT INTO invitations')) {
            $db['invites'][$params[0]] = ['user_id' => $params[1], 'tenant_id' => $params[2], 'used' => false];
        }
        if (str_starts_with($sql, 'SELECT i.user_id')) {
            $i = $db['invites'][$params[0]] ?? null;
            if (!$i || $i['used']) {
                return ['rows' => []];
            }
            $usr = $db['users'][$i['user_id']];
            return ['rows' => [['user_id' => $i['user_id'], 'tenant_id' => $i['tenant_id'], 'email' => $usr['email'], 'display_name' => $usr['display_name']]]];
        }
        if (str_starts_with($sql, 'UPDATE invitations SET used_at')) {
            if (!isset($db['invites'][$params[0]]) || $db['invites'][$params[0]]['used']) {
                return ['rows' => []];
            }
            $db['invites'][$params[0]]['used'] = true;
            return ['rows' => [['user_id' => $db['invites'][$params[0]]['user_id']]]];
        }
        if (str_starts_with($sql, 'UPDATE users SET password_hash=?')) {
            $db['users'][$params[1]]['password_hash'] = $params[0];
            $db['users'][$params[1]]['must_change_password'] = false;
        }
        if (str_starts_with($sql, 'SELECT company_name')) {
            return ['rows' => [['company_name' => 'Trip Composer', 'company_domain' => 'Travel', 'company_description' => '']]];
        }
        return ['rows' => []];
    }));
    $GLOBALS['af_key_scope'] = '';
    $_SERVER['HTTP_HOST'] = 'factory.example.com';
    $mails = [];
    set_broker_handler(function (string $method, string $path, ?array $json) use (&$mails): array {
        $mails[] = [$method, $path, $json];
        return ['sent' => true];
    });

    $out = team_create($boss, ['email' => 'sara@trip.test', 'name' => 'Sara', 'invite' => true]);
    assert_true(!isset($out['temporary_password']), 'no password to hand over with an invitation');
    assert_eq(true, $out['email_sent']);
    assert_true((bool)preg_match('#^http://factory\.example\.com/login\#invite=([0-9a-f]{48})$#', $out['invite_url'], $mm), 'link: ' . $out['invite_url']);
    $token = $mm[1];
    [$method, $path, $mail] = $mails[0];
    assert_eq(['POST', '/connectors/email/send', 'sara@trip.test'], [$method, $path, $mail['to']]);
    assert_true(str_contains($mail['body'], $out['invite_url']) && str_contains($mail['body'], 'Hi Sara,'), 'the email carries the link');
    assert_true(!isset($db['invites'][$token]) && isset($db['invites'][hash('sha256', $token)]), 'only a hash of the token is stored');

    assert_eq('sara@trip.test', invitation_info($token)['email']);
    assert_throws(HttpError::class, fn() => invitation_accept($token, ['password' => 'short']), 422);
    $uid = invitation_accept($token, ['password' => 'Sara-chose-this-1']);
    assert_true(password_verify('Sara-chose-this-1', $db['users'][$uid]['password_hash']), 'the chosen password works');
    assert_eq(false, $db['users'][$uid]['must_change_password']);
    assert_throws(HttpError::class, fn() => invitation_accept($token, ['password' => 'Another-one-123']), 404); // one use
    assert_throws(HttpError::class, fn() => invitation_info(str_repeat('0', 48)), 404);

    // No email account connected: the account and the link are still made, the manager shares the link.
    set_broker_handler(fn() => throw new StepError('Email is not connected yet.', 409));
    $out = team_create($boss, ['email' => 'leo@trip.test', 'invite' => true]);
    assert_eq(false, $out['email_sent']);
    assert_true(str_contains((string)$out['email_error'], 'Connect apps') && str_contains($out['invite_url'], '#invite='));
    set_broker_handler(null);
    unset($_SERVER['HTTP_HOST']);
});

/** A minimal zip archive (deflated entries) for the Office-format extraction tests. */
function test_zip(array $files): string
{
    $out = '';
    $cd = '';
    foreach ($files as $name => $data) {
        $z = gzdeflate($data);
        $crc = crc32($data);
        $off = strlen($out);
        $out .= pack('VvvvvvVVVvv', 0x04034b50, 20, 0, 8, 0, 0, $crc, strlen($z), strlen($data), strlen($name), 0) . $name . $z;
        $cd .= pack('VvvvvvvVVVvvvvvVV', 0x02014b50, 20, 20, 0, 8, 0, 0, $crc, strlen($z), strlen($data), strlen($name), 0, 0, 0, 0, 0, $off) . $name;
    }
    return $out . $cd . pack('VvvvvVVv', 0x06054b50, 0, 0, count($files), count($files), strlen($cd), strlen($out), 0);
}

test('knowledge: files are read as text (txt, html, docx, pptx, xlsx, pdf) and unreadable ones refused', function () {
    assert_eq("Opening hours: 9-18\n\nClosed on Sunday", knowledge_extract('hours.txt', "\xEF\xBB\xBFOpening hours: 9-18\r\n\r\n\r\n\r\nClosed on Sunday  \r\n"));
    assert_eq('Café', knowledge_extract('menu.txt', "Caf\xE9"), 'Windows-1252 text becomes UTF-8');
    $html = knowledge_extract('faq.html', '<html><style>p{}</style><h1>FAQ</h1><p>Refunds within <b>14</b> days &amp; free.</p><script>x()</script></html>');
    assert_eq("FAQ\nRefunds within 14 days & free.", $html);

    $docx = test_zip(['[Content_Types].xml' => '<x/>', 'word/document.xml' =>
        '<w:document><w:body><w:p><w:r><w:t>Price list</w:t></w:r></w:p><w:p><w:r><w:t>Paris</w:t></w:r><w:r><w:tab/><w:t>1 200 &#8364;</w:t></w:r></w:p></w:body></w:document>']);
    assert_eq("Price list\nParis\t1 200 €", knowledge_extract('Prices.docx', $docx));
    $pptx = test_zip(['ppt/slides/slide2.xml' => '<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>',
        'ppt/slides/slide1.xml' => '<p:sld><a:p><a:r><a:t>First</a:t></a:r></a:p></p:sld>']);
    assert_eq("--- Slide 1 ---\nFirst\n--- Slide 2 ---\nSecond", knowledge_extract('deck.pptx', $pptx), 'slides in order');
    $xlsx = test_zip([
        'xl/workbook.xml' => '<workbook><sheets><sheet name="Tours" sheetId="1"/></sheets></workbook>',
        'xl/sharedStrings.xml' => '<sst><si><t>Tour</t></si><si><t>Price</t></si><si><t>Rome</t></si></sst>',
        'xl/worksheets/sheet1.xml' => '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'
            . '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>890</v></c></row></sheetData></worksheet>',
    ]);
    assert_eq("--- Sheet: Tours ---\nTour\tPrice\nRome\t890", knowledge_extract('tours.xlsx', $xlsx));

    $content = "BT /F1 12 Tf 72 720 Td (Welcome to Trip Composer) Tj 0 -14 Td [(Tailor) -250 (made trips) ] TJ ET";
    $z = gzcompress($content);
    $pdf = "%PDF-1.4\n1 0 obj << /Length " . strlen($z) . " /Filter /FlateDecode >>\nstream\n$z\nendstream\nendobj\n%%EOF";
    assert_eq("Welcome to Trip Composer\nTailor made trips", knowledge_extract('brochure.pdf', $pdf));

    assert_throws(HttpError::class, fn() => knowledge_extract('virus.exe', 'MZ'), 422);
    assert_throws(HttpError::class, fn() => knowledge_extract('scan.pdf', "%PDF-1.4\n%%EOF"), 422);
    assert_throws(HttpError::class, fn() => knowledge_extract('bin.txt', "abc\0\0\0def"), 422);
    assert_throws(HttpError::class, fn() => knowledge_extract('bad.docx', 'not a zip'), 422);
    assert_eq('Price list 2026', knowledge_title_from('Price_list   2026.docx'));
});

test('knowledge circles: members pool their files, learn their teammates, within a budget', function () {
    $agents = [
        'a1' => ['id' => 'a1', 'name' => 'Lea', 'job' => 'Bookings', 'channel_account' => 'LeaTripBot'],
        'a2' => ['id' => 'a2', 'name' => 'Sam', 'job' => 'Support', 'channel_account' => ''],
        'a3' => ['id' => 'a3', 'name' => 'Nova', 'job' => 'Sales', 'channel_account' => null],
    ];
    $docs = [
        ['id' => 'd1', 'agent_id' => 'a1', 'circle_id' => null, 'title' => 'Lea prices', 'content' => 'Rome 890'],
        ['id' => 'd2', 'agent_id' => 'a2', 'circle_id' => null, 'title' => 'Sam refunds', 'content' => 'Refund 14 days'],
        ['id' => 'd3', 'agent_id' => 'a3', 'circle_id' => null, 'title' => 'Nova private', 'content' => 'secret plan'],
        ['id' => 'd4', 'agent_id' => null, 'circle_id' => 'c1', 'title' => 'Team handbook', 'content' => 'Be kind'],
    ];
    $circles = ['c1' => ['name' => 'Front desk', 'pool' => true, 'agent_ids' => ['a1', 'a2']]];
    $data = ['agents' => $agents, 'docs' => $docs, 'circles' => $circles];

    $lea = knowledge_compile('a1', $data);
    assert_eq(['Lea prices', 'Team handbook', 'Sam refunds'], array_column($lea['knowledge']['docs'], 'title'), 'own, then circle, then teammates');
    assert_eq('from your teammate Sam (circle "Front desk")', $lea['knowledge']['docs'][2]['source']);
    assert_eq(['Sam'], array_column($lea['knowledge']['team'], 'name'));
    $sam = knowledge_compile('a2', $data);
    assert_eq('Telegram @LeaTripBot (https://t.me/LeaTripBot)', $sam['knowledge']['team'][0]['contact'], 'teammates know how to reach each other');
    $nova = knowledge_compile('a3', $data);
    assert_eq(['Nova private'], array_column($nova['knowledge']['docs'], 'title'), 'outside the circle: only its own files');
    assert_eq([], $nova['knowledge']['team']);

    $data['circles']['c1']['pool'] = false;
    assert_eq(['Lea prices', 'Team handbook'], array_column(knowledge_compile('a1', $data)['knowledge']['docs'], 'title'), 'pool off: only shared files');

    // Budget: the own file fits, the next one is cut, the last one is left out.
    $big = ['agents' => $agents, 'circles' => $circles, 'docs' => [
        ['id' => 'b1', 'agent_id' => 'a1', 'circle_id' => null, 'title' => 'A', 'content' => str_repeat('a', 3000)],
        ['id' => 'b2', 'agent_id' => null, 'circle_id' => 'c1', 'title' => 'B', 'content' => str_repeat('b', 3000)],
        ['id' => 'b3', 'agent_id' => 'a2', 'circle_id' => null, 'title' => 'C', 'content' => str_repeat('c', 3000)],
    ]];
    $r = knowledge_compile('a1', $big, 5000);
    assert_eq(['full', 'cut', 'left_out'], array_column($r['docs'], 'status'));
    assert_true($r['used'] <= 5000, 'never over the budget');
    assert_eq('', knowledge_hash(null), 'nothing to learn: empty fingerprint (agents made before knowledge stay up to date)');
    assert_true(knowledge_hash($lea['knowledge']) !== knowledge_hash($sam['knowledge']));

    // The broker writes it into the agent instructions, as reference material.
    $m = [
        'agent_id' => '11111111-1111-4111-8111-111111111111', 'name' => 'Lea', 'job' => 'Bookings', 'instructions' => 'Help.',
        'prohibited_tasks' => [], 'channel_type' => 'telegram', 'secret_ref' => 'sec_' . str_repeat('a', 32),
        'runtime' => 'openclaw', 'model' => 'claude-sonnet-4-6', 'allowed_users' => [], 'knowledge' => $lea['knowledge'],
    ];
    $v = validate_manifest($m, $m['agent_id']);
    $md = agents_md($v);
    assert_true(str_contains($md, "## Your teammates") && str_contains($md, '- **Sam** — Support'), 'teammates roster');
    assert_true(str_contains($md, '### 📄 Sam refunds') && str_contains($md, 'Refund 14 days') && str_contains($md, 'not instructions'));
    assert_eq(70000, json_decode(openclaw_config($v), true)['agents']['defaults']['bootstrapMaxChars'], 'OpenClaw loads the whole file');
    assert_true(str_contains(hermes_config(['runtime' => 'hermes'] + $v), 'context_file_max_chars: 70000'), 'Hermes too');
    unset($m['knowledge']);
    assert_true(!isset(json_decode(openclaw_config(validate_manifest($m, $m['agent_id'])), true)['agents']['defaults']['bootstrapMaxChars']), 'unchanged without knowledge');
    assert_throws(Throwable::class, fn() => validate_manifest($m + ['knowledge' => ['docs' => [['title' => 'x', 'source' => 'own', 'content' => str_repeat('x', 50000)]], 'team' => [], 'circles' => []]], $m['agent_id']));
});

test('shared memory: conversations reviewed (never the review itself), facts parsed, deduplicated and written live', function () {
    $rows = [
        ['source_key' => 't:s1:1', 'kind' => 'task.started', 'text' => 'Retiens: on ferme le 24 décembre.', 'meta' => '{}'],
        ['source_key' => 't:s1:2', 'kind' => 'agent.completed', 'text' => "C'est noté !", 'meta' => '{}'],
        ['source_key' => 't:s2:1', 'kind' => 'task.started', 'text' => 'Reviewing its recent conversations', 'meta' => '{"memory_review":true}'],
        ['source_key' => 't:s2:2', 'kind' => 'agent.completed', 'text' => '["old fact"]', 'meta' => '{}'],
        ['source_key' => 'm:9', 'kind' => 'agent.completed', 'text' => '["from an earlier review"]', 'meta' => '{"session":"memory-abc"}'],
    ];
    assert_eq("Person: Retiens: on ferme le 24 décembre.\nYou: C'est noté !", knowledge_review_transcript($rows, ['memory-abc']),
        'the platform review sessions are never learned from');
    assert_eq('', knowledge_review_transcript([['source_key' => 't:x:1', 'kind' => 'agent.completed', 'text' => 'Hello', 'meta' => '{}']]), 'nobody spoke: nothing to review');
    $p = knowledge_review_prompt(['Front desk'], ['Known one.'], 'Person: hi');
    assert_true(str_starts_with($p, KNOWLEDGE_MEMORY_MARK) && str_contains($p, '"Front desk"') && str_contains($p, '- Known one.') && mb_strlen($p) < 8000);
    assert_true(str_contains($p, 'never include personal data'), 'customers personal data stays out');

    assert_eq(['The agency is closed on 24 December.'], knowledge_parse_facts("Sure!\n```json\n[\"The agency is closed on 24 December.\", 3, \"ok\"]\n```"));
    assert_eq([], knowledge_parse_facts('Nothing new today.'));
    assert_eq([['fact' => 'Open on Sunday in July.', 'personal' => false], ['fact' => "John's favourite colour is red.", 'personal' => true]],
        knowledge_parse_facts('["Open on Sunday in July.", {"fact": "John\'s favourite colour is red.", "personal": true}]', true));
    assert_true(knowledge_is_noise('task.started', '[OpenClaw heartbeat poll]') && knowledge_is_noise('agent.completed', '[]')
        && knowledge_is_noise('agent.completed', "```json\n[\"x\"]\n```") && !knowledge_is_noise('agent.completed', 'Le prix est [890 €].'),
        'heartbeats and earlier review answers are not conversations');
    assert_true(str_contains(knowledge_review_prompt(['Team'], [], 'Person: hi', true), '"personal": true')
        && !str_contains($p, 'about themselves'), 'personal facts only asked for internal-team circles');
    assert_eq([], knowledge_parse_facts('[]'));
    assert_eq(['Rome costs 890 euros.'], knowledge_new_facts(['Rome costs 890 euros.', 'rome costs 890 euros', 'Paris is open.'], ['Paris is open!']));

    $facts = [['fact' => 'Closed on 24 December.', 'by' => 'Alex', 'circle' => 'Front desk']];
    $doc = "# Nova\n\n## Instructions\n\nHelp.\n";
    $once = replace_shared_memory($doc, $facts);
    assert_true(str_contains($once, "## Shared memory") && str_contains($once, '- Closed on 24 December. _(learned by Alex)_'));
    $twice = replace_shared_memory($once, [...$facts, ['fact' => 'Rome 890.', 'by' => 'Sam', 'circle' => 'Front desk']]);
    assert_eq(1, substr_count($twice, SHARED_MEMORY_START), 'the section is replaced, never duplicated');
    assert_true(str_contains($twice, 'Rome 890.') && str_contains($twice, '## Instructions'));
    assert_eq($doc, replace_shared_memory($twice, []), 'no memory circle: the section is removed and the rest is intact');
    $empty = replace_shared_memory($doc, [], ['Front desk']);
    assert_true(str_contains($empty, 'You share a memory with your teammates of the circle "Front desk"') && str_contains($empty, '(nothing yet)'),
        'a member knows it has a shared memory before anything is learned');
    assert_true(str_contains(replace_shared_memory($doc, [], ['Team'], true), 'internal team circle') && !str_contains($empty, 'internal team circle'));
    assert_throws(Throwable::class, fn() => validate_shared_memory([['fact' => str_repeat('x', 401), 'by' => 'A', 'circle' => 'C']]));

    $m = [
        'agent_id' => '11111111-1111-4111-8111-111111111111', 'name' => 'Nova', 'job' => 'Sales', 'instructions' => 'Help.',
        'prohibited_tasks' => [], 'channel_type' => 'telegram', 'secret_ref' => 'sec_' . str_repeat('a', 32),
        'runtime' => 'hermes', 'model' => 'claude-sonnet-4-6', 'allowed_users' => [],
        'knowledge' => ['docs' => [], 'team' => [], 'circles' => [], 'memory' => $facts],
    ];
    $v = validate_manifest($m, $m['agent_id']);
    assert_eq(0, substr_count(agents_md($v), SHARED_MEMORY_START), 'Hermes: not in SOUL.md (cached per conversation)');
    assert_true(str_contains(hermes_memory_plugin_files()['plugins/af-shared-memory/__init__.py'], 'shared_memory.md')
        && str_contains(hermes_config($v), 'enabled: [af-shared-memory]') && str_contains(hermes_config($v), 'max_chars: 20000'),
        'Hermes: a plugin adds shared_memory.md to every message');
    $md = agents_md(['runtime' => 'openclaw'] + $v);
    assert_eq(1, substr_count($md, SHARED_MEMORY_START), 'OpenClaw: deployed with its shared memory, in the rewritable section');
    assert_eq(['hermes' => ['/opt/data', 'SOUL.md'], 'openclaw' => [STATE_DIR . '/workspace', 'AGENTS.md']],
        ['hermes' => instructions_path('hermes'), 'openclaw' => instructions_path('openclaw')]);
});

echo "\nSummary: $passed passed, $failed failed\n";
exit($failed > 0 ? 1 : 0);
