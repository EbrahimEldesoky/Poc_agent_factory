import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMentionInsertion,
  filterMentionCandidates,
  findMentionTrigger,
  parseMentionRouting,
} from '../web/src/office-mentions.ts';

const AGENTS = [
  {name: 'Maya'},
  {name: 'Roma'},
  {name: 'Sam'},
  {name: 'Samira'},
  {name: 'Support Bot'},
];

const CANDIDATES = [
  {
    id: '__everyone__', insert: 'everyone', label: '@everyone', kind: 'everyone',
    status: 'active', statusLabel: '4/5 running', color: '#60a5fa',
    sub: 'All agents in the office', active: true, aliases: ['everyone', 'all', 'tous'],
  },
  ...AGENTS.map((a) => ({
    id: a.name, insert: a.name, label: `@${a.name}`, kind: 'agent',
    status: 'active', statusLabel: 'Waiting', color: '#4ade80', sub: 'Agent', active: true,
  })),
  {
    id: '__agent_father__', insert: 'Agent Father', label: '@Agent Father', kind: 'father',
    status: 'active', statusLabel: 'Waiting', color: '#e9c46a',
    sub: 'Creates & manages your agents', active: true, aliases: ['agent father', 'agentfather', 'father'],
  },
];

test('findMentionTrigger detects @ at start, after whitespace, and multi-word Agent Father prefix', () => {
  assert.deepEqual(findMentionTrigger('@', 1, CANDIDATES), {start: 0, end: 1, query: ''});
  assert.deepEqual(findMentionTrigger('Hello @ma', 9, CANDIDATES), {start: 6, end: 9, query: 'ma'});
  assert.deepEqual(findMentionTrigger('@Agent F', 8, CANDIDATES), {start: 0, end: 8, query: 'Agent F'});
  assert.equal(findMentionTrigger('@Maya hello', 11, CANDIDATES), null);
  assert.equal(findMentionTrigger('email@domain.com', 16, CANDIDATES), null);
});

test('filterMentionCandidates ranks prefix matches and aliases cleanly', () => {
  const all = filterMentionCandidates(CANDIDATES, 'all');
  assert.equal(all[0].insert, 'everyone');

  const sam = filterMentionCandidates(CANDIDATES, 'sam');
  assert.deepEqual(sam.map((x) => x.insert), ['Sam', 'Samira']);

  const af = filterMentionCandidates(CANDIDATES, 'father');
  assert.equal(af[0].insert, 'Agent Father');
});

test('applyMentionInsertion replaces active @query and places cursor cleanly', () => {
  const trigger = findMentionTrigger('Ask @ma to check', 7, CANDIDATES);
  assert.ok(trigger);
  const res = applyMentionInsertion('Ask @ma to check', trigger, 'Maya');
  assert.equal(res.text, 'Ask @Maya to check');
  assert.equal(res.cursor, 9);

  const endRes = applyMentionInsertion('@ev', {start: 0, end: 3, query: 'ev'}, 'everyone');
  assert.equal(endRes.text, '@everyone ');
  assert.equal(endRes.cursor, 10);
});

test('parseMentionRouting resolves @everyone, multiple agents longest-first, and Agent Father', () => {
  const r1 = parseMentionRouting('@everyone, introduce yourselves', AGENTS);
  assert.equal(r1.mentionsEveryone, true);
  assert.equal(r1.cleanedMessage, 'introduce yourselves');

  const r2 = parseMentionRouting('@Samira and @Maya discuss pricing', AGENTS);
  assert.deepEqual(r2.mentionedAgents.map((a) => a.name), ['Samira', 'Maya']);
  assert.equal(r2.cleanedMessage, 'discuss pricing');

  const r3 = parseMentionRouting('@Support Bot check tickets', AGENTS);
  assert.deepEqual(r3.mentionedAgents.map((a) => a.name), ['Support Bot']);
  assert.equal(r3.cleanedMessage, 'check tickets');

  const r4 = parseMentionRouting('@Agent Father list all agents', AGENTS);
  assert.equal(r4.mentionsFather, true);
  assert.equal(r4.fatherFirst, true);
  assert.equal(r4.cleanedMessage, 'list all agents');

  const r5 = parseMentionRouting('@Maya go to @Agent Father office', AGENTS);
  assert.equal(r5.mentionsFather, true);
  assert.equal(r5.fatherFirst, false);
  assert.deepEqual(r5.mentionedAgents.map((a) => a.name), ['Maya']);

  const r6 = parseMentionRouting('Café @Roma, bonjour!', AGENTS);
  assert.deepEqual(r6.mentionedAgents.map((a) => a.name), ['Roma']);
  assert.equal(r6.cleanedMessage, 'Café , bonjour!');
});
