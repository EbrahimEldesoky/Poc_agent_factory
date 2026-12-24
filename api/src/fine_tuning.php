<?php
declare(strict_types=1);

/*
 * Fine Tuning: a reproducible per-agent training pipeline over uploaded files.
 *
 *  1. Files are extracted to clean text (same readers as Knowledge: PDF, Word, Excel, PowerPoint,
 *     OpenDocument, Markdown, CSV, JSON, HTML, text...).
 *  2. Text is deduplicated (content fingerprints), chunked sentence-aware with overlap and metadata,
 *     and indexed three ways: BM25 + TF-IDF lexical vectors, and dense multilingual embeddings
 *     stored in Qdrant (PostgreSQL remains the metadata store). When the embedding/Qdrant services
 *     are unreachable the pipeline degrades gracefully to the lexical hybrid and still completes.
 *  3. Retrieval fuses the legs with Reciprocal Rank Fusion and re-ranks the candidates; a context
 *     builder assembles the winning chunks with source references. Grounded verification checks are
 *     generated from the corpus (cloze questions) plus negative controls that must be declined.
 *     Retrieval is scored before anything is published, so a run only completes when the agent's
 *     training package really answers what it was trained on.
 *  4. The compiled package (documents + retrieval chunks with normalized tokens) is published live
 *     to a running agent (rewriting its instructions and, for Hermes, enabling the af-fine-tune
 *     plugin), or saved for the next deploy. agents.fine_tune_hash records what was applied.
 *
 * The worker service "trainer" polls queued runs from the database with SKIP LOCKED and a lease.
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/knowledge.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/team.php';

const FINE_TUNE_AGENT_BUDGET = 18000;       // characters of training documents written into the instructions
const FINE_TUNE_DOC_MAX_CHARS = 200000;     // characters kept from one file
const FINE_TUNE_DOCS_PER_RUN = 50;
const FINE_TUNE_MAX_FILE_BYTES = KNOWLEDGE_MAX_FILE_BYTES;
const FINE_TUNE_MAX_BODY_BYTES = KNOWLEDGE_MAX_BODY_BYTES;
const FINE_TUNE_CHUNK_CHARS = 900;
const FINE_TUNE_CHUNK_OVERLAP = 140;
const FINE_TUNE_MAX_CHUNKS = 120;            // stored / indexed chunks per run
const FINE_TUNE_MANIFEST_CHUNKS = 120;       // all indexed chunks sent to the runtime (matches broker ceiling)
const FINE_TUNE_MANIFEST_CHUNK_CHARS = 125000;
const FINE_TUNE_MAX_CHUNK_CHARS = 1000;     // broker validation ceiling for one chunk
const FINE_TUNE_MAX_MANIFEST_DOCS_CHARS = 25000; // broker validation ceiling for manifest docs
const FINE_TUNE_PASS_SCORE = 65;            // minimum verification score (out of 100)
const FINE_TUNE_MAX_CHECKS = 5;             // factual checks (plus 2 negative controls)
const FINE_TUNE_LEASE_SECONDS = 240;
const FINE_TUNE_RAG_COLLECTION = 'ft_chunks'; // Qdrant collection for dense chunk vectors
const FINE_TUNE_BM25_K1 = 1.5;
const FINE_TUNE_BM25_B = 0.75;
const FINE_TUNE_RRF_K = 60;

// ---------------------------------------------------------------- pure: normalization & tokens

/** Lowercased, diacritic-free text with common Arabic letter variants unified. */
function fine_tune_normalize(string $s): string
{
    $s = mb_strtolower($s, 'UTF-8');
    $s = preg_replace('/[\x{064B}-\x{065F}\x{0670}\x{06D6}-\x{06ED}\x{0640}]/u', '', $s) ?? '';
    return strtr($s, [
        'أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ٱ' => 'ا',
        'ى' => 'ي', 'ئ' => 'ي', 'ؤ' => 'و', 'ة' => 'ه',
    ]);
}

/** @return array<string, true> */
function fine_tune_stopwords(): array
{
    static $set = null;
    if ($set === null) {
        $words = [
            // English function words and question boilerplate
            'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'than', 'that', 'this', 'these', 'those', 'of', 'to',
            'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
            'it', 'its', 'we', 'you', 'they', 'he', 'she', 'his', 'her', 'their', 'our', 'your', 'i', 'me', 'my',
            'not', 'no', 'yes', 'do', 'does', 'did', 'have', 'has', 'had', 'will', 'would', 'can', 'could', 'should',
            'may', 'might', 'must', 'about', 'into', 'over', 'under', 'between', 'after', 'before', 'during', 'per',
            'via', 'also', 'very', 'more', 'most', 'such', 'when', 'where', 'which', 'who', 'whom', 'what', 'how',
            'why', 'there', 'here', 'all', 'any', 'each', 'other', 'some', 'only', 'just', 'so', 'too', 'tell',
            'know', 'knows', 'known', 'say', 'says', 'said', 'mention', 'mentions', 'mentioned', 'according',
            'material', 'training', 'document', 'documents', 'file', 'files', 'source', 'sources', 'complete',
            'statement', 'much', 'many', 'please',
            // Arabic function words, prepositions and question words
            'في', 'من', 'على', 'الى', 'إلى', 'عن', 'مع', 'هذا', 'هذه', 'ذلك', 'تلك', 'و', 'او', 'أو', 'ثم', 'ان', 'أن',
            'إن', 'كان', 'كانت', 'يكون', 'التي', 'الذي', 'الذين', 'ما', 'ماذا', 'لا', 'لم', 'لن', 'قد', 'كل', 'بعض',
            'اي', 'أي', 'هو', 'هي', 'هم', 'هن', 'انا', 'أنا', 'نحن', 'انت', 'أنت', 'كما', 'بين', 'عند', 'حتى', 'إذا',
            'لكن', 'بعد', 'قبل', 'فوق', 'تحت', 'خلال', 'حول', 'لدى', 'حيث', 'كذلك', 'ايضا', 'أيضاً', 'هناك', 'بها',
            'به', 'له', 'لها', 'لهم', 'منه', 'منها', 'عليه', 'عليها', 'اليه', 'إليه', 'اليها', 'إليها', 'وهو', 'وهي',
            'هل', 'كيف', 'متى', 'اين', 'أين', 'حسب', 'وفق',
        ];
        $set = [];
        foreach ($words as $w) {
            $set[fine_tune_normalize($w)] = true;
        }
    }
    return $set;
}

/** @return list<string> filtered tokens in order, duplicates kept (term frequencies). */
function fine_tune_tokenize(string $s): array
{
    $norm = fine_tune_normalize($s);
    preg_match_all('/[\p{L}\p{N}]+/u', $norm, $m);
    $stop = fine_tune_stopwords();
    $out = [];
    foreach ($m[0] as $t) {
        if (isset($stop[$t])) {
            continue;
        }
        if (mb_strlen($t) < 2 && !ctype_digit($t)) {
            continue;
        }
        $out[] = $t;
    }
    return $out;
}

/** @return list<string> unique tokens in first-seen order. */
function fine_tune_tokens(string $s): array
{
    return array_values(array_unique(fine_tune_tokenize($s)));
}

/**
 * Lightweight Arabic prefix/suffix stemmer used only as a secondary recall boost
 * so Arabic queries like "الاسعار" or "والمخبز" match "اسعار" / "مخبز" without
 * altering the canonical tokens returned by fine_tune_tokenize().
 */
function fine_tune_ar_stem(string $t): string
{
    if (!preg_match('/^\p{Arabic}+$/u', $t) || mb_strlen($t, 'UTF-8') < 4) {
        return $t;
    }
    foreach (['وال', 'بال', 'كال', 'فال', 'لل', 'ال'] as $p) {
        $plen = mb_strlen($p, 'UTF-8');
        if (str_starts_with($t, $p) && mb_strlen($t, 'UTF-8') - $plen >= 3) {
            $t = mb_substr($t, $plen, null, 'UTF-8');
            break;
        }
    }
    if (mb_strlen($t, 'UTF-8') >= 5 && preg_match('/^[وفبلك]/u', $t)) {
        $sub = mb_substr($t, 1, null, 'UTF-8');
        if (mb_strlen($sub, 'UTF-8') >= 3) {
            $t = $sub;
        }
    }
    foreach (['ات', 'ون', 'ين', 'ان', 'ها', 'هم', 'هن', 'كم', 'نا'] as $sfx) {
        if (str_ends_with($t, $sfx) && mb_strlen($t, 'UTF-8') - mb_strlen($sfx, 'UTF-8') >= 3) {
            $t = mb_substr($t, 0, -mb_strlen($sfx, 'UTF-8'), 'UTF-8');
            break;
        }
    }
    return $t;
}

/** Returns canonical tokens plus unique Arabic light-stems (for higher Arabic recall). */
function fine_tune_expand_tokens(array $tokens): array
{
    $out = [];
    foreach ($tokens as $t) {
        $out[$t] = true;
        $stem = fine_tune_ar_stem((string)$t);
        if ($stem !== $t) {
            $out[$stem] = true;
        }
    }
    return array_keys($out);
}

// ---------------------------------------------------------------- pure: sentence-aware chunking

/** @return list<string> */
function fine_tune_split_sentences(string $text): array
{
    $text = str_replace(["\r\n", "\r"], "\n", $text);
    $parts = preg_split('/(?<=[.!?؟。])\s+|\n+/u', $text, -1, PREG_SPLIT_NO_EMPTY) ?: [];
    $out = [];
    foreach ($parts as $p) {
        $p = trim(preg_replace('/[ \t]+/u', ' ', $p) ?? '');
        if ($p !== '') {
            $out[] = $p;
        }
    }
    return $out;
}

/** Splits one over-long sentence at word boundaries into pieces <= $max chars (with overlap). */
function fine_tune_split_long_sentence(string $sentence, int $max, int $overlap): array
{
    $len = mb_strlen($sentence);
    if ($len <= $max) {
        return [$sentence];
    }
    $out = [];
    $pos = 0;
    while ($pos < $len) {
        $slice = mb_substr($sentence, $pos, $max);
        if ($pos + $max < $len) {
            $space = mb_strrpos($slice, ' ');
            if ($space !== false && $space > (int)($max * 0.5)) {
                $slice = mb_substr($slice, 0, $space);
            }
        }
        $slice = trim($slice);
        if ($slice !== '') {
            $out[] = $slice;
        }
        $advance = mb_strlen($slice);
        if ($advance <= 0) {
            break;
        }
        $next = $pos + $advance;
        if ($next >= $len) {
            break;
        }
        $pos = max($pos + 1, $next - $overlap);
    }
    return $out;
}

/**
 * Splits one document into sentence-aware overlapping chunks.
 * @return list<array{title:string, content:string, tokens:list<string>}>
 */
function fine_tune_chunk_document(array $doc, int $maxChars = FINE_TUNE_CHUNK_CHARS, int $overlap = FINE_TUNE_CHUNK_OVERLAP): array
{
    $title = trim((string)($doc['title'] ?? '')) ?: 'Untitled';
    $content = trim((string)($doc['content'] ?? ''));
    if ($content === '') {
        return [];
    }
    $sentences = [];
    foreach (fine_tune_split_sentences($content) as $s) {
        foreach (fine_tune_split_long_sentence($s, $maxChars, $overlap) as $piece) {
            $sentences[] = $piece;
        }
    }
    $chunks = [];
    $current = [];
    $currentLen = 0;
    $flush = function () use (&$current, &$currentLen, &$chunks, $title) {
        if ($current === []) {
            return;
        }
        $text = trim(implode(' ', $current));
        if ($text !== '') {
            $text = mb_substr($text, 0, FINE_TUNE_MAX_CHUNK_CHARS);
            $chunks[] = [
                'title' => $title,
                'content' => $text,
                'tokens' => array_slice(fine_tune_tokens($title . ' ' . $text), 0, 160),
            ];
        }
        $current = [];
        $currentLen = 0;
    };
    foreach ($sentences as $s) {
        $sLen = mb_strlen($s);
        if ($current !== [] && $currentLen + 1 + $sLen > $maxChars) {
            $tail = [];
            $tailLen = 0;
            // Keep the trailing sentence(s) as overlap for the next chunk.
            for ($i = count($current) - 1; $i >= 0; $i--) {
                $candLen = mb_strlen($current[$i]);
                if ($tailLen > 0 && $tailLen + 1 + $candLen > $overlap) {
                    break;
                }
                if ($candLen > $overlap && $tail !== []) {
                    break;
                }
                array_unshift($tail, $current[$i]);
                $tailLen += $candLen + ($tailLen > 0 ? 1 : 0);
            }
            // Do not duplicate a whole single-sentence chunk into the next chunk.
            if (count($current) === 1) {
                $tail = [];
                $tailLen = 0;
            }
            $flush();
            $current = $tail;
            $currentLen = $tailLen;
        }
        if ($current !== [] && $currentLen + 1 + $sLen > $maxChars) {
            $flush();
        }
        $current[] = $s;
        $currentLen += $sLen + ($currentLen > 0 ? 1 : 0);
    }
    $flush();
    return $chunks;
}

/**
 * Chunks every document of a run, with sequential ids.
 * Optionally populates $droppedChunks with the number of unique chunks skipped past $maxChunks.
 * @return list<array{seq:int, doc_id:?string, title:string, content:string, tokens:list<string>}>
 */
function fine_tune_chunk_docs(array $docs, int $maxChars = FINE_TUNE_CHUNK_CHARS, int $maxChunks = FINE_TUNE_MAX_CHUNKS, int &$droppedChunks = 0): array
{
    $out = [];
    $seq = 0;
    $seen = [];
    $droppedChunks = 0;
    foreach ($docs as $d) {
        $filename = trim((string)($d['filename'] ?? ''));
        $ext = strtolower((string)(pathinfo($filename, PATHINFO_EXTENSION) ?: ''));
        foreach (fine_tune_chunk_document($d, $maxChars) as $c) {
            // Document intelligence: fingerprint every chunk and drop exact duplicates.
            $hash = hash('sha256', fine_tune_normalize($c['content']));
            if (isset($seen[$hash])) {
                continue;
            }
            $seen[$hash] = true;
            if (count($out) >= $maxChunks) {
                $droppedChunks++;
                continue;
            }
            $out[] = [
                'seq' => ++$seq,
                'doc_id' => $d['id'] ?? null,
                'title' => $c['title'],
                'filename' => $filename,
                'source' => $filename !== '' ? $filename : $c['title'],
                'ext' => $ext,
                'content' => $c['content'],
                'tokens' => $c['tokens'],
                'content_hash' => $hash,
            ];
        }
    }
    return $out;
}

// ---------------------------------------------------------------- pure: TF-IDF indexing & retrieval

/** Builds inverse document frequencies and normalized TF-IDF vectors for chunks. */
function fine_tune_build_index(array $chunks): array
{
    $n = count($chunks);
    $df = [];
    $chunkTokens = [];
    foreach ($chunks as $i => $c) {
        $tokens = isset($c['tokens']) && is_array($c['tokens']) && $c['tokens'] !== []
            ? array_values(array_unique(array_map('strval', $c['tokens'])))
            : fine_tune_tokens((string)($c['title'] ?? '') . ' ' . (string)($c['content'] ?? ''));
        $chunkTokens[$i] = $tokens;
        foreach ($tokens as $t) {
            $df[$t] = ($df[$t] ?? 0) + 1;
        }
    }
    $idf = [];
    foreach ($df as $t => $count) {
        $idf[$t] = log(($n + 1) / ($count + 1)) + 1.0;
    }
    $vectors = [];
    foreach ($chunkTokens as $i => $tokens) {
        $vec = [];
        $norm = 0.0;
        foreach ($tokens as $t) {
            $w = $idf[$t] ?? 1.0;
            $vec[$t] = $w;
            $norm += $w * $w;
        }
        $vectors[$i] = ['tokens' => $tokens, 'vector' => $vec, 'norm' => sqrt($norm)];
    }
    return ['N' => $n, 'idf' => $idf, 'vectors' => $vectors, 'vocab' => count($df)];
}

/** Cosine similarity + adjacent-token phrase bonus against the best matching chunks. */
function fine_tune_tfidf_search(array $chunks, string $query, int $limit = 4): array
{
    $query = trim($query);
    if ($chunks === [] || $query === '') {
        return [];
    }
    $qTokens = fine_tune_expand_tokens(fine_tune_tokens($query));
    if ($qTokens === []) {
        return [];
    }
    $limit = max(1, min(12, $limit));
    $index = fine_tune_build_index($chunks);
    $idf = $index['idf'];
    $qNormSq = 0.0;
    foreach ($qTokens as $t) {
        $w = $idf[$t] ?? 1.0;
        $qNormSq += $w * $w;
    }
    $qNorm = sqrt($qNormSq);
    $qSeq = array_values(array_unique(fine_tune_tokenize($query)));
    $qBigrams = [];
    for ($i = 0; $i + 1 < count($qSeq); $i++) {
        $qBigrams[$qSeq[$i] . ' ' . $qSeq[$i + 1]] = true;
    }
    $results = [];
    foreach ($chunks as $i => $c) {
        $unionTokens = array_values(array_unique(array_merge(
            $index['vectors'][$i]['tokens'],
            fine_tune_tokens((string)($c['title'] ?? ''))
        )));
        $vec = [];
        $normSq = 0.0;
        foreach ($unionTokens as $t) {
            $w = $idf[$t] ?? 1.0;
            $vec[$t] = $w;
            $normSq += $w * $w;
        }
        $chunkNorm = sqrt($normSq);
        if ($chunkNorm <= 0.0 || $qNorm <= 0.0) {
            continue;
        }
        $dot = 0.0;
        $matched = 0;
        foreach ($qTokens as $t) {
            if (isset($vec[$t])) {
                $dot += $vec[$t] * ($idf[$t] ?? 1.0);
                $matched++;
            }
        }
        if ($matched === 0) {
            continue;
        }
        $cosine = $dot / ($qNorm * $chunkNorm);
        $bonus = 0.0;
        if ($qBigrams !== []) {
            $cSeq = fine_tune_tokenize((string)($c['title'] ?? '') . ' ' . (string)($c['content'] ?? ''));
            $cb = [];
            for ($j = 0; $j + 1 < count($cSeq); $j++) {
                $cb[$cSeq[$j] . ' ' . $cSeq[$j + 1]] = true;
            }
            $hits = 0;
            foreach ($qBigrams as $bg => $_) {
                if (isset($cb[$bg])) {
                    $hits++;
                }
            }
            $bonus += 0.12 * ($hits / count($qBigrams));
        }
        $score = min(1.0, $cosine + $bonus);
        if ($score <= 0.0) {
            continue;
        }
        $results[] = [
            'id' => $c['id'] ?? null,
            'seq' => (int)($c['seq'] ?? ($i + 1)),
            'doc_id' => $c['doc_id'] ?? null,
            'title' => (string)($c['title'] ?? 'Untitled'),
            'content' => (string)($c['content'] ?? ''),
            'tokens' => isset($c['tokens']) && is_array($c['tokens']) ? $c['tokens'] : $index['vectors'][$i]['tokens'],
            'score' => round($score, 4),
            '_matched' => $matched,
        ];
    }
    usort($results, fn($a, $b) => $b['score'] <=> $a['score'] ?: $a['seq'] <=> $b['seq']);
    $results = array_slice($results, 0, $limit);
    foreach ($results as &$r) {
        unset($r['_matched']);
    }
    return $results;
}

/** Lexical TF-IDF retrieval (kept as the sparse leg of the hybrid engine). */
function fine_tune_retrieve(array $chunks, string $query, int $limit = 4): array
{
    return fine_tune_tfidf_search($chunks, $query, $limit);
}

// ---------------------------------------------------------------- pure: BM25 sparse search

/** Term frequencies of one chunk (title + content), duplicates kept for BM25, with Arabic light-stems. */
function fine_tune_chunk_termfreq(array $c): array
{
    $text = trim((string)($c['title'] ?? '')) . ' ' . (string)($c['content'] ?? '');
    $tf = [];
    foreach (fine_tune_tokenize($text) as $t) {
        $tf[$t] = ($tf[$t] ?? 0) + 1;
        $stem = fine_tune_ar_stem($t);
        if ($stem !== $t) {
            $tf[$stem] = ($tf[$stem] ?? 0) + 1;
        }
    }
    return $tf;
}

/** Builds the BM25 statistics (idf, average document length) over a chunk set. */
function fine_tune_bm25_index(array $chunks): array
{
    $n = count($chunks);
    $tfs = [];
    $df = [];
    $totalLen = 0;
    foreach ($chunks as $i => $c) {
        $tf = fine_tune_chunk_termfreq($c);
        $tfs[$i] = $tf;
        $totalLen += array_sum($tf);
        foreach ($tf as $t => $_) {
            $df[$t] = ($df[$t] ?? 0) + 1;
        }
    }
    $idf = [];
    foreach ($df as $t => $count) {
        // Robertson BM25 idf, always positive for in-corpus terms.
        $idf[$t] = log(1.0 + ($n - $count + 0.5) / ($count + 0.5));
    }
    return ['N' => $n, 'idf' => $idf, 'tfs' => $tfs, 'avgdl' => $n > 0 ? $totalLen / $n : 1.0, 'vocab' => count($df)];
}

/** BM25 ranking over the chunks; rows carry the raw (unnormalized) BM25 score. */
function fine_tune_bm25_search(array $chunks, string $query, int $limit = 20): array
{
    $query = trim($query);
    if ($chunks === [] || $query === '') {
        return [];
    }
    $qTerms = fine_tune_expand_tokens(array_values(array_unique(fine_tune_tokens($query))));
    if ($qTerms === []) {
        return [];
    }
    $limit = max(1, min(50, $limit));
    $index = fine_tune_bm25_index($chunks);
    $avgdl = max(1.0, (float)$index['avgdl']);
    $k1 = FINE_TUNE_BM25_K1;
    $b = FINE_TUNE_BM25_B;
    $out = [];
    foreach ($chunks as $i => $c) {
        $tf = $index['tfs'][$i];
        $dl = array_sum($tf);
        if ($dl === 0) {
            continue;
        }
        $score = 0.0;
        foreach ($qTerms as $t) {
            if (!isset($tf[$t])) {
                continue;
            }
            $idf = $index['idf'][$t] ?? 0.0;
            $f = (float)$tf[$t];
            $score += $idf * ($f * ($k1 + 1.0)) / ($f + $k1 * (1.0 - $b + $b * $dl / $avgdl));
        }
        if ($score <= 0.0) {
            continue;
        }
        $out[] = [
            'id' => $c['id'] ?? null,
            'seq' => (int)($c['seq'] ?? ($i + 1)),
            'bm25_score' => round($score, 4),
        ];
    }
    usort($out, fn($a, $b) => $b['bm25_score'] <=> $a['bm25_score'] ?: $a['seq'] <=> $b['seq']);
    return array_slice($out, 0, $limit);
}

// ---------------------------------------------------------------- pure: hybrid fusion & reranking

/**
 * Reciprocal Rank Fusion of several ranked key lists (dense, BM25, TF-IDF...).
 * @param list<list<int|string>> $rankings ranked keys, best first
 * @return array<int|string, float> key => fused score (higher is better)
 */
function fine_tune_rrf(array $rankings, int $k = FINE_TUNE_RRF_K): array
{
    $scores = [];
    foreach ($rankings as $ranking) {
        foreach (array_values($ranking) as $rank => $key) {
            $scores[$key] = ($scores[$key] ?? 0.0) + 1.0 / ($k + $rank + 1);
        }
    }
    return $scores;
}

/**
 * Re-ranks fused candidates with a weighted combination of the normalized
 * fusion score, BM25, TF-IDF cosine and (when available) dense cosine.
 * Each candidate: ['seq'=>int, 'rrf'=>float, 'bm25'=>float, 'tfidf'=>float, 'dense'=>?float, 'title_match'=>bool]
 */
function fine_tune_rerank_candidates(array $candidates): array
{
    if ($candidates === []) {
        return [];
    }
    $maxRrf = max(1e-9, max(array_column($candidates, 'rrf')));
    $maxBm25 = max(1e-9, max(array_column($candidates, 'bm25')));
    foreach ($candidates as &$c) {
        $score = 0.45 * ((float)$c['rrf'] / $maxRrf)
            + 0.20 * ((float)$c['bm25'] / $maxBm25)
            + 0.20 * (float)($c['tfidf'] ?? 0.0);
        if (($c['dense'] ?? null) !== null) {
            $score += 0.15 * (float)$c['dense'];
        }
        if (!empty($c['title_match'])) {
            $score += 0.05;
        }
        $c['rerank_score'] = round(min(1.0, max(0.0, $score)), 4);
    }
    unset($c);
    usort($candidates, fn($a, $b) => $b['rerank_score'] <=> $a['rerank_score'] ?: $a['seq'] <=> $b['seq']);
    return $candidates;
}

/**
 * Hybrid retrieval engine: TF-IDF + BM25 sparse legs, optional dense-vector leg
 * (seq => cosine score from Qdrant), Reciprocal Rank Fusion, then re-ranking.
 * Rows keep the legacy fields (id/seq/title/content/tokens/score) plus a score breakdown.
 */
function fine_tune_hybrid_retrieve(array $chunks, string $query, int $limit = 4, ?array $denseBySeq = null): array
{
    $query = trim($query);
    if ($chunks === [] || $query === '') {
        return [];
    }
    $limit = max(1, min(12, $limit));
    $bySeq = [];
    foreach ($chunks as $i => $c) {
        $bySeq[(int)($c['seq'] ?? ($i + 1))] = $c;
    }
    $tfidfRows = fine_tune_tfidf_search($chunks, $query, 20);
    $bm25Rows = fine_tune_bm25_search($chunks, $query, 20);
    $tfidfBySeq = [];
    foreach ($tfidfRows as $r) {
        $tfidfBySeq[(int)$r['seq']] = (float)$r['score'];
    }
    $bm25BySeq = [];
    foreach ($bm25Rows as $r) {
        $bm25BySeq[(int)$r['seq']] = (float)$r['bm25_score'];
    }
    $denseRanking = [];
    if ($denseBySeq) {
        $pairs = [];
        foreach ($denseBySeq as $seq => $score) {
            if ((float)$score > 0.0 && isset($bySeq[(int)$seq])) {
                $pairs[] = [(int)$seq, (float)$score];
            }
        }
        usort($pairs, fn($a, $b) => $b[1] <=> $a[1] ?: $a[0] <=> $b[0]);
        $denseRanking = array_column($pairs, 0);
    }
    $rankings = [array_column($bm25Rows, 'seq'), array_column($tfidfRows, 'seq')];
    if ($denseRanking !== []) {
        $rankings[] = $denseRanking;
    }
    $fused = fine_tune_rrf($rankings);
    if ($fused === []) {
        return [];
    }
    $qTitleSet = array_flip(fine_tune_tokens($query));
    $candidates = [];
    foreach ($fused as $seq => $rrf) {
        $seq = (int)$seq;
        $chunk = $bySeq[$seq] ?? null;
        if ($chunk === null) {
            continue;
        }
        $titleMatch = false;
        foreach (fine_tune_tokens((string)($chunk['title'] ?? '')) as $t) {
            if (isset($qTitleSet[$t])) {
                $titleMatch = true;
                break;
            }
        }
        $candidates[] = [
            'seq' => $seq,
            'rrf' => (float)$rrf,
            'bm25' => (float)($bm25BySeq[$seq] ?? 0.0),
            'tfidf' => (float)($tfidfBySeq[$seq] ?? 0.0),
            'dense' => $denseBySeq !== null && array_key_exists($seq, $denseBySeq) ? max(0.0, (float)$denseBySeq[$seq]) : null,
            'title_match' => $titleMatch,
        ];
    }
    $ranked = fine_tune_rerank_candidates($candidates);
    $out = [];
    foreach (array_slice($ranked, 0, $limit) as $cand) {
        $chunk = $bySeq[$cand['seq']];
        $out[] = [
            'id' => $chunk['id'] ?? null,
            'seq' => $cand['seq'],
            'doc_id' => $chunk['doc_id'] ?? null,
            'title' => (string)($chunk['title'] ?? 'Untitled'),
            'source' => (string)($chunk['source'] ?? $chunk['filename'] ?? $chunk['title'] ?? 'Untitled'),
            'filename' => (string)($chunk['filename'] ?? ''),
            'content' => (string)($chunk['content'] ?? ''),
            'tokens' => isset($chunk['tokens']) && is_array($chunk['tokens']) ? $chunk['tokens'] : [],
            'score' => $cand['rerank_score'],
            'tfidf_score' => round((float)$cand['tfidf'], 4),
            'bm25_score' => round((float)$cand['bm25'], 4),
            'dense_score' => $cand['dense'] !== null ? round((float)$cand['dense'], 4) : null,
            'fused_score' => round((float)$cand['rrf'], 6),
        ];
    }
    return $out;
}

/**
 * Context Builder: assembles the selected chunks into one grounded context
 * block with explicit source references, respecting a character budget.
 */
function fine_tune_build_context(array $matches, int $maxChars = 4000): string
{
    $maxChars = max(200, $maxChars);
    $blocks = [];
    $used = 0;
    foreach ($matches as $m) {
        $title = trim((string)($m['title'] ?? 'Untitled')) ?: 'Untitled';
        $seq = (int)($m['seq'] ?? 0);
        $content = trim((string)($m['content'] ?? ''));
        if ($content === '') {
            continue;
        }
        $block = "[Source: {$title}" . ($seq > 0 ? " · chunk #{$seq}" : '') . "]\n" . $content;
        $extra = ($blocks === [] ? 0 : 2) + mb_strlen($block);
        if ($used + $extra > $maxChars) {
            if ($blocks === []) {
                $blocks[] = mb_substr($block, 0, $maxChars);
            }
            break;
        }
        $blocks[] = $block;
        $used += $extra;
    }
    return implode("\n\n", $blocks);
}

/** Extract-tive local answer from the indexed chunks; abstains when evidence is weak. */
function fine_tune_answer(array $chunks, string $question, int $limit = 3, ?array $denseBySeq = null, ?array $precomputedMatches = null): array
{
    $abstain = "I don't know based on the trained material.";
    $matches = $precomputedMatches !== null
        ? array_slice($precomputedMatches, 0, max(1, $limit))
        : fine_tune_hybrid_retrieve($chunks, $question, $limit, $denseBySeq);
    if ($matches === []) {
        return ['answer' => $abstain, 'abstained' => true, 'sources' => [], 'score' => 0.0, 'context' => ''];
    }
    $qTokens = fine_tune_expand_tokens(fine_tune_tokens($question));
    if ($qTokens === []) {
        return ['answer' => $abstain, 'abstained' => true, 'sources' => [], 'score' => 0.0, 'context' => ''];
    }
    $best = null;
    $bestScore = -1.0;
    foreach (array_slice($matches, 0, 2) as $chunk) {
        foreach (fine_tune_split_sentences($chunk['content']) as $idx => $sentence) {
            $sTokens = fine_tune_expand_tokens(fine_tune_tokens($sentence));
            if ($sTokens === []) {
                continue;
            }
            $overlap = count(array_intersect($qTokens, $sTokens));
            if ($overlap === 0) {
                continue;
            }
            $score = $overlap + 0.15 * (float)$chunk['score'];
            if ($score > $bestScore) {
                $bestScore = $score;
                $best = ['sentence' => $sentence, 'overlap' => $overlap, 'score' => (float)$chunk['score'], 'idx' => $idx];
            }
        }
    }
    if ($best === null || $best['overlap'] === 0 || $best['score'] < 0.06) {
        return ['answer' => $abstain, 'abstained' => true, 'sources' => array_map(
            fn($m) => ['title' => $m['title'], 'seq' => $m['seq'], 'score' => $m['score']],
            array_slice($matches, 0, 3)
        ), 'score' => 0.0, 'context' => ''];
    }
    $answer = $best['sentence'];
    // Add a following sentence from the same best chunk when it fits: clearer grounded context.
    $top = $matches[0];
    $sentences = fine_tune_split_sentences($top['content']);
    if ($best['sentence'] !== '' && mb_strlen($answer) < 420) {
        foreach ($sentences as $i => $s) {
            if ($s === $best['sentence'] && isset($sentences[$i + 1])) {
                $next = $sentences[$i + 1];
                if (mb_strlen($answer) + 1 + mb_strlen($next) <= 650) {
                    $answer .= ' ' . $next;
                }
                break;
            }
        }
    }
    return [
        'answer' => $answer,
        'abstained' => false,
        'sources' => array_map(fn($m) => ['title' => $m['title'], 'seq' => $m['seq'], 'score' => $m['score']], array_slice($matches, 0, 3)),
        'score' => max(array_column($matches, 'score')),
        'context' => fine_tune_build_context($matches),
    ];
}

// ---------------------------------------------------------------- pure: grounded checks & pipeline

function fine_tune_is_abstain(string $answer): bool
{
    $a = mb_strtolower($answer, 'UTF-8');
    if (trim($a) === '') {
        return true;
    }
    return (bool)preg_match(
        "/don't know|do not know|doesn't know|not mentioned|no information|not enough information|not in the (material|document|training|files)|cannot find|can't find|not specified|no data|غير مذكور|غير متوفر|غير متاح|لا أعرف|لا اعرف|لا توجد|لا تتوفر|لا أملك|لا املك|لم يذكر|لا معلومات|لا يوجد|لا يتوفر/u",
        $a
    );
}

/** Scores one check against an answer: fact needs the blank anchor + coverage; negative must abstain. */
function fine_tune_check_passed(array $check, string $answer, float $minCoverage = 0.5): array
{
    $kind = (string)($check['kind'] ?? 'fact');
    if ($kind === 'negative') {
        $ok = fine_tune_is_abstain($answer);
        return ['passed' => $ok, 'score' => $ok ? 100 : 0, 'coverage' => $ok ? 1.0 : 0.0];
    }
    $evidence = $check['evidence'] ?? [];
    if (is_string($evidence)) {
        $evidence = json_decode($evidence, true) ?: [];
    }
    $expectedTokens = is_array($evidence['tokens'] ?? null) && $evidence['tokens'] !== []
        ? array_values(array_map('strval', $evidence['tokens']))
        : fine_tune_tokens((string)($check['expected'] ?? ''));
    $anchor = (string)($evidence['anchor'] ?? ($expectedTokens[0] ?? ''));
    if ($expectedTokens === [] || fine_tune_is_abstain($answer)) {
        return ['passed' => false, 'score' => 0, 'coverage' => 0.0];
    }
    $ansTokens = array_flip(fine_tune_tokens($answer));
    $anchorOk = $anchor === '' || isset($ansTokens[$anchor]) || str_contains(fine_tune_normalize($answer), $anchor);
    $covered = 0;
    foreach ($expectedTokens as $t) {
        if (isset($ansTokens[$t])) {
            $covered++;
        }
    }
    $coverage = $covered / count($expectedTokens);
    $passed = $anchorOk && $coverage >= $minCoverage;
    return ['passed' => $passed, 'score' => (int)round($coverage * 100), 'coverage' => round($coverage, 3)];
}

/**
 * Uses one informative sentence as a cloze check: masks its most distinctive token and asks the
 * model to complete the statement from the trained material.
 * @return ?array{question:string, expected:string, evidence:array<string,mixed>}
 */
function fine_tune_fact_check(string $sentence, string $title, int $chunkSeq): ?array
{
    $sentence = trim($sentence);
    $len = mb_strlen($sentence);
    if ($len < 25 || $len > 700) {
        return null;
    }
    $tokens = array_values(array_unique(fine_tune_tokens($sentence)));
    if (count($tokens) < 4) {
        return null;
    }
    $anchor = '';
    foreach ($tokens as $t) {
        if (ctype_digit($t) || preg_match('/^\d+[.,:\/-]\d+$/', $t)) {
            $anchor = $t;
            break;
        }
    }
    if ($anchor === '') {
        $bestLen = 0;
        foreach ($tokens as $t) {
            $l = mb_strlen($t);
            if ($l > $bestLen) {
                $bestLen = $l;
                $anchor = $t;
            }
        }
    }
    if ($anchor === '') {
        return null;
    }
    $parts = preg_split('/([\p{L}\p{N}]+)/u', $sentence, -1, PREG_SPLIT_DELIM_CAPTURE) ?: [];
    $blanked = false;
    for ($i = 1; $i < count($parts); $i += 2) {
        $wt = fine_tune_tokens($parts[$i]);
        if ($wt !== [] && in_array($anchor, $wt, true)) {
            $parts[$i] = '____';
            $blanked = true;
            break;
        }
    }
    if (!$blanked) {
        return null;
    }
    $stem = trim(implode('', $parts));
    $question = "According to the training material, complete: $stem";
    $expectedTokens = [$anchor];
    foreach ($tokens as $t) {
        if ($t !== $anchor && count($expectedTokens) < 12) {
            $expectedTokens[] = $t;
        }
    }
    return [
        'question' => $question,
        'expected' => $sentence,
        'evidence' => ['tokens' => $expectedTokens, 'anchor' => $anchor, 'chunk_seq' => $chunkSeq, 'title' => $title],
    ];
}

/** Generates factual cloze checks (one per distinct chunk) and two negative controls. */
function fine_tune_generate_checks(array $chunks, array $run = []): array
{
    $bestByChunk = [];
    foreach ($chunks as $c) {
        $seq = (int)($c['seq'] ?? 0);
        $title = (string)($c['title'] ?? 'Untitled');
        foreach (fine_tune_split_sentences((string)($c['content'] ?? '')) as $idx => $sentence) {
            $tokens = array_values(array_unique(fine_tune_tokens($sentence)));
            if (count($tokens) < 4 || mb_strlen($sentence) < 25) {
                continue;
            }
            $score = count($tokens) + (preg_match('/\d/', $sentence) ? 3 : 0) + min(4, intdiv(mb_strlen($sentence), 100));
            if (!isset($bestByChunk[$seq]) || $score > $bestByChunk[$seq]['score']) {
                $bestByChunk[$seq] = ['score' => $score, 'sentence' => $sentence, 'title' => $title, 'seq' => $seq];
            }
        }
    }
    $candidates = array_values($bestByChunk);
    usort($candidates, fn($a, $b) => $b['score'] <=> $a['score'] ?: $a['seq'] <=> $b['seq']);
    $checks = [];
    foreach ($candidates as $cand) {
        if (count($checks) >= FINE_TUNE_MAX_CHECKS) {
            break;
        }
        $fc = fine_tune_fact_check($cand['sentence'], $cand['title'], $cand['seq']);
        if ($fc !== null) {
            $checks[] = ['kind' => 'fact'] + $fc;
        }
    }
    // Negative controls use invented words that are absent from the vocabulary.
    $vocab = [];
    foreach ($chunks as $c) {
        foreach ((array)($c['tokens'] ?? []) as $t) {
            $vocab[(string)$t] = true;
        }
    }
    $pool = ['zephyrium', 'dragonfruit', 'xylophone', 'nebula', 'cobalt', 'aurora', 'velvet', 'orbit',
        'cactus', 'lantern', 'quantum', 'marmalade', 'titanium', 'saffron', 'comet', 'cipher'];
    $absent = [];
    foreach ($pool as $w) {
        if (!isset($vocab[$w]) && count($absent) < 4) {
            $absent[] = $w;
        }
    }
    $k = 0;
    while (count($absent) < 4) {
        $w = 'zx' . substr(hash('sha256', (string)($run['id'] ?? 'run') . ':' . $k++), 0, 8);
        $tok = fine_tune_tokens($w);
        if ($tok !== [] && !isset($vocab[$tok[0]])) {
            $absent[] = $tok[0];
        }
        if ($k > 100) {
            break;
        }
    }
    $negTemplates = [
        'Tell me about %s %s.',
        'What do you know about %s %s?',
    ];
    foreach ($negTemplates as $i => $tpl) {
        $a = $absent[$i * 2] ?? ('zx' . $i . 'alpha');
        $b = $absent[$i * 2 + 1] ?? ('zx' . $i . 'beta');
        $checks[] = [
            'kind' => 'negative',
            'question' => sprintf($tpl, $a, $b),
            'expected' => 'No information in the training material (negative control)',
            'evidence' => ['terms' => [$a, $b], 'chunk_seq' => 0],
        ];
    }
    return $checks;
}

/** Fits documents and chunks into the runtime manifest budget (strictly within broker limits). */
function fine_tune_compile_manifest(array $run, array $docs, array $chunks, int $score, int &$docsTruncated = 0): array
{
    $docsOut = [];
    $used = 0;
    $docsTruncated = 0;
    $marker = "\n[… cut]";
    foreach ($docs as $d) {
        $content = trim((string)($d['content'] ?? ''));
        if ($content === '') {
            continue;
        }
        $left = FINE_TUNE_AGENT_BUDGET - $used;
        if ($left <= 0) {
            $docsTruncated++;
            continue;
        }
        $len = mb_strlen($content);
        if ($len > $left) {
            $docsTruncated++;
            if ($left < 120) {
                continue;
            }
            $content = rtrim(mb_substr($content, 0, $left - mb_strlen($marker))) . $marker;
            $len = mb_strlen($content);
        }
        $title = trim((string)($d['title'] ?? '')) ?: 'Untitled';
        $docsOut[] = ['title' => mb_substr($title, 0, 120), 'content' => $content];
        $used += $len;
    }
    $chunksOut = [];
    $chunkChars = 0;
    foreach ($chunks as $c) {
        if (count($chunksOut) >= FINE_TUNE_MANIFEST_CHUNKS) {
            break;
        }
        $content = trim((string)($c['content'] ?? ''));
        if ($content === '') {
            continue;
        }
        $len = mb_strlen($content);
        if ($len > FINE_TUNE_MAX_CHUNK_CHARS) {
            $content = mb_substr($content, 0, FINE_TUNE_MAX_CHUNK_CHARS);
            $len = mb_strlen($content);
        }
        if ($chunkChars + $len > FINE_TUNE_MANIFEST_CHUNK_CHARS) {
            break;
        }
        $tokens = [];
        foreach ((array)($c['tokens'] ?? []) as $t) {
            $t = mb_substr((string)$t, 0, 60);
            if ($t !== '' && !in_array($t, $tokens, true)) {
                $tokens[] = $t;
            }
            if (count($tokens) >= 80) {
                break;
            }
        }
        $row = [
            'title' => mb_substr(trim((string)($c['title'] ?? '')) ?: 'Untitled', 0, 120),
            'content' => $content,
            'tokens' => $tokens,
        ];
        if (isset($c['source']) && trim((string)$c['source']) !== '') {
            $row['source'] = mb_substr(trim((string)$c['source']), 0, 120);
        }
        if (isset($c['seq']) && (int)$c['seq'] > 0) {
            $row['seq'] = (int)$c['seq'];
        }
        $chunksOut[] = $row;
        $chunkChars += $len;
    }
    return [
        'version' => 1,
        'run_id' => (string)($run['id'] ?? ''),
        'docs' => $docsOut,
        'chunks' => $chunksOut,
        'score' => max(0, min(100, $score)),
    ];
}

/**
 * Pure training pipeline core: extract -> chunk -> index (BM25 + optional Qdrant dense) -> train -> verify.
 * Returns steps, chunks, checks, verification, manifest, summary and an error string when the run
 * did not meet the verification bar.
 * - $onStep(key, label, status, detail, progress) is optional.
 * - $denseIndexer($chunks) is optional: returns ['rag' => array, 'score' => callable(string): ?array]
 *   so dense Qdrant vectors are indexed and ACTUALLY scored during verification (step 5).
 * - $customChecks: list of manager-authored Q&A checks preserved across re-training.
 */
function fine_tune_analyze(array $run, array $docs, ?callable $onStep = null, ?callable $denseIndexer = null, array $customChecks = []): array
{
    $steps = [];
    $emit = function (string $key, string $label, string $status, string $detail, int $progress) use (&$steps, $onStep): void {
        $found = false;
        foreach ($steps as &$s) {
            if ($s['key'] === $key) {
                $s['status'] = $status;
                $s['detail'] = $detail;
                $s['progress'] = $progress;
                $found = true;
                break;
            }
        }
        unset($s);
        if (!$found) {
            $steps[] = ['key' => $key, 'label' => $label, 'status' => $status, 'detail' => $detail, 'progress' => $progress];
        }
        if ($onStep !== null) {
            $onStep($key, $label, $status, $detail, $progress);
        }
    };
    $result = function (?string $error = null, array $chunks = [], array $checks = [], array $verification = [], ?array $manifest = null, array $summary = []) use (&$steps): array {
        return [
            'steps' => $steps,
            'chunks' => $chunks,
            'checks' => $checks,
            'verification' => $verification,
            'manifest' => $manifest,
            'manifest_hash' => $manifest !== null ? hash('sha256', json_encode($manifest, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)) : '',
            'summary' => $summary + [
                'verification_score' => $verification['score'] ?? 0,
                'threshold' => FINE_TUNE_PASS_SCORE,
                'acceptable' => ($error === null),
                'published' => false,
                'pending_deploy' => false,
            ],
            'error' => $error,
        ];
    };

    $emit('extract', 'Extract, clean & deduplicate', 'running', 'Reading uploaded files', 8);
    $normDocs = [];
    $totalChars = 0;
    $seenHashes = [];
    $duplicatesSkipped = 0;
    foreach ($docs as $d) {
        $text = knowledge_clean_text((string)($d['content'] ?? ''));
        if ($text === '') {
            continue;
        }
        // Ingestion: drop documents whose normalized content was already ingested.
        $hash = hash('sha256', fine_tune_normalize($text));
        if (isset($seenHashes[$hash])) {
            $duplicatesSkipped++;
            continue;
        }
        $seenHashes[$hash] = true;
        $title = trim((string)($d['title'] ?? '')) ?: 'Untitled';
        $normDocs[] = [
            'id' => $d['id'] ?? null,
            'title' => $title,
            'filename' => trim((string)($d['filename'] ?? '')),
            'content' => $text,
            'content_hash' => $hash,
        ];
        $totalChars += mb_strlen($text);
    }
    if ($normDocs === [] || $totalChars < 20) {
        $error = 'Add at least one readable document with complete sentences before training.';
        $emit('extract', 'Extract, clean & deduplicate', 'failed', $error, 8);
        return $result($error);
    }
    $extractDetail = count($normDocs) . ' file(s) · ' . $totalChars . ' characters'
        . ($duplicatesSkipped > 0 ? " · {$duplicatesSkipped} duplicate(s) skipped" : '');
    $emit('extract', 'Extract, clean & deduplicate', 'completed', $extractDetail, 20);

    $emit('chunk', 'Chunk & metadata', 'running', 'Splitting into sentence-aware chunks', 24);
    $droppedChunks = 0;
    $chunks = fine_tune_chunk_docs($normDocs, FINE_TUNE_CHUNK_CHARS, FINE_TUNE_MAX_CHUNKS, $droppedChunks);
    if ($chunks === []) {
        $error = 'The documents did not produce any readable chunks.';
        $emit('chunk', 'Chunk & metadata', 'failed', $error, 24);
        return $result($error);
    }
    $totalUniqueChunks = count($chunks) + $droppedChunks;
    $chunkDetail = count($chunks) . ' chunks · ~' . FINE_TUNE_CHUNK_CHARS . ' chars each'
        . ($droppedChunks > 0 ? " · {$droppedChunks} dropped (limit " . FINE_TUNE_MAX_CHUNKS . ')' : '');
    $emit('chunk', 'Chunk & metadata', 'completed', $chunkDetail, 38);

    $emit('index', 'Embed, Qdrant & BM25 index', 'running', 'Building BM25 + TF-IDF lexical index', 42);
    $index = fine_tune_build_index($chunks);
    $bm25 = fine_tune_bm25_index($chunks);
    $ragMeta = ['dense_indexed' => false, 'dense_vectors' => 0, 'qdrant_points' => 0, 'rag_mode' => 'lexical'];
    $denseScorer = null;
    $denseBatchScorer = null;
    if ($denseIndexer !== null) {
        $emit('index', 'Embed, Qdrant & BM25 index', 'running', 'Embedding chunks into Qdrant + BM25 index', 48);
        $dRes = $denseIndexer($chunks);
        if (is_array($dRes)) {
            $ragMeta = array_merge($ragMeta, $dRes['rag'] ?? []);
            $denseScorer = is_callable($dRes['scorer'] ?? null) ? $dRes['scorer'] : null;
            $denseBatchScorer = is_callable($dRes['batch_scorer'] ?? null) ? $dRes['batch_scorer'] : null;
        }
    }
    $indexDetail = count($chunks) . ' chunks indexed · ' . (int)$bm25['vocab'] . ' BM25 terms'
        . (!empty($ragMeta['dense_indexed']) ? ' · ' . (int)($ragMeta['dense_vectors'] ?? 0) . ' dense vectors in Qdrant' : '');
    $emit('index', 'Embed, Qdrant & BM25 index', 'completed', $indexDetail, 54);

    $emit('train', 'Generate training checks & manifest', 'running', 'Writing grounded verification checks', 58);
    $checks = fine_tune_generate_checks($chunks, $run);
    foreach ($customChecks as $cc) {
        $qText = trim((string)($cc['question'] ?? ''));
        $expText = trim((string)($cc['expected'] ?? ''));
        if ($qText === '') {
            continue;
        }
        $checks[] = [
            'id' => $cc['id'] ?? null,
            'kind' => 'fact',
            'custom' => true,
            'question' => $qText,
            'expected' => $expText,
            'evidence' => ['terms' => fine_tune_tokens($expText !== '' ? $expText : $qText), 'chunk_seq' => 0],
        ];
    }
    $factCount = count(array_filter($checks, fn($c) => $c['kind'] === 'fact'));
    $negCount = count($checks) - $factCount;
    $customCount = count(array_filter($checks, fn($c) => !empty($c['custom'])));
    $trainDetail = "$factCount factual" . ($customCount > 0 ? " ($customCount custom)" : '') . " + $negCount negative checks";
    $emit('train', 'Generate training checks & manifest', 'completed', $trainDetail, 66);

    $verifyMode = !empty($ragMeta['dense_indexed']) ? 'triple-hybrid (Qdrant + BM25 + TF-IDF)' : 'BM25/TF-IDF lexical fusion';
    $emit('verify', 'Hybrid retrieval, rerank & verify', 'running', "Answering checks via $verifyMode", 70);
    $denseBatchResults = null;
    if ($denseBatchScorer !== null && $checks !== []) {
        $denseBatchResults = $denseBatchScorer(array_column($checks, 'question'));
    }
    $evaluated = [];
    foreach ($checks as $ci => $check) {
        $denseBySeq = is_array($denseBatchResults) && array_key_exists($ci, $denseBatchResults)
            ? $denseBatchResults[$ci]
            : ($denseScorer !== null ? $denseScorer($check['question']) : null);
        $res = fine_tune_answer($chunks, $check['question'], 3, $denseBySeq);
        $graded = fine_tune_check_passed($check, $res['answer'], 0.5);
        $evaluated[] = $check + [
            'answer' => $res['answer'],
            'passed' => $graded['passed'],
            'score' => $graded['score'],
            'sources' => $res['sources'] ?? [],
        ];
    }
    $factTotal = $factCount;
    $factPassed = count(array_filter($evaluated, fn($c) => $c['kind'] === 'fact' && $c['passed']));
    $negPassed = count(array_filter($evaluated, fn($c) => $c['kind'] === 'negative' && $c['passed']));
    $total = count($evaluated);
    $passed = $factPassed + $negPassed;
    $score = $total > 0 ? (int)round(100 * $passed / $total) : 0;
    $factRate = $factTotal > 0 ? $factPassed / $factTotal : 0.0;
    $negRate = $negCount > 0 ? $negPassed / $negCount : 1.0;
    $acceptable = $factTotal > 0 && $factRate >= 0.6 && $score >= FINE_TUNE_PASS_SCORE && $negRate >= 0.5;
    $verification = [
        'score' => $score,
        'threshold' => FINE_TUNE_PASS_SCORE,
        'acceptable' => $acceptable,
        'checks_passed' => $passed,
        'checks_total' => $total,
        'fact_passed' => $factPassed,
        'fact_total' => $factTotal,
        'negative_passed' => $negPassed,
        'negative_total' => $negCount,
    ];
    $error = null;
    if ($factTotal === 0) {
        $error = 'Not enough readable content to generate verification checks. Add a document with complete sentences.';
    } elseif (!$acceptable) {
        $error = "Verification failed: $passed of $total checks passed (score $score%, minimum " . FINE_TUNE_PASS_SCORE . '%). Review the files and try again.';
    }
    if ($error !== null) {
        $emit('verify', 'Hybrid retrieval, rerank & verify', 'failed', $error, 80);
    } else {
        $emit('verify', 'Hybrid retrieval, rerank & verify', 'completed', "$passed/$total checks passed (score $score% · $verifyMode)", 80);
    }
    $docsTruncated = 0;
    $manifest = fine_tune_compile_manifest($run, $normDocs, $chunks, $score, $docsTruncated);
    $runtimeDroppedChunks = max(0, count($chunks) - count($manifest['chunks']));
    $summary = array_merge([
        'docs' => count($normDocs),
        'chars' => $totalChars,
        'budget_chars' => FINE_TUNE_AGENT_BUDGET,
        'docs_truncated' => $docsTruncated,
        'chunks' => count($chunks),
        'total_chunks' => $totalUniqueChunks,
        'dropped_chunks' => $droppedChunks,
        'runtime_dropped_chunks' => $runtimeDroppedChunks,
        'duplicates_skipped' => $duplicatesSkipped,
        'manifest_docs' => count($manifest['docs']),
        'manifest_chunks' => count($manifest['chunks']),
        'indexed_terms' => (int)$index['vocab'],
        'bm25_terms' => (int)$bm25['vocab'],
        'checks' => $total,
        'fact_checks' => $factTotal,
        'custom_checks' => $customCount,
        'negative_checks' => $negCount,
        'verification_score' => $score,
        'threshold' => FINE_TUNE_PASS_SCORE,
        'acceptable' => $acceptable,
        'published' => false,
        'pending_deploy' => false,
    ], $ragMeta);
    return $result($error, $chunks, $evaluated, $verification, $manifest, $summary);
}

// ---------------------------------------------------------------- RAG services: embeddings + Qdrant
//
// Dense leg of the hybrid engine. The embeddings service (compose "embeddings",
// multilingual MiniLM via ONNX) turns chunk text into vectors; Qdrant (compose
// "qdrant") stores them with tenant/agent/run/source payload filters while
// PostgreSQL stays the metadata store. Every helper fails soft: when a service
// is unreachable the run still completes on the BM25/TF-IDF hybrid.

function fine_tune_rag_config(): array
{
    $env = static fn(string $name, string $default): string => trim((string)(getenv($name) ?: $default));
    return [
        'qdrant_url' => rtrim($env('QDRANT_URL', 'http://qdrant:6333'), '/'),
        'embeddings_url' => rtrim($env('EMBEDDINGS_SERVICE_URL', $env('EMBEDDINGS_URL', 'http://embeddings:8101')), '/'),
        'collection' => $env('FT_QDRANT_COLLECTION', FINE_TUNE_RAG_COLLECTION),
    ];
}

/** @return array{0:int,1:?array} HTTP status (0 on transport failure) and decoded JSON body. */
function fine_tune_http_json(string $method, string $url, ?array $body = null, int $timeout = 20): array
{
    $payload = $body !== null ? json_encode($body, JSON_UNESCAPED_UNICODE) : null;
    if (function_exists('curl_init')) {
        static $ch = null;
        if ($ch === null) {
            $ch = curl_init();
        }
        if ($ch === false) {
            $ch = null;
            return [0, null];
        }
        curl_reset($ch);
        curl_setopt_array($ch, [
            CURLOPT_URL => $url,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Accept: application/json', 'Connection: keep-alive'],
        ]);
        if ($payload !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
        }
        $raw = curl_exec($ch);
        $status = (int)(curl_getinfo($ch, CURLINFO_RESPONSE_CODE) ?: 0);
        if ($raw === false || $status === 0) {
            return [0, null];
        }
        $decoded = json_decode((string)$raw, true);
        return [$status, is_array($decoded) ? $decoded : null];
    }
    $ctx = stream_context_create(['http' => [
        'method' => $method,
        'timeout' => $timeout,
        'ignore_errors' => true,
        'header' => "Content-Type: application/json\r\nAccept: application/json\r\n",
        'content' => $payload ?? '',
    ]]);
    $raw = @file_get_contents($url, false, $ctx);
    if ($raw === false) {
        return [0, null];
    }
    $status = 0;
    foreach ($http_response_header ?? [] as $h) {
        if (preg_match('#^HTTP/\S+ (\d+)#', $h, $mm)) {
            $status = (int)$mm[1];
        }
    }
    $decoded = json_decode((string)$raw, true);
    return [$status, is_array($decoded) ? $decoded : null];
}

/** @return ?list<list<float>> embedding-service vectors for the texts, or null when unavailable. */
function fine_tune_embed_texts(array $texts, int $timeout = 60): ?array
{
    $texts = array_values(array_map(
        fn($t) => mb_substr(trim((string)$t), 0, 2000),
        array_slice($texts, 0, 256)
    ));
    if ($texts === []) {
        return null;
    }
    $cfg = fine_tune_rag_config();
    [$status, $data] = fine_tune_http_json('POST', $cfg['embeddings_url'] . '/embed', ['texts' => $texts], $timeout);
    if ($status < 200 || $status >= 300 || !is_array($data) || !isset($data['vectors']) || !is_array($data['vectors'])) {
        return null;
    }
    $vectors = [];
    $dim = null;
    foreach ($data['vectors'] as $v) {
        if (!is_array($v) || $v === []) {
            return null;
        }
        $row = array_map('floatval', array_values($v));
        if ($dim === null) {
            $dim = count($row);
            if ($dim < 8 || $dim > 4096) {
                return null;
            }
        } elseif (count($row) !== $dim) {
            return null;
        }
        $vectors[] = $row;
    }
    return count($vectors) === count($texts) ? $vectors : null;
}

function fine_tune_embed_one(string $text): ?array
{
    $vectors = fine_tune_embed_texts([$text], 20);
    return $vectors[0] ?? null;
}

/** Ensures the Qdrant collection exists with the given vector size. */
function fine_tune_qdrant_ensure(int $dim): bool
{
    $cfg = fine_tune_rag_config();
    $base = $cfg['qdrant_url'] . '/collections/' . rawurlencode($cfg['collection']);
    [$status] = fine_tune_http_json('GET', $base, null, 5);
    if ($status >= 200 && $status < 300) {
        return true;
    }
    if ($status !== 404 && $status !== 0) {
        return false;
    }
    [$created] = fine_tune_http_json('PUT', $base, ['vectors' => ['size' => $dim, 'distance' => 'Cosine']], 15);
    return $created >= 200 && $created < 300;
}

/** Deletes Qdrant points matching payload equalities, e.g. ['tenant_id'=>..,'run_id'=>..]. Best effort. */
function fine_tune_qdrant_delete(array $must): void
{
    if ($must === []) {
        return;
    }
    $cfg = fine_tune_rag_config();
    $conditions = [];
    foreach ($must as $key => $value) {
        $conditions[] = ['key' => (string)$key, 'match' => ['value' => $value]];
    }
    fine_tune_http_json(
        'POST',
        $cfg['qdrant_url'] . '/collections/' . rawurlencode($cfg['collection']) . '/points/delete?wait=true',
        ['filter' => ['must' => $conditions]],
        15
    );
}

/**
 * Deterministic, collision-free Qdrant point ID for a chunk.
 * Uses the positive DB integer ID when available, otherwise a deterministic UUID
 * derived from (run_id, seq) so pre-insert chunks never overwrite point id 0.
 */
function fine_tune_qdrant_point_id(string $runId, int $seq, mixed $dbId = null): int|string
{
    if (is_int($dbId) && $dbId > 0) {
        return $dbId;
    }
    if (is_string($dbId) && ctype_digit($dbId) && (int)$dbId > 0) {
        return (int)$dbId;
    }
    $h = hash('sha256', $runId . ':' . $seq);
    return sprintf('%s-%s-4%s-a%s-%s', substr($h, 0, 8), substr($h, 8, 4), substr($h, 13, 3), substr($h, 17, 3), substr($h, 20, 12));
}

/**
 * Indexes a run's chunks into Qdrant with dense embeddings (in CPU-friendly batches).
 * @return array{dense_indexed:bool, dense_vectors:int, qdrant_points:int, rag_mode:string}
 */
function fine_tune_rag_index_run(array $run, array $storedChunks, string $version): array
{
    $fallback = ['dense_indexed' => false, 'dense_vectors' => 0, 'qdrant_points' => 0, 'rag_mode' => 'lexical'];
    if ($storedChunks === []) {
        return $fallback;
    }
    try {
        $tenantId = (string)$run['tenant_id'];
        $runId = (string)$run['id'];
        fine_tune_qdrant_delete(['tenant_id' => $tenantId, 'run_id' => $runId]);
        $texts = array_map(
            fn($c) => trim((string)($c['title'] ?? '')) . "\n" . (string)($c['content'] ?? ''),
            $storedChunks
        );
        $vectors = [];
        foreach (array_chunk($texts, 32) as $batch) {
            $bv = fine_tune_embed_texts($batch, 60);
            if ($bv === null || count($bv) !== count($batch)) {
                return $fallback;
            }
            foreach ($bv as $vec) {
                $vectors[] = $vec;
            }
        }
        if (count($vectors) !== count($storedChunks)) {
            return $fallback;
        }
        $dim = count($vectors[0]);
        if (!fine_tune_qdrant_ensure($dim)) {
            return $fallback;
        }
        $points = [];
        $hasDbIds = true;
        foreach ($storedChunks as $i => $c) {
            $seq = (int)($c['seq'] ?? ($i + 1));
            $dbId = $c['id'] ?? null;
            if (!((is_int($dbId) && $dbId > 0) || (is_string($dbId) && ctype_digit($dbId) && (int)$dbId > 0))) {
                $hasDbIds = false;
            }
            $points[] = [
                'id' => fine_tune_qdrant_point_id($runId, $seq, $dbId),
                'vector' => $vectors[$i],
                'payload' => [
                    'tenant_id' => $tenantId,
                    'agent_id' => (string)$run['agent_id'],
                    'run_id' => $runId,
                    'doc_id' => isset($c['doc_id']) && $c['doc_id'] !== null ? (string)$c['doc_id'] : null,
                    'seq' => $seq,
                    'title' => (string)($c['title'] ?? ''),
                    'filename' => (string)($c['filename'] ?? ''),
                    'source' => (string)($c['source'] ?? $c['title'] ?? ''),
                    'version' => $version,
                    'content_hash' => (string)($c['content_hash'] ?? ''),
                ],
            ];
        }
        $cfg = fine_tune_rag_config();
        [$status] = fine_tune_http_json(
            'PUT',
            $cfg['qdrant_url'] . '/collections/' . rawurlencode($cfg['collection']) . '/points?wait=true',
            ['points' => $points],
            60
        );
        if ($status < 200 || $status >= 300) {
            return $fallback;
        }
        if ($hasDbIds) {
            q('UPDATE fine_tune_chunks SET dense_indexed=true WHERE run_id=? AND tenant_id=?', $runId, $tenantId);
        }
        return [
            'dense_indexed' => true,
            'dense_vectors' => count($points),
            'qdrant_points' => count($points),
            'rag_mode' => 'hybrid',
        ];
    } catch (Throwable) {
        return $fallback;
    }
}

/**
 * Dense scores from Qdrant for one already-embedded query vector, as seq => cosine.
 * @return ?array<int, float>
 */
function fine_tune_dense_scores_for_vector(string $tenantId, string $agentId, string $runId, array $storedChunks, array $vector, int $limit = 12): ?array
{
    $seqById = [];
    foreach ($storedChunks as $i => $c) {
        $seq = (int)($c['seq'] ?? ($i + 1));
        if (isset($c['id']) && $c['id'] !== null) {
            $seqById[(string)$c['id']] = $seq;
        }
        $seqById[(string)fine_tune_qdrant_point_id($runId, $seq, $c['id'] ?? null)] = $seq;
    }
    $cfg = fine_tune_rag_config();
    [$status, $data] = fine_tune_http_json('POST', $cfg['qdrant_url'] . '/collections/' . rawurlencode($cfg['collection']) . '/points/query', [
        'query' => $vector,
        'filter' => ['must' => [
            ['key' => 'tenant_id', 'match' => ['value' => $tenantId]],
            ['key' => 'agent_id', 'match' => ['value' => $agentId]],
            ['key' => 'run_id', 'match' => ['value' => $runId]],
        ]],
        'limit' => max(1, min(50, $limit)),
        'with_payload' => ['seq'],
    ], 20);
    if ($status < 200 || $status >= 300 || !is_array($data) || !isset($data['result'])) {
        return null;
    }
    $result = $data['result'];
    $points = is_array($result) && isset($result['points']) && is_array($result['points'])
        ? $result['points']
        : (is_array($result) ? $result : []);
    $scores = [];
    foreach ($points as $point) {
        if (!is_array($point) || !isset($point['score']) || (float)$point['score'] <= 0.0) {
            continue;
        }
        $seq = null;
        if (isset($point['payload']['seq']) && is_numeric($point['payload']['seq'])) {
            $seq = (int)$point['payload']['seq'];
        } elseif (isset($point['id'])) {
            $seq = $seqById[(string)$point['id']] ?? null;
        }
        if ($seq !== null && $seq > 0) {
            $scores[$seq] = (float)$point['score'];
        }
    }
    return $scores === [] ? null : $scores;
}

/**
 * Dense scores for one query from Qdrant, as seq => cosine (best first).
 * Returns null when the dense leg is unavailable so callers degrade to lexical hybrid.
 * @return ?array<int, float>
 */
function fine_tune_dense_scores(string $tenantId, string $agentId, string $runId, array $storedChunks, string $query, int $limit = 12, bool $allowUnflagged = false): ?array
{
    try {
        if ($storedChunks === []) {
            return null;
        }
        if (!$allowUnflagged) {
            $hasDense = false;
            foreach ($storedChunks as $c) {
                if (!empty($c['dense_indexed'])) {
                    $hasDense = true;
                    break;
                }
            }
            if (!$hasDense) {
                return null;
            }
        }
        $vector = fine_tune_embed_one($query);
        if ($vector === null) {
            return null;
        }
        return fine_tune_dense_scores_for_vector($tenantId, $agentId, $runId, $storedChunks, $vector, $limit);
    } catch (Throwable) {
        return null;
    }
}

/**
 * Batch dense scoring for multiple queries (embeds all queries in ONE HTTP request).
 * @return array<int, ?array<int, float>>
 */
function fine_tune_dense_scores_batch(string $tenantId, string $agentId, string $runId, array $storedChunks, array $queries, int $limit = 12): array
{
    $out = array_fill(0, count($queries), null);
    if ($storedChunks === [] || $queries === []) {
        return $out;
    }
    try {
        $vectors = fine_tune_embed_texts(array_values($queries), 45);
        if ($vectors === null || count($vectors) !== count($queries)) {
            return $out;
        }
        foreach ($vectors as $idx => $vec) {
            $out[$idx] = fine_tune_dense_scores_for_vector($tenantId, $agentId, $runId, $storedChunks, $vec, $limit);
        }
    } catch (Throwable) {
        // Degrade gracefully to lexical hybrid.
    }
    return $out;
}

// ---------------------------------------------------------------- database: access & output

function fine_tune_bool(mixed $v): bool
{
    return $v === true || $v === 't' || $v === 'true' || $v === 1 || $v === '1';
}

function fine_tune_json(mixed $v): mixed
{
    if (is_string($v)) {
        $decoded = json_decode($v, true);
        return $decoded ?? [];
    }
    return $v ?? [];
}

function fine_tune_agent_row(array $u, string $agentId): array
{
    if (!is_uuid($agentId)) {
        api_fail(404, 'Agent not found');
    }
    return assert_agent_access(
        q1("SELECT * FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted'", $agentId, $u['tenant_id']),
        $u
    );
}

function fine_tune_run_row(array $u, string $runId): array
{
    $r = is_uuid($runId)
        ? q1('SELECT * FROM fine_tune_runs WHERE id=? AND tenant_id=?', $runId, $u['tenant_id'])
        : null;
    if (!$r) {
        api_fail(404, 'Training run not found');
    }
    assert_agent_access(
        q1("SELECT * FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted'", $r['agent_id'], $u['tenant_id']),
        $u,
        'Training run not found'
    );
    return $r;
}

function fine_tune_doc_out(array $d): array
{
    return [
        'id' => $d['id'], 'title' => $d['title'], 'filename' => $d['filename'] ?? '',
        'chars' => (int)($d['chars'] ?? 0), 'content_hash' => (string)($d['content_hash'] ?? ''),
        'created_at' => $d['created_at'] ?? null,
    ];
}

function fine_tune_run_out(array $run, bool $detail = true): array
{
    $out = [
        'id' => $run['id'],
        'agent_id' => $run['agent_id'],
        'status' => $run['status'],
        'note' => $run['note'] ?? '',
        'summary' => is_array($run['summary'] ?? null) ? $run['summary'] : (fine_tune_json($run['summary'] ?? null) ?: null),
        'error' => $run['error'] ?? null,
        'manifest_hash' => $run['manifest_hash'] ?? '',
        'created_at' => $run['created_at'] ?? null,
        'updated_at' => $run['updated_at'] ?? null,
        'completed_at' => $run['completed_at'] ?? null,
        'applied_at' => $run['applied_at'] ?? null,
    ];
    if (!$detail) {
        return $out;
    }
    $out['docs'] = array_map('fine_tune_doc_out', q(
        'SELECT id, title, filename, chars, content_hash, created_at FROM fine_tune_docs WHERE run_id=? AND tenant_id=? ORDER BY created_at, id',
        $run['id'],
        $run['tenant_id']
    ));
    $out['steps'] = array_map(fn($s) => [
        'key' => $s['key'], 'label' => $s['label'], 'status' => $s['status'],
        'detail' => $s['detail'], 'progress' => (int)$s['progress'],
        'duration_ms' => $s['duration_ms'] !== null ? (int)$s['duration_ms'] : null,
    ], q(
        'SELECT key, label, status, detail, progress, duration_ms FROM fine_tune_steps WHERE run_id=? AND tenant_id=? ORDER BY seq, id',
        $run['id'],
        $run['tenant_id']
    ));
    $out['checks'] = array_map(fn($c) => [
        'id' => $c['id'], 'kind' => $c['kind'], 'custom' => fine_tune_bool($c['custom'] ?? false),
        'question' => $c['question'], 'expected' => $c['expected'], 'answer' => $c['answer'],
        'passed' => fine_tune_bool($c['passed']), 'score' => (int)$c['score'],
        'evidence' => fine_tune_json($c['evidence'] ?? []),
        'live_reply' => $c['live_reply'] ?? null,
        'live_passed' => $c['live_passed'] === null ? null : fine_tune_bool($c['live_passed']),
        'live_at' => $c['live_at'] ?? null,
    ], q(
        "SELECT id, kind, custom, question, expected, answer, passed, score, evidence, live_reply, live_passed, live_at
         FROM fine_tune_checks WHERE run_id=? AND tenant_id=?
         ORDER BY CASE kind WHEN 'fact' THEN 0 ELSE 1 END, custom DESC, created_at, id",
        $run['id'],
        $run['tenant_id']
    ));
    return $out;
}

/** The Fine Tuning page: visible agents, their latest run, history and whether training is active. */
function fine_tune_overview(array $u): array
{
    $agents = q("SELECT id, tenant_id, name, job, state, runtime, fine_tune_hash, channel_account FROM agents
                 WHERE tenant_id=? AND state <> 'deleted' ORDER BY created_at", $u['tenant_id']);
    $visible = [];
    foreach ($agents as $a) {
        if (agent_visible_to($a, $u)) {
            $visible[$a['id']] = $a;
        }
    }
    $runsByAgent = [];
    foreach (q('SELECT * FROM fine_tune_runs WHERE tenant_id=? ORDER BY created_at DESC, id DESC', $u['tenant_id']) as $r) {
        if (!isset($visible[$r['agent_id']])) {
            continue;
        }
        $runsByAgent[$r['agent_id']][] = $r;
    }
    $completedByAgent = [];
    foreach ($runsByAgent as $aid => $runs) {
        foreach ($runs as $r) {
            if ($r['status'] === 'completed' && (string)($r['manifest_hash'] ?? '') !== '') {
                $completedByAgent[$aid] = $r;
                break;
            }
        }
    }
    $ownDocCounts = [];
    foreach (q('SELECT agent_id, count(*) AS n FROM knowledge_docs WHERE tenant_id=? AND agent_id IS NOT NULL GROUP BY agent_id', $u['tenant_id']) as $dc) {
        $ownDocCounts[$dc['agent_id']] = (int)$dc['n'];
    }
    $out = [];
    foreach ($visible as $aid => $a) {
        $runs = $runsByAgent[$aid] ?? [];
        $latest = $runs[0] ?? null;
        $completed = $completedByAgent[$aid] ?? null;
        $activeHash = (string)($a['fine_tune_hash'] ?? '');
        $latestHash = $completed !== null ? (string)$completed['manifest_hash'] : '';
        $out[] = [
            'id' => $aid,
            'name' => $a['name'],
            'job' => $a['job'],
            'state' => $a['state'],
            'runtime' => $a['runtime'],
            'fine_tune_hash' => $activeHash,
            'up_to_date' => $latestHash !== '' ? $activeHash === $latestHash : $activeHash === '',
            'pending_deploy' => $latestHash !== '' && $activeHash !== $latestHash,
            'has_training' => $completed !== null,
            'own_docs' => $ownDocCounts[$aid] ?? 0,
            'latest_run' => $latest !== null ? fine_tune_run_out($latest, true) : null,
            'runs' => array_map(fn($r) => fine_tune_run_out($r, false), array_slice($runs, 0, 12)),
        ];
    }
    return [
        'agents' => $out,
        'budget' => FINE_TUNE_AGENT_BUDGET,
        'max_file_mb' => (int)(FINE_TUNE_MAX_FILE_BYTES / 1048576),
        'max_chunks' => FINE_TUNE_MAX_CHUNKS,
        'extensions' => KNOWLEDGE_EXT,
        'threshold' => FINE_TUNE_PASS_SCORE,
        'pass_score' => FINE_TUNE_PASS_SCORE,
    ];
}

function fine_tune_run_get(array $u, string $runId): array
{
    $r = fine_tune_run_row($u, $runId);
    return fine_tune_run_out($r, true);
}

// ---------------------------------------------------------------- database: run editing & queueing

function fine_tune_create_run(array $u, string $agentId, array $b): array
{
    $a = fine_tune_agent_row($u, $agentId);
    $note = trim((string)($b['note'] ?? ''));
    if (mb_strlen($note) > 500) {
        api_fail(422, 'Note: 500 characters at most.');
    }
    $id = uuid4();
    q(
        "INSERT INTO fine_tune_runs(id, tenant_id, agent_id, status, note, created_by) VALUES (?,?,?,'draft',?,?)",
        $id, $u['tenant_id'], $a['id'], $note, $u['id'] ?? null
    );
    if (array_key_exists('data_base64', $b) || array_key_exists('text', $b)) {
        return fine_tune_add_doc($u, $id, $b);
    }
    return ['run' => fine_tune_run_get($u, $id)];
}

function fine_tune_edit_guard(array $run): void
{
    if (!in_array($run['status'], ['draft', 'failed'], true)) {
        api_fail(409, $run['status'] === 'completed'
            ? 'This run is already completed. Create a new run to add more files.'
            : 'The documents cannot be changed while training is running.');
    }
}

function fine_tune_add_doc(array $u, string $runId, array $b): array
{
    $run = fine_tune_run_row($u, $runId);
    fine_tune_edit_guard($run);
    $count = (int)(q1('SELECT count(*) AS n FROM fine_tune_docs WHERE run_id=? AND tenant_id=?', $run['id'], $u['tenant_id'])['n'] ?? 0);
    if ($count >= FINE_TUNE_DOCS_PER_RUN) {
        api_fail(409, 'A training run can hold at most ' . FINE_TUNE_DOCS_PER_RUN . ' files.');
    }
    [$title, $filename, $text] = knowledge_doc_input($b);
    if (mb_strlen($text) > FINE_TUNE_DOC_MAX_CHARS) {
        $text = mb_substr($text, 0, FINE_TUNE_DOC_MAX_CHARS);
    }
    $id = uuid4();
    $contentHash = hash('sha256', fine_tune_normalize($text));
    q(
        'INSERT INTO fine_tune_docs(id, run_id, tenant_id, title, filename, content, chars, created_by, content_hash) VALUES (?,?,?,?,?,?,?,?,?)',
        $id, $run['id'], $u['tenant_id'], $title, $filename, $text, mb_strlen($text), $u['id'] ?? null, $contentHash
    );
    if ($run['status'] === 'failed') {
        q("UPDATE fine_tune_runs SET status='draft', error=NULL, updated_at=now() WHERE id=? AND tenant_id=?", $run['id'], $u['tenant_id']);
    } else {
        q('UPDATE fine_tune_runs SET updated_at=now() WHERE id=? AND tenant_id=?', $run['id'], $u['tenant_id']);
    }
    $doc = q1('SELECT id, title, filename, chars, content_hash, created_at FROM fine_tune_docs WHERE id=?', $id);
    return ['doc' => fine_tune_doc_out($doc), 'run' => fine_tune_run_get($u, $run['id'])];
}

function fine_tune_delete_doc(array $u, string $runId, string $docId): array
{
    $run = fine_tune_run_row($u, $runId);
    fine_tune_edit_guard($run);
    $doc = is_uuid($docId)
        ? q1('SELECT id FROM fine_tune_docs WHERE id=? AND run_id=? AND tenant_id=?', $docId, $run['id'], $u['tenant_id'])
        : null;
    if (!$doc) {
        api_fail(404, 'Document not found');
    }
    q('DELETE FROM fine_tune_docs WHERE id=? AND run_id=? AND tenant_id=?', $docId, $run['id'], $u['tenant_id']);
    q('UPDATE fine_tune_runs SET updated_at=now() WHERE id=? AND tenant_id=?', $run['id'], $u['tenant_id']);
    return ['ok' => true, 'run' => fine_tune_run_get($u, $run['id'])];
}

function fine_tune_delete_run(array $u, string $runId): array
{
    $run = fine_tune_run_row($u, $runId);
    if (in_array($run['status'], ['queued', 'running'], true)) {
        api_fail(409, 'A training run in progress cannot be deleted.');
    }
    foreach (['fine_tune_checks', 'fine_tune_chunks', 'fine_tune_steps', 'fine_tune_docs'] as $table) {
        q("DELETE FROM $table WHERE run_id=? AND tenant_id=?", $run['id'], $u['tenant_id']);
    }
    q('DELETE FROM fine_tune_runs WHERE id=? AND tenant_id=?', $run['id'], $u['tenant_id']);
    fine_tune_qdrant_delete(['tenant_id' => $u['tenant_id'], 'run_id' => $run['id']]);
    return ['ok' => true];
}

function fine_tune_train_start(array $u, string $runId): array
{
    $run = fine_tune_run_row($u, $runId);
    if (in_array($run['status'], ['queued', 'running'], true)) {
        api_fail(409, 'Training is already in progress for this run.');
    }
    if ($run['status'] === 'completed') {
        api_fail(409, 'This run is already completed. Create a new run to train again.');
    }
    $docs = q('SELECT id, title, filename, content, chars FROM fine_tune_docs WHERE run_id=? AND tenant_id=? ORDER BY created_at, id', $run['id'], $u['tenant_id']);
    if ($docs === []) {
        api_fail(422, 'Add at least one file or note before starting training.');
    }
    foreach (['fine_tune_checks', 'fine_tune_chunks', 'fine_tune_steps'] as $table) {
        q("DELETE FROM $table WHERE run_id=? AND tenant_id=?", $run['id'], $u['tenant_id']);
    }
    q(
        "UPDATE fine_tune_runs SET status='queued', error=NULL, summary=NULL, manifest=NULL, manifest_hash='',
             lease_expires_at=NULL, completed_at=NULL, applied_at=NULL, updated_at=now()
         WHERE id=? AND tenant_id=?",
        $run['id'], $u['tenant_id']
    );
    event($u['tenant_id'], $run['agent_id'], 'fine_tune_queued', 'queued', $run['id']);
    return ['run' => fine_tune_run_get($u, $run['id'])];
}

// ---------------------------------------------------------------- database: retrieve / verify / apply

function fine_tune_stored_chunks(string $tenantId, string $runId): array
{
    $rows = q(
        'SELECT id, run_id, agent_id, doc_id, seq, title, filename, content, tokens, content_hash, dense_indexed
         FROM fine_tune_chunks WHERE run_id=? AND tenant_id=? ORDER BY seq, id',
        $runId, $tenantId
    );
    return array_map(fn($r) => [
        'id' => $r['id'], 'seq' => (int)$r['seq'], 'doc_id' => $r['doc_id'],
        'title' => $r['title'], 'filename' => (string)($r['filename'] ?? ''),
        'source' => (string)($r['filename'] ?? '') !== '' ? (string)$r['filename'] : (string)$r['title'],
        'content' => $r['content'], 'tokens' => fine_tune_json($r['tokens'] ?? []),
        'content_hash' => (string)($r['content_hash'] ?? ''),
        'dense_indexed' => fine_tune_bool($r['dense_indexed'] ?? false),
    ], $rows);
}

function fine_tune_retrieve_api(array $u, string $runId, array $b): array
{
    $run = fine_tune_run_row($u, $runId);
    if ($run['status'] !== 'completed') {
        api_fail(409, 'Train and verify this run before searching its index.');
    }
    $query = trim((string)($b['query'] ?? $b['question'] ?? ''));
    if ($query === '' || mb_strlen($query) > 1000) {
        api_fail(422, 'Ask a question (1 to 1000 characters).');
    }
    $limit = max(1, min(8, (int)($b['limit'] ?? 4)));
    $chunks = fine_tune_stored_chunks($u['tenant_id'], $run['id']);
    // Dense leg from Qdrant when available; any failure degrades to the lexical hybrid.
    $denseBySeq = fine_tune_dense_scores($u['tenant_id'], (string)$run['agent_id'], $run['id'], $chunks, $query, max(12, $limit * 3));
    $matches = fine_tune_hybrid_retrieve($chunks, $query, $limit, $denseBySeq);
    $ans = fine_tune_answer($chunks, $query, $limit, $denseBySeq, $matches);
    return [
        'query' => $query,
        'rag_mode' => $denseBySeq !== null && $denseBySeq !== [] ? 'hybrid' : 'lexical',
        'matches' => array_map(fn($m) => [
            'id' => $m['id'], 'seq' => $m['seq'], 'title' => $m['title'], 'content' => $m['content'],
            'score' => $m['score'],
            'dense_score' => $m['dense_score'] ?? null,
            'bm25_score' => $m['bm25_score'] ?? null,
            'tfidf_score' => $m['tfidf_score'] ?? null,
            'fused_score' => $m['fused_score'] ?? null,
        ], $matches),
        'answer' => $ans['answer'],
        'abstained' => $ans['abstained'],
        'sources' => $ans['sources'],
        'score' => $ans['score'],
        'context' => $ans['context'] ?? fine_tune_build_context($matches),
    ];
}

function fine_tune_verify_live(array $u, string $runId, array $b): array
{
    $run = fine_tune_run_row($u, $runId);
    if ($run['status'] !== 'completed') {
        api_fail(409, 'Train and verify this run before asking the live agent.');
    }
    $agent = fine_tune_agent_row($u, $run['agent_id']);
    if (!in_array($agent['state'], ['active', 'unhealthy'], true)) {
        api_fail(409, 'Start the agent before verifying its training live.');
    }
    $checks = q(
        "SELECT id, kind, question, expected, evidence FROM fine_tune_checks
         WHERE run_id=? AND tenant_id=? ORDER BY CASE kind WHEN 'fact' THEN 0 ELSE 1 END, created_at, id",
        $run['id'], $u['tenant_id']
    );
    if ($checks === []) {
        api_fail(409, 'This run has no verification checks.');
    }
    $selected = null;
    if (!empty($b['check_id']) && is_string($b['check_id'])) {
        foreach ($checks as $c) {
            if ($c['id'] === $b['check_id']) {
                $selected = $c;
                break;
            }
        }
        if ($selected === null) {
            api_fail(404, 'Check not found');
        }
    } else {
        foreach ($checks as $c) {
            if ($c['kind'] === 'fact') {
                $selected = $c;
                break;
            }
        }
        $selected ??= $checks[0];
    }
    $question = $selected['question'];
    // Unique session per verification call so prior test replies never pollute the agent's context.
    $session = 'ft-verify-' . bin2hex(random_bytes(6));
    try {
        $res = broker('POST', "/agents/{$agent['id']}/message", ['text' => $question, 'session' => $session], [], 200);
    } catch (StepError $e) {
        api_fail($e->getCode() >= 400 && $e->getCode() < 600 ? $e->getCode() : 502, $e->getMessage());
    }
    $reply = trim((string)($res['reply'] ?? ''));
    $check = [
        'kind' => $selected['kind'],
        'question' => $selected['question'],
        'expected' => $selected['expected'],
        'evidence' => fine_tune_json($selected['evidence'] ?? []),
    ];
    $graded = fine_tune_check_passed($check, $reply, 0.35);
    q(
        'UPDATE fine_tune_checks SET live_reply=?, live_passed=?, live_at=now() WHERE id=? AND tenant_id=?',
        $reply, $graded['passed'], $selected['id'], $u['tenant_id']
    );
    event($u['tenant_id'], $agent['id'], 'fine_tune_verified_live', $graded['passed'] ? 'completed' : 'failed', $selected['id']);
    return [
        'check_id' => $selected['id'], 'kind' => $selected['kind'], 'question' => $question,
        'expected' => $selected['expected'], 'reply' => $reply, 'passed' => $graded['passed'],
        'score' => $graded['score'], 'live' => true,
    ];
}

function fine_tune_ask_live(array $u, string $runId, array $b): array
{
    $run = fine_tune_run_row($u, $runId);
    if ($run['status'] !== 'completed') {
        api_fail(409, 'Train and verify this run before asking the live agent.');
    }
    $agent = fine_tune_agent_row($u, $run['agent_id']);
    if (!in_array($agent['state'], ['active', 'unhealthy'], true)) {
        api_fail(409, 'Start the agent before asking it about its training.');
    }
    $question = trim((string)($b['question'] ?? $b['text'] ?? ''));
    if ($question === '' || mb_strlen($question) > 4000) {
        api_fail(422, 'Ask a question (1 to 4000 characters).');
    }
    $session = 'ft-ask-' . substr(str_replace('-', '', (string)$run['id']), 0, 12);
    try {
        $res = broker('POST', "/agents/{$agent['id']}/message", ['text' => $question, 'session' => $session], [], 200);
    } catch (StepError $e) {
        api_fail($e->getCode() >= 400 && $e->getCode() < 600 ? $e->getCode() : 502, $e->getMessage());
    }
    return ['question' => $question, 'reply' => trim((string)($res['reply'] ?? '')), 'live' => true];
}

/** Full extracted text of one Fine Tuning document for previewing in the UI. */
function fine_tune_doc_get(array $u, string $runId, string $docId): array
{
    $run = fine_tune_run_row($u, $runId);
    if (!is_uuid($docId)) {
        api_fail(404, 'Document not found');
    }
    $d = q1(
        'SELECT id, title, filename, content, chars, content_hash, created_at FROM fine_tune_docs WHERE id=? AND run_id=? AND tenant_id=?',
        $docId, $run['id'], $u['tenant_id']
    );
    if (!$d) {
        api_fail(404, 'Document not found');
    }
    return fine_tune_doc_out($d) + ['content' => (string)$d['content']];
}

/**
 * Copies a Fine Tuning document into knowledge_docs for the same agent so it can be
 * shared/pooled across the agent's Knowledge Circles (bridging Fine Tuning & Own files).
 */
function fine_tune_share_doc_to_knowledge(array $u, string $runId, string $docId): array
{
    $run = fine_tune_run_row($u, $runId);
    if (!is_uuid($docId)) {
        api_fail(404, 'Document not found');
    }
    $d = q1(
        'SELECT id, title, filename, content, chars FROM fine_tune_docs WHERE id=? AND run_id=? AND tenant_id=?',
        $docId, $run['id'], $u['tenant_id']
    );
    if (!$d) {
        api_fail(404, 'Document not found');
    }
    $existing = q1(
        'SELECT id, agent_id, circle_id, title, filename, chars, created_at FROM knowledge_docs WHERE tenant_id=? AND agent_id=? AND lower(title)=lower(?) LIMIT 1',
        $u['tenant_id'], $run['agent_id'], (string)$d['title']
    );
    if ($existing) {
        return ['doc' => knowledge_doc_out($existing), 'already_shared' => true];
    }
    if ((int)(q1('SELECT count(*) AS n FROM knowledge_docs WHERE tenant_id=?', $u['tenant_id'])['n'] ?? 0) >= KNOWLEDGE_MAX_DOCS) {
        api_fail(409, 'Your company already has ' . KNOWLEDGE_MAX_DOCS . ' knowledge files. Remove some before sharing more.');
    }
    $id = uuid4();
    q(
        'INSERT INTO knowledge_docs(id, tenant_id, agent_id, circle_id, title, filename, content, chars, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
        $id, $u['tenant_id'], $run['agent_id'], null, (string)$d['title'], (string)($d['filename'] ?? ''),
        (string)$d['content'], (int)$d['chars'], $u['id'] ?? null
    );
    $row = q1('SELECT id, agent_id, circle_id, title, filename, chars, created_at FROM knowledge_docs WHERE id=?', $id);
    return ['doc' => knowledge_doc_out($row), 'already_shared' => false];
}

/** Adds a manager-authored Q&A verification check to a training run and evaluates it immediately. */
function fine_tune_add_check(array $u, string $runId, array $b): array
{
    $run = fine_tune_run_row($u, $runId);
    $question = trim((string)($b['question'] ?? ''));
    $expected = trim((string)($b['expected'] ?? ''));
    if (mb_strlen($question) < 3 || mb_strlen($question) > 500) {
        api_fail(422, 'Write a question (3 to 500 characters).');
    }
    if (mb_strlen($expected) < 2 || mb_strlen($expected) > 500) {
        api_fail(422, 'Write the expected answer or keywords (2 to 500 characters).');
    }
    $chunks = fine_tune_stored_chunks($u['tenant_id'], $run['id']);
    $answer = '';
    $passed = false;
    $score = 0;
    $terms = fine_tune_tokens($expected);
    $evidence = ['terms' => $terms, 'chunk_seq' => 0];
    if ($chunks !== []) {
        $denseBySeq = fine_tune_dense_scores($u['tenant_id'], $run['agent_id'], $run['id'], $chunks, $question, 12);
        $ans = fine_tune_answer($chunks, $question, 3, $denseBySeq);
        $answer = $ans['answer'];
        $graded = fine_tune_check_passed(['kind' => 'fact', 'question' => $question, 'expected' => $expected, 'evidence' => $evidence], $answer, 0.5);
        $passed = $graded['passed'];
        $score = $graded['score'];
    }
    $id = uuid4();
    q(
        'INSERT INTO fine_tune_checks(id, run_id, tenant_id, kind, custom, question, expected, answer, passed, score, evidence)
         VALUES (?,?,?,?,true,?,?,?,?,?,?::jsonb)',
        $id, $run['id'], $u['tenant_id'], 'fact', $question, $expected, $answer, $passed, $score,
        json_encode($evidence, JSON_UNESCAPED_UNICODE)
    );
    return ['check' => [
        'id' => $id, 'kind' => 'fact', 'custom' => true, 'question' => $question,
        'expected' => $expected, 'answer' => $answer, 'passed' => $passed, 'score' => $score,
        'evidence' => $evidence, 'live_reply' => null, 'live_passed' => null, 'live_at' => null,
    ]];
}

/** Deletes a verification check from a training run. */
function fine_tune_delete_check(array $u, string $runId, string $checkId): array
{
    $run = fine_tune_run_row($u, $runId);
    if (!is_uuid($checkId)) {
        api_fail(404, 'Check not found');
    }
    $c = q1('SELECT id FROM fine_tune_checks WHERE id=? AND run_id=? AND tenant_id=?', $checkId, $run['id'], $u['tenant_id']);
    if (!$c) {
        api_fail(404, 'Check not found');
    }
    q('DELETE FROM fine_tune_checks WHERE id=? AND run_id=? AND tenant_id=?', $checkId, $run['id'], $u['tenant_id']);
    return ['ok' => true];
}

/**
 * Unpublishes/removes active fine-tuning training from an agent (both DB hash & live runtime),
 * clears its dense Qdrant vectors, and preserves historical runs so managers can re-apply later.
 */
function fine_tune_unpublish(array $u, string $agentId): array
{
    $agent = fine_tune_agent_row($u, $agentId);
    $live = false;
    if (in_array($agent['state'], ['active', 'unhealthy'], true)) {
        try {
            broker('PUT', "/agents/{$agent['id']}/fine-tune", ['fine_tune' => null], [], 40);
            $live = true;
        } catch (StepError $e) {
            api_fail($e->getCode() >= 400 && $e->getCode() < 600 ? $e->getCode() : 502, 'Could not remove live training: ' . $e->getMessage());
        }
    }
    q("UPDATE agents SET fine_tune_hash='' WHERE id=? AND tenant_id=?", $agent['id'], $u['tenant_id']);
    q('UPDATE fine_tune_runs SET applied_at=NULL WHERE agent_id=? AND tenant_id=?', $agent['id'], $u['tenant_id']);
    try {
        fine_tune_qdrant_delete(['tenant_id' => $u['tenant_id'], 'agent_id' => $agent['id']]);
    } catch (Throwable) {
        // Best-effort cleanup when Qdrant is offline.
    }
    event($u['tenant_id'], $agent['id'], 'fine_tune_unpublished', 'completed', $agent['id']);
    return ['ok' => true, 'live' => $live, 'pending_deploy' => !$live];
}

function fine_tune_apply(array $u, string $runId): array
{
    $run = fine_tune_run_row($u, $runId);
    if ($run['status'] !== 'completed' || empty($run['manifest']) || (string)($run['manifest_hash'] ?? '') === '') {
        api_fail(409, 'Only a completed and verified training run can be applied.');
    }
    $agent = fine_tune_agent_row($u, $run['agent_id']);
    $manifest = fine_tune_json($run['manifest']);
    if (!is_array($manifest) || $manifest === []) {
        api_fail(409, 'This training run has no compiled training package.');
    }
    $summary = fine_tune_json($run['summary'] ?? []);
    if (!is_array($summary)) {
        $summary = [];
    }
    if (in_array($agent['state'], ['active', 'unhealthy'], true)) {
        try {
            broker('PUT', "/agents/{$agent['id']}/fine-tune", ['fine_tune' => $manifest], [], 40);
        } catch (StepError $e) {
            api_fail($e->getCode() >= 400 && $e->getCode() < 600 ? $e->getCode() : 502, $e->getMessage());
        }
        q('UPDATE agents SET fine_tune_hash=? WHERE id=? AND tenant_id=?', (string)$run['manifest_hash'], $agent['id'], $u['tenant_id']);
        $summary['published'] = true;
        $summary['pending_deploy'] = false;
        q(
            'UPDATE fine_tune_runs SET applied_at=now(), summary=?::jsonb, updated_at=now() WHERE id=? AND tenant_id=?',
            json_encode($summary, JSON_UNESCAPED_UNICODE), $run['id'], $u['tenant_id']
        );
        event($u['tenant_id'], $agent['id'], 'fine_tune_applied', 'completed', $run['id']);
        return ['applied' => true, 'live' => true, 'pending_deploy' => false, 'run' => fine_tune_run_get($u, $run['id'])];
    }
    $summary['published'] = false;
    $summary['pending_deploy'] = true;
    q(
        'UPDATE fine_tune_runs SET summary=?::jsonb, updated_at=now() WHERE id=? AND tenant_id=?',
        json_encode($summary, JSON_UNESCAPED_UNICODE), $run['id'], $u['tenant_id']
    );
    event($u['tenant_id'], $agent['id'], 'fine_tune_scheduled', 'queued', $run['id']);
    return [
        'applied' => false, 'live' => false, 'pending_deploy' => true,
        'message' => 'Training is saved and will be applied the next time the agent is started or redeployed.',
        'run' => fine_tune_run_get($u, $run['id']),
    ];
}

// ---------------------------------------------------------------- deploy integration & trainer daemon

/** The compiled training package of the latest completed run for an agent (null = none). */
function fine_tune_for_agent(string $tenantId, string $agentId): ?array
{
    $r = q1(
        "SELECT manifest FROM fine_tune_runs WHERE tenant_id=? AND agent_id=? AND status='completed'
         AND manifest IS NOT NULL AND manifest_hash <> '' ORDER BY completed_at DESC NULLS LAST, created_at DESC LIMIT 1",
        $tenantId, $agentId
    );
    if (!$r) {
        return null;
    }
    $m = fine_tune_json($r['manifest'] ?? null);
    return is_array($m) && $m !== [] ? $m : null;
}

function fine_tune_hash_for_agent(string $tenantId, string $agentId): string
{
    return (string)(q1(
        "SELECT manifest_hash FROM fine_tune_runs WHERE tenant_id=? AND agent_id=? AND status='completed'
         AND manifest_hash <> '' ORDER BY completed_at DESC NULLS LAST, created_at DESC LIMIT 1",
        $tenantId, $agentId
    )['manifest_hash'] ?? '');
}

/** Deletes all fine-tuning data for an agent (called when the agent is deleted). */
function fine_tune_cleanup_agent(string $tenantId, string $agentId): void
{
    $runIds = q('SELECT id FROM fine_tune_runs WHERE tenant_id=? AND agent_id=?', $tenantId, $agentId);
    if ($runIds === []) {
        return;
    }
    foreach (['fine_tune_checks', 'fine_tune_chunks', 'fine_tune_steps', 'fine_tune_docs'] as $table) {
        q("DELETE FROM $table WHERE tenant_id=? AND run_id IN (SELECT id FROM fine_tune_runs WHERE tenant_id=? AND agent_id=?)", $tenantId, $tenantId, $agentId);
    }
    q('DELETE FROM fine_tune_runs WHERE tenant_id=? AND agent_id=?', $tenantId, $agentId);
    fine_tune_qdrant_delete(['tenant_id' => $tenantId, 'agent_id' => $agentId]);
}

/** Re-queues interrupted runs (all on startup, or only expired leases periodically). */
function fine_tune_recover_runs(bool $startup = false): int
{
    if ($startup) {
        $rows = q("UPDATE fine_tune_runs SET status='queued', lease_expires_at=NULL, updated_at=now() WHERE status='running' RETURNING id");
    } else {
        $rows = q("UPDATE fine_tune_runs SET status='queued', lease_expires_at=NULL, updated_at=now()
                   WHERE status='running' AND (lease_expires_at IS NULL OR lease_expires_at < now()) RETURNING id");
    }
    return count($rows);
}

function fine_tune_claim_run(): ?array
{
    return q1(
        "UPDATE fine_tune_runs SET status='running', lease_expires_at=now() + (? * interval '1 second'), updated_at=now()
         WHERE id = (SELECT id FROM fine_tune_runs WHERE status='queued' ORDER BY updated_at, id FOR UPDATE SKIP LOCKED LIMIT 1)
         RETURNING *",
        FINE_TUNE_LEASE_SECONDS
    );
}

function fine_tune_step_set(string $runId, string $tenantId, string $key, string $label, string $status, string $detail, int $progress, ?int $durationMs = null): void
{
    $seqMap = ['extract' => 1, 'chunk' => 2, 'index' => 3, 'train' => 4, 'verify' => 5, 'publish' => 6];
    $seq = $seqMap[$key] ?? 9;
    $existing = q1('SELECT id, started_at FROM fine_tune_steps WHERE run_id=? AND tenant_id=? AND key=?', $runId, $tenantId, $key);
    if (!$existing) {
        q(
            "INSERT INTO fine_tune_steps(run_id, tenant_id, seq, key, label, status, detail, progress, started_at, finished_at, duration_ms)
             VALUES (?,?,?,?,?,?,?,?, CASE WHEN ?='pending' THEN NULL ELSE now() END,
                     CASE WHEN ? IN ('completed','failed','skipped') THEN now() ELSE NULL END, ?)",
            $runId, $tenantId, $seq, $key, $label, $status, $detail, $progress, $status, $status, $durationMs
        );
        return;
    }
    if ($durationMs === null && in_array($status, ['completed', 'failed', 'skipped'], true) && !empty($existing['started_at'])) {
        $durationMs = max(0, (int)round((microtime(true) - (float)strtotime((string)$existing['started_at'])) * 1000));
    }
    q(
        "UPDATE fine_tune_steps SET label=?, status=?, detail=?, progress=?,
             finished_at = CASE WHEN ? IN ('completed','failed','skipped') THEN now() ELSE finished_at END,
             duration_ms = COALESCE(?, duration_ms)
         WHERE run_id=? AND tenant_id=? AND key=?",
        $label, $status, $detail, $progress, $status, $durationMs, $runId, $tenantId, $key
    );
}

/** Runs the pure pipeline for a claimed run, persists every stage and publishes if verified. */
function fine_tune_process_run(array $run): void
{
    $runId = (string)$run['id'];
    $tenantId = (string)$run['tenant_id'];
    $agentId = (string)$run['agent_id'];
    $timings = [];
    try {
        $docs = q('SELECT id, title, filename, content, chars FROM fine_tune_docs WHERE run_id=? AND tenant_id=? ORDER BY created_at, id', $runId, $tenantId);
        $onStep = function (string $key, string $label, string $status, string $detail, int $progress) use ($runId, $tenantId, &$timings): void {
            if ($status === 'running') {
                $timings[$key] = microtime(true);
                fine_tune_step_set($runId, $tenantId, $key, $label, 'running', $detail, $progress);
                return;
            }
            $dur = isset($timings[$key]) ? (int)round((microtime(true) - $timings[$key]) * 1000) : null;
            fine_tune_step_set($runId, $tenantId, $key, $label, $status, $detail, $progress, $dur);
        };
        fine_tune_step_set($runId, $tenantId, 'publish', 'Publish context package', 'pending', 'Waiting for verification', 80);

        // Preserve manager-authored custom Q&A checks across re-training runs.
        $customChecks = q(
            'SELECT id, question, expected FROM fine_tune_checks WHERE run_id=? AND tenant_id=? AND custom=true ORDER BY created_at, id',
            $runId, $tenantId
        );

        // Build a dense Qdrant indexer callback so step 3 embeds into Qdrant BEFORE step 5 verifies!
        $denseIndexer = function (array $chunks) use ($run, $tenantId, $agentId, $runId): array {
            $version = hash('sha256', json_encode(array_column($chunks, 'content_hash')));
            $rag = fine_tune_rag_index_run($run, $chunks, $version);
            $scorer = null;
            $batchScorer = null;
            if (!empty($rag['dense_indexed'])) {
                $scorer = function (string $question) use ($tenantId, $agentId, $runId, $chunks): ?array {
                    return fine_tune_dense_scores($tenantId, $agentId, $runId, $chunks, $question, 12, true);
                };
                $batchScorer = function (array $questions) use ($tenantId, $agentId, $runId, $chunks): array {
                    return fine_tune_dense_scores_batch($tenantId, $agentId, $runId, $chunks, $questions, 12);
                };
            }
            return ['rag' => $rag, 'scorer' => $scorer, 'batch_scorer' => $batchScorer];
        };

        $res = fine_tune_analyze($run, $docs, $onStep, $denseIndexer, $customChecks);
        q('DELETE FROM fine_tune_chunks WHERE run_id=? AND tenant_id=?', $runId, $tenantId);
        q('DELETE FROM fine_tune_checks WHERE run_id=? AND tenant_id=?', $runId, $tenantId);
        $denseFlag = !empty($res['summary']['dense_indexed']);
        foreach ($res['chunks'] as $c) {
            q(
                'INSERT INTO fine_tune_chunks(run_id, tenant_id, agent_id, doc_id, seq, title, filename, content, tokens, content_hash, dense_indexed)
                 VALUES (?,?,?,?,?,?,?,?,?::jsonb,?,?)',
                $runId, $tenantId, $agentId, $c['doc_id'], (int)$c['seq'], $c['title'], (string)($c['filename'] ?? ''), $c['content'],
                json_encode($c['tokens'], JSON_UNESCAPED_UNICODE), (string)($c['content_hash'] ?? ''), $denseFlag
            );
        }
        foreach ($res['checks'] as $c) {
            q(
                'INSERT INTO fine_tune_checks(id, run_id, tenant_id, kind, custom, question, expected, answer, passed, score, evidence)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?::jsonb)',
                uuid4(), $runId, $tenantId, $c['kind'], !empty($c['custom']), $c['question'], $c['expected'] ?? '', $c['answer'] ?? '',
                !empty($c['passed']), (int)($c['score'] ?? 0), json_encode($c['evidence'] ?? [], JSON_UNESCAPED_UNICODE)
            );
        }
        if ($res['error'] !== null) {
            q(
                "UPDATE fine_tune_runs SET status='failed', summary=?::jsonb, manifest=NULL, manifest_hash='', error=?,
                     lease_expires_at=NULL, completed_at=NULL, updated_at=now() WHERE id=? AND tenant_id=?",
                json_encode($res['summary'], JSON_UNESCAPED_UNICODE), $res['error'], $runId, $tenantId
            );
            event($tenantId, $agentId, 'fine_tune_failed', 'failed', $res['error']);
            return;
        }
        $summary = $res['summary'];
        q(
            "UPDATE fine_tune_runs SET manifest=?::jsonb, manifest_hash=?, summary=?::jsonb, error=NULL,
                 lease_expires_at=now() + interval '120 seconds', updated_at=now() WHERE id=? AND tenant_id=?",
            json_encode($res['manifest'], JSON_UNESCAPED_UNICODE), $res['manifest_hash'],
            json_encode($summary, JSON_UNESCAPED_UNICODE), $runId, $tenantId
        );

        $timings['publish'] = microtime(true);
        fine_tune_step_set($runId, $tenantId, 'publish', 'Publish context package', 'running', 'Publishing the verified training package', 86);
        $agent = q1("SELECT * FROM agents WHERE id=? AND tenant_id=? AND state <> 'deleted'", $agentId, $tenantId);
        $published = false;
        $pendingDeploy = true;
        $publishStatus = 'completed';
        $publishDetail = 'Saved — will be applied when the agent is started or redeployed';
        if ($agent && in_array($agent['state'], ['active', 'unhealthy'], true)) {
            try {
                broker('PUT', "/agents/{$agent['id']}/fine-tune", ['fine_tune' => $res['manifest']], [], 40);
                $published = true;
                $pendingDeploy = false;
                $publishDetail = 'Live on the running agent';
                q('UPDATE agents SET fine_tune_hash=? WHERE id=? AND tenant_id=?', $res['manifest_hash'], $agentId, $tenantId);
            } catch (StepError $e) {
                $publishStatus = 'failed';
                $publishDetail = 'Saved for the next deploy — live publish failed: ' . $e->getMessage();
                error_log("fine tune live publish to agent $agentId failed: " . $e->getMessage());
            }
        }
        $dur = isset($timings['publish']) ? (int)round((microtime(true) - $timings['publish']) * 1000) : null;
        fine_tune_step_set($runId, $tenantId, 'publish', 'Publish context package', $publishStatus, $publishDetail, 94, $dur);
        $summary['published'] = $published;
        $summary['pending_deploy'] = $pendingDeploy;
        q(
            "UPDATE fine_tune_runs SET status='completed', summary=?::jsonb, applied_at=CASE WHEN ? THEN now() ELSE NULL END,
                 lease_expires_at=NULL, completed_at=now(), updated_at=now() WHERE id=? AND tenant_id=?",
            json_encode($summary, JSON_UNESCAPED_UNICODE), $published, $runId, $tenantId
        );
        event($tenantId, $agentId, $published ? 'fine_tune_applied' : 'fine_tune_trained', 'completed', $runId);
    } catch (Throwable $e) {
        $message = $e instanceof HttpError || $e instanceof StepError
            ? $e->getMessage()
            : 'Unexpected training error';
        if (!$e instanceof HttpError && !$e instanceof StepError) {
            error_log("fine tune run $runId crashed: " . get_class($e));
        }
        q("UPDATE fine_tune_steps SET status='failed', finished_at=now() WHERE run_id=? AND tenant_id=? AND status='running'", $runId, $tenantId);
        q(
            "UPDATE fine_tune_runs SET status='failed', error=?, lease_expires_at=NULL, updated_at=now() WHERE id=? AND tenant_id=?",
            mb_substr($message, 0, 500), $runId, $tenantId
        );
        event($tenantId, $agentId, 'fine_tune_failed', 'failed', mb_substr($message, 0, 300));
    }
}

function fine_tune_trainer_tick(): int
{
    $run = fine_tune_claim_run();
    if (!$run) {
        return 0;
    }
    fine_tune_process_run($run);
    return 1;
}
