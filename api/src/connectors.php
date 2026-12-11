<?php
declare(strict_types=1);
/*
 * API-side orchestration for Connect apps (WhatsApp, Telegram, My Browser, Email SMTP/IMAP, GitHub, and Coming soon catalog).
 * All secret values stay inside the deployment broker; the API only handles non-secret metadata and tool dispatch.
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/agent_ops.php';
require_once __DIR__ . '/agentfather_channels.php';

const COMING_SOON_CONNECTORS = [
    ['id' => 'ticketmaster', 'name' => 'Ticketmaster', 'badge' => null, 'hint' => 'Requires Ticketmaster Partner API approval'],
    ['id' => 'phone', 'name' => 'Phone', 'badge' => null, 'hint' => 'Requires telephony/SIP carrier provisioning'],
    ['id' => 'gmail', 'name' => 'Gmail', 'badge' => null, 'hint' => 'Google OAuth app verification required — use Email (SMTP/IMAP) with a Gmail App Password today'],
    ['id' => 'google-calendar', 'name' => 'Google Calendar', 'badge' => null, 'hint' => 'Google OAuth app verification required'],
    ['id' => 'instagram', 'name' => 'Instagram', 'badge' => 'Beta', 'hint' => 'Meta App Review & Business verification required'],
    ['id' => 'outlook-mail', 'name' => 'Outlook Mail', 'badge' => null, 'hint' => 'Microsoft Entra OAuth app consent required — use Email (SMTP/IMAP) today'],
    ['id' => 'google-workspace', 'name' => 'Google Workspace', 'badge' => null, 'hint' => 'Google Workspace domain OAuth verification required'],
    ['id' => 'meta-ads-manager', 'name' => 'Meta Ads Manager', 'badge' => 'Beta', 'hint' => 'Meta Marketing API business verification required'],
    ['id' => 'instagram-creator', 'name' => 'Instagram Creator Studio', 'badge' => 'Beta', 'hint' => 'Meta Creator Graph API review required'],
    ['id' => 'outlook-calendar', 'name' => 'Outlook Calendar', 'badge' => null, 'hint' => 'Microsoft Graph OAuth app consent required'],
    ['id' => 'shopify', 'name' => 'Shopify', 'badge' => 'Beta', 'hint' => 'Shopify Partner / Dev Dashboard OAuth setup required'],
    ['id' => 'trip', 'name' => 'Trip', 'badge' => null, 'hint' => 'Trip.com commercial affiliate API approval required'],
    ['id' => 'google-analytics', 'name' => 'Google Analytics', 'badge' => null, 'hint' => 'Google OAuth app verification required'],
];

function connectors_browser_enabled(string $tenantId): bool
{
    $off = account_off_ids($tenantId);
    return !isset($off['tool:browser']) || !isset($off['tool:web-pages']);
}

function connectors_summary(array $u): array
{
    try {
        $brokerConnectors = broker('GET', '/connectors', null, key_scope_query());
    } catch (StepError) {
        api_fail(502, 'Deployment broker unreachable');
    }

    $channelsAllowed = key_scope_for($u['tenant_id']) === '';
    $wa = ['available' => $channelsAllowed, 'active' => false, 'status' => 'unavailable', 'phone' => null, 'deep_link' => null];
    $tg = ['available' => $channelsAllowed, 'active' => false, 'configured' => false, 'bot_username' => null, 'deep_link' => null];
    if ($channelsAllowed) {
        try {
            $ch = af_channels_status($u);
            $wa = [
                'available' => true,
                'active' => (bool)($ch['whatsapp']['active'] ?? false),
                'status' => (string)($ch['whatsapp']['status'] ?? 'disconnected'),
                'phone' => $ch['whatsapp']['phone'] ?? null,
                'deep_link' => $ch['whatsapp']['deep_link'] ?? null,
            ];
            $tg = [
                'available' => true,
                'active' => (bool)($ch['telegram']['active'] ?? false),
                'configured' => (bool)($ch['telegram']['configured'] ?? false),
                'bot_username' => $ch['telegram']['bot_username'] ?? null,
                'deep_link' => $ch['telegram']['deep_link'] ?? null,
            ];
        } catch (Throwable) {
            $wa['status'] = 'unreachable';
        }
    }

    return [
        'browser' => ['id' => 'browser', 'enabled' => connectors_browser_enabled($u['tenant_id'])],
        'whatsapp' => $wa,
        'telegram' => $tg,
        'github' => $brokerConnectors['github'] ?? ['id' => 'github', 'configured' => false, 'account' => null],
        'email' => $brokerConnectors['email'] ?? ['id' => 'email', 'configured' => false, 'account' => null],
        'coming_soon' => COMING_SOON_CONNECTORS,
    ];
}

function connectors_set_browser(array $u, bool $enabled): array
{
    set_account_skill($u['tenant_id'], 'tool:browser', $enabled);
    set_account_skill($u['tenant_id'], 'tool:web-pages', $enabled);
    event($u['tenant_id'], null, $enabled ? 'connector_browser_enabled' : 'connector_browser_disabled', 'completed');
    return connectors_summary($u);
}

function connectors_connect_github(array $u, array $body): array
{
    $token = $body['token'] ?? null;
    if (!is_string($token) || trim($token) === '' || strlen($token) > 400) {
        api_fail(422, 'Paste a valid GitHub Personal Access Token.');
    }
    try {
        broker('PUT', '/connectors/github', ['token' => $token], key_scope_query());
    } catch (StepError $e) {
        $code = $e->getCode();
        api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'connector_github_connected', 'completed');
    return connectors_summary($u);
}

function connectors_disconnect_github(array $u): array
{
    try {
        broker('DELETE', '/connectors/github', null, key_scope_query());
    } catch (StepError $e) {
        api_fail(502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'connector_github_disconnected', 'completed');
    return connectors_summary($u);
}

function connectors_connect_email(array $u, array $body): array
{
    $allowedKeys = ['email', 'password', 'smtp_host', 'smtp_port', 'imap_host', 'imap_port'];
    if ($extra = array_diff(array_keys($body), $allowedKeys)) {
        api_fail(422, 'Unknown fields: ' . implode(', ', $extra));
    }
    $payload = [
        'email' => trim((string)($body['email'] ?? '')),
        'password' => (string)($body['password'] ?? ''),
        'smtp_host' => trim((string)($body['smtp_host'] ?? '')),
        'smtp_port' => (int)($body['smtp_port'] ?? 465),
        'imap_host' => trim((string)($body['imap_host'] ?? '')),
        'imap_port' => (int)($body['imap_port'] ?? 993),
    ];
    try {
        broker('PUT', '/connectors/email', $payload, key_scope_query(), 30);
    } catch (StepError $e) {
        $code = $e->getCode();
        api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'connector_email_connected', 'completed');
    return connectors_summary($u);
}

function connectors_disconnect_email(array $u): array
{
    try {
        broker('DELETE', '/connectors/email', null, key_scope_query());
    } catch (StepError $e) {
        api_fail(502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'connector_email_disconnected', 'completed');
    return connectors_summary($u);
}

function connectors_github_action(array $u, string $action, array $args): array
{
    try {
        return broker('POST', '/connectors/github/action', ['action' => $action, 'args' => $args], key_scope_query(), 25);
    } catch (StepError $e) {
        $code = $e->getCode();
        api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }
}

function connectors_email_list(array $u, int $limit = 8): array
{
    try {
        return broker('POST', '/connectors/email/list', ['limit' => $limit], key_scope_query(), 25);
    } catch (StepError $e) {
        $code = $e->getCode();
        api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }
}

function connectors_email_send(array $u, array $payload): array
{
    try {
        $res = broker('POST', '/connectors/email/send', $payload, key_scope_query(), 30);
    } catch (StepError $e) {
        $code = $e->getCode();
        api_fail($code >= 400 && $code < 500 ? $code : 502, $e->getMessage());
    }
    event($u['tenant_id'], null, 'connector_email_sent', 'completed');
    return $res;
}
