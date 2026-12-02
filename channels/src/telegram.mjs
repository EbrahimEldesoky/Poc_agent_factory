import {
  chunkText,
  formatProposalForTelegramHtml,
  isBotTokenLike,
  markdownToTelegramHtml,
  redactSecrets,
} from './format.mjs';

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

/** Manages Agent Father's Telegram Bot long-polling lifecycle and interactive keyboards. */
export function createTelegramController({ apiClient, channelsToken, onLog = console.error }) {
  let token = null;
  let botUsername = null;
  let running = false;
  let lastError = null;
  let offset = 0;
  let pollAbort = null;
  let loopPromise = null;

  const chatQueues = new Map();
  const questionStateByChat = new Map();
  const awaitingTokenByChat = new Map();
  const pendingCreateByChat = new Map();
  const shownProposals = new BoundedSet(512);

  const safeLog = (msg) => onLog(`[telegram] ${redactSecrets(msg, [token, channelsToken])}`);

  function sleep(ms, signal) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  }

  async function tgApi(method, payload = null, timeoutMs = 15000, signal = null) {
    if (!token) throw new Error('Telegram not configured');
    const url = `https://api.telegram.org/bot${token}/${method}`;
    const opts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    };
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      const err = new Error(redactSecrets(data?.description || `Telegram HTTP ${res.status}`, [token]));
      err.status = res.status;
      throw err;
    }
    return data.result;
  }

  async function sendFormattedReply(chatId, text, extra = {}) {
    const chunks = chunkText(text, 3900);
    for (let i = 0; i < chunks.length; i++) {
      const isLast = i === chunks.length - 1;
      const body = {
        chat_id: chatId,
        text: markdownToTelegramHtml(chunks[i]),
        parse_mode: 'HTML',
        ...(isLast ? extra : {}),
      };
      try {
        await tgApi('sendMessage', body);
      } catch (err) {
        // Fallback to plain text if Telegram rejects any HTML formatting edge case.
        if (err?.status === 400) {
          await tgApi('sendMessage', {
            chat_id: chatId,
            text: chunks[i],
            ...(isLast ? extra : {}),
          });
        } else {
          throw err;
        }
      }
    }
  }

  async function sendQuestionCard(chatId, state) {
    const { pq, step, pickedByStep } = state;
    const q = pq.questions[step];
    if (!q) return;
    const picked = pickedByStep.get(step) ?? new Set();
    const header = pq.questions.length > 1
      ? `<b>Question ${step + 1}/${pq.questions.length}:</b> ${markdownToTelegramHtml(q.question)}`
      : `<b>${markdownToTelegramHtml(q.question)}</b>`;
    const rows = q.options.map((opt, idx) => {
      const star = opt.recommended ? '⭐ ' : '';
      const check = q.multi_select ? (picked.has(opt.label) ? '☑ ' : '☐ ') : '';
      const label = `${check}${star}${opt.label}`.slice(0, 60);
      return [{ text: label, callback_data: `q:opt:${step}:${idx}` }];
    });
    if (q.multi_select) {
      rows.push([{ text: '✅ Submit selection', callback_data: `q:submit:${step}` }]);
    }
    const hint = q.multi_select
      ? '\n<i>Tap one or more options, then tap Submit — or type your own answer.</i>'
      : '\n<i>Tap an option below or type your own answer.</i>';
    await tgApi('sendMessage', {
      chat_id: chatId,
      text: `${header}${hint}`,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: rows },
    });
  }

  async function sendProposalCards(chatId, proposals) {
    for (const p of proposals || []) {
      if (!p || p.status !== 'pending' || shownProposals.has(p.id)) continue;
      shownProposals.add(p.id);
      if (p.action_type === 'create') {
        pendingCreateByChat.set(chatId, p.id);
      }
      const keyboard = p.action_type === 'create'
        ? [[
            { text: '🔐 Enter Bot Token', callback_data: `prop:token:${p.id}` },
            { text: '❌ Dismiss', callback_data: `prop:reject:${p.id}` },
          ]]
        : [[
            { text: '✅ Approve & Apply', callback_data: `prop:apply:${p.id}` },
            { text: '❌ Dismiss', callback_data: `prop:reject:${p.id}` },
          ]];
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: formatProposalForTelegramHtml(p),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: keyboard },
      });
    }
  }

  async function processTurn(chatId, user, text, startToken = null) {
    const typingTimer = setInterval(() => {
      tgApi('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
    }, 4000);
    tgApi('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
    try {
      const res = await apiClient.sendTurn({
        channel: 'telegram',
        external_chat_id: String(chatId),
        sender_id: String(user.id),
        sender_username: user.username || '',
        sender_name: [user.first_name, user.last_name].filter(Boolean).join(' ').trim(),
        message: text,
        start_token: startToken,
      });
      questionStateByChat.delete(chatId);
      if (res.reply) {
        await sendFormattedReply(chatId, res.reply);
      }
      if (res.pending_question && Array.isArray(res.pending_question.questions) && res.pending_question.questions.length > 0) {
        const qState = { pq: res.pending_question, step: 0, pickedByStep: new Map() };
        questionStateByChat.set(chatId, qState);
        await sendQuestionCard(chatId, qState);
      }
      await sendProposalCards(chatId, res.pending_proposals);
    } catch (err) {
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: `⚠️ ${err?.message || 'Could not reach Agent Father right now.'}`,
      }).catch(() => {});
    } finally {
      clearInterval(typingTimer);
    }
  }

  async function applyCreateProposalWithToken(chatId, user, proposalId, botToken, userMessageId = null) {
    if (userMessageId) {
      tgApi('deleteMessage', { chat_id: chatId, message_id: userMessageId }).catch(() => {});
    }
    try {
      const res = await apiClient.applyProposal(proposalId, {
        channel: 'telegram',
        sender_id: String(user.id),
        telegram_token: botToken,
      });
      awaitingTokenByChat.delete(chatId);
      pendingCreateByChat.delete(chatId);
      const agent = res.agent;
      const acct = agent?.channel_account || '';
      const uname = acct.replace(/^@/, '');
      const linkLine = uname ? `\n🔗 https://t.me/${uname}` : '';
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: `✅ ${res.proposal?.result_note || 'Agent created and deployment started.'}${linkLine}`,
      });
    } catch (err) {
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: `❌ Could not deploy agent: ${err?.message || 'Validation failed.'}`,
      });
    }
  }

  async function handleMessage(msg) {
    if (!msg?.chat || !msg.from) return;
    const chatId = String(msg.chat.id);
    if (msg.chat.type !== 'private') {
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: '🔒 Please message Agent Father in a private direct chat.',
      }).catch(() => {});
      return;
    }
    const text = typeof msg.text === 'string' ? msg.text.trim() : '';
    if (!text) {
      await tgApi('sendMessage', {
        chat_id: chatId,
        text: 'Please send a text message.',
      }).catch(() => {});
      return;
    }

    const awaitingId = awaitingTokenByChat.get(chatId) || pendingCreateByChat.get(chatId);
    if (awaitingId && isBotTokenLike(text)) {
      await applyCreateProposalWithToken(chatId, msg.from, awaitingId, text, msg.message_id);
      return;
    }

    if (text.startsWith('/start')) {
      const payload = text.slice(6).trim();
      await processTurn(chatId, msg.from, '/start', payload || null);
      return;
    }

    await processTurn(chatId, msg.from, text, null);
  }

  async function handleCallbackQuery(cb) {
    const cbId = cb.id;
    const data = String(cb.data || '');
    const msg = cb.message;
    const chatId = msg?.chat?.id ? String(msg.chat.id) : null;
    if (!chatId || !cb.from) {
      await tgApi('answerCallbackQuery', { callback_query_id: cbId }).catch(() => {});
      return;
    }

    if (data.startsWith('q:')) {
      const state = questionStateByChat.get(chatId);
      if (!state) {
        await tgApi('answerCallbackQuery', { callback_query_id: cbId, text: 'This question is no longer active.' }).catch(() => {});
        return;
      }
      const parts = data.split(':');
      if (parts[1] === 'opt') {
        const step = Number(parts[2]);
        const idx = Number(parts[3]);
        const q = state.pq.questions[step];
        const opt = q?.options?.[idx];
        if (!q || !opt) {
          await tgApi('answerCallbackQuery', { callback_query_id: cbId, text: 'Option expired.' }).catch(() => {});
          return;
        }
        await tgApi('answerCallbackQuery', { callback_query_id: cbId }).catch(() => {});
        if (q.multi_select) {
          const picked = state.pickedByStep.get(step) ?? new Set();
          if (picked.has(opt.label)) picked.delete(opt.label);
          else picked.add(opt.label);
          state.pickedByStep.set(step, picked);
          const rows = q.options.map((o, i) => {
            const star = o.recommended ? '⭐ ' : '';
            const check = picked.has(o.label) ? '☑ ' : '☐ ';
            return [{ text: `${check}${star}${o.label}`.slice(0, 60), callback_data: `q:opt:${step}:${i}` }];
          });
          rows.push([{ text: '✅ Submit selection', callback_data: `q:submit:${step}` }]);
          await tgApi('editMessageReplyMarkup', {
            chat_id: chatId,
            message_id: msg.message_id,
            reply_markup: { inline_keyboard: rows },
          }).catch(() => {});
          return;
        }

        state.pickedByStep.set(step, new Set([opt.label]));
        await tgApi('editMessageText', {
          chat_id: chatId,
          message_id: msg.message_id,
          text: `${markdownToTelegramHtml(q.question)}\n\n✓ Selected: <b>${markdownToTelegramHtml(opt.label)}</b>`,
          parse_mode: 'HTML',
        }).catch(() => {});

        if (step + 1 < state.pq.questions.length) {
          state.step = step + 1;
          await sendQuestionCard(chatId, state);
          return;
        }
        const answerText = state.pq.questions.length === 1
          ? opt.label
          : state.pq.questions.map((item, i) => `${item.question}: ${[...(state.pickedByStep.get(i) ?? [])].join(', ')}`).join('\n');
        await processTurn(chatId, cb.from, answerText);
        return;
      }

      if (parts[1] === 'submit') {
        const step = Number(parts[2]);
        const picked = [...(state.pickedByStep.get(step) ?? [])];
        if (!picked.length) {
          await tgApi('answerCallbackQuery', { callback_query_id: cbId, text: 'Pick at least one option first.' }).catch(() => {});
          return;
        }
        await tgApi('answerCallbackQuery', { callback_query_id: cbId }).catch(() => {});
        const q = state.pq.questions[step];
        await tgApi('editMessageText', {
          chat_id: chatId,
          message_id: msg.message_id,
          text: `${markdownToTelegramHtml(q?.question || '')}\n\n✓ Selected: <b>${markdownToTelegramHtml(picked.join(', '))}</b>`,
          parse_mode: 'HTML',
        }).catch(() => {});
        if (step + 1 < state.pq.questions.length) {
          state.step = step + 1;
          await sendQuestionCard(chatId, state);
          return;
        }
        const answerText = state.pq.questions.length === 1
          ? picked.join(', ')
          : state.pq.questions.map((item, i) => `${item.question}: ${[...(state.pickedByStep.get(i) ?? [])].join(', ')}`).join('\n');
        await processTurn(chatId, cb.from, answerText);
        return;
      }
    }

    if (data.startsWith('prop:')) {
      const [, action, proposalId] = data.split(':');
      if (!proposalId) {
        await tgApi('answerCallbackQuery', { callback_query_id: cbId }).catch(() => {});
        return;
      }
      if (action === 'token') {
        awaitingTokenByChat.set(chatId, proposalId);
        await tgApi('answerCallbackQuery', { callback_query_id: cbId }).catch(() => {});
        await tgApi('sendMessage', {
          chat_id: chatId,
          text: '🔐 Paste the @BotFather bot token below to create and deploy this agent (it goes straight to the secrets store).',
          reply_markup: { force_reply: true, selective: true },
        }).catch(() => {});
        return;
      }
      if (action === 'apply') {
        await tgApi('answerCallbackQuery', { callback_query_id: cbId, text: 'Applying…' }).catch(() => {});
        try {
          const res = await apiClient.applyProposal(proposalId, {
            channel: 'telegram',
            sender_id: String(cb.from.id),
          });
          await tgApi('editMessageText', {
            chat_id: chatId,
            message_id: msg.message_id,
            text: `✅ <b>Applied</b>\n${markdownToTelegramHtml(res.proposal?.result_note || res.proposal?.title || 'Done.')}`,
            parse_mode: 'HTML',
          }).catch(() => {});
        } catch (err) {
          await tgApi('sendMessage', {
            chat_id: chatId,
            text: `❌ Could not apply: ${err?.message || 'Error'}`,
          }).catch(() => {});
        }
        return;
      }
      if (action === 'reject') {
        await tgApi('answerCallbackQuery', { callback_query_id: cbId, text: 'Dismissed.' }).catch(() => {});
        try {
          await apiClient.rejectProposal(proposalId, {
            channel: 'telegram',
            sender_id: String(cb.from.id),
          });
          await tgApi('editMessageText', {
            chat_id: chatId,
            message_id: msg.message_id,
            text: '❌ <b>Dismissed</b>',
            parse_mode: 'HTML',
          }).catch(() => {});
        } catch (err) {
          await tgApi('sendMessage', {
            chat_id: chatId,
            text: `⚠️ ${err?.message || 'Could not dismiss.'}`,
          }).catch(() => {});
        }
        return;
      }
    }

    await tgApi('answerCallbackQuery', { callback_query_id: cbId }).catch(() => {});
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

  async function pollLoop(signal) {
    while (running && !signal.aborted && token) {
      try {
        const updates = await tgApi(
          'getUpdates',
          { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] },
          35000,
          signal
        );
        lastError = null;
        if (Array.isArray(updates)) {
          for (const upd of updates) {
            if (typeof upd.update_id === 'number') {
              offset = Math.max(offset, upd.update_id + 1);
            }
            if (upd.callback_query) {
              const cid = String(upd.callback_query.message?.chat?.id || upd.callback_query.from?.id || 'cb');
              enqueueChatWork(cid, () => handleCallbackQuery(upd.callback_query));
            } else if (upd.message) {
              const cid = String(upd.message.chat?.id || 'msg');
              enqueueChatWork(cid, () => handleMessage(upd.message));
            }
          }
        }
      } catch (err) {
        if (signal.aborted || !running) break;
        const status = err?.status;
        lastError = err?.message || 'Telegram polling error';
        safeLog(`poll error: ${lastError}`);
        await sleep(status === 401 || status === 404 ? 15000 : 4000, signal);
      }
    }
  }

  async function stop() {
    running = false;
    if (pollAbort) {
      pollAbort.abort();
      pollAbort = null;
    }
    if (loopPromise) {
      await loopPromise.catch(() => {});
      loopPromise = null;
    }
    token = null;
    botUsername = null;
    lastError = null;
    offset = 0;
  }

  async function configure({ token: nextToken, bot_username: nextUsername }) {
    const trimmed = typeof nextToken === 'string' ? nextToken.trim() : '';
    if (!trimmed) {
      await stop();
      return status();
    }
    if (running && token === trimmed) {
      botUsername = nextUsername || botUsername;
      return status();
    }
    await stop();
    token = trimmed;
    botUsername = nextUsername || null;
    running = true;
    lastError = null;
    pollAbort = new AbortController();
    loopPromise = pollLoop(pollAbort.signal);
    return status();
  }

  function status() {
    return {
      configured: Boolean(token),
      running: Boolean(running && token),
      bot_username: botUsername,
      last_error: lastError,
    };
  }

  return { configure, stop, status };
}
