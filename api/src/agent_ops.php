<?php
declare(strict_types=1);
/*
 * Agent management helpers: skill catalog, feature validation, editing, and provisioning.
 * Keeps business rules shared across REST API routes, AgentFather guided sessions, and Hermes MCP.
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/agentfather.php';

const AGENT_SKILL_ID_RE = '/^[a-z0-9][a-z0-9\-]{1,49}$/';
const AGENT_FEATURE_STYLES = ['balanced', 'concise', 'detailed'];

/** Curated reusable skill templates that can be attached to any OpenClaw or Hermes agent. */
function skill_catalog(): array
{
    return [
        [
            'id' => 'faq-knowledge-base',
            'name' => 'Structured FAQ Answering',
            'description' => 'Answers recurring business questions accurately using verified instructions without inventing details.',
            'instructions' => "When answering factual questions:\n1. Check your business knowledge block first.\n2. Give a clear, direct answer in the user's language.\n3. If a detail (price, policy, availability) is missing, explicitly state you do not have that figure and follow your escalation rule.",
        ],
        [
            'id' => 'lead-qualification',
            'name' => 'Lead Qualification',
            'description' => 'Collects prospect needs, timeline, and preferred contact method cleanly in conversation.',
            'instructions' => "When a user shows buying or partnership interest:\n1. Ask at most 2 concise qualifying questions at a time (goal, timeline/team size, contact preference).\n2. Confirm what you captured in a short summary.\n3. Never promise unapproved discounts or custom contract terms.",
        ],
        [
            'id' => 'appointment-booking',
            'name' => 'Booking & Reservation Intake',
            'description' => 'Guides users through providing date, time, party size/service, and confirmation details.',
            'instructions' => "When handling booking or appointment requests:\n1. Collect required details: service/purpose, preferred date & time, and name/contact.\n2. Repeat the booking summary back to the user to verify accuracy.\n3. Clarify whether confirmation is pending human review if live calendar booking is unavailable.",
        ],
        [
            'id' => 'multilingual-translator',
            'name' => 'Bilingual & Language Adaptation',
            'description' => 'Adapts seamlessly between Arabic, English, French, and other languages with natural tone.',
            'instructions' => "Detect the language and dialect of each incoming message automatically.\nReply naturally in the same language while keeping proper nouns, prices, and technical terms accurate.",
        ],
        [
            'id' => 'escalation-handoff',
            'name' => 'Smart Human Handoff',
            'description' => 'Detects frustration, urgent issues, or out-of-scope requests and prepares a clean escalation note.',
            'instructions' => "If a user expresses urgency, asks for a refund/exception, or repeats an unresolved issue:\n1. Acknowledge their request empathetically.\n2. Summarize the key facts cleanly so a team member can pick up immediately.\n3. Provide the configured human fallback contact or next step.",
        ],
        [
            'id' => 'order-status-helper',
            'name' => 'Order & Ticket Intake',
            'description' => 'Collects order/reference numbers and summarizes support issues systematically.',
            'instructions' => "For order or ticket inquiries:\n1. Ask for the order/reference number and a brief description of the issue.\n2. Never ask for passwords, payment card numbers, or private tokens.\n3. Provide clear next-step expectations.",
        ],
        [
            'id' => 'concise-summarizer',
            'name' => 'Executive Summarizer',
            'description' => 'Turns long customer messages or multi-part questions into crisp bullet-point answers.',
            'instructions' => "When responding to multi-part messages:\n- Address each question with a labeled bullet point.\n- Put the direct takeaway first, followed by brief supporting details.",
        ],
    ];
}

function feature_catalog(): array
{
    return [
        ['key' => 'memory', 'label' => 'Persistent memory', 'type' => 'boolean', 'description' => 'Remember helpful user context and preferences across sessions.'],
        ['key' => 'web_search', 'label' => 'Web search (allowlisted)', 'type' => 'boolean', 'description' => 'Allow built-in web lookup tools when runtime & egress permit.'],
        ['key' => 'reasoning', 'label' => 'Structured reasoning', 'type' => 'boolean', 'description' => 'Think step-by-step on complex requests before answering.'],
        ['key' => 'auto_escalate', 'label' => 'Auto-escalation summary', 'type' => 'boolean', 'description' => 'Automatically format a handoff summary when human help is needed.'],
        ['key' => 'response_style', 'label' => 'Response style', 'type' => 'select', 'options' => AGENT_FEATURE_STYLES, 'description' => 'Controls response verbosity (balanced, concise, detailed).'],
        ['key' => 'welcome_message', 'label' => 'Custom greeting', 'type' => 'text', 'description' => 'Optional opening greeting template adapted to the user.'],
    ];
}

function find_catalog_skill(string $id): ?array
{
    foreach (skill_catalog() as $sk) {
        if ($sk['id'] === $id) {
            return $sk;
        }
    }
    return null;
}

/** @return array{0: ?array, 1: ?string} */
function validate_skills(mixed $raw): array
{
    if (!is_array($raw)) {
        return [null, 'skills: must be a list'];
    }
    if (count($raw) > 25) {
        return [null, 'skills: at most 25 skills per agent'];
    }
    $out = [];
    $seen = [];
    foreach ($raw as $item) {
        if (!is_array($item)) {
            return [null, 'skills: each entry must be an object'];
        }
        $id = strtolower(trim((string)($item['id'] ?? '')));
        if (!preg_match(AGENT_SKILL_ID_RE, $id)) {
            return [null, 'skill id: 2-50 lowercase letters, digits, or hyphens'];
        }
        if (isset($seen[$id])) {
            return [null, "duplicate skill id: $id"];
        }
        $seen[$id] = true;
        $name = trim(redact((string)($item['name'] ?? '')));
        $desc = trim(redact((string)($item['description'] ?? '')));
        $ins = trim(redact((string)($item['instructions'] ?? '')));
        $enabled = $item['enabled'] ?? true;
        if (mb_strlen($name) < 1 || mb_strlen($name) > 80) {
            return [null, "skill $id: name must be 1-80 characters"];
        }
        if (mb_strlen($desc) > 250) {
            return [null, "skill $id: description must be under 250 characters"];
        }
        if (mb_strlen($ins) < 1 || mb_strlen($ins) > 4000) {
            return [null, "skill $id: instructions must be 1-4000 characters"];
        }
        if (!is_bool($enabled)) {
            return [null, "skill $id: enabled must be boolean"];
        }
        $out[] = [
            'id' => $id,
            'name' => $name,
            'description' => $desc,
            'instructions' => $ins,
            'enabled' => $enabled,
        ];
    }
    return [$out, null];
}

/** @return array{0: ?array, 1: ?string} */
function validate_features(mixed $raw): array
{
    if (!is_array($raw)) {
        return [null, 'features: must be an object'];
    }
    $allowed = ['memory', 'web_search', 'reasoning', 'auto_escalate', 'response_style', 'welcome_message'];
    if ($extra = array_diff(array_keys($raw), $allowed)) {
        return [null, 'features: unknown keys (' . implode(', ', $extra) . ')'];
    }
    $out = [];
    foreach (['memory', 'web_search', 'reasoning', 'auto_escalate'] as $bk) {
        if (array_key_exists($bk, $raw)) {
            if (!is_bool($raw[$bk])) {
                return [null, "features.$bk: must be boolean"];
            }
            $out[$bk] = $raw[$bk];
        }
    }
    if (array_key_exists('response_style', $raw)) {
        if (!is_string($raw['response_style']) || !in_array($raw['response_style'], AGENT_FEATURE_STYLES, true)) {
            return [null, 'features.response_style: must be balanced, concise, or detailed'];
        }
        $out['response_style'] = $raw['response_style'];
    }
    if (array_key_exists('welcome_message', $raw)) {
        if (!is_string($raw['welcome_message']) || mb_strlen($raw['welcome_message']) > 500) {
            return [null, 'features.welcome_message: must be text under 500 characters'];
        }
        $msg = trim(redact($raw['welcome_message']));
        if ($msg !== '') {
            $out['welcome_message'] = $msg;
        }
    }
    return [$out, null];
}

function decode_agent_skills(array $a): array
{
    $raw = $a['skills'] ?? '[]';
    $decoded = is_string($raw) ? json_decode($raw, true) : $raw;
    return is_array($decoded) ? $decoded : [];
}

function decode_agent_features(array $a): array
{
    $raw = $a['features'] ?? '{}';
    $decoded = is_string($raw) ? json_decode($raw, true) : $raw;
    return is_array($decoded) ? $decoded : [];
}

function agent_detail_payload(array $a, array $u): array
{
    $events = q(
        'SELECT timestamp, type, state, result, duration_ms, job_id FROM events WHERE agent_id=? AND tenant_id=? ORDER BY id DESC LIMIT 40',
        $a['id'],
        $u['tenant_id']
    );
    foreach ($events as &$e) {
        $e['timestamp'] = (new DateTimeImmutable($e['timestamp']))->format(DATE_ATOM);
        $e['duration_ms'] = $e['duration_ms'] !== null ? (int)$e['duration_ms'] : null;
    }
    $prohibited = json_decode((string)($a['prohibited_tasks'] ?? '[]'), true);
    $allowedUsers = json_decode((string)($a['allowed_users'] ?? '[]'), true);
    return public_agent($a, active_job($a['id'], $u['tenant_id'])) + [
        'instructions' => $a['instructions'] ?? '',
        'prohibited_tasks' => is_array($prohibited) ? $prohibited : [],
        'allowed_users' => is_array($allowedUsers) ? $allowedUsers : [],
        'skills' => decode_agent_skills($a),
        'features' => (object)decode_agent_features($a),
        'events' => $events,
    ];
}

/**
 * Shared atomic agent provisioning used by both AgentFather guided questionnaire and Agent Father AI.
 * Stores the Telegram token in broker, inserts the agent, runs $insideTx if supplied, enqueues create.
 */
function provision_new_agent(
    array $u,
    array $cfg,
    string $rawToken,
    array $skills = [],
    array $features = [],
    ?callable $insideTx = null
): array {
    $token = trim($rawToken);
    if ($token === '') {
        api_fail(422, 'Paste the Telegram bot token from @BotFather.');
    }
    check_agent_quota($u['tenant_id']);
    [$validCfg, $cfgErr] = validate_config($cfg);
    if (!$validCfg) {
        api_fail(422, 'Configuration rejected by the platform: ' . ($cfgErr ?? 'incomplete'));
    }
    [$cleanSkills, $skErr] = validate_skills($skills);
    if ($cleanSkills === null) {
        api_fail(422, $skErr ?? 'Invalid skills');
    }
    [$cleanFeatures, $ftErr] = validate_features($features);
    if ($cleanFeatures === null) {
        api_fail(422, $ftErr ?? 'Invalid features');
    }
    $enabled = $GLOBALS['af_enabled_providers'] ?? null;
    if ($enabled !== null && !in_array(AF_MODEL_PROVIDER[$validCfg['model']], $enabled, true)) {
        api_fail(422, 'The model provider for this agent is not connected. Open Model providers, or pick another model.');
    }
    if ($validCfg['channel_type'] === 'whatsapp') {
        api_fail(422, 'WhatsApp is not available in this POC yet. Choose Telegram.');
    }

    $pdo = pdo();
    $ownTx = !$pdo->inTransaction();
    if ($ownTx) {
        $pdo->beginTransaction();
    }
    $secretRef = null;
    try {
        try {
            $sec = broker('POST', '/secrets', ['kind' => 'telegram', 'value' => $token]);
        } catch (StepError $e) {
            $code = $e->getCode();
            api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
        }
        $secretRef = (string)($sec['secret_ref'] ?? '');
        $aid = uuid4();

        if ($cleanSkills === [] && $cleanFeatures === []) {
            q(
                "INSERT INTO agents(id, tenant_id, name, job, instructions, prohibited_tasks, channel_type, channel_account,
                     secret_ref, enabled, state, runtime, model, allowed_users) VALUES (?,?,?,?,?,?::jsonb,?,?,?,true,'starting',?,?,?::jsonb)",
                $aid,
                $u['tenant_id'],
                $validCfg['name'],
                $validCfg['job'],
                $validCfg['instructions'],
                json_encode($validCfg['prohibited_tasks']),
                $validCfg['channel_type'],
                $sec['account'],
                $secretRef,
                $validCfg['runtime'],
                $validCfg['model'],
                json_encode($validCfg['allowed_users'])
            );
        } else {
            q(
                "INSERT INTO agents(id, tenant_id, name, job, instructions, prohibited_tasks, channel_type, channel_account,
                     secret_ref, enabled, state, runtime, model, allowed_users, skills, features) VALUES (?,?,?,?,?,?::jsonb,?,?,?,true,'starting',?,?,?::jsonb,?::jsonb,?::jsonb)",
                $aid,
                $u['tenant_id'],
                $validCfg['name'],
                $validCfg['job'],
                $validCfg['instructions'],
                json_encode($validCfg['prohibited_tasks']),
                $validCfg['channel_type'],
                $sec['account'],
                $secretRef,
                $validCfg['runtime'],
                $validCfg['model'],
                json_encode($validCfg['allowed_users']),
                json_encode($cleanSkills),
                json_encode((object)$cleanFeatures)
            );
        }
        if ($insideTx !== null) {
            $insideTx($aid);
        }
        $a = q1('SELECT * FROM agents WHERE id=? AND tenant_id=?', $aid, $u['tenant_id']);
        if (!$a) {
            throw new RuntimeException('Failed to read created agent');
        }
        event($u['tenant_id'], $aid, 'config_validated', 'completed');
        $jid = enqueue($a, 'create');
        if ($jid === null) {
            throw new RuntimeException('Failed to enqueue create job');
        }
        if ($ownTx) {
            $pdo->commit();
        }
        return public_agent($a, active_job($aid, $u['tenant_id']));
    } catch (Throwable $e) {
        if ($ownTx && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        if ($secretRef !== null && $secretRef !== '') {
            try {
                broker('DELETE', '/secrets/' . $secretRef);
            } catch (Throwable) {
                error_log("provision compensation failed for secret $secretRef");
            }
        }
        throw $e;
    }
}

/**
 * Validates and applies edits (config, skills, features) to an existing agent.
 * Running/unhealthy agents automatically enqueue a 'reconfigure' job (preserving data volume).
 */
function edit_agent(string $agentId, array $u, array $patch): array
{
    if (!is_uuid($agentId)) {
        api_fail(404, 'Agent not found');
    }
    $allowedKeys = ['name', 'job', 'instructions', 'prohibited_tasks', 'runtime', 'model', 'allowed_users', 'skills', 'features'];
    if ($extra = array_diff(array_keys($patch), $allowedKeys)) {
        api_fail(422, 'Unknown fields: ' . implode(', ', $extra));
    }
    if ($patch === []) {
        api_fail(422, 'No changes supplied.');
    }

    $pdo = pdo();
    $ownTx = !$pdo->inTransaction();
    if ($ownTx) {
        $pdo->beginTransaction();
    }
    try {
        $a = q1("SELECT * FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted' FOR UPDATE", $agentId, $u['tenant_id'])
            ?? api_fail(404, 'Agent not found');

        if (active_job($a['id'], $u['tenant_id']) !== null
            || in_array($a['state'], ['starting', 'stopping', 'delete_failed'], true)) {
            api_fail(409, 'This agent cannot be edited while a change is in progress.');
        }

        $mergedConfig = [
            'name' => array_key_exists('name', $patch) ? $patch['name'] : $a['name'],
            'job' => array_key_exists('job', $patch) ? $patch['job'] : $a['job'],
            'instructions' => array_key_exists('instructions', $patch) ? $patch['instructions'] : $a['instructions'],
            'prohibited_tasks' => array_key_exists('prohibited_tasks', $patch)
                ? $patch['prohibited_tasks']
                : (json_decode((string)$a['prohibited_tasks'], true) ?: []),
            'channel_type' => $a['channel_type'],
            'runtime' => array_key_exists('runtime', $patch) ? $patch['runtime'] : $a['runtime'],
            'model' => array_key_exists('model', $patch) ? $patch['model'] : $a['model'],
            'allowed_users' => array_key_exists('allowed_users', $patch)
                ? $patch['allowed_users']
                : (json_decode((string)$a['allowed_users'], true) ?: []),
        ];
        [$validCfg, $cfgErr] = validate_config($mergedConfig);
        if (!$validCfg) {
            api_fail(422, 'Invalid agent configuration: ' . ($cfgErr ?? 'invalid'));
        }
        $enabled = $GLOBALS['af_enabled_providers'] ?? null;
        if ($enabled !== null && array_key_exists('model', $patch)
            && !in_array(AF_MODEL_PROVIDER[$validCfg['model']], $enabled, true)) {
            api_fail(422, 'The provider for the selected model is not connected.');
        }

        $skills = decode_agent_skills($a);
        if (array_key_exists('skills', $patch)) {
            [$skills, $skErr] = validate_skills($patch['skills']);
            if ($skills === null) {
                api_fail(422, $skErr ?? 'Invalid skills');
            }
        }
        $features = decode_agent_features($a);
        if (array_key_exists('features', $patch)) {
            [$features, $ftErr] = validate_features($patch['features']);
            if ($features === null) {
                api_fail(422, $ftErr ?? 'Invalid features');
            }
        }

        $redeploy = in_array($a['state'], ['active', 'unhealthy'], true);
        $nextState = $redeploy ? 'starting' : $a['state'];
        q(
            'UPDATE agents SET name=?, job=?, instructions=?, prohibited_tasks=?::jsonb, runtime=?, model=?, allowed_users=?::jsonb, skills=?::jsonb, features=?::jsonb, state=?, state_reason=? WHERE id=? AND tenant_id=?',
            $validCfg['name'],
            $validCfg['job'],
            $validCfg['instructions'],
            json_encode($validCfg['prohibited_tasks']),
            $validCfg['runtime'],
            $validCfg['model'],
            json_encode($validCfg['allowed_users']),
            json_encode($skills),
            json_encode((object)$features),
            $nextState,
            $redeploy ? null : $a['state_reason'],
            $a['id'],
            $u['tenant_id']
        );
        event($u['tenant_id'], $a['id'], 'agent_edited', 'completed', implode(', ', array_keys($patch)));
        if ($redeploy) {
            $updatedRow = q1('SELECT * FROM agents WHERE id=? AND tenant_id=?', $a['id'], $u['tenant_id']);
            if (!$updatedRow || enqueue($updatedRow, 'reconfigure') === null) {
                api_fail(409, 'A change is already in progress for this agent');
            }
        }
        if ($ownTx) {
            $pdo->commit();
        }
    } catch (Throwable $e) {
        if ($ownTx && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    $final = q1('SELECT * FROM agents WHERE id=? AND tenant_id=?', $agentId, $u['tenant_id']);
    return agent_detail_payload($final, $u);
}

/** Computes the next skills array for an add/update/remove/toggle/replace skill operation. */
function apply_skill_operation(array $current, string $op, array $data): array
{
    $byId = [];
    foreach ($current as $sk) {
        if (is_array($sk) && isset($sk['id'])) {
            $byId[$sk['id']] = $sk;
        }
    }
    switch ($op) {
        case 'replace':
            [$clean, $err] = validate_skills($data['skills'] ?? null);
            if ($clean === null) {
                api_fail(422, $err ?? 'Invalid skills');
            }
            return $clean;
        case 'add':
        case 'update':
            $skill = $data['skill'] ?? $data;
            $catalogId = trim((string)($skill['catalog_id'] ?? $data['catalog_id'] ?? ''));
            if ($catalogId !== '') {
                $tpl = find_catalog_skill($catalogId);
                if (!$tpl) {
                    api_fail(422, "Unknown catalog skill: $catalogId");
                }
                $skill = [
                    'id' => $tpl['id'],
                    'name' => (string)($skill['name'] ?? $tpl['name']),
                    'description' => (string)($skill['description'] ?? $tpl['description']),
                    'instructions' => (string)($skill['instructions'] ?? $tpl['instructions']),
                    'enabled' => (bool)($skill['enabled'] ?? true),
                ];
            }
            $sid = strtolower(trim((string)($skill['id'] ?? '')));
            if ($sid === '' && !empty($skill['name'])) {
                $sid = trim(preg_replace('/[^a-z0-9]+/', '-', strtolower((string)$skill['name'])), '-');
            }
            $entry = [
                'id' => $sid,
                'name' => (string)($skill['name'] ?? ($byId[$sid]['name'] ?? '')),
                'description' => (string)($skill['description'] ?? ($byId[$sid]['description'] ?? '')),
                'instructions' => (string)($skill['instructions'] ?? ($byId[$sid]['instructions'] ?? '')),
                'enabled' => array_key_exists('enabled', $skill) ? (bool)$skill['enabled'] : ($byId[$sid]['enabled'] ?? true),
            ];
            $byId[$sid] = $entry;
            [$clean, $err] = validate_skills(array_values($byId));
            if ($clean === null) {
                api_fail(422, $err ?? 'Invalid skill');
            }
            return $clean;
        case 'remove':
            $sid = strtolower(trim((string)($data['skill_id'] ?? $data['id'] ?? '')));
            if (!isset($byId[$sid])) {
                api_fail(404, "Skill '$sid' not found on this agent");
            }
            unset($byId[$sid]);
            return array_values($byId);
        case 'toggle':
            $sid = strtolower(trim((string)($data['skill_id'] ?? $data['id'] ?? '')));
            if (!isset($byId[$sid])) {
                api_fail(404, "Skill '$sid' not found on this agent");
            }
            $byId[$sid]['enabled'] = array_key_exists('enabled', $data)
                ? (bool)$data['enabled']
                : !($byId[$sid]['enabled'] ?? true);
            return array_values($byId);
        default:
            api_fail(422, 'Unsupported skill operation');
    }
}

function redeploy_agent(string $agentId, array $u): array
{
    if (!is_uuid($agentId)) {
        api_fail(404, 'Agent not found');
    }
    $pdo = pdo();
    $ownTx = !$pdo->inTransaction();
    if ($ownTx) {
        $pdo->beginTransaction();
    }
    try {
        $a = q1("SELECT * FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted' FOR UPDATE", $agentId, $u['tenant_id'])
            ?? api_fail(404, 'Agent not found');
        if (active_job($a['id'], $u['tenant_id']) !== null
            || in_array($a['state'], ['starting', 'stopping', 'delete_failed'], true)) {
            api_fail(409, 'A change is already in progress for this agent');
        }
        $jobType = match ($a['state']) {
            'inactive' => 'enable',
            'failed' => 'create',
            default => 'reconfigure',
        };
        if (enqueue($a, $jobType) === null) {
            api_fail(409, 'A change is already in progress for this agent');
        }
        q('UPDATE agents SET enabled=true, state=?, state_reason=NULL WHERE id=? AND tenant_id=?', 'starting', $a['id'], $u['tenant_id']);
        event($a['tenant_id'], $a['id'], 'redeploy_requested', 'requested');
        if ($ownTx) {
            $pdo->commit();
        }
    } catch (Throwable $e) {
        if ($ownTx && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    $final = q1('SELECT * FROM agents WHERE id=? AND tenant_id=?', $agentId, $u['tenant_id']);
    return agent_detail_payload($final, $u);
}

function delete_agent_now(string $agentId, array $u): array
{
    if (!is_uuid($agentId)) {
        api_fail(404, 'Agent not found');
    }
    $a = q1("SELECT * FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted'", $agentId, $u['tenant_id'])
        ?? api_fail(404, 'Agent not found');
    if (enqueue($a, 'delete') === null) {
        api_fail(409, 'A change is already in progress for this agent');
    }
    event($a['tenant_id'], $a['id'], 'delete', 'requested');
    return ['ok' => true, 'agent_id' => $a['id'], 'name' => $a['name']];
}
