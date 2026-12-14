<?php
declare(strict_types=1);

/*
 * Team roles inside a company (one tenant = one company).
 *  - manager  (role 'owner'): sees and manages every agent of the company, creates employee accounts,
 *    assigns agents to employees, and is the only one who changes the company profile, model keys,
 *    skills library, connectors and channels.
 *  - employee (role 'employee'): sees and manages only the agents assigned to them (they may create
 *    their own); reads the company profile and uses the company's keys through Agent Father.
 */

const ROLE_MANAGER = 'owner';
const ROLE_EMPLOYEE = 'employee';
const TEAM_MAX_MEMBERS = 50;

/** The user's role, from the session row or (for Agent Father's MCP context) from the database. */
function user_role(array $u): string
{
    static $cache = [];
    if (isset($u['role']) && is_string($u['role'])) {
        return $u['role'];
    }
    $id = (string)($u['id'] ?? '');
    return $cache[$id] ??= (string)(q1('SELECT role FROM users WHERE id=? AND tenant_id=?', $id, $u['tenant_id'] ?? '')['role'] ?? ROLE_EMPLOYEE);
}

function is_manager(array $u): bool
{
    return user_role($u) === ROLE_MANAGER;
}

function require_manager(array $u, string $what = 'do this'): void
{
    if (!is_manager($u)) {
        api_fail(403, "Only a manager of your company can $what.");
    }
}

/** Managers see the whole company; employees only the agents they are a member of. */
function agent_visible_to(array $a, array $u): bool
{
    if (($a['tenant_id'] ?? null) !== ($u['tenant_id'] ?? null)) {
        return false;
    }
    if (is_manager($u)) {
        return true;
    }
    if (isset($a['member_ids']) && is_array($a['member_ids'])) {
        return in_array($u['id'] ?? null, $a['member_ids'], true);
    }
    return q1('SELECT 1 FROM agent_members WHERE agent_id=? AND user_id=?', $a['id'] ?? '', $u['id'] ?? '') !== null;
}

/** agent id => member user ids, for the given agents of a company. */
function agent_member_ids(string $tenantId, array $agentIds): array
{
    if ($agentIds === []) {
        return [];
    }
    $out = array_fill_keys($agentIds, []);
    foreach (q('SELECT agent_id, user_id FROM agent_members WHERE tenant_id=? ORDER BY added_at', $tenantId) as $r) {
        if (isset($out[$r['agent_id']])) {
            $out[$r['agent_id']][] = $r['user_id'];
        }
    }
    return $out;
}

/** The agent row if this user may see it, otherwise "not found" (never reveals other people's agents). */
function assert_agent_access(?array $a, array $u, string $notFound = 'Agent not found'): array
{
    if ($a === null || !agent_visible_to($a, $u)) {
        api_fail(404, $notFound);
    }
    return $a;
}

/** SQL filter for agent lists: only the agents an employee is a member of; nothing for managers. */
function agent_owner_filter(array $u, string $alias = ''): array
{
    return is_manager($u)
        ? ['', []]
        : [" AND {$alias}id IN (SELECT agent_id FROM agent_members WHERE user_id=?)", [$u['id']]];
}

/** A member of this user's company, by id or email; null when there is none. */
function team_member(array $u, string $ref): ?array
{
    $ref = strtolower(trim($ref));
    if ($ref === '') {
        return null;
    }
    $sql = 'SELECT id, tenant_id, email, role, display_name FROM users WHERE tenant_id=? AND ';
    return is_uuid($ref) ? q1($sql . 'id=?', $u['tenant_id'], $ref) : q1($sql . 'email=?', $u['tenant_id'], $ref);
}

function team_member_out(array $m, array $counts = []): array
{
    return [
        'id' => $m['id'],
        'email' => $m['email'],
        'name' => (string)($m['display_name'] ?? ''),
        'role' => $m['role'] === ROLE_MANAGER ? 'manager' : 'employee',
        'agents' => (int)($counts[$m['id']] ?? 0),
        'must_change_password' => in_array($m['must_change_password'] ?? false, [true, 't', 'true', 1, '1'], true),
    ];
}

function team_list(array $u): array
{
    require_manager($u, 'see the team');
    $counts = array_column(
        q("SELECT m.user_id, count(*) AS n FROM agent_members m JOIN agents a ON a.id = m.agent_id
           WHERE m.tenant_id=? AND a.state <> 'deleted' GROUP BY m.user_id", $u['tenant_id']),
        'n',
        'user_id'
    );
    $rows = q('SELECT id, email, role, display_name, must_change_password FROM users WHERE tenant_id=? ORDER BY role, created_at, email', $u['tenant_id']);
    return ['members' => array_map(fn($m) => team_member_out($m, $counts), $rows)];
}

function team_role_in(mixed $role): string
{
    return match ($role) {
        'manager', ROLE_MANAGER => ROLE_MANAGER,
        'employee', null, '' => ROLE_EMPLOYEE,
        default => api_fail(422, 'Role: manager or employee.'),
    };
}

/** A readable one-time password (no look-alike characters), shown once to the manager. */
function team_temp_password(): string
{
    $alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
    $out = '';
    for ($i = 0; $i < 14; $i++) {
        $out .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    return substr($out, 0, 7) . '-' . substr($out, 7);
}

/** Creates an employee (or manager) account in the manager's company. Returns it with its one-time password. */
function team_create(array $u, array $b): array
{
    require_manager($u, 'create accounts');
    $email = strtolower(trim((string)($b['email'] ?? '')));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 160) {
        api_fail(422, 'Enter a valid email address.');
    }
    $name = trim(preg_replace('/\s+/', ' ', (string)($b['name'] ?? '')));
    if (mb_strlen($name) > 80) {
        api_fail(422, 'Name: up to 80 characters.');
    }
    $role = team_role_in($b['role'] ?? 'employee');
    if ((int)(q1('SELECT count(*) AS n FROM users WHERE tenant_id=?', $u['tenant_id'])['n'] ?? 0) >= TEAM_MAX_MEMBERS) {
        api_fail(409, 'Your team is full (' . TEAM_MAX_MEMBERS . ' accounts).');
    }
    if (q1('SELECT 1 FROM users WHERE email=?', $email)) {
        api_fail(409, 'An account already exists for this email.');
    }
    // With an invitation the person chooses their own password from the link; otherwise the manager
    // gets a one-time password to hand over.
    $invite = ($b['invite'] ?? true) !== false;
    $password = $invite ? bin2hex(random_bytes(24)) : team_temp_password();
    $id = uuid4();
    q(
        'INSERT INTO users(id, tenant_id, email, password_hash, role, display_name, must_change_password) VALUES (?,?,?,?,?,?,true)',
        $id,
        $u['tenant_id'],
        $email,
        password_hash($password, PASSWORD_DEFAULT),
        $role,
        $name
    );
    event($u['tenant_id'], null, 'team_member_created', 'completed', $role);
    $m = q1('SELECT id, email, role, display_name, must_change_password FROM users WHERE id=?', $id);
    if ($invite) {
        return ['member' => team_member_out($m)] + team_send_invitation($u, $m, ($b['send_email'] ?? true) !== false);
    }
    return ['member' => team_member_out($m), 'temporary_password' => $password];
}

// ---------------------------------------------------------------- invitations
const INVITE_DAYS = 7;

/** The site's public address for links in emails: PUBLIC_URL, or the address the manager is using. */
function public_base_url(): string
{
    $env = rtrim((string)getenv('PUBLIC_URL'), '/');
    if (preg_match('#^https?://[A-Za-z0-9.-]+(:\d{1,5})?$#', $env)) {
        return $env;
    }
    $host = (string)($_SERVER['HTTP_HOST'] ?? '');
    if (!preg_match('/^[A-Za-z0-9.-]+(:\d{1,5})?$/', $host)) {
        $host = 'localhost:3000';
    }
    return (is_https_request() ? 'https' : 'http') . '://' . $host;
}

/**
 * Makes a fresh invitation link for a member (older unused links stop working) and, when asked and the
 * company's email account is connected (Connect apps), emails it. The link is always returned so the
 * manager can also share it another way.
 */
function team_send_invitation(array $u, array $m, bool $sendEmail): array
{
    $token = bin2hex(random_bytes(24));
    q('DELETE FROM invitations WHERE user_id=? AND used_at IS NULL', $m['id']);
    q(
        "INSERT INTO invitations (token_hash, user_id, tenant_id, created_by, expires_at) VALUES (?,?,?,?, now() + (? * interval '1 day'))",
        hash('sha256', $token),
        $m['id'],
        $u['tenant_id'],
        $u['id'],
        INVITE_DAYS
    );
    $url = public_base_url() . '/login#invite=' . $token;
    $out = ['invite_url' => $url, 'expires_in_days' => INVITE_DAYS, 'email_sent' => false, 'email_error' => null];
    if (!$sendEmail) {
        return $out;
    }
    $companyName = company_profile($u['tenant_id'])['name'] ?? 'your company';
    $hello = trim((string)($m['display_name'] ?? '')) !== '' ? 'Hi ' . trim((string)$m['display_name']) . ',' : 'Hi,';
    $body = implode("\n", [
        $hello,
        '',
        "{$u['email']} invited you to join $companyName on Agent Factory, where your team builds and runs its AI agents.",
        '',
        'Open this link to choose your password and sign in:',
        $url,
        '',
        'The link works once and expires in ' . INVITE_DAYS . " days. Your sign-in email is {$m['email']}.",
        "If you were not expecting this invitation, you can ignore this email.",
    ]);
    try {
        broker('POST', '/connectors/email/send', [
            'to' => $m['email'],
            'subject' => "You're invited to $companyName on Agent Factory",
            'body' => $body,
        ], key_scope_query(), 30);
        $out['email_sent'] = true;
        event($u['tenant_id'], null, 'team_invitation_sent', 'completed');
    } catch (StepError $e) {
        $out['email_error'] = $e->getCode() === 409
            ? 'No email account is connected (Connect apps → Email), so the invitation was not emailed. Copy the link and send it yourself.'
            : 'The invitation email could not be sent (' . $e->getMessage() . '). Copy the link and send it yourself.';
        event($u['tenant_id'], null, 'team_invitation_sent', 'failed', $e->getMessage());
    }
    return $out;
}

/** A manager sends a new invitation link (e.g. the first one expired). */
function team_reinvite(array $u, string $memberId, bool $sendEmail): array
{
    require_manager($u, 'send invitations');
    $m = team_member($u, $memberId) ?? api_fail(404, 'Team member not found');
    if ($m['id'] === $u['id']) {
        api_fail(409, 'You are already signed in.');
    }
    return ['email' => $m['email']] + team_send_invitation($u, $m, $sendEmail);
}

/** The pending invitation for a link token, or null when it is unknown, used or expired. */
function invitation_for(string $token): ?array
{
    if (!preg_match('/^[0-9a-f]{48}$/', $token)) {
        return null;
    }
    return q1(
        'SELECT i.user_id, i.tenant_id, u.email, u.display_name FROM invitations i JOIN users u ON u.id = i.user_id
          WHERE i.token_hash=? AND i.used_at IS NULL AND i.expires_at > now()',
        hash('sha256', $token)
    );
}

/** Public: what an invitation link is for (shown on the "choose your password" page). */
function invitation_info(string $token): array
{
    $i = invitation_for($token) ?? api_fail(404, 'This invitation link is not valid any more. Ask your manager for a new one.');
    return [
        'email' => $i['email'],
        'name' => (string)$i['display_name'],
        'company' => company_profile($i['tenant_id'])['name'] ?? null,
    ];
}

/** Public: the invited person chooses their password; the link is then used up. Returns the user id. */
function invitation_accept(string $token, array $b): string
{
    $password = (string)($b['password'] ?? '');
    if (strlen($password) < 10 || strlen($password) > 200) {
        api_fail(422, 'Password: at least 10 characters.');
    }
    $pdo = pdo();
    $pdo->beginTransaction();
    try {
        $i = invitation_for($token) ?? api_fail(404, 'This invitation link is not valid any more. Ask your manager for a new one.');
        $used = q('UPDATE invitations SET used_at=now() WHERE token_hash=? AND used_at IS NULL RETURNING user_id', hash('sha256', $token));
        if ($used === []) {
            api_fail(404, 'This invitation link was already used.');
        }
        q('UPDATE users SET password_hash=?, must_change_password=false WHERE id=?', password_hash($password, PASSWORD_DEFAULT), $i['user_id']);
        q('DELETE FROM invitations WHERE user_id=? AND used_at IS NULL', $i['user_id']);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    event($i['tenant_id'], null, 'team_invitation_accepted', 'completed');
    return $i['user_id'];
}

function managers_count(string $tenantId): int
{
    return (int)(q1('SELECT count(*) AS n FROM users WHERE tenant_id=? AND role=?', $tenantId, ROLE_MANAGER)['n'] ?? 0);
}

function team_update(array $u, string $memberId, array $b): array
{
    require_manager($u, 'change roles');
    $m = team_member($u, $memberId) ?? api_fail(404, 'Team member not found');
    if (array_key_exists('role', $b)) {
        $role = team_role_in($b['role']);
        if ($m['role'] === ROLE_MANAGER && $role !== ROLE_MANAGER && managers_count($u['tenant_id']) <= 1) {
            api_fail(409, 'Your company needs at least one manager.');
        }
        q('UPDATE users SET role=? WHERE id=? AND tenant_id=?', $role, $m['id'], $u['tenant_id']);
    }
    if (array_key_exists('name', $b)) {
        $name = trim(preg_replace('/\s+/', ' ', (string)$b['name']));
        if (mb_strlen($name) > 80) {
            api_fail(422, 'Name: up to 80 characters.');
        }
        q('UPDATE users SET display_name=? WHERE id=? AND tenant_id=?', $name, $m['id'], $u['tenant_id']);
    }
    return team_list($u);
}

/** New one-time password for a member who forgot theirs. */
function team_reset_password(array $u, string $memberId): array
{
    require_manager($u, 'reset passwords');
    $m = team_member($u, $memberId) ?? api_fail(404, 'Team member not found');
    if ($m['id'] === $u['id']) {
        api_fail(409, 'Change your own password from your account menu.');
    }
    $password = team_temp_password();
    q('UPDATE users SET password_hash=?, must_change_password=true WHERE id=? AND tenant_id=?', password_hash($password, PASSWORD_DEFAULT), $m['id'], $u['tenant_id']);
    event($u['tenant_id'], null, 'team_password_reset', 'completed');
    return ['email' => $m['email'], 'temporary_password' => $password];
}

/** Removes an account; agents only they had go to the manager who removed it (they keep running). */
function team_delete(array $u, string $memberId): array
{
    require_manager($u, 'remove accounts');
    $m = team_member($u, $memberId) ?? api_fail(404, 'Team member not found');
    if ($m['id'] === $u['id']) {
        api_fail(409, 'You cannot remove your own account.');
    }
    if ($m['role'] === ROLE_MANAGER && managers_count($u['tenant_id']) <= 1) {
        api_fail(409, 'Your company needs at least one manager.');
    }
    $pdo = pdo();
    $pdo->beginTransaction();
    try {
        // Agents nobody else is assigned to are given to this manager, so no agent is left without a person.
        $moved = count(q(
            "INSERT INTO agent_members (agent_id, user_id, tenant_id)
             SELECT m.agent_id, ?, m.tenant_id FROM agent_members m
              WHERE m.tenant_id=? AND m.user_id=?
                AND NOT EXISTS (SELECT 1 FROM agent_members o WHERE o.agent_id = m.agent_id AND o.user_id <> m.user_id)
             ON CONFLICT DO NOTHING RETURNING agent_id",
            $u['id'],
            $u['tenant_id'],
            $m['id']
        ));
        q('DELETE FROM agent_members WHERE tenant_id=? AND user_id=?', $u['tenant_id'], $m['id']);
        q('UPDATE agents SET owner_user_id=? WHERE tenant_id=? AND owner_user_id=?', $u['id'], $u['tenant_id'], $m['id']);
        q('DELETE FROM invitations WHERE user_id=?', $m['id']);
        q('DELETE FROM users WHERE id=? AND tenant_id=?', $m['id'], $u['tenant_id']);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    event($u['tenant_id'], null, 'team_member_removed', 'completed', "$moved agent(s) reassigned");
    return team_list($u) + ['reassigned_agents' => $moved];
}

/**
 * Who a new agent is for: the creator by default; a manager may create it for one or more members of
 * the company (ids or emails). Employees can only create agents for themselves. Returns user ids.
 */
function resolve_agent_members(array $u, array|string|null $forMembers): array
{
    $refs = is_array($forMembers) ? $forMembers : preg_split('/[\s,;]+/', (string)$forMembers);
    $refs = array_values(array_filter(array_map(fn($r) => trim((string)$r), $refs ?: []), fn($r) => $r !== ''));
    if ($refs === []) {
        return [$u['id']];
    }
    $ids = [];
    foreach ($refs as $ref) {
        $m = team_member($u, $ref) ?? api_fail(404, "No one called '$ref' in your team.");
        if ($m['id'] !== $u['id']) {
            require_manager($u, 'create an agent for someone else');
        }
        $ids[$m['id']] = true;
    }
    return array_keys($ids);
}

/** The single-person form, kept for callers that pass one member. */
function resolve_agent_owner(array $u, ?string $forMember): string
{
    return resolve_agent_members($u, $forMember)[0];
}

function add_agent_members(string $tenantId, string $agentId, array $userIds): void
{
    foreach ($userIds as $uid) {
        q('INSERT INTO agent_members (agent_id, user_id, tenant_id) VALUES (?,?,?) ON CONFLICT DO NOTHING', $agentId, $uid, $tenantId);
    }
}

/** A manager sets the people an agent is assigned to (any number of members of the company). */
function set_agent_members(array $u, string $agentId, array $memberRefs): array
{
    require_manager($u, 'assign agents');
    $a = assert_agent_access(is_uuid($agentId) ? q1("SELECT * FROM agents WHERE id=? AND state <> 'deleted'", $agentId) : null, $u);
    if (count($memberRefs) > TEAM_MAX_MEMBERS) {
        api_fail(422, 'Too many people.');
    }
    $members = [];
    foreach ($memberRefs as $ref) {
        $m = team_member($u, (string)$ref) ?? api_fail(404, 'Team member not found');
        $members[$m['id']] = $m;
    }
    $pdo = pdo();
    $pdo->beginTransaction();
    try {
        q('DELETE FROM agent_members WHERE agent_id=? AND tenant_id=?', $a['id'], $u['tenant_id']);
        add_agent_members($u['tenant_id'], $a['id'], array_keys($members));
        // The first person stays the agent's main owner (shown first, used by older screens).
        q('UPDATE agents SET owner_user_id=? WHERE id=? AND tenant_id=?', array_key_first($members), $a['id'], $u['tenant_id']);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    event($u['tenant_id'], $a['id'], 'agent_members_set', 'completed', implode(', ', array_column($members, 'email')) ?: 'nobody');
    return ['agent_id' => $a['id'], 'members' => array_values(array_map('team_member_out', $members))];
}

function change_own_password(array $u, array $b): array
{
    $row = q1('SELECT password_hash FROM users WHERE id=?', $u['id']) ?? api_fail(404, 'Account not found');
    if (!password_verify((string)($b['current_password'] ?? ''), $row['password_hash'])) {
        api_fail(403, 'Your current password is not correct.');
    }
    $new = (string)($b['new_password'] ?? '');
    if (strlen($new) < 10 || strlen($new) > 200) {
        api_fail(422, 'New password: at least 10 characters.');
    }
    q('UPDATE users SET password_hash=?, must_change_password=false WHERE id=?', password_hash($new, PASSWORD_DEFAULT), $u['id']);
    event($u['tenant_id'], null, 'password_changed', 'completed');
    return ['changed' => true];
}
