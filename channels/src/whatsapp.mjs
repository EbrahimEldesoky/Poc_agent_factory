import { mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pino from 'pino';
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import {
  chunkText,
  formatPendingQuestionForWhatsApp,
  formatProposalForWhatsApp,
  isApprovalText,
  isBotTokenLike,
  isRejectionText,
  markdownToWhatsApp,
  redactSecrets,
} from './format.mjs';
import {
  classifyInboundWhatsAppMessage,
  phoneFromJid,
  SELF_CHAT_REPLY_PREFIX,
} from './whatsapp_gate.mjs';
import {
  agentReplyPrefix,
  createAgentRouteStore,
  isExitText,
  parseAgentCode,
  parseAgentMention,
  stripAgentCode,
} from './wa_agents.mjs';

class BoundedSet {
  constructor(max = 512) {
    this.max = max;
    this.set = new Set();
  }
  add(v) {
    if (!v) return;
    this.set.add(v);
    while (this.set.size > this.max) {
      this.set.delete(this.set.values().next().value);
    }
  }
  has(v) {
    return Boolean(v) && this.set.has(v);
  }
}

/** Manages Agent Father's Baileys WhatsApp Web gateway, QR pairing, and chat loop. */
export function createWhatsAppController({ dataDir, apiClient, channelsToken, onLog = console.error }) {
  const authDir = join(dataDir, 'whatsapp-auth');
  const logger = pino({ level: 'silent' });
  const recentlySentIds = new BoundedSet(512);
  const seenMessageIds = new BoundedSet(1024);
  const chatQueues = new Map();
  const pendingQuestionByChat = new Map();
  const pendingProposalByChat = new Map();
  const failedCodeChats = new Map(); // chatId → timestamp of last failed #code attempt (non-self-chat)
  const FAILED_CODE_TTL_MS = 15 * 60 * 1000;
  const resolveCache = new Map(); // key → { route, at } (short TTL to keep switching snappy)
  const RESOLVE_CACHE_TTL_MS = 30 * 1000;
  const agentRoutes = createAgentRouteStore(dataDir);

  function startTypingKeepAlive(chatId) {
    sock?.sendPresenceUpdate('composing', chatId).catch(() => {});
    const timer = setInterval(() => {
      sock?.sendPresenceUpdate('composing', chatId).catch(() => {});
    }, 7000);
    return () => {
      clearInterval(timer);
      sock?.sendPresenceUpdate('paused', chatId).catch(() => {});
    };
  }

  let sock = null;
  let status = 'disconnected'; // disconnected | pairing | connecting | connected | expired | error
  let qr = null;
  let phone = null;
  let name = null;
  let error = null;
  let connectedAtSec = 0;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let generation = 0;
  let waiters = [];

  let accessMode = 'self_chat';
  let allowedUsers = [];

  const safeLog = (msg) => onLog(`[whatsapp] ${redactSecrets(msg, [channelsToken])}`);

  function notifyWaiters() {
    const list = waiters;
    waiters = [];
    for (const resolve of list) resolve();
  }

  function clearReconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function hasSavedCreds() {
    const credsPath = join(authDir, 'creds.json');
    if (!existsSync(credsPath)) return false;
    try {
      const parsed = JSON.parse(readFileSync(credsPath, 'utf8'));
      return Boolean(parsed?.registered || parsed?.me?.id);
    } catch {
      return false;
    }
  }

  function clearAuthDir() {
    rmSync(authDir, { recursive: true, force: true });
    mkdirSync(authDir, { recursive: true, mode: 0o700 });
  }

  async function closeSocket(logoutFirst = false) {
    clearReconnect();
    generation++;
    const current = sock;
    sock = null;
    if (!current) return;
    try {
      if (logoutFirst) {
        await Promise.race([
          current.logout(),
          new Promise((r) => setTimeout(r, 3000)),
        ]);
      }
    } catch {
      // Ignore logout failure when already disconnected.
    }
    try {
      current.end(undefined);
    } catch {
      // Ignore socket teardown error.
    }
  }

  async function sendWhatsAppReply(chatId, rawText, isSelfChat) {
    if (!sock) return;
    const formatted = markdownToWhatsApp(rawText);
    const prefix = isSelfChat ? SELF_CHAT_REPLY_PREFIX : '';
    const maxBody = Math.max(1000, 3900 - prefix.length);
    const chunks = chunkText(formatted, maxBody);
    for (const chunk of chunks) {
      const payload = `${prefix}${chunk}`;
      const sent = await sock.sendMessage(chatId, { text: payload });
      if (sent?.key?.id) {
        recentlySentIds.add(sent.key.id);
      }
    }
  }

  function resolveNumberedQuestionReply(chatId, text) {
    const pq = pendingQuestionByChat.get(chatId);
    if (!pq || !Array.isArray(pq.questions) || pq.questions.length !== 1) return text;
    const q = pq.questions[0];
    if (!Array.isArray(q?.options) || q.options.length === 0) return text;
    const trimmed = text.trim();
    if (/^\d+$/.test(trimmed)) {
      const idx = Number(trimmed) - 1;
      if (idx >= 0 && idx < q.options.length) {
        return q.options[idx].label;
      }
    }
    if (q.multi_select && /^\d+(?:\s*[,;]\s*\d+)+$/.test(trimmed)) {
      const labels = trimmed
        .split(/[,;]/)
        .map((n) => q.options[Number(n.trim()) - 1]?.label)
        .filter(Boolean);
      if (labels.length > 0) return labels.join(', ');
    }
    return text;
  }

  async function handleInboundText({ chatId, senderId, isSelfChat, text, pushName }) {
    if (!sock) return;
    const stopTyping = startTypingKeepAlive(chatId);
    try {
      const pendingProp = pendingProposalByChat.get(chatId);
      if (pendingProp && pendingProp.status === 'pending') {
        if (pendingProp.action_type === 'create' && isBotTokenLike(text)) {
          try {
            const res = await apiClient.applyProposal(pendingProp.id, {
              channel: 'whatsapp',
              sender_id: senderId,
              is_self_chat: isSelfChat,
              telegram_token: text.trim(),
            });
            pendingProposalByChat.delete(chatId);
            const acct = res.agent?.channel_account || '';
            const uname = acct.replace(/^@/, '');
            const linkLine = uname ? `\n🔗 https://t.me/${uname}` : '';
            await sendWhatsAppReply(
              chatId,
              `✅ ${res.proposal?.result_note || 'Agent created and deployment started.'}${linkLine}`,
              isSelfChat
            );
          } catch (err) {
            await sendWhatsAppReply(
              chatId,
              `❌ Could not deploy agent: ${err?.message || 'Validation failed.'}`,
              isSelfChat
            );
          }
          return;
        }

        if (pendingProp.action_type !== 'create' && isApprovalText(text)) {
          try {
            const res = await apiClient.applyProposal(pendingProp.id, {
              channel: 'whatsapp',
              sender_id: senderId,
              is_self_chat: isSelfChat,
            });
            pendingProposalByChat.delete(chatId);
            await sendWhatsAppReply(
              chatId,
              `✅ Applied: ${res.proposal?.result_note || res.proposal?.title || 'Done.'}`,
              isSelfChat
            );
          } catch (err) {
            await sendWhatsAppReply(
              chatId,
              `❌ Could not apply action: ${err?.message || 'Error.'}`,
              isSelfChat
            );
          }
          return;
        }

        if (isRejectionText(text)) {
          try {
            await apiClient.rejectProposal(pendingProp.id, {
              channel: 'whatsapp',
              sender_id: senderId,
              is_self_chat: isSelfChat,
            });
            pendingProposalByChat.delete(chatId);
            await sendWhatsAppReply(chatId, '❌ Action dismissed.', isSelfChat);
          } catch (err) {
            await sendWhatsAppReply(chatId, `⚠️ ${err?.message || 'Could not dismiss.'}`, isSelfChat);
          }
          return;
        }
      }

      const resolvedMessage = resolveNumberedQuestionReply(chatId, text);
      const res = await apiClient.sendTurn({
        channel: 'whatsapp',
        external_chat_id: chatId,
        sender_id: senderId,
        sender_name: pushName || '',
        is_self_chat: isSelfChat,
        message: resolvedMessage,
      });

      pendingQuestionByChat.delete(chatId);
      pendingProposalByChat.delete(chatId);

      const parts = [];
      if (res.reply) parts.push(res.reply);
      if (res.pending_question && Array.isArray(res.pending_question.questions) && res.pending_question.questions.length > 0) {
        pendingQuestionByChat.set(chatId, res.pending_question);
        parts.push(formatPendingQuestionForWhatsApp(res.pending_question));
      }
      const pendingList = Array.isArray(res.pending_proposals) ? res.pending_proposals : [];
      const latestPending = pendingList.find((p) => p && p.status === 'pending');
      if (latestPending) {
        pendingProposalByChat.set(chatId, latestPending);
        parts.push(formatProposalForWhatsApp(latestPending));
      }

      if (parts.length > 0) {
        await sendWhatsAppReply(chatId, parts.join('\n\n'), isSelfChat);
      }
    } catch (err) {
      await sendWhatsAppReply(
        chatId,
        `⚠️ ${err?.message || 'Agent Father could not answer right now.'}`,
        isSelfChat
      ).catch(() => {});
    } finally {
      stopTyping();
    }
  }

  async function sendAgentReply(chatId, name, rawText, isSelfChat) {
    if (!sock) return;
    const prefix = isSelfChat ? agentReplyPrefix(name) : '';
    for (const chunk of chunkText(markdownToWhatsApp(rawText), Math.max(1000, 3900 - prefix.length))) {
      const sent = await sock.sendMessage(chatId, { text: `${prefix}${chunk}` });
      if (sent?.key?.id) recentlySentIds.add(sent.key.id);
    }
  }

  /**
   * Picks the agent a message asks for: its code (anyone with the agent's link) or "@Name" (only people
   * allowed to use Agent Father). Returns { route, body } or null when the message names no agent.
   */
  async function pickAgent(text, canUseAgentFather, chatId = null) {
    const code = parseAgentCode(text);
    if (code) {
      const cached = resolveCache.get(`code:${code}`);
      if (cached && Date.now() - cached.at < RESOLVE_CACHE_TTL_MS) {
        return { route: cached.route, body: stripAgentCode(text) };
      }
      let lastErr = null;
      // If a newly created agent is still starting up, retry quietly for a few seconds so the user
      // connects smoothly without seeing a premature "not running" error.
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          const res = await apiClient.resolveAgent({ code });
          const route = { agent_id: res.agent_id, name: res.name };
          resolveCache.set(`code:${code}`, { route, at: Date.now() });
          return { route, body: stripAgentCode(text) };
        } catch (err) {
          lastErr = err;
          if (err?.status === 409 && /starting up/i.test(String(err?.message || '')) && attempt < 5) {
            if (chatId) await sock?.sendPresenceUpdate('composing', chatId).catch(() => {});
            await new Promise((r) => setTimeout(r, 2000));
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    }
    const mention = canUseAgentFather ? parseAgentMention(text) : null;
    if (mention) {
      const mKey = `name:${mention.name.toLowerCase()}`;
      const cached = resolveCache.get(mKey);
      if (cached && Date.now() - cached.at < RESOLVE_CACHE_TTL_MS) {
        return { route: cached.route, body: mention.rest };
      }
      try {
        const res = await apiClient.resolveAgent({ name: mention.name, owner: true });
        const route = { agent_id: res.agent_id, name: res.name };
        resolveCache.set(mKey, { route, at: Date.now() });
        return { route, body: mention.rest };
      } catch (err) {
        if (err?.status === 404) return null; // not an agent name: the message goes to Agent Father
        throw err;
      }
    }
    return null;
  }

  /**
   * A message for an agent on the shared number. Returns false when it is not for an agent
   * (then Agent Father handles it, if the sender may use it).
   */
  async function handleAgentText({ chatId, senderId, isSelfChat, text, canUseAgentFather }) {
    const current = agentRoutes.get(chatId);
    if (current && isExitText(text)) {
      agentRoutes.delete(chatId);
      failedCodeChats.delete(chatId);
      const back = canUseAgentFather ? ' You are back with Agent Father.' : ' Open an agent link to talk again.';
      await sendWhatsAppReply(chatId, `👋 You left the chat with *${current.name}*.${back}`, isSelfChat);
      return true;
    }
    const explicitCode = parseAgentCode(text);
    const trimmedLower = String(text ?? '').trim().toLowerCase();
    const isAfCommand = /^\/(start|help|agents|new|newchat|reset)\b/.test(trimmedLower);
    let picked = null;
    try {
      picked = await pickAgent(text, canUseAgentFather, chatId);
    } catch (err) {
      // Unknown code from someone who may not use Agent Father: stay silent (it may not be meant for us,
      // e.g. another Agent Factory linked to the same number).
      if (err?.status === 404 && !canUseAgentFather && !current) return true;
      // The user explicitly tried to switch to another agent code that isn't ready: clear the stale
      // previous route so their next message ("Hi") doesn't get answered by the wrong old agent.
      if (explicitCode) {
        agentRoutes.delete(chatId);
        if (!isSelfChat) failedCodeChats.set(chatId, Date.now());
      }
      // The sender explicitly asked for an agent: say why it is not available.
      await sendWhatsAppReply(chatId, `⚠️ ${err?.message || 'This agent is not available right now.'}`, isSelfChat);
      return true;
    }
    const route = picked?.route || current;
    if (!route) {
      if (!isSelfChat && !isAfCommand) {
        const failedAt = failedCodeChats.get(chatId) || 0;
        if (failedAt && Date.now() - failedAt < FAILED_CODE_TTL_MS) {
          if (isExitText(text)) {
            failedCodeChats.delete(chatId);
            return true;
          }
          await sendWhatsAppReply(chatId, '⚠️ No agent is active in this chat. Send a valid agent link (#code) to start chatting.', isSelfChat);
          return true;
        }
        if (failedAt) failedCodeChats.delete(chatId);
      }
      if (isAfCommand) failedCodeChats.delete(chatId);
      return false;
    }

    failedCodeChats.delete(chatId);
    const stopTyping = startTypingKeepAlive(chatId);
    try {
      let body = text;
      let introHeader = '';
      if (picked) {
        agentRoutes.set(chatId, route);
        body = picked.body;
        const switched = !current || current.agent_id !== route.agent_id;
        if (!body) {
          if (switched) {
            await sendAgentReply(chatId, route.name, `💬 You are now chatting with *${route.name}*. Send *exit* to leave.`, isSelfChat);
          }
          return true;
        }
        if (switched) {
          introHeader = `💬 _Connected to *${route.name}* (send *exit* to leave)_\n\n`;
        }
      }
      const res = await apiClient.agentMessage({ agent_id: route.agent_id, sender_id: senderId, text: body });
      await sendAgentReply(chatId, route.name, `${introHeader}${res.reply || '…'}`, isSelfChat);
    } catch (err) {
      if (err?.status === 404) {
        agentRoutes.delete(chatId);
        resolveCache.clear();
      }
      await sendAgentReply(chatId, route.name, `⚠️ ${err?.message || `${route.name} could not answer right now.`}`, isSelfChat).catch(() => {});
    } finally {
      stopTyping();
    }
    return true;
  }

  function enqueueChatWork(chatId, fn) {
    const prev = chatQueues.get(chatId) || Promise.resolve();
    const next = prev.then(fn, fn).finally(() => {
      if (chatQueues.get(chatId) === next) {
        chatQueues.delete(chatId);
      }
    });
    chatQueues.set(chatId, next);
  }

  async function resolveWaVersion() {
    try {
      const res = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('version fetch timeout')), 5000)),
      ]);
      return res?.version;
    } catch {
      return undefined;
    }
  }

  async function openSocket(gen) {
    mkdirSync(authDir, { recursive: true, mode: 0o700 });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const version = await resolveWaVersion();
    if (gen !== generation) return;

    const nextSock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger,
      printQRInTerminal: false,
      browser: ['Agent Factory', 'Chrome', '120.0'],
      syncFullHistory: false,
      markOnlineOnConnect: false,
      getMessage: async () => ({ conversation: '' }),
    });
    sock = nextSock;

    nextSock.ev.on('creds.update', () => {
      saveCreds().catch((err) => safeLog(`saveCreds error: ${err?.message}`));
    });

    nextSock.ev.on('connection.update', (update) => {
      if (gen !== generation) return;
      const { connection, lastDisconnect, qr: nextQr } = update;

      if (nextQr) {
        status = 'pairing';
        qr = nextQr;
        error = null;
        notifyWaiters();
      }

      if (connection === 'open') {
        reconnectAttempts = 0;
        status = 'connected';
        qr = null;
        error = null;
        phone = phoneFromJid(nextSock.user?.id || '');
        name = nextSock.user?.name || nextSock.user?.verifiedName || null;
        connectedAtSec = Math.floor(Date.now() / 1000) - 5;
        notifyWaiters();
        return;
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const msgText = String(lastDisconnect?.error?.message || '');

        if (statusCode === DisconnectReason.loggedOut) {
          clearAuthDir();
          sock = null;
          status = 'disconnected';
          qr = null;
          phone = null;
          name = null;
          error = 'WhatsApp was logged out from your phone. Scan the QR code again to reconnect.';
          notifyWaiters();
          return;
        }

        if (statusCode === DisconnectReason.connectionReplaced) {
          sock = null;
          status = 'disconnected';
          qr = null;
          error = 'WhatsApp session was replaced by another connection.';
          notifyWaiters();
          return;
        }

        if (msgText.toLowerCase().includes('qr refs attempts ended') || (status === 'pairing' && !hasSavedCreds() && statusCode === 408)) {
          clearAuthDir();
          sock = null;
          status = 'expired';
          qr = null;
          error = 'QR code expired before scanning. Click Connect WhatsApp to generate a new QR.';
          notifyWaiters();
          return;
        }

        if (statusCode === DisconnectReason.restartRequired || statusCode === 515) {
          status = 'connecting';
          qr = null;
          clearReconnect();
          reconnectTimer = setTimeout(() => {
            if (gen === generation) openSocket(gen).catch((e) => safeLog(e.message));
          }, 1000);
          return;
        }

        // Only auto-reconnect when credentials exist (paired session); don't hammer while unpaired.
        if (hasSavedCreds()) {
          status = 'connecting';
          const delay = Math.min(30000, 2000 * Math.pow(2, Math.min(reconnectAttempts, 4)));
          reconnectAttempts++;
          clearReconnect();
          reconnectTimer = setTimeout(() => {
            if (gen === generation) openSocket(gen).catch((e) => safeLog(e.message));
          }, delay);
        } else {
          status = 'error';
          qr = null;
          error = msgText || 'Could not reach WhatsApp Web. Try again.';
          notifyWaiters();
        }
      }
    });

    nextSock.ev.on('messages.upsert', ({ messages, type }) => {
      if (gen !== generation) return;
      for (const msg of messages || []) {
        const decision = classifyInboundWhatsAppMessage({
          msg,
          upsertType: type,
          ownJid: nextSock.user?.id || '',
          ownLid: nextSock.user?.lid || '',
          accessMode,
          allowedUsers,
          recentlySentIds,
          seenMessageIds,
          minTimestampSec: connectedAtSec,
        });
        if (!decision.accept) {
          // Someone who may not use Agent Father: only answered when talking to an agent (code or open route).
          const c = decision.candidate;
          if (!c || !(agentRoutes.has(c.chatId) || parseAgentCode(c.text))) continue;
          if (msg.key?.id) seenMessageIds.add(msg.key.id);
          enqueueChatWork(c.chatId, () => handleAgentText({ ...c, canUseAgentFather: false }));
          continue;
        }
        if (msg.key?.id) seenMessageIds.add(msg.key.id);
        enqueueChatWork(decision.chatId, async () => {
          if (await handleAgentText({ ...decision, canUseAgentFather: true })) return;
          await handleInboundText({ ...decision, pushName: msg.pushName || '' });
        });
      }
    });
  }

  async function connect({ reset = false, access_mode: mode, allowed_users: users } = {}) {
    if (mode) accessMode = mode;
    if (Array.isArray(users)) allowedUsers = users;

    if (!reset && status === 'connected' && sock) {
      return getStatus();
    }

    await closeSocket(reset);
    if (reset || !hasSavedCreds()) {
      clearAuthDir();
      phone = null;
      name = null;
    }
    status = hasSavedCreds() ? 'connecting' : 'pairing';
    qr = null;
    error = null;
    reconnectAttempts = 0;

    const myGen = generation;
    openSocket(myGen).catch((err) => {
      if (myGen === generation) {
        status = 'error';
        error = err?.message || 'WhatsApp connection failed';
        notifyWaiters();
      }
    });

    // Wait briefly (up to 8s) so the initial QR code or open event returns immediately to the UI.
    await Promise.race([
      new Promise((resolve) => {
        if (qr || status === 'connected' || status === 'error' || status === 'expired') {
          resolve();
          return;
        }
        waiters.push(resolve);
      }),
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]);

    return getStatus();
  }

  async function disconnect() {
    await closeSocket(true);
    clearAuthDir();
    status = 'disconnected';
    qr = null;
    phone = null;
    name = null;
    error = null;
    pendingQuestionByChat.clear();
    pendingProposalByChat.clear();
    failedCodeChats.clear();
    agentRoutes.clear();
    notifyWaiters();
    return getStatus();
  }

  function setPolicy({ access_mode: mode, allowed_users: users } = {}) {
    if (mode && ['self_chat', 'allowlist', 'open'].includes(mode)) {
      accessMode = mode;
    }
    if (Array.isArray(users)) {
      allowedUsers = users.map((u) => String(u).replace(/\D+/g, '')).filter(Boolean);
    }
    return getStatus();
  }

  async function resumeIfPaired() {
    if (hasSavedCreds()) {
      await connect({ reset: false });
    }
  }

  function getStatus() {
    return {
      status,
      connected: status === 'connected',
      qr,
      phone,
      name,
      error,
      access_mode: accessMode,
      allowed_users: allowedUsers,
    };
  }

  return { connect, disconnect, setPolicy, resumeIfPaired, status: getStatus };
}
