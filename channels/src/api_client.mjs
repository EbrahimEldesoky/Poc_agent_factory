import { redactSecrets } from './format.mjs';

/** Lightweight authenticated HTTP client for internal calls to API and Broker. */
export function createInternalClient({ apiUrl, brokerUrl, channelsToken }) {
  const baseApi = apiUrl.replace(/\/+$/, '');
  const baseBroker = brokerUrl.replace(/\/+$/, '');

  async function request(baseUrl, method, path, body = null, timeoutMs = 15000) {
    const headers = { 'X-Channels-Token': channelsToken };
    const init = {
      method,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    };
    if (body !== null) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(`${baseUrl}${path}`, init);
    } catch (err) {
      const msg = redactSecrets(err?.message || 'Internal service unreachable', [channelsToken]);
      const error = new Error(msg);
      error.status = 502;
      throw error;
    }
    const raw = await res.text();
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = {};
    }
    if (!res.ok) {
      const detail = typeof data?.detail === 'string' ? data.detail : `Internal error (${res.status})`;
      const error = new Error(redactSecrets(detail, [channelsToken]));
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  return {
    sendTurn: (payload) => request(baseApi, 'POST', '/internal/channels/turn', payload, 185000),
    applyProposal: (proposalId, payload) =>
      request(baseApi, 'POST', `/internal/channels/proposals/${encodeURIComponent(proposalId)}/apply`, payload, 30000),
    rejectProposal: (proposalId, payload) =>
      request(baseApi, 'POST', `/internal/channels/proposals/${encodeURIComponent(proposalId)}/reject`, payload, 15000),
    resolveAgent: (payload) => request(baseApi, 'POST', '/internal/channels/agents/resolve', payload, 15000),
    agentMessage: (payload) => request(baseApi, 'POST', '/internal/channels/agents/message', payload, 185000),
    getPolicy: () => request(baseApi, 'GET', '/internal/channels/policy', null, 10000),
    fetchTelegramCredential: () =>
      request(baseBroker, 'GET', '/internal/channels/telegram-credential', null, 10000),
  };
}
