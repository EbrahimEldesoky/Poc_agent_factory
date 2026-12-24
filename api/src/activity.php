<?php
declare(strict_types=1);
/*
 * Activity reader: a long-running CLI process (compose service "activity", same image as the API).
 * Reads what each running agent (and Agent Father) really did, for the 3D office and the shared
 * memory. Separate from the worker, whose jobs (an agent creation can wait minutes for its health
 * check) must never freeze the office's live view. Polling is adaptive (see office_ingest).
 */
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/office.php';

assert_api_config(false);
db_init();
fwrite(STDERR, "activity reader started\n");
while (true) {
    try {
        office_ingest();
        office_ingest_agentfather();
    } catch (Throwable $e) {
        fwrite(STDERR, 'activity loop error: ' . get_class($e) . ': ' . $e->getMessage() . "\n");
        db_reconnect_after($e);
    }
    $sleep = max(2, min(15, (int)(getenv('ACTIVITY_POLL_SECONDS') ?: 3)));
    sleep($sleep);
}
