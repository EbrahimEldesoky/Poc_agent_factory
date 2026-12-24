<?php
declare(strict_types=1);
/*
 * Learner: a long-running CLI process (compose service "learner", same image as the API).
 *
 * Responsibilities:
 *  1. Drains the durable async shared-memory fan-out queue (knowledge_sync_queue) in parallel
 *     via curl_multi, waking up immediately on PostgreSQL NOTIFY knowledge_sync (sub-second!).
 *  2. Periodically reviews active memory-circle agents' recent conversations (with DB leases so
 *     multiple learner replicas are safe) and immediately fans out any newly learned facts.
 */
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/knowledge.php';

assert_api_config(false);
db_init();

$listenRegistered = false;
$registerListen = static function () use (&$listenRegistered): void {
    try {
        q('LISTEN ' . KNOWLEDGE_NOTIFY_CHANNEL);
        $listenRegistered = true;
    } catch (Throwable $e) {
        $listenRegistered = false;
        fwrite(STDERR, 'learner LISTEN warning: ' . get_class($e) . "\n");
    }
};

$registerListen();
$lastReviewAt = 0.0;
$reviewPollSeconds = 5.0; // check for newly quiet conversations every 5s (fast!)

fwrite(STDERR, "learner started (fast async mode)\n");
while (true) {
    try {
        // Always drain pending async fan-out queue FIRST (non-blocking for fast propagation).
        $drained = knowledge_sync_drain();
        if ($drained['synced'] > 0 || $drained['failed'] > 0) {
            fwrite(STDERR, "learner sync: synced={$drained['synced']} failed={$drained['failed']} skipped={$drained['skipped']}\n");
        }

        // Run conversation review pass on its fast cadence.
        $now = microtime(true);
        if ($now - $lastReviewAt >= $reviewPollSeconds) {
            $lastReviewAt = $now;
            knowledge_memory_tick();
        }

        // Wait briefly for a PostgreSQL NOTIFY event (sub-second wake-up) or fall back to 1s sleep.
        if (!$listenRegistered) {
            $registerListen();
        }
        $notified = false;
        if ($listenRegistered && method_exists(pdo(), 'pgsqlGetNotify')) {
            $note = pdo()->pgsqlGetNotify(PDO::FETCH_ASSOC, 1000);
            $notified = is_array($note);
        }
        if (!$notified) {
            usleep(250_000); // 250ms idle backoff before next poll if no blocking notify support
        }
    } catch (Throwable $e) {
        fwrite(STDERR, 'learner loop error: ' . get_class($e) . ': ' . $e->getMessage() . "\n");
        $listenRegistered = false; // LISTEN again on the new connection
        db_reconnect_after($e);
        sleep(2);
    }
}
