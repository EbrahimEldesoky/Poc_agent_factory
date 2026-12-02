import { createServer } from 'node:http';
import { validateChannelsEnv, verifyToken } from './config.mjs';
import { redactSecrets } from './format.mjs';
import { createInternalClient } from './api_client.mjs';
import { createTelegramController } from './telegram.mjs';
import { createWhatsAppController } from './whatsapp.mjs';

const envErrors = validateChannelsEnv(process.env);
if (envErrors.length > 0) {
  console.error(`Configuration error:\n - ${envErrors.join('\n - ')}`);
  process.exit(1);
}

const CHANNELS_TOKEN = process.env.CHANNELS_TOKEN.trim();
const API_URL = process.env.API_URL.trim();
const BROKER_URL = process.env.BROKER_URL.trim();
const PORT = Number(process.env.CHANNELS_PORT || '8200');
const DATA_DIR = (process.env.CHANNELS_DATA_DIR || '/data').trim();

const apiClient = createInternalClient({
  apiUrl: API_URL,
  brokerUrl: BROKER_URL,
  channelsToken: CHANNELS_TOKEN,
});

const telegram = createTelegramController({ apiClient, channelsToken: CHANNELS_TOKEN });
const whatsapp = createWhatsAppController({ dataDir: DATA_DIR, apiClient, channelsToken: CHANNELS_TOKEN });

function jsonOut(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(Object.assign(new Error('Body too large'), { status: 413 }));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Body must be a JSON object'), { status: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  const method = req.method || 'GET';
  const path = new URL(req.url || '/', 'http://127.0.0.1').pathname;

  if (method === 'GET' && path === '/health') {
    jsonOut(res, 200, { ok: true });
    return;
  }

  const providedToken = req.headers['x-channels-token'];
  if (!verifyToken(CHANNELS_TOKEN, Array.isArray(providedToken) ? providedToken[0] : providedToken)) {
    jsonOut(res, 401, { detail: 'unauthorized' });
    return;
  }

  try {
    if (method === 'GET' && path === '/internal/status') {
      jsonOut(res, 200, {
        telegram: telegram.status(),
        whatsapp: whatsapp.status(),
      });
      return;
    }

    if (method === 'PUT' && path === '/internal/telegram') {
      const body = await readJsonBody(req);
      const st = await telegram.configure({
        token: body.token,
        bot_username: body.bot_username,
      });
      jsonOut(res, 200, st);
      return;
    }

    if (method === 'DELETE' && path === '/internal/telegram') {
      const st = await telegram.stop();
      jsonOut(res, 200, st);
      return;
    }

    if (method === 'POST' && path === '/internal/whatsapp/connect') {
      const body = await readJsonBody(req);
      const st = await whatsapp.connect({
        reset: Boolean(body.reset),
        access_mode: body.access_mode,
        allowed_users: body.allowed_users,
      });
      jsonOut(res, 200, st);
      return;
    }

    if (method === 'PUT' && path === '/internal/whatsapp/policy') {
      const body = await readJsonBody(req);
      const st = whatsapp.setPolicy({
        access_mode: body.access_mode,
        allowed_users: body.allowed_users,
      });
      jsonOut(res, 200, st);
      return;
    }

    if (method === 'DELETE' && path === '/internal/whatsapp') {
      const st = await whatsapp.disconnect();
      jsonOut(res, 200, st);
      return;
    }

    jsonOut(res, 404, { detail: 'not found' });
  } catch (err) {
    const code = Number.isInteger(err?.status) ? err.status : 500;
    const msg = redactSecrets(err?.message || 'Channel gateway error', [CHANNELS_TOKEN]);
    console.error(`[channels] ${method} ${path} failed: ${msg}`);
    jsonOut(res, code, { detail: msg });
  }
});

async function bootstrapChannels() {
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      const [tgCred, policy] = await Promise.all([
        apiClient.fetchTelegramCredential().catch(() => null),
        apiClient.getPolicy().catch(() => null),
      ]);
      if (policy?.whatsapp) {
        whatsapp.setPolicy(policy.whatsapp);
      }
      if (tgCred?.configured && tgCred.token) {
        await telegram.configure({ token: tgCred.token, bot_username: tgCred.username });
      }
      if (tgCred || policy) {
        await whatsapp.resumeIfPaired().catch((err) =>
          console.error(`[channels] whatsapp auto-resume failed: ${redactSecrets(err?.message || '', [CHANNELS_TOKEN])}`)
        );
        return;
      }
    } catch {
      // Retry until broker & api are ready.
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`channels gateway listening on :${PORT}`);
  void bootstrapChannels();
});

async function shutdown() {
  await Promise.allSettled([telegram.stop()]);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
