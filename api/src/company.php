<?php
declare(strict_types=1);

/*
 * Accounts, company profile and account separation.
 *
 * Anyone can create an account. Each account (tenant) describes its company once (name, field of
 * activity, what it does): every agent deployed for it receives this in its instructions (see
 * manifest() and the broker's agents_md()), and its Agent Father reads it before designing an agent.
 *
 * Accounts are kept apart: each enters its own model keys and gets its own Agent Father container
 * (the broker's "key scope"). The platform owner's account keeps the original keys and .env fallback.
 */

const COMPANY_NAME_MAX = 80;
const COMPANY_DOMAIN_MAX = 80;
const COMPANY_DESCRIPTION_MAX = 600;
const SIGNUPS_PER_IP_PER_DAY = 5;
/** Agents per account (each one is a container on this server); the owner's account has no cap. */
const DEFAULT_MAX_AGENTS_PER_ACCOUNT = 5;

/** @return array{0: ?array{name: string, domain: string, description: string}, 1: ?string} */
function validate_company(array $b): array
{
    $clean = fn($v) => trim(preg_replace('/\s+/u', ' ', is_string($v) ? $v : '') ?? '');
    $name = $clean($b['name'] ?? '');
    $domain = $clean($b['domain'] ?? '');
    $description = trim(is_string($b['description'] ?? null) ? $b['description'] : '');
    if (mb_strlen($name) < 2 || mb_strlen($name) > COMPANY_NAME_MAX) {
        return [null, 'Company name: 2 to ' . COMPANY_NAME_MAX . ' characters.'];
    }
    if (mb_strlen($domain) < 2 || mb_strlen($domain) > COMPANY_DOMAIN_MAX) {
        return [null, 'Field of activity: 2 to ' . COMPANY_DOMAIN_MAX . ' characters (e.g. "Travel agency").'];
    }
    if (mb_strlen($description) > COMPANY_DESCRIPTION_MAX) {
        return [null, 'Description: at most ' . COMPANY_DESCRIPTION_MAX . ' characters.'];
    }
    foreach ([$name, $domain, $description] as $v) {
        if (preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', $v)) {
            return [null, 'Company profile contains invalid characters.'];
        }
    }
    return [['name' => $name, 'domain' => $domain, 'description' => $description], null];
}

/** @return ?array{name: string, domain: string, description: string} */
function company_profile(string $tenantId): ?array
{
    $r = q1('SELECT company_name, company_domain, company_description FROM tenants WHERE id=?', $tenantId);
    return $r ? ['name' => $r['company_name'], 'domain' => $r['company_domain'], 'description' => $r['company_description']] : null;
}

function save_company(string $tenantId, array $c): void
{
    q(
        'INSERT INTO tenants(id, company_name, company_domain, company_description) VALUES (?,?,?,?)
         ON CONFLICT (id) DO UPDATE SET company_name=EXCLUDED.company_name, company_domain=EXCLUDED.company_domain,
           company_description=EXCLUDED.company_description, updated_at=now()',
        $tenantId,
        $c['name'],
        $c['domain'],
        $c['description']
    );
}

/**
 * Re-deploys the account's running agents so they get the new company profile (data volumes kept).
 * Agents with a change already in progress are skipped. Returns how many were queued.
 */
function apply_company_to_agents(string $tenantId): int
{
    $rows = q("SELECT * FROM agents WHERE tenant_id=? AND state IN ('active','unhealthy') AND enabled", $tenantId);
    $n = 0;
    foreach ($rows as $a) {
        if (active_job($a['id'], $tenantId) !== null) {
            continue;
        }
        if (enqueue($a, 'reconfigure') !== null) {
            event($tenantId, $a['id'], 'company_profile_applied', 'requested');
            $n++;
        }
    }
    return $n;
}

/** The account created from OWNER_EMAIL (the platform's first account). */
function owner_tenant_id(): ?string
{
    static $tenant = null; // cached once found (it never changes)
    if ($tenant === null) {
        $email = strtolower(trim((string)(getenv('OWNER_EMAIL') ?: 'owner@acme.test')));
        $tenant = q1('SELECT tenant_id FROM users WHERE email=?', $email)['tenant_id'] ?? null;
    }
    return $tenant;
}

/** Whose keys the broker uses for this account: '' for the owner's (original keys), else the account. */
function key_scope_for(string $tenantId): string
{
    return $tenantId === owner_tenant_id() ? '' : $tenantId;
}

/**
 * Query for broker calls about keys or Agent Father, for the account of this request. Fails closed:
 * a request that did not identify its account never falls back to the owner's keys.
 */
function key_scope_query(): array
{
    $scope = $GLOBALS['af_key_scope'] ?? null;
    if (!is_string($scope)) {
        throw new RuntimeException('Account scope not set for this request');
    }
    return ['scope' => $scope];
}

function max_agents_per_account(): int
{
    $v = (int)(getenv('MAX_AGENTS_PER_ACCOUNT') ?: DEFAULT_MAX_AGENTS_PER_ACCOUNT);
    return max(1, $v);
}

/** Refuses a new agent beyond the account's limit (not for the platform owner's account). */
function check_agent_quota(string $tenantId): void
{
    if (key_scope_for($tenantId) === '') {
        return;
    }
    $n = (int)(q1("SELECT count(*) AS n FROM agents WHERE tenant_id=? AND state <> 'deleted'", $tenantId)['n'] ?? 0);
    if ($n >= max_agents_per_account()) {
        api_fail(409, 'Your account has reached its limit of ' . max_agents_per_account() . ' agents. Delete one to create another.');
    }
}

/** Sign-up is open unless SIGNUP_ENABLED is set to 0/false/off. */
function signup_open(): bool
{
    return !in_array(strtolower(trim((string)getenv('SIGNUP_ENABLED'))), ['0', 'false', 'off', 'no'], true);
}

/**
 * Creates an account (a new tenant with its company profile and its owner) and returns the user row.
 * @throws HttpError on closed sign-up, wrong code, invalid input, rate limit or taken email.
 */
function signup(array $b, string $ip): array
{
    if (!signup_open()) {
        api_fail(403, 'Account creation is closed on this platform.');
    }
    $recent = (int)(q1("SELECT count(*) AS n FROM signup_attempts WHERE ip=? AND at > now() - interval '1 day'", $ip)['n'] ?? 0);
    if ($recent >= SIGNUPS_PER_IP_PER_DAY) {
        api_fail(429, 'Too many accounts created from this network today. Try again tomorrow.');
    }
    q('INSERT INTO signup_attempts(ip) VALUES (?)', $ip);
    q("DELETE FROM signup_attempts WHERE at < now() - interval '1 day'");
    $email = strtolower(trim((string)($b['email'] ?? '')));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 160) {
        api_fail(422, 'Enter a valid email address.');
    }
    $password = (string)($b['password'] ?? '');
    if (strlen($password) < 10 || strlen($password) > 200) {
        api_fail(422, 'Password: at least 10 characters.');
    }
    [$company, $err] = validate_company(is_array($b['company'] ?? null) ? $b['company'] : []);
    if ($company === null) {
        api_fail(422, $err ?? 'Describe your company.');
    }
    $pdo = pdo();
    $pdo->beginTransaction();
    try {
        if (q1('SELECT 1 FROM users WHERE email=?', $email)) {
            api_fail(409, 'An account already exists for this email. Sign in instead.');
        }
        $tenant = uuid4();
        $uid = uuid4();
        save_company($tenant, $company);
        q(
            "INSERT INTO users(id, tenant_id, email, password_hash, role) VALUES (?,?,?,?,'owner')",
            $uid,
            $tenant,
            $email,
            password_hash($password, PASSWORD_DEFAULT)
        );
        event($tenant, null, 'account_created', 'completed');
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    return ['id' => $uid, 'tenant_id' => $tenant, 'email' => $email, 'role' => 'owner'];
}
