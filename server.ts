import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { computeBacktestAnalytics } from './src/lib/backtestEngine.ts';
import { analyzeDrhpWithGemini, askAnalystAboutIpo } from './src/lib/geminiAnalyst.ts';
import {
  addAiReport,
  addAuditLog,
  aiReportsStore,
  alertsStore,
  ensureInitialized,
  getAnalyticsSummary,
  getIpoDetailBySlug,
  getIstDateString,
  getLastRedisSyncTimestamp,
  getUserWatchlist,
  iposStore,
  listAiReports,
  listAllIpos,
  listAuditLogs,
  listHistoricalBacktest,
  listPublicAlerts,
  listScoringConfig,
  loadStateFromRedis,
  localUser,
  recalculateAllIpos,
  recordPageView,
  removeWatchlistItem,
  saveStateToRedis,
  updateIpoMetricsAndRecalculate,
  updateScoringWeightsAndRecalculate,
  upsertWatchlistItem,
} from './src/data/store.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from './server/oauthHelpers.ts';
import { refreshListedUpstoxQuotes, syncUpstoxIposToDb } from './src/lib/upstoxClient.ts';
import {
  enrichIpoWithGroundedResearch,
  getEnrichmentStatusAndPendingSlugs,
} from './src/lib/ipoEnricher.ts';

const UPSTOX_AUTHORIZE_URL = 'https://api.upstox.com/v2/login/authorization/dialog';
const UPSTOX_TOKEN_URL = 'https://api.upstox.com/v2/login/authorization/token';

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

// Simple per-IP in-memory rate limiter for AI endpoints
const aiRateLimitMap = new Map<string, { count: number; resetAt: number }>();
function checkAiRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = aiRateLimitMap.get(ip);
  if (!entry || now > entry.resetAt) {
    aiRateLimitMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 20) return false;
  entry.count += 1;
  return true;
}

// Optional local actor helper
function getLocalActor(): { uid: string; email: string } {
  return { uid: localUser.uid, email: localUser.email };
}

// Lightweight analytics rate-limiter and privacy-safe helpers
const ANALYTICS_SALT = process.env['ANALYTICS_SALT']?.trim() || crypto.randomBytes(32).toString('hex');
const analyticsRateMap = new Map<string, { count: number; resetAt: number }>();
function checkAnalyticsRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = analyticsRateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    analyticsRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 60) return false;
  entry.count += 1;
  return true;
}

function classifyDevice(ua: string): { deviceType: string; isBot: boolean } {
  const lower = ua.toLowerCase();
  if (
    !lower ||
    /bot|crawler|spider|curl|wget|headless|lighthouse|pingdom|uptime|slurp|bingpreview|googlebot|python-requests|node-fetch|undici/.test(
      lower,
    )
  ) {
    return { deviceType: 'Bot', isBot: true };
  }
  if (/ipad|tablet|playbook|silk/.test(lower)) {
    return { deviceType: 'Tablet', isBot: false };
  }
  if (/mobile|iphone|ipod|android.*mobile|windows phone/.test(lower)) {
    return { deviceType: 'Mobile', isBot: false };
  }
  return { deviceType: 'Desktop', isBot: false };
}

function sanitizeReferrer(raw: unknown, requestHost: string | undefined): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const currentHost = (requestHost || '').split(':')[0].toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1' || (currentHost && host === currentHost)) {
      return null;
    }
    return host.slice(0, 120);
  } catch {
    return null;
  }
}

// Health endpoint
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'ipo-intelligence-api', timestamp: new Date().toISOString() });
});

// Privacy-safe anonymous visitor & page-view tracking endpoint
app.post('/api/analytics/track', async (req, res) => {
  try {
    const clientIp = req.ip || 'unknown';
    if (!checkAnalyticsRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many tracking events.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawPath = typeof body.path === 'string' ? body.path.trim().toLowerCase() : 'market';
    const cleanPath = rawPath === '/' || !rawPath ? 'market' : rawPath.replace(/[^a-z0-9:_-]/g, '').slice(0, 80);
    if (!cleanPath || cleanPath === 'analytics' || cleanPath === 'admin') {
      res.json({ ok: true, skipped: true });
      return;
    }

    const rawSlug = typeof body.ipoSlug === 'string' ? body.ipoSlug.trim().toLowerCase() : '';
    const ipoSlug = rawSlug && /^[a-z0-9-]+$/.test(rawSlug) ? rawSlug.slice(0, 120) : null;
    const rawName = typeof body.ipoName === 'string' ? body.ipoName.replace(/[\r\n\t<>]/g, ' ').trim() : '';
    const ipoName = ipoSlug && rawName ? rawName.slice(0, 160) : null;

    const rawSession = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const sessionId =
      rawSession && /^[a-zA-Z0-9_-]{4,64}$/.test(rawSession)
        ? rawSession
        : crypto.randomUUID();

    const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
    const { deviceType, isBot } = classifyDevice(ua);
    const visitDate = getIstDateString();
    const visitorHash = crypto
      .createHmac('sha256', ANALYTICS_SALT)
      .update(`${clientIp}|${ua}|${visitDate}`)
      .digest('hex')
      .slice(0, 24);

    const referrer = sanitizeReferrer(body.referrer, req.headers.host);

    await recordPageView({
      visitorHash,
      sessionId,
      path: cleanPath,
      ipoSlug,
      ipoName,
      referrer,
      deviceType,
      isBot,
      visitDate,
    });

    res.json({ ok: true });
  } catch (error) {
    console.error('Analytics track failed:', error);
    res.status(500).json({ error: 'Failed to record page view.' });
  }
});

// Local Analytics Summary
app.get('/api/analytics/summary', async (req, res) => {
  try {
    const rawDays = Number(req.query.days ?? 30);
    const days = Number.isFinite(rawDays) ? Math.min(90, Math.max(1, Math.round(rawDays))) : 30;
    const summary = await getAnalyticsSummary(days);
    res.setHeader('Cache-Control', 'no-store');
    res.json(summary);
  } catch (error) {
    console.error('Analytics summary failed:', error);
    res.status(500).json({ error: 'Failed to load visitor analytics.' });
  }
});

// Upstox API v2 OAuth & Live Market Sync Routes
function resolveUpstoxToken(req: express.Request): {
  accessToken: string | null;
  authMode: 'oauth_session' | 'server_token' | 'none';
} {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const sessionToken = getSessionToken(sid);
  if (sessionToken) {
    return { accessToken: sessionToken, authMode: 'oauth_session' };
  }
  const envToken = process.env['UPSTOX_ACCESS_TOKEN']?.trim();
  if (envToken) {
    return { accessToken: envToken, authMode: 'server_token' };
  }
  return { accessToken: null, authMode: 'none' };
}

app.get('/api/upstox/status', async (req, res) => {
  try {
    const { accessToken, authMode } = resolveUpstoxToken(req);
    const hasCredentialsConfigured = Boolean(
      process.env['UPSTOX_API_KEY']?.trim() && process.env['UPSTOX_API_SECRET']?.trim(),
    );
    ensureInitialized();
    const hasLiveRows = iposStore.some((row) => row.slug.startsWith('upstox-'));

    res.json({
      connected: Boolean(accessToken),
      authMode,
      hasCredentialsConfigured,
      redirectUri: getRedirectUri('/auth/callback'),
      dataSourceMode: hasLiveRows ? 'upstox_live' : 'empty',
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to inspect Upstox status';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/upstox/auth/url', (_req, res) => {
  const apiKey = process.env['UPSTOX_API_KEY']?.trim();
  const apiSecret = process.env['UPSTOX_API_SECRET']?.trim();
  if (!apiKey || !apiSecret) {
    res.status(400).json({
      error: 'UPSTOX_API_KEY and UPSTOX_API_SECRET are not configured in Settings > Secrets.',
    });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: apiKey,
    redirect_uri: getRedirectUri('/auth/callback'),
    state,
  });

  res.json({ url: `${UPSTOX_AUTHORIZE_URL}?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, error || 'Invalid or expired OAuth state'));
    return;
  }

  try {
    const tokenResp = await fetch(UPSTOX_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        code,
        client_id: process.env['UPSTOX_API_KEY']?.trim() || '',
        client_secret: process.env['UPSTOX_API_SECRET']?.trim() || '',
        redirect_uri: getRedirectUri('/auth/callback'),
        grant_type: 'authorization_code',
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      message?: string;
      errors?: Array<{ message?: string }>;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      const errMsg = tokenData.errors?.[0]?.message || tokenData.message || 'Upstox token exchange failed';
      throw new Error(errMsg);
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSessionToken(sessionId, tokenData.access_token);
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('Upstox OAuth callback error:', err);
    const msg = err instanceof Error ? err.message : 'Upstox token exchange failed';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, msg));
  }
});

app.post('/api/upstox/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSessionToken(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

app.post('/api/upstox/sync', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const { accessToken } = resolveUpstoxToken(req);
  if (!accessToken) {
    res.status(401).json({ error: 'Connect your Upstox account or add UPSTOX_ACCESS_TOKEN in Settings > Secrets first.' });
    return;
  }

  try {
    const result = await syncUpstoxIposToDb(accessToken, { replaceSampleData: true });
    await saveStateToRedis(Date.now());
    res.json({ ok: true, ...result });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Upstox live IPO sync failed';
    const status = msg.toLowerCase().includes('expired') ? 401 : 500;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/upstox/refresh-quotes', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const { accessToken } = resolveUpstoxToken(req);
  if (!accessToken) {
    res.status(401).json({ error: 'Connect your Upstox account or add UPSTOX_ACCESS_TOKEN in Settings > Secrets first.' });
    return;
  }

  try {
    const result = await refreshListedUpstoxQuotes(accessToken);
    res.json({ ok: true, ...result });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to refresh live quotes';
    const status = msg.toLowerCase().includes('expired') ? 401 : 500;
    res.status(status).json({ error: msg });
  }
});

// Hydrate shared state from Upstash Redis first; sync Upstox only if empty or stale (>5 min)
const AUTO_SYNC_TTL_MS = 5 * 60 * 1000;
let coldStartSyncPromise: Promise<void> | null = null;
async function ensureLiveSyncIfEmpty(): Promise<void> {
  ensureInitialized();
  await loadStateFromRedis();
  const envToken = process.env['UPSTOX_ACCESS_TOKEN']?.trim();
  if (!envToken) return;
  const isEmpty = iposStore.length === 0;
  const isStale = Date.now() - getLastRedisSyncTimestamp() > AUTO_SYNC_TTL_MS;
  if (!isEmpty && !isStale) return;
  if (!coldStartSyncPromise) {
    coldStartSyncPromise = syncUpstoxIposToDb(envToken, { replaceSampleData: false })
      .then(async () => {
        await saveStateToRedis(Date.now());
      })
      .catch((err) => {
        console.error('Auto Upstox sync failed:', err);
      })
      .finally(() => {
        coldStartSyncPromise = null;
      });
  }
  await coldStartSyncPromise;
}

// Public IPO market & research endpoints
app.get('/api/ipos', async (_req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const data = await listAllIpos();
    res.json({ ipos: data });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load IPO listings';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/ipos/enrichment-status', async (_req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const status = await getEnrichmentStatusAndPendingSlugs();
    res.json(status);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to inspect IPO enrichment status';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/ipos/enrich-batch', async (req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const body = (req.body ?? {}) as { limit?: number; slugs?: string[] };
    const limit = Math.max(1, Math.min(2, Number(body.limit) || 1));
    const status = await getEnrichmentStatusAndPendingSlugs();
    const targetSlugs = Array.isArray(body.slugs) && body.slugs.length > 0
      ? body.slugs.slice(0, limit)
      : status.pendingSlugs.slice(0, limit);

    if (targetSlugs.length === 0) {
      res.json({
        processed: 0,
        succeeded: 0,
        failed: 0,
        totalCount: status.totalCount,
        analyzedCount: status.analyzedCount,
        remainingCount: 0,
        results: [],
      });
      return;
    }

    const settled = await Promise.allSettled(
      targetSlugs.map(async (slug) => {
        const updated = await enrichIpoWithGroundedResearch(slug);
        return {
          slug,
          companyName: updated.summary.companyName,
          overallScore: updated.summary.overallScore,
          dataCoveragePct: updated.summary.dataCoveragePct,
        };
      }),
    );

    const results = settled.map((item, idx) =>
      item.status === 'fulfilled'
        ? { ok: true as const, ...item.value }
        : {
            ok: false as const,
            slug: targetSlugs[idx],
            error: item.reason instanceof Error ? item.reason.message : 'Research enrichment failed',
          },
    );

    const latestStatus = await getEnrichmentStatusAndPendingSlugs();
    res.json({
      processed: targetSlugs.length,
      succeeded: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      totalCount: latestStatus.totalCount,
      analyzedCount: latestStatus.analyzedCount,
      remainingCount: latestStatus.pendingCount,
      results,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Batch enrichment failed';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/ipos/:slug/enrich', async (req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const { force } = (req.body ?? {}) as { force?: boolean };
    const updated = await enrichIpoWithGroundedResearch(req.params.slug, { force: Boolean(force) });
    res.json(updated);
  } catch (error) {
    console.error('IPO enrichment error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to run grounded IPO research';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/ipos/:slug', async (req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const detail = await getIpoDetailBySlug(req.params.slug);
    if (!detail) {
      res.status(404).json({ error: 'IPO record not found.' });
      return;
    }
    res.json(detail);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load IPO profile';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/backtest', async (_req, res) => {
  try {
    const rows = await listHistoricalBacktest();
    const typedRows = rows.map((r) => ({
      ...r,
      boardType: r.boardType as 'Mainboard' | 'SME',
      datasetSplit: r.datasetSplit as 'Train (2021-2023)' | 'Test Out-of-Sample (2024-2026)',
    }));
    const analytics = computeBacktestAnalytics(typedRows);
    res.json({ rows: typedRows, analytics });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to compute backtest analytics';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/alerts', async (_req, res) => {
  try {
    const items = await listPublicAlerts();
    res.json({ alerts: items });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load alerts';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/scoring-config', async (_req, res) => {
  try {
    const config = await listScoringConfig();
    res.json({ config });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load scoring configuration';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/ai/reports', async (_req, res) => {
  try {
    const reports = await listAiReports();
    res.json({ reports });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load AI reports';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/admin/audit-logs', async (_req, res) => {
  try {
    const logs = await listAuditLogs();
    res.json({ logs });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load audit logs';
    res.status(500).json({ error: msg });
  }
});

// Gemini AI Research Analyst endpoints
app.post('/api/ai/analyze-drhp', async (req, res) => {
  if (!checkAiRateLimit(req.ip ?? 'unknown')) {
    res.status(429).json({ error: 'Rate limit exceeded. Please wait a minute before running another DRHP analysis.' });
    return;
  }

  const { companyName, documentText, ipoSlug } = req.body as {
    companyName?: string;
    documentText?: string;
    ipoSlug?: string;
  };

  if (!documentText || documentText.trim().length < 40) {
    res.status(400).json({ error: 'Please provide at least 40 characters of DRHP/RHP or prospectus text to analyze.' });
    return;
  }

  try {
    const existing = ipoSlug ? await getIpoDetailBySlug(ipoSlug) : null;
    const label = companyName?.trim() || existing?.summary.companyName || 'Uploaded Prospectus';
    const analysis = await analyzeDrhpWithGemini(label, documentText, existing);
    const actor = getLocalActor();

    const saved = addAiReport({
      ipoId: existing?.summary.id ?? null,
      companyLabel: label,
      reportType: 'DRHP_EXTRACTION',
      modelUsed: 'gemini-4-hydrogen',
      contentJson: analysis as unknown as Record<string, unknown>,
      evidenceCitations: analysis.evidenceCitations,
      reviewStatus: 'Pending Review',
      createdByUid: actor.uid,
    });

    res.json({ analysis, reportId: saved.id });
  } catch (error) {
    console.error('DRHP Gemini analysis error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to analyze prospectus with AI.';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/ai/ask-analyst', async (req, res) => {
  if (!checkAiRateLimit(req.ip ?? 'unknown')) {
    res.status(429).json({ error: 'Rate limit exceeded. Please try again in a minute.' });
    return;
  }

  const { ipoSlug, question } = req.body as { ipoSlug?: string; question?: string };
  if (!ipoSlug || !question || question.trim().length < 4) {
    res.status(400).json({ error: 'IPO slug and a question are required.' });
    return;
  }

  try {
    const ipo = await getIpoDetailBySlug(ipoSlug);
    if (!ipo) {
      res.status(404).json({ error: 'IPO not found.' });
      return;
    }
    const result = await askAnalystAboutIpo(ipo, question.trim());
    res.json(result);
  } catch (error) {
    console.error('AI analyst Q&A error:', error);
    const msg = error instanceof Error ? error.message : 'AI analyst request failed.';
    res.status(500).json({ error: msg });
  }
});

// Local User, Watchlist & Admin Routes (in-memory store, no auth required)
app.get('/api/user/me', (_req, res) => {
  res.json({ user: localUser, isAdmin: true });
});

app.put('/api/user/notifications', (req, res) => {
  const prefs = req.body as {
    emailAlerts: boolean;
    openingReminders: boolean;
    subscriptionUpdates: boolean;
    gmpAlerts: boolean;
    listingAlerts: boolean;
  };
  localUser.notificationPrefs = prefs;
  res.json({ user: localUser });
});

app.get('/api/watchlist', async (_req, res) => {
  try {
    const items = await getUserWatchlist();
    res.json({ watchlist: items });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to fetch watchlist';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/watchlist', async (req, res) => {
  try {
    const { ipoId, alertOnOpen, alertOnSubscription, alertOnGmp, alertOnListing, notes } = req.body as {
      ipoId: number;
      alertOnOpen?: boolean;
      alertOnSubscription?: boolean;
      alertOnGmp?: boolean;
      alertOnListing?: boolean;
      notes?: string;
    };
    if (!ipoId) {
      res.status(400).json({ error: 'ipoId is required' });
      return;
    }

    upsertWatchlistItem({ ipoId, alertOnOpen, alertOnSubscription, alertOnGmp, alertOnListing, notes });
    const items = await getUserWatchlist();
    res.json({ watchlist: items });
  } catch (error) {
    console.error('Watchlist save failed:', error);
    res.status(500).json({ error: 'Failed to save watchlist entry.' });
  }
});

app.delete('/api/watchlist/:ipoId', async (req, res) => {
  try {
    const ipoId = Number(req.params.ipoId);
    removeWatchlistItem(ipoId);
    const items = await getUserWatchlist();
    res.json({ watchlist: items });
  } catch (error) {
    console.error('Watchlist remove failed:', error);
    res.status(500).json({ error: 'Failed to remove watchlist entry.' });
  }
});

app.post('/api/alerts/:id/read', (req, res) => {
  const id = Number(req.params.id);
  const found = alertsStore.find((a) => a.id === id);
  if (found) found.isRead = true;
  res.json({ ok: true });
});

// Admin endpoints (local mode)
app.put('/api/admin/scoring-config', async (req, res) => {
  try {
    const { weights } = req.body as { weights: Array<{ categoryKey: string; weightPct: number }> };
    if (!Array.isArray(weights) || weights.length === 0) {
      res.status(400).json({ error: 'Invalid weights payload.' });
      return;
    }
    const sum = weights.reduce((acc, w) => acc + Number(w.weightPct || 0), 0);
    if (Math.abs(sum - 100) > 0.01) {
      res.status(400).json({ error: `Category weights must sum to exactly 100% (currently ${sum.toFixed(1)}%).` });
      return;
    }

    const updated = await updateScoringWeightsAndRecalculate(
      weights,
      localUser.uid,
      localUser.email,
    );
    res.json({ config: updated });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to update scoring weights';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/admin/recalculate-all', async (_req, res) => {
  try {
    const count = await recalculateAllIpos(localUser.uid, localUser.email);
    res.json({ ok: true, count });
  } catch (error) {
    console.error('Recalculate all failed:', error);
    res.status(500).json({ error: 'Failed to recalculate IPO scores.' });
  }
});

app.put('/api/admin/ipos/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const detail = await updateIpoMetricsAndRecalculate(
      id,
      req.body,
      localUser.uid,
      localUser.email,
    );
    res.json({ ipo: detail });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to update IPO record';
    res.status(500).json({ error: msg });
  }
});

app.put('/api/admin/ai-reports/:id', (req, res) => {
  const id = Number(req.params.id);
  const { reviewStatus } = req.body as { reviewStatus: 'Pending Review' | 'Approved' | 'Flagged' };
  const found = aiReportsStore.find((r) => r.id === id);
  if (found) found.reviewStatus = reviewStatus;
  addAuditLog({
    actorUid: localUser.uid,
    actorEmail: localUser.email,
    action: 'REVIEW_AI_REPORT',
    entityType: 'ai_reports',
    entityId: String(id),
    details: { reviewStatus },
  });
  res.json({ report: found ?? null });
});

// Ensure unmatched /api/* routes always return JSON rather than SPA HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

export { app };

export default app;

const PORT = 3000;

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`IPO Intelligence server running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env['VERCEL']) {
  startServer();
}
