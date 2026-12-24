<?php
declare(strict_types=1);

const SCHEMA = <<<SQL
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, email text UNIQUE NOT NULL,
  password_hash text NOT NULL, role text NOT NULL DEFAULT 'owner');
CREATE TABLE IF NOT EXISTS agents (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, name text NOT NULL, job text NOT NULL,
  instructions text NOT NULL, prohibited_tasks jsonb NOT NULL DEFAULT '[]',
  channel_type text NOT NULL CHECK (channel_type IN ('telegram','whatsapp')),
  channel_account text, secret_ref text, enabled boolean NOT NULL DEFAULT true,
  state text NOT NULL CHECK (state IN ('starting','active','unhealthy','stopping','inactive','failed','delete_failed','deleted')),
  state_reason text, container_id text, last_message_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS agentfather_sessions (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, user_id uuid NOT NULL,
  messages jsonb NOT NULL DEFAULT '[]', draft_config jsonb,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','confirmed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, agent_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('create','enable','disable','delete','reconfigure')),
  state text NOT NULL CHECK (state IN ('queued','running','completed','failed','rolling_back')),
  current_step text, error text, idempotency_key text UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS events (
  id bigserial PRIMARY KEY, tenant_id uuid NOT NULL, agent_id uuid, job_id uuid,
  timestamp timestamptz NOT NULL DEFAULT now(), type text NOT NULL, channel text,
  input_summary text, state text, result text, duration_ms integer);
CREATE TABLE IF NOT EXISTS login_attempts (
  email text NOT NULL,
  ip text NOT NULL,
  failures integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email, ip)
);
CREATE TABLE IF NOT EXISTS agentfather_chats (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  title text NOT NULL DEFAULT 'Agent Father',
  hermes_session_id text NOT NULL,
  messages jsonb NOT NULL DEFAULT '[]',
  pending_question jsonb,
  active_turn_id uuid,
  active_turn_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE agentfather_chats ADD COLUMN IF NOT EXISTS pending_question jsonb;
ALTER TABLE agentfather_chats ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'web';
ALTER TABLE agentfather_chats ADD COLUMN IF NOT EXISTS external_chat_id text;
CREATE UNIQUE INDEX IF NOT EXISTS af_chats_external_unique
  ON agentfather_chats (tenant_id, user_id, channel, external_chat_id)
  WHERE external_chat_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS agentfather_channels (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('telegram','whatsapp')),
  access_mode text NOT NULL DEFAULT 'pairing',
  allowed_users jsonb NOT NULL DEFAULT '[]',
  paired_users jsonb NOT NULL DEFAULT '[]',
  pairing_token text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, channel)
);
CREATE TABLE IF NOT EXISTS agentfather_proposals (
  id uuid PRIMARY KEY,
  chat_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  agent_id uuid,
  action_type text NOT NULL CHECK (action_type IN ('create','edit','skills','features','switch','redeploy','delete','email_send')),
  title text NOT NULL,
  summary text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','rejected')),
  result_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz
);
-- Added after the brief's 5-table model: runtime choice, model choice, Telegram allowlist, skills, features.
ALTER TABLE agents ADD COLUMN IF NOT EXISTS runtime text NOT NULL DEFAULT 'openclaw' CHECK (runtime IN ('openclaw','hermes'));
ALTER TABLE agents ADD COLUMN IF NOT EXISTS model text NOT NULL DEFAULT 'claude-sonnet-4-6';
ALTER TABLE agents ADD COLUMN IF NOT EXISTS allowed_users jsonb NOT NULL DEFAULT '[]';
ALTER TABLE agents ADD COLUMN IF NOT EXISTS skills jsonb NOT NULL DEFAULT '[]';
ALTER TABLE agents ADD COLUMN IF NOT EXISTS features jsonb NOT NULL DEFAULT '{}';
-- Room of the agent in the 3D office (null: chosen from its job).
ALTER TABLE agents ADD COLUMN IF NOT EXISTS office_room text CHECK (office_room IN ('sales','marketing','operations','ai'));
-- Job lease for worker restart recovery.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz;
-- 3D office: real activity read from each runtime's transcript (never synthesized).
CREATE TABLE IF NOT EXISTS agent_activity (
  id bigserial PRIMARY KEY, tenant_id uuid NOT NULL, agent_id uuid NOT NULL,
  source_key text NOT NULL, ts timestamptz NOT NULL, kind text NOT NULL, text text,
  meta jsonb NOT NULL DEFAULT '{}', UNIQUE (agent_id, source_key));
CREATE INDEX IF NOT EXISTS agent_activity_tenant ON agent_activity (tenant_id, id);
CREATE INDEX IF NOT EXISTS agent_activity_agent_ts ON agent_activity (agent_id, ts DESC, id DESC);
CREATE TABLE IF NOT EXISTS agentfather_activity (
  id bigserial PRIMARY KEY, tenant_id uuid NOT NULL, chat_id uuid NOT NULL,
  source_key text NOT NULL UNIQUE, ts timestamptz NOT NULL, kind text NOT NULL, text text,
  meta jsonb NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS agentfather_activity_tenant ON agentfather_activity (tenant_id, id);
CREATE TABLE IF NOT EXISTS agent_activity_cursor (
  agent_id uuid PRIMARY KEY, cursor text NOT NULL DEFAULT '0', live boolean NOT NULL DEFAULT false,
  checked_at timestamptz, error text);
-- 'unhealthy': container running but its health check fails. 'delete_failed': a delete to retry.
-- Widen older databases once (the check looks for the newest state).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agents_state_check'
                 AND pg_get_constraintdef(oid) LIKE '%delete_failed%') THEN
    ALTER TABLE agents DROP CONSTRAINT IF EXISTS agents_state_check;
    ALTER TABLE agents ADD CONSTRAINT agents_state_check
      CHECK (state IN ('starting','active','unhealthy','stopping','inactive','failed','delete_failed','deleted'));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_type_check'
                 AND pg_get_constraintdef(oid) LIKE '%reconfigure%') THEN
    ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_type_check;
    ALTER TABLE jobs ADD CONSTRAINT jobs_type_check
      CHECK (type IN ('create','enable','disable','delete','reconfigure'));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agentfather_proposals_action_type_check'
                 AND pg_get_constraintdef(oid) LIKE '%email_send%') THEN
    ALTER TABLE agentfather_proposals DROP CONSTRAINT IF EXISTS agentfather_proposals_action_type_check;
    ALTER TABLE agentfather_proposals ADD CONSTRAINT agentfather_proposals_action_type_check
      CHECK (action_type IN ('create','edit','skills','features','switch','redeploy','delete','email_send'));
  END IF;
END $$;
-- Company profile per account (tenant): every agent of the company is told who it works for.
CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY, company_name text NOT NULL, company_domain text NOT NULL,
  company_description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
-- Skills library per account: which catalog skills the account offers to its agents (no row = active).
CREATE TABLE IF NOT EXISTS account_skills (
  tenant_id uuid NOT NULL, skill_id text NOT NULL, enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, skill_id));
-- Skills written by the account itself (SKILL.md instructions), offered to its agents like the catalog.
CREATE TABLE IF NOT EXISTS account_custom_skills (
  tenant_id uuid NOT NULL, id text NOT NULL, name text NOT NULL, description text NOT NULL DEFAULT '',
  instructions text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id));
-- Sign-ups per IP (abuse limit), kept for a day.
CREATE TABLE IF NOT EXISTS signup_attempts (ip text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS signup_attempts_ip ON signup_attempts (ip, at);
-- At most one in-flight job per agent: the DB enforces it, not the UI.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_job_per_agent ON jobs(agent_id)
  WHERE state IN ('queued','running','rolling_back');
-- Team roles inside a company (tenant): 'owner' = manager (sees and manages every agent of the company,
-- creates employee accounts), 'employee' = sees and manages only the agents assigned to them.
ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name text NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
-- The person an agent belongs to. Agents made before roles belong to their company's first manager.
ALTER TABLE agents ADD COLUMN IF NOT EXISTS owner_user_id uuid;
UPDATE agents a SET owner_user_id = (SELECT u.id FROM users u WHERE u.tenant_id = a.tenant_id AND u.role = 'owner'
  ORDER BY u.created_at, u.email LIMIT 1) WHERE a.owner_user_id IS NULL;
CREATE INDEX IF NOT EXISTS agents_owner ON agents (tenant_id, owner_user_id);
-- The people an agent is assigned to (one agent may belong to several employees). Managers see every
-- agent of their company anyway; employees see the agents they are a member of.
CREATE TABLE IF NOT EXISTS agent_members (
  agent_id uuid NOT NULL, user_id uuid NOT NULL, tenant_id uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (agent_id, user_id));
CREATE INDEX IF NOT EXISTS agent_members_user ON agent_members (tenant_id, user_id);
INSERT INTO agent_members (agent_id, user_id, tenant_id)
  SELECT id, owner_user_id, tenant_id FROM agents WHERE owner_user_id IS NOT NULL ON CONFLICT DO NOTHING;
-- Invitation links sent to new team members (only a hash of the token is kept; one use, 7 days).
CREATE TABLE IF NOT EXISTS invitations (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL, tenant_id uuid NOT NULL, created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE INDEX IF NOT EXISTS invitations_user ON invitations (user_id);
-- Knowledge: files agents learn from (extracted text only) and knowledge circles (agents sharing what they know).
CREATE TABLE IF NOT EXISTS knowledge_circles (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, name text NOT NULL, color text NOT NULL DEFAULT 'violet',
  pool boolean NOT NULL DEFAULT true, created_by uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS knowledge_circle_agents (
  circle_id uuid NOT NULL, agent_id uuid NOT NULL, tenant_id uuid NOT NULL, PRIMARY KEY (circle_id, agent_id));
CREATE INDEX IF NOT EXISTS knowledge_circle_agents_agent ON knowledge_circle_agents (tenant_id, agent_id);
CREATE TABLE IF NOT EXISTS knowledge_docs (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, agent_id uuid, circle_id uuid, title text NOT NULL,
  filename text NOT NULL DEFAULT '', content text NOT NULL, chars integer NOT NULL, created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), CHECK ((agent_id IS NULL) <> (circle_id IS NULL)));
CREATE INDEX IF NOT EXISTS knowledge_docs_tenant ON knowledge_docs (tenant_id);
-- Shared memory: what circle members learn in their conversations, shared live with the other members.
ALTER TABLE knowledge_circles ADD COLUMN IF NOT EXISTS memory boolean NOT NULL DEFAULT false;
-- Internal teams only: also share what people say about themselves (off: business knowledge only).
ALTER TABLE knowledge_circles ADD COLUMN IF NOT EXISTS memory_personal boolean NOT NULL DEFAULT false;
-- Live: the circle keeps learning from its members' conversations. Off: only the facts and files chosen when it was made.
ALTER TABLE knowledge_circles ADD COLUMN IF NOT EXISTS live boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS knowledge_memories (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, circle_id uuid NOT NULL, agent_id uuid, fact text NOT NULL,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE knowledge_memories ADD COLUMN IF NOT EXISTS fact_key text NOT NULL DEFAULT '';
ALTER TABLE knowledge_memories ADD COLUMN IF NOT EXISTS personal boolean NOT NULL DEFAULT false;
ALTER TABLE knowledge_memories ADD COLUMN IF NOT EXISTS hidden_from jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS knowledge_memories_circle ON knowledge_memories (circle_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_memories_circle_key
  ON knowledge_memories (circle_id, fact_key) WHERE fact_key <> '';
CREATE TABLE IF NOT EXISTS knowledge_memory_cursor (
  agent_id uuid PRIMARY KEY, last_id bigint NOT NULL DEFAULT 0, reviewed_at timestamptz, error text);
ALTER TABLE knowledge_memory_cursor ADD COLUMN IF NOT EXISTS locked_until timestamptz;
-- Durable async outbox for live shared-memory fan-out across 2, 3, or N agents (at-least-once with backoff).
CREATE TABLE IF NOT EXISTS knowledge_sync_queue (
  agent_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  synced_version bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','syncing','synced','error')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  last_synced_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS knowledge_sync_queue_due
  ON knowledge_sync_queue (next_attempt_at, updated_at)
  WHERE status IN ('pending','error','syncing');
CREATE INDEX IF NOT EXISTS knowledge_sync_queue_tenant
  ON knowledge_sync_queue (tenant_id, status);
-- Fingerprint of the knowledge an agent learned at its last deploy ('' = none): tells which agents must re-learn.
ALTER TABLE agents ADD COLUMN IF NOT EXISTS knowledge_hash text NOT NULL DEFAULT '';
-- Fine tuning: reproducible runs that extract, chunk, index, train, verify and publish a per-agent corpus.
CREATE TABLE IF NOT EXISTS fine_tune_runs (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, agent_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','queued','running','completed','failed')),
  note text NOT NULL DEFAULT '', summary jsonb, manifest jsonb, manifest_hash text NOT NULL DEFAULT '',
  error text, lease_expires_at timestamptz, created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, applied_at timestamptz);
CREATE INDEX IF NOT EXISTS fine_tune_runs_agent ON fine_tune_runs (tenant_id, agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS fine_tune_runs_status ON fine_tune_runs (status, updated_at);
CREATE TABLE IF NOT EXISTS fine_tune_docs (
  id uuid PRIMARY KEY, run_id uuid NOT NULL, tenant_id uuid NOT NULL, title text NOT NULL,
  filename text NOT NULL DEFAULT '', content text NOT NULL, chars integer NOT NULL, created_by uuid,
  content_hash text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS fine_tune_docs_run ON fine_tune_docs (run_id, created_at);
CREATE TABLE IF NOT EXISTS fine_tune_chunks (
  id bigserial PRIMARY KEY, run_id uuid NOT NULL, tenant_id uuid NOT NULL, agent_id uuid NOT NULL,
  doc_id uuid, seq integer NOT NULL, title text NOT NULL, filename text NOT NULL DEFAULT '',
  content text NOT NULL, tokens jsonb NOT NULL DEFAULT '[]', content_hash text NOT NULL DEFAULT '',
  dense_indexed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS fine_tune_chunks_run ON fine_tune_chunks (run_id, seq);
CREATE TABLE IF NOT EXISTS fine_tune_steps (
  id bigserial PRIMARY KEY, run_id uuid NOT NULL, tenant_id uuid NOT NULL, seq integer NOT NULL,
  key text NOT NULL, label text NOT NULL, status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','running','completed','failed','skipped')),
  detail text, progress integer NOT NULL DEFAULT 0, started_at timestamptz, finished_at timestamptz, duration_ms integer);
CREATE INDEX IF NOT EXISTS fine_tune_steps_run ON fine_tune_steps (run_id, seq);
CREATE TABLE IF NOT EXISTS fine_tune_checks (
  id uuid PRIMARY KEY, run_id uuid NOT NULL, tenant_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('fact','negative')),
  question text NOT NULL, expected text NOT NULL DEFAULT '', answer text NOT NULL DEFAULT '', passed boolean NOT NULL DEFAULT false,
  score integer NOT NULL DEFAULT 0, evidence jsonb NOT NULL DEFAULT '[]', live_reply text, live_passed boolean, live_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS fine_tune_checks_run ON fine_tune_checks (run_id, kind, created_at);
ALTER TABLE fine_tune_checks ADD COLUMN IF NOT EXISTS custom boolean NOT NULL DEFAULT false;
-- Fingerprint of the fine-tuning corpus the agent has active ('' = none).
ALTER TABLE agents ADD COLUMN IF NOT EXISTS fine_tune_hash text NOT NULL DEFAULT '';
-- RAG metadata: content fingerprints for deduplication and dense-index state per chunk.
ALTER TABLE fine_tune_docs ADD COLUMN IF NOT EXISTS content_hash text NOT NULL DEFAULT '';
ALTER TABLE fine_tune_chunks ADD COLUMN IF NOT EXISTS filename text NOT NULL DEFAULT '';
ALTER TABLE fine_tune_chunks ADD COLUMN IF NOT EXISTS content_hash text NOT NULL DEFAULT '';
ALTER TABLE fine_tune_chunks ADD COLUMN IF NOT EXISTS dense_indexed boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS fine_tune_chunks_hash ON fine_tune_chunks (run_id, content_hash);
SQL;

/** @internal Allows tests to inject a mock/fake PDO instance. */
function set_pdo(?PDO $custom): void
{
    pdo($custom, true);
}

/**
 * Long-running services (worker, activity, learner, trainer) call this when a database call failed:
 * the connection is dropped and a new one is opened on the next call. Without it, a database restart
 * would leave the service failing on a dead connection forever.
 */
function db_reconnect_after(Throwable $e): void
{
    if ($e instanceof PDOException) {
        pdo(null, true);
    }
}

function pdo(?PDO $override = null, bool $replace = false): PDO
{
    static $pdo = null;
    if ($replace) {
        $pdo = $override;
        if ($pdo === null) {
            return new PDO('sqlite::memory:');
        }
        return $pdo;
    }
    if ($pdo === null) {
        $u = parse_url((string)getenv('DATABASE_URL'));
        if (!is_array($u) || empty($u['host']) || empty($u['path'])) {
            throw new RuntimeException('Invalid DATABASE_URL');
        }
        $dsn = sprintf('pgsql:host=%s;port=%d;dbname=%s', $u['host'], $u['port'] ?? 5432, ltrim($u['path'], '/'));
        $pdo = new PDO($dsn, $u['user'] ?? '', $u['pass'] ?? '', [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
    }
    return $pdo;
}

/** @return array<int, array<string, mixed>> */
function q(string $sql, mixed ...$args): array
{
    $st = pdo()->prepare($sql);
    $st->execute(array_map(fn($a) => is_bool($a) ? ($a ? 'true' : 'false') : $a, $args));
    return $st->columnCount() ? $st->fetchAll() : [];
}

/** @return array<string, mixed>|null */
function q1(string $sql, mixed ...$args): ?array
{
    return q($sql, ...$args)[0] ?? null;
}

/**
 * Runs $fn inside a database transaction (rolls back on any Throwable).
 * Falls back safely if already inside a transaction (nested calls share the outer tx).
 */
function tx(callable $fn): mixed
{
    $db = pdo();
    if ($db->inTransaction()) {
        return $fn();
    }
    $db->beginTransaction();
    try {
        $res = $fn();
        $db->commit();
        return $res;
    } catch (Throwable $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
}

function uuid4(): string
{
    $b = random_bytes(16);
    $b[6] = chr(ord($b[6]) & 0x0f | 0x40);
    $b[8] = chr(ord($b[8]) & 0x3f | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}

function is_uuid(string $s): bool
{
    return (bool)preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $s);
}

function db_init(): void
{
    for ($i = 0; $i < 30; $i++) {
        try {
            pdo();
            break;
        } catch (PDOException) {
            sleep(1);
        }
    }
    $email = strtolower(getenv('OWNER_EMAIL') ?: 'owner@acme.test');
    $password = getenv('OWNER_PASSWORD');
    if (!is_string($password) || $password === '') {
        throw new RuntimeException('OWNER_PASSWORD must be configured');
    }
    // The API's PHP workers and the job worker all run this on cold start. Concurrent
    // CREATE TABLE IF NOT EXISTS can still collide in the Postgres catalog, so serialize it.
    pdo()->exec('SELECT pg_advisory_lock(' . DB_INIT_LOCK . ')');
    try {
        pdo()->exec(SCHEMA);
        if (!q1('SELECT 1 FROM users WHERE email=?', $email)) {
            q(
                "INSERT INTO users(id, tenant_id, email, password_hash, role) VALUES (?,?,?,?,'owner') ON CONFLICT DO NOTHING",
                uuid4(),
                uuid4(),
                $email,
                password_hash($password, PASSWORD_DEFAULT)
            );
        }
    } finally {
        pdo()->exec('SELECT pg_advisory_unlock(' . DB_INIT_LOCK . ')');
    }
}

/** Advisory lock key for schema initialization (arbitrary, unique to this app). */
const DB_INIT_LOCK = 7_406_221_101;

function event(
    string $tenant,
    ?string $agent,
    string $type,
    ?string $state = null,
    ?string $result = null,
    ?string $job = null,
    ?int $ms = null,
    ?string $channel = null
): void {
    q(
        'INSERT INTO events(tenant_id, agent_id, job_id, type, channel, state, result, duration_ms) VALUES (?,?,?,?,?,?,?,?)',
        $tenant,
        $agent,
        $job,
        $type,
        $channel,
        $state,
        $result,
        $ms
    );
}
