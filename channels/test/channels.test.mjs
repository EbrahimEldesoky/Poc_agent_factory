import test from 'node:test';
import assert from 'node:assert/strict';
import { validateChannelsEnv, verifyToken } from '../src/config.mjs';
import {
  chunkText,
  formatPendingQuestionForWhatsApp,
  formatProposalForWhatsApp,
  isApprovalText,
  isBotTokenLike,
  isRejectionText,
  markdownToTelegramHtml,
  markdownToWhatsApp,
  redactSecrets,
} from '../src/format.mjs';
import { classifyInboundWhatsAppMessage, SELF_CHAT_REPLY_PREFIX } from '../src/whatsapp_gate.mjs';

test('config validation rejects weak/missing tokens and accepts strong config', () => {
  const bad = validateChannelsEnv({
    CHANNELS_TOKEN: 'changeme',
    API_URL: 'not-a-url',
    BROKER_URL: 'ftp://broker:8100',
    CHANNELS_PORT: '99999',
  });
  assert.equal(bad.length, 4);
  assert.ok(!bad.join(' ').includes('changeme'));

  const sampleToken = 'a'.repeat(32);
  const good = validateChannelsEnv({
    CHANNELS_TOKEN: sampleToken,
    API_URL: 'http://api:8000',
    BROKER_URL: 'http://broker:8100',
    CHANNELS_PORT: '8200',
  });
  assert.deepEqual(good, []);

  assert.equal(verifyToken(sampleToken, sampleToken), true);
  assert.equal(verifyToken(sampleToken, 'wrong'), false);
  assert.equal(verifyToken('short', 'short'), false);
});

test('formatting, token detection, and secret redaction', () => {
  const fakeBot = '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef1234';
  assert.equal(isBotTokenLike(fakeBot), true);
  assert.equal(isBotTokenLike('hello world'), false);
  assert.ok(!redactSecrets(`tok=${fakeBot} key=sk-ant-api03-1234567890abcdefghij`, ['secret-chan-token-1234']).includes('ABCDEFGHIJKLMNOPQRSTUVWXYZ'));

  const html = markdownToTelegramHtml('## Title\nHello **world** and `code <1>`');
  assert.ok(html.includes('<b>Title</b>'));
  assert.ok(html.includes('<b>world</b>'));
  assert.ok(html.includes('<code>code &lt;1&gt;</code>'));

  const wa = markdownToWhatsApp('### Status\n**Nova** is [online](https://t.me/nova_bot)');
  assert.ok(wa.includes('*Status*'));
  assert.ok(wa.includes('*Nova*'));
  assert.ok(wa.includes('online (https://t.me/nova_bot)'));

  const chunks = chunkText('line1\n'.repeat(1000), 500);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.length <= 500));

  const pqText = formatPendingQuestionForWhatsApp({
    questions: [{
      question: 'Which runtime?',
      options: [{ label: 'OpenClaw', description: 'Recommended', recommended: true }],
    }],
  });
  assert.ok(pqText.includes('1. *OpenClaw* ⭐ (Recommended)'));

  const propText = formatProposalForWhatsApp({
    action_type: 'switch',
    title: 'Turn Off: Nova',
    summary: 'Turn off Nova',
  });
  assert.ok(propText.includes('Reply *approve*'));

  assert.equal(isApprovalText('approve'), true);
  assert.equal(isApprovalText('موافق'), true);
  assert.equal(isRejectionText('dismiss'), true);
  assert.equal(isRejectionText('رفض'), true);
});

test('WhatsApp message gate enforces self-chat, allowlist, echo-guard, and group/history filtering', () => {
  const base = {
    upsertType: 'append',
    ownJid: '201012345678:4@s.whatsapp.net',
    ownLid: '99887766554433:4@lid',
    accessMode: 'self_chat',
    allowedUsers: [],
    recentlySentIds: new Set(['sent-1']),
    seenMessageIds: new Set(['seen-1']),
    minTimestampSec: 1700000000,
  };

  // Self-chat via phone JID
  const selfPn = classifyInboundWhatsAppMessage({
    ...base,
    msg: { key: { id: 'm1', fromMe: true, remoteJid: '201012345678@s.whatsapp.net' }, messageTimestamp: 1700000010, message: { conversation: 'list agents' } },
  });
  assert.equal(selfPn.accept, true);
  assert.equal(selfPn.isSelfChat, true);

  // Self-chat via LID
  const selfLid = classifyInboundWhatsAppMessage({
    ...base,
    msg: { key: { id: 'm2', fromMe: true, remoteJid: '99887766554433@lid' }, messageTimestamp: 1700000010, message: { extendedTextMessage: { text: 'status' } } },
  });
  assert.equal(selfLid.accept, true);

  // Outbound message sent by owner to another contact MUST be ignored
  const toFriend = classifyInboundWhatsAppMessage({
    ...base,
    msg: { key: { id: 'm3', fromMe: true, remoteJid: '201099999999@s.whatsapp.net' }, messageTimestamp: 1700000010, message: { conversation: 'hey bro' } },
  });
  assert.equal(toFriend.accept, false);
  assert.equal(toFriend.reason, 'from_me_other_chat');

  // Stranger DM in self_chat mode MUST be ignored
  const strangerDm = classifyInboundWhatsAppMessage({
    ...base,
    upsertType: 'notify',
    msg: { key: { id: 'm4', fromMe: false, remoteJid: '201099999999@s.whatsapp.net' }, messageTimestamp: 1700000010, message: { conversation: 'hack' } },
  });
  assert.equal(strangerDm.accept, false);
  assert.equal(strangerDm.reason, 'not_self_chat');

  // Echo by ID or reply prefix MUST be ignored
  assert.equal(classifyInboundWhatsAppMessage({
    ...base,
    msg: { key: { id: 'sent-1', fromMe: true, remoteJid: '201012345678@s.whatsapp.net' }, messageTimestamp: 1700000010, message: { conversation: 'hi' } },
  }).reason, 'echo_id');
  assert.equal(classifyInboundWhatsAppMessage({
    ...base,
    msg: { key: { id: 'm5', fromMe: true, remoteJid: '201012345678@s.whatsapp.net' }, messageTimestamp: 1700000010, message: { conversation: `${SELF_CHAT_REPLY_PREFIX}reply` } },
  }).reason, 'echo_prefix');

  // Group and broadcast and stale history MUST be ignored
  assert.equal(classifyInboundWhatsAppMessage({
    ...base,
    upsertType: 'notify',
    accessMode: 'open',
    msg: { key: { id: 'm6', fromMe: false, remoteJid: '120363000@g.us', participant: '201099999999@s.whatsapp.net' }, messageTimestamp: 1700000010, message: { conversation: 'hi' } },
  }).reason, 'group_ignored');
  assert.equal(classifyInboundWhatsAppMessage({
    ...base,
    msg: { key: { id: 'm7', fromMe: true, remoteJid: '201012345678@s.whatsapp.net' }, messageTimestamp: 1699999000, message: { conversation: 'old' } },
  }).reason, 'stale_history');

  // Allowlist mode resolves remoteJidAlt PN twin for LID DMs
  const allowedAlt = classifyInboundWhatsAppMessage({
    ...base,
    upsertType: 'notify',
    accessMode: 'allowlist',
    allowedUsers: ['201055566677'],
    msg: { key: { id: 'm8', fromMe: false, remoteJid: '1122334455@lid', remoteJidAlt: '201055566677@s.whatsapp.net' }, messageTimestamp: 1700000010, message: { conversation: 'turn off nova' } },
  });
  assert.equal(allowedAlt.accept, true);
  assert.equal(allowedAlt.senderId, '201055566677');
});

test('agents on the shared WhatsApp number: codes, mentions, exit and the echo guard', async () => {
  const { parseAgentCode, stripAgentCode, parseAgentMention, isExitText, agentReplyPrefix, createAgentRouteStore } =
    await import('../src/wa_agents.mjs');

  assert.equal(parseAgentCode('Hi Nova! #1A2b3c4D'), '1a2b3c4d');
  assert.equal(parseAgentCode('#1a2b3c4d'), '1a2b3c4d');
  assert.equal(parseAgentCode('see #1a2b3c4d5 and #xyz'), null);
  assert.equal(parseAgentCode('price is 1a2b3c4d'), null);
  assert.equal(stripAgentCode('Hi Nova! #1a2b3c4d'), 'Hi Nova!');
  assert.equal(stripAgentCode('#1a2b3c4d'), '');

  assert.deepEqual(parseAgentMention('@Nova: what are your hours?'), { name: 'Nova', rest: 'what are your hours?' });
  assert.deepEqual(parseAgentMention('@Nova'), { name: 'Nova', rest: '' });
  assert.equal(parseAgentMention('hello @Nova'), null);

  for (const t of ['exit', 'EXIT', '#exit', '/quit', ' quitter ', 'sortir!']) assert.equal(isExitText(t), true, t);
  for (const t of ['exit the building', 'how do I exit?', 'stop']) assert.equal(isExitText(t), false, t);

  // A stranger with an agent code is not accepted for Agent Father but exposes a routing candidate.
  const base = { upsertType: 'notify', ownJid: '201012345678:3@s.whatsapp.net', ownLid: '', accessMode: 'self_chat', minTimestampSec: 0 };
  const customer = classifyInboundWhatsAppMessage({
    ...base,
    msg: { key: { id: 'c1', fromMe: false, remoteJid: '33612345678@s.whatsapp.net' }, messageTimestamp: 1700000010, message: { conversation: 'Hi Nova! #1a2b3c4d' } },
  });
  assert.equal(customer.accept, false);
  assert.equal(customer.candidate.chatId, '33612345678@s.whatsapp.net');
  assert.equal(customer.candidate.senderId, '33612345678');
  assert.equal(customer.candidate.text, 'Hi Nova! #1a2b3c4d');

  // An agent reply in the owner's self-chat is never fed back in.
  const echo = classifyInboundWhatsAppMessage({
    ...base,
    upsertType: 'append',
    msg: { key: { id: 'c2', fromMe: true, remoteJid: '201012345678@s.whatsapp.net' }, messageTimestamp: 1700000010, message: { conversation: `${agentReplyPrefix('Nova')}Hello!` } },
  });
  assert.equal(echo.reason, 'echo_prefix');

  // The chat → agent map survives a restart.
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'wa-routes-'));
  const store = createAgentRouteStore(dir);
  store.set('chat-a', { agent_id: 'id-a', name: 'Nova' });
  assert.equal(createAgentRouteStore(dir).get('chat-a').name, 'Nova');
  store.delete('chat-a');
  assert.equal(createAgentRouteStore(dir).has('chat-a'), false);
});
