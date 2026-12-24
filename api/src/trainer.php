<?php
declare(strict_types=1);
/*
 * Fine-tuning trainer: a long-running CLI process (compose service "trainer", same image as the API).
 * It claims queued training runs with a lease, executes extract -> chunk -> index -> train -> verify
 * -> publish, records every step for the UI, and recovers runs left behind by a crash.
 */
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/knowledge.php';
require_once __DIR__ . '/fine_tuning.php';

assert_api_config(false);
db_init();
$recovered = fine_tune_recover_runs(true);
if ($recovered > 0) {
    fwrite(STDERR, "trainer recovered $recovered interrupted training run(s)\n");
}
fwrite(STDERR, "trainer started\n");
$lastRecover = 0.0;
while (true) {
    try {
        if (fine_tune_trainer_tick() > 0) {
            continue;
        }
        if (microtime(true) - $lastRecover > 10) {
            fine_tune_recover_runs(false);
            $lastRecover = microtime(true);
        }
    } catch (Throwable $e) {
        fwrite(STDERR, 'trainer loop error: ' . get_class($e) . ': ' . $e->getMessage() . "\n");
        db_reconnect_after($e);
    }
    usleep(500_000);
}
