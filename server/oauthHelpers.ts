import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // Upstox tokens expire at 3:30 AM IST; cap session at 24h
const MAX_SESSIONS = 5000;

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

interface SessionEntry {
  accessToken: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __oauthPendingStates?: Map<string, PendingStateEntry>;
  __oauthSessions?: Map<string, SessionEntry>;
};

const pendingStates = (globalStore.__oauthPendingStates ??= new Map());
const sessions = (globalStore.__oauthSessions ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export function getAppUrl(): string {
  const raw = (process.env['APP_URL'] || '').trim();
  if (!raw || raw === 'MY_APP_URL') {
    return 'http://localhost:3000';
  }
  try {
    return new URL(raw).toString().replace(/\/+$/, '');
  } catch {
    return 'http://localhost:3000';
  }
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

function getAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const expected = getExpectedOrigin().toLowerCase();
  allowed.add(expected);
  try {
    const parsed = new URL(expected);
    if (parsed.hostname.startsWith('ais-dev-')) {
      allowed.add(`${parsed.protocol}//ais-pre-${parsed.hostname.slice('ais-dev-'.length)}`);
    } else if (parsed.hostname.startsWith('ais-pre-')) {
      allowed.add(`${parsed.protocol}//ais-dev-${parsed.hostname.slice('ais-pre-'.length)}`);
    }
  } catch {
    // Ignore malformed APP_URL
  }
  return allowed;
}

function collectCandidateHosts(...headers: Array<string | string[] | undefined>): string[] {
  const out: string[] = [];
  for (const header of headers) {
    if (!header) continue;
    const values = Array.isArray(header) ? header : [header];
    for (const value of values) {
      for (const part of value.split(',')) {
        const clean = part.trim().toLowerCase();
        if (clean) out.push(clean);
      }
    }
  }
  return out;
}

function firstHeaderValue(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.split(',')[0]?.trim().toLowerCase() ?? '';
}

function extractOrigin(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedRequestOrigin(headers: {
  origin?: string | string[] | undefined;
  host?: string | string[] | undefined;
  'x-forwarded-host'?: string | string[] | undefined;
  'x-original-host'?: string | string[] | undefined;
  'sec-fetch-site'?: string | string[] | undefined;
  'x-requested-with'?: string | string[] | undefined;
  referer?: string | string[] | undefined;
}): boolean {
  const secFetchSite = firstHeaderValue(headers['sec-fetch-site']);
  if (secFetchSite && secFetchSite !== 'same-origin') {
    return false;
  }

  const hasCustomHeader = firstHeaderValue(headers['x-requested-with']) === 'xmlhttprequest';
  const allowedOrigins = getAllowedOrigins();
  const candidateHosts = collectCandidateHosts(
    headers['x-forwarded-host'],
    headers['x-original-host'],
    headers.host,
  );

  const isAllowedOriginValue = (originVal: string): boolean => {
    const lower = originVal.toLowerCase();
    if (allowedOrigins.has(lower)) return true;
    for (const host of candidateHosts) {
      if (lower === `https://${host}` || lower === `http://${host}`) return true;
    }
    return false;
  };

  const rawOrigin = Array.isArray(headers.origin) ? headers.origin[0] : headers.origin;
  const originTrimmed = rawOrigin?.trim();

  if (originTrimmed) {
    if (originTrimmed === 'null') {
      return secFetchSite === 'same-origin' || hasCustomHeader;
    }
    const parsedOrigin = extractOrigin(originTrimmed);
    if (parsedOrigin && isAllowedOriginValue(parsedOrigin)) {
      return true;
    }
    return secFetchSite === 'same-origin' && hasCustomHeader;
  }

  if (secFetchSite === 'same-origin') return true;
  const rawReferer = Array.isArray(headers.referer) ? headers.referer[0] : headers.referer;
  const refererOrigin = extractOrigin(rawReferer);
  if (refererOrigin && isAllowedOriginValue(refererOrigin)) return true;
  return hasCustomHeader;
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): boolean {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

export function saveSessionToken(sessionId: string, accessToken: string): void {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, { accessToken, expiresAt: now + SESSION_TTL_MS });
}

export function getSessionToken(sessionId: string | undefined): string | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry.accessToken;
}

export function deleteSessionToken(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Upstox connected successfully. This window will close automatically.'
    : 'Upstox connection failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Upstox OAuth Callback</title></head>
  <body style="font-family:system-ui,sans-serif;padding:24px;color:#0f172a;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
