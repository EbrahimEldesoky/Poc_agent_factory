<?php
declare(strict_types=1);

/*
 * Visual Workflow Engine for Agent Factory.
 *
 * Manages node-graph workflows containing:
 *  - Dedicated dynamic nodes for every agent in the workspace
 *  - Knowledge Endpoint hubs (fan-in / fan-out) synced to real knowledge_circles & shared-memory
 *  - Nodes for every platform feature (Company, Team, Skills, Tools, Models, Knowledge, Fine Tuning,
 *    Connectors, Triggers, Logic, Outputs, Markdown Notes, Groups)
 *  - Separation between Execution Edges (strict DAG) and Binding Edges (bidirectional sharing allowed)
 *  - Atomic graph operations shared between the REST API and Agent Father MCP tools
 *  - Dry-run, Knowledge Sync, and Live Execution engine using existing broker/knowledge/fine-tune helpers
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/team.php';
require_once __DIR__ . '/company.php';
require_once __DIR__ . '/agent_ops.php';
require_once __DIR__ . '/knowledge.php';
require_once __DIR__ . '/fine_tuning.php';
require_once __DIR__ . '/connectors.php';

const WF_MAX_NODES = 120;
const WF_MAX_EDGES = 240;
const WF_MAX_GROUPS = 30;
const WF_MAX_WORKFLOWS = 50;
const WF_MAX_NAME_LEN = 80;
const WF_MAX_DESC_LEN = 500;
const WF_MAX_BATCH = 5;
const WF_MAX_GRAPH_BYTES = 524288; // 512 KB
const WF_ALLOWED_COLORS = ['amber', 'blue', 'cyan', 'violet', 'emerald', 'rose', 'indigo', 'slate'];
const WF_ALLOWED_EDGE_STYLES = ['bezier', 'smoothstep', 'straight'];
const WF_ALLOWED_APPLY_MODES = ['direct', 'proposal'];

/** Port definitions and color coding matching the node canvas legend. */
function workflow_port_types(): array
{
    return [
        'prompt' => ['label' => 'Prompt / Text', 'color' => '#f5bf4f', 'plane' => 'execution'],
        'knowledge' => ['label' => 'Knowledge / Memory', 'color' => '#38bdf8', 'plane' => 'binding'],
        'skills' => ['label' => 'Skills / Tools', 'color' => '#4ade80', 'plane' => 'binding'],
        'model' => ['label' => 'Model Provider', 'color' => '#a78bfa', 'plane' => 'binding'],
        'handoff' => ['label' => 'Route / Handoff', 'color' => '#fb7185', 'plane' => 'execution'],
        'context' => ['label' => 'Context / Metadata', 'color' => '#94a3b8', 'plane' => 'binding'],
        'events' => ['label' => 'Events / Status', 'color' => '#64748b', 'plane' => 'execution'],
        'any' => ['label' => 'Any', 'color' => '#cbd5e1', 'plane' => 'execution'],
    ];
}

function workflow_port_compatible(string $sourceType, string $targetType): bool
{
    if ($sourceType === $targetType || $targetType === 'any' || $sourceType === 'any') {
        return true;
    }
    $matrix = [
        'prompt' => ['context', 'handoff', 'knowledge'],
        'knowledge' => ['context', 'prompt'],
        'context' => ['prompt', 'knowledge'],
        'handoff' => ['prompt', 'context'],
        'events' => ['context'],
    ];
    return in_array($targetType, $matrix[$sourceType] ?? [], true);
}

/** Whether an edge belongs to the binding plane (allowed to form bidirectional sharing loops). */
function workflow_is_binding_edge(array $edge, array $nodeById): bool
{
    $defs = workflow_node_def_map();
    $srcNode = $nodeById[(string)($edge['source'] ?? '')] ?? null;
    $tgtNode = $nodeById[(string)($edge['target'] ?? '')] ?? null;
    if (!$srcNode || !$tgtNode) {
        return false;
    }
    $srcType = (string)($srcNode['type'] ?? '');
    $tgtType = (string)($tgtNode['type'] ?? '');
    if ($srcType === 'knowledge_endpoint' || $tgtType === 'knowledge_endpoint') {
        return true;
    }
    if (in_array($srcType, ['knowledge_circle', 'knowledge_doc', 'shared_memory', 'fine_tune_corpus', 'skill_attach', 'tool_config', 'feature_config', 'model_provider', 'company_profile', 'team_assign'], true)) {
        // Explicit prompt flow into logic/trigger/output/retrieve nodes still counts as execution.
        if (in_array($tgtType, ['output_preview', 'output_dispatch', 'logic_merge', 'logic_prompt_template', 'logic_condition', 'fine_tune_retrieve'], true)) {
            return false;
        }
        return true;
    }
    $srcDef = $defs[$srcType] ?? null;
    $tgtDef = $defs[$tgtType] ?? null;
    $sp = workflow_find_port($srcDef['outputs'] ?? [], (string)($edge['source_port'] ?? ''));
    $tp = workflow_find_port($tgtDef['inputs'] ?? [], (string)($edge['target_port'] ?? ''));
    $srcKind = (string)($sp['type'] ?? 'context');
    $tgtKind = (string)($tp['type'] ?? 'context');
    if (in_array($srcKind, ['knowledge', 'skills', 'model'], true) || in_array($tgtKind, ['knowledge', 'skills', 'model'], true)) {
        return true;
    }
    if ($srcKind === 'context' && $tgtKind === 'context' && !in_array($tgtType, ['output_preview', 'output_dispatch', 'logic_merge', 'logic_prompt_template'], true)) {
        return true;
    }
    return false;
}

function workflow_find_port(array $ports, string $id): ?array
{
    foreach ($ports as $p) {
        if (($p['id'] ?? '') === $id) {
            return $p;
        }
    }
    return null;
}

/** Canonical static node definitions covering every project feature. */
function workflow_node_definitions(): array
{
    return [
        // -------------------------------- Agents
        [
            'type' => 'agent',
            'category' => 'Agents',
            'label' => 'Agent',
            'description' => 'Run one of your deployed OpenClaw or Hermes agents with prompt, knowledge, skills, and model bindings.',
            'color' => 'amber',
            'icon' => 'bot',
            'width' => 290,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'prompt', 'type' => 'prompt', 'multi' => false],
                ['id' => 'knowledge', 'label' => 'knowledge', 'type' => 'knowledge', 'multi' => true],
                ['id' => 'skills', 'label' => 'skills', 'type' => 'skills', 'multi' => true],
                ['id' => 'model', 'label' => 'model', 'type' => 'model', 'multi' => false],
                ['id' => 'context', 'label' => 'context', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'response', 'label' => 'response', 'type' => 'prompt'],
                ['id' => 'knowledge_out', 'label' => 'knowledge', 'type' => 'knowledge'],
                ['id' => 'handoff', 'label' => 'handoff', 'type' => 'handoff'],
                ['id' => 'events', 'label' => 'events', 'type' => 'events'],
            ],
            'defaults' => [
                'agent_id' => '',
                'agent_name' => '',
                'runtime' => 'openclaw',
                'model' => 'claude-sonnet-4-6',
                'prompt_template' => '{{input}}',
                'include_company' => true,
                'use_shared_memory' => true,
                'response_style' => 'balanced',
                'session_prefix' => 'wf',
                'dry_run_note' => '',
            ],
        ],
        [
            'type' => 'agent_draft',
            'category' => 'Agents',
            'label' => 'New Agent Blueprint',
            'description' => 'Design a new agent visually and ask Agent Father to propose & deploy it.',
            'color' => 'amber',
            'icon' => 'spark',
            'width' => 275,
            'inputs' => [
                ['id' => 'knowledge', 'label' => 'knowledge', 'type' => 'knowledge', 'multi' => true],
                ['id' => 'skills', 'label' => 'skills', 'type' => 'skills', 'multi' => true],
                ['id' => 'model', 'label' => 'model', 'type' => 'model', 'multi' => false],
                ['id' => 'context', 'label' => 'context', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'response', 'label' => 'blueprint', 'type' => 'prompt'],
                ['id' => 'knowledge_out', 'label' => 'knowledge', 'type' => 'knowledge'],
            ],
            'defaults' => [
                'name' => 'New Assistant',
                'job' => 'Customer support assistant',
                'runtime' => 'openclaw',
                'model' => 'claude-sonnet-4-6',
                'instructions' => 'Answer accurately using the connected company context and knowledge.',
                'prohibited_tasks' => '',
            ],
        ],
        [
            'type' => 'agent_router',
            'category' => 'Agents',
            'label' => 'Agent Router',
            'description' => 'Route incoming prompts to different agents based on keywords or intent.',
            'color' => 'amber',
            'icon' => 'branch',
            'width' => 260,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'prompt', 'type' => 'prompt', 'multi' => false],
                ['id' => 'context', 'label' => 'context', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'route_a', 'label' => 'route A', 'type' => 'handoff'],
                ['id' => 'route_b', 'label' => 'route B', 'type' => 'handoff'],
                ['id' => 'fallback', 'label' => 'fallback', 'type' => 'prompt'],
            ],
            'defaults' => [
                'rule_a' => 'price, buy, quote, sales, سعر, شراء, مبيعات',
                'rule_b' => 'bug, error, issue, help, refund, مشكلة, دعم',
            ],
        ],
        [
            'type' => 'agent_switch',
            'category' => 'Agents',
            'label' => 'Agent Lifecycle',
            'description' => 'Stage On/Off or Redeploy control step for a target agent.',
            'color' => 'amber',
            'icon' => 'power',
            'width' => 240,
            'inputs' => [
                ['id' => 'context', 'label' => 'trigger', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'events', 'label' => 'events', 'type' => 'events'],
            ],
            'defaults' => [
                'agent_id' => '',
                'action' => 'redeploy',
                'require_confirm' => true,
            ],
        ],

        // -------------------------------- Knowledge & Share Endpoints
        [
            'type' => 'knowledge_endpoint',
            'category' => 'Knowledge',
            'label' => 'Knowledge Endpoint',
            'description' => 'Central knowledge-sharing hub. Connects multiple agents, docs, and fine-tune corpora into a real Knowledge Circle with live shared memory.',
            'color' => 'cyan',
            'icon' => 'hub',
            'width' => 300,
            'inputs' => [
                ['id' => 'sources', 'label' => 'sources', 'type' => 'knowledge', 'multi' => true],
                ['id' => 'context', 'label' => 'context', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'shared_knowledge', 'label' => 'shared knowledge', 'type' => 'knowledge'],
                ['id' => 'events', 'label' => 'sync status', 'type' => 'events'],
            ],
            'defaults' => [
                'endpoint_name' => 'Shared Knowledge Hub',
                'circle_id' => '',
                'circle_color' => 'violet',
                'pool' => true,
                'memory' => true,
                'memory_personal' => false,
                'sync_mode' => 'live_memory', // live_memory | full_redeploy
                'last_synced_at' => '',
                'member_count' => 0,
            ],
        ],
        [
            'type' => 'knowledge_circle',
            'category' => 'Knowledge',
            'label' => 'Knowledge Circle',
            'description' => 'Attach an existing Knowledge Circle from the Knowledge page.',
            'color' => 'cyan',
            'icon' => 'circles',
            'width' => 255,
            'inputs' => [
                ['id' => 'context', 'label' => 'context', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'knowledge', 'label' => 'knowledge', 'type' => 'knowledge'],
                ['id' => 'events', 'label' => 'events', 'type' => 'events'],
            ],
            'defaults' => ['circle_id' => '', 'circle_name' => ''],
        ],
        [
            'type' => 'knowledge_doc',
            'category' => 'Knowledge',
            'label' => 'Knowledge Document',
            'description' => 'Feed an uploaded Knowledge document or inline reference note into agents or a Knowledge Endpoint.',
            'color' => 'cyan',
            'icon' => 'doc',
            'width' => 260,
            'inputs' => [],
            'outputs' => [
                ['id' => 'knowledge', 'label' => 'knowledge', 'type' => 'knowledge'],
            ],
            'defaults' => ['doc_id' => '', 'title' => 'Reference note', 'inline_text' => '', 'chars' => 0],
        ],
        [
            'type' => 'shared_memory',
            'category' => 'Knowledge',
            'label' => 'Shared Memory Fact',
            'description' => 'Inject or broadcast a live business fact into a Knowledge Circle without restarting agents.',
            'color' => 'cyan',
            'icon' => 'brain',
            'width' => 265,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'fact', 'type' => 'prompt', 'multi' => false],
                ['id' => 'knowledge', 'label' => 'circle', 'type' => 'knowledge', 'multi' => false],
            ],
            'outputs' => [
                ['id' => 'knowledge', 'label' => 'memory', 'type' => 'knowledge'],
                ['id' => 'events', 'label' => 'events', 'type' => 'events'],
            ],
            'defaults' => ['circle_id' => '', 'fact' => '', 'write_live' => false],
        ],

        // -------------------------------- Triggers & Outputs
        [
            'type' => 'trigger_manual',
            'category' => 'Triggers & I/O',
            'label' => 'Prompt Input',
            'description' => 'Starting prompt payload passed into your workflow when you click Run.',
            'color' => 'slate',
            'icon' => 'play',
            'width' => 265,
            'inputs' => [],
            'outputs' => [
                ['id' => 'prompt', 'label' => 'prompt', 'type' => 'prompt'],
                ['id' => 'context', 'label' => 'meta', 'type' => 'context'],
            ],
            'defaults' => [
                'text' => 'Summarize our services and propose the best next step for a new customer.',
                'language' => 'auto',
            ],
        ],
        [
            'type' => 'trigger_telegram',
            'category' => 'Triggers & I/O',
            'label' => 'Telegram Trigger',
            'description' => 'Incoming Telegram bot channel entry point (supports open or allowlist policy).',
            'color' => 'slate',
            'icon' => 'send',
            'width' => 250,
            'inputs' => [],
            'outputs' => [
                ['id' => 'prompt', 'label' => 'message', 'type' => 'prompt'],
                ['id' => 'context', 'label' => 'sender', 'type' => 'context'],
            ],
            'defaults' => ['agent_id' => '', 'access_policy' => 'open', 'sample_message' => 'Hello, I need help with my order.'],
        ],
        [
            'type' => 'trigger_whatsapp',
            'category' => 'Triggers & I/O',
            'label' => 'WhatsApp Trigger',
            'description' => 'Incoming message routed via the shared WhatsApp number (#code or @AgentName).',
            'color' => 'slate',
            'icon' => 'chat',
            'width' => 250,
            'inputs' => [],
            'outputs' => [
                ['id' => 'prompt', 'label' => 'message', 'type' => 'prompt'],
                ['id' => 'context', 'label' => 'sender', 'type' => 'context'],
            ],
            'defaults' => ['agent_id' => '', 'route_code' => '', 'sample_message' => 'Hi! Can you share pricing?'],
        ],
        [
            'type' => 'output_preview',
            'category' => 'Triggers & I/O',
            'label' => 'Output Preview',
            'description' => 'Rich live preview panel displaying Markdown/JSON output with copy and download controls.',
            'color' => 'slate',
            'icon' => 'eye',
            'width' => 300,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'content', 'type' => 'prompt', 'multi' => true],
                ['id' => 'knowledge', 'label' => 'sources', 'type' => 'knowledge', 'multi' => true],
                ['id' => 'context', 'label' => 'meta', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [],
            'defaults' => ['format' => 'markdown', 'filename_prefix' => 'workflow/output', 'last_output' => ''],
        ],
        [
            'type' => 'output_dispatch',
            'category' => 'Triggers & I/O',
            'label' => 'Channel Dispatch',
            'description' => 'Prepare final output delivery note for Telegram, WhatsApp, or Email.',
            'color' => 'slate',
            'icon' => 'share',
            'width' => 245,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'message', 'type' => 'prompt', 'multi' => false],
                ['id' => 'context', 'label' => 'meta', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'events', 'label' => 'events', 'type' => 'events'],
            ],
            'defaults' => ['target_channel' => 'preview', 'require_confirm' => true],
        ],

        // -------------------------------- Skills & Tools
        [
            'type' => 'skill_attach',
            'category' => 'Skills & Tools',
            'label' => 'Skill (SKILL.md)',
            'description' => 'Attach a curated or custom SKILL.md playbook from your Skills library.',
            'color' => 'emerald',
            'icon' => 'grid',
            'width' => 245,
            'inputs' => [],
            'outputs' => [
                ['id' => 'skills', 'label' => 'skill', 'type' => 'skills'],
            ],
            'defaults' => ['skill_id' => 'faq-knowledge-base', 'skill_name' => 'Structured FAQ Answering', 'enabled' => true],
        ],
        [
            'type' => 'tool_config',
            'category' => 'Skills & Tools',
            'label' => 'Runtime Tool',
            'description' => 'Bind a built-in OpenClaw/Hermes tool (web search, memory, browser, code, files, media, voice, scheduled tasks).',
            'color' => 'emerald',
            'icon' => 'wrench',
            'width' => 245,
            'inputs' => [],
            'outputs' => [
                ['id' => 'skills', 'label' => 'tool', 'type' => 'skills'],
            ],
            'defaults' => ['tool_id' => 'web-search', 'feature' => 'web_search', 'enabled' => true],
        ],
        [
            'type' => 'feature_config',
            'category' => 'Skills & Tools',
            'label' => 'Agent Behavior',
            'description' => 'Configure reasoning, auto-escalation, response style, and custom greeting.',
            'color' => 'emerald',
            'icon' => 'sliders',
            'width' => 255,
            'inputs' => [],
            'outputs' => [
                ['id' => 'skills', 'label' => 'features', 'type' => 'skills'],
            ],
            'defaults' => ['reasoning' => true, 'auto_escalate' => true, 'response_style' => 'balanced', 'welcome_message' => ''],
        ],

        // -------------------------------- Models
        [
            'type' => 'model_provider',
            'category' => 'Models',
            'label' => 'Model Provider',
            'description' => 'Select a connected LLM provider and model to supply or override downstream agents.',
            'color' => 'violet',
            'icon' => 'spark',
            'width' => 250,
            'inputs' => [],
            'outputs' => [
                ['id' => 'model', 'label' => 'model', 'type' => 'model'],
            ],
            'defaults' => ['model' => 'claude-sonnet-4-6', 'provider' => 'anthropic'],
        ],

        // -------------------------------- Fine Tuning
        [
            'type' => 'fine_tune_corpus',
            'category' => 'Fine Tuning',
            'label' => 'Fine-Tune Corpus',
            'description' => 'Attach a trained Fine Tuning run corpus (docs + chunks + manifest) to an agent or Knowledge Endpoint.',
            'color' => 'indigo',
            'icon' => 'layers',
            'width' => 260,
            'inputs' => [],
            'outputs' => [
                ['id' => 'knowledge', 'label' => 'corpus', 'type' => 'knowledge'],
                ['id' => 'context', 'label' => 'stats', 'type' => 'context'],
            ],
            'defaults' => ['run_id' => '', 'agent_id' => '', 'label' => ''],
        ],
        [
            'type' => 'fine_tune_retrieve',
            'category' => 'Fine Tuning',
            'label' => 'RAG Retrieve',
            'description' => 'Query a Fine Tuning run corpus using real BM25 retrieval and pass grounded evidence forward.',
            'color' => 'indigo',
            'icon' => 'search',
            'width' => 265,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'query', 'type' => 'prompt', 'multi' => false],
                ['id' => 'knowledge', 'label' => 'corpus', 'type' => 'knowledge', 'multi' => false],
            ],
            'outputs' => [
                ['id' => 'knowledge', 'label' => 'evidence', 'type' => 'knowledge'],
                ['id' => 'context', 'label' => 'matches', 'type' => 'context'],
            ],
            'defaults' => ['run_id' => '', 'top_k' => 4, 'query_override' => ''],
        ],
        [
            'type' => 'fine_tune_train',
            'category' => 'Fine Tuning',
            'label' => 'Fine-Tune Pipeline',
            'description' => 'Kick off or verify a per-agent Fine Tuning run from the workflow.',
            'color' => 'indigo',
            'icon' => 'sliders',
            'width' => 245,
            'inputs' => [
                ['id' => 'knowledge', 'label' => 'sources', 'type' => 'knowledge', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'knowledge', 'label' => 'corpus', 'type' => 'knowledge'],
                ['id' => 'events', 'label' => 'events', 'type' => 'events'],
            ],
            'defaults' => ['agent_id' => '', 'run_id' => '', 'action' => 'inspect'],
        ],

        // -------------------------------- Connectors
        [
            'type' => 'conn_github',
            'category' => 'Connectors',
            'label' => 'GitHub Connector',
            'description' => 'Call connected GitHub repos, issues, or read files right inside the flow.',
            'color' => 'rose',
            'icon' => 'code',
            'width' => 260,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'input', 'type' => 'prompt', 'multi' => false],
                ['id' => 'context', 'label' => 'context', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'context', 'label' => 'result', 'type' => 'context'],
                ['id' => 'events', 'label' => 'events', 'type' => 'events'],
            ],
            'defaults' => ['action' => 'list_repos', 'repo' => '', 'path' => '', 'title' => '', 'limit' => 10, 'require_confirm' => true],
        ],
        [
            'type' => 'conn_email',
            'category' => 'Connectors',
            'label' => 'Email (SMTP/IMAP)',
            'description' => 'Read recent inbox headers or stage an approved outbound email.',
            'color' => 'rose',
            'icon' => 'mail',
            'width' => 260,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'body', 'type' => 'prompt', 'multi' => false],
                ['id' => 'context', 'label' => 'context', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'context', 'label' => 'messages', 'type' => 'context'],
                ['id' => 'events', 'label' => 'events', 'type' => 'events'],
            ],
            'defaults' => ['action' => 'list_recent', 'to' => '', 'subject' => '', 'limit' => 5, 'require_confirm' => true],
        ],
        [
            'type' => 'conn_browser',
            'category' => 'Connectors',
            'label' => 'Browser / Web Fetch',
            'description' => 'Checks My Browser & web_pages availability for connected Hermes/OpenClaw agents.',
            'color' => 'rose',
            'icon' => 'globe',
            'width' => 240,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'url / task', 'type' => 'prompt', 'multi' => false],
            ],
            'outputs' => [
                ['id' => 'context', 'label' => 'context', 'type' => 'context'],
            ],
            'defaults' => ['url' => '', 'mode' => 'web_pages'],
        ],

        // -------------------------------- Company & Team
        [
            'type' => 'company_profile',
            'category' => 'Company & Team',
            'label' => 'Company Profile',
            'description' => 'Injects your live company name, domain, and description so every downstream node stays on-brand.',
            'color' => 'blue',
            'icon' => 'building',
            'width' => 245,
            'inputs' => [],
            'outputs' => [
                ['id' => 'context', 'label' => 'company', 'type' => 'context'],
                ['id' => 'knowledge', 'label' => 'brand facts', 'type' => 'knowledge'],
            ],
            'defaults' => ['include_description' => true],
        ],
        [
            'type' => 'team_assign',
            'category' => 'Company & Team',
            'label' => 'Team Scope',
            'description' => 'Tag which company team members own or collaborate on this workflow branch.',
            'color' => 'blue',
            'icon' => 'users',
            'width' => 240,
            'inputs' => [],
            'outputs' => [
                ['id' => 'context', 'label' => 'members', 'type' => 'context'],
            ],
            'defaults' => ['member_ids' => [], 'role_note' => ''],
        ],

        // -------------------------------- Logic & Notes
        [
            'type' => 'logic_prompt_template',
            'category' => 'Logic & Notes',
            'label' => 'Prompt Template',
            'description' => 'Combine {{input}}, {{knowledge}}, {{context}}, and {{company}} placeholders cleanly.',
            'color' => 'slate',
            'icon' => 'template',
            'width' => 280,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'input', 'type' => 'prompt', 'multi' => false],
                ['id' => 'knowledge', 'label' => 'knowledge', 'type' => 'knowledge', 'multi' => true],
                ['id' => 'context', 'label' => 'context', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'prompt', 'label' => 'prompt', 'type' => 'prompt'],
            ],
            'defaults' => [
                'template' => "Context:\n{{context}}\n\nKnowledge:\n{{knowledge}}\n\nTask:\n{{input}}",
            ],
        ],
        [
            'type' => 'logic_condition',
            'category' => 'Logic & Notes',
            'label' => 'Condition (If / Else)',
            'description' => 'Safe rule branching (contains, not_contains, equals, starts_with, not_empty, is_empty).',
            'color' => 'slate',
            'icon' => 'branch',
            'width' => 255,
            'inputs' => [
                ['id' => 'prompt', 'label' => 'value', 'type' => 'prompt', 'multi' => false],
                ['id' => 'context', 'label' => 'context', 'type' => 'context', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'true', 'label' => 'true', 'type' => 'handoff'],
                ['id' => 'false', 'label' => 'false', 'type' => 'handoff'],
            ],
            'defaults' => ['operator' => 'contains', 'value' => 'urgent', 'case_sensitive' => false],
        ],
        [
            'type' => 'logic_merge',
            'category' => 'Logic & Notes',
            'label' => 'Merge Outputs',
            'description' => 'Combine multiple upstream text/knowledge streams into one clean prompt.',
            'color' => 'slate',
            'icon' => 'merge',
            'width' => 235,
            'inputs' => [
                ['id' => 'inputs', 'label' => 'inputs', 'type' => 'any', 'multi' => true],
            ],
            'outputs' => [
                ['id' => 'prompt', 'label' => 'merged', 'type' => 'prompt'],
            ],
            'defaults' => ['separator' => "\n\n---\n\n"],
        ],
        [
            'type' => 'markdown_note',
            'category' => 'Logic & Notes',
            'label' => 'Markdown Note',
            'description' => 'Sticky documentation card rendered as clean Markdown directly on the canvas.',
            'color' => 'slate',
            'icon' => 'note',
            'width' => 280,
            'inputs' => [],
            'outputs' => [],
            'defaults' => [
                'markdown' => "## Workflow Guide\nDescribe how this flow works, input tips, or handoff rules.\n\n- Double-click to edit\n- Connect agents via **Knowledge Endpoint** to share knowledge",
            ],
        ],
    ];
}

function workflow_node_def_map(): array
{
    static $map = null;
    if ($map === null) {
        $map = [];
        foreach (workflow_node_definitions() as $def) {
            $map[$def['type']] = $def;
        }
    }
    return $map;
}

/** Starter templates dynamically hydrated with the user's real agents and connected models. */
function workflow_templates(array $agents = [], array $enabledProviders = []): array
{
    $defaultModel = '';
    foreach (AF_MODELS as $mid) {
        $prov = AF_MODEL_PROVIDER[$mid] ?? '';
        if (in_array($prov, $enabledProviders, true)) {
            $defaultModel = $mid;
            break;
        }
    }
    $a1 = $agents[0] ?? null;
    $a2 = $agents[1] ?? null;
    $a1Id = (string)($a1['id'] ?? '');
    $a1Name = (string)($a1['name'] ?? '');
    $a1Title = $a1Name !== '' ? $a1Name : 'Agent';
    $a1Model = (string)($a1['model'] ?? $defaultModel);
    $a1Runtime = (string)($a1['runtime'] ?? 'openclaw');
    $a2Id = (string)($a2['id'] ?? '');
    $a2Name = (string)($a2['name'] ?? '');
    $a2Title = $a2Name !== '' ? $a2Name : 'Agent 2';
    $a2Model = (string)($a2['model'] ?? $defaultModel);
    $a2Runtime = (string)($a2['runtime'] ?? 'openclaw');

    return [
        [
            'id' => 'shared-knowledge-hub',
            'name' => 'Shared Knowledge Endpoint',
            'description' => 'Two agents collaborating through a live Knowledge Endpoint (Knowledge Circle + Shared Memory) with Company context and Output Preview.',
            'category' => 'Multi-Agent',
            'graph' => [
                'nodes' => [
                    ['id' => 'n_note', 'type' => 'markdown_note', 'title' => 'How Knowledge Sharing Works', 'x' => 60, 'y' => 60, 'width' => 270, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['markdown' => "## Shared Knowledge Hub\nConnect agents, docs, or fine-tune corpora into **Knowledge Endpoint**.\n\n- Click **Sync Endpoint** to update the real Knowledge Circle\n- **Pool files** shares docs across members\n- **Live Memory** shares learned facts automatically"]],
                    ['id' => 'n_in', 'type' => 'trigger_manual', 'title' => 'Prompt Input', 'x' => 60, 'y' => 300, 'width' => 265, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['text' => 'A customer asks about pricing and escalation options.', 'language' => 'auto']],
                    ['id' => 'n_co', 'type' => 'company_profile', 'title' => 'Company Profile', 'x' => 60, 'y' => 500, 'width' => 245, 'color' => 'blue', 'bypassed' => false, 'collapsed' => false, 'config' => ['include_description' => true]],
                    ['id' => 'n_a1', 'type' => 'agent', 'title' => $a1Title, 'x' => 410, 'y' => 220, 'width' => 290, 'color' => 'amber', 'bypassed' => false, 'collapsed' => false, 'config' => ['agent_id' => $a1Id, 'agent_name' => $a1Name, 'runtime' => $a1Runtime, 'model' => $a1Model, 'prompt_template' => '{{input}}', 'include_company' => true, 'use_shared_memory' => true, 'response_style' => 'balanced', 'session_prefix' => 'wf']],
                    ['id' => 'n_ke', 'type' => 'knowledge_endpoint', 'title' => 'Knowledge Endpoint', 'x' => 780, 'y' => 420, 'width' => 300, 'color' => 'cyan', 'bypassed' => false, 'collapsed' => false, 'config' => ['endpoint_name' => 'Shared Ops Hub', 'circle_id' => '', 'circle_color' => 'violet', 'pool' => true, 'memory' => true, 'memory_personal' => false, 'sync_mode' => 'live_memory']],
                    ['id' => 'n_a2', 'type' => 'agent', 'title' => $a2Title, 'x' => 780, 'y' => 110, 'width' => 290, 'color' => 'amber', 'bypassed' => false, 'collapsed' => false, 'config' => ['agent_id' => $a2Id, 'agent_name' => $a2Name, 'runtime' => $a2Runtime, 'model' => $a2Model, 'prompt_template' => "Refine and verify the response below:\n{{input}}", 'include_company' => true, 'use_shared_memory' => true, 'response_style' => 'balanced', 'session_prefix' => 'wf']],
                    ['id' => 'n_out', 'type' => 'output_preview', 'title' => 'Output Preview', 'x' => 1160, 'y' => 180, 'width' => 300, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['format' => 'markdown', 'filename_prefix' => 'workflow/shared-hub', 'last_output' => '']],
                ],
                'edges' => [
                    ['id' => 'e1', 'source' => 'n_in', 'source_port' => 'prompt', 'target' => 'n_a1', 'target_port' => 'prompt'],
                    ['id' => 'e2', 'source' => 'n_co', 'source_port' => 'context', 'target' => 'n_a1', 'target_port' => 'context'],
                    ['id' => 'e3', 'source' => 'n_a1', 'source_port' => 'response', 'target' => 'n_a2', 'target_port' => 'prompt'],
                    ['id' => 'e4', 'source' => 'n_a1', 'source_port' => 'knowledge_out', 'target' => 'n_ke', 'target_port' => 'sources'],
                    ['id' => 'e5', 'source' => 'n_a2', 'source_port' => 'knowledge_out', 'target' => 'n_ke', 'target_port' => 'sources'],
                    ['id' => 'e6', 'source' => 'n_ke', 'source_port' => 'shared_knowledge', 'target' => 'n_a1', 'target_port' => 'knowledge'],
                    ['id' => 'e7', 'source' => 'n_ke', 'source_port' => 'shared_knowledge', 'target' => 'n_a2', 'target_port' => 'knowledge'],
                    ['id' => 'e8', 'source' => 'n_a2', 'source_port' => 'response', 'target' => 'n_out', 'target_port' => 'prompt'],
                ],
                'groups' => [
                    ['id' => 'g_agents', 'title' => 'Agent Collaboration Group', 'color' => 'blue', 'x' => 380, 'y' => 60, 'width' => 730, 'height' => 620, 'bypassed' => false],
                ],
                'viewport' => ['x' => 40, 'y' => 20, 'zoom' => 0.85],
                'settings' => ['edge_style' => 'bezier', 'snap_to_grid' => true, 'apply_mode' => 'direct'],
            ],
        ],
        [
            'id' => 'lead-triage-condition',
            'name' => 'Lead Triage & Escalation',
            'description' => 'Qualify incoming prompts, branch on urgent keywords via Condition, and route cleanly to Email or Preview.',
            'category' => 'Routing',
            'graph' => [
                'nodes' => [
                    ['id' => 'n_in', 'type' => 'trigger_whatsapp', 'title' => 'WhatsApp Trigger', 'x' => 80, 'y' => 180, 'width' => 250, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['agent_id' => $a1Id, 'access_policy' => 'open', 'sample_message' => 'URGENT: Need a quote for 20 seats this week.']],
                    ['id' => 'n_a1', 'type' => 'agent', 'title' => $a1Title, 'x' => 410, 'y' => 160, 'width' => 290, 'color' => 'amber', 'bypassed' => false, 'collapsed' => false, 'config' => ['agent_id' => $a1Id, 'agent_name' => $a1Name, 'runtime' => $a1Runtime, 'model' => $a1Model, 'prompt_template' => '{{input}}', 'include_company' => true, 'use_shared_memory' => true, 'response_style' => 'concise', 'session_prefix' => 'triage']],
                    ['id' => 'n_cond', 'type' => 'logic_condition', 'title' => 'Is Urgent?', 'x' => 780, 'y' => 180, 'width' => 255, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['operator' => 'contains', 'value' => 'urgent', 'case_sensitive' => false]],
                    ['id' => 'n_mail', 'type' => 'conn_email', 'title' => 'Escalation Email', 'x' => 1120, 'y' => 90, 'width' => 260, 'color' => 'rose', 'bypassed' => false, 'collapsed' => false, 'config' => ['action' => 'list_recent', 'to' => '', 'subject' => 'Urgent lead alert', 'limit' => 5, 'require_confirm' => true]],
                    ['id' => 'n_out', 'type' => 'output_preview', 'title' => 'Reply Preview', 'x' => 1120, 'y' => 300, 'width' => 300, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['format' => 'markdown', 'filename_prefix' => 'workflow/triage', 'last_output' => '']],
                ],
                'edges' => [
                    ['id' => 'e1', 'source' => 'n_in', 'source_port' => 'prompt', 'target' => 'n_a1', 'target_port' => 'prompt'],
                    ['id' => 'e2', 'source' => 'n_a1', 'source_port' => 'response', 'target' => 'n_cond', 'target_port' => 'prompt'],
                    ['id' => 'e3', 'source' => 'n_cond', 'source_port' => 'true', 'target' => 'n_mail', 'target_port' => 'prompt'],
                    ['id' => 'e4', 'source' => 'n_cond', 'source_port' => 'false', 'target' => 'n_out', 'target_port' => 'prompt'],
                ],
                'groups' => [],
                'viewport' => ['x' => 40, 'y' => 60, 'zoom' => 0.85],
                'settings' => ['edge_style' => 'bezier', 'snap_to_grid' => true, 'apply_mode' => 'direct'],
            ],
        ],
        [
            'id' => 'rag-fine-tune-pipeline',
            'name' => 'RAG Retrieve & Grounded Answer',
            'description' => 'Ground answers using a Fine-Tune Corpus and BM25 RAG Retrieve node before invoking an Agent.',
            'category' => 'Fine Tuning',
            'graph' => [
                'nodes' => [
                    ['id' => 'n_in', 'type' => 'trigger_manual', 'title' => 'User Question', 'x' => 80, 'y' => 120, 'width' => 265, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['text' => 'What is our refund policy and response time?', 'language' => 'auto']],
                    ['id' => 'n_corpus', 'type' => 'fine_tune_corpus', 'title' => 'Fine-Tune Corpus', 'x' => 80, 'y' => 330, 'width' => 260, 'color' => 'indigo', 'bypassed' => false, 'collapsed' => false, 'config' => ['run_id' => '', 'agent_id' => $a1Id, 'label' => 'Latest corpus']],
                    ['id' => 'n_ret', 'type' => 'fine_tune_retrieve', 'title' => 'RAG Retrieve', 'x' => 420, 'y' => 210, 'width' => 265, 'color' => 'indigo', 'bypassed' => false, 'collapsed' => false, 'config' => ['run_id' => '', 'top_k' => 4, 'query_override' => '']],
                    ['id' => 'n_tpl', 'type' => 'logic_prompt_template', 'title' => 'Grounded Prompt', 'x' => 760, 'y' => 170, 'width' => 280, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['template' => "Answer strictly from the evidence below.\n\nEvidence:\n{{knowledge}}\n\nQuestion:\n{{input}}"]],
                    ['id' => 'n_a1', 'type' => 'agent', 'title' => $a1Title, 'x' => 1110, 'y' => 150, 'width' => 290, 'color' => 'amber', 'bypassed' => false, 'collapsed' => false, 'config' => ['agent_id' => $a1Id, 'agent_name' => $a1Name, 'runtime' => $a1Runtime, 'model' => $a1Model, 'prompt_template' => '{{input}}', 'include_company' => true, 'use_shared_memory' => true, 'response_style' => 'detailed', 'session_prefix' => 'rag']],
                    ['id' => 'n_out', 'type' => 'output_preview', 'title' => 'Grounded Output', 'x' => 1470, 'y' => 170, 'width' => 300, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['format' => 'markdown', 'filename_prefix' => 'workflow/rag', 'last_output' => '']],
                ],
                'edges' => [
                    ['id' => 'e1', 'source' => 'n_in', 'source_port' => 'prompt', 'target' => 'n_ret', 'target_port' => 'prompt'],
                    ['id' => 'e2', 'source' => 'n_corpus', 'source_port' => 'knowledge', 'target' => 'n_ret', 'target_port' => 'knowledge'],
                    ['id' => 'e3', 'source' => 'n_in', 'source_port' => 'prompt', 'target' => 'n_tpl', 'target_port' => 'prompt'],
                    ['id' => 'e4', 'source' => 'n_ret', 'source_port' => 'knowledge', 'target' => 'n_tpl', 'target_port' => 'knowledge'],
                    ['id' => 'e5', 'source' => 'n_tpl', 'source_port' => 'prompt', 'target' => 'n_a1', 'target_port' => 'prompt'],
                    ['id' => 'e6', 'source' => 'n_a1', 'source_port' => 'response', 'target' => 'n_out', 'target_port' => 'prompt'],
                ],
                'groups' => [],
                'viewport' => ['x' => 20, 'y' => 50, 'zoom' => 0.78],
                'settings' => ['edge_style' => 'bezier', 'snap_to_grid' => true, 'apply_mode' => 'direct'],
            ],
        ],
        [
            'id' => 'skills-and-model-studio',
            'name' => 'Skills, Tools & Model Override',
            'description' => 'Configure an agent visually with SKILL.md, Runtime Tool, Agent Behavior, and Model Provider nodes.',
            'category' => 'Design',
            'graph' => [
                'nodes' => [
                    ['id' => 'n_sk', 'type' => 'skill_attach', 'title' => 'FAQ Skill', 'x' => 80, 'y' => 80, 'width' => 245, 'color' => 'emerald', 'bypassed' => false, 'collapsed' => false, 'config' => ['skill_id' => 'faq-knowledge-base', 'skill_name' => 'Structured FAQ Answering', 'enabled' => true]],
                    ['id' => 'n_tool', 'type' => 'tool_config', 'title' => 'Web Search Tool', 'x' => 80, 'y' => 250, 'width' => 245, 'color' => 'emerald', 'bypassed' => false, 'collapsed' => false, 'config' => ['tool_id' => 'web-search', 'feature' => 'web_search', 'enabled' => true]],
                    ['id' => 'n_feat', 'type' => 'feature_config', 'title' => 'Reasoning & Escalation', 'x' => 80, 'y' => 420, 'width' => 255, 'color' => 'emerald', 'bypassed' => false, 'collapsed' => false, 'config' => ['reasoning' => true, 'auto_escalate' => true, 'response_style' => 'balanced', 'welcome_message' => '']],
                    ['id' => 'n_mod', 'type' => 'model_provider', 'title' => 'Model Provider', 'x' => 420, 'y' => 400, 'width' => 250, 'color' => 'violet', 'bypassed' => false, 'collapsed' => false, 'config' => ['model' => $a1Model, 'provider' => AF_MODEL_PROVIDER[$a1Model] ?? 'anthropic']],
                    ['id' => 'n_a1', 'type' => 'agent', 'title' => $a1Title, 'x' => 450, 'y' => 110, 'width' => 290, 'color' => 'amber', 'bypassed' => false, 'collapsed' => false, 'config' => ['agent_id' => $a1Id, 'agent_name' => $a1Name, 'runtime' => $a1Runtime, 'model' => $a1Model, 'prompt_template' => '{{input}}', 'include_company' => true, 'use_shared_memory' => true, 'response_style' => 'balanced', 'session_prefix' => 'studio']],
                    ['id' => 'n_out', 'type' => 'output_preview', 'title' => 'Output Preview', 'x' => 830, 'y' => 140, 'width' => 300, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['format' => 'markdown', 'filename_prefix' => 'workflow/studio', 'last_output' => '']],
                ],
                'edges' => [
                    ['id' => 'e1', 'source' => 'n_sk', 'source_port' => 'skills', 'target' => 'n_a1', 'target_port' => 'skills'],
                    ['id' => 'e2', 'source' => 'n_tool', 'source_port' => 'skills', 'target' => 'n_a1', 'target_port' => 'skills'],
                    ['id' => 'e3', 'source' => 'n_feat', 'source_port' => 'skills', 'target' => 'n_a1', 'target_port' => 'skills'],
                    ['id' => 'e4', 'source' => 'n_mod', 'source_port' => 'model', 'target' => 'n_a1', 'target_port' => 'model'],
                    ['id' => 'e5', 'source' => 'n_a1', 'source_port' => 'response', 'target' => 'n_out', 'target_port' => 'prompt'],
                ],
                'groups' => [
                    ['id' => 'g_cap', 'title' => 'Capabilities Stack (Ctrl+B to toggle)', 'color' => 'emerald', 'x' => 50, 'y' => 35, 'width' => 315, 'height' => 565, 'bypassed' => false],
                ],
                'viewport' => ['x' => 60, 'y' => 30, 'zoom' => 0.85],
                'settings' => ['edge_style' => 'bezier', 'snap_to_grid' => true, 'apply_mode' => 'direct'],
            ],
        ],
        [
            'id' => 'executive-multi-source',
            'name' => 'Executive Multi-Source Merge',
            'description' => 'Combine GitHub issues, recent Email headers, and Company Profile into one merged brief for an agent.',
            'category' => 'Connectors',
            'graph' => [
                'nodes' => [
                    ['id' => 'n_gh', 'type' => 'conn_github', 'title' => 'GitHub Repos', 'x' => 80, 'y' => 80, 'width' => 260, 'color' => 'rose', 'bypassed' => false, 'collapsed' => false, 'config' => ['action' => 'list_repos', 'repo' => '', 'path' => '', 'title' => '', 'limit' => 10, 'require_confirm' => true]],
                    ['id' => 'n_em', 'type' => 'conn_email', 'title' => 'Recent Emails', 'x' => 80, 'y' => 270, 'width' => 260, 'color' => 'rose', 'bypassed' => false, 'collapsed' => false, 'config' => ['action' => 'list_recent', 'to' => '', 'subject' => '', 'limit' => 5, 'require_confirm' => true]],
                    ['id' => 'n_co', 'type' => 'company_profile', 'title' => 'Company Profile', 'x' => 80, 'y' => 450, 'width' => 245, 'color' => 'blue', 'bypassed' => false, 'collapsed' => false, 'config' => ['include_description' => true]],
                    ['id' => 'n_mg', 'type' => 'logic_merge', 'title' => 'Merge Brief', 'x' => 430, 'y' => 230, 'width' => 235, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['separator' => "\n\n---\n\n"]],
                    ['id' => 'n_a1', 'type' => 'agent', 'title' => $a1Title, 'x' => 740, 'y' => 180, 'width' => 290, 'color' => 'amber', 'bypassed' => false, 'collapsed' => false, 'config' => ['agent_id' => $a1Id, 'agent_name' => $a1Name, 'runtime' => $a1Runtime, 'model' => $a1Model, 'prompt_template' => "Write a crisp executive briefing from these sources:\n{{input}}", 'include_company' => true, 'use_shared_memory' => true, 'response_style' => 'concise', 'session_prefix' => 'exec']],
                    ['id' => 'n_out', 'type' => 'output_preview', 'title' => 'Executive Brief', 'x' => 1110, 'y' => 190, 'width' => 300, 'color' => 'slate', 'bypassed' => false, 'collapsed' => false, 'config' => ['format' => 'markdown', 'filename_prefix' => 'workflow/executive-brief', 'last_output' => '']],
                ],
                'edges' => [
                    ['id' => 'e1', 'source' => 'n_gh', 'source_port' => 'context', 'target' => 'n_mg', 'target_port' => 'inputs'],
                    ['id' => 'e2', 'source' => 'n_em', 'source_port' => 'context', 'target' => 'n_mg', 'target_port' => 'inputs'],
                    ['id' => 'e3', 'source' => 'n_co', 'source_port' => 'context', 'target' => 'n_mg', 'target_port' => 'inputs'],
                    ['id' => 'e4', 'source' => 'n_mg', 'source_port' => 'prompt', 'target' => 'n_a1', 'target_port' => 'prompt'],
                    ['id' => 'e5', 'source' => 'n_a1', 'source_port' => 'response', 'target' => 'n_out', 'target_port' => 'prompt'],
                ],
                'groups' => [],
                'viewport' => ['x' => 30, 'y' => 30, 'zoom' => 0.82],
                'settings' => ['edge_style' => 'bezier', 'snap_to_grid' => true, 'apply_mode' => 'direct'],
            ],
        ],
    ];
}

// ---------------------------------------------------------------- Pure graph sanitization & validation

function wf_clean_id(mixed $raw, string $prefix = 'n'): string
{
    $s = trim((string)$raw);
    if ($s === '' || !preg_match('/^[a-zA-Z0-9_\-:]{1,80}$/', $s)) {
        return $prefix . '_' . bin2hex(random_bytes(4));
    }
    return $s;
}

function wf_clean_graph(mixed $raw): array
{
    if (!is_array($raw)) {
        $raw = [];
    }
    $defs = workflow_node_def_map();
    $nodes = [];
    $seenNodes = [];
    foreach (array_slice((array)($raw['nodes'] ?? []), 0, WF_MAX_NODES) as $n) {
        if (!is_array($n)) {
            continue;
        }
        $type = (string)($n['type'] ?? '');
        if (!isset($defs[$type])) {
            continue;
        }
        $def = $defs[$type];
        $id = wf_clean_id($n['id'] ?? '', 'n');
        if (isset($seenNodes[$id])) {
            $id .= '_' . bin2hex(random_bytes(2));
        }
        $seenNodes[$id] = true;
        $color = (string)($n['color'] ?? $def['color']);
        if (!in_array($color, WF_ALLOWED_COLORS, true)) {
            $color = (string)$def['color'];
        }
        $cfg = is_array($n['config'] ?? null) ? array_merge($def['defaults'], $n['config']) : $def['defaults'];
        $nodes[] = [
            'id' => $id,
            'type' => $type,
            'title' => mb_substr(trim((string)($n['title'] ?? $def['label'])) ?: (string)$def['label'], 0, 80),
            'x' => max(-20000.0, min(20000.0, round((float)($n['x'] ?? 100), 1))),
            'y' => max(-20000.0, min(20000.0, round((float)($n['y'] ?? 100), 1))),
            'width' => max(190, min(640, (int)($n['width'] ?? $def['width'] ?? 260))),
            'color' => $color,
            'bypassed' => (bool)($n['bypassed'] ?? false),
            'collapsed' => (bool)($n['collapsed'] ?? false),
            'config' => $cfg,
        ];
    }

    $nodeById = [];
    foreach ($nodes as $n) {
        $nodeById[$n['id']] = $n;
    }

    $edges = [];
    $seenEdges = [];
    foreach (array_slice((array)($raw['edges'] ?? []), 0, WF_MAX_EDGES) as $e) {
        if (!is_array($e)) {
            continue;
        }
        $src = (string)($e['source'] ?? '');
        $tgt = (string)($e['target'] ?? '');
        $srcPort = (string)($e['source_port'] ?? '');
        $tgtPort = (string)($e['target_port'] ?? '');
        if ($src === '' || $tgt === '' || $src === $tgt || !isset($nodeById[$src]) || !isset($nodeById[$tgt])) {
            continue;
        }
        $sig = "$src:$srcPort>$tgt:$tgtPort";
        if (isset($seenEdges[$sig])) {
            continue;
        }
        $seenEdges[$sig] = true;
        $edges[] = [
            'id' => wf_clean_id($e['id'] ?? '', 'e'),
            'source' => $src,
            'source_port' => $srcPort,
            'target' => $tgt,
            'target_port' => $tgtPort,
        ];
    }

    $groups = [];
    foreach (array_slice((array)($raw['groups'] ?? []), 0, WF_MAX_GROUPS) as $g) {
        if (!is_array($g)) {
            continue;
        }
        $gColor = (string)($g['color'] ?? 'blue');
        if (!in_array($gColor, WF_ALLOWED_COLORS, true)) {
            $gColor = 'blue';
        }
        $groups[] = [
            'id' => wf_clean_id($g['id'] ?? '', 'g'),
            'title' => mb_substr(trim((string)($g['title'] ?? 'Group')) ?: 'Group', 0, 80),
            'color' => $gColor,
            'x' => max(-20000.0, min(20000.0, round((float)($g['x'] ?? 40), 1))),
            'y' => max(-20000.0, min(20000.0, round((float)($g['y'] ?? 40), 1))),
            'width' => max(180, min(6000, (int)($g['width'] ?? 420))),
            'height' => max(120, min(4000, (int)($g['height'] ?? 320))),
            'bypassed' => (bool)($g['bypassed'] ?? false),
        ];
    }

    $vp = is_array($raw['viewport'] ?? null) ? $raw['viewport'] : [];
    $settings = is_array($raw['settings'] ?? null) ? $raw['settings'] : [];
    $edgeStyle = (string)($settings['edge_style'] ?? 'bezier');
    $applyMode = (string)($settings['apply_mode'] ?? 'direct');

    return [
        'nodes' => $nodes,
        'edges' => $edges,
        'groups' => $groups,
        'viewport' => [
            'x' => round((float)($vp['x'] ?? 0), 1),
            'y' => round((float)($vp['y'] ?? 0), 1),
            'zoom' => max(0.15, min(2.5, round((float)($vp['zoom'] ?? 1), 3))),
        ],
        'settings' => [
            'edge_style' => in_array($edgeStyle, WF_ALLOWED_EDGE_STYLES, true) ? $edgeStyle : 'bezier',
            'snap_to_grid' => (bool)($settings['snap_to_grid'] ?? true),
            'auto_save' => (bool)($settings['auto_save'] ?? true),
            'show_fps' => (bool)($settings['show_fps'] ?? true),
            'apply_mode' => in_array($applyMode, WF_ALLOWED_APPLY_MODES, true) ? $applyMode : 'direct',
        ],
    ];
}

/** Check if a node sits visually inside a bypassed group. */
function wf_node_in_bypassed_group(array $node, array $groups): bool
{
    if (!empty($node['bypassed'])) {
        return true;
    }
    $cx = (float)$node['x'] + ((float)($node['width'] ?? 260) / 2);
    $cy = (float)$node['y'] + 40;
    foreach ($groups as $g) {
        if (empty($g['bypassed'])) {
            continue;
        }
        if ($cx >= (float)$g['x'] && $cx <= (float)$g['x'] + (float)$g['width']
            && $cy >= (float)$g['y'] && $cy <= (float)$g['y'] + (float)$g['height']) {
            return true;
        }
    }
    return false;
}

/**
 * Validate a graph: checks port compatibility, execution DAG cycles (allowing bidirectional
 * Knowledge Endpoint binding loops!), missing agent/provider configs, and returns topological order.
 */
function workflow_validate_graph(array $rawGraph, ?array $agentsById = null, array $enabledProviders = []): array
{
    $graph = wf_clean_graph($rawGraph);
    $defs = workflow_node_def_map();
    $nodeById = [];
    foreach ($graph['nodes'] as $n) {
        $nodeById[$n['id']] = $n;
    }

    $errors = [];
    $warnings = [];
    $execEdges = [];
    $bindingEdges = [];

    foreach ($graph['edges'] as $e) {
        $sn = $nodeById[$e['source']] ?? null;
        $tn = $nodeById[$e['target']] ?? null;
        if (!$sn || !$tn) {
            $errors[] = ['edge_id' => $e['id'], 'message' => 'Edge references missing node.'];
            continue;
        }
        $sp = workflow_find_port($defs[$sn['type']]['outputs'] ?? [], $e['source_port']);
        $tp = workflow_find_port($defs[$tn['type']]['inputs'] ?? [], $e['target_port']);
        if (!$sp || !$tp) {
            $errors[] = ['edge_id' => $e['id'], 'node_id' => $tn['id'], 'message' => "Invalid port connection ({$sn['title']}.{$e['source_port']} -> {$tn['title']}.{$e['target_port']})."];
            continue;
        }
        if (!workflow_port_compatible((string)$sp['type'], (string)$tp['type'])) {
            $errors[] = ['edge_id' => $e['id'], 'node_id' => $tn['id'], 'message' => "Incompatible port types: {$sp['type']} -> {$tp['type']} ({$sn['title']} -> {$tn['title']})."];
            continue;
        }
        if (workflow_is_binding_edge($e, $nodeById)) {
            $bindingEdges[] = $e;
        } else {
            $execEdges[] = $e;
        }
    }

    // Kahn's topological sort strictly over execution edges.
    $execNodes = [];
    $inDeg = [];
    $adj = [];
    foreach ($graph['nodes'] as $n) {
        if ($n['type'] === 'markdown_note') {
            continue;
        }
        $execNodes[$n['id']] = $n;
        $inDeg[$n['id']] = 0;
        $adj[$n['id']] = [];
    }
    foreach ($execEdges as $e) {
        if (!isset($inDeg[$e['source']], $inDeg[$e['target']])) {
            continue;
        }
        $adj[$e['source']][] = $e['target'];
        $inDeg[$e['target']]++;
    }
    $queue = [];
    foreach ($inDeg as $id => $deg) {
        if ($deg === 0) {
            $queue[] = $id;
        }
    }
    $order = [];
    while ($queue !== []) {
        $curr = array_shift($queue);
        $order[] = $curr;
        foreach ($adj[$curr] as $next) {
            $inDeg[$next]--;
            if ($inDeg[$next] === 0) {
                $queue[] = $next;
            }
        }
    }
    $cycleNodeIds = [];
    if (count($order) < count($execNodes)) {
        foreach ($inDeg as $id => $deg) {
            if ($deg > 0) {
                $cycleNodeIds[] = $id;
            }
        }
        $errors[] = [
            'node_ids' => $cycleNodeIds,
            'message' => 'Execution cycle detected between nodes: ' . implode(', ', array_map(fn($id) => $nodeById[$id]['title'] ?? $id, $cycleNodeIds)) . '. Note: Knowledge Endpoint links are allowed to loop.',
        ];
    }

    // Per-node semantic checks.
    foreach ($graph['nodes'] as $n) {
        $cfg = $n['config'] ?? [];
        if ($n['type'] === 'agent') {
            $aid = (string)($cfg['agent_id'] ?? '');
            if ($aid === '') {
                $warnings[] = ['node_id' => $n['id'], 'message' => "Agent node '{$n['title']}' has no agent bound yet."];
            } elseif ($agentsById !== null && !isset($agentsById[$aid])) {
                $warnings[] = ['node_id' => $n['id'], 'message' => "Agent node '{$n['title']}' points to a missing or inaccessible agent."];
            } elseif ($agentsById !== null && ($agentsById[$aid]['state'] ?? '') !== 'active') {
                $warnings[] = ['node_id' => $n['id'], 'message' => "Agent '{$agentsById[$aid]['name']}' is currently '{$agentsById[$aid]['state']}'. Live runs require an active agent."];
            }
        } elseif ($n['type'] === 'model_provider') {
            $mid = (string)($cfg['model'] ?? '');
            $prov = AF_MODEL_PROVIDER[$mid] ?? (string)($cfg['provider'] ?? '');
            if ($enabledProviders !== [] && $prov !== '' && !in_array($prov, $enabledProviders, true)) {
                $warnings[] = ['node_id' => $n['id'], 'message' => "Provider '$prov' for node '{$n['title']}' is not connected in Model providers."];
            }
        } elseif ($n['type'] === 'knowledge_endpoint') {
            $name = trim((string)($cfg['endpoint_name'] ?? ''));
            if ($name === '') {
                $errors[] = ['node_id' => $n['id'], 'message' => 'Knowledge Endpoint requires a name.'];
            }
            $linkedAgents = wf_endpoint_agent_ids($n['id'], $graph, $nodeById);
            if (count($linkedAgents) === 0) {
                $warnings[] = ['node_id' => $n['id'], 'message' => "Knowledge Endpoint '$name' is not connected to any agent yet."];
            }
        }
    }

    return [
        'valid' => $errors === [],
        'errors' => $errors,
        'warnings' => $warnings,
        'order' => $order,
        'cycle_node_ids' => $cycleNodeIds,
        'execution_edges' => count($execEdges),
        'binding_edges' => count($bindingEdges),
        'node_count' => count($graph['nodes']),
        'edge_count' => count($graph['edges']),
        'group_count' => count($graph['groups']),
    ];
}

/** Resolve all unique agent UUIDs wired into OR out of a Knowledge Endpoint node. */
function wf_endpoint_agent_ids(string $endpointNodeId, array $graph, array $nodeById): array
{
    $ids = [];
    foreach ($graph['edges'] as $e) {
        $otherId = null;
        if ($e['target'] === $endpointNodeId) {
            $otherId = $e['source'];
        } elseif ($e['source'] === $endpointNodeId) {
            $otherId = $e['target'];
        }
        if ($otherId === null || !isset($nodeById[$otherId])) {
            continue;
        }
        $other = $nodeById[$otherId];
        if ($other['type'] === 'agent' && empty($other['bypassed']) && is_uuid((string)($other['config']['agent_id'] ?? ''))) {
            $ids[(string)$other['config']['agent_id']] = true;
        }
    }
    return array_keys($ids);
}

/** Pure deterministic left-to-right layered auto-layout preserving Knowledge Endpoints below/right cleanly. */
function workflow_auto_layout(array $rawGraph): array
{
    $graph = wf_clean_graph($rawGraph);
    $nodes = $graph['nodes'];
    if ($nodes === []) {
        return $graph;
    }
    $nodeById = [];
    foreach ($nodes as $i => $n) {
        $nodeById[$n['id']] = $i;
    }
    $val = workflow_validate_graph($graph);
    $levels = [];
    foreach ($nodes as $n) {
        $levels[$n['id']] = 0;
    }
    $byId = [];
    foreach ($nodes as $n) {
        $byId[$n['id']] = $n;
    }
    foreach ($val['order'] as $id) {
        foreach ($graph['edges'] as $e) {
            if ($e['source'] === $id && isset($levels[$e['target']]) && !workflow_is_binding_edge($e, $byId)) {
                $levels[$e['target']] = max($levels[$e['target']], $levels[$id] + 1);
            }
        }
    }
    // Keep markdown notes in column 0 above inputs and knowledge_endpoint nodes centered near connected agents.
    $maxLvl = max(array_values($levels) ?: [0]);
    foreach ($nodes as $n) {
        if ($n['type'] === 'markdown_note') {
            $levels[$n['id']] = 0;
        } elseif ($n['type'] === 'knowledge_endpoint') {
            $agentLvls = [];
            foreach ($graph['edges'] as $e) {
                $other = $e['source'] === $n['id'] ? $e['target'] : ($e['target'] === $n['id'] ? $e['source'] : null);
                if ($other !== null && isset($levels[$other]) && ($byId[$other]['type'] ?? '') === 'agent') {
                    $agentLvls[] = $levels[$other];
                }
            }
            $levels[$n['id']] = $agentLvls ? max(1, (int)round(array_sum($agentLvls) / count($agentLvls))) : max(1, $maxLvl);
        }
    }

    $columns = [];
    foreach ($nodes as $idx => $n) {
        $lvl = $levels[$n['id']] ?? 0;
        $columns[$lvl][] = $idx;
    }
    ksort($columns);

    $xGap = 365;
    $yGap = 240;
    $startX = 70;
    $startY = 80;
    $colIdx = 0;
    foreach ($columns as $idxs) {
        // Place notes first, agents middle, knowledge endpoints bottom for clean visual hierarchy.
        usort($idxs, function ($a, $b) use ($nodes) {
            $rank = fn($t) => match ($t) {
                'markdown_note' => 0,
                'trigger_manual', 'trigger_telegram', 'trigger_whatsapp' => 1,
                'agent', 'agent_draft', 'agent_router' => 2,
                'knowledge_endpoint' => 4,
                default => 3,
            };
            return $rank($nodes[$a]['type']) <=> $rank($nodes[$b]['type']);
        });
        foreach ($idxs as $rowIdx => $nodeIdx) {
            $nodes[$nodeIdx]['x'] = $startX + ($colIdx * $xGap);
            $nodes[$nodeIdx]['y'] = $startY + ($rowIdx * $yGap);
        }
        $colIdx++;
    }
    $graph['nodes'] = $nodes;
    return $graph;
}

/**
 * Atomic graph patch operations shared by REST `/ops` and Agent Father MCP `workflow_apply_ops`.
 * Returns ['graph' => array, 'applied' => array, 'validation' => array].
 */
function workflow_apply_ops(array $rawGraph, array $ops, ?array $agentsById = null): array
{
    $graph = wf_clean_graph($rawGraph);
    $defs = workflow_node_def_map();
    $applied = [];

    $findNodeIdx = static function (string $ref) use (&$graph): ?int {
        foreach ($graph['nodes'] as $i => $n) {
            if ($n['id'] === $ref) {
                return $i;
            }
        }
        foreach ($graph['nodes'] as $i => $n) {
            if (strtolower((string)$n['title']) === strtolower(trim($ref))) {
                return $i;
            }
        }
        return null;
    };

    $resolveAgentRef = static function (string $ref) use ($agentsById): ?array {
        if ($agentsById === null || $ref === '') {
            return null;
        }
        if (isset($agentsById[$ref])) {
            return $agentsById[$ref];
        }
        $low = strtolower(trim($ref));
        foreach ($agentsById as $a) {
            if (strtolower((string)($a['name'] ?? '')) === $low) {
                return $a;
            }
        }
        return null;
    };

    foreach (array_slice($ops, 0, 80) as $op) {
        if (!is_array($op)) {
            continue;
        }
        $kind = (string)($op['op'] ?? '');
        switch ($kind) {
            case 'add_node':
                if (count($graph['nodes']) >= WF_MAX_NODES) {
                    api_fail(422, 'Maximum node limit (' . WF_MAX_NODES . ') reached.');
                }
                $type = (string)($op['type'] ?? '');
                if (!isset($defs[$type])) {
                    api_fail(422, "Unknown node type: $type");
                }
                $def = $defs[$type];
                $cfg = is_array($op['config'] ?? null) ? array_merge($def['defaults'], $op['config']) : $def['defaults'];
                $title = (string)($op['title'] ?? $def['label']);
                if ($type === 'agent') {
                    $agentRef = (string)($op['agent'] ?? $cfg['agent_id'] ?? $cfg['agent_name'] ?? '');
                    if ($ag = $resolveAgentRef($agentRef)) {
                        $cfg['agent_id'] = (string)$ag['id'];
                        $cfg['agent_name'] = (string)$ag['name'];
                        $cfg['runtime'] = (string)($ag['runtime'] ?? 'openclaw');
                        $cfg['model'] = (string)($ag['model'] ?? 'claude-sonnet-4-6');
                        if (!isset($op['title'])) {
                            $title = (string)$ag['name'];
                        }
                    }
                }
                $nid = wf_clean_id($op['id'] ?? '', 'n');
                $existingIds = array_column($graph['nodes'], 'id');
                if (in_array($nid, $existingIds, true)) {
                    $nid .= '_' . bin2hex(random_bytes(2));
                }
                $x = isset($op['x']) ? (float)$op['x'] : (120 + (count($graph['nodes']) % 4) * 340);
                $y = isset($op['y']) ? (float)$op['y'] : (100 + intdiv(count($graph['nodes']), 4) * 240);
                $node = [
                    'id' => $nid,
                    'type' => $type,
                    'title' => mb_substr(trim($title) ?: $def['label'], 0, 80),
                    'x' => round($x, 1),
                    'y' => round($y, 1),
                    'width' => (int)($op['width'] ?? $def['width']),
                    'color' => in_array((string)($op['color'] ?? $def['color']), WF_ALLOWED_COLORS, true) ? (string)($op['color'] ?? $def['color']) : (string)$def['color'],
                    'bypassed' => (bool)($op['bypassed'] ?? false),
                    'collapsed' => (bool)($op['collapsed'] ?? false),
                    'config' => $cfg,
                ];
                $graph['nodes'][] = $node;
                $applied[] = "add_node:{$node['id']} ({$node['type']})";
                break;

            case 'update_node':
                $idx = $findNodeIdx((string)($op['node_id'] ?? $op['id'] ?? ''));
                if ($idx === null) {
                    api_fail(404, 'Node not found for update_node.');
                }
                if (isset($op['title'])) {
                    $graph['nodes'][$idx]['title'] = mb_substr(trim((string)$op['title']) ?: $graph['nodes'][$idx]['title'], 0, 80);
                }
                if (isset($op['color']) && in_array((string)$op['color'], WF_ALLOWED_COLORS, true)) {
                    $graph['nodes'][$idx]['color'] = (string)$op['color'];
                }
                if (isset($op['x'])) {
                    $graph['nodes'][$idx]['x'] = round((float)$op['x'], 1);
                }
                if (isset($op['y'])) {
                    $graph['nodes'][$idx]['y'] = round((float)$op['y'], 1);
                }
                if (isset($op['bypassed'])) {
                    $graph['nodes'][$idx]['bypassed'] = (bool)$op['bypassed'];
                }
                if (isset($op['collapsed'])) {
                    $graph['nodes'][$idx]['collapsed'] = (bool)$op['collapsed'];
                }
                if (is_array($op['config'] ?? null)) {
                    $graph['nodes'][$idx]['config'] = array_merge($graph['nodes'][$idx]['config'], $op['config']);
                }
                $applied[] = "update_node:{$graph['nodes'][$idx]['id']}";
                break;

            case 'replace_agent_node':
                $idx = $findNodeIdx((string)($op['node_id'] ?? $op['id'] ?? ''));
                if ($idx === null || $graph['nodes'][$idx]['type'] !== 'agent') {
                    api_fail(404, 'Agent node not found for replace_agent_node.');
                }
                $ag = $resolveAgentRef((string)($op['agent'] ?? $op['agent_id'] ?? ''));
                if (!$ag) {
                    api_fail(404, 'Target agent not found or not accessible.');
                }
                $graph['nodes'][$idx]['title'] = (string)$ag['name'];
                $graph['nodes'][$idx]['config']['agent_id'] = (string)$ag['id'];
                $graph['nodes'][$idx]['config']['agent_name'] = (string)$ag['name'];
                $graph['nodes'][$idx]['config']['runtime'] = (string)($ag['runtime'] ?? 'openclaw');
                $graph['nodes'][$idx]['config']['model'] = (string)($ag['model'] ?? 'claude-sonnet-4-6');
                $applied[] = "replace_agent_node:{$graph['nodes'][$idx]['id']}->{$ag['name']}";
                break;

            case 'move_node':
                $idx = $findNodeIdx((string)($op['node_id'] ?? $op['id'] ?? ''));
                if ($idx === null) {
                    api_fail(404, 'Node not found for move_node.');
                }
                $graph['nodes'][$idx]['x'] = round((float)($op['x'] ?? $graph['nodes'][$idx]['x']), 1);
                $graph['nodes'][$idx]['y'] = round((float)($op['y'] ?? $graph['nodes'][$idx]['y']), 1);
                $applied[] = "move_node:{$graph['nodes'][$idx]['id']}";
                break;

            case 'bypass_node':
                $idx = $findNodeIdx((string)($op['node_id'] ?? $op['id'] ?? ''));
                if ($idx === null) {
                    api_fail(404, 'Node not found for bypass_node.');
                }
                $graph['nodes'][$idx]['bypassed'] = isset($op['bypassed']) ? (bool)$op['bypassed'] : !$graph['nodes'][$idx]['bypassed'];
                $applied[] = "bypass_node:{$graph['nodes'][$idx]['id']}";
                break;

            case 'remove_node':
                $idx = $findNodeIdx((string)($op['node_id'] ?? $op['id'] ?? ''));
                if ($idx === null) {
                    api_fail(404, 'Node not found for remove_node.');
                }
                $remId = $graph['nodes'][$idx]['id'];
                array_splice($graph['nodes'], $idx, 1);
                $graph['edges'] = array_values(array_filter(
                    $graph['edges'],
                    fn($e) => $e['source'] !== $remId && $e['target'] !== $remId
                ));
                $applied[] = "remove_node:$remId";
                break;

            case 'connect_edge':
                if (count($graph['edges']) >= WF_MAX_EDGES) {
                    api_fail(422, 'Maximum edge limit (' . WF_MAX_EDGES . ') reached.');
                }
                $sIdx = $findNodeIdx((string)($op['source'] ?? ''));
                $tIdx = $findNodeIdx((string)($op['target'] ?? ''));
                if ($sIdx === null || $tIdx === null) {
                    api_fail(404, 'Source or target node not found for connect_edge.');
                }
                $src = $graph['nodes'][$sIdx];
                $tgt = $graph['nodes'][$tIdx];
                if ($src['id'] === $tgt['id']) {
                    api_fail(422, 'Cannot connect a node to itself.');
                }
                $sOuts = $defs[$src['type']]['outputs'] ?? [];
                $tIns = $defs[$tgt['type']]['inputs'] ?? [];
                $sp = (string)($op['source_port'] ?? '');
                $tp = (string)($op['target_port'] ?? '');
                if ($sp === '' && $tp === '') {
                    foreach ($sOuts as $so) {
                        foreach ($tIns as $ti) {
                            if (workflow_port_compatible((string)$so['type'], (string)$ti['type'])) {
                                $sp = (string)$so['id'];
                                $tp = (string)$ti['id'];
                                break 2;
                            }
                        }
                    }
                }
                if ($sp === '') {
                    $sp = (string)($sOuts[0]['id'] ?? '');
                }
                if ($tp === '') {
                    $tp = (string)($tIns[0]['id'] ?? '');
                }
                $sDef = workflow_find_port($sOuts, $sp);
                $tDef = workflow_find_port($tIns, $tp);
                if (!$sDef || !$tDef) {
                    api_fail(422, "Invalid ports for edge {$src['title']}.$sp -> {$tgt['title']}.$tp");
                }
                if (!workflow_port_compatible((string)$sDef['type'], (string)$tDef['type'])) {
                    api_fail(422, "Incompatible port types: {$sDef['type']} -> {$tDef['type']}");
                }
                $exists = false;
                foreach ($graph['edges'] as $e) {
                    if ($e['source'] === $src['id'] && $e['source_port'] === $sp && $e['target'] === $tgt['id'] && $e['target_port'] === $tp) {
                        $exists = true;
                        break;
                    }
                }
                if (!$exists) {
                    $graph['edges'][] = [
                        'id' => wf_clean_id($op['id'] ?? '', 'e'),
                        'source' => $src['id'],
                        'source_port' => $sp,
                        'target' => $tgt['id'],
                        'target_port' => $tp,
                    ];
                }
                $applied[] = "connect_edge:{$src['id']}.$sp->{$tgt['id']}.$tp";
                break;

            case 'disconnect_edge':
                $edgeId = (string)($op['edge_id'] ?? $op['id'] ?? '');
                $src = (string)($op['source'] ?? '');
                $tgt = (string)($op['target'] ?? '');
                $before = count($graph['edges']);
                $graph['edges'] = array_values(array_filter($graph['edges'], function ($e) use ($edgeId, $src, $tgt) {
                    if ($edgeId !== '' && $e['id'] === $edgeId) {
                        return false;
                    }
                    if ($src !== '' && $tgt !== '' && $e['source'] === $src && $e['target'] === $tgt) {
                        return false;
                    }
                    return true;
                }));
                if (count($graph['edges']) !== $before) {
                    $applied[] = 'disconnect_edge';
                }
                break;

            case 'add_group':
                if (count($graph['groups']) >= WF_MAX_GROUPS) {
                    api_fail(422, 'Maximum group limit reached.');
                }
                $gColor = (string)($op['color'] ?? 'blue');
                if (!in_array($gColor, WF_ALLOWED_COLORS, true)) {
                    $gColor = 'blue';
                }
                $g = [
                    'id' => wf_clean_id($op['id'] ?? '', 'g'),
                    'title' => mb_substr(trim((string)($op['title'] ?? 'Group')) ?: 'Group', 0, 80),
                    'color' => $gColor,
                    'x' => round((float)($op['x'] ?? 60), 1),
                    'y' => round((float)($op['y'] ?? 60), 1),
                    'width' => max(180, (int)($op['width'] ?? 420)),
                    'height' => max(120, (int)($op['height'] ?? 320)),
                    'bypassed' => (bool)($op['bypassed'] ?? false),
                ];
                $graph['groups'][] = $g;
                $applied[] = "add_group:{$g['id']}";
                break;

            case 'update_group':
                $gid = (string)($op['group_id'] ?? $op['id'] ?? '');
                foreach ($graph['groups'] as &$g) {
                    if ($g['id'] === $gid) {
                        if (isset($op['title'])) {
                            $g['title'] = mb_substr(trim((string)$op['title']) ?: $g['title'], 0, 80);
                        }
                        if (isset($op['color']) && in_array((string)$op['color'], WF_ALLOWED_COLORS, true)) {
                            $g['color'] = (string)$op['color'];
                        }
                        if (isset($op['bypassed'])) {
                            $g['bypassed'] = (bool)$op['bypassed'];
                        }
                        foreach (['x', 'y', 'width', 'height'] as $k) {
                            if (isset($op[$k])) {
                                $g[$k] = $k === 'x' || $k === 'y' ? round((float)$op[$k], 1) : max(120, (int)$op[$k]);
                            }
                        }
                        $applied[] = "update_group:$gid";
                        break;
                    }
                }
                unset($g);
                break;

            case 'remove_group':
                $gid = (string)($op['group_id'] ?? $op['id'] ?? '');
                $graph['groups'] = array_values(array_filter($graph['groups'], fn($g) => $g['id'] !== $gid));
                $applied[] = "remove_group:$gid";
                break;

            case 'auto_layout':
                $graph = workflow_auto_layout($graph);
                $applied[] = 'auto_layout';
                break;

            case 'clear_graph':
                $graph['nodes'] = [];
                $graph['edges'] = [];
                $graph['groups'] = [];
                $applied[] = 'clear_graph';
                break;

            default:
                api_fail(422, "Unknown workflow operation: $kind");
        }
    }

    $validation = workflow_validate_graph($graph, $agentsById);
    return ['graph' => $graph, 'applied' => $applied, 'validation' => $validation];
}

// ---------------------------------------------------------------- Database helpers & catalog

function wf_agents_map(array $u): array
{
    [$ownSql, $ownArgs] = agent_owner_filter($u);
    $rows = q("SELECT * FROM agents WHERE tenant_id=? AND state <> 'deleted'$ownSql ORDER BY created_at DESC", $u['tenant_id'], ...$ownArgs);
    $map = [];
    foreach ($rows as $r) {
        $map[(string)$r['id']] = $r;
    }
    return $map;
}

function wf_row_out(array $r, ?array $latestRun = null): array
{
    $graph = is_string($r['graph'] ?? null) ? json_decode($r['graph'], true) : ($r['graph'] ?? []);
    $clean = wf_clean_graph($graph);
    $out = [
        'id' => (string)$r['id'],
        'name' => (string)$r['name'],
        'description' => (string)($r['description'] ?? ''),
        'owner_user_id' => $r['owner_user_id'] ?? null,
        'version' => (int)($r['version'] ?? 1),
        'graph' => $clean,
        'node_count' => count($clean['nodes']),
        'edge_count' => count($clean['edges']),
        'last_run_at' => !empty($r['last_run_at']) ? (new DateTimeImmutable((string)$r['last_run_at']))->format(DATE_ATOM) : null,
        'last_run_status' => $r['last_run_status'] ?? null,
        'created_at' => !empty($r['created_at']) ? (new DateTimeImmutable((string)$r['created_at']))->format(DATE_ATOM) : null,
        'updated_at' => !empty($r['updated_at']) ? (new DateTimeImmutable((string)$r['updated_at']))->format(DATE_ATOM) : null,
    ];
    if ($latestRun !== null) {
        $out['latest_run'] = wf_run_out($latestRun);
    }
    return $out;
}

function wf_run_out(array $r): array
{
    return [
        'id' => (string)$r['id'],
        'workflow_id' => (string)$r['workflow_id'],
        'mode' => (string)$r['mode'],
        'status' => (string)$r['status'],
        'input_text' => (string)($r['input_text'] ?? ''),
        'node_states' => is_string($r['node_states'] ?? null) ? (json_decode($r['node_states'], true) ?: []) : ($r['node_states'] ?? []),
        'outputs' => is_string($r['outputs'] ?? null) ? (json_decode($r['outputs'], true) ?: []) : ($r['outputs'] ?? []),
        'error' => $r['error'] ?? null,
        'started_at' => !empty($r['started_at']) ? (new DateTimeImmutable((string)$r['started_at']))->format(DATE_ATOM) : null,
        'finished_at' => !empty($r['finished_at']) ? (new DateTimeImmutable((string)$r['finished_at']))->format(DATE_ATOM) : null,
        'duration_ms' => isset($r['duration_ms']) ? (int)$r['duration_ms'] : null,
    ];
}

function wf_get_row(string $id, array $u): array
{
    if (!is_uuid($id)) {
        api_fail(404, 'Workflow not found');
    }
    $r = q1('SELECT * FROM workflows WHERE id=? AND tenant_id=?', $id, $u['tenant_id']);
    if (!$r) {
        api_fail(404, 'Workflow not found');
    }
    if (!is_manager($u) && !empty($r['owner_user_id']) && $r['owner_user_id'] !== $u['id']) {
        api_fail(404, 'Workflow not found');
    }
    return $r;
}

function wf_resolve(string $ref, array $u): array
{
    $needle = trim($ref);
    if ($needle === '') {
        api_fail(422, 'Specify a workflow name or ID.');
    }
    if (is_uuid($needle)) {
        return wf_get_row($needle, $u);
    }
    $rows = q('SELECT * FROM workflows WHERE tenant_id=? AND lower(name)=lower(?)', $u['tenant_id'], $needle);
    $rows = array_values(array_filter($rows, fn($r) => is_manager($u) || empty($r['owner_user_id']) || $r['owner_user_id'] === $u['id']));
    if (count($rows) === 1) {
        return $rows[0];
    }
    if (count($rows) > 1) {
        api_fail(409, "Multiple workflows are named '$needle'. Use the workflow ID.");
    }
    api_fail(404, "Workflow '$needle' not found.");
}

function workflow_list(array $u): array
{
    $rows = q('SELECT * FROM workflows WHERE tenant_id=? ORDER BY updated_at DESC LIMIT 100', $u['tenant_id']);
    $visible = array_filter($rows, fn($r) => is_manager($u) || empty($r['owner_user_id']) || $r['owner_user_id'] === $u['id']);
    return array_values(array_map(function ($r) {
        $full = wf_row_out($r);
        unset($full['graph']); // lightweight list payload
        return $full;
    }, $visible));
}

function workflow_catalog(array $u, array $enabledProviders = []): array
{
    $agentsMap = wf_agents_map($u);
    $agents = array_values(array_map(fn($a) => [
        'id' => (string)$a['id'],
        'name' => (string)$a['name'],
        'job' => (string)($a['job'] ?? ''),
        'runtime' => (string)($a['runtime'] ?? 'openclaw'),
        'model' => (string)($a['model'] ?? ''),
        'state' => (string)($a['state'] ?? 'inactive'),
        'channel_type' => (string)($a['channel_type'] ?? 'telegram'),
        'channel_account' => (string)($a['channel_account'] ?? ''),
    ], $agentsMap));

    $circles = array_map(fn($c) => [
        'id' => (string)$c['id'],
        'name' => (string)$c['name'],
        'color' => (string)($c['color'] ?? 'violet'),
        'pool' => knowledge_bool($c['pool'] ?? false),
        'memory' => knowledge_bool($c['memory'] ?? false),
        'memory_personal' => knowledge_bool($c['memory_personal'] ?? false),
    ], q('SELECT id, name, color, pool, memory, memory_personal FROM knowledge_circles WHERE tenant_id=? ORDER BY created_at', $u['tenant_id']));

    $docs = array_map(fn($d) => [
        'id' => (string)$d['id'],
        'title' => (string)$d['title'],
        'filename' => (string)($d['filename'] ?? ''),
        'chars' => (int)($d['chars'] ?? 0),
        'agent_id' => $d['agent_id'] ?? null,
        'circle_id' => $d['circle_id'] ?? null,
    ], q('SELECT id, title, filename, chars, agent_id, circle_id FROM knowledge_docs WHERE tenant_id=? ORDER BY created_at DESC LIMIT 80', $u['tenant_id']));

    $ftRuns = array_map(fn($r) => [
        'id' => (string)$r['id'],
        'agent_id' => (string)$r['agent_id'],
        'status' => (string)$r['status'],
        'note' => (string)($r['note'] ?? ''),
        'created_at' => !empty($r['created_at']) ? (new DateTimeImmutable((string)$r['created_at']))->format(DATE_ATOM) : null,
    ], q('SELECT id, agent_id, status, note, created_at FROM fine_tune_runs WHERE tenant_id=? ORDER BY created_at DESC LIMIT 40', $u['tenant_id']));

    $lib = account_skill_library($u['tenant_id'], $enabledProviders);
    $models = [];
    foreach (AF_MODELS as $label => $id) {
        $prov = AF_MODEL_PROVIDER[$id];
        $models[] = [
            'id' => $id,
            'label' => $label,
            'provider' => $prov,
            'connected' => in_array($prov, $enabledProviders, true),
        ];
    }

    $team = [];
    if (is_manager($u)) {
        $team = q('SELECT id, email, display_name, role FROM users WHERE tenant_id=? ORDER BY created_at', $u['tenant_id']);
    }

    return [
        'port_types' => workflow_port_types(),
        'definitions' => workflow_node_definitions(),
        'agents' => $agents,
        'circles' => $circles,
        'docs' => $docs,
        'fine_tune_runs' => $ftRuns,
        'skills' => array_values($lib['skills']),
        'tools' => array_values($lib['tools']),
        'models' => $models,
        'enabled_providers' => $enabledProviders,
        'company' => company_profile($u['tenant_id']),
        'team' => array_map(fn($m) => [
            'id' => (string)$m['id'],
            'email' => (string)$m['email'],
            'name' => (string)($m['display_name'] ?? ''),
            'role' => $m['role'] === ROLE_MANAGER ? 'manager' : 'employee',
        ], $team),
        'templates' => workflow_templates($agents, $enabledProviders),
        'limits' => [
            'max_nodes' => WF_MAX_NODES,
            'max_edges' => WF_MAX_EDGES,
            'max_groups' => WF_MAX_GROUPS,
            'max_batch' => WF_MAX_BATCH,
            'max_workflows' => WF_MAX_WORKFLOWS,
        ],
    ];
}

function workflow_create(array $u, array $body): array
{
    $count = (int)(q1('SELECT count(*) AS n FROM workflows WHERE tenant_id=?', $u['tenant_id'])['n'] ?? 0);
    if ($count >= WF_MAX_WORKFLOWS) {
        api_fail(409, 'Maximum workflow limit (' . WF_MAX_WORKFLOWS . ') reached for this workspace.');
    }
    $agentsMap = wf_agents_map($u);
    $agentsList = array_values($agentsMap);

    $name = trim((string)($body['name'] ?? ''));
    $desc = mb_substr(trim((string)($body['description'] ?? '')), 0, WF_MAX_DESC_LEN);
    $graph = $body['graph'] ?? null;

    if (!empty($body['template_id'])) {
        $tplId = (string)$body['template_id'];
        $found = null;
        foreach (workflow_templates($agentsList, $GLOBALS['af_enabled_providers'] ?? []) as $tpl) {
            if ($tpl['id'] === $tplId) {
                $found = $tpl;
                break;
            }
        }
        if (!$found) {
            api_fail(404, "Template '$tplId' not found.");
        }
        if ($name === '') {
            $name = (string)$found['name'];
        }
        if ($desc === '') {
            $desc = (string)$found['description'];
        }
        $graph = $found['graph'];
    }

    if ($name === '') {
        $name = 'Session';
    }
    $name = trim((string)preg_replace('/[\r\n\0]+/', ' ', mb_substr($name, 0, WF_MAX_NAME_LEN))) ?: 'Session';
    $clean = wf_clean_graph($graph);
    $encoded = json_encode($clean, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if (strlen($encoded) > WF_MAX_GRAPH_BYTES) {
        api_fail(413, 'Workflow graph exceeds maximum allowed size.');
    }

    $id = uuid4();
    q(
        'INSERT INTO workflows(id, tenant_id, owner_user_id, name, description, graph, version) VALUES (?,?,?,?,?,?::jsonb,1)',
        $id,
        $u['tenant_id'],
        $u['id'],
        $name,
        $desc,
        $encoded
    );
    event($u['tenant_id'], null, 'workflow_created', 'completed', $name);
    return wf_row_out(wf_get_row($id, $u));
}

function workflow_get(string $id, array $u): array
{
    $row = wf_get_row($id, $u);
    $latest = q1('SELECT * FROM workflow_runs WHERE workflow_id=? AND tenant_id=? ORDER BY started_at DESC LIMIT 1', $row['id'], $u['tenant_id']);
    return wf_row_out($row, $latest);
}

function workflow_save(string $id, array $u, array $body): array
{
    $row = wf_get_row($id, $u);
    if (isset($body['version']) && (int)$body['version'] !== (int)$row['version']) {
        api_fail(409, 'This workflow was updated elsewhere. Reload to get the latest version.');
    }
    $name = array_key_exists('name', $body)
        ? (trim((string)preg_replace('/[\r\n\0]+/', ' ', mb_substr((string)$body['name'], 0, WF_MAX_NAME_LEN))) ?: (string)$row['name'])
        : (string)$row['name'];
    $desc = array_key_exists('description', $body) ? mb_substr(trim((string)$body['description']), 0, WF_MAX_DESC_LEN) : (string)($row['description'] ?? '');
    $rawGraph = array_key_exists('graph', $body) ? $body['graph'] : json_decode((string)$row['graph'], true);
    $clean = wf_clean_graph($rawGraph);
    $encoded = json_encode($clean, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if (strlen($encoded) > WF_MAX_GRAPH_BYTES) {
        api_fail(413, 'Workflow graph exceeds maximum allowed size.');
    }
    $nextVer = ((int)$row['version']) + 1;
    q(
        'UPDATE workflows SET name=?, description=?, graph=?::jsonb, version=?, updated_at=now() WHERE id=? AND tenant_id=?',
        $name,
        $desc,
        $encoded,
        $nextVer,
        $row['id'],
        $u['tenant_id']
    );
    $latest = q1('SELECT * FROM workflow_runs WHERE workflow_id=? AND tenant_id=? ORDER BY started_at DESC LIMIT 1', $row['id'], $u['tenant_id']);
    return wf_row_out(wf_get_row($id, $u), $latest);
}

function workflow_delete(string $id, array $u): array
{
    $row = wf_get_row($id, $u);
    q('DELETE FROM workflow_runs WHERE workflow_id=? AND tenant_id=?', $row['id'], $u['tenant_id']);
    q('DELETE FROM workflows WHERE id=? AND tenant_id=?', $row['id'], $u['tenant_id']);
    event($u['tenant_id'], null, 'workflow_deleted', 'completed', (string)$row['name']);
    return ['deleted' => true, 'id' => (string)$row['id']];
}

function workflow_duplicate(string $id, array $u): array
{
    $row = wf_get_row($id, $u);
    $graph = json_decode((string)$row['graph'], true) ?: [];
    return workflow_create($u, [
        'name' => mb_substr((string)$row['name'] . ' (copy)', 0, WF_MAX_NAME_LEN),
        'description' => (string)($row['description'] ?? ''),
        'graph' => $graph,
    ]);
}

function workflow_patch_ops(string $id, array $u, array $ops): array
{
    $pdo = pdo();
    $ownTx = !$pdo->inTransaction();
    if ($ownTx) {
        $pdo->beginTransaction();
    }
    try {
        $row = wf_get_row($id, $u);
        if ($ownTx) {
            $locked = q1('SELECT * FROM workflows WHERE id=? AND tenant_id=? FOR UPDATE', $row['id'], $u['tenant_id']);
            if ($locked) {
                $row = $locked;
            }
        }
        $existing = is_string($row['graph']) ? (json_decode($row['graph'], true) ?: []) : $row['graph'];
        $res = workflow_apply_ops($existing, $ops, wf_agents_map($u));
        $encoded = json_encode($res['graph'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (strlen($encoded) > WF_MAX_GRAPH_BYTES) {
            api_fail(413, 'Workflow graph exceeds maximum allowed size.');
        }
        $nextVer = ((int)$row['version']) + 1;
        q(
            'UPDATE workflows SET graph=?::jsonb, version=?, updated_at=now() WHERE id=? AND tenant_id=?',
            $encoded,
            $nextVer,
            $row['id'],
            $u['tenant_id']
        );
        $updated = wf_row_out(wf_get_row($id, $u));
        if ($ownTx) {
            $pdo->commit();
        }
        return [
            'workflow' => $updated,
            'applied' => $res['applied'],
            'validation' => $res['validation'],
        ];
    } catch (Throwable $e) {
        if ($ownTx && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

// ---------------------------------------------------------------- Knowledge Endpoint Sync

/**
 * Syncs every non-bypassed `knowledge_endpoint` node in a workflow to real `knowledge_circles`
 * and `knowledge_circle_agents` rows, optionally triggering live shared-memory push or full redeploy.
 */
function workflow_sync_knowledge_endpoints(string $id, array $u, bool $forceRedeploy = false): array
{
    require_manager($u, 'sync knowledge endpoints');
    $row = wf_get_row($id, $u);
    $graph = wf_clean_graph(is_string($row['graph']) ? (json_decode($row['graph'], true) ?: []) : $row['graph']);
    $agentsMap = wf_agents_map($u);
    $nodeById = [];
    foreach ($graph['nodes'] as $n) {
        $nodeById[$n['id']] = $n;
    }

    $results = [];
    $allMemberIds = [];
    $changed = false;

    foreach ($graph['nodes'] as &$node) {
        if ($node['type'] !== 'knowledge_endpoint' || wf_node_in_bypassed_group($node, $graph['groups'])) {
            continue;
        }
        $cfg = &$node['config'];
        $name = mb_substr(trim((string)($cfg['endpoint_name'] ?? $node['title'])) ?: 'Shared Knowledge Hub', 0, 60);
        $color = (string)($cfg['circle_color'] ?? 'violet');
        if (!in_array($color, KNOWLEDGE_COLORS, true)) {
            $color = 'violet';
        }
        $pool = (bool)($cfg['pool'] ?? true);
        $memory = (bool)($cfg['memory'] ?? true);
        $memoryPersonal = (bool)($cfg['memory_personal'] ?? false);
        $syncMode = (string)($cfg['sync_mode'] ?? 'live_memory');
        $memberIds = wf_endpoint_agent_ids($node['id'], $graph, $nodeById);

        $circleId = (string)($cfg['circle_id'] ?? '');
        $existing = null;
        if (is_uuid($circleId)) {
            $existing = q1('SELECT * FROM knowledge_circles WHERE id=? AND tenant_id=?', $circleId, $u['tenant_id']);
        }
        if (!$existing) {
            $existing = q1('SELECT * FROM knowledge_circles WHERE tenant_id=? AND lower(name)=lower(?)', $u['tenant_id'], $name);
        }

        if ($existing) {
            knowledge_circle_update($u, (string)$existing['id'], [
                'name' => $name,
                'color' => $color,
                'pool' => $pool,
                'memory' => $memory,
                'memory_personal' => $memoryPersonal,
                'agents' => $memberIds,
            ]);
            $circleId = (string)$existing['id'];
            $action = 'updated';
        } else {
            $created = knowledge_circle_create($u, [
                'name' => $name,
                'color' => $color,
                'pool' => $pool,
                'memory' => $memory,
                'memory_personal' => $memoryPersonal,
                'agents' => $memberIds,
            ]);
            $circleId = (string)$created['id'];
            $action = 'created';
        }

        $cfg['circle_id'] = $circleId;
        $cfg['endpoint_name'] = $name;
        $cfg['member_count'] = count($memberIds);
        $cfg['last_synced_at'] = gmdate(DATE_ATOM);
        $changed = true;
        foreach ($memberIds as $aid) {
            $allMemberIds[$aid] = true;
        }

        $results[] = [
            'node_id' => $node['id'],
            'circle_id' => $circleId,
            'circle_name' => $name,
            'action' => $action,
            'member_ids' => $memberIds,
            'member_names' => array_values(array_map(fn($aid) => $agentsMap[$aid]['name'] ?? $aid, $memberIds)),
            'pool' => $pool,
            'memory' => $memory,
            'sync_mode' => $syncMode,
        ];
    }
    unset($node, $cfg);

    $syncSummary = ['synced' => [], 'skipped' => []];
    if ($allMemberIds !== []) {
        if ($forceRedeploy || count(array_filter($results, fn($r) => $r['sync_mode'] === 'full_redeploy')) > 0) {
            $syncSummary = knowledge_sync($u);
        } else {
            knowledge_push_memory($u['tenant_id'], array_keys($allMemberIds));
            $syncSummary['synced'] = array_values(array_map(fn($aid) => $agentsMap[$aid]['name'] ?? $aid, array_keys($allMemberIds)));
        }
    }

    if ($changed) {
        $nextVer = ((int)$row['version']) + 1;
        q(
            'UPDATE workflows SET graph=?::jsonb, version=?, updated_at=now() WHERE id=? AND tenant_id=?',
            json_encode($graph, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            $nextVer,
            $row['id'],
            $u['tenant_id']
        );
    }

    event($u['tenant_id'], null, 'workflow_knowledge_synced', 'completed', count($results) . ' endpoint(s)');
    return [
        'endpoints' => $results,
        'sync' => $syncSummary,
        'workflow' => wf_row_out(wf_get_row($id, $u)),
    ];
}

// ---------------------------------------------------------------- Safe condition evaluator & Execution Engine

function wf_eval_condition(string $operator, string $left, string $right, bool $caseSensitive = false): bool
{
    $a = $caseSensitive ? $left : mb_strtolower($left);
    $b = $caseSensitive ? $right : mb_strtolower($right);
    return match ($operator) {
        'contains' => $b !== '' && str_contains($a, $b),
        'not_contains' => $b === '' || !str_contains($a, $b),
        'equals' => trim($a) === trim($b),
        'starts_with' => $b !== '' && str_starts_with(ltrim($a), $b),
        'is_empty' => trim($left) === '',
        'not_empty' => trim($left) !== '',
        default => false,
    };
}

function wf_interpolate(string $tpl, array $vars): string
{
    return (string)preg_replace_callback('/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/', function ($m) use ($vars) {
        $k = $m[1];
        return isset($vars[$k]) ? (string)$vars[$k] : '';
    }, $tpl);
}

function wf_run_is_cancelled(string $runId, string $tenantId): bool
{
    $r = q1('SELECT status FROM workflow_runs WHERE id=? AND tenant_id=?', $runId, $tenantId);
    return $r !== null && ($r['status'] ?? '') === 'cancelled';
}

function wf_run_cancel(string $runId, array $u): array
{
    if (!is_uuid($runId)) {
        api_fail(404, 'Run not found');
    }
    $r = q1('SELECT * FROM workflow_runs WHERE id=? AND tenant_id=?', $runId, $u['tenant_id']);
    if (!$r) {
        api_fail(404, 'Run not found');
    }
    q("UPDATE workflow_runs SET status='cancelled', finished_at=now() WHERE id=? AND tenant_id=? AND status IN ('queued','running')", $runId, $u['tenant_id']);
    return wf_run_out(q1('SELECT * FROM workflow_runs WHERE id=? AND tenant_id=?', $runId, $u['tenant_id']));
}

function wf_runs_list(string $workflowId, array $u): array
{
    $row = wf_get_row($workflowId, $u);
    $runs = q('SELECT * FROM workflow_runs WHERE workflow_id=? AND tenant_id=? ORDER BY started_at DESC LIMIT 25', $row['id'], $u['tenant_id']);
    return array_map('wf_run_out', $runs);
}

/**
 * Execute a workflow in `dry_run`, `live`, `from_node`, or `sync_knowledge` mode.
 */
function workflow_execute(string $id, array $u, array $opts = [], array $enabledProviders = []): array
{
    $t0 = microtime(true);
    $row = wf_get_row($id, $u);
    $graph = wf_clean_graph(is_string($row['graph']) ? (json_decode($row['graph'], true) ?: []) : $row['graph']);
    $mode = (string)($opts['mode'] ?? 'live');
    if (!in_array($mode, ['live', 'dry_run', 'sync_knowledge', 'from_node'], true)) {
        api_fail(422, "Invalid run mode: $mode");
    }
    $inputText = trim(redact((string)($opts['input'] ?? '')));
    $startNodeId = is_string($opts['start_node_id'] ?? null) ? $opts['start_node_id'] : null;
    $agentsMap = wf_agents_map($u);

    if ($mode === 'sync_knowledge') {
        $sync = workflow_sync_knowledge_endpoints($id, $u, !empty($opts['force_redeploy']));
        $runId = uuid4();
        $ms = (int)round((microtime(true) - $t0) * 1000);
        $states = [];
        foreach ($sync['endpoints'] as $ep) {
            $states[$ep['node_id']] = [
                'status' => 'completed',
                'duration_ms' => $ms,
                'output' => "Synced circle '{$ep['circle_name']}' ({$ep['action']}, " . count($ep['member_ids']) . " agent(s))",
            ];
        }
        q(
            "INSERT INTO workflow_runs(id, workflow_id, tenant_id, triggered_by, mode, status, input_text, node_states, outputs, finished_at, duration_ms) VALUES (?,?,?,?,?,'completed',?,?::jsonb,?::jsonb,now(),?)",
            $runId, $row['id'], $u['tenant_id'], $u['id'], $mode, $inputText,
            json_encode($states, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            json_encode($sync['endpoints'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            $ms
        );
        q("UPDATE workflows SET last_run_at=now(), last_run_status='completed' WHERE id=? AND tenant_id=?", $row['id'], $u['tenant_id']);
        return wf_run_out(q1('SELECT * FROM workflow_runs WHERE id=?', $runId)) + ['knowledge_sync' => $sync];
    }

    $val = workflow_validate_graph($graph, $agentsMap, $enabledProviders);
    if (!$val['valid']) {
        $firstErr = $val['errors'][0]['message'] ?? 'Workflow validation failed.';
        api_fail(422, $firstErr);
    }

    $runId = uuid4();
    $nodeStates = [];
    $outputs = [];
    foreach ($graph['nodes'] as $n) {
        $nodeStates[$n['id']] = ['status' => 'pending', 'duration_ms' => 0, 'output' => ''];
    }
    q(
        "INSERT INTO workflow_runs(id, workflow_id, tenant_id, triggered_by, mode, status, input_text, node_states, outputs) VALUES (?,?,?,?,?,'running',?,?::jsonb,?::jsonb)",
        $runId, $row['id'], $u['tenant_id'], $u['id'], $mode, $inputText,
        json_encode($nodeStates, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        json_encode(new stdClass())
    );

    $nodeById = [];
    foreach ($graph['nodes'] as $n) {
        $nodeById[$n['id']] = $n;
    }

    // Build incoming edges index.
    $incoming = [];
    foreach ($graph['edges'] as $e) {
        $incoming[$e['target']][] = $e;
    }

    // If running from a specific node, collect its reachable downstream nodes (inclusive).
    $allowedSet = null;
    if ($mode === 'from_node' && $startNodeId !== null && isset($nodeById[$startNodeId])) {
        $allowedSet = [$startNodeId => true];
        $bfs = [$startNodeId];
        while ($bfs !== []) {
            $cur = array_shift($bfs);
            foreach ($graph['edges'] as $e) {
                if ($e['source'] === $cur && !workflow_is_binding_edge($e, $nodeById) && !isset($allowedSet[$e['target']])) {
                    $allowedSet[$e['target']] = true;
                    $bfs[] = $e['target'];
                }
            }
        }
    }

    $portValues = []; // nodeId => [portId => string]
    $skippedBranch = []; // nodeId => bool (when upstream condition selects opposite port)
    $finalStatus = 'completed';
    $runError = null;
    $companyProfile = company_profile($u['tenant_id']);
    $companyText = $companyProfile
        ? "Company: {$companyProfile['name']} ({$companyProfile['domain']})" . (!empty($companyProfile['description']) ? "\n{$companyProfile['description']}" : '')
        : '';

    $collectPort = static function (string $nodeId, string $portId) use ($incoming, &$portValues): array {
        $vals = [];
        foreach ($incoming[$nodeId] ?? [] as $e) {
            if ($e['target_port'] === $portId) {
                $v = $portValues[$e['source']][$e['source_port']] ?? '';
                if ($v !== '') {
                    $vals[] = $v;
                }
            }
        }
        return $vals;
    };

    // Sort execution order so binding-plane sources (company, docs, circles, knowledge endpoints,
    // skills, tools, models, fine-tune corpora) evaluate BEFORE execution-plane nodes (agents, logic, outputs).
    $bindingPhaseTypes = ['company_profile', 'team_assign', 'knowledge_doc', 'fine_tune_corpus', 'skill_attach', 'tool_config', 'feature_config', 'model_provider'];
    $hubPhaseTypes = ['knowledge_circle', 'knowledge_endpoint'];
    $phaseRank = static function (string $nid) use ($nodeById, $bindingPhaseTypes, $hubPhaseTypes): int {
        $t = (string)($nodeById[$nid]['type'] ?? '');
        if (in_array($t, $bindingPhaseTypes, true)) {
            return 0;
        }
        if (in_array($t, $hubPhaseTypes, true)) {
            return 1;
        }
        return 2;
    };
    $execOrder = $val['order'];
    $posMap = array_flip($execOrder);
    usort($execOrder, static fn($a, $b) => ($phaseRank($a) <=> $phaseRank($b)) ?: (($posMap[$a] ?? 0) <=> ($posMap[$b] ?? 0)));

    $markBranchSkipped = static function (string $startDead) use ($graph, $nodeById, &$skippedBranch): void {
        $bfs = [$startDead];
        while ($bfs !== []) {
            $cur = array_shift($bfs);
            if (!empty($skippedBranch[$cur])) {
                continue;
            }
            $cn = $nodeById[$cur] ?? null;
            if ($cn && $cn['type'] === 'logic_merge') {
                continue; // A merge node can still receive data from the taken branch.
            }
            $skippedBranch[$cur] = true;
            foreach ($graph['edges'] as $e) {
                if ($e['source'] === $cur && !workflow_is_binding_edge($e, $nodeById)) {
                    $bfs[] = $e['target'];
                }
            }
        }
    };

    foreach ($execOrder as $nid) {
        if (wf_run_is_cancelled($runId, $u['tenant_id'])) {
            $finalStatus = 'cancelled';
            break;
        }
        $n = $nodeById[$nid] ?? null;
        if (!$n || $n['type'] === 'markdown_note') {
            continue;
        }
        if ($allowedSet !== null && !isset($allowedSet[$nid])) {
            $nodeStates[$nid] = ['status' => 'skipped', 'duration_ms' => 0, 'output' => 'Outside selected branch'];
            continue;
        }
        if (wf_node_in_bypassed_group($n, $graph['groups'])) {
            // Pass through first upstream prompt/context cleanly.
            $pass = implode("\n", $collectPort($nid, 'prompt'));
            $portValues[$nid] = ['response' => $pass, 'prompt' => $pass, 'context' => $pass, 'knowledge' => $pass];
            $nodeStates[$nid] = ['status' => 'bypassed', 'duration_ms' => 0, 'output' => 'Bypassed (pass-through)'];
            continue;
        }
        if (!empty($skippedBranch[$nid])) {
            $nodeStates[$nid] = ['status' => 'skipped', 'duration_ms' => 0, 'output' => 'Branch not taken'];
            continue;
        }

        $nt0 = microtime(true);
        $cfg = $n['config'] ?? [];
        $promptIn = implode("\n\n", $collectPort($nid, 'prompt'));
        $knowledgeIn = implode("\n\n", $collectPort($nid, 'knowledge'));
        $contextIn = implode("\n\n", $collectPort($nid, 'context'));
        $skillsIn = implode(', ', $collectPort($nid, 'skills'));
        $modelIn = implode('', $collectPort($nid, 'model'));

        try {
            $outText = '';
            $pOut = [];

            switch ($n['type']) {
                case 'trigger_manual':
                    $outText = $inputText !== '' ? $inputText : (string)($cfg['text'] ?? '');
                    $pOut = ['prompt' => $outText, 'context' => 'trigger:manual'];
                    break;

                case 'trigger_telegram':
                case 'trigger_whatsapp':
                    $outText = $inputText !== '' ? $inputText : (string)($cfg['sample_message'] ?? '');
                    $pOut = ['prompt' => $outText, 'context' => "trigger:{$n['type']}"];
                    break;

                case 'company_profile':
                    $outText = $companyText !== '' ? $companyText : 'Company profile not configured yet.';
                    $pOut = ['context' => $outText, 'knowledge' => $outText];
                    break;

                case 'team_assign':
                    $ids = (array)($cfg['member_ids'] ?? []);
                    $outText = $ids ? 'Team scope: ' . count($ids) . ' member(s)' : 'Team scope: current user';
                    $pOut = ['context' => $outText];
                    break;

                case 'knowledge_doc':
                    $docId = (string)($cfg['doc_id'] ?? '');
                    if (is_uuid($docId)) {
                        $d = q1('SELECT title, content FROM knowledge_docs WHERE id=? AND tenant_id=?', $docId, $u['tenant_id']);
                        $outText = $d ? mb_substr((string)$d['content'], 0, 6000) : (string)($cfg['inline_text'] ?? '');
                    } else {
                        $outText = (string)($cfg['inline_text'] ?? '');
                    }
                    $pOut = ['knowledge' => $outText];
                    break;

                case 'knowledge_circle':
                case 'knowledge_endpoint':
                    $epName = (string)($cfg['endpoint_name'] ?? $cfg['circle_name'] ?? $n['title']);
                    $circleId = (string)($cfg['circle_id'] ?? '');
                    $summary = "Knowledge Endpoint '$epName'";
                    if (is_uuid($circleId)) {
                        $docs = q('SELECT title, content FROM knowledge_docs WHERE circle_id=? AND tenant_id=? LIMIT 5', $circleId, $u['tenant_id']);
                        $mems = q('SELECT fact FROM knowledge_memories WHERE circle_id=? AND tenant_id=? ORDER BY created_at DESC LIMIT 12', $circleId, $u['tenant_id']);
                        $parts = [$summary . ' (pool=' . (!empty($cfg['pool']) ? 'on' : 'off') . ', memory=' . (!empty($cfg['memory']) ? 'on' : 'off') . ')'];
                        foreach ($docs as $d) {
                            $parts[] = "[Doc: {$d['title']}]\n" . mb_substr((string)$d['content'], 0, 1200);
                        }
                        if ($mems) {
                            $parts[] = "[Shared Memory]\n- " . implode("\n- ", array_map(fn($m) => (string)$m['fact'], $mems));
                        }
                        $summary = implode("\n\n", $parts);
                    }
                    if ($knowledgeIn !== '') {
                        $summary .= "\n\n" . mb_substr($knowledgeIn, 0, 3000);
                    }
                    $outText = $summary;
                    $pOut = ['shared_knowledge' => $summary, 'knowledge' => $summary, 'events' => "endpoint_ready:$epName"];
                    break;

                case 'shared_memory':
                    $fact = trim($promptIn !== '' ? $promptIn : (string)($cfg['fact'] ?? ''));
                    $cid = (string)($cfg['circle_id'] ?? '');
                    if ($mode === 'live' && !empty($cfg['write_live']) && $fact !== '' && is_uuid($cid) && is_manager($u)) {
                        knowledge_memory_add_manual($u, $cid, ['fact' => $fact]);
                        $outText = "Saved shared fact: $fact";
                    } else {
                        $outText = $fact !== '' ? "Memory fact ready: $fact" : 'No fact provided';
                    }
                    $pOut = ['knowledge' => $fact, 'events' => $outText];
                    break;

                case 'skill_attach':
                    $outText = 'Skill: ' . ($cfg['skill_name'] ?? $cfg['skill_id'] ?? 'skill') . (!empty($cfg['enabled']) ? ' (on)' : ' (off)');
                    $pOut = ['skills' => $outText];
                    break;

                case 'tool_config':
                    $outText = 'Tool: ' . ($cfg['tool_id'] ?? $cfg['feature'] ?? 'tool') . (!empty($cfg['enabled']) ? ' (on)' : ' (off)');
                    $pOut = ['skills' => $outText];
                    break;

                case 'feature_config':
                    $outText = 'Features: style=' . ($cfg['response_style'] ?? 'balanced')
                        . (!empty($cfg['reasoning']) ? ', reasoning' : '')
                        . (!empty($cfg['auto_escalate']) ? ', auto_escalate' : '');
                    $pOut = ['skills' => $outText];
                    break;

                case 'model_provider':
                    $outText = (string)($cfg['model'] ?? 'claude-sonnet-4-6');
                    $pOut = ['model' => $outText];
                    break;

                case 'fine_tune_corpus':
                    $ftRunId = (string)($cfg['run_id'] ?? '');
                    $outText = $ftRunId ? "Fine-Tune Corpus: $ftRunId" : 'No Fine-Tune run selected';
                    $pOut = ['knowledge' => $ftRunId, 'context' => $outText];
                    break;

                case 'fine_tune_retrieve':
                    $ftRunId = is_uuid((string)($cfg['run_id'] ?? '')) ? (string)$cfg['run_id'] : (is_uuid($knowledgeIn) ? $knowledgeIn : '');
                    $queryText = trim((string)($cfg['query_override'] ?? '') !== '' ? (string)$cfg['query_override'] : $promptIn);
                    if ($ftRunId !== '' && $queryText !== '' && $mode !== 'dry_run') {
                        $res = fine_tune_retrieve_api($u, $ftRunId, ['query' => $queryText, 'limit' => max(1, min(8, (int)($cfg['top_k'] ?? 4)))]);
                        $hits = $res['matches'] ?? [];
                        $ctx = trim((string)($res['context'] ?? ''));
                        if ($ctx !== '') {
                            $outText = $ctx;
                        } else {
                            $snippets = array_map(fn($h) => '- ' . mb_substr((string)($h['content'] ?? $h['text'] ?? ''), 0, 600), $hits);
                            $outText = $snippets ? implode("\n", $snippets) : 'No matching chunks found.';
                        }
                    } else {
                        $outText = $mode === 'dry_run' ? "[dry-run] Would retrieve top " . (int)($cfg['top_k'] ?? 4) . " chunks for: $queryText" : 'Select a Fine-Tune run and query.';
                    }
                    $pOut = ['knowledge' => $outText, 'context' => $outText];
                    break;

                case 'fine_tune_train':
                    $outText = $mode === 'dry_run' ? '[dry-run] Would inspect/train Fine-Tune run' : 'Fine-Tune pipeline step ready (manage runs in Fine Tuning tab).';
                    $pOut = ['knowledge' => $knowledgeIn, 'events' => $outText];
                    break;

                case 'logic_prompt_template':
                    $outText = wf_interpolate((string)($cfg['template'] ?? '{{input}}'), [
                        'input' => $promptIn !== '' ? $promptIn : $inputText,
                        'knowledge' => $knowledgeIn,
                        'context' => $contextIn,
                        'company' => $companyText,
                    ]);
                    $pOut = ['prompt' => $outText];
                    break;

                case 'logic_condition':
                    $srcVal = $promptIn !== '' ? $promptIn : $contextIn;
                    $passed = wf_eval_condition((string)($cfg['operator'] ?? 'contains'), $srcVal, (string)($cfg['value'] ?? ''), !empty($cfg['case_sensitive']));
                    $outText = $passed ? "TRUE ({$cfg['operator']} '{$cfg['value']}')" : "FALSE ({$cfg['operator']} '{$cfg['value']}')";
                    $pOut = $passed ? ['true' => $srcVal, 'false' => ''] : ['true' => '', 'false' => $srcVal];
                    $deadPort = $passed ? 'false' : 'true';
                    foreach ($graph['edges'] as $e) {
                        if ($e['source'] === $nid && $e['source_port'] === $deadPort) {
                            $markBranchSkipped($e['target']);
                        }
                    }
                    break;

                case 'logic_merge':
                    $all = [];
                    foreach ($incoming[$nid] ?? [] as $e) {
                        $v = $portValues[$e['source']][$e['source_port']] ?? '';
                        if ($v !== '') {
                            $all[] = $v;
                        }
                    }
                    $sep = (string)($cfg['separator'] ?? "\n\n---\n\n");
                    $outText = implode($sep, $all);
                    $pOut = ['prompt' => $outText];
                    break;

                case 'agent_router':
                    $srcVal = mb_strtolower($promptIn !== '' ? $promptIn : $inputText);
                    $hits = static function (string $csv) use ($srcVal): bool {
                        foreach (array_filter(array_map('trim', explode(',', mb_strtolower($csv)))) as $kw) {
                            if (str_contains($srcVal, $kw)) {
                                return true;
                            }
                        }
                        return false;
                    };
                    if ($hits((string)($cfg['rule_a'] ?? ''))) {
                        $chosen = 'route_a';
                    } elseif ($hits((string)($cfg['rule_b'] ?? ''))) {
                        $chosen = 'route_b';
                    } else {
                        $chosen = 'fallback';
                    }
                    $outText = "Routed -> $chosen";
                    $pOut = ['route_a' => '', 'route_b' => '', 'fallback' => ''];
                    $pOut[$chosen] = $promptIn !== '' ? $promptIn : $inputText;
                    foreach ($graph['edges'] as $e) {
                        if ($e['source'] === $nid && $e['source_port'] !== $chosen) {
                            $markBranchSkipped($e['target']);
                        }
                    }
                    break;

                case 'agent_draft':
                    $outText = "Blueprint: {$cfg['name']} ({$cfg['runtime']} · {$cfg['model']}) — {$cfg['job']}";
                    $pOut = ['response' => $outText, 'knowledge_out' => $knowledgeIn];
                    break;

                case 'agent_switch':
                    $outText = "[gated] Lifecycle action '{$cfg['action']}' requires explicit approval via Agent Father or Agents tab.";
                    $pOut = ['events' => $outText];
                    break;

                case 'agent':
                    $aid = (string)($cfg['agent_id'] ?? '');
                    $agentRow = $aid !== '' ? ($agentsMap[$aid] ?? null) : null;
                    $task = wf_interpolate((string)($cfg['prompt_template'] ?? '{{input}}'), [
                        'input' => $promptIn !== '' ? $promptIn : $inputText,
                        'knowledge' => $knowledgeIn,
                        'context' => $contextIn,
                        'company' => $companyText,
                    ]);
                    $composed = trim($task);
                    if (!empty($cfg['include_company']) && $companyText !== '' && !str_contains($composed, $companyProfile['name'] ?? '__none__')) {
                        $composed = "[$companyText]\n\n" . $composed;
                    }
                    if ($knowledgeIn !== '') {
                        $composed .= "\n\n[Shared Knowledge Context]\n" . mb_substr($knowledgeIn, 0, 5000);
                    }
                    if ($contextIn !== '') {
                        $composed .= "\n\n[Upstream Context]\n" . mb_substr($contextIn, 0, 3000);
                    }
                    if ($mode === 'dry_run') {
                        $label = $agentRow ? "{$agentRow['name']} ({$agentRow['runtime']} · " . ($modelIn ?: $agentRow['model']) . ')' : $n['title'];
                        $outText = "[dry-run] Would send " . mb_strlen($composed) . " chars to $label"
                            . ($skillsIn !== '' ? " with [$skillsIn]" : '') . '.';
                        $pOut = ['response' => $outText, 'knowledge_out' => $outText, 'events' => 'dry_run_ok'];
                    } else {
                        if (!$agentRow) {
                            throw new RuntimeException("Agent node '{$n['title']}' has no accessible agent bound.");
                        }
                        if (($agentRow['state'] ?? '') !== 'active') {
                            throw new RuntimeException("Agent '{$agentRow['name']}' is '{$agentRow['state']}' (must be Active to execute).");
                        }
                        $sess = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)($cfg['session_prefix'] ?? 'wf')) . '-' . substr($runId, 0, 12);
                        $res = broker('POST', "/agents/{$agentRow['id']}/message", [
                            'text' => $composed,
                            'session' => $sess,
                        ], [], 170);
                        $reply = redact(trim((string)($res['reply'] ?? '')));
                        if ($reply === '') {
                            $reply = '(empty response)';
                        }
                        $outText = $reply;
                        $pOut = [
                            'response' => $reply,
                            'knowledge_out' => "[From {$agentRow['name']}] " . mb_substr($reply, 0, 1200),
                            'handoff' => $reply,
                            'events' => "agent_ok:{$agentRow['name']}",
                        ];
                    }
                    break;

                case 'conn_github':
                    $action = (string)($cfg['action'] ?? 'list_repos');
                    if ($mode === 'dry_run') {
                        $outText = "[dry-run] Would call GitHub action '$action'.";
                    } elseif ($action === 'create_issue' && !empty($cfg['require_confirm'])) {
                        $outText = "[gated] GitHub create_issue requires explicit confirmation (disable require_confirm only when intended).";
                    } else {
                        $res = connectors_github_action($u, $action, [
                            'repo' => (string)($cfg['repo'] ?? ''),
                            'path' => (string)($cfg['path'] ?? ''),
                            'title' => (string)($cfg['title'] ?? ''),
                            'body' => $promptIn,
                            'limit' => (int)($cfg['limit'] ?? 10),
                        ]);
                        $outText = json_encode($res, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
                    }
                    $pOut = ['context' => redact((string)$outText), 'events' => "github:$action"];
                    break;

                case 'conn_email':
                    $action = (string)($cfg['action'] ?? 'list_recent');
                    if ($mode === 'dry_run') {
                        $outText = "[dry-run] Would run Email action '$action'.";
                    } elseif ($action === 'send') {
                        $outText = "[gated] Outbound Email send always requires explicit approval via Agent Father Action Card.";
                    } else {
                        $res = connectors_email_list($u, max(1, min(15, (int)($cfg['limit'] ?? 5))));
                        $outText = json_encode($res, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
                    }
                    $pOut = ['context' => redact((string)$outText), 'events' => "email:$action"];
                    break;

                case 'conn_browser':
                    $enabled = connectors_browser_enabled($u['tenant_id']);
                    $outText = $enabled ? ('Browser connector ready' . (!empty($cfg['url']) ? " for {$cfg['url']}" : '')) : 'Browser connector is disabled in Connect apps.';
                    $pOut = ['context' => $outText];
                    break;

                case 'output_preview':
                case 'output_dispatch':
                    $parts = array_filter([$promptIn, $knowledgeIn, $contextIn], fn($s) => $s !== '');
                    $outText = redact(implode("\n\n", $parts));
                    $outputs[$nid] = $outText;
                    $pOut = ['events' => 'output_captured'];
                    break;
            }

            $outText = redact($outText);
            $portValues[$nid] = $pOut;
            $nodeStates[$nid] = [
                'status' => 'completed',
                'duration_ms' => (int)round((microtime(true) - $nt0) * 1000),
                'output' => mb_substr($outText, 0, 8000),
            ];
        } catch (Throwable $e) {
            $errMsg = redact($e->getMessage());
            $nodeStates[$nid] = [
                'status' => 'failed',
                'duration_ms' => (int)round((microtime(true) - $nt0) * 1000),
                'output' => '',
                'error' => mb_substr($errMsg, 0, 500),
            ];
            $finalStatus = 'failed';
            $runError = "Node '{$n['title']}' failed: $errMsg";
            break;
        }
    }

    $totalMs = (int)round((microtime(true) - $t0) * 1000);
    q(
        'UPDATE workflow_runs SET status=?, node_states=?::jsonb, outputs=?::jsonb, error=?, finished_at=now(), duration_ms=? WHERE id=? AND tenant_id=?',
        $finalStatus,
        json_encode($nodeStates, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        json_encode($outputs, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        $runError,
        $totalMs,
        $runId,
        $u['tenant_id']
    );
    q(
        'UPDATE workflows SET last_run_at=now(), last_run_status=? WHERE id=? AND tenant_id=?',
        $finalStatus,
        $row['id'],
        $u['tenant_id']
    );
    event($u['tenant_id'], null, "workflow_run_$mode", $finalStatus, (string)$row['name'], null, $totalMs);

    return wf_run_out(q1('SELECT * FROM workflow_runs WHERE id=?', $runId));
}

/** Compact text summary injected into Agent Father's turn when Live Canvas Sync is active. */
function workflow_context_prompt_block(array $u, array $wfCtx): string
{
    $wfId = (string)($wfCtx['workflow_id'] ?? '');
    $applyMode = in_array((string)($wfCtx['apply_mode'] ?? 'direct'), WF_ALLOWED_APPLY_MODES, true) ? (string)$wfCtx['apply_mode'] : 'direct';
    $selected = array_values(array_filter(array_map('strval', (array)($wfCtx['selected_node_ids'] ?? [])), fn($s) => $s !== ''));
    $graphSummary = '';

    if (is_uuid($wfId)) {
        try {
            $row = wf_get_row($wfId, $u);
            $g = wf_clean_graph(is_string($row['graph']) ? (json_decode($row['graph'], true) ?: []) : $row['graph']);
            $compactNodes = array_map(fn($n) => [
                'id' => $n['id'],
                'type' => $n['type'],
                'title' => $n['title'],
                'agent_id' => $n['config']['agent_id'] ?? null,
                'bypassed' => $n['bypassed'],
            ], array_slice($g['nodes'], 0, 50));
            $compactEdges = array_map(fn($e) => "{$e['source']}.{$e['source_port']}->{$e['target']}.{$e['target_port']}", array_slice($g['edges'], 0, 80));
            $graphSummary = json_encode([
                'workflow_id' => $row['id'],
                'name' => $row['name'],
                'version' => (int)$row['version'],
                'apply_mode' => $applyMode,
                'selected_node_ids' => $selected,
                'nodes' => $compactNodes,
                'edges' => $compactEdges,
                'groups' => array_map(fn($gr) => ['id' => $gr['id'], 'title' => $gr['title'], 'bypassed' => $gr['bypassed']], $g['groups']),
            ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        } catch (Throwable) {
            $graphSummary = '';
        }
    }

    if ($graphSummary === '') {
        return "[ACTIVE WORKFLOW CONTEXT: no saved workflow selected yet; apply_mode=$applyMode. Use workflow_create if the user asks to build a new workflow.]";
    }
    return "[ACTIVE WORKFLOW CONTEXT — Live Canvas Sync ON]\n$graphSummary\nUse workflow_apply_ops / workflow_set_graph / workflow_sync_knowledge / workflow_run to inspect and control this workflow directly.";
}
