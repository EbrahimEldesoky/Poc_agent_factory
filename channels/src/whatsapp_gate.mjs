/**
 * Pure WhatsApp inbound message classifier and JID/LID helpers.
 * Kept side-effect free so access control and echo-loop guards are strictly unit-tested.
 */

export const SELF_CHAT_REPLY_PREFIX = '⚡ *Agent Father*\n';
/** Agent replies in the owner's self-chat start with "🤖 *Name*" (see wa_agents.mjs). */
const AGENT_SELF_REPLY_RE = /^🤖 \*[^*\n]{1,60}\*\n/;

/** Normalizes a Baileys JID/LID by stripping the multi-device `:device` suffix. */
export function normalizeWhatsAppJid(jid) {
  const raw = String(jid ?? '').trim();
  if (!raw) return '';
  const at = raw.indexOf('@');
  if (at === -1) return raw;
  const user = raw.slice(0, at).split(':')[0];
  const domain = raw.slice(at + 1);
  return `${user}@${domain}`;
}

/** Extracts digits from a phone-based JID or raw phone string. */
export function phoneFromJid(value) {
  const norm = normalizeWhatsAppJid(value);
  if (!norm) return '';
  const userPart = norm.split('@')[0];
  return userPart.replace(/\D+/g, '');
}

/** Extracts plain text from supported WhatsApp message shapes. */
export function extractMessageText(message) {
  if (!message || typeof message !== 'object') return '';
  const m = message.ephemeralMessage?.message
    || message.viewOnceMessage?.message
    || message.viewOnceMessageV2?.message
    || message;
  const text = m.conversation
    || m.extendedTextMessage?.text
    || m.imageMessage?.caption
    || m.videoMessage?.caption
    || m.documentMessage?.caption
    || '';
  return typeof text === 'string' ? text.trim() : '';
}

/**
 * Decides whether a Baileys `messages.upsert` item should be forwarded to Agent Father.
 * Prevents echo loops, broadcast/group leakage, stale history replay, and unauthorized senders.
 */
export function classifyInboundWhatsAppMessage({
  msg,
  upsertType,
  ownJid,
  ownLid,
  accessMode = 'self_chat',
  allowedUsers = [],
  recentlySentIds = null,
  seenMessageIds = null,
  minTimestampSec = 0,
}) {
  if (!msg?.key || !msg.message) {
    return { accept: false, reason: 'empty_message' };
  }
  if (upsertType !== 'notify' && upsertType !== 'append') {
    return { accept: false, reason: 'unsupported_upsert_type' };
  }

  const msgId = String(msg.key.id ?? '');
  if (msgId && seenMessageIds?.has(msgId)) {
    return { accept: false, reason: 'duplicate' };
  }
  if (msgId && recentlySentIds?.has(msgId)) {
    return { accept: false, reason: 'echo_id' };
  }

  const rawChatId = String(msg.key.remoteJid ?? '');
  const chatId = normalizeWhatsAppJid(rawChatId);
  if (!chatId || chatId === 'status@broadcast' || chatId.endsWith('@broadcast') || chatId.endsWith('@newsletter')) {
    return { accept: false, reason: 'broadcast' };
  }
  if (chatId.endsWith('@g.us')) {
    return { accept: false, reason: 'group_ignored' };
  }

  const ts = Number(msg.messageTimestamp ?? 0);
  if (minTimestampSec > 0 && ts > 0 && ts < minTimestampSec) {
    return { accept: false, reason: 'stale_history' };
  }

  const text = extractMessageText(msg.message);
  if (!text) {
    return { accept: false, reason: 'no_text' };
  }
  if (text.startsWith(SELF_CHAT_REPLY_PREFIX.trimEnd()) || (msg.key.fromMe && AGENT_SELF_REPLY_RE.test(text))) {
    return { accept: false, reason: 'echo_prefix' };
  }

  const normOwnJid = normalizeWhatsAppJid(ownJid);
  const normOwnLid = normalizeWhatsAppJid(ownLid);
  const ownPhone = phoneFromJid(normOwnJid);
  const chatUser = chatId.split('@')[0];
  const ownLidUser = normOwnLid ? normOwnLid.split('@')[0] : '';

  const altJid = normalizeWhatsAppJid(msg.key.remoteJidAlt || msg.key.participantAlt || '');
  const senderJid = normalizeWhatsAppJid(msg.key.participant || rawChatId);
  const resolvedSender = altJid.endsWith('@s.whatsapp.net') ? altJid : senderJid;
  const senderPhone = phoneFromJid(resolvedSender);

  const isSelfChat = Boolean(
    msg.key.fromMe && (
      (ownPhone && (chatUser === ownPhone || senderPhone === ownPhone))
      || (ownLidUser && chatUser === ownLidUser)
    )
  );

  if (msg.key.fromMe && !isSelfChat) {
    // Outbound message the owner sent to another human contact: never hijack it.
    return { accept: false, reason: 'from_me_other_chat' };
  }

  if (accessMode === 'self_chat') {
    if (!isSelfChat) {
      // Not for Agent Father, but the chat may be talking to an agent (shared number).
      return { accept: false, reason: 'not_self_chat', candidate: { chatId, senderId: senderPhone || chatUser, isSelfChat: false, text } };
    }
    return {
      accept: true,
      chatId,
      senderId: ownPhone || senderPhone || chatUser,
      isSelfChat: true,
      text,
    };
  }

  if (accessMode === 'allowlist') {
    if (isSelfChat) {
      return { accept: true, chatId, senderId: ownPhone || senderPhone || chatUser, isSelfChat: true, text };
    }
    const allowedSet = new Set((allowedUsers || []).map((x) => String(x).replace(/\D+/g, '')).filter(Boolean));
    if (!senderPhone || !allowedSet.has(senderPhone)) {
      return { accept: false, reason: 'not_in_allowlist', candidate: { chatId, senderId: senderPhone || chatUser, isSelfChat: false, text } };
    }
    return { accept: true, chatId, senderId: senderPhone, isSelfChat: false, text };
  }

  if (accessMode === 'open') {
    return {
      accept: true,
      chatId,
      senderId: senderPhone || chatUser,
      isSelfChat,
      text,
    };
  }

  return { accept: false, reason: 'unknown_mode' };
}
