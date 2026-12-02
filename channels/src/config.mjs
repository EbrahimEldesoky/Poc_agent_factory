import { timingSafeEqual } from 'node:crypto';

const WEAK_SECRETS = new Set([
  'changeme',
  'change-me',
  'password',
  'secret',
  'default',
  'agentfactory',
  'replace-me',
  'placeholder',
  'your-secret-here',
  'your-token-here',
  '12345678',
  'test',
  'example',
]);

/** Checks whether a secret string is missing, too short, or a known placeholder. */
export function isWeakSecret(value, minLen = 16) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length < minLen) return true;
  const lower = trimmed.toLowerCase();
  if (WEAK_SECRETS.has(lower)) return true;
  return lower.startsWith('changeme') || lower.startsWith('replace-me');
}

/** Validates required environment configuration without echoing secret values. */
export function validateChannelsEnv(env) {
  const errors = [];
  const get = (k) => (typeof env[k] === 'string' ? env[k].trim() : '');

  if (isWeakSecret(get('CHANNELS_TOKEN'), 16)) {
    errors.push('CHANNELS_TOKEN must be set to a non-default secret of at least 16 characters');
  }
  for (const key of ['API_URL', 'BROKER_URL']) {
    const raw = get(key);
    try {
      const u = new URL(raw);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        errors.push(`${key} must be an http(s) URL`);
      }
    } catch {
      errors.push(`${key} must be a valid http(s) URL`);
    }
  }
  const port = Number(get('CHANNELS_PORT') || '8200');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.push('CHANNELS_PORT must be a valid TCP port');
  }
  return errors;
}

/** Constant-time token comparison. */
export function verifyToken(expected, provided) {
  if (typeof expected !== 'string' || expected.length < 16) return false;
  if (typeof provided !== 'string' || provided.length === 0) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
