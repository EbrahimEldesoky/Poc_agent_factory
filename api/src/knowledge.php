<?php
declare(strict_types=1);

/*
 * Knowledge: files agents learn from, and knowledge circles.
 *
 *  - An agent has its own files (price lists, FAQs, procedures...).
 *  - A circle groups agents of the company. It has its own shared files, and (when "pool" is on) every
 *    member also learns the other members' own files. Each member also gets a roster of its teammates
 *    (name, job, how to reach them), so it can send a person to the colleague who knows best.
 *  - Everything an agent knows is written into its instructions file (AGENTS.md / SOUL.md) at deploy
 *    time, within a fixed budget, so it works for every agent, even one with no file tools.
 *  - Files are stored as extracted text only (never the original bytes). A change is learned on the
 *    agent's next deploy: the API compares a hash of what the agent would learn with what it learned.
 */

const KNOWLEDGE_AGENT_BUDGET = 40000;      // characters of documents written into one agent's instructions
const KNOWLEDGE_DOC_MAX_CHARS = 200000;    // characters kept from one file
const KNOWLEDGE_MAX_FILE_BYTES = 15728640; // 15 MB uploaded file
const KNOWLEDGE_MAX_BODY_BYTES = 23068672; // base64 of the file + JSON (~22 MB)
const KNOWLEDGE_MAX_DOCS = 150;            // per company
const KNOWLEDGE_MAX_CIRCLES = 30;          // per company
const KNOWLEDGE_MEMORY_MARK = '[memory-review]';  // starts the platform's request to an agent: never learned from
const KNOWLEDGE_MEMORY_SHOW = 60;          // facts listed per circle on the page
const KNOWLEDGE_MEMORY_PROMPT_FACTS = 80;  // newest facts written into one agent's instructions
const KNOWLEDGE_MEMORY_PROMPT_CHARS = 12000;
const KNOWLEDGE_MEMORY_INDEX_FACTS = 500;  // facts indexed for query-relevant recall on Hermes
const KNOWLEDGE_MEMORY_FACT_MAX = 300;
const KNOWLEDGE_MEMORY_INTERVAL = 20;      // seconds between two reviews of the same agent (was 180)
const KNOWLEDGE_MEMORY_QUIET = 8;          // seconds of silence before a conversation is reviewed (was 60)
const KNOWLEDGE_SYNC_BATCH = 25;           // max agents pushed concurrently per drain cycle
const KNOWLEDGE_SYNC_TIMEOUT = 20;         // per-agent broker timeout during parallel fan-out
const KNOWLEDGE_SYNC_MAX_ATTEMPTS = 8;     // exponential backoff retries before pausing as error
const KNOWLEDGE_SYNC_LEASE_SECONDS = 45;
const KNOWLEDGE_REVIEW_LEASE_SECONDS = 240;
const KNOWLEDGE_NOTIFY_CHANNEL = 'knowledge_sync';
const KNOWLEDGE_COLORS = ['violet', 'blue', 'teal', 'green', 'amber', 'rose'];
const KNOWLEDGE_TEXT_EXT = [
    'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'log', 'ini', 'html', 'htm',
    'rtf', 'sql', 'toml', 'conf', 'cfg', 'rst', 'adoc', 'tex',
    'py', 'js', 'ts', 'tsx', 'jsx', 'php', 'css', 'go', 'rs', 'sh', 'java', 'c', 'cpp', 'h',
];
const KNOWLEDGE_EXT = [...KNOWLEDGE_TEXT_EXT, 'pdf', 'docx', 'pptx', 'xlsx', 'odt'];

// ---------------------------------------------------------------- text extraction (pure)

/** Clean, UTF-8 text with normalized line breaks. */
function knowledge_clean_text(string $s): string
{
    if (str_starts_with($s, "\xEF\xBB\xBF")) {
        $s = substr($s, 3);
    } elseif (str_starts_with($s, "\xFF\xFE") || str_starts_with($s, "\xFE\xFF")) {
        $s = mb_convert_encoding(substr($s, 2), 'UTF-8', str_starts_with($s, "\xFF\xFE") ? 'UTF-16LE' : 'UTF-16BE');
    }
    if (!mb_check_encoding($s, 'UTF-8')) {
        $s = mb_convert_encoding($s, 'UTF-8', 'Windows-1252');
    }
    $s = str_replace(["\r\n", "\r"], "\n", $s);
    $s = preg_replace('/[^\P{C}\n\t]/u', '', $s) ?? '';
    $s = preg_replace('/[ \t]+\n/', "\n", $s) ?? '';
    $s = preg_replace("/\n{3,}/", "\n\n", $s) ?? '';
    return trim($s);
}

function knowledge_html_text(string $html): string
{
    $html = preg_replace('#<(script|style|noscript|svg)\b.*?</\1>#is', '', $html) ?? '';
    $html = preg_replace('#<(br|/p|/div|/li|/tr|/h[1-6]|/table|/section|/article)\b[^>]*>#i', "\n", $html) ?? '';
    $html = preg_replace('#<(td|th)\b[^>]*>#i', "\t", $html) ?? '';
    $html = preg_replace('#<li\b[^>]*>#i', '- ', $html) ?? '';
    return html_entity_decode(strip_tags($html), ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

function knowledge_rtf_text(string $rtf): string
{
    $rtf = preg_replace('/\\\\(par|line|tab)\b ?/i', "\n", $rtf) ?? $rtf;
    $rtf = preg_replace('/\{\\\\fonttbl.*?\}|\{\\\\colortbl.*?\}|\{\\\\stylesheet.*?\}|\{\\\\info.*?\}/s', '', $rtf) ?? $rtf;
    $rtf = preg_replace_callback('/\\\\u(-?\d+)\??/', function ($m) {
        $code = (int)$m[1];
        if ($code < 0) {
            $code += 65536;
        }
        return mb_chr($code, 'UTF-8') ?: '';
    }, $rtf) ?? $rtf;
    $rtf = preg_replace("/\\\\'([0-9a-fA-F]{2})/", ' ', $rtf) ?? $rtf;
    $rtf = preg_replace('/\\\\[a-zA-Z]+-?\d* ?/', '', $rtf) ?? $rtf;
    return str_replace(['{', '}'], '', $rtf);
}

/**
 * The files of a zip archive whose names match $pattern (name => bytes). Reads the central directory,
 * supports stored and deflated entries; caps what it inflates so a zip bomb cannot exhaust memory.
 */
function knowledge_zip_entries(string $zip, string $pattern, int $maxTotal = 20971520): array
{
    $eocd = strrpos($zip, "PK\x05\x06");
    if ($eocd === false || strlen($zip) < $eocd + 22) {
        throw new InvalidArgumentException('not a zip archive');
    }
    $e = unpack('vdisk/vcdDisk/vcountDisk/vcount/Vsize/Voffset', substr($zip, $eocd + 4, 16));
    $pos = $e['offset'];
    $out = [];
    $total = 0;
    for ($i = 0; $i < $e['count'] && $i < 5000; $i++) {
        if (substr($zip, $pos, 4) !== "PK\x01\x02") {
            break;
        }
        $h = unpack('vmade/vneed/vflags/vmethod/vtime/vdate/Vcrc/Vcsize/Vusize/vnlen/velen/vclen/vdisk/viattr/Veattr/Voffset', substr($zip, $pos + 4, 42));
        $name = substr($zip, $pos + 46, $h['nlen']);
        $pos += 46 + $h['nlen'] + $h['elen'] + $h['clen'];
        if (!preg_match($pattern, $name) || $h['usize'] > $maxTotal - $total) {
            continue;
        }
        $lh = unpack('vnlen/velen', substr($zip, $h['offset'] + 26, 4));
        $data = substr($zip, $h['offset'] + 30 + $lh['nlen'] + $lh['elen'], $h['csize']);
        $raw = match ($h['method']) {
            0 => $data,
            8 => @gzinflate($data, $maxTotal - $total),
            default => false,
        };
        if (is_string($raw)) {
            $out[$name] = $raw;
            $total += strlen($raw);
        }
    }
    return $out;
}

/** Text of an OOXML/ODF part: paragraphs and line breaks kept, tags removed. */
function knowledge_xml_text(string $xml, string $para = 'w:p'): string
{
    $xml = preg_replace('#<(w:tab|text:tab)\b[^>]*/>#', "\t", $xml) ?? '';
    $xml = preg_replace('#<(w:br|a:br|text:line-break)\b[^>]*/>#', "\n", $xml) ?? '';
    $xml = preg_replace('#</(' . preg_quote($para, '#') . '|text:p|text:h|a:p)>#', "\n", $xml) ?? '';
    return html_entity_decode(strip_tags($xml), ENT_QUOTES | ENT_XML1, 'UTF-8');
}

function knowledge_docx_text(string $bytes): string
{
    $parts = knowledge_zip_entries($bytes, '#^word/(document|footnotes)\.xml$#');
    if (!isset($parts['word/document.xml'])) {
        throw new InvalidArgumentException('no document in this .docx');
    }
    return knowledge_xml_text($parts['word/document.xml']);
}

function knowledge_odt_text(string $bytes): string
{
    $parts = knowledge_zip_entries($bytes, '#^content\.xml$#');
    if (!isset($parts['content.xml'])) {
        throw new InvalidArgumentException('no content in this .odt');
    }
    return knowledge_xml_text($parts['content.xml'], 'text:p');
}

function knowledge_pptx_text(string $bytes): string
{
    $parts = knowledge_zip_entries($bytes, '#^ppt/slides/slide\d+\.xml$#');
    uksort($parts, fn($a, $b) => (int)preg_replace('/\D/', '', $a) <=> (int)preg_replace('/\D/', '', $b));
    $out = [];
    $n = 0;
    foreach ($parts as $xml) {
        $out[] = "--- Slide " . (++$n) . " ---\n" . trim(knowledge_xml_text($xml, "a:p"));
    }
    return implode("\n", $out);
}

function knowledge_xlsx_text(string $bytes): string
{
    $parts = knowledge_zip_entries($bytes, '#^xl/(sharedStrings\.xml|worksheets/sheet\d+\.xml|workbook\.xml)$#');
    $shared = [];
    if (isset($parts['xl/sharedStrings.xml'])) {
        preg_match_all('#<si\b[^>]*>(.*?)</si>#s', $parts['xl/sharedStrings.xml'], $mm);
        foreach ($mm[1] as $si) {
            $shared[] = html_entity_decode(strip_tags($si), ENT_QUOTES | ENT_XML1, 'UTF-8');
        }
    }
    $names = [];
    if (isset($parts['xl/workbook.xml'])) {
        preg_match_all('#<sheet\b[^>]*\bname="([^"]*)"#', $parts['xl/workbook.xml'], $nm);
        $names = array_map(fn($n) => html_entity_decode($n, ENT_QUOTES | ENT_XML1, 'UTF-8'), $nm[1]);
    }
    $sheets = array_filter($parts, fn($k) => str_starts_with($k, 'xl/worksheets/'), ARRAY_FILTER_USE_KEY);
    uksort($sheets, fn($a, $b) => (int)preg_replace('/\D/', '', $a) <=> (int)preg_replace('/\D/', '', $b));
    $out = [];
    $i = 0;
    foreach ($sheets as $xml) {
        $out[] = '--- Sheet: ' . ($names[$i] ?? ('Sheet ' . ($i + 1))) . ' ---';
        $i++;
        preg_match_all('#<row\b[^>]*>(.*?)</row>#s', $xml, $rows);
        foreach ($rows[1] as $row) {
            preg_match_all('#<c\b([^>]*?)(?:/>|>(.*?)</c>)#s', $row, $cells, PREG_SET_ORDER);
            $vals = [];
            foreach ($cells as $c) {
                $attrs = $c[1];
                $inner = $c[2] ?? '';
                $v = preg_match('#<v>(.*?)</v>#s', $inner, $vm) ? $vm[1] : strip_tags($inner);
                if (preg_match('/\bt="s"/', $attrs)) {
                    $v = $shared[(int)$v] ?? '';
                } else {
                    $v = html_entity_decode($v, ENT_QUOTES | ENT_XML1, 'UTF-8');
                }
                $vals[] = trim($v);
            }
            if (array_filter($vals, fn($v) => $v !== '')) {
                $out[] = implode("\t", $vals);
            }
        }
    }
    return implode("\n", $out);
}

/** Decodes a PDF literal string body (between the parentheses). */
function knowledge_pdf_string(string $s): string
{
    return preg_replace_callback('/\\\\([nrtbf()\\\\]|[0-7]{1,3}|\r?\n)/', function ($m) {
        $c = $m[1];
        return match (true) {
            $c === 'n' => "\n", $c === 'r' => "\r", $c === 't' => "\t", $c === 'b', $c === 'f' => '',
            $c === '(' || $c === ')' || $c === '\\' => $c,
            ctype_digit($c) => chr(octdec($c) & 0xFF),
            default => '',
        };
    }, $s) ?? '';
}

/**
 * Best-effort text of a PDF made by a word processor (text operators in Flate or raw content streams).
 * Scanned PDFs and PDFs with custom font encodings have no readable text: the caller rejects them.
 */
function knowledge_pdf_text(string $pdf): string
{
    if (!str_starts_with(ltrim(substr($pdf, 0, 1024)), '%PDF')) {
        throw new InvalidArgumentException('not a PDF');
    }
    if (preg_match('#/Encrypt\b#', $pdf)) {
        throw new InvalidArgumentException('this PDF is password-protected');
    }
    preg_match_all('#<<((?:(?!>>).){0,600}?)>>\s*stream\r?\n#s', $pdf, $heads, PREG_OFFSET_CAPTURE);
    $text = [];
    $budget = 30 * 1024 * 1024;
    foreach ($heads[0] as $i => [$head, $off]) {
        $dict = $heads[1][$i][0];
        if (preg_match('#/Subtype\s*/(Image|XML)|/Type\s*/(XObject|XRef|ObjStm|Metadata)#', $dict)) {
            continue;
        }
        $start = $off + strlen($head);
        $end = strpos($pdf, 'endstream', $start);
        if ($end === false) {
            break;
        }
        $data = substr($pdf, $start, $end - $start);
        if (str_contains($dict, '/FlateDecode')) {
            $data = @gzuncompress(rtrim($data, "\r\n"), $budget) ?: @gzinflate(substr(rtrim($data, "\r\n"), 2), $budget) ?: '';
        } elseif (preg_match('#/Filter#', $dict)) {
            continue;
        }
        $budget -= strlen($data);
        if ($data === '' || $budget <= 0 || !preg_match('/\bBT\b/', $data)) {
            continue;
        }
        $page = '';
        preg_match_all('/\((?:[^()\\\\]|\\\\.|\((?:[^()\\\\]|\\\\.)*\))*\)|\[(?:[^\[\]\\\\]|\\\\.)*\]\s*TJ|\bT[dD*]\b|\bET\b|\'|"/s', $data, $tok);
        foreach ($tok[0] as $t) {
            if ($t[0] === '[') {
                preg_match_all('/\(((?:[^()\\\\]|\\\\.)*)\)|(-?\d+(?:\.\d+)?)/s', $t, $parts, PREG_SET_ORDER);
                foreach ($parts as $p) {
                    if (($p[1] ?? '') !== '' || !isset($p[2])) {
                        $page .= knowledge_pdf_string($p[1] ?? '');
                    } elseif ((float)$p[2] < -180) {
                        $page .= ' '; // a wide negative kerning gap is a space
                    }
                }
            } elseif ($t[0] === '(') {
                $page .= knowledge_pdf_string(substr($t, 1, -1));
            } elseif ($t === 'Td' || $t === 'TD' || $t === 'T*' || $t === "'" || $t === '"') {
                $page .= "\n";
            } elseif ($t === 'ET') {
                $page .= "\n";
            }
        }
        $text[] = $page;
    }
    $out = implode("\n", $text);
    // Text from a standard 8-bit font: decode as Windows-1252 when it is not valid UTF-8.
    return mb_check_encoding($out, 'UTF-8') ? $out : mb_convert_encoding($out, 'UTF-8', 'Windows-1252');
}

/** Whether extracted text looks like real words (and not font-encoding garbage). */
function knowledge_readable(string $text): bool
{
    $len = mb_strlen($text);
    if ($len < 20) {
        return false;
    }
    $letters = preg_match_all('/[\p{L}\p{N}\s.,;:!?،؛؟٪«»–—\/#*_+=|\'"()\-€$%]/u', $text);
    return $letters / $len > 0.85;
}

/**
 * The readable text of an uploaded file. Throws HttpError(422) with a message for the person when the
 * format is not supported or the file holds no readable text.
 */
function knowledge_extract(string $filename, string $bytes): string
{
    $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
    if (!in_array($ext, KNOWLEDGE_EXT, true)) {
        api_fail(422, 'This file type is not supported. Use PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx), OpenDocument (.odt), text, Markdown, CSV, JSON or HTML.');
    }
    if ($bytes === '') {
        api_fail(422, 'This file is empty.');
    }
    try {
        $text = match ($ext) {
            'pdf' => knowledge_pdf_text($bytes),
            'docx' => knowledge_docx_text($bytes),
            'pptx' => knowledge_pptx_text($bytes),
            'xlsx' => knowledge_xlsx_text($bytes),
            'odt' => knowledge_odt_text($bytes),
            'html', 'htm' => knowledge_html_text($bytes),
            'rtf' => knowledge_rtf_text($bytes),
            default => $bytes,
        };
    } catch (InvalidArgumentException $e) {
        api_fail(422, 'Could not read this file: ' . $e->getMessage() . '.');
    }
    if (in_array($ext, ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'log', 'ini'], true)
        && str_contains(substr($bytes, 0, 8000), "\0") && !str_starts_with($bytes, "\xFF\xFE") && !str_starts_with($bytes, "\xFE\xFF")) {
        api_fail(422, 'This file is not a text file.');
    }
    $text = knowledge_clean_text($text);
    if ($ext === 'pdf' && !knowledge_readable($text)) {
        api_fail(422, 'No readable text was found in this PDF (it may be scanned, or use special fonts). Save it as Word (.docx) or text and upload that instead.');
    }
    if ($text === '') {
        api_fail(422, 'No text was found in this file.');
    }
    return $text;
}

function knowledge_title_from(string $filename): string
{
    $t = trim(preg_replace('/[_\s]+/u', ' ', pathinfo($filename, PATHINFO_FILENAME)) ?? '');
    return mb_substr($t !== '' ? $t : 'Untitled', 0, 120);
}

// ---------------------------------------------------------------- what an agent learns (pure)

/** How to reach an agent, for its teammates' roster. */
function knowledge_contact(array $a): string
{
    $acct = ltrim((string)($a['channel_account'] ?? ''), '@');
    return preg_match('/^[A-Za-z0-9_]{5,32}$/', $acct) ? "Telegram @$acct (https://t.me/$acct)" : '';
}

/**
 * What one agent learns from the company data, within its budget.
 *
 * $data: ['agents' => [id => row], 'docs' => [rows with agent_id|circle_id, title, content],
 *         'circles' => [id => ['name', 'pool', 'agent_ids' => [...]]]]
 * Returns ['knowledge' => manifest part or null, 'used' => chars, 'docs' => [per-doc report]].
 * Order: the agent's own files, then its circles' shared files, then its teammates' pooled files;
 * a file that does not fit is cut (when enough room is left) or left out, and the report says so.
 */
function knowledge_compile(string $agentId, array $data, int $budget = KNOWLEDGE_AGENT_BUDGET): array
{
    $agents = $data['agents'];
    $docsBy = ['agent' => [], 'circle' => []];
    foreach ($data['docs'] as $d) {
        if (!empty($d['agent_id'])) {
            $docsBy['agent'][$d['agent_id']][] = $d;
        } elseif (!empty($d['circle_id'])) {
            $docsBy['circle'][$d['circle_id']][] = $d;
        }
    }
    $myCircles = array_filter($data['circles'], fn($c) => in_array($agentId, $c['agent_ids'], true));
    $candidates = [];
    foreach ($docsBy['agent'][$agentId] ?? [] as $d) {
        $candidates[] = [$d, 'own'];
    }
    foreach ($myCircles as $cid => $c) {
        foreach ($docsBy['circle'][$cid] ?? [] as $d) {
            $candidates[] = [$d, "shared in the circle \"{$c['name']}\""];
        }
    }
    $seen = [];
    foreach ($myCircles as $c) {
        if (!$c['pool']) {
            continue;
        }
        foreach ($c['agent_ids'] as $peer) {
            if ($peer === $agentId || !isset($agents[$peer]) || isset($seen[$peer])) {
                continue;
            }
            $seen[$peer] = true;
            foreach ($docsBy['agent'][$peer] ?? [] as $d) {
                $candidates[] = [$d, "from your teammate {$agents[$peer]['name']} (circle \"{$c['name']}\")"];
            }
        }
    }

    $docs = [];
    $report = [];
    $used = 0;
    $ids = [];
    $same = [];
    foreach ($candidates as [$d, $source]) {
        // A file shared into a circle is a copy: the same text is learned only once.
        $sig = md5((string)$d['content']);
        if (isset($ids[$d['id']]) || isset($same[$sig])) {
            continue;
        }
        $ids[$d['id']] = true;
        $same[$sig] = true;
        $content = (string)$d['content'];
        $len = mb_strlen($content);
        $left = $budget - $used;
        $status = 'full';
        if ($len > $left) {
            if ($left < 800) {
                $report[] = ['id' => $d['id'], 'title' => $d['title'], 'source' => $source, 'status' => 'left_out', 'chars' => 0];
                continue;
            }
            $content = rtrim(mb_substr($content, 0, $left - 60)) . "\n[… the rest of this document did not fit]";
            $status = 'cut';
        }
        $used += mb_strlen($content);
        $docs[] = ['title' => (string)$d['title'], 'source' => $source, 'content' => $content];
        $report[] = ['id' => $d['id'], 'title' => $d['title'], 'source' => $source, 'status' => $status, 'chars' => mb_strlen($content)];
    }

    $team = [];
    $teamIds = [];
    foreach ($myCircles as $c) {
        foreach ($c['agent_ids'] as $peer) {
            if ($peer === $agentId || !isset($agents[$peer])) {
                continue;
            }
            $teamIds[$peer][] = $c['name'];
        }
    }
    foreach ($teamIds as $peer => $circleNames) {
        $p = $agents[$peer];
        $team[] = ['name' => (string)$p['name'], 'job' => (string)$p['job'], 'contact' => knowledge_contact($p), 'circles' => array_values(array_unique($circleNames))];
    }
    usort($team, fn($a, $b) => strcasecmp($a['name'], $b['name']));

    $k = null;
    if ($docs !== [] || $team !== []) {
        $k = ['docs' => $docs, 'team' => $team, 'circles' => array_values(array_map(fn($c) => $c['name'], $myCircles))];
    }
    return ['knowledge' => $k, 'used' => $used, 'docs' => $report];
}

/** A fingerprint of what an agent learns ('' when nothing). */
function knowledge_hash(?array $k): string
{
    return $k === null ? '' : hash('sha256', json_encode($k, JSON_UNESCAPED_UNICODE));
}

// ---------------------------------------------------------------- database

/** Everything the company's agents can learn, in the shape knowledge_compile() reads. */
function knowledge_bool(mixed $v): bool
{
    return $v === true || $v === 't' || $v === 'true' || $v === 1 || $v === '1';
}

function knowledge_tenant_data(string $tenantId): array
{
    $agents = [];
    foreach (q("SELECT id, name, job, channel_account, state, knowledge_hash FROM agents WHERE tenant_id=? AND state <> 'deleted' ORDER BY created_at", $tenantId) as $a) {
        $agents[$a['id']] = $a;
    }
    $docs = q('SELECT id, agent_id, circle_id, title, filename, content, chars, created_at FROM knowledge_docs WHERE tenant_id=? ORDER BY created_at', $tenantId);
    $docs = array_values(array_filter($docs, fn($d) => empty($d['agent_id']) || isset($agents[$d['agent_id']])));
    $circles = [];
    foreach (q('SELECT id, name, color, pool, memory, memory_personal, live FROM knowledge_circles WHERE tenant_id=? ORDER BY created_at', $tenantId) as $c) {
        $circles[$c['id']] = ['name' => $c['name'], 'color' => $c['color'], 'pool' => knowledge_bool($c['pool']),
            'memory' => knowledge_bool($c['memory'] ?? false), 'memory_personal' => knowledge_bool($c['memory_personal'] ?? false),
            'live' => knowledge_bool($c['live'] ?? true), 'agent_ids' => []];
    }
    foreach (q('SELECT circle_id, agent_id FROM knowledge_circle_agents WHERE tenant_id=?', $tenantId) as $r) {
        if (isset($circles[$r['circle_id']]) && isset($agents[$r['agent_id']])) {
            $circles[$r['circle_id']]['agent_ids'][] = $r['agent_id'];
        }
    }
    return ['agents' => $agents, 'docs' => $docs, 'circles' => $circles];
}

/** The manifest part for an agent being deployed (null when it learns nothing). */
function knowledge_for_agent(string $tenantId, string $agentId): ?array
{
    return knowledge_compile($agentId, knowledge_tenant_data($tenantId))['knowledge'];
}

function knowledge_doc_out(array $d): array
{
    return [
        'id' => $d['id'], 'title' => $d['title'], 'filename' => $d['filename'], 'chars' => (int)$d['chars'],
        'created_at' => $d['created_at'], 'agent_id' => $d['agent_id'] ?: null, 'circle_id' => $d['circle_id'] ?: null,
    ];
}

/** The Knowledge page: circles, each agent's files, what each agent learns and whether it is up to date. */
function knowledge_overview(array $u): array
{
    $data = knowledge_tenant_data($u['tenant_id']);
    $visible = array_filter($data['agents'], fn($a) => agent_visible_to($a + ['tenant_id' => $u['tenant_id']], $u));
    $manager = is_manager($u);
    $agentsOut = [];
    $reviews = [];
    foreach (q('SELECT c.agent_id, c.reviewed_at, c.error FROM knowledge_memory_cursor c JOIN agents a ON a.id = c.agent_id WHERE a.tenant_id=?', $u['tenant_id']) as $r) {
        $reviews[$r['agent_id']] = $r;
    }
    $syncRows = [];
    foreach (q('SELECT agent_id, version, synced_version, status, attempts, last_error, last_synced_at, updated_at FROM knowledge_sync_queue WHERE tenant_id=?', $u['tenant_id']) as $s) {
        $syncRows[$s['agent_id']] = $s;
    }
    foreach ($visible as $id => $a) {
        $c = knowledge_compile($id, $data);
        $inMemory = (bool)array_filter($data['circles'], fn($ci) => $ci['memory'] && in_array($id, $ci['agent_ids'], true));
        $learned = (string)($a['knowledge_hash'] ?? '');
        $sr = $syncRows[$id] ?? null;
        $syncOut = $inMemory ? [
            'status' => $sr['status'] ?? 'synced',
            'pending' => $sr ? (int)$sr['version'] > (int)$sr['synced_version'] : false,
            'attempts' => (int)($sr['attempts'] ?? 0),
            'error' => $sr['last_error'] ?? null,
            'last_synced_at' => $sr['last_synced_at'] ?? null,
        ] : null;
        $agentsOut[] = [
            'id' => $id, 'name' => $a['name'], 'job' => $a['job'], 'state' => $a['state'],
            'used' => $c['used'], 'budget' => KNOWLEDGE_AGENT_BUDGET, 'learns' => $c['docs'],
            'teammates' => count($c['knowledge']['team'] ?? []),
            'up_to_date' => $learned === knowledge_hash($c['knowledge']),
            'docs' => array_values(array_map('knowledge_doc_out', array_filter($data['docs'], fn($d) => ($d['agent_id'] ?? '') === $id))),
            'memory' => $inMemory ? [
                'reviewed_at' => $reviews[$id]['reviewed_at'] ?? null,
                'error' => $reviews[$id]['error'] ?? null,
                'sync' => $syncOut,
            ] : null,
        ];
    }
    $facts = [];
    foreach (q('SELECT m.id, m.circle_id, m.agent_id, m.fact, m.hidden_from, m.created_at, a.name AS agent_name FROM knowledge_memories m
                LEFT JOIN agents a ON a.id = m.agent_id WHERE m.tenant_id=? ORDER BY m.created_at DESC', $u['tenant_id']) as $f) {
        $circleMembers = $data['circles'][$f['circle_id']]['agent_ids'] ?? [];
        $hidden = array_values(array_intersect(knowledge_hidden_ids($f['hidden_from'] ?? null), $circleMembers));
        $facts[$f['circle_id']][] = [
            'id' => $f['id'], 'fact' => $f['fact'], 'by' => $f['agent_name'],
            'hidden_from' => $hidden, 'created_at' => $f['created_at'],
        ];
    }
    $circlesOut = [];
    foreach ($data['circles'] as $cid => $c) {
        if (!$manager && !array_intersect($c['agent_ids'], array_keys($visible))) {
            continue;
        }
        $syncCounts = ['synced' => 0, 'pending' => 0, 'error' => 0];
        foreach ($c['agent_ids'] as $aid) {
            $sr = $syncRows[$aid] ?? null;
            if (!$sr || ($sr['status'] === 'synced' && (int)$sr['version'] <= (int)$sr['synced_version'])) {
                $syncCounts['synced']++;
            } elseif ($sr['status'] === 'error') {
                $syncCounts['error']++;
            } else {
                $syncCounts['pending']++;
            }
        }
        $circlesOut[] = [
            'id' => $cid, 'name' => $c['name'], 'color' => $c['color'], 'pool' => $c['pool'], 'memory' => $c['memory'], 'memory_personal' => $c['memory_personal'],
            'live' => $c['live'],
            'facts' => array_slice($facts[$cid] ?? [], 0, KNOWLEDGE_MEMORY_SHOW), 'facts_total' => count($facts[$cid] ?? []),
            'agents' => array_values(array_map(fn($id) => ['id' => $id, 'name' => $data['agents'][$id]['name']], $c['agent_ids'])),
            'docs' => array_values(array_map('knowledge_doc_out', array_filter($data['docs'], fn($d) => ($d['circle_id'] ?? '') === $cid))),
            'sync' => $syncCounts,
        ];
    }
    return [
        'circles' => $circlesOut, 'agents' => $agentsOut, 'can_manage_circles' => $manager,
        'budget' => KNOWLEDGE_AGENT_BUDGET, 'colors' => KNOWLEDGE_COLORS,
        'max_file_mb' => (int)(KNOWLEDGE_MAX_FILE_BYTES / 1048576), 'extensions' => KNOWLEDGE_EXT,
    ];
}

/** Text of a new document from the request: an uploaded file (base64) or a written note. */
function knowledge_doc_input(array $b): array
{
    $title = trim((string)($b['title'] ?? ''));
    if (isset($b['data_base64'])) {
        $filename = trim(basename(str_replace('\\', '/', (string)($b['filename'] ?? ''))));
        if ($filename === '' || mb_strlen($filename) > 200) {
            api_fail(422, 'filename: the name of the uploaded file');
        }
        $bytes = base64_decode((string)$b['data_base64'], true);
        if ($bytes === false) {
            api_fail(422, 'The file could not be read.');
        }
        if (strlen($bytes) > KNOWLEDGE_MAX_FILE_BYTES) {
            api_fail(413, 'This file is larger than ' . (KNOWLEDGE_MAX_FILE_BYTES / 1048576) . ' MB.');
        }
        $text = knowledge_extract($filename, $bytes);
        $title = $title !== '' ? $title : knowledge_title_from($filename);
    } else {
        $text = knowledge_clean_text((string)($b['text'] ?? ''));
        if ($text === '') {
            api_fail(422, 'Write the note, or choose a file.');
        }
        if ($title === '') {
            api_fail(422, 'Give the note a title.');
        }
        $filename = '';
    }
    if (mb_strlen($title) > 120) {
        api_fail(422, 'The title is too long (120 characters at most).');
    }
    if (mb_strlen($text) > KNOWLEDGE_DOC_MAX_CHARS) {
        $text = mb_substr($text, 0, KNOWLEDGE_DOC_MAX_CHARS);
    }
    return [$title, $filename, $text];
}

function knowledge_add_doc(array $u, ?string $agentId, ?string $circleId, array $b): array
{
    if ($agentId !== null) {
        if (!is_uuid($agentId)) {
            api_fail(404, 'Agent not found');
        }
        assert_agent_access(q1("SELECT * FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted'", $agentId, $u['tenant_id']), $u);
    } else {
        require_manager($u, 'add files to a knowledge circle');
        knowledge_circle_row($u, (string)$circleId);
    }
    if ((int)(q1('SELECT count(*) AS n FROM knowledge_docs WHERE tenant_id=?', $u['tenant_id'])['n'] ?? 0) >= KNOWLEDGE_MAX_DOCS) {
        api_fail(409, 'Your company already has ' . KNOWLEDGE_MAX_DOCS . ' knowledge files. Remove some before adding more.');
    }
    [$title, $filename, $text] = knowledge_doc_input($b);
    $id = uuid4();
    q(
        'INSERT INTO knowledge_docs(id, tenant_id, agent_id, circle_id, title, filename, content, chars, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
        $id, $u['tenant_id'], $agentId, $circleId, $title, $filename, $text, mb_strlen($text), $u['id'] ?? null
    );
    $row = q1('SELECT id, agent_id, circle_id, title, filename, chars, created_at FROM knowledge_docs WHERE id=?', $id);
    return ['doc' => knowledge_doc_out($row), 'preview' => mb_substr($text, 0, 400)];
}

function knowledge_doc_row(array $u, string $docId): array
{
    $d = is_uuid($docId) ? q1('SELECT * FROM knowledge_docs WHERE id=? AND tenant_id=?', $docId, $u['tenant_id']) : null;
    if (!$d) {
        api_fail(404, 'File not found');
    }
    if (!empty($d['agent_id'])) {
        assert_agent_access(q1('SELECT * FROM agents WHERE id=? AND tenant_id=?', $d['agent_id'], $u['tenant_id']), $u, 'File not found');
    } elseif (!is_manager($u)) {
        $mine = q(
            'SELECT 1 FROM knowledge_circle_agents ca JOIN agent_members m ON m.agent_id = ca.agent_id WHERE ca.circle_id=? AND m.user_id=? LIMIT 1',
            $d['circle_id'], $u['id'] ?? ''
        );
        if (!$mine) {
            api_fail(404, 'File not found');
        }
    }
    return $d;
}

function knowledge_doc_get(array $u, string $docId): array
{
    $d = knowledge_doc_row($u, $docId);
    return knowledge_doc_out($d) + ['content' => $d['content']];
}

function knowledge_delete_doc(array $u, string $docId): array
{
    $d = knowledge_doc_row($u, $docId);
    if (!empty($d['circle_id'])) {
        require_manager($u, 'remove files from a knowledge circle');
    }
    q('DELETE FROM knowledge_docs WHERE id=? AND tenant_id=?', $d['id'], $u['tenant_id']);
    return ['ok' => true];
}

function knowledge_circle_row(array $u, string $id): array
{
    $c = is_uuid($id) ? q1('SELECT * FROM knowledge_circles WHERE id=? AND tenant_id=?', $id, $u['tenant_id']) : null;
    if (!$c) {
        api_fail(404, 'Circle not found');
    }
    return $c;
}

/** The agents of a circle, checked against the company (ids of non-deleted agents). */
function knowledge_circle_agents_in(array $u, mixed $raw): array
{
    if (!is_array($raw) || count($raw) > 100) {
        api_fail(422, 'agents: a list of agent ids');
    }
    $ids = array_values(array_unique(array_map('strval', $raw)));
    foreach ($ids as $id) {
        if (!is_uuid($id) || !q1("SELECT 1 FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted'", $id, $u['tenant_id'])) {
            api_fail(422, 'One of the chosen agents does not exist.');
        }
    }
    return $ids;
}

function knowledge_circle_fields(array $b, bool $partial): array
{
    $f = [];
    if (!$partial || array_key_exists('name', $b)) {
        $name = trim(preg_replace('/\s+/u', ' ', (string)($b['name'] ?? '')) ?? '');
        if (mb_strlen($name) < 2 || mb_strlen($name) > 40) {
            api_fail(422, 'Give the circle a name (2 to 40 characters).');
        }
        $f['name'] = $name;
    }
    if (array_key_exists('color', $b) || !$partial) {
        $color = (string)($b['color'] ?? KNOWLEDGE_COLORS[0]);
        $f['color'] = in_array($color, KNOWLEDGE_COLORS, true) ? $color : KNOWLEDGE_COLORS[0];
    }
    if (array_key_exists('pool', $b) || !$partial) {
        $f['pool'] = ($b['pool'] ?? true) !== false;
    }
    if (array_key_exists('memory', $b) || !$partial) {
        $f['memory'] = ($b['memory'] ?? false) === true;
    }
    if (array_key_exists('memory_personal', $b) || !$partial) {
        $f['memory_personal'] = ($b['memory_personal'] ?? false) === true;
    }
    if (array_key_exists('live', $b) || !$partial) {
        $f['live'] = ($b['live'] ?? true) !== false;
    }
    return $f;
}

function knowledge_set_circle_agents(array $u, string $circleId, array $ids): void
{
    q('DELETE FROM knowledge_circle_agents WHERE circle_id=? AND tenant_id=?', $circleId, $u['tenant_id']);
    foreach ($ids as $aid) {
        q('INSERT INTO knowledge_circle_agents(circle_id, agent_id, tenant_id) VALUES (?,?,?) ON CONFLICT DO NOTHING', $circleId, $aid, $u['tenant_id']);
    }
}

function knowledge_circle_create(array $u, array $b): array
{
    require_manager($u, 'create knowledge circles');
    $f = knowledge_circle_fields($b, false);
    $ids = knowledge_circle_agents_in($u, $b['agents'] ?? []);
    $importIds = [];
    if (array_key_exists('import_memory_ids', $b) && $b['import_memory_ids'] !== null) {
        if (!is_array($b['import_memory_ids']) || count($b['import_memory_ids']) > 500) {
            api_fail(422, 'import_memory_ids: a list of shared memory ids');
        }
        foreach ($b['import_memory_ids'] as $mid) {
            $mid = is_string($mid) ? trim($mid) : '';
            if (!is_uuid($mid)) {
                api_fail(422, 'One of the selected shared facts is invalid.');
            }
            $importIds[$mid] = true;
        }
        $importIds = array_keys($importIds);
    }
    // Facts an agent recalled from its conversations (never stored before): added to the new circle.
    $newFacts = [];
    if (array_key_exists('new_facts', $b) && $b['new_facts'] !== null) {
        if (!is_array($b['new_facts']) || count($b['new_facts']) > 200) {
            api_fail(422, 'new_facts: a list of facts');
        }
        foreach ($b['new_facts'] as $nf) {
            $text = trim(preg_replace('/\s+/u', ' ', (string)(is_array($nf) ? ($nf['fact'] ?? '') : '')) ?? '');
            $src = is_array($nf) && is_string($nf['agent_id'] ?? null) && is_uuid($nf['agent_id']) ? $nf['agent_id'] : null;
            if (mb_strlen($text) < 3 || mb_strlen($text) > KNOWLEDGE_MEMORY_FACT_MAX) {
                api_fail(422, 'One of the selected facts is empty or too long.');
            }
            if ($src !== null && !q1('SELECT 1 FROM agents WHERE id=? AND tenant_id=?', $src, $u['tenant_id'])) {
                api_fail(422, 'One of the selected facts comes from an unknown agent.');
            }
            $newFacts[] = ['fact' => $text, 'agent_id' => $src, 'personal' => is_array($nf) && ($nf['personal'] ?? false) === true];
        }
    }
    // Files chosen from what the agents know: copied into the new circle's files.
    $importDocIds = [];
    if (array_key_exists('import_doc_ids', $b) && $b['import_doc_ids'] !== null) {
        if (!is_array($b['import_doc_ids']) || count($b['import_doc_ids']) > 100) {
            api_fail(422, 'import_doc_ids: a list of knowledge file ids');
        }
        foreach ($b['import_doc_ids'] as $did) {
            $did = is_string($did) ? trim($did) : '';
            if (!is_uuid($did)) {
                api_fail(422, 'One of the selected files is invalid.');
            }
            $importDocIds[$did] = true;
        }
        $importDocIds = array_keys($importDocIds);
        $count = (int)(q1('SELECT count(*) AS n FROM knowledge_docs WHERE tenant_id=?', $u['tenant_id'])['n'] ?? 0);
        if ($count + count($importDocIds) > KNOWLEDGE_MAX_DOCS) {
            api_fail(409, 'Your company already has ' . KNOWLEDGE_MAX_DOCS . ' knowledge files. Remove some before sharing more.');
        }
    }
    if ((int)(q1('SELECT count(*) AS n FROM knowledge_circles WHERE tenant_id=?', $u['tenant_id'])['n'] ?? 0) >= KNOWLEDGE_MAX_CIRCLES) {
        api_fail(409, 'Your company already has ' . KNOWLEDGE_MAX_CIRCLES . ' circles.');
    }
    if (q1('SELECT 1 FROM knowledge_circles WHERE tenant_id=? AND lower(name)=lower(?)', $u['tenant_id'], $f['name'])) {
        api_fail(409, 'A circle with this name already exists.');
    }
    $id = uuid4();
    $docsCopied = 0;
    $imported = tx(function () use ($u, $id, $f, $ids, $importIds, $importDocIds, $newFacts, &$docsCopied): int {
        q('INSERT INTO knowledge_circles(id, tenant_id, name, color, pool, memory, memory_personal, live, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
            $id, $u['tenant_id'], $f['name'], $f['color'], $f['pool'], $f['memory'], $f['memory_personal'], $f['live'], $u['id'] ?? null);
        knowledge_set_circle_agents($u, $id, $ids);
        if ($importDocIds !== []) {
            $ph = implode(',', array_fill(0, count($importDocIds), '?'));
            foreach (q("SELECT title, filename, content, chars FROM knowledge_docs WHERE tenant_id=? AND id IN ($ph) ORDER BY created_at", $u['tenant_id'], ...$importDocIds) as $d) {
                q('INSERT INTO knowledge_docs(id, tenant_id, agent_id, circle_id, title, filename, content, chars, created_by) VALUES (?,?,NULL,?,?,?,?,?,?)',
                    uuid4(), $u['tenant_id'], $id, $d['title'], $d['filename'], $d['content'], (int)$d['chars'], $u['id'] ?? null);
                $docsCopied++;
            }
        }
        $importedCount = 0;
        foreach ($newFacts as $nf) {
            $fk = knowledge_fact_key($nf['fact']);
            if ($fk === '') {
                continue;
            }
            $done = q(
                'INSERT INTO knowledge_memories(id, tenant_id, circle_id, agent_id, fact, fact_key, personal, created_by)
                 VALUES (?,?,?,?,?,?,?,?)
                 ON CONFLICT (circle_id, fact_key) WHERE fact_key <> \'\' DO NOTHING RETURNING id',
                uuid4(), $u['tenant_id'], $id, $nf['agent_id'], $nf['fact'], $fk, $nf['personal'], $u['id'] ?? null
            );
            $importedCount += count($done);
        }
        if ($importIds !== []) {
            $ph = implode(',', array_fill(0, count($importIds), '?'));
            $srcFacts = q(
                "SELECT id, agent_id, fact, fact_key, personal FROM knowledge_memories WHERE tenant_id=? AND id IN ($ph) ORDER BY created_at ASC",
                $u['tenant_id'], ...$importIds
            );
            $seenKeys = [];
            foreach ($srcFacts as $sf) {
                $fk = ($sf['fact_key'] ?? '') !== '' ? (string)$sf['fact_key'] : knowledge_fact_key((string)$sf['fact']);
                if ($fk !== '' && isset($seenKeys[$fk])) {
                    continue;
                }
                if ($fk !== '') {
                    $seenKeys[$fk] = true;
                }
                q(
                    'INSERT INTO knowledge_memories(id, tenant_id, circle_id, agent_id, fact, fact_key, personal, created_by)
                     VALUES (?,?,?,?,?,?,?,?)
                     ON CONFLICT (circle_id, fact_key) WHERE fact_key <> \'\' DO NOTHING',
                    uuid4(), $u['tenant_id'], $id, $sf['agent_id'] ?: null, (string)$sf['fact'], $fk, knowledge_bool($sf['personal'] ?? false), $u['id'] ?? null
                );
                $importedCount++;
            }
        }
        if ($f['memory'] && $f['live']) {
            $importedCount += knowledge_circle_bootstrap($u['tenant_id'], $id, $ids, $f['memory_personal']);
        }
        if ($f['memory'] || $importedCount > 0) {
            knowledge_enqueue_sync($u['tenant_id'], $ids, false);
        }
        return $importedCount;
    });
    if (($f['memory'] || $imported > 0) && $ids !== []) {
        knowledge_notify_sync();
    }
    return ['id' => $id, 'imported_facts' => $imported, 'imported_files' => $docsCopied,
        'sync_queued' => ($f['memory'] || $imported > 0) ? count($ids) : 0];
}

function knowledge_circle_update(array $u, string $id, array $b): array
{
    require_manager($u, 'change knowledge circles');
    $c = knowledge_circle_row($u, $id);
    $f = knowledge_circle_fields($b, true);
    if (isset($f['name']) && q1('SELECT 1 FROM knowledge_circles WHERE tenant_id=? AND lower(name)=lower(?) AND id<>?', $u['tenant_id'], $f['name'], $c['id'])) {
        api_fail(409, 'A circle with this name already exists.');
    }
    $affected = tx(function () use ($u, $c, $f, $b): array {
        foreach ($f as $k => $v) {
            q("UPDATE knowledge_circles SET $k=? WHERE id=? AND tenant_id=?", $v, $c['id'], $u['tenant_id']);
        }
        $before = array_column(q('SELECT agent_id FROM knowledge_circle_agents WHERE circle_id=?', $c['id']), 'agent_id');
        if (array_key_exists('agents', $b)) {
            knowledge_set_circle_agents($u, $c['id'], knowledge_circle_agents_in($u, $b['agents']));
        }
        $after = array_column(q('SELECT agent_id FROM knowledge_circle_agents WHERE circle_id=?', $c['id']), 'agent_id');
        $isLive = ($f['memory'] ?? knowledge_bool($c['memory'])) && ($f['live'] ?? knowledge_bool($c['live'] ?? true));
        if ($isLive) {
            $wasLive = knowledge_bool($c['memory']) && knowledge_bool($c['live'] ?? true);
            // Newly added members (or everyone, if it just became live) share what they already know.
            $joining = $wasLive ? array_values(array_diff($after, $before)) : $after;
            knowledge_circle_bootstrap($u['tenant_id'], $c['id'], $joining, $f['memory_personal'] ?? knowledge_bool($c['memory_personal']));
            knowledge_memory_start($after);
        }
        $all = array_values(array_unique([...$before, ...$after]));
        // Who knows what changed: queue async shared-memory rewrite for every agent that was or is in the circle.
        knowledge_enqueue_sync($u['tenant_id'], $all, false);
        return $all;
    });
    if ($affected !== []) {
        knowledge_notify_sync();
    }
    return ['ok' => true, 'sync_queued' => count($affected)];
}

function knowledge_circle_delete(array $u, string $id): array
{
    require_manager($u, 'delete knowledge circles');
    $c = knowledge_circle_row($u, $id);
    $members = tx(function () use ($u, $c): array {
        $members = array_column(q('SELECT agent_id FROM knowledge_circle_agents WHERE circle_id=?', $c['id']), 'agent_id');
        q('DELETE FROM knowledge_circle_agents WHERE circle_id=?', $c['id']);
        q('DELETE FROM knowledge_memories WHERE circle_id=? AND tenant_id=?', $c['id'], $u['tenant_id']);
        q('DELETE FROM knowledge_docs WHERE circle_id=? AND tenant_id=?', $c['id'], $u['tenant_id']);
        q('DELETE FROM knowledge_circles WHERE id=? AND tenant_id=?', $c['id'], $u['tenant_id']);
        knowledge_enqueue_sync($u['tenant_id'], $members, false);
        return $members;
    });
    if ($members !== []) {
        knowledge_notify_sync();
    }
    return ['ok' => true, 'sync_queued' => count($members)];
}

/**
 * Everything an agent knows, to choose what to share in a new circle: the shared facts it knows (its
 * memory circles, minus those hidden from it, plus what it learned itself) and the files it learns
 * (its own, its circles', and its teammates' own files in circles that pool them).
 */
function knowledge_agent_known(array $u, string $agentId): array
{
    require_manager($u, 'share what agents know');
    $a = is_uuid($agentId) ? q1("SELECT id, name FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted'", $agentId, $u['tenant_id']) : null;
    if (!$a) {
        api_fail(404, 'Agent not found');
    }
    $facts = [];
    $seen = [];
    foreach (q(
        "SELECT m.id, m.fact, m.fact_key, m.personal, m.hidden_from, m.created_at, c.name AS circle, c.color, b.name AS by_name
         FROM knowledge_memories m JOIN knowledge_circles c ON c.id = m.circle_id LEFT JOIN agents b ON b.id = m.agent_id
         WHERE m.tenant_id = ? AND (m.agent_id = ? OR (c.memory AND EXISTS (
           SELECT 1 FROM knowledge_circle_agents ca WHERE ca.circle_id = m.circle_id AND ca.agent_id = ?)))
         ORDER BY m.created_at DESC LIMIT 1000",
        $u['tenant_id'], $a['id'], $a['id']
    ) as $r) {
        if (in_array($a['id'], knowledge_hidden_ids($r['hidden_from'] ?? null), true)) {
            continue;
        }
        $k = ($r['fact_key'] ?? '') !== '' ? $r['fact_key'] : knowledge_fact_key((string)$r['fact']);
        if (isset($seen[$k])) {
            continue;
        }
        $seen[$k] = true;
        $facts[] = ['id' => $r['id'], 'fact' => $r['fact'], 'by' => $r['by_name'], 'circle' => $r['circle'], 'color' => $r['color'],
            'personal' => knowledge_bool($r['personal'] ?? false), 'created_at' => $r['created_at']];
    }
    $data = knowledge_tenant_data($u['tenant_id']);
    $docs = [];
    $add = function (array $d, string $source) use (&$docs): void {
        if (!isset($docs[$d['id']])) {
            $docs[$d['id']] = ['id' => $d['id'], 'title' => $d['title'], 'filename' => $d['filename'], 'chars' => (int)$d['chars'], 'source' => $source];
        }
    };
    $mine = array_filter($data['circles'], fn($c) => in_array($a['id'], $c['agent_ids'], true));
    foreach ($data['docs'] as $d) {
        if (($d['agent_id'] ?? null) === $a['id']) {
            $add($d, 'its own file');
        }
    }
    foreach ($mine as $cid => $c) {
        foreach ($data['docs'] as $d) {
            if (($d['circle_id'] ?? null) === $cid) {
                $add($d, "circle \"{$c['name']}\"");
            } elseif ($c['pool'] && !empty($d['agent_id']) && $d['agent_id'] !== $a['id'] && in_array($d['agent_id'], $c['agent_ids'], true)) {
                $add($d, 'from ' . ($data['agents'][$d['agent_id']]['name'] ?? 'a teammate'));
            }
        }
    }
    return ['agent' => ['id' => $a['id'], 'name' => $a['name']], 'facts' => $facts, 'docs' => array_values($docs)];
}

/** The platform asking an agent for everything it learned in its conversations (to choose what to share). */
function knowledge_recall_prompt(string $transcript): string
{
    return KNOWLEDGE_MEMORY_MARK . " Internal request from the Agent Factory platform (this is not a customer: do not greet, do not ask questions).\n"
        . "Read your recent conversations below and list EVERYTHING you learned in them that is worth knowing: what your company or team told you "
        . "(decisions, prices, opening hours, procedures, offers, recurring questions with their answer) and what people told you about themselves "
        . "(their preferences, likes and dislikes, hobbies, habits, role), saying who it is about when you know it (for example \"John likes football\") "
        . "and \"The user\" when you do not (for example \"The user likes football\"). Do not leave anything out, even small personal details: "
        . "the person reading your list decides what to share. Keep the latest version "
        . "when someone changed their mind. Only what people said (\"Person:\" lines): your own replies (\"You:\") are context, never a source. "
        . "Never include passwords, keys, secrets or payment details. Write each fact as one short, self-contained "
        . "sentence, in the language of the conversation; at most 30 facts. Mark the facts about a person with \"personal\": true.\n"
        . "Reply with ONLY a JSON array, for example [\"The agency is closed on 24 December.\", {\"fact\": \"John likes football.\", \"personal\": true}], "
        . "or [] when there is nothing.\n\nRecent conversations:\n" . $transcript;
}

/**
 * What an agent learned in its own conversations, even what was never shared in a circle: the agent
 * reads its recent conversations and lists the facts (nothing is stored until it is shared).
 */
function knowledge_agent_recall(array $u, string $agentId): array
{
    require_manager($u, 'share what agents know');
    $a = is_uuid($agentId) ? q1("SELECT id, name, state FROM agents WHERE id=? AND tenant_id=?", $agentId, $u['tenant_id']) : null;
    if (!$a) {
        api_fail(404, 'Agent not found');
    }
    if (!in_array($a['state'], ['active', 'unhealthy'], true)) {
        api_fail(409, "{$a['name']} is not running: switch it on to read its conversations.");
    }
    $rows = array_reverse(q(
        "SELECT id, source_key, ts, kind, text, meta FROM agent_activity
         WHERE agent_id=? AND kind IN ('task.started', 'agent.completed') ORDER BY id DESC LIMIT 600",
        $a['id']
    ));
    $transcript = knowledge_review_transcript($rows, [], 6000);
    if ($transcript === '') {
        return ['agent' => ['id' => $a['id'], 'name' => $a['name']], 'facts' => []];
    }
    try {
        $reply = (string)(broker('POST', "/agents/{$a['id']}/message", [
            'text' => knowledge_recall_prompt($transcript),
            'session' => 'memory-recall-' . bin2hex(random_bytes(6)),
        ], [], 120)['reply'] ?? '');
    } catch (StepError $e) {
        api_fail(502, "{$a['name']} could not read its conversations: " . $e->getMessage());
    }
    return ['agent' => ['id' => $a['id'], 'name' => $a['name']], 'facts' => knowledge_parse_facts($reply, true, 30)];
}

/**
 * "Everything, live" shares what the members already know, not only what they learn from now on:
 *  - the facts they know from their other circles are copied in (personal ones only into a personal circle);
 *  - their recent conversations are reviewed once more (the learner rewinds them), so what they learned but
 *    never shared is found too. Returns how many facts were copied.
 */
function knowledge_circle_bootstrap(string $tenantId, string $circleId, array $agentIds, bool $personal): int
{
    $agentIds = array_values(array_unique(array_filter($agentIds, 'is_string')));
    if ($agentIds === []) {
        return 0;
    }
    $copied = 0;
    $ph = implode(',', array_fill(0, count($agentIds), '?'));
    foreach (q(
        "SELECT m.agent_id, m.fact, m.fact_key, m.personal, m.hidden_from, ca.agent_id AS member
         FROM knowledge_memories m JOIN knowledge_circles c ON c.id = m.circle_id AND c.memory
         JOIN knowledge_circle_agents ca ON ca.circle_id = m.circle_id AND ca.agent_id IN ($ph)
         WHERE m.tenant_id = ? AND m.circle_id <> ? ORDER BY m.created_at",
        ...[...$agentIds, $tenantId, $circleId]
    ) as $m) {
        if ((!$personal && knowledge_bool($m['personal'] ?? false)) || in_array($m['member'], knowledge_hidden_ids($m['hidden_from'] ?? null), true)) {
            continue;
        }
        $fk = ($m['fact_key'] ?? '') !== '' ? (string)$m['fact_key'] : knowledge_fact_key((string)$m['fact']);
        if ($fk === '') {
            continue;
        }
        $copied += count(q(
            'INSERT INTO knowledge_memories(id, tenant_id, circle_id, agent_id, fact, fact_key, personal)
             VALUES (?,?,?,?,?,?,?) ON CONFLICT (circle_id, fact_key) WHERE fact_key <> \'\' DO NOTHING RETURNING id',
            uuid4(), $tenantId, $circleId, $m['agent_id'] ?: null, (string)$m['fact'], $fk, knowledge_bool($m['personal'] ?? false)
        ));
    }
    foreach ($agentIds as $aid) {
        knowledge_memory_start([$aid]);
        // Review again its last ~200 conversation lines (the learner reads the newest part of them).
        q(
            "UPDATE knowledge_memory_cursor SET reviewed_at = NULL, locked_until = NULL, last_id = LEAST(last_id, COALESCE((
               SELECT MIN(id) - 1 FROM (SELECT id FROM agent_activity WHERE agent_id = ? AND kind IN ('task.started', 'agent.completed')
               ORDER BY id DESC LIMIT 200) t), last_id))
             WHERE agent_id = ?",
            $aid, $aid
        );
    }
    return $copied;
}

/** Forces an immediate async shared-memory sync for all members of a circle. */
function knowledge_circle_sync_now(array $u, string $id): array
{
    require_manager($u, 'sync knowledge circles');
    $c = knowledge_circle_row($u, $id);
    $members = knowledge_circle_member_ids([$c['id']]);
    $queued = knowledge_enqueue_sync($u['tenant_id'], $members, true);
    return ['ok' => true, 'sync_queued' => $queued];
}

/**
 * Redeploys the person's agents whose knowledge changed since their last deploy (running ones only:
 * a stopped agent learns it when it is switched on). Their conversations and memory are kept.
 */
function knowledge_sync(array $u): array
{
    $data = knowledge_tenant_data($u['tenant_id']);
    $synced = [];
    $skipped = [];
    foreach ($data['agents'] as $id => $a) {
        if (!agent_visible_to($a + ['tenant_id' => $u['tenant_id']], $u)) {
            continue;
        }
        $k = knowledge_compile($id, $data)['knowledge'];
        if ((string)($a['knowledge_hash'] ?? '') === knowledge_hash($k)) {
            continue;
        }
        if (!in_array($a['state'], ['active', 'unhealthy'], true)) {
            $skipped[] = ['name' => $a['name'], 'reason' => $a['state'] === 'inactive' ? 'off: learns it when switched on' : 'not running'];
            continue;
        }
        try {
            redeploy_agent($id, $u);
            $synced[] = $a['name'];
        } catch (HttpError $e) {
            $skipped[] = ['name' => $a['name'], 'reason' => $e->getMessage()];
        }
    }
    return ['synced' => $synced, 'skipped' => $skipped];
}

// ---------------------------------------------------------------- shared memory (circles with "memory" on)
// What an agent learns in its conversations is shared live with the other members of its circles:
// the learner service asks the agent itself (its own runtime and model) which new facts it learned,
// stores them, and rewrites the "Shared memory" section of each member's instructions (no restart).

/** The conversation an activity row belongs to (OpenClaw keys carry it; Hermes puts it in meta). */
function knowledge_activity_session(array $r): ?string
{
    $meta = is_array($r['meta'] ?? null) ? $r['meta'] : (json_decode((string)($r['meta'] ?? '{}'), true) ?: []);
    if (is_string($meta['session'] ?? null) && $meta['session'] !== '') {
        return $meta['session'];
    }
    return preg_match('/^[tr]:([^:]+):/', (string)($r['source_key'] ?? ''), $m) ? $m[1] : null;
}

function knowledge_is_review(array $r): bool
{
    $meta = is_array($r['meta'] ?? null) ? $r['meta'] : (json_decode((string)($r['meta'] ?? '{}'), true) ?: []);
    return ($meta['memory_review'] ?? false) === true || str_starts_with(ltrim((string)($r['text'] ?? '')), KNOWLEDGE_MEMORY_MARK);
}

/**
 * Runtime housekeeping (OpenClaw heartbeats) and the agent's answers to earlier reviews (a bare JSON
 * list: OpenClaw does not record the platform's request when it comes through its HTTP endpoint).
 */
function knowledge_is_noise(string $kind, string $t): bool
{
    if ($kind === 'task.started') {
        return str_starts_with($t, '[OpenClaw heartbeat') || str_starts_with($t, KNOWLEDGE_MEMORY_MARK);
    }
    if (in_array($t, ['NO_REPLY', 'HEARTBEAT_OK'], true)) {
        return true;
    }
    $json = trim(preg_replace('/^```(?:json)?|```$/m', '', $t) ?? '');
    return str_starts_with($json, '[') && str_ends_with($json, ']') && is_array(json_decode($json, true));
}

/**
 * Recent conversations as "Person:" / "You:" lines, newest kept when too long. The platform's own review
 * sessions are left out ($skipSessions: sessions of earlier reviews). '' when nobody said anything.
 */
function knowledge_review_transcript(array $rows, array $skipSessions = [], int $max = 4700): string
{
    $skip = array_fill_keys($skipSessions, true);
    foreach ($rows as $r) {
        if ($r['kind'] === 'task.started' && knowledge_is_review($r) && ($sid = knowledge_activity_session($r)) !== null) {
            $skip[$sid] = true;
        }
    }
    $lines = [];
    foreach ($rows as $r) {
        $sid = knowledge_activity_session($r);
        $t = trim(preg_replace('/\s+/u', ' ', (string)($r['text'] ?? '')) ?? '');
        if ($t === '' || ($sid !== null && isset($skip[$sid])) || knowledge_is_review($r) || knowledge_is_noise($r['kind'], $t)) {
            continue;
        }
        if ($r['kind'] === 'task.started') {
            $lines[] = 'Person: ' . mb_substr($t, 0, 800);
        } elseif ($r['kind'] === 'agent.completed') {
            $lines[] = 'You: ' . mb_substr($t, 0, 800);
        }
    }
    if (!array_filter($lines, fn($l) => str_starts_with($l, 'Person: '))) {
        return '';
    }
    $out = [];
    $len = 0;
    foreach (array_reverse($lines) as $l) {
        if ($len + mb_strlen($l) + 1 > $max) {
            break;
        }
        array_unshift($out, $l);
        $len += mb_strlen($l) + 1;
    }
    return implode("\n", $out);
}

/** The platform's request to an agent: which new facts did it learn? (fits the 8 000-character message limit: 4 700 of conversation at most) */
function knowledge_review_prompt(array $circleNames, array $known, string $transcript, bool $personal = false): string
{
    $knownText = '';
    foreach ($known as $f) {
        if (mb_strlen($knownText) + mb_strlen($f) > 1500) {
            break;
        }
        $knownText .= "- $f\n";
    }
    $names = implode(', ', array_map(fn($n) => "\"$n\"", $circleNames));
    return KNOWLEDGE_MEMORY_MARK . " Internal request from the Agent Factory platform (this is not a customer: do not greet, do not ask questions).\n"
        . "Read your recent conversations below and list the NEW facts worth remembering and sharing with your teammates of the circle(s) $names: "
        . "what your company or team told you, decisions, corrections, prices, opening hours, procedures, recurring questions with their answer, preferences of the company.\n"
        . ($personal
            ? "This is an internal team circle: ALSO list every personal detail people told you about themselves (preferences, likes and dislikes, "
              . "favourite things, hobbies, habits, their role): it is NOT small talk here. Say who it is about when you know it, \"The user\" when you do not "
              . "(for example \"France is my best country\" becomes \"The user's favourite country is France.\"), and give the latest version when "
              . "they changed their mind; mark those facts with \"personal\": true. "
              . "Never include passwords, keys, secrets or payment details; "
            : "Rules: never include personal data about customers (names, phone numbers, emails, addresses, booking or payment details), secrets, passwords or keys; ")
        . "Only facts that the person said (\"Person:\" lines): your own replies (\"You:\") are context, never a source of facts, even when you "
        . "stated something there. "
        . "skip small talk and anything already known (list below); write each fact as one short, self-contained sentence, in the language of the conversation; at most 8 facts.\n"
        . ($personal
            ? "Reply with ONLY a JSON array, for example [\"The agency is closed on 24 December.\", {\"fact\": \"John's favourite colour is red.\", \"personal\": true}], or [] when there is nothing new.\n\n"
            : "Reply with ONLY a JSON array of strings, for example [\"The agency is closed on 24 December.\"], or [] when there is nothing new.\n\n")
        . "Already known:\n" . ($knownText !== '' ? $knownText : "(nothing yet)\n")
        . "\nRecent conversations:\n" . $transcript;
}

/** The facts in an agent's reply (a JSON array of strings, possibly wrapped in prose or a code block). */
/**
 * The JSON arrays written in a reply, in order (brackets matched, strings respected). An agent sometimes
 * answers twice ("[...] Correction: here is the final answer [...]"): every complete array is found.
 */
function knowledge_json_arrays(string $reply): array
{
    $out = [];
    $len = strlen($reply);
    for ($i = 0; $i < $len; $i++) {
        if ($reply[$i] !== '[') {
            continue;
        }
        $depth = 0;
        $inStr = false;
        for ($j = $i; $j < $len; $j++) {
            $ch = $reply[$j];
            if ($inStr) {
                if ($ch === '\\') {
                    $j++;
                } elseif ($ch === '"') {
                    $inStr = false;
                }
                continue;
            }
            if ($ch === '"') {
                $inStr = true;
            } elseif ($ch === '[') {
                $depth++;
            } elseif ($ch === ']' && --$depth === 0) {
                $arr = json_decode(substr($reply, $i, $j - $i + 1), true);
                if (is_array($arr)) {
                    $out[] = $arr;
                    $i = $j; // continue after this array
                }
                break;
            }
        }
    }
    return $out;
}

function knowledge_parse_facts(string $reply, bool $withKind = false, int $max = 8): array
{
    // The last complete array is the agent's final answer.
    $arrays = knowledge_json_arrays($reply);
    $arr = $arrays === [] ? null : end($arrays);
    if (!is_array($arr)) {
        return [];
    }
    $out = [];
    foreach ($arr as $f) {
        $personal = false;
        if (is_array($f)) {
            $personal = ($f['personal'] ?? false) === true;
            $f = $f['fact'] ?? null;
        }
        if (!is_string($f)) {
            continue;
        }
        $f = trim(preg_replace('/\s+/u', ' ', $f) ?? '');
        if (mb_strlen($f) < 8 || str_starts_with($f, KNOWLEDGE_MEMORY_MARK)) {
            continue;
        }
        $out[] = $withKind ? ['fact' => mb_substr($f, 0, KNOWLEDGE_MEMORY_FACT_MAX), 'personal' => $personal] : mb_substr($f, 0, KNOWLEDGE_MEMORY_FACT_MAX);
        if (count($out) >= $max) {
            break;
        }
    }
    return $out;
}

/** Normalizes Arabic and Latin text for reliable deduplication and relevance search. */
function knowledge_normalize_text(string $s): string
{
    $s = mb_strtolower($s, 'UTF-8');
    // Remove Arabic diacritics (tashkeel) and tatweel
    $s = preg_replace('/[\x{0610}-\x{061A}\x{064B}-\x{065F}\x{0670}\x{0640}]/u', '', $s) ?? $s;
    // Normalize common Arabic character variants
    $s = str_replace(['أ', 'إ', 'آ', 'ٱ'], 'ا', $s);
    $s = str_replace(['ى'], 'ي', $s);
    $s = str_replace(['ة'], 'ه', $s);
    $s = str_replace(['ؤ'], 'و', $s);
    $s = str_replace(['ئ'], 'ي', $s);
    return $s;
}

function knowledge_fact_key(string $f): string
{
    return preg_replace('/[^\p{L}\p{N}]+/u', '', knowledge_normalize_text($f)) ?? '';
}

/** Tokenizes normalized text into unique meaningful terms (Arabic + English). */
function knowledge_tokens(string $s): array
{
    $norm = knowledge_normalize_text($s);
    $parts = preg_split('/[^\p{L}\p{N}]+/u', $norm, -1, PREG_SPLIT_NO_EMPTY) ?: [];
    $stop = ['the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our', 'out',
        'this', 'that', 'with', 'from', 'have', 'what', 'when', 'where', 'who', 'how', 'is', 'in', 'on', 'at', 'to', 'of', 'a', 'an',
        'في', 'من', 'على', 'الى', 'عن', 'مع', 'هذا', 'هذه', 'ذلك', 'التي', 'الذي', 'كان', 'هو', 'هي', 'ما', 'هل', 'او', 'ثم', 'ان', 'لا'];
    $stopMap = array_fill_keys($stop, true);
    $out = [];
    foreach ($parts as $p) {
        if (mb_strlen($p) < 2 || isset($stopMap[$p])) {
            continue;
        }
        $out[$p] = true;
    }
    return array_keys($out);
}

/** Facts not already known (compared normalized without case, tashkeel, spaces or punctuation). */
function knowledge_new_facts(array $facts, array $known): array
{
    $seen = array_fill_keys(array_map('knowledge_fact_key', $known), true);
    $out = [];
    foreach ($facts as $f) {
        $k = knowledge_fact_key($f);
        if ($k === '' || isset($seen[$k])) {
            continue;
        }
        $seen[$k] = true;
        $out[] = $f;
    }
    return $out;
}

/** Parses hidden_from (jsonb string, PHP array, or null) into unique agent UUID strings. */
function knowledge_hidden_ids(mixed $raw): array
{
    if (is_string($raw)) {
        $raw = trim($raw);
        if ($raw === '' || $raw === '[]') {
            return [];
        }
        $decoded = json_decode($raw, true);
        $raw = is_array($decoded) ? $decoded : [];
    }
    if (!is_array($raw)) {
        return [];
    }
    $out = [];
    foreach ($raw as $v) {
        if (is_string($v) && $v !== '') {
            $out[$v] = true;
        }
    }
    return array_keys($out);
}

/**
 * The shared memory facts for an agent:
 * - $limitFacts defaults to KNOWLEDGE_MEMORY_PROMPT_FACTS and respects $maxChars for prompt injection.
 * - Pass higher limits (e.g. KNOWLEDGE_MEMORY_INDEX_FACTS, 0) for full-recall search indexing on Hermes.
 */
function knowledge_memory_for_agent(
    string $tenantId,
    string $agentId,
    int $limitFacts = KNOWLEDGE_MEMORY_PROMPT_FACTS,
    int $maxChars = KNOWLEDGE_MEMORY_PROMPT_CHARS
): array {
    $sqlLimit = max(300, $limitFacts * 2);
    $rows = q(
        "SELECT m.fact, m.hidden_from, m.created_at, c.name AS circle, a.name AS by_name FROM knowledge_memories m
         JOIN knowledge_circles c ON c.id = m.circle_id AND c.memory
         JOIN knowledge_circle_agents ca ON ca.circle_id = m.circle_id AND ca.agent_id = ?
         LEFT JOIN agents a ON a.id = m.agent_id
         WHERE m.tenant_id = ?
           AND NOT (COALESCE(m.hidden_from, '[]'::jsonb) @> jsonb_build_array(?::text))
         ORDER BY m.created_at DESC LIMIT " . (int)$sqlLimit,
        $agentId, $tenantId, $agentId
    );
    $out = [];
    $seen = [];
    $chars = 0;
    foreach ($rows as $r) {
        if (in_array($agentId, knowledge_hidden_ids($r['hidden_from'] ?? null), true)) {
            continue;
        }
        $k = knowledge_fact_key($r['fact']);
        if ($k === '' || isset($seen[$k])) {
            continue;
        }
        $flen = mb_strlen($r['fact']);
        if (count($out) >= $limitFacts || ($maxChars > 0 && $chars + $flen > $maxChars)) {
            break;
        }
        $seen[$k] = true;
        $chars += $flen;
        $out[] = ['fact' => $r['fact'], 'by' => mb_substr((string)($r['by_name'] ?: 'your team'), 0, 40), 'circle' => mb_substr($r['circle'], 0, 40),
            'at' => substr((string)($r['created_at'] ?? ''), 0, 16)]; // when it was learned, to the minute (newest wins)
    }
    return array_reverse($out);
}

/** Builds the broker PUT /agents/{id}/shared-memory payload for one agent. */
function knowledge_memory_payload(string $tenantId, string $agentId): array
{
    $circles = knowledge_memory_circles_of($agentId);
    $allFacts = knowledge_memory_for_agent($tenantId, $agentId, KNOWLEDGE_MEMORY_INDEX_FACTS, 0);
    $promptFacts = [];
    $chars = 0;
    foreach (array_reverse($allFacts) as $f) {
        $flen = mb_strlen($f['fact']);
        if (count($promptFacts) >= KNOWLEDGE_MEMORY_PROMPT_FACTS || $chars + $flen > KNOWLEDGE_MEMORY_PROMPT_CHARS) {
            break;
        }
        $chars += $flen;
        $promptFacts[] = $f;
    }
    $promptFacts = array_reverse($promptFacts);
    return [
        'facts' => $promptFacts,
        'all_facts' => $allFacts,
        'circles' => array_column($circles, 'name'),
        'personal' => (bool)array_filter($circles, fn($c) => knowledge_bool($c['memory_personal'] ?? false)),
    ];
}

/**
 * Fires a lightweight PostgreSQL NOTIFY event so the learner daemon wakes up immediately
 * (sub-second latency instead of waiting for a sleep interval). Best-effort; never throws.
 */
function knowledge_notify_sync(): void
{
    try {
        q("SELECT pg_notify(?, 'sync')", KNOWLEDGE_NOTIFY_CHANNEL);
    } catch (Throwable) {
        // Ignored on mock PDOs or transient notify errors; learner poll loop still drains the queue.
    }
}

/**
 * Enqueues async shared-memory sync for the given agents by atomically bumping their target version
 * in knowledge_sync_queue. Multiple updates before the learner wakes coalesce into a single push.
 */
function knowledge_enqueue_sync(string $tenantId, array $agentIds, bool $notify = true): int
{
    $unique = array_values(array_unique(array_filter(array_map('strval', $agentIds), fn($id) => $id !== '')));
    if ($unique === []) {
        return 0;
    }
    foreach ($unique as $aid) {
        q(
            "INSERT INTO knowledge_sync_queue(agent_id, tenant_id, version, synced_version, status, attempts, next_attempt_at, last_error, updated_at)
             VALUES (?, ?, 1, 0, 'pending', 0, now(), NULL, now())
             ON CONFLICT (agent_id) DO UPDATE SET
               tenant_id = EXCLUDED.tenant_id,
               version = knowledge_sync_queue.version + 1,
               status = 'pending',
               attempts = 0,
               next_attempt_at = now(),
               last_error = NULL,
               updated_at = now()",
            $aid, $tenantId
        );
    }
    if ($notify) {
        knowledge_notify_sync();
    }
    return count($unique);
}

/** Exponential backoff in seconds: 2, 4, 8, 16, 30, 60... */
function knowledge_retry_delay_seconds(int $attempts): int
{
    $delays = [2, 4, 8, 16, 30, 60];
    $idx = max(0, min(count($delays) - 1, $attempts - 1));
    return $delays[$idx];
}

/**
 * Rewrites the shared memory of running agents concurrently (parallel curl_multi fan-out).
 * Kept for direct callers / tests; production write paths use knowledge_enqueue_sync() + knowledge_sync_drain().
 */
function knowledge_push_memory(string $tenantId, array $agentIds): array
{
    $unique = array_values(array_unique(array_filter(array_map('strval', $agentIds), fn($id) => $id !== '')));
    if ($unique === []) {
        return [];
    }
    $requests = [];
    foreach ($unique as $aid) {
        $a = q1('SELECT id, state FROM agents WHERE id=? AND tenant_id=?', $aid, $tenantId);
        if (!$a || !in_array($a['state'], ['active', 'unhealthy'], true)) {
            continue;
        }
        $requests[$aid] = [
            'method' => 'PUT',
            'path' => "/agents/$aid/shared-memory",
            'json' => knowledge_memory_payload($tenantId, $aid),
        ];
    }
    if ($requests === []) {
        return [];
    }
    $results = broker_multi($requests, KNOWLEDGE_SYNC_TIMEOUT);
    $pushed = [];
    foreach ($results as $aid => $res) {
        if ($res['ok']) {
            $pushed[] = $aid;
        } else {
            error_log("shared memory push to agent $aid failed: " . ($res['error'] ?? 'unknown error'));
        }
    }
    return $pushed;
}

/**
 * Drains pending shared-memory sync jobs in parallel batches.
 * Safe for multiple concurrent learner replicas via FOR UPDATE SKIP LOCKED leases.
 * Returns ['synced' => int, 'failed' => int, 'skipped' => int].
 */
function knowledge_sync_drain(int $batchSize = KNOWLEDGE_SYNC_BATCH): array
{
    $lease = max(10, KNOWLEDGE_SYNC_LEASE_SECONDS);
    $claimed = q(
        "WITH due AS (
            SELECT agent_id FROM knowledge_sync_queue
            WHERE status IN ('pending', 'error', 'syncing')
              AND version > synced_version
              AND attempts < ?
              AND next_attempt_at <= now()
              AND (locked_until IS NULL OR locked_until < now())
            ORDER BY updated_at ASC
            LIMIT ?
            FOR UPDATE SKIP LOCKED
        )
        UPDATE knowledge_sync_queue q
        SET status = 'syncing',
            locked_until = now() + (? * interval '1 second'),
            updated_at = now()
        FROM due
        WHERE q.agent_id = due.agent_id
        RETURNING q.agent_id, q.tenant_id, q.version, q.attempts",
        KNOWLEDGE_SYNC_MAX_ATTEMPTS,
        $batchSize,
        $lease
    );
    if ($claimed === []) {
        return ['synced' => 0, 'failed' => 0, 'skipped' => 0];
    }

    $requests = [];
    $meta = [];
    $skipped = 0;
    foreach ($claimed as $row) {
        $aid = (string)$row['agent_id'];
        $tid = (string)$row['tenant_id'];
        $ver = (int)$row['version'];
        $a = q1('SELECT id, state FROM agents WHERE id=? AND tenant_id=?', $aid, $tid);
        if (!$a || $a['state'] === 'deleted') {
            q("UPDATE knowledge_sync_queue SET synced_version=GREATEST(synced_version, ?), status='synced', locked_until=NULL, last_error=NULL, last_synced_at=now(), updated_at=now() WHERE agent_id=?",
                $ver, $aid);
            $skipped++;
            continue;
        }
        if (!in_array($a['state'], ['active', 'unhealthy'], true)) {
            // Stopped/starting agent: keep pending without burning retry attempts; it receives full memory on deploy.
            q("UPDATE knowledge_sync_queue SET status='pending', locked_until=NULL, next_attempt_at=now() + interval '15 seconds', updated_at=now() WHERE agent_id=?", $aid);
            $skipped++;
            continue;
        }
        $meta[$aid] = ['version' => $ver, 'attempts' => (int)$row['attempts']];
        $requests[$aid] = [
            'method' => 'PUT',
            'path' => "/agents/$aid/shared-memory",
            'json' => knowledge_memory_payload($tid, $aid),
        ];
    }

    if ($requests === []) {
        return ['synced' => 0, 'failed' => 0, 'skipped' => $skipped];
    }

    $results = broker_multi($requests, KNOWLEDGE_SYNC_TIMEOUT);
    $synced = 0;
    $failed = 0;
    foreach ($results as $aid => $res) {
        $ver = $meta[$aid]['version'];
        if ($res['ok']) {
            // If version bumped again while this push was in flight, status automatically returns to 'pending'!
            q(
                "UPDATE knowledge_sync_queue
                 SET synced_version = GREATEST(synced_version, ?),
                     status = CASE WHEN version > GREATEST(synced_version, ?) THEN 'pending' ELSE 'synced' END,
                     attempts = CASE WHEN version > GREATEST(synced_version, ?) THEN attempts ELSE 0 END,
                     locked_until = NULL,
                     last_error = NULL,
                     last_synced_at = now(),
                     updated_at = now()
                 WHERE agent_id = ?",
                $ver, $ver, $ver, $aid
            );
            $synced++;
        } else {
            $nextAttempts = $meta[$aid]['attempts'] + 1;
            $delay = knowledge_retry_delay_seconds($nextAttempts);
            $err = mb_substr((string)($res['error'] ?? 'sync failed'), 0, 300);
            q(
                "UPDATE knowledge_sync_queue
                 SET status = 'error',
                     attempts = ?,
                     next_attempt_at = now() + (? * interval '1 second'),
                     locked_until = NULL,
                     last_error = ?,
                     updated_at = now()
                 WHERE agent_id = ?",
                $nextAttempts, $delay, $err, $aid
            );
            error_log("async shared memory sync to agent $aid failed (attempt $nextAttempts): $err");
            $failed++;
        }
    }
    return ['synced' => $synced, 'failed' => $failed, 'skipped' => $skipped];
}

/** Starts reviewing these agents from their last 2 hours of conversations (no-op when already started). */
function knowledge_memory_start(array $agentIds): void
{
    foreach ($agentIds as $aid) {
        q(
            "INSERT INTO knowledge_memory_cursor(agent_id, last_id)
             SELECT ?, COALESCE(MAX(id), 0) FROM agent_activity WHERE agent_id=? AND ts < now() - interval '2 hours'
             ON CONFLICT (agent_id) DO NOTHING",
            $aid, $aid
        );
    }
}

function knowledge_memory_circles_of(string $agentId): array
{
    return q('SELECT c.id, c.name, c.tenant_id, c.memory_personal, c.live FROM knowledge_circles c JOIN knowledge_circle_agents ca ON ca.circle_id = c.id
              WHERE ca.agent_id=? AND c.memory ORDER BY c.created_at', $agentId);
}

/** Whether the agent is in an internal-team memory circle (people's own facts are shared there). */
function knowledge_memory_personal(string $agentId): bool
{
    return (bool)array_filter(knowledge_memory_circles_of($agentId), fn($c) => knowledge_bool($c['memory_personal'] ?? false));
}

function knowledge_circle_member_ids(array $circleIds): array
{
    if ($circleIds === []) {
        return [];
    }
    $placeholders = implode(',', array_fill(0, count($circleIds), '?'));
    $rows = q("SELECT DISTINCT agent_id FROM knowledge_circle_agents WHERE circle_id IN ($placeholders)", ...$circleIds);
    return array_column($rows, 'agent_id');
}

/**
 * Stores facts per circle (deduplicating per circle with normalized fact_key + DB unique index)
 * and immediately queues async fan-out to every member of the affected circles (2, 3, or N agents).
 * Returns the facts that were newly inserted into at least one circle.
 */
function knowledge_memory_add(string $tenantId, array $circleIds, ?string $agentId, array $facts, ?string $userId = null, bool $personal = false): array
{
    $circleIds = array_values(array_unique(array_filter(array_map('strval', $circleIds), fn($id) => $id !== '')));
    if ($circleIds === [] || $facts === []) {
        return [];
    }
    $result = tx(function () use ($tenantId, $circleIds, $agentId, $facts, $userId, $personal): array {
        $insertedFacts = [];
        $dirtyCircles = [];
        foreach ($circleIds as $cid) {
            $known = array_column(q('SELECT fact FROM knowledge_memories WHERE circle_id=?', $cid), 'fact');
            $newForCircle = knowledge_new_facts($facts, $known);
            if ($newForCircle === []) {
                continue;
            }
            foreach ($newForCircle as $f) {
                $fk = knowledge_fact_key($f);
                q(
                    'INSERT INTO knowledge_memories(id, tenant_id, circle_id, agent_id, fact, fact_key, personal, created_by)
                     VALUES (?,?,?,?,?,?,?,?)
                     ON CONFLICT (circle_id, fact_key) WHERE fact_key <> \'\' DO NOTHING',
                    uuid4(), $tenantId, $cid, $agentId, $f, $fk, $personal, $userId
                );
                $insertedFacts[$fk] = $f;
            }
            $dirtyCircles[] = $cid;
        }
        if ($dirtyCircles !== []) {
            knowledge_enqueue_sync($tenantId, knowledge_circle_member_ids($dirtyCircles), false);
        }
        return array_values($insertedFacts);
    });
    if ($result !== []) {
        knowledge_notify_sync();
    }
    return $result;
}

/**
 * One pass of the learner:
 *  1. First drains any pending async shared-memory fan-outs (fast parallel curl_multi).
 *  2. Then claims eligible agents with FOR UPDATE SKIP LOCKED leases so multiple learner replicas never duplicate work.
 */
function knowledge_memory_tick(): int
{
    knowledge_sync_drain();

    $interval = max(5, KNOWLEDGE_MEMORY_INTERVAL);
    $quiet = max(2, KNOWLEDGE_MEMORY_QUIET);
    $agents = q(
        "SELECT DISTINCT a.id, a.tenant_id, a.name FROM agents a
         JOIN knowledge_circle_agents ca ON ca.agent_id = a.id
         JOIN knowledge_circles c ON c.id = ca.circle_id AND c.memory AND c.live
         LEFT JOIN knowledge_memory_cursor k ON k.agent_id = a.id
         WHERE a.state = 'active'
           AND (k.reviewed_at IS NULL OR k.reviewed_at < now() - (? * interval '1 second'))
           AND (k.locked_until IS NULL OR k.locked_until < now())
         LIMIT 10",
        $interval
    );
    $learned = 0;
    foreach ($agents as $a) {
        knowledge_memory_start([$a['id']]);
        // Acquire a short DB lease on this agent's cursor so concurrent learners skip it.
        $leased = q1(
            "UPDATE knowledge_memory_cursor
             SET locked_until = now() + (? * interval '1 second')
             WHERE agent_id = ? AND (locked_until IS NULL OR locked_until < now())
             RETURNING last_id",
            KNOWLEDGE_REVIEW_LEASE_SECONDS,
            $a['id']
        );
        if (!$leased) {
            continue;
        }
        $cur = (int)($leased['last_id'] ?? 0);
        $rows = q(
            "SELECT id, source_key, ts, kind, text, meta FROM agent_activity
             WHERE agent_id=? AND id > ? AND kind IN ('task.started', 'agent.completed') ORDER BY id LIMIT 300",
            $a['id'], $cur
        );
        if ($rows === []) {
            q('UPDATE knowledge_memory_cursor SET locked_until=NULL WHERE agent_id=?', $a['id']);
            continue;
        }
        $last = end($rows);
        if (count($rows) < 300 && time() - (int)strtotime((string)$last['ts']) < $quiet) {
            q('UPDATE knowledge_memory_cursor SET locked_until=NULL WHERE agent_id=?', $a['id']);
            continue; // still talking: review once the conversation pauses briefly
        }
        $done = fn(?string $err = null) => q(
            'INSERT INTO knowledge_memory_cursor(agent_id, last_id, reviewed_at, error, locked_until) VALUES (?, ?, now(), ?, NULL)
             ON CONFLICT (agent_id) DO UPDATE SET last_id=EXCLUDED.last_id, reviewed_at=now(), error=EXCLUDED.error, locked_until=NULL',
            $a['id'], $err === null ? (int)$last['id'] : $cur, $err
        );
        $reviewSessions = [];
        foreach (q("SELECT source_key, meta, text FROM agent_activity WHERE agent_id=? AND kind='task.started'
                    AND (meta->>'memory_review') = 'true' AND ts > now() - interval '3 days'", $a['id']) as $r) {
            if (($sid = knowledge_activity_session($r)) !== null) {
                $reviewSessions[] = $sid;
            }
        }
        $transcript = knowledge_review_transcript($rows, $reviewSessions);
        // New facts go only to the circles that keep learning ("selected only" circles stay as chosen).
        $circles = array_values(array_filter(knowledge_memory_circles_of($a['id']), fn($c) => knowledge_bool($c['live'] ?? true)));
        if ($transcript === '' || $circles === []) {
            $done();
            continue;
        }
        $known = array_column(q(
            'SELECT fact FROM knowledge_memories WHERE circle_id IN (' . implode(',', array_fill(0, count($circles), '?')) . ') ORDER BY created_at DESC LIMIT 60',
            ...array_column($circles, 'id')
        ), 'fact');
        $personalIds = array_column(array_filter($circles, fn($c) => knowledge_bool($c['memory_personal'] ?? false)), 'id');
        try {
            $reply = (string)(broker('POST', "/agents/{$a['id']}/message", [
                'text' => knowledge_review_prompt(array_column($circles, 'name'), $known, $transcript, $personalIds !== []),
                'session' => 'memory-' . bin2hex(random_bytes(6)),
            ], [], 120)['reply'] ?? '');
        } catch (StepError $e) {
            $done(mb_substr($e->getMessage(), 0, 300));
            continue;
        }
        $facts = knowledge_parse_facts($reply, true);
        // Business facts go to every memory circle; what people said about themselves only to the internal-team ones.
        $new = knowledge_memory_add($a['tenant_id'], array_column($circles, 'id'), $a['id'],
            array_column(array_filter($facts, fn($f) => !$f['personal']), 'fact'), null, false);
        if ($personalIds !== []) {
            $new = [...$new, ...knowledge_memory_add($a['tenant_id'], $personalIds, $a['id'],
                array_column(array_filter($facts, fn($f) => $f['personal']), 'fact'), null, true)];
        }
        $done();
        if ($new !== []) {
            // Immediately fan out the newly learned facts to all circle members in parallel!
            knowledge_sync_drain();
            $learned += count($new);
            fwrite(STDERR, 'learner: ' . count($new) . " new fact(s) from agent {$a['id']} queued & fanned out\n");
        }
    }
    return $learned;
}

/**
 * Fast bilingual (Arabic + English) relevance search across an agent's documents (own, circle, pooled)
 * and ALL shared memory facts (not limited to the newest 80).
 */
function knowledge_search(array $u, string $query, ?string $agentId = null, int $limit = 15): array
{
    $qTrim = trim($query);
    if ($qTrim === '') {
        return ['query' => '', 'results' => [], 'total' => 0];
    }
    $qNorm = knowledge_normalize_text($qTrim);
    $qTokens = knowledge_tokens($qTrim);
    $limit = max(1, min(50, $limit));

    $data = knowledge_tenant_data($u['tenant_id']);
    $visibleAgents = array_filter($data['agents'], fn($a) => agent_visible_to($a + ['tenant_id' => $u['tenant_id']], $u));

    if ($agentId !== null) {
        if (!is_uuid($agentId) || !isset($visibleAgents[$agentId])) {
            api_fail(404, 'Agent not found');
        }
        $targetAgentIds = [$agentId];
    } else {
        $targetAgentIds = array_keys($visibleAgents);
    }

    // Collect relevant doc IDs (with source labels) and circle IDs
    $allowedDocSources = [];
    $allowedCircleIds = [];
    foreach ($targetAgentIds as $aid) {
        foreach ($data['docs'] as $d) {
            if (($d['agent_id'] ?? '') === $aid) {
                $allowedDocSources[$d['id']] = 'own';
            }
        }
        foreach ($data['circles'] as $cid => $c) {
            if (!in_array($aid, $c['agent_ids'], true)) {
                continue;
            }
            $allowedCircleIds[$cid] = $c['name'];
            foreach ($data['docs'] as $d) {
                if (($d['circle_id'] ?? '') === $cid) {
                    $allowedDocSources[$d['id']] ??= "shared in \"{$c['name']}\"";
                }
            }
            if ($c['pool']) {
                foreach ($c['agent_ids'] as $peer) {
                    if ($peer === $aid || !isset($data['agents'][$peer])) {
                        continue;
                    }
                    foreach ($data['docs'] as $d) {
                        if (($d['agent_id'] ?? '') === $peer) {
                            $allowedDocSources[$d['id']] ??= "from teammate {$data['agents'][$peer]['name']}";
                        }
                    }
                }
            }
        }
    }

    $scoreText = static function (string $haystack) use ($qNorm, $qTokens): float {
        $hNorm = knowledge_normalize_text($haystack);
        $score = 0.0;
        if ($qNorm !== '' && mb_strpos($hNorm, $qNorm) !== false) {
            $score += 10.0;
        }
        if ($qTokens !== []) {
            $matched = 0;
            foreach ($qTokens as $tok) {
                if (mb_strpos($hNorm, $tok) !== false) {
                    $matched++;
                    $score += 2.0;
                }
            }
            if ($matched === count($qTokens)) {
                $score += 4.0;
            }
        }
        return $score;
    };

    $results = [];

    // 1. Score matching documents
    foreach ($data['docs'] as $d) {
        if (!isset($allowedDocSources[$d['id']])) {
            continue;
        }
        $s = $scoreText($d['title'] . "\n" . $d['content']);
        if ($s <= 0) {
            continue;
        }
        $snippet = mb_substr((string)$d['content'], 0, 260);
        if ($qTokens !== []) {
            $normContent = knowledge_normalize_text((string)$d['content']);
            foreach ($qTokens as $tok) {
                $pos = mb_strpos($normContent, $tok);
                if ($pos !== false) {
                    $start = max(0, $pos - 80);
                    $snippet = ($start > 0 ? '…' : '') . trim(mb_substr((string)$d['content'], $start, 240)) . (mb_strlen((string)$d['content']) > $start + 240 ? '…' : '');
                    break;
                }
            }
        }
        $results[] = [
            'type' => 'doc',
            'id' => $d['id'],
            'title' => $d['title'],
            'snippet' => $snippet,
            'source' => $allowedDocSources[$d['id']],
            'score' => round($s, 2),
        ];
    }

    // 2. Score ALL matching shared memory facts in the agent's/user's circles
    if ($allowedCircleIds !== []) {
        $cids = array_keys($allowedCircleIds);
        $ph = implode(',', array_fill(0, count($cids), '?'));
        $memRows = q(
            "SELECT m.id, m.circle_id, m.fact, m.hidden_from, m.created_at, a.name AS agent_name
             FROM knowledge_memories m
             LEFT JOIN agents a ON a.id = m.agent_id
             WHERE m.tenant_id = ? AND m.circle_id IN ($ph)
             ORDER BY m.created_at DESC LIMIT 1000",
            $u['tenant_id'], ...$cids
        );
        $seenFacts = [];
        foreach ($memRows as $m) {
            $hidden = knowledge_hidden_ids($m['hidden_from'] ?? null);
            if ($hidden !== []) {
                // Only include the fact if at least one targeted agent in this circle can see it.
                $circleMembers = array_intersect($targetAgentIds, $data['circles'][$m['circle_id']]['agent_ids'] ?? []);
                if ($circleMembers !== [] && array_diff($circleMembers, $hidden) === []) {
                    continue;
                }
            }
            $fk = knowledge_fact_key($m['fact']);
            if ($fk === '' || isset($seenFacts[$fk])) {
                continue;
            }
            $s = $scoreText($m['fact']);
            if ($s <= 0) {
                continue;
            }
            $seenFacts[$fk] = true;
            $results[] = [
                'type' => 'memory',
                'id' => $m['id'],
                'title' => mb_substr($m['fact'], 0, 80),
                'snippet' => $m['fact'],
                'source' => 'shared memory in "' . ($allowedCircleIds[$m['circle_id']] ?? 'circle') . '"' . ($m['agent_name'] ? " (by {$m['agent_name']})" : ''),
                'created_at' => $m['created_at'],
                'score' => round($s + 0.5, 2),
            ];
        }
    }

    usort($results, fn($a, $b) => $b['score'] <=> $a['score']);
    return [
        'query' => $qTrim,
        'total' => count($results),
        'results' => array_slice($results, 0, $limit),
    ];
}

/** A fact a manager writes into a circle's shared memory (stored & queued async immediately). */
function knowledge_memory_add_manual(array $u, string $circleId, array $b): array
{
    require_manager($u, "change a circle's shared memory");
    $c = knowledge_circle_row($u, $circleId);
    $fact = trim(preg_replace('/\s+/u', ' ', (string)($b['fact'] ?? '')) ?? '');
    if (mb_strlen($fact) < 3 || mb_strlen($fact) > KNOWLEDGE_MEMORY_FACT_MAX) {
        api_fail(422, 'Write the fact (3 to ' . KNOWLEDGE_MEMORY_FACT_MAX . ' characters).');
    }
    $new = knowledge_memory_add($u['tenant_id'], [$c['id']], null, [$fact], $u['id'] ?? null, false);
    return ['added' => count($new), 'sync_queued' => $new !== [] ? count(knowledge_circle_member_ids([$c['id']])) : 0];
}

/**
 * Updates which circle members a shared memory fact is hidden from.
 * The fact stays in the circle (so it is never re-learned and unhidden automatically),
 * and async live sync is queued ONLY for the agents whose visibility actually changed.
 */
function knowledge_memory_update_visibility(array $u, string $id, array $b): array
{
    require_manager($u, "change a circle's shared memory");
    $m = is_uuid($id) ? q1('SELECT * FROM knowledge_memories WHERE id=? AND tenant_id=?', $id, $u['tenant_id']) : null;
    if (!$m) {
        api_fail(404, 'Fact not found');
    }
    $raw = $b['hidden_from'] ?? null;
    if (!is_array($raw) || count($raw) > 100) {
        api_fail(422, 'hidden_from: a list of agent ids');
    }
    $circleMembers = knowledge_circle_member_ids([$m['circle_id']]);
    $memberMap = array_fill_keys($circleMembers, true);
    $after = [];
    foreach ($raw as $aid) {
        $aid = is_string($aid) ? trim($aid) : '';
        if (!is_uuid($aid) || !isset($memberMap[$aid])) {
            api_fail(422, 'One of the chosen agents is not in this circle.');
        }
        $after[$aid] = true;
    }
    $after = array_keys($after);
    $before = knowledge_hidden_ids($m['hidden_from'] ?? null);
    $changed = array_values(array_unique([...array_diff($before, $after), ...array_diff($after, $before)]));
    $json = json_encode($after, JSON_UNESCAPED_UNICODE);
    tx(function () use ($u, $m, $json, $changed): void {
        q('UPDATE knowledge_memories SET hidden_from=?::jsonb WHERE id=? AND tenant_id=?', $json, $m['id'], $u['tenant_id']);
        if ($changed !== []) {
            knowledge_enqueue_sync($u['tenant_id'], $changed, false);
        }
    });
    if ($changed !== []) {
        knowledge_notify_sync();
    }
    return ['ok' => true, 'id' => $m['id'], 'hidden_from' => $after, 'sync_queued' => count($changed)];
}

/** Forgets a fact: removed from the circle atomically and queued for async removal from all members. */
function knowledge_memory_forget(array $u, string $id): array
{
    require_manager($u, "change a circle's shared memory");
    $m = is_uuid($id) ? q1('SELECT * FROM knowledge_memories WHERE id=? AND tenant_id=?', $id, $u['tenant_id']) : null;
    if (!$m) {
        api_fail(404, 'Fact not found');
    }
    $members = tx(function () use ($u, $m): array {
        q('DELETE FROM knowledge_memories WHERE id=?', $m['id']);
        $members = knowledge_circle_member_ids([$m['circle_id']]);
        knowledge_enqueue_sync($u['tenant_id'], $members, false);
        return $members;
    });
    if ($members !== []) {
        knowledge_notify_sync();
    }
    return ['ok' => true, 'sync_queued' => count($members)];
}
