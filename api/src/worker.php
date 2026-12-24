<?php
declare(strict_types=1);
/* Job worker: a long-running CLI process (compose service "worker", same image as the API). */
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/office.php';
require_once __DIR__ . '/knowledge.php';
require_once __DIR__ . '/fine_tuning.php';

assert_api_config(false);
db_init();
$recovered = recover_interrupted_jobs(true);
if ($recovered > 0) {
    fwrite(STDERR, "worker recovered $recovered interrupted job(s)\n");
}
fwrite(STDERR, "worker started\n");
$lastReconcile = 0.0;
$lastAutoRedeploy = 0.0;
while (true) {
    try {
        if ($job = claim_job()) {
            fwrite(STDERR, "job {$job['id']} {$job['type']} started\n");
            run_job($job);
            continue;
        }
        // Agent activity (3D office, shared memory) is read by the separate "activity" service.
        if (microtime(true) - $lastReconcile > 5) {
            recover_interrupted_jobs(false);
            reconcile();
            $lastReconcile = microtime(true);
        }
        if (microtime(true) - $lastAutoRedeploy > 60) {
            if ($queuedAgent = auto_redeploy_tick()) {
                fwrite(STDERR, "auto rolling redeploy queued for agent $queuedAgent\n");
            }
            $lastAutoRedeploy = microtime(true);
        }
    } catch (Throwable $e) {
        fwrite(STDERR, 'worker loop error: ' . get_class($e) . ': ' . $e->getMessage() . "\n");
        db_reconnect_after($e);
    }
    usleep(500_000);
}
