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
const KNOWLEDGE_MAX_FILE_BYTES = 4194304;  // 4 MB uploaded file
const KNOWLEDGE_MAX_BODY_BYTES = 6291456;  // base64 of the file + JSON
const KNOWLEDGE_MAX_DOCS = 150;            // per company
const KNOWLEDGE_MAX_CIRCLES = 30;          // per company
const KNOWLEDGE_MEMORY_MARK = '[memory-review]';  // starts the platform's request to an agent: never learned from
const KNOWLEDGE_MEMORY_SHOW = 60;          // facts listed per circle on the page
const KNOWLEDGE_MEMORY_PROMPT_FACTS = 80;  // newest facts written into one agent's instructions
const KNOWLEDGE_MEMORY_PROMPT_CHARS = 12000;
const KNOWLEDGE_MEMORY_FACT_MAX = 300;
const KNOWLEDGE_MEMORY_INTERVAL = 180;     // seconds between two reviews of the same agent
const KNOWLEDGE_MEMORY_QUIET = 60;         // seconds of silence before a conversation is reviewed
const KNOWLEDGE_COLORS = ['violet', 'blue', 'teal', 'green', 'amber', 'rose'];
const KNOWLEDGE_TEXT_EXT = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'log', 'ini', 'html', 'htm'];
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
    $letters = preg_match_all('/[\p{L}\p{N}\s.,;:!?\'"()\-€$%]/u', $text);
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
    foreach ($candidates as [$d, $source]) {
        if (isset($ids[$d['id']])) {
            continue;
        }
        $ids[$d['id']] = true;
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
    foreach (q('SELECT id, name, color, pool, memory, memory_personal FROM knowledge_circles WHERE tenant_id=? ORDER BY created_at', $tenantId) as $c) {
        $circles[$c['id']] = ['name' => $c['name'], 'color' => $c['color'], 'pool' => knowledge_bool($c['pool']),
            'memory' => knowledge_bool($c['memory'] ?? false), 'memory_personal' => knowledge_bool($c['memory_personal'] ?? false), 'agent_ids' => []];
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
    foreach ($visible as $id => $a) {
        $c = knowledge_compile($id, $data);
        $inMemory = (bool)array_filter($data['circles'], fn($ci) => $ci['memory'] && in_array($id, $ci['agent_ids'], true));
        $learned = (string)($a['knowledge_hash'] ?? '');
        $agentsOut[] = [
            'id' => $id, 'name' => $a['name'], 'job' => $a['job'], 'state' => $a['state'],
            'used' => $c['used'], 'budget' => KNOWLEDGE_AGENT_BUDGET, 'learns' => $c['docs'],
            'teammates' => count($c['knowledge']['team'] ?? []),
            'up_to_date' => $learned === knowledge_hash($c['knowledge']),
            'docs' => array_values(array_map('knowledge_doc_out', array_filter($data['docs'], fn($d) => ($d['agent_id'] ?? '') === $id))),
            'memory' => $inMemory ? ['reviewed_at' => $reviews[$id]['reviewed_at'] ?? null, 'error' => $reviews[$id]['error'] ?? null] : null,
        ];
    }
    $facts = [];
    foreach (q('SELECT m.id, m.circle_id, m.agent_id, m.fact, m.created_at, a.name AS agent_name FROM knowledge_memories m
                LEFT JOIN agents a ON a.id = m.agent_id WHERE m.tenant_id=? ORDER BY m.created_at DESC', $u['tenant_id']) as $f) {
        $facts[$f['circle_id']][] = ['id' => $f['id'], 'fact' => $f['fact'], 'by' => $f['agent_name'], 'created_at' => $f['created_at']];
    }
    $circlesOut = [];
    foreach ($data['circles'] as $cid => $c) {
        if (!$manager && !array_intersect($c['agent_ids'], array_keys($visible))) {
            continue;
        }
        $circlesOut[] = [
            'id' => $cid, 'name' => $c['name'], 'color' => $c['color'], 'pool' => $c['pool'], 'memory' => $c['memory'], 'memory_personal' => $c['memory_personal'],
            'facts' => array_slice($facts[$cid] ?? [], 0, KNOWLEDGE_MEMORY_SHOW), 'facts_total' => count($facts[$cid] ?? []),
            'agents' => array_values(array_map(fn($id) => ['id' => $id, 'name' => $data['agents'][$id]['name']], $c['agent_ids'])),
            'docs' => array_values(array_map('knowledge_doc_out', array_filter($data['docs'], fn($d) => ($d['circle_id'] ?? '') === $cid))),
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
    if ((int)(q1('SELECT count(*) AS n FROM knowledge_circles WHERE tenant_id=?', $u['tenant_id'])['n'] ?? 0) >= KNOWLEDGE_MAX_CIRCLES) {
        api_fail(409, 'Your company already has ' . KNOWLEDGE_MAX_CIRCLES . ' circles.');
    }
    if (q1('SELECT 1 FROM knowledge_circles WHERE tenant_id=? AND lower(name)=lower(?)', $u['tenant_id'], $f['name'])) {
        api_fail(409, 'A circle with this name already exists.');
    }
    $id = uuid4();
    q('INSERT INTO knowledge_circles(id, tenant_id, name, color, pool, memory, memory_personal, created_by) VALUES (?,?,?,?,?,?,?,?)',
        $id, $u['tenant_id'], $f['name'], $f['color'], $f['pool'], $f['memory'], $f['memory_personal'], $u['id'] ?? null);
    knowledge_set_circle_agents($u, $id, $ids);
    if ($f['memory']) {
        knowledge_memory_start($ids);
    }
    return ['id' => $id];
}

function knowledge_circle_update(array $u, string $id, array $b): array
{
    require_manager($u, 'change knowledge circles');
    $c = knowledge_circle_row($u, $id);
    $f = knowledge_circle_fields($b, true);
    if (isset($f['name']) && q1('SELECT 1 FROM knowledge_circles WHERE tenant_id=? AND lower(name)=lower(?) AND id<>?', $u['tenant_id'], $f['name'], $c['id'])) {
        api_fail(409, 'A circle with this name already exists.');
    }
    foreach ($f as $k => $v) {
        q("UPDATE knowledge_circles SET $k=? WHERE id=? AND tenant_id=?", $v, $c['id'], $u['tenant_id']);
    }
    $before = array_column(q('SELECT agent_id FROM knowledge_circle_agents WHERE circle_id=?', $c['id']), 'agent_id');
    if (array_key_exists('agents', $b)) {
        knowledge_set_circle_agents($u, $c['id'], knowledge_circle_agents_in($u, $b['agents']));
    }
    $after = array_column(q('SELECT agent_id FROM knowledge_circle_agents WHERE circle_id=?', $c['id']), 'agent_id');
    if ($f['memory'] ?? knowledge_bool($c['memory'])) {
        knowledge_memory_start($after);
    }
    // Who knows what changed: rewrite the shared memory of every agent that was or is in the circle.
    knowledge_push_memory($u['tenant_id'], array_values(array_unique([...$before, ...$after])));
    return ['ok' => true];
}

function knowledge_circle_delete(array $u, string $id): array
{
    require_manager($u, 'delete knowledge circles');
    $c = knowledge_circle_row($u, $id);
    $members = array_column(q('SELECT agent_id FROM knowledge_circle_agents WHERE circle_id=?', $c['id']), 'agent_id');
    q('DELETE FROM knowledge_circle_agents WHERE circle_id=?', $c['id']);
    q('DELETE FROM knowledge_memories WHERE circle_id=? AND tenant_id=?', $c['id'], $u['tenant_id']);
    q('DELETE FROM knowledge_docs WHERE circle_id=? AND tenant_id=?', $c['id'], $u['tenant_id']);
    q('DELETE FROM knowledge_circles WHERE id=? AND tenant_id=?', $c['id'], $u['tenant_id']);
    knowledge_push_memory($u['tenant_id'], $members);
    return ['ok' => true];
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
function knowledge_review_transcript(array $rows, array $skipSessions = [], int $max = 5500): string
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

/** The platform's request to an agent: which new facts did it learn? (fits the 8 000-character message limit) */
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
            ? "You may also include what people told you about themselves (preferences, habits, their role), saying who it is about when you know it "
              . "(for example \"John's favourite colour is red\"), and the latest version when they changed their mind; mark those facts with \"personal\": true. "
              . "Never include passwords, keys, secrets or payment details; "
            : "Rules: never include personal data about customers (names, phone numbers, emails, addresses, booking or payment details), secrets, passwords or keys; ")
        . "skip small talk and anything already known (list below); write each fact as one short, self-contained sentence, in the language of the conversation; at most 8 facts.\n"
        . ($personal
            ? "Reply with ONLY a JSON array, for example [\"The agency is closed on 24 December.\", {\"fact\": \"John's favourite colour is red.\", \"personal\": true}], or [] when there is nothing new.\n\n"
            : "Reply with ONLY a JSON array of strings, for example [\"The agency is closed on 24 December.\"], or [] when there is nothing new.\n\n")
        . "Already known:\n" . ($knownText !== '' ? $knownText : "(nothing yet)\n")
        . "\nRecent conversations:\n" . $transcript;
}

/** The facts in an agent's reply (a JSON array of strings, possibly wrapped in prose or a code block). */
function knowledge_parse_facts(string $reply, bool $withKind = false): array
{
    if (!preg_match('/\[[\s\S]*\]/', $reply, $m)) {
        return [];
    }
    $arr = json_decode($m[0], true);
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
        if (count($out) >= 8) {
            break;
        }
    }
    return $out;
}

function knowledge_fact_key(string $f): string
{
    return mb_strtolower(preg_replace('/[^\p{L}\p{N}]+/u', '', $f) ?? '');
}

/** Facts not already known (compared without case, spaces or punctuation). */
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

/** The shared memory written into an agent's instructions: the newest facts of its memory circles. */
function knowledge_memory_for_agent(string $tenantId, string $agentId): array
{
    $rows = q(
        'SELECT m.fact, c.name AS circle, a.name AS by_name FROM knowledge_memories m
         JOIN knowledge_circles c ON c.id = m.circle_id AND c.memory
         JOIN knowledge_circle_agents ca ON ca.circle_id = m.circle_id AND ca.agent_id = ?
         LEFT JOIN agents a ON a.id = m.agent_id
         WHERE m.tenant_id = ? ORDER BY m.created_at DESC LIMIT 300',
        $agentId, $tenantId
    );
    $out = [];
    $seen = [];
    $chars = 0;
    foreach ($rows as $r) {
        $k = knowledge_fact_key($r['fact']);
        if (isset($seen[$k])) {
            continue;
        }
        if (count($out) >= KNOWLEDGE_MEMORY_PROMPT_FACTS || $chars + mb_strlen($r['fact']) > KNOWLEDGE_MEMORY_PROMPT_CHARS) {
            break;
        }
        $seen[$k] = true;
        $chars += mb_strlen($r['fact']);
        $out[] = ['fact' => $r['fact'], 'by' => mb_substr((string)($r['by_name'] ?: 'your team'), 0, 40), 'circle' => mb_substr($r['circle'], 0, 40)];
    }
    return array_reverse($out);
}

/** Rewrites the shared memory of running agents, live (stopped ones get it at their next deploy). */
function knowledge_push_memory(string $tenantId, array $agentIds): array
{
    $pushed = [];
    foreach (array_values(array_unique($agentIds)) as $aid) {
        $a = q1('SELECT id, state FROM agents WHERE id=? AND tenant_id=?', $aid, $tenantId);
        if (!$a || !in_array($a['state'], ['active', 'unhealthy'], true)) {
            continue;
        }
        try {
            broker('PUT', "/agents/$aid/shared-memory", [
                'facts' => knowledge_memory_for_agent($tenantId, $aid),
                'circles' => array_column(knowledge_memory_circles_of($aid), 'name'),
                'personal' => knowledge_memory_personal($aid),
            ], [], 40);
            $pushed[] = $aid;
        } catch (StepError $e) {
            error_log("shared memory push to agent $aid failed: " . $e->getMessage());
        }
    }
    return $pushed;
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
    return q('SELECT c.id, c.name, c.tenant_id, c.memory_personal FROM knowledge_circles c JOIN knowledge_circle_agents ca ON ca.circle_id = c.id
              WHERE ca.agent_id=? AND c.memory ORDER BY c.created_at', $agentId);
}

/** Whether the agent is in an internal-team memory circle (people's own facts are shared there). */
function knowledge_memory_personal(string $agentId): bool
{
    return (bool)array_filter(knowledge_memory_circles_of($agentId), fn($c) => knowledge_bool($c['memory_personal'] ?? false));
}

function knowledge_circle_member_ids(array $circleIds): array
{
    $ids = [];
    foreach ($circleIds as $cid) {
        foreach (q('SELECT agent_id FROM knowledge_circle_agents WHERE circle_id=?', $cid) as $r) {
            $ids[$r['agent_id']] = true;
        }
    }
    return array_keys($ids);
}

/** Stores facts in circles and shares them live with every member. Returns the facts that were new. */
function knowledge_memory_add(string $tenantId, array $circleIds, ?string $agentId, array $facts, ?string $userId = null): array
{
    $known = [];
    foreach ($circleIds as $cid) {
        foreach (q('SELECT fact FROM knowledge_memories WHERE circle_id=?', $cid) as $r) {
            $known[] = $r['fact'];
        }
    }
    $new = knowledge_new_facts($facts, $known);
    foreach ($circleIds as $cid) {
        foreach ($new as $f) {
            q('INSERT INTO knowledge_memories(id, tenant_id, circle_id, agent_id, fact, created_by) VALUES (?,?,?,?,?,?)',
                uuid4(), $tenantId, $cid, $agentId, $f, $userId);
        }
    }
    if ($new !== []) {
        knowledge_push_memory($tenantId, knowledge_circle_member_ids($circleIds));
    }
    return $new;
}

/**
 * One pass of the learner: each running member of a memory circle whose conversations moved (and went
 * quiet for a moment) is asked which new facts it learned; they are shared with its circles.
 */
function knowledge_memory_tick(): int
{
    $agents = q(
        "SELECT DISTINCT a.id, a.tenant_id, a.name FROM agents a
         JOIN knowledge_circle_agents ca ON ca.agent_id = a.id
         JOIN knowledge_circles c ON c.id = ca.circle_id AND c.memory
         LEFT JOIN knowledge_memory_cursor k ON k.agent_id = a.id
         WHERE a.state = 'active' AND (k.reviewed_at IS NULL OR k.reviewed_at < now() - (? * interval '1 second'))",
        KNOWLEDGE_MEMORY_INTERVAL
    );
    $learned = 0;
    foreach ($agents as $a) {
        knowledge_memory_start([$a['id']]);
        $cur = (int)(q1('SELECT last_id FROM knowledge_memory_cursor WHERE agent_id=?', $a['id'])['last_id'] ?? 0);
        $rows = q(
            "SELECT id, source_key, ts, kind, text, meta FROM agent_activity
             WHERE agent_id=? AND id > ? AND kind IN ('task.started', 'agent.completed') ORDER BY id LIMIT 300",
            $a['id'], $cur
        );
        if ($rows === []) {
            continue;
        }
        $last = end($rows);
        if (count($rows) < 300 && time() - (int)strtotime((string)$last['ts']) < KNOWLEDGE_MEMORY_QUIET) {
            continue; // still talking: review once the conversation pauses
        }
        $done = fn(?string $err = null) => q(
            'INSERT INTO knowledge_memory_cursor(agent_id, last_id, reviewed_at, error) VALUES (?, ?, now(), ?)
             ON CONFLICT (agent_id) DO UPDATE SET last_id=EXCLUDED.last_id, reviewed_at=now(), error=EXCLUDED.error',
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
        $circles = knowledge_memory_circles_of($a['id']);
        if ($transcript === '' || $circles === []) {
            $done();
            continue;
        }
        $known = array_column(q(
            'SELECT fact FROM knowledge_memories WHERE circle_id IN (' . implode(',', array_fill(0, count($circles), '?')) . ') ORDER BY created_at DESC LIMIT 40',
            ...array_column($circles, 'id')
        ), 'fact');
        $personalIds = array_column(array_filter($circles, fn($c) => knowledge_bool($c['memory_personal'] ?? false)), 'id');
        try {
            $reply = (string)(broker('POST', "/agents/{$a['id']}/message", [
                'text' => knowledge_review_prompt(array_column($circles, 'name'), $known, $transcript, $personalIds !== []),
                'session' => 'memory-' . bin2hex(random_bytes(6)),
            ], [], 200)['reply'] ?? '');
        } catch (StepError $e) {
            $done(mb_substr($e->getMessage(), 0, 300));
            continue;
        }
        $facts = knowledge_parse_facts($reply, true);
        // Business facts go to every memory circle; what people said about themselves only to the internal-team ones.
        $new = knowledge_memory_add($a['tenant_id'], array_column($circles, 'id'), $a['id'],
            array_column(array_filter($facts, fn($f) => !$f['personal']), 'fact'));
        if ($personalIds !== []) {
            $new = [...$new, ...knowledge_memory_add($a['tenant_id'], $personalIds, $a['id'],
                array_column(array_filter($facts, fn($f) => $f['personal']), 'fact'))];
        }
        $done();
        $learned += count($new);
        if ($new !== []) {
            fwrite(STDERR, 'learner: ' . count($new) . " new fact(s) from agent {$a['id']}\n");
        }
    }
    return $learned;
}

/** A fact a manager writes into a circle's shared memory. */
function knowledge_memory_add_manual(array $u, string $circleId, array $b): array
{
    require_manager($u, "change a circle's shared memory");
    $c = knowledge_circle_row($u, $circleId);
    $fact = trim(preg_replace('/\s+/u', ' ', (string)($b['fact'] ?? '')) ?? '');
    if (mb_strlen($fact) < 3 || mb_strlen($fact) > KNOWLEDGE_MEMORY_FACT_MAX) {
        api_fail(422, 'Write the fact (3 to ' . KNOWLEDGE_MEMORY_FACT_MAX . ' characters).');
    }
    $new = knowledge_memory_add($u['tenant_id'], [$c['id']], null, [$fact], $u['id'] ?? null);
    return ['added' => count($new)];
}

/** Forgets a fact: removed from the circle and from its members' instructions right away. */
function knowledge_memory_forget(array $u, string $id): array
{
    require_manager($u, "change a circle's shared memory");
    $m = is_uuid($id) ? q1('SELECT * FROM knowledge_memories WHERE id=? AND tenant_id=?', $id, $u['tenant_id']) : null;
    if (!$m) {
        api_fail(404, 'Fact not found');
    }
    q('DELETE FROM knowledge_memories WHERE id=?', $m['id']);
    knowledge_push_memory($u['tenant_id'], knowledge_circle_member_ids([$m['circle_id']]));
    return ['ok' => true];
}
