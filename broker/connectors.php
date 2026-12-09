<?php
declare(strict_types=1);
/*
 * Per-account external app connector secrets & live execution (GitHub PAT + Email SMTP/IMAP).
 * Credentials live exclusively inside SECRETS_DIR (0600, atomic rename under lock) and never leave broker.
 */

const CONNECTOR_IDS = ['github', 'email'];
const GITHUB_TOKEN_RE = '/^(gh[pous]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})$/';
const GITHUB_REPO_RE = '/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/';

function connector_id(string $id): string
{
    if (!in_array($id, CONNECTOR_IDS, true)) {
        fail(404, 'unknown connector');
    }
    return $id;
}

function connector_file(string $id, string $secretsDir = SECRETS_DIR, string $scope = ''): string
{
    return "$secretsDir/connector_" . scope_tag($scope) . "$id.json";
}

function connector_has_crlf(string $value): bool
{
    return preg_match('/[\r\n\0]/', $value) === 1;
}

function connector_is_public_ip(string $ip): bool
{
    return filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
}

/** Rejects localhost, single-label Docker service names, and private/reserved IPs to prevent SSRF. */
function connector_assert_public_host(string $host, ?callable $dnsResolver = null): string
{
    if (connector_has_crlf($host)) {
        fail(422, 'Invalid server hostname.');
    }
    $h = strtolower(trim($host));
    if ($h === '' || strlen($h) > 253) {
        fail(422, 'Invalid server hostname.');
    }
    $h = trim($h, '[]');
    if (filter_var($h, FILTER_VALIDATE_IP) !== false) {
        if (!connector_is_public_ip($h)) {
            fail(422, 'Private or internal network addresses are not allowed.');
        }
        return $h;
    }
    if ($h === 'localhost'
        || str_ends_with($h, '.localhost')
        || str_ends_with($h, '.local')
        || str_ends_with($h, '.internal')
        || !str_contains($h, '.')
        || !preg_match('/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/', $h)) {
        fail(422, 'Enter a valid public mail server hostname (e.g. smtp.gmail.com).');
    }
    $ips = $dnsResolver !== null ? $dnsResolver($h) : (@gethostbynamel($h) ?: []);
    if (is_array($ips) && $ips !== []) {
        foreach ($ips as $ip) {
            if (!is_string($ip) || !connector_is_public_ip($ip)) {
                fail(422, 'Mail server resolves to a private or internal address.');
            }
        }
    }
    return $h;
}

function write_connector_secret_atomic(string $target, array $payload, string $secretsDir = SECRETS_DIR): void
{
    $lock = @fopen("$secretsDir/.secrets.lock", 'c+');
    if ($lock === false) {
        throw new RuntimeException('Cannot open connector secrets lock');
    }
    try {
        if (!flock($lock, LOCK_EX)) {
            throw new RuntimeException('Cannot lock connector secrets');
        }
        $tmp = "$secretsDir/.connector.tmp." . bin2hex(random_bytes(6));
        $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($json === false || file_put_contents($tmp, $json) === false) {
            @unlink($tmp);
            throw new RuntimeException('Failed to write connector secret');
        }
        if (!chmod($tmp, 0600) || !rename($tmp, $target)) {
            @unlink($tmp);
            throw new RuntimeException('Failed to finalize connector secret');
        }
    } finally {
        @flock($lock, LOCK_UN);
        fclose($lock);
    }
}

function read_connector_secret(string $id, string $secretsDir = SECRETS_DIR, string $scope = ''): ?array
{
    $raw = @file_get_contents(connector_file($id, $secretsDir, $scope));
    if ($raw === false) {
        return null;
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : null;
}

function delete_connector_secret(string $id, string $secretsDir = SECRETS_DIR, string $scope = ''): void
{
    $lock = @fopen("$secretsDir/.secrets.lock", 'c+');
    if ($lock === false) {
        @unlink(connector_file($id, $secretsDir, $scope));
        return;
    }
    try {
        flock($lock, LOCK_EX);
        @unlink(connector_file($id, $secretsDir, $scope));
    } finally {
        @flock($lock, LOCK_UN);
        fclose($lock);
    }
}

/** Public connector status only: never returns tokens or passwords. */
function connectors_status(string $secretsDir = SECRETS_DIR, string $scope = ''): array
{
    $gh = read_connector_secret('github', $secretsDir, $scope);
    $em = read_connector_secret('email', $secretsDir, $scope);
    return [
        'github' => [
            'id' => 'github',
            'configured' => $gh !== null,
            'account' => $gh !== null ? ('@' . ($gh['login'] ?? 'github')) : null,
            'name' => $gh['name'] ?? null,
            'connected_at' => $gh['connected_at'] ?? null,
        ],
        'email' => [
            'id' => 'email',
            'configured' => $em !== null,
            'account' => $em['email'] ?? null,
            'smtp_host' => $em['smtp_host'] ?? null,
            'smtp_port' => isset($em['smtp_port']) ? (int)$em['smtp_port'] : null,
            'imap_host' => $em['imap_host'] ?? null,
            'imap_port' => isset($em['imap_port']) ? (int)$em['imap_port'] : null,
            'connected_at' => $em['connected_at'] ?? null,
        ],
    ];
}

// ---------------------------------------------------------------- GitHub PAT

function github_http_call(string $token, string $method, string $path, ?array $json = null, int $timeout = 15): array
{
    $url = 'https://api.github.com' . $path;
    $ch = curl_init($url);
    $headers = [
        'Authorization: Bearer ' . $token,
        'Accept: application/vnd.github+json',
        'User-Agent: AgentFactory/1.0',
        'X-GitHub-Api-Version: 2022-11-28',
    ];
    $opts = [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_CONNECTTIMEOUT => 6,
    ];
    if ($json !== null) {
        $headers[] = 'Content-Type: application/json';
        $opts[CURLOPT_POSTFIELDS] = json_encode($json, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }
    $opts[CURLOPT_HTTPHEADER] = $headers;
    curl_setopt_array($ch, $opts);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    $decoded = is_string($raw) ? json_decode($raw, true) : null;
    return [$code, is_array($decoded) ? $decoded : []];
}

/** @return array{login: string, name: string} */
function verify_github_token_live(string $token, ?callable $http = null): array
{
    $call = $http ?? 'github_http_call';
    [$code, $data] = $call($token, 'GET', '/user', null, 15);
    if ($code === 0 || $code >= 500) {
        fail(502, 'Could not reach GitHub to verify token. Try again.');
    }
    if ($code !== 200 || !is_string($data['login'] ?? null) || $data['login'] === '') {
        fail(422, 'GitHub rejected this Personal Access Token.');
    }
    return [
        'login' => (string)$data['login'],
        'name' => is_string($data['name'] ?? null) && $data['name'] !== '' ? $data['name'] : (string)$data['login'],
    ];
}

function store_github_connector(string $rawToken, ?callable $verify = null, string $secretsDir = SECRETS_DIR, string $scope = ''): array
{
    $token = trim($rawToken);
    if (!preg_match(GITHUB_TOKEN_RE, $token)) {
        fail(422, 'This does not look like a GitHub Personal Access Token (ghp_… or github_pat_…).');
    }
    $info = ($verify ?? 'verify_github_token_live')($token);
    write_connector_secret_atomic(connector_file('github', $secretsDir, $scope), [
        'id' => 'github',
        'token' => $token,
        'login' => $info['login'],
        'name' => $info['name'],
        'connected_at' => gmdate(DATE_ATOM),
    ], $secretsDir);
    return connectors_status($secretsDir, $scope)['github'];
}

function github_connector_action(string $action, array $args, string $secretsDir = SECRETS_DIR, string $scope = '', ?callable $http = null): array
{
    $cred = read_connector_secret('github', $secretsDir, $scope);
    if ($cred === null || !is_string($cred['token'] ?? null)) {
        fail(409, 'GitHub is not connected yet. Connect it in Connect apps first.');
    }
    $token = $cred['token'];
    $call = $http ?? 'github_http_call';

    switch ($action) {
        case 'list_repos':
            $limit = max(1, min(30, (int)($args['limit'] ?? 15)));
            [$code, $data] = $call($token, 'GET', "/user/repos?sort=updated&per_page=$limit", null, 15);
            if ($code !== 200) {
                fail($code >= 400 && $code < 500 ? 422 : 502, 'Could not list GitHub repositories.');
            }
            return [
                'account' => '@' . ($cred['login'] ?? ''),
                'repos' => array_map(fn($r) => [
                    'full_name' => (string)($r['full_name'] ?? ''),
                    'private' => (bool)($r['private'] ?? false),
                    'description' => (string)($r['description'] ?? ''),
                    'default_branch' => (string)($r['default_branch'] ?? 'main'),
                    'open_issues_count' => (int)($r['open_issues_count'] ?? 0),
                    'url' => (string)($r['html_url'] ?? ''),
                    'updated_at' => (string)($r['updated_at'] ?? ''),
                ], array_filter($data, 'is_array')),
            ];

        case 'list_issues':
            $repo = trim((string)($args['repo'] ?? ''));
            if (!preg_match(GITHUB_REPO_RE, $repo)) {
                fail(422, 'Specify repository as owner/repo.');
            }
            $state = in_array($args['state'] ?? 'open', ['open', 'closed', 'all'], true) ? (string)$args['state'] : 'open';
            $limit = max(1, min(30, (int)($args['limit'] ?? 15)));
            [$code, $data] = $call($token, 'GET', "/repos/$repo/issues?state=$state&per_page=$limit", null, 15);
            if ($code === 404) {
                fail(404, "Repository '$repo' was not found or is inaccessible.");
            }
            if ($code !== 200) {
                fail($code >= 400 && $code < 500 ? 422 : 502, 'Could not fetch issues from GitHub.');
            }
            return [
                'repo' => $repo,
                'issues' => array_map(fn($i) => [
                    'number' => (int)($i['number'] ?? 0),
                    'title' => (string)($i['title'] ?? ''),
                    'state' => (string)($i['state'] ?? ''),
                    'is_pr' => isset($i['pull_request']),
                    'author' => (string)($i['user']['login'] ?? ''),
                    'url' => (string)($i['html_url'] ?? ''),
                    'created_at' => (string)($i['created_at'] ?? ''),
                ], array_filter($data, 'is_array')),
            ];

        case 'create_issue':
            $repo = trim((string)($args['repo'] ?? ''));
            $title = trim((string)($args['title'] ?? ''));
            $bodyText = trim((string)($args['body'] ?? ''));
            if (!preg_match(GITHUB_REPO_RE, $repo)) {
                fail(422, 'Specify repository as owner/repo.');
            }
            if ($title === '' || mb_strlen($title) > 250) {
                fail(422, 'Issue title must be 1–250 characters.');
            }
            if (mb_strlen($bodyText) > 4000) {
                fail(422, 'Issue body must be under 4000 characters.');
            }
            [$code, $data] = $call($token, 'POST', "/repos/$repo/issues", ['title' => $title, 'body' => $bodyText], 15);
            if ($code === 404 || $code === 403) {
                fail($code, 'Token lacks permission to create issues in ' . $repo . '.');
            }
            if ($code < 200 || $code >= 300) {
                fail(502, 'GitHub failed to create the issue.');
            }
            return [
                'repo' => $repo,
                'number' => (int)($data['number'] ?? 0),
                'title' => (string)($data['title'] ?? $title),
                'state' => (string)($data['state'] ?? 'open'),
                'url' => (string)($data['html_url'] ?? ''),
            ];

        case 'read_file':
            $repo = trim((string)($args['repo'] ?? ''));
            $path = ltrim(trim((string)($args['path'] ?? '')), '/');
            $ref = trim((string)($args['ref'] ?? ''));
            if (!preg_match(GITHUB_REPO_RE, $repo)) {
                fail(422, 'Specify repository as owner/repo.');
            }
            if ($path === '' || str_contains($path, '..') || connector_has_crlf($path)) {
                fail(422, 'Specify a valid repository file path.');
            }
            $encodedPath = implode('/', array_map('rawurlencode', explode('/', $path)));
            $q = $ref !== '' ? '?ref=' . rawurlencode($ref) : '';
            [$code, $data] = $call($token, 'GET', "/repos/$repo/contents/$encodedPath$q", null, 15);
            if ($code === 404) {
                fail(404, "File '$path' not found in $repo.");
            }
            if ($code !== 200) {
                fail(502, 'Could not read file from GitHub.');
            }
            if (isset($data[0])) {
                return [
                    'repo' => $repo,
                    'path' => $path,
                    'type' => 'dir',
                    'entries' => array_map(fn($e) => ['name' => (string)($e['name'] ?? ''), 'type' => (string)($e['type'] ?? ''), 'path' => (string)($e['path'] ?? '')], array_slice($data, 0, 50)),
                ];
            }
            $content = '';
            if (($data['encoding'] ?? '') === 'base64' && is_string($data['content'] ?? null)) {
                $decoded = base64_decode(str_replace("\n", '', $data['content']), true);
                $content = is_string($decoded) ? mb_substr($decoded, 0, 12000) : '';
            }
            return [
                'repo' => $repo,
                'path' => $path,
                'type' => (string)($data['type'] ?? 'file'),
                'size' => (int)($data['size'] ?? 0),
                'url' => (string)($data['html_url'] ?? ''),
                'content' => broker_redact($content),
            ];

        default:
            fail(404, 'Unknown GitHub action.');
    }
}

// ---------------------------------------------------------------- Email (SMTP / IMAP)

/** @return array{email: string, password: string, smtp_host: string, smtp_port: int, imap_host: string, imap_port: int} */
function validate_email_connector_input(array $b, ?callable $dnsResolver = null): array
{
    $email = strtolower(trim((string)($b['email'] ?? '')));
    $password = (string)($b['password'] ?? '');
    $smtpHost = trim((string)($b['smtp_host'] ?? ''));
    $smtpPort = (int)($b['smtp_port'] ?? 465);
    $imapHost = trim((string)($b['imap_host'] ?? ''));
    $imapPort = (int)($b['imap_port'] ?? 993);

    if ($email === '' || connector_has_crlf($email) || filter_var($email, FILTER_VALIDATE_EMAIL) === false || strlen($email) > 160) {
        fail(422, 'Enter a valid email address.');
    }
    if (trim($password) === '' || strlen($password) > 300 || connector_has_crlf($password)) {
        fail(422, 'Enter the email password or App Password.');
    }
    $smtpHost = connector_assert_public_host($smtpHost, $dnsResolver);
    if (!in_array($smtpPort, [25, 465, 587, 2525], true)) {
        fail(422, 'SMTP port must be 465, 587, 25, or 2525.');
    }
    if ($imapHost !== '') {
        $imapHost = connector_assert_public_host($imapHost, $dnsResolver);
        if (!in_array($imapPort, [143, 993], true)) {
            fail(422, 'IMAP port must be 993 or 143.');
        }
    } else {
        $imapPort = 0;
    }

    return [
        'email' => $email,
        'password' => $password,
        'smtp_host' => $smtpHost,
        'smtp_port' => $smtpPort,
        'imap_host' => $imapHost,
        'imap_port' => $imapPort,
    ];
}

function curl_smtp_exec(array $cfg, ?string $to = null, ?string $rawMessage = null, ?string $customReq = null): void
{
    $scheme = $cfg['smtp_port'] === 465 ? 'smtps' : 'smtp';
    $ch = curl_init("$scheme://{$cfg['smtp_host']}:{$cfg['smtp_port']}");
    $opts = [
        CURLOPT_USERNAME => $cfg['email'],
        CURLOPT_PASSWORD => $cfg['password'],
        CURLOPT_USE_SSL => CURLUSESSL_ALL,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_CONNECTTIMEOUT => 8,
    ];
    if ($customReq !== null) {
        $opts[CURLOPT_CUSTOMREQUEST] = $customReq;
    }
    if ($to !== null && $rawMessage !== null) {
        $offset = 0;
        $len = strlen($rawMessage);
        $opts[CURLOPT_MAIL_FROM] = '<' . $cfg['email'] . '>';
        $opts[CURLOPT_MAIL_RCPT] = ['<' . $to . '>'];
        $opts[CURLOPT_UPLOAD] = true;
        $opts[CURLOPT_INFILESIZE] = $len;
        $opts[CURLOPT_READFUNCTION] = static function ($ch, $fp, int $max) use ($rawMessage, &$offset, $len): string {
            if ($offset >= $len) {
                return '';
            }
            $chunk = substr($rawMessage, $offset, $max);
            $offset += strlen($chunk);
            return $chunk;
        };
    }
    curl_setopt_array($ch, $opts);
    $res = curl_exec($ch);
    $errNo = curl_errno($ch);
    curl_close($ch);
    if ($res === false || $errNo !== 0) {
        if ($errNo === 67) {
            fail(422, 'SMTP authentication failed. Check your email and App Password.');
        }
        fail(502, 'Could not connect to SMTP server (' . $cfg['smtp_host'] . ':' . $cfg['smtp_port'] . ').');
    }
}

function curl_imap_exec(array $cfg, string $path, ?string $customReq = null): string
{
    if ($cfg['imap_host'] === '' || $cfg['imap_port'] <= 0) {
        fail(422, 'IMAP is not configured on this Email connection.');
    }
    $scheme = $cfg['imap_port'] === 993 ? 'imaps' : 'imap';
    $ch = curl_init("$scheme://{$cfg['imap_host']}:{$cfg['imap_port']}/$path");
    $opts = [
        CURLOPT_USERNAME => $cfg['email'],
        CURLOPT_PASSWORD => $cfg['password'],
        CURLOPT_USE_SSL => CURLUSESSL_ALL,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_CONNECTTIMEOUT => 8,
    ];
    if ($customReq !== null) {
        $opts[CURLOPT_CUSTOMREQUEST] = $customReq;
    }
    curl_setopt_array($ch, $opts);
    $res = curl_exec($ch);
    $errNo = curl_errno($ch);
    curl_close($ch);
    if (!is_string($res) || $errNo !== 0) {
        if ($errNo === 67) {
            fail(422, 'IMAP authentication failed. Check your email and App Password.');
        }
        fail(502, 'Could not connect to IMAP server (' . $cfg['imap_host'] . ':' . $cfg['imap_port'] . ').');
    }
    return $res;
}

function verify_email_connector_live(array $cfg): void
{
    curl_smtp_exec($cfg, null, null, 'NOOP');
    if ($cfg['imap_host'] !== '') {
        curl_imap_exec($cfg, 'INBOX', 'NOOP');
    }
}

function store_email_connector(array $rawBody, ?callable $verify = null, ?callable $dnsResolver = null, string $secretsDir = SECRETS_DIR, string $scope = ''): array
{
    $cfg = validate_email_connector_input($rawBody, $dnsResolver);
    ($verify ?? 'verify_email_connector_live')($cfg);
    write_connector_secret_atomic(connector_file('email', $secretsDir, $scope), $cfg + [
        'id' => 'email',
        'connected_at' => gmdate(DATE_ATOM),
    ], $secretsDir);
    return connectors_status($secretsDir, $scope)['email'];
}

function email_decode_header(string $value): string
{
    $clean = trim((string)preg_replace('/\r?\n\s+/', ' ', $value));
    if (function_exists('iconv_mime_decode')) {
        $decoded = @iconv_mime_decode($clean, ICONV_MIME_DECODE_CONTINUE_ON_ERROR, 'UTF-8');
        if (is_string($decoded) && $decoded !== '') {
            return $decoded;
        }
    }
    return $clean;
}

function email_parse_headers(string $raw): array
{
    $out = ['from' => '', 'to' => '', 'subject' => '', 'date' => ''];
    $unfolded = (string)preg_replace('/\r?\n[ \t]+/', ' ', $raw);
    foreach (preg_split('/\r?\n/', $unfolded) ?: [] as $line) {
        if (preg_match('/^(From|To|Subject|Date):\s*(.*)$/i', $line, $m)) {
            $out[strtolower($m[1])] = email_decode_header($m[2]);
        }
    }
    return $out;
}

function email_connector_list_recent(int $limit = 8, string $secretsDir = SECRETS_DIR, string $scope = '', ?callable $imapExec = null): array
{
    $cred = read_connector_secret('email', $secretsDir, $scope);
    if ($cred === null) {
        fail(409, 'Email is not connected yet. Connect it in Connect apps first.');
    }
    $call = $imapExec ?? 'curl_imap_exec';
    $limit = max(1, min(15, $limit));
    $searchRaw = $call($cred, 'INBOX', 'SEARCH ALL');
    if (!preg_match('/^\*\s+SEARCH\s*(.*)$/mi', $searchRaw, $m)) {
        return ['account' => $cred['email'], 'messages' => []];
    }
    $ids = array_values(array_filter(preg_split('/\s+/', trim($m[1])) ?: [], fn($x) => ctype_digit($x)));
    if ($ids === []) {
        return ['account' => $cred['email'], 'messages' => []];
    }
    $picked = array_reverse(array_slice($ids, -$limit));
    $messages = [];
    foreach ($picked as $seq) {
        $hdrRaw = $call($cred, "INBOX;MAILINDEX=$seq;SECTION=HEADER.FIELDS%20(FROM%20TO%20SUBJECT%20DATE)", null);
        $hdr = email_parse_headers($hdrRaw);
        $messages[] = [
            'seq' => (int)$seq,
            'from' => broker_redact($hdr['from']),
            'subject' => broker_redact($hdr['subject'] !== '' ? $hdr['subject'] : '(no subject)'),
            'date' => $hdr['date'],
        ];
    }
    return ['account' => $cred['email'], 'messages' => $messages];
}

function email_build_rfc5322(string $from, string $to, string $subject, string $bodyText): string
{
    $encodedSubj = '=?UTF-8?B?' . base64_encode($subject) . '?=';
    $normBody = str_replace(["\r\n", "\r"], "\n", $bodyText);
    $crlfBody = str_replace("\n", "\r\n", $normBody);
    return implode("\r\n", [
        'Date: ' . gmdate('D, d M Y H:i:s O'),
        "From: <$from>",
        "To: <$to>",
        "Subject: $encodedSubj",
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: 8bit',
        '',
        $crlfBody,
    ]);
}

function email_connector_send(array $args, string $secretsDir = SECRETS_DIR, string $scope = '', ?callable $smtpExec = null): array
{
    $cred = read_connector_secret('email', $secretsDir, $scope);
    if ($cred === null) {
        fail(409, 'Email is not connected yet. Connect it in Connect apps first.');
    }
    $to = trim((string)($args['to'] ?? ''));
    $subject = trim((string)($args['subject'] ?? ''));
    $bodyText = trim((string)($args['body'] ?? ''));
    if ($to === '' || connector_has_crlf($to) || filter_var($to, FILTER_VALIDATE_EMAIL) === false) {
        fail(422, 'Specify a valid recipient email address.');
    }
    if ($subject === '' || connector_has_crlf($subject) || mb_strlen($subject) > 200) {
        fail(422, 'Subject must be 1–200 characters on a single line.');
    }
    if ($bodyText === '' || mb_strlen($bodyText) > 10000) {
        fail(422, 'Email body must be 1–10000 characters.');
    }
    $rfc5322 = email_build_rfc5322($cred['email'], $to, $subject, $bodyText);
    ($smtpExec ?? 'curl_smtp_exec')($cred, $to, $rfc5322, null);
    return ['sent' => true, 'from' => $cred['email'], 'to' => $to, 'subject' => $subject];
}
