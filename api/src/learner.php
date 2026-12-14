<?php
declare(strict_types=1);
/*
 * Learner: a long-running CLI process (compose service "learner", same image as the API). For knowledge
 * circles with shared memory on, it asks each member what it learned in its recent conversations and
 * shares the new facts live with the other members. Separate from the worker: a review waits for the
 * agent's answer (up to two minutes), which must never hold up deployments.
 */
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/knowledge.php';

assert_api_config(false);
db_init();
fwrite(STDERR, "learner started\n");
while (true) {
    try {
        knowledge_memory_tick();
    } catch (Throwable $e) {
        fwrite(STDERR, 'learner loop error: ' . get_class($e) . "\n");
    }
    sleep(15);
}
