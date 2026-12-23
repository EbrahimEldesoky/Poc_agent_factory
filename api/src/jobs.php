<?php
declare(strict_types=1);
/* Postgres-backed job queue + reconciler. Hands create/enable/disable/delete jobs to the broker. */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/company.php';

final class StepError extends RuntimeException {}

/** @internal Allows tests to inject a fake broker handler without HTTP/Docker. */
function set_broker_handler(?callable $handler): void
{
    broker_handler($handler, true);
}

function broker_handler(?callable $override = null, bool $replace = false): ?callable
{
    static $handler = null;
    if ($replace) {
        $handler = $override;
    }
    return $handler;
}

/** Default wait for a broker call; covers create plus the 240 s health check of start. */
const BROKER_TIMEOUT = 270;
/** Image pulls: the broker gives Docker 600 s, the API waits a bit longer so it never gives up first. */
const BROKER_PULL_TIMEOUT = 660;
/** A job's lease must outlast the broker call of its current step, or recovery would re-run it. */
const STEP_LEASE_MARGIN = 60;

/** Calls the Deployment Broker. Errors become StepError with a safe message (never a secret). */
function broker(string $method, string $path, ?array $json = null, array $query = [], int $timeout = BROKER_TIMEOUT): array
{
    $custom = broker_handler();
    if ($custom !== null) {
        return $custom($method, $path, $json, $query, $timeout);
    }

    $url = rtrim((string)getenv('BROKER_URL'), '/') . $path . ($query ? '?' . http_build_query($query) : '');
    $ch = curl_init($url);
    $headers = ['X-Broker-Token: ' . getenv('BROKER_TOKEN')];
    $opts = [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_CONNECTTIMEOUT => 5,
    ];
    if ($json !== null) {
        $headers[] = 'Content-Type: application/json';
        $opts[CURLOPT_POSTFIELDS] = json_encode($json);
    }
    $opts[CURLOPT_HTTPHEADER] = $headers;
    curl_setopt_array($ch, $opts);
    $body = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if ($body === false || $code === 0) {
        throw new StepError('Deployment broker unreachable');
    }
    $data = json_decode($body, true);
    if ($code >= 400) {
        $detail = is_array($data) && is_string($data['detail'] ?? null) ? $data['detail'] : "broker error HTTP $code";
        throw new StepError($detail, $code);
    }
    return is_array($data) ? $data : [];
}

/**
 * Sends multiple broker HTTP requests concurrently using curl_multi.
 * Falls back to the injected broker_handler() sequentially when mocked in tests.
 *
 * @param array<string, array{method: string, path: string, json?: ?array, query?: array}> $requests keyed by arbitrary id
 * @return array<string, array{ok: bool, data?: array, error?: string, code?: int}>
 */
function broker_multi(array $requests, int $timeout = 20): array
{
    if ($requests === []) {
        return [];
    }
    $custom = broker_handler();
    if ($custom !== null) {
        $out = [];
        foreach ($requests as $key => $req) {
            try {
                $data = $custom($req['method'], $req['path'], $req['json'] ?? null, $req['query'] ?? [], $timeout);
                $out[$key] = ['ok' => true, 'data' => is_array($data) ? $data : []];
            } catch (StepError $e) {
                $out[$key] = ['ok' => false, 'error' => $e->getMessage(), 'code' => $e->getCode()];
            }
        }
        return $out;
    }

    $baseUrl = rtrim((string)getenv('BROKER_URL'), '/');
    $token = (string)getenv('BROKER_TOKEN');
    $mh = curl_multi_init();
    $handles = [];
    foreach ($requests as $key => $req) {
        $query = $req['query'] ?? [];
        $url = $baseUrl . $req['path'] . ($query ? '?' . http_build_query($query) : '');
        $ch = curl_init($url);
        $headers = ['X-Broker-Token: ' . $token];
        $opts = [
            CURLOPT_CUSTOMREQUEST => $req['method'],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => 5,
        ];
        if (array_key_exists('json', $req) && $req['json'] !== null) {
            $headers[] = 'Content-Type: application/json';
            $opts[CURLOPT_POSTFIELDS] = json_encode($req['json'], JSON_UNESCAPED_UNICODE);
        }
        $opts[CURLOPT_HTTPHEADER] = $headers;
        curl_setopt_array($ch, $opts);
        curl_multi_add_handle($mh, $ch);
        $handles[$key] = $ch;
    }

    $running = null;
    do {
        $status = curl_multi_exec($mh, $running);
        if ($running > 0) {
            curl_multi_select($mh, 0.25);
        }
    } while ($running > 0 && $status === CURLM_OK);

    $out = [];
    foreach ($handles as $key => $ch) {
        $body = curl_multi_getcontent($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_multi_remove_handle($mh, $ch);
        curl_close($ch);
        if ($body === false || $code === 0) {
            $out[$key] = ['ok' => false, 'error' => $err !== '' ? $err : 'Deployment broker unreachable', 'code' => 0];
            continue;
        }
        $data = json_decode((string)$body, true);
        if ($code >= 400) {
            $detail = is_array($data) && is_string($data['detail'] ?? null) ? $data['detail'] : "broker error HTTP $code";
            $out[$key] = ['ok' => false, 'error' => $detail, 'code' => $code];
            continue;
        }
        $out[$key] = ['ok' => true, 'data' => is_array($data) ? $data : []];
    }
    curl_multi_close($mh);
    return $out;
}

/**
 * Enqueues a job for an agent.
 * Returns null ONLY on unique-index violation (SQLSTATE 23505 on one_active_job_per_agent).
 * Other PDO errors are logged safely and rethrown.
 */
function enqueue(array $agent, string $type): ?string
{
    $id = uuid4();
    try {
        q(
            "INSERT INTO jobs(id, tenant_id, agent_id, type, state, idempotency_key) VALUES (?,?,?,?,'queued',?)",
            $id,
            $agent['tenant_id'],
            $agent['id'],
            $type,
            "{$agent['id']}:$type:$id"
        );
    } catch (PDOException $e) {
        if ((string)$e->getCode() === '23505' && str_contains($e->getMessage(), 'one_active_job_per_agent')) {
            return null;
        }
        error_log('enqueue error: SQLSTATE ' . $e->getCode());
        throw $e;
    }
    event($agent['tenant_id'], $agent['id'], "job_{$type}_queued", 'queued', null, $id);
    return $id;
}

/** What the broker deploys; `company` is the account's company profile, given to the agent. */
function manifest(array $a, ?array $company = null, string $keyScope = ''): array
{
    $m = [
        'agent_id' => $a['id'],
        'name' => $a['name'],
        'job' => $a['job'],
        'instructions' => $a['instructions'],
        'prohibited_tasks' => json_decode($a['prohibited_tasks'], true),
        'channel_type' => $a['channel_type'],
        'secret_ref' => $a['secret_ref'],
        'runtime' => $a['runtime'],
        'model' => $a['model'],
        'allowed_users' => json_decode($a['allowed_users'], true),
    ];
    if (array_key_exists('skills', $a) && $a['skills'] !== null) {
        $skills = is_string($a['skills']) ? json_decode($a['skills'], true) : $a['skills'];
        if (is_array($skills) && $skills !== []) {
            $m['skills'] = $skills;
        }
    }
    if (array_key_exists('features', $a) && $a['features'] !== null) {
        $features = is_string($a['features']) ? json_decode($a['features'], true) : $a['features'];
        if (is_array($features) && $features !== []) {
            $m['features'] = $features;
        }
    }
    if ($company !== null) {
        $m['company'] = $company;
    }
    if ($keyScope !== '') {
        $m['key_scope'] = $keyScope; // the account's own model key (never another account's)
    }
    return $m;
}

/**
 * Whether a job must keep the agent's data volume (sessions, memory) when it (re)creates the
 * container or rolls back. Only a first creation that never got the agent running may drop it;
 * Off/On, reconfigure, and re-creating an agent that already ran always keep it.
 */
function keeps_agent_data(string $jobType, string $agentId): bool
{
    if ($jobType === 'enable' || $jobType === 'reconfigure') {
        return true;
    }
    return q1(
        "SELECT 1 FROM events WHERE agent_id=? AND type='start_and_health_check' AND state='completed' LIMIT 1",
        $agentId
    ) !== null;
}

function set_agent(string $id, array $fields): void
{
    $cols = implode(', ', array_map(fn($k) => "$k=?", array_keys($fields)));
    q("UPDATE agents SET $cols WHERE id=?", ...[...array_values($fields), $id]);
}

function renew_job_lease(string $jid, int $seconds = 180): void
{
    q(
        "UPDATE jobs SET lease_expires_at = now() + (? * interval '1 second'), updated_at=now() WHERE id=? AND state='running'",
        $seconds,
        $jid
    );
}

/**
 * Recovers interrupted or stale-lease jobs without losing them or wrongly failing agents.
 * - On worker startup ($startup = true), any 'running' job belonged to the previous dead worker and is re-queued.
 * - Periodically ($startup = false), any 'running' job with an expired lease is re-queued.
 * - Any interrupted 'rolling_back' job completes best-effort cleanup and is marked failed.
 */
function recover_interrupted_jobs(bool $startup = false): int
{
    $recovered = 0;
    $runningSql = $startup
        ? "SELECT * FROM jobs WHERE state='running'"
        : "SELECT * FROM jobs WHERE state='running' AND (lease_expires_at IS NULL OR lease_expires_at < now())";

    foreach (q($runningSql) as $j) {
        q(
            "UPDATE jobs SET state='queued', current_step=NULL, lease_expires_at=NULL, updated_at=now() WHERE id=? AND state='running'",
            $j['id']
        );
        event($j['tenant_id'], $j['agent_id'], 'job_recovered', 'queued', 'Re-queued after worker interruption', $j['id']);
        $recovered++;
    }

    $rbSql = $startup
        ? "SELECT * FROM jobs WHERE state='rolling_back'"
        : "SELECT * FROM jobs WHERE state='rolling_back' AND (lease_expires_at IS NULL OR lease_expires_at < now())";

    foreach (q($rbSql) as $j) {
        $a = q1('SELECT * FROM agents WHERE id=?', $j['agent_id']);
        if ($a) {
            $query = ['secret_ref' => $a['secret_ref'] ?? '', 'keep_secret' => 'true'];
            if (keeps_agent_data($j['type'], $a['id'])) {
                $query['keep_data'] = 'true';
            }
            try {
                broker('DELETE', "/agents/{$a['id']}", null, $query);
            } catch (StepError) {
                // Cleanup will run again on retry.
            }
            set_agent($a['id'], [
                'state' => 'failed',
                'enabled' => false,
                'container_id' => null,
                'state_reason' => 'Interrupted during rollback; retry to re-create',
            ]);
        }
        q("UPDATE jobs SET state='failed', error='Interrupted during rollback', lease_expires_at=NULL, updated_at=now() WHERE id=?", $j['id']);
        $recovered++;
    }

    return $recovered;
}

function run_job(array $job): void
{
    $a = q1('SELECT * FROM agents WHERE id=?', $job['agent_id']);
    if (!$a) {
        q("UPDATE jobs SET state='failed', error='Agent not found', lease_expires_at=NULL, updated_at=now() WHERE id=?", $job['id']);
        return;
    }
    $tenant = $a['tenant_id'];
    $jid = $job['id'];
    $aid = $a['id'];

    $step = function (string $name, callable $fn, int $timeout = BROKER_TIMEOUT) use ($tenant, $aid, $jid) {
        q(
            "UPDATE jobs SET current_step=?, lease_expires_at = now() + (? * interval '1 second'), updated_at=now() WHERE id=?",
            $name,
            $timeout + STEP_LEASE_MARGIN,
            $jid
        );
        $t0 = microtime(true);
        try {
            $res = $fn();
        } catch (StepError $e) {
            event($tenant, $aid, $name, 'failed', $e->getMessage(), $jid, (int)((microtime(true) - $t0) * 1000));
            throw $e;
        }
        event($tenant, $aid, $name, 'completed', null, $jid, (int)((microtime(true) - $t0) * 1000));
        return $res;
    };

    // Decided before the job runs: its own health check must not turn a first create into a "re-create".
    $keepData = in_array($job['type'], ['create', 'enable', 'reconfigure'], true) && keeps_agent_data($job['type'], $aid);
    $dataQuery = $keepData ? ['keep_data' => 'true'] : [];

    try {
        switch ($job['type']) {
            case 'create':
            case 'enable':
            case 'reconfigure':
                set_agent($aid, ['state' => 'starting', 'state_reason' => null]);
                $step('validate_config', function () use ($a) {
                    if (!in_array($a['channel_type'], ['telegram', 'whatsapp'], true)) {
                        throw new StepError('Unsupported channel type.');
                    }
                });
                $step(
                    'pull_image',
                    fn() => broker('POST', "/images/{$a['runtime']}/pull", null, [], BROKER_PULL_TIMEOUT),
                    BROKER_PULL_TIMEOUT
                );
                $knowledge = knowledge_for_agent($a['tenant_id'], $aid);
                $knowledgeHash = knowledge_hash($knowledge); // shared memory changes live: not part of the fingerprint
                $memoryCircles = array_column(knowledge_memory_circles_of($aid), 'name');
                if ($memoryCircles !== []) {
                    $knowledge = ($knowledge ?? ['docs' => [], 'team' => [], 'circles' => []])
                        + ['memory' => knowledge_memory_for_agent($a['tenant_id'], $aid), 'memory_circles' => $memoryCircles,
                            'memory_personal' => knowledge_memory_personal($aid)];
                }
                $fineTune = function_exists('fine_tune_for_agent') ? fine_tune_for_agent($a['tenant_id'], $aid) : null;
                $fineTuneHash = function_exists('fine_tune_hash_for_agent') ? fine_tune_hash_for_agent($a['tenant_id'], $aid) : '';
                $man = manifest($a, company_profile($a['tenant_id']), key_scope_for($a['tenant_id']));
                if ($knowledge !== null) {
                    $man['knowledge'] = $knowledge;
                }
                if ($fineTune !== null) {
                    $man['fine_tune'] = $fineTune;
                }
                $res = $step('create_container', fn() => broker('POST', "/agents/$aid/create", $man, $dataQuery));
                set_agent($aid, ['container_id' => $res['container_id'], 'knowledge_hash' => $knowledgeHash, 'fine_tune_hash' => $fineTuneHash]);
                $step('start_and_health_check', fn() => broker('POST', "/agents/$aid/start"));
                set_agent($aid, ['state' => 'active', 'state_reason' => null]);
                break;
            case 'disable':
                set_agent($aid, ['state' => 'stopping']);
                $step('stop_container', fn() => broker('POST', "/agents/$aid/stop"));
                set_agent($aid, ['state' => 'inactive']);
                break;
            case 'delete':
                $step('delete_container_and_channel', fn() => broker('DELETE', "/agents/$aid", null, ['secret_ref' => $a['secret_ref'] ?? '']));
                set_agent($aid, ['state' => 'deleted', 'enabled' => false, 'container_id' => null]);
                q('DELETE FROM knowledge_docs WHERE agent_id=?', $aid);
                q('DELETE FROM knowledge_circle_agents WHERE agent_id=?', $aid);
                q('DELETE FROM knowledge_memory_cursor WHERE agent_id=?', $aid);
                if (function_exists('fine_tune_cleanup_agent')) {
                    fine_tune_cleanup_agent($tenant, $aid);
                }
                break;
        }
        q("UPDATE jobs SET state='completed', current_step=NULL, lease_expires_at=NULL, updated_at=now() WHERE id=?", $jid);
    } catch (Throwable $e) {
        $reason = $e instanceof StepError ? $e->getMessage() : 'Unexpected error in the platform';
        if (!$e instanceof StepError) {
            error_log("job $jid crashed: " . get_class($e));
        }
        $failedStep = q1('SELECT current_step FROM jobs WHERE id=?', $jid)['current_step'] ?? null;
        if (in_array($job['type'], ['create', 'enable', 'reconfigure'], true)) {
            q("UPDATE jobs SET state='rolling_back', lease_expires_at = now() + interval '180 seconds', updated_at=now() WHERE id=?", $jid);
            try {
                broker('DELETE', "/agents/$aid", null, ['secret_ref' => $a['secret_ref'] ?? '', 'keep_secret' => 'true'] + $dataQuery);
                event($tenant, $aid, 'rollback', 'completed', null, $jid);
            } catch (StepError $e2) {
                event($tenant, $aid, 'rollback', 'failed', $e2->getMessage() . ' (cleanup will run on retry)', $jid);
            }
            set_agent($aid, [
                'state' => 'failed',
                'enabled' => false,
                'container_id' => null,
                'state_reason' => "$reason (step: $failedStep)",
            ]);
        } elseif ($job['type'] === 'delete') {
            // Its own state, switched off: the only way forward is to retry Delete (the On/Off
            // switch is locked), not to queue an enable/disable on an agent being removed.
            set_agent($aid, ['state' => 'delete_failed', 'enabled' => false, 'state_reason' => "Delete failed: $reason"]);
        } else {
            set_agent($aid, ['state' => 'failed', 'state_reason' => $reason]);
        }
        q("UPDATE jobs SET state='failed', error=?, lease_expires_at=NULL, updated_at=now() WHERE id=?", $reason, $jid);
    }
}

function claim_job(): ?array
{
    return q1("UPDATE jobs SET state='running', lease_expires_at = now() + interval '180 seconds', updated_at=now() WHERE id = (
                 SELECT id FROM jobs WHERE state='queued' ORDER BY created_at
                 FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *");
}

/**
 * Unsticks agents left in starting/stopping with no job behind them (written by an older
 * version, or by a crash between two statements): the UI locks the switch in those states.
 * The container decides: running -> active, otherwise inactive (stopping) or failed (starting).
 * Guarded on the state read, so a switch made in the meantime is never overwritten.
 */
function settle_stuck_agents(): int
{
    $rows = q("SELECT * FROM agents WHERE state IN ('starting','stopping') AND NOT EXISTS (
                 SELECT 1 FROM jobs j WHERE j.agent_id=agents.id AND j.state IN ('queued','running','rolling_back'))");
    $settled = 0;
    foreach ($rows as $a) {
        try {
            $running = (bool)(broker('GET', "/agents/{$a['id']}/status")['running'] ?? false);
        } catch (StepError) {
            continue;
        }
        [$state, $enabled, $reason] = match (true) {
            $running => ['active', true, null],
            $a['state'] === 'stopping' => ['inactive', false, null],
            default => ['failed', false, 'Start was interrupted; switch on to retry'],
        };
        $done = q(
            "UPDATE agents SET state=?, enabled=?, state_reason=? WHERE id=? AND state=? AND NOT EXISTS (
               SELECT 1 FROM jobs j WHERE j.agent_id=agents.id AND j.state IN ('queued','running','rolling_back'))
             RETURNING id",
            $state,
            $enabled,
            $reason,
            $a['id'],
            $a['state']
        );
        if ($done) {
            event($a['tenant_id'], $a['id'], 'state_settled', $state, "was {$a['state']} with no job");
            $settled++;
        }
    }
    return $settled;
}

/** Consecutive unhealthy reconcile passes (5 s apart) before an agent is shown as Unhealthy. */
const UNHEALTHY_CHECKS = 3;

/**
 * Updates an agent only if it is still in the state read and no job took it over in the meantime,
 * so the reconciler never overwrites a switch the user just made.
 */
function transition_agent(array $a, array $fields): bool
{
    $cols = implode(', ', array_map(fn($k) => "$k=?", array_keys($fields)));
    return q(
        "UPDATE agents SET $cols WHERE id=? AND state=? AND NOT EXISTS (
           SELECT 1 FROM jobs j WHERE j.agent_id=agents.id AND j.state IN ('queued','running','rolling_back'))
         RETURNING id",
        ...[...array_values($fields), $a['id'], $a['state']]
    ) !== [];
}

/**
 * Makes the list reflect where containers really are, and records message activity.
 * Only agents that should be running are polled (stopped ones cannot drift or receive messages).
 * Health: a running container whose health check keeps failing (e.g. lost Telegram) is shown
 * as Unhealthy after UNHEALTHY_CHECKS passes, and back to Active once healthy again.
 */
function reconcile(): void
{
    static $unhealthyStreak = [];
    settle_stuck_agents();
    $rows = q("SELECT * FROM agents WHERE state IN ('active','unhealthy') AND NOT EXISTS (
                 SELECT 1 FROM jobs j WHERE j.agent_id=agents.id AND j.state IN ('queued','running','rolling_back'))");
    foreach ($rows as $a) {
        $id = $a['id'];
        try {
            $s = broker('GET', "/agents/$id/status");
        } catch (StepError) {
            continue;
        }
        if (!is_array($s) || !array_key_exists('running', $s)) {
            continue; // an incomplete answer (broker restarting) says nothing about the container
        }
        if (!$s['running']) {
            unset($unhealthyStreak[$id]);
            if (transition_agent($a, ['state' => 'failed', 'enabled' => false, 'state_reason' => 'Container stopped unexpectedly'])) {
                event($a['tenant_id'], $id, 'container_lost', 'failed');
            }
            continue;
        }
        if (($s['health'] ?? null) === 'unhealthy') {
            $unhealthyStreak[$id] = ($unhealthyStreak[$id] ?? 0) + 1;
            if ($a['state'] === 'active' && $unhealthyStreak[$id] >= UNHEALTHY_CHECKS
                && transition_agent($a, ['state' => 'unhealthy', 'state_reason' => 'Health check failing (for example, Telegram or the model is unreachable)'])) {
                event($a['tenant_id'], $id, 'health_degraded', 'unhealthy');
            }
        } else {
            unset($unhealthyStreak[$id]);
            if ($a['state'] === 'unhealthy' && ($s['health'] ?? null) === 'healthy'
                && transition_agent($a, ['state' => 'active', 'state_reason' => null])) {
                event($a['tenant_id'], $id, 'health_recovered', 'active');
            }
        }
        if (!empty($s['last_activity'])) {
            $ts = (float)$s['last_activity'];
            $prev = $a['last_message_at'] ? (float)(new DateTimeImmutable($a['last_message_at']))->format('U.u') : 0.0;
            if ($ts > $prev + 0.001) {
                q('UPDATE agents SET last_message_at=to_timestamp(?) WHERE id=?', $ts, $id);
                event($a['tenant_id'], $id, 'message_handled', 'completed', null, null, null, $a['channel_type']);
            }
        }
    }
}

/**
 * Staggered, idle-only rolling redeploy of active Hermes agents to keep Python/glibc RSS fresh
 * without interrupting conversations or spiking CPU. At most ONE agent is redeployed at a time,
 * only during AUTO_REDEPLOY_HOUR_UTC (default 03:00 UTC), only if it has been idle for
 * AUTO_REDEPLOY_IDLE_SECONDS (default 300s), and at most once per AUTO_REDEPLOY_INTERVAL_HOURS
 * (default 24h; set to 0 to disable).
 *
 * Returns the agent id queued for redeploy, or null when nothing needed redeploying.
 */
function auto_redeploy_tick(?int $nowHourUtc = null): ?string
{
    $intervalHours = (int)(getenv('AUTO_REDEPLOY_INTERVAL_HOURS') !== false ? getenv('AUTO_REDEPLOY_INTERVAL_HOURS') : 24);
    if ($intervalHours <= 0) {
        return null;
    }
    $targetHour = (int)(getenv('AUTO_REDEPLOY_HOUR_UTC') !== false ? getenv('AUTO_REDEPLOY_HOUR_UTC') : 3);
    $currentHour = $nowHourUtc ?? (int)gmdate('G');
    if ($targetHour >= 0 && $currentHour !== $targetHour) {
        return null;
    }
    $idleSeconds = max(60, (int)(getenv('AUTO_REDEPLOY_IDLE_SECONDS') !== false ? getenv('AUTO_REDEPLOY_IDLE_SECONDS') : 300));

    // Never stack a maintenance redeploy on top of any active job or agent transition.
    $busy = q1(
        "SELECT 1 FROM jobs WHERE state IN ('queued','running','rolling_back') LIMIT 1"
    );
    if ($busy) {
        return null;
    }
    $transitioning = q1(
        "SELECT 1 FROM agents WHERE state IN ('starting','stopping') LIMIT 1"
    );
    if ($transitioning) {
        return null;
    }

    $pdo = pdo();
    $ownTx = !$pdo->inTransaction();
    if ($ownTx) {
        $pdo->beginTransaction();
    }
    try {
        $candidate = q1(
            "SELECT a.* FROM agents a
             WHERE a.state = 'active'
               AND a.runtime = 'hermes'
               AND a.created_at < now() - make_interval(hours => ?)
               AND NOT EXISTS (
                   SELECT 1 FROM events e
                   WHERE e.agent_id = a.id
                     AND e.timestamp > now() - make_interval(secs => ?)
               )
               AND NOT EXISTS (
                   SELECT 1 FROM events e
                   WHERE e.agent_id = a.id
                     AND e.type = 'redeploy_requested'
                     AND e.timestamp > now() - make_interval(hours => ?)
               )
               AND NOT EXISTS (
                   SELECT 1 FROM jobs j
                   WHERE j.agent_id = a.id
                     AND j.state IN ('queued','running','rolling_back')
               )
             ORDER BY COALESCE(
                 (SELECT max(e.timestamp) FROM events e WHERE e.agent_id = a.id AND e.type = 'redeploy_requested'),
                 a.created_at
             ) ASC
             LIMIT 1
             FOR UPDATE OF a SKIP LOCKED",
            $intervalHours,
            $idleSeconds,
            $intervalHours
        );
        if (!$candidate) {
            if ($ownTx) {
                $pdo->commit();
            }
            return null;
        }
        if (enqueue($candidate, 'reconfigure') === null) {
            if ($ownTx) {
                $pdo->rollBack();
            }
            return null;
        }
        q("UPDATE agents SET enabled=true, state='starting', state_reason=NULL WHERE id=?", $candidate['id']);
        event($candidate['tenant_id'], $candidate['id'], 'redeploy_requested', 'completed', 'auto_rolling_redeploy');
        if ($ownTx) {
            $pdo->commit();
        }
        return (string)$candidate['id'];
    } catch (Throwable $e) {
        if ($ownTx && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}
