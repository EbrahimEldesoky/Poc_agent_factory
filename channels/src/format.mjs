const TELEGRAM_TOKEN_PATTERN = /\b\d{5,15}:[A-Za-z0-9_-]{30,50}\b/g;
const TELEGRAM_TOKEN_EXACT = /^\d{5,15}:[A-Za-z0-9_-]{30,50}$/;
const PROVIDER_KEY_PATTERN = /sk-[A-Za-z0-9_\-]{20,}|\bAIza[A-Za-z0-9_\-]{20,}\b|\bgsk_[A-Za-z0-9_\-]{20,}\b/g;

/** Masks sensitive tokens and API keys before logging or displaying errors. */
export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? '')
    .replace(TELEGRAM_TOKEN_PATTERN, '[redacted]')
    .replace(PROVIDER_KEY_PATTERN, '[redacted]');
  for (const s of extraSecrets) {
    if (typeof s === 'string' && s.length >= 8) {
      out = out.split(s).join('[redacted]');
    }
  }
  return out;
}

/** True when a trimmed message looks like a @BotFather bot token. */
export function isBotTokenLike(text) {
  return typeof text === 'string' && TELEGRAM_TOKEN_EXACT.test(text.trim());
}

/** Splits long replies cleanly at newline or space boundaries. */
export function chunkText(text, maxLen = 3900) {
  const input = String(text ?? '').trim();
  if (!input) return [];
  if (input.length <= maxLen) return [input];

  const chunks = [];
  let rest = input;
  while (rest.length > maxLen) {
    let splitAt = rest.lastIndexOf('\n', maxLen);
    if (splitAt < Math.floor(maxLen * 0.4)) {
      splitAt = rest.lastIndexOf(' ', maxLen);
    }
    if (splitAt <= 0) {
      splitAt = maxLen;
    }
    chunks.push(rest.slice(0, splitAt).trimEnd());
    rest = rest.slice(splitAt).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/** Converts common Markdown formatting into safe Telegram HTML. */
export function markdownToTelegramHtml(raw) {
  const saved = [];
  const stash = (html) => {
    const idx = saved.length;
    saved.push(html);
    return `\x00BLOCK${idx}\x00`;
  };

  let text = String(raw ?? '').replace(/\r\n/g, '\n');
  text = text.replace(/```(?:[a-zA-Z0-9_+-]+)?\n([\s\S]*?)```/g, (_, code) =>
    stash(`<pre>${escapeHtml(code.trimEnd())}</pre>`));
  text = text.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));

  let escaped = escapeHtml(text);
  escaped = escaped.replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>');
  escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  escaped = escaped.replace(/__([^_\n]+)__/g, '<b>$1</b>');

  for (let i = 0; i < saved.length; i++) {
    escaped = escaped.replace(`\x00BLOCK${i}\x00`, saved[i]);
  }
  return escaped;
}

/** Converts common Markdown formatting into WhatsApp formatting. */
export function markdownToWhatsApp(raw) {
  const saved = [];
  const stash = (val) => {
    const idx = saved.length;
    saved.push(val);
    return `\x00BLK${idx}\x00`;
  };

  let text = String(raw ?? '').replace(/\r\n/g, '\n');
  text = text.replace(/```(?:[a-zA-Z0-9_+-]+)?\n?([\s\S]*?)```/g, (_, code) => stash(`\`\`\`\n${code.trimEnd()}\n\`\`\``));
  text = text.replace(/`([^`\n]+)`/g, (_, code) => stash(`\`${code}\``));
  text = text.replace(/^#{1,6}\s+(.+)$/gm, (_, title) => `*${title.replace(/\*+/g, '').trim()}*`);
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '*$1*');
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)');

  for (let i = 0; i < saved.length; i++) {
    text = text.replace(`\x00BLK${i}\x00`, saved[i]);
  }
  return text;
}

/** Formats Agent Father's ask_user_question payload for WhatsApp text replies. */
export function formatPendingQuestionForWhatsApp(pq) {
  if (!pq || !Array.isArray(pq.questions) || pq.questions.length === 0) return '';
  const blocks = pq.questions.map((q, qIdx) => {
    const prefix = pq.questions.length > 1 ? `Q${qIdx + 1}: ` : '';
    const opts = (q.options || []).map((opt, idx) => {
      const rec = opt.recommended ? ' ⭐ (Recommended)' : '';
      const desc = opt.description ? `\n   _${opt.description}_` : '';
      return `${idx + 1}. *${opt.label}*${rec}${desc}`;
    });
    return `*${prefix}${q.question}*\n${opts.join('\n')}`;
  });
  const hint = pq.questions.length === 1
    ? 'Reply with the option number (e.g. *1*) or type your own answer.'
    : 'Reply with your choices or type your answer.';
  return `${blocks.join('\n\n')}\n\n${hint}`;
}

/** Formats a pending proposal Action Card cleanly for WhatsApp. */
export function formatProposalForWhatsApp(p) {
  const lines = [
    `📋 *Pending Action (${String(p.action_type || '').toUpperCase()})*`,
    `*${p.title}*`,
    p.summary,
  ];
  if (p.action_type === 'create') {
    lines.push(
      '',
      '🔐 To deploy this agent, create a bot with @BotFather (`/newbot`) and reply directly with the *bot token* (it goes straight to the secrets store and is never saved in chat).',
      'Or reply *dismiss* to cancel.'
    );
  } else {
    lines.push('', 'Reply *approve* (or *1*) to apply, or *dismiss* (or *0*) to cancel.');
  }
  return lines.join('\n');
}

/** Formats a pending proposal Action Card cleanly as Telegram HTML. */
export function formatProposalForTelegramHtml(p) {
  const lines = [
    `📋 <b>Pending Action (${escapeHtml(String(p.action_type || '').toUpperCase())})</b>`,
    `<b>${escapeHtml(p.title)}</b>`,
    escapeHtml(p.summary),
  ];
  if (p.action_type === 'create') {
    lines.push(
      '',
      '🔐 Create a bot with @BotFather (<code>/newbot</code>), then tap <b>Approve &amp; Enter Token</b> or paste the bot token directly here (it goes straight to the secrets store).'
    );
  }
  return lines.join('\n');
}

const APPROVE_WORDS = new Set(['1', 'approve', 'apply', 'confirm', 'yes', 'ok', 'موافق', 'نعم', 'تأكيد', 'تاكيد', 'طبق']);
const REJECT_WORDS = new Set(['0', 'dismiss', 'reject', 'cancel', 'no', 'رفض', 'الغاء', 'إلغاء', 'لا']);

export function isApprovalText(text) {
  return APPROVE_WORDS.has(String(text ?? '').trim().toLowerCase());
}

export function isRejectionText(text) {
  return REJECT_WORDS.has(String(text ?? '').trim().toLowerCase());
}
