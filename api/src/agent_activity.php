<?php
declare(strict_types=1);
/* Collect real agent transcript events used by knowledge and memory review features. */
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jobs.php';
require_once __DIR__ . '/agentfather.php'; // redact()

/** Pulls new events from every running agent into agent_activity (called by the worker). */
function ingest_agent_activity(): int
{
    $added = 0;
    $rows = q("SELECT a.id, a.tenant_id, COALESCE(c.cursor, '0') AS cursor FROM agents a
               LEFT JOIN agent_activity_cursor c ON c.agent_id = a.id
               WHERE a.state IN ('active', 'unhealthy')");
    foreach ($rows as $a) {
        try {
            $res = broker('GET', "/agents/{$a['id']}/activity", null, ['after' => $a['cursor']], 30);
        } catch (StepError $e) {
            q(
                "INSERT INTO agent_activity_cursor(agent_id, live, checked_at, error) VALUES (?, false, now(), ?)
                 ON CONFLICT (agent_id) DO UPDATE SET live=false, checked_at=now(), error=EXCLUDED.error",
                $a['id'],
                mb_substr($e->getMessage(), 0, 300)
            );
            continue;
        }
        foreach ($res['events'] ?? [] as $e) {
            $meta = is_array($e['meta'] ?? null) ? $e['meta'] : [];
            if (isset($meta['args'])) {
                $meta['args'] = redact((string)$meta['args']);
            }
            $text = (string)($e['text'] ?? '');
            if (($e['kind'] ?? '') === 'task.started' && str_starts_with(ltrim($text), '[memory-review]')) {
                // The platform asking the agent what it learned: marked, and shown as such in the activity.
                $meta['memory_review'] = true;
                $text = 'Reviewing its recent conversations to share what it learned with its circle';
            }
            $done = q(
                'INSERT INTO agent_activity(tenant_id, agent_id, source_key, ts, kind, text, meta)
                 VALUES (?, ?, ?, to_timestamp(? / 1000.0), ?, ?, ?::jsonb)
                 ON CONFLICT (agent_id, source_key) DO NOTHING RETURNING id',
                $a['tenant_id'],
                $a['id'],
                (string)$e['key'],
                (int)$e['ts'],
                (string)$e['kind'],
                redact($text),
                json_encode($meta)
            );
            $added += count($done);
        }
        q(
            "INSERT INTO agent_activity_cursor(agent_id, cursor, live, checked_at, error) VALUES (?, ?, true, now(), NULL)
             ON CONFLICT (agent_id) DO UPDATE SET cursor=EXCLUDED.cursor, live=true, checked_at=now(), error=NULL",
            $a['id'],
            (string)($res['cursor'] ?? $a['cursor'])
        );
    }
    return $added;
}
