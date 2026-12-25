import { DEFAULT_SCORING_WEIGHTS, evaluateIpoScore } from '../lib/scoringEngine.ts';
import type {
  AnalyticsDailyPoint,
  AnalyticsSummary,
  BeginnerGuide,
  CompetitorPeer,
  FinancialYearMetric,
  FundUtilizationItem,
  GmpPoint,
  HistoricalBacktestRow,
  IpoDetailBundle,
  IpoSummary,
  PromoterDetails,
  RiskItem,
  SourceDocument,
  StrengthWeaknessItem,
  SubscriptionPoint,
  ValuationLabel,
  VerdictBundle,
} from '../types/ipo.ts';

export interface StoredIpoRecord extends IpoSummary {
  updatedAtDate: Date;
}

export interface StoredIpoDetailRecord {
  ipoId: number;
  financialHistory: FinancialYearMetric[];
  competitors: CompetitorPeer[];
  fundUtilization: FundUtilizationItem[];
  gmpHistory: GmpPoint[];
  subscriptionHistory: SubscriptionPoint[];
  risks: RiskItem[];
  strengths: StrengthWeaknessItem[];
  weaknesses: StrengthWeaknessItem[];
  missingDataFlags: string[];
  beginnerGuide: BeginnerGuide;
  promoterDetails: PromoterDetails;
  verdicts: VerdictBundle;
  sources: SourceDocument[];
}

export interface StoredScoringConfig {
  id: number;
  categoryKey: string;
  categoryName: string;
  weightPct: number;
  description: string;
  updatedAt: Date;
}

export interface StoredAlert {
  id: number;
  userId: number | null;
  ipoId: number;
  alertType: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: Date;
}

export interface StoredAiReport {
  id: number;
  ipoId: number | null;
  companyLabel: string;
  reportType: string;
  modelUsed: string;
  contentJson: Record<string, unknown>;
  evidenceCitations: unknown[];
  reviewStatus: string;
  createdByUid: string | null;
  createdAt: Date;
}

export interface StoredAuditLog {
  id: number;
  actorUid: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  createdAt: Date;
}

export interface StoredWatchlistItem {
  id: number;
  ipoId: number;
  alertOnOpen: boolean;
  alertOnSubscription: boolean;
  alertOnGmp: boolean;
  alertOnListing: boolean;
  notes: string;
  createdAt: Date;
}

export interface StoredPageView {
  id: number;
  visitorHash: string;
  sessionId: string;
  path: string;
  ipoSlug: string | null;
  ipoName: string | null;
  referrer: string | null;
  deviceType: string;
  isBot: boolean;
  visitDate: string;
  createdAt: Date;
}

export interface LocalUserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'investor';
  notificationPrefs: {
    emailAlerts: boolean;
    openingReminders: boolean;
    subscriptionUpdates: boolean;
    gmpAlerts: boolean;
    listingAlerts: boolean;
  };
}

let nextIpoId = 1;
let nextAlertId = 1;
let nextAiReportId = 1;
let nextAuditLogId = 1;
let nextWatchlistId = 1;
let nextPageViewId = 1;

export const iposStore: StoredIpoRecord[] = [];
export const ipoDetailsStore = new Map<number, StoredIpoDetailRecord>();
export const ipoCategoryScoresStore = new Map<number, IpoDetailBundle['categoryScores']>();
export const scoringConfigStore: StoredScoringConfig[] = [];
export const historicalBacktestStore: HistoricalBacktestRow[] = [];
export const alertsStore: StoredAlert[] = [];
export const aiReportsStore: StoredAiReport[] = [];
export const auditLogsStore: StoredAuditLog[] = [];
export const watchlistsStore: StoredWatchlistItem[] = [];
export const pageViewsStore: StoredPageView[] = [];

export const localUser: LocalUserProfile = {
  id: 1,
  uid: 'local-user',
  email: 'local@ipo-intelligence.app',
  displayName: 'Local Investor',
  role: 'admin',
  notificationPrefs: {
    emailAlerts: true,
    openingReminders: true,
    subscriptionUpdates: true,
    gmpAlerts: false,
    listingAlerts: true,
  },
};

let initialized = false;
let lastRedisLoadAt = 0;
let lastRedisSyncTimestamp = 0;
const REDIS_SNAPSHOT_KEY = 'ipo_intel:snapshot:v1';
const REDIS_READ_COOLDOWN_MS = 10_000; // Re-read from Redis at most every 10s per warm instance

function getRedisConfig(): { url: string; token: string } | null {
  const url = (process.env['KV_REST_API_URL'] || process.env['UPSTASH_REDIS_REST_URL'] || '').trim().replace(/\/+$/, '');
  const token = (process.env['KV_REST_API_TOKEN'] || process.env['UPSTASH_REDIS_REST_TOKEN'] || '').trim();
  if (!url || !token) return null;
  return { url, token };
}

export function isRedisConfigured(): boolean {
  return getRedisConfig() !== null;
}

export function getLastRedisSyncTimestamp(): number {
  return lastRedisSyncTimestamp;
}

export function setLastRedisSyncTimestamp(ts: number): void {
  lastRedisSyncTimestamp = ts;
}

interface RedisSnapshot {
  version: 1;
  savedAt: number;
  lastAutoSyncAt: number;
  ipos: Array<Omit<StoredIpoRecord, 'updatedAtDate'> & { updatedAtDate?: string }>;
  details: Array<[number, StoredIpoDetailRecord]>;
  categoryScores: Array<[number, IpoDetailBundle['categoryScores']]>;
  scoringConfig: Array<Omit<StoredScoringConfig, 'updatedAt'> & { updatedAt: string }>;
  alerts: Array<Omit<StoredAlert, 'createdAt'> & { createdAt: string }>;
  watchlists: Array<Omit<StoredWatchlistItem, 'createdAt'> & { createdAt: string }>;
  auditLogs: Array<Omit<StoredAuditLog, 'createdAt'> & { createdAt: string }>;
  aiReports: Array<Omit<StoredAiReport, 'createdAt'> & { createdAt: string }>;
}

async function redisCommand(command: string[]): Promise<unknown> {
  const cfg = getRedisConfig();
  if (!cfg) return null;
  const resp = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  if (!resp.ok) {
    throw new Error(`Upstash Redis HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as { result?: unknown; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result ?? null;
}

let inFlightRedisLoad: Promise<boolean> | null = null;

export async function loadStateFromRedis(force = false): Promise<boolean> {
  ensureInitialized();
  const cfg = getRedisConfig();
  if (!cfg) return false;

  const isEmpty = iposStore.length === 0;
  if (!force && !isEmpty && Date.now() - lastRedisLoadAt < REDIS_READ_COOLDOWN_MS) {
    return true;
  }

  if (inFlightRedisLoad) return inFlightRedisLoad;

  inFlightRedisLoad = (async () => {
    try {
      const raw = await redisCommand(['GET', REDIS_SNAPSHOT_KEY]);
      lastRedisLoadAt = Date.now();
      if (typeof raw !== 'string' || !raw) return false;

      const snap = JSON.parse(raw) as Partial<RedisSnapshot>;
      if (!Array.isArray(snap.ipos) || snap.ipos.length === 0) return false;

      // Merge monotonically with any richer records already in this warm instance
      const localBySlug = new Map(iposStore.map((r) => [r.slug, r]));
      const mergedIpos = new Map<string, StoredIpoRecord>();

      for (const item of snap.ipos) {
        const hydrated: StoredIpoRecord = {
          ...item,
          updatedAtDate: item.updatedAtDate ? new Date(item.updatedAtDate) : new Date(item.updatedAt || Date.now()),
        };
        const existing = localBySlug.get(hydrated.slug);
        if (existing && (existing.dataCoveragePct ?? 0) > (hydrated.dataCoveragePct ?? 0)) {
          mergedIpos.set(hydrated.slug, existing);
        } else {
          mergedIpos.set(hydrated.slug, hydrated);
        }
      }

      const incomingIds = new Set([...mergedIpos.values()].map((r) => r.id));
      const snapDetails = new Map<number, StoredIpoDetailRecord>(
        Array.isArray(snap.details) ? snap.details : [],
      );
      const snapCats = new Map<number, IpoDetailBundle['categoryScores']>(
        Array.isArray(snap.categoryScores) ? snap.categoryScores : [],
      );

      iposStore.length = 0;
      for (const row of mergedIpos.values()) {
        iposStore.push(row);
        if (row.id >= nextIpoId) nextIpoId = row.id + 1;
      }

      for (const [id, detail] of snapDetails.entries()) {
        if (!incomingIds.has(id)) continue;
        const existing = ipoDetailsStore.get(id);
        if (!existing || (detail.financialHistory?.length ?? 0) >= (existing.financialHistory?.length ?? 0)) {
          ipoDetailsStore.set(id, detail);
        }
      }

      for (const [id, cats] of snapCats.entries()) {
        if (!incomingIds.has(id)) continue;
        const existing = ipoCategoryScoresStore.get(id);
        if (!existing || cats.length >= existing.length) {
          ipoCategoryScoresStore.set(id, cats);
        }
      }

      if (Array.isArray(snap.scoringConfig) && snap.scoringConfig.length > 0) {
        scoringConfigStore.length = 0;
        for (const c of snap.scoringConfig) {
          scoringConfigStore.push({ ...c, updatedAt: new Date(c.updatedAt) });
        }
      }

      if (Array.isArray(snap.alerts)) {
        alertsStore.length = 0;
        for (const a of snap.alerts) {
          alertsStore.push({ ...a, createdAt: new Date(a.createdAt) });
          if (a.id >= nextAlertId) nextAlertId = a.id + 1;
        }
      }

      if (Array.isArray(snap.watchlists)) {
        watchlistsStore.length = 0;
        for (const w of snap.watchlists) {
          watchlistsStore.push({ ...w, createdAt: new Date(w.createdAt) });
          if (w.id >= nextWatchlistId) nextWatchlistId = w.id + 1;
        }
      }

      if (Array.isArray(snap.auditLogs)) {
        auditLogsStore.length = 0;
        for (const l of snap.auditLogs) {
          auditLogsStore.push({ ...l, createdAt: new Date(l.createdAt) });
          if (l.id >= nextAuditLogId) nextAuditLogId = l.id + 1;
        }
      }

      if (Array.isArray(snap.aiReports)) {
        aiReportsStore.length = 0;
        for (const r of snap.aiReports) {
          aiReportsStore.push({ ...r, createdAt: new Date(r.createdAt) });
          if (r.id >= nextAiReportId) nextAiReportId = r.id + 1;
        }
      }

      if (typeof snap.lastAutoSyncAt === 'number' && snap.lastAutoSyncAt > lastRedisSyncTimestamp) {
        lastRedisSyncTimestamp = snap.lastAutoSyncAt;
      }

      return true;
    } catch (err) {
      console.error('Failed loading state from Upstash Redis:', err);
      return false;
    } finally {
      inFlightRedisLoad = null;
    }
  })();

  return inFlightRedisLoad;
}

export async function saveStateToRedis(syncTimestamp?: number): Promise<void> {
  if (!getRedisConfig()) return;
  if (typeof syncTimestamp === 'number') {
    lastRedisSyncTimestamp = syncTimestamp;
  }

  try {
    const snap: RedisSnapshot = {
      version: 1,
      savedAt: Date.now(),
      lastAutoSyncAt: lastRedisSyncTimestamp,
      ipos: iposStore.map((r) => ({
        ...r,
        updatedAtDate: r.updatedAtDate instanceof Date ? r.updatedAtDate.toISOString() : String(r.updatedAtDate),
      })),
      details: [...ipoDetailsStore.entries()],
      categoryScores: [...ipoCategoryScoresStore.entries()],
      scoringConfig: scoringConfigStore.map((c) => ({
        ...c,
        updatedAt: c.updatedAt instanceof Date ? c.updatedAt.toISOString() : String(c.updatedAt),
      })),
      alerts: alertsStore.slice(-40).map((a) => ({
        ...a,
        createdAt: a.createdAt instanceof Date ? a.createdAt.toISOString() : String(a.createdAt),
      })),
      watchlists: watchlistsStore.map((w) => ({
        ...w,
        createdAt: w.createdAt instanceof Date ? w.createdAt.toISOString() : String(w.createdAt),
      })),
      auditLogs: auditLogsStore.slice(0, 40).map((l) => ({
        ...l,
        createdAt: l.createdAt instanceof Date ? l.createdAt.toISOString() : String(l.createdAt),
      })),
      aiReports: aiReportsStore.slice(0, 25).map((r) => ({
        ...r,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      })),
    };

    await redisCommand(['SET', REDIS_SNAPSHOT_KEY, JSON.stringify(snap)]);
  } catch (err) {
    console.error('Failed saving state to Upstash Redis:', err);
  }
}

export function recalculateIpoScoreInStore(
  ipoRow: StoredIpoRecord,
  detailRow: StoredIpoDetailRecord,
  weights: Array<{ categoryKey: string; categoryName: string; weightPct: number }>,
  industryTailwindScore?: number,
  moatConcentrationScore?: number,
) {
  const isEnriched = detailRow.financialHistory.length > 0 || detailRow.strengths.length > 0;
  const resolvedIndustryScore = industryTailwindScore ?? (isEnriched ? 78 : 0);
  const resolvedMoatScore = moatConcentrationScore ?? (isEnriched ? 74 : 0);

  const evaluated = evaluateIpoScore(
    {
      boardType: ipoRow.boardType,
      status: ipoRow.status,
      priceMax: ipoRow.priceMax,
      issueSizeCr: ipoRow.issueSizeCr,
      freshIssueCr: ipoRow.freshIssueCr,
      ofsCr: ipoRow.ofsCr,
      gmpPct: ipoRow.gmpPct,
      subscriptionQib: ipoRow.subscriptionQib,
      subscriptionNii: ipoRow.subscriptionNii,
      subscriptionRetail: ipoRow.subscriptionRetail,
      subscriptionTotal: ipoRow.subscriptionTotal,
      promoterHoldingPre: ipoRow.promoterHoldingPre,
      promoterHoldingPost: ipoRow.promoterHoldingPost,
      pledgedPct: ipoRow.pledgedPct,
      peRatio: ipoRow.peRatio,
      pbRatio: ipoRow.pbRatio,
      evEbitda: ipoRow.evEbitda,
      priceToSales: ipoRow.priceToSales,
      earningsYieldPct: ipoRow.earningsYieldPct,
      roePct: ipoRow.roePct,
      rocePct: ipoRow.rocePct,
      debtToEquity: ipoRow.debtToEquity,
      currentRatio: ipoRow.currentRatio,
      interestCoverage: ipoRow.interestCoverage,
      isProfitable: ipoRow.isProfitable,
      valuationLabel: ipoRow.valuationLabel as ValuationLabel,
      revenueGrowth3YrCagr: ipoRow.revenueGrowth3YrCagr,
      patGrowth3YrCagr: ipoRow.patGrowth3YrCagr,
      financialHistory: detailRow.financialHistory,
      competitors: detailRow.competitors,
      fundUtilization: detailRow.fundUtilization,
      risks: detailRow.risks,
      strengths: detailRow.strengths,
      weaknesses: detailRow.weaknesses,
      promoterDetails: detailRow.promoterDetails,
      missingDataFlags: detailRow.missingDataFlags,
      industryTailwindScore: resolvedIndustryScore,
      moatConcentrationScore: resolvedMoatScore,
    },
    weights,
  );

  const nextVersion = (ipoRow.scoreVersion ?? 0) + 1;
  const now = new Date();
  ipoRow.overallScore = evaluated.overallScore;
  ipoRow.ratingLabel = evaluated.ratingLabel;
  ipoRow.dataCoveragePct = evaluated.dataCoveragePct;
  ipoRow.confidenceLevel = evaluated.confidenceLevel;
  ipoRow.riskLevel = evaluated.riskLevel;
  ipoRow.scoreVersion = nextVersion;
  ipoRow.updatedAtDate = now;
  ipoRow.updatedAt = now.toISOString();

  ipoCategoryScoresStore.set(
    ipoRow.id,
    evaluated.categoryScores.map((cat) => ({
      categoryKey: cat.categoryKey,
      categoryName: cat.categoryName,
      weightPct: cat.weightPct,
      rawScore: cat.rawScore,
      dataCoveragePct: cat.dataCoveragePct,
      weightedContribution: cat.weightedContribution,
      rationale: cat.rationale,
      evidencePoints: cat.evidencePoints,
    })),
  );

  return evaluated;
}

export function ensureInitialized(): void {
  if (initialized) return;
  initialized = true;

  DEFAULT_SCORING_WEIGHTS.forEach((w, idx) => {
    scoringConfigStore.push({
      id: idx + 1,
      categoryKey: w.categoryKey,
      categoryName: w.categoryName,
      weightPct: w.weightPct,
      description: w.description,
      updatedAt: new Date(),
    });
  });
}

export function allocateIpoId(): number {
  return nextIpoId++;
}

export function addAlert(input: { ipoId: number; alertType: string; title: string; message: string }): StoredAlert {
  const alert: StoredAlert = {
    id: nextAlertId++,
    userId: null,
    ipoId: input.ipoId,
    alertType: input.alertType,
    title: input.title,
    message: input.message,
    isRead: false,
    createdAt: new Date(),
  };
  alertsStore.push(alert);
  return alert;
}

export function addAiReport(input: Omit<StoredAiReport, 'id' | 'createdAt'>): StoredAiReport {
  const report: StoredAiReport = {
    ...input,
    id: nextAiReportId++,
    createdAt: new Date(),
  };
  aiReportsStore.unshift(report);
  return report;
}

export function addAuditLog(input: Omit<StoredAuditLog, 'id' | 'createdAt'>): StoredAuditLog {
  const log: StoredAuditLog = {
    ...input,
    id: nextAuditLogId++,
    createdAt: new Date(),
  };
  auditLogsStore.unshift(log);
  return log;
}

const STATUS_PRIORITY: Record<string, number> = {
  Open: 0,
  Upcoming: 1,
  Closed: 2,
  Listed: 3,
};

function toSummary(row: StoredIpoRecord): IpoSummary {
  const { updatedAtDate: _ignored, ...rest } = row;
  return { ...rest };
}

export async function listAllIpos(): Promise<IpoSummary[]> {
  ensureInitialized();
  const deduped = new Map<string, StoredIpoRecord>();
  for (const row of iposStore) {
    const key = `${row.companyName.trim().toLowerCase()}|${row.openDate ?? ''}`;
    const existing = deduped.get(key);
    if (!existing || (row.dataCoveragePct ?? 0) > (existing.dataCoveragePct ?? 0)) {
      deduped.set(key, row);
    }
  }
  return [...deduped.values()]
    .map(toSummary)
    .sort((a, b) => {
      const rankA = STATUS_PRIORITY[a.status] ?? 9;
      const rankB = STATUS_PRIORITY[b.status] ?? 9;
      if (rankA !== rankB) return rankA - rankB;

      const hasTermsA = a.priceMax !== null || a.openDate !== null ? 0 : 1;
      const hasTermsB = b.priceMax !== null || b.openDate !== null ? 0 : 1;
      if (hasTermsA !== hasTermsB) return hasTermsA - hasTermsB;

      const scoreA = a.overallScore ?? -1;
      const scoreB = b.overallScore ?? -1;
      if (scoreA !== scoreB) return scoreB - scoreA;

      return a.companyName.localeCompare(b.companyName);
    });
}

export async function getIpoDetailBySlug(slug: string): Promise<IpoDetailBundle | null> {
  ensureInitialized();
  const ipoRow = iposStore.find((r) => r.slug === slug);
  if (!ipoRow) return null;

  const detailRow = ipoDetailsStore.get(ipoRow.id);
  if (!detailRow) return null;

  const cats = [...(ipoCategoryScoresStore.get(ipoRow.id) ?? [])].sort(
    (a, b) => b.weightPct - a.weightPct,
  );

  return {
    summary: toSummary(ipoRow),
    categoryScores: cats,
    financialHistory: detailRow.financialHistory,
    competitors: detailRow.competitors,
    fundUtilization: detailRow.fundUtilization,
    gmpHistory: detailRow.gmpHistory,
    subscriptionHistory: detailRow.subscriptionHistory,
    risks: detailRow.risks,
    strengths: detailRow.strengths,
    weaknesses: detailRow.weaknesses,
    missingDataFlags: detailRow.missingDataFlags,
    beginnerGuide: detailRow.beginnerGuide,
    promoterDetails: detailRow.promoterDetails,
    verdicts: detailRow.verdicts,
    sources: detailRow.sources,
  };
}

export async function listHistoricalBacktest() {
  ensureInitialized();
  return [...historicalBacktestStore].sort((a, b) => a.listingYear - b.listingYear);
}

export async function listScoringConfig() {
  ensureInitialized();
  return [...scoringConfigStore].sort((a, b) => b.weightPct - a.weightPct || a.id - b.id);
}

export async function updateScoringWeightsAndRecalculate(
  weights: Array<{ categoryKey: string; weightPct: number }>,
  actorUid: string,
  actorEmail: string,
) {
  ensureInitialized();
  const now = new Date();
  for (const w of weights) {
    const found = scoringConfigStore.find((c) => c.categoryKey === w.categoryKey);
    if (found) {
      found.weightPct = w.weightPct;
      found.updatedAt = now;
    }
  }

  const weightParams = scoringConfigStore.map((c) => ({
    categoryKey: c.categoryKey,
    categoryName: c.categoryName,
    weightPct: c.weightPct,
  }));

  for (const row of iposStore) {
    const detail = ipoDetailsStore.get(row.id);
    if (detail) {
      recalculateIpoScoreInStore(row, detail, weightParams);
    }
  }

  addAuditLog({
    actorUid,
    actorEmail,
    action: 'UPDATE_SCORING_WEIGHTS_AND_RECALCULATE',
    entityType: 'scoring_config',
    entityId: 'global',
    details: { updatedCount: weights.length, iposRecalculated: iposStore.length },
  });

  return [...scoringConfigStore];
}

export async function recalculateAllIpos(actorUid: string, actorEmail: string): Promise<number> {
  ensureInitialized();
  const weightParams = scoringConfigStore.map((w) => ({
    categoryKey: w.categoryKey,
    categoryName: w.categoryName,
    weightPct: w.weightPct,
  }));

  for (const row of iposStore) {
    const detail = ipoDetailsStore.get(row.id);
    if (detail) {
      recalculateIpoScoreInStore(row, detail, weightParams);
    }
  }

  addAuditLog({
    actorUid,
    actorEmail,
    action: 'MANUAL_RECALCULATE_ALL_SCORES',
    entityType: 'ipos',
    entityId: 'all',
    details: { count: iposStore.length },
  });

  return iposStore.length;
}

export async function updateIpoMetricsAndRecalculate(
  ipoId: number,
  patch: Partial<{
    status: string;
    priceMin: number | null;
    priceMax: number | null;
    gmpValue: number | null;
    gmpPct: number | null;
    subscriptionQib: number | null;
    subscriptionNii: number | null;
    subscriptionRetail: number | null;
    subscriptionTotal: number | null;
    peRatio: number | null;
    promoterHoldingPost: number | null;
    valuationLabel: string;
  }>,
  actorUid: string,
  actorEmail: string,
) {
  ensureInitialized();
  const existing = iposStore.find((r) => r.id === ipoId);
  if (!existing) throw new Error('IPO record not found.');

  Object.assign(existing, {
    ...patch,
    updatedAtDate: new Date(),
    updatedAt: new Date().toISOString(),
  });

  const detail = ipoDetailsStore.get(ipoId);
  if (detail) {
    recalculateIpoScoreInStore(
      existing,
      detail,
      scoringConfigStore.map((w) => ({
        categoryKey: w.categoryKey,
        categoryName: w.categoryName,
        weightPct: w.weightPct,
      })),
    );
  }

  addAuditLog({
    actorUid,
    actorEmail,
    action: 'UPDATE_IPO_METRICS',
    entityType: 'ipos',
    entityId: String(ipoId),
    details: { symbol: existing.symbol, patch },
  });

  return await getIpoDetailBySlug(existing.slug);
}

export async function getUserWatchlist() {
  ensureInitialized();
  return watchlistsStore
    .map((w) => {
      const ipo = iposStore.find((i) => i.id === w.ipoId);
      if (!ipo) return null;
      return {
        id: w.id,
        ipoId: ipo.id,
        companyName: ipo.companyName,
        symbol: ipo.symbol,
        status: ipo.status,
        boardType: ipo.boardType,
        sector: ipo.sector,
        openDate: ipo.openDate,
        closeDate: ipo.closeDate,
        listingDate: ipo.listingDate,
        overallScore: ipo.overallScore,
        ratingLabel: ipo.ratingLabel,
        gmpPct: ipo.gmpPct,
        subscriptionTotal: ipo.subscriptionTotal,
        alertOnOpen: w.alertOnOpen,
        alertOnSubscription: w.alertOnSubscription,
        alertOnGmp: w.alertOnGmp,
        alertOnListing: w.alertOnListing,
        notes: w.notes,
        createdAt: w.createdAt,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export function upsertWatchlistItem(input: {
  ipoId: number;
  alertOnOpen?: boolean;
  alertOnSubscription?: boolean;
  alertOnGmp?: boolean;
  alertOnListing?: boolean;
  notes?: string;
}) {
  ensureInitialized();
  const existing = watchlistsStore.find((w) => w.ipoId === input.ipoId);
  if (existing) {
    existing.alertOnOpen = input.alertOnOpen ?? existing.alertOnOpen;
    existing.alertOnSubscription = input.alertOnSubscription ?? existing.alertOnSubscription;
    existing.alertOnGmp = input.alertOnGmp ?? existing.alertOnGmp;
    existing.alertOnListing = input.alertOnListing ?? existing.alertOnListing;
    existing.notes = input.notes ?? existing.notes;
    return existing;
  }
  const created: StoredWatchlistItem = {
    id: nextWatchlistId++,
    ipoId: input.ipoId,
    alertOnOpen: input.alertOnOpen ?? true,
    alertOnSubscription: input.alertOnSubscription ?? true,
    alertOnGmp: input.alertOnGmp ?? false,
    alertOnListing: input.alertOnListing ?? true,
    notes: input.notes ?? '',
    createdAt: new Date(),
  };
  watchlistsStore.push(created);
  return created;
}

export function removeWatchlistItem(ipoId: number): void {
  const idx = watchlistsStore.findIndex((w) => w.ipoId === ipoId);
  if (idx !== -1) watchlistsStore.splice(idx, 1);
}

export async function listPublicAlerts() {
  ensureInitialized();
  return [...alertsStore]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 20)
    .map((a) => {
      const ipo = iposStore.find((i) => i.id === a.ipoId);
      return {
        id: a.id,
        ipoId: a.ipoId,
        companyName: ipo?.companyName ?? 'IPO',
        alertType: a.alertType,
        title: a.title,
        message: a.message,
        isRead: a.isRead,
        createdAt: a.createdAt,
      };
    });
}

export async function listAiReports() {
  ensureInitialized();
  return [...aiReportsStore].slice(0, 25);
}

export async function listAuditLogs() {
  ensureInitialized();
  return [...auditLogsStore].slice(0, 40);
}

export function getIstDateString(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function getCutoffIstDateString(days: number): string {
  const now = new Date();
  const past = new Date(now.getTime() - Math.max(0, days - 1) * 86_400_000);
  return getIstDateString(past);
}

export async function recordPageView(input: {
  visitorHash: string;
  sessionId: string;
  path: string;
  ipoSlug?: string | null;
  ipoName?: string | null;
  referrer?: string | null;
  deviceType: string;
  isBot: boolean;
  visitDate: string;
}): Promise<void> {
  pageViewsStore.push({
    id: nextPageViewId++,
    visitorHash: input.visitorHash,
    sessionId: input.sessionId,
    path: input.path,
    ipoSlug: input.ipoSlug ?? null,
    ipoName: input.ipoName ?? null,
    referrer: input.referrer ?? null,
    deviceType: input.deviceType,
    isBot: input.isBot,
    visitDate: input.visitDate,
    createdAt: new Date(),
  });
  if (pageViewsStore.length > 5000) {
    pageViewsStore.splice(0, pageViewsStore.length - 5000);
  }
}

export async function getAnalyticsSummary(days = 30): Promise<AnalyticsSummary> {
  const boundedDays = Math.min(90, Math.max(1, Math.round(days)));
  const todayIst = getIstDateString();
  const cutoffDate = getCutoffIstDateString(boundedDays);

  const nonBotAll = pageViewsStore.filter((v) => !v.isBot);
  const nonBotToday = nonBotAll.filter((v) => v.visitDate === todayIst);
  const nonBotPeriod = nonBotAll.filter((v) => v.visitDate >= cutoffDate);
  const botHits = pageViewsStore.filter((v) => v.isBot && v.visitDate >= cutoffDate).length;

  const dailyMap = new Map<string, { views: number; visitors: Set<string>; desktop: number; mobile: number }>();
  const ipoMap = new Map<string, { ipoName: string; views: number; visitors: Set<string> }>();
  const pageMap = new Map<string, { views: number; visitors: Set<string> }>();
  const deviceMap = new Map<string, number>();
  const referrerMap = new Map<string, number>();

  for (const v of nonBotPeriod) {
    const d = dailyMap.get(v.visitDate) ?? { views: 0, visitors: new Set(), desktop: 0, mobile: 0 };
    d.views += 1;
    d.visitors.add(v.visitorHash);
    if (v.deviceType === 'Desktop') d.desktop += 1;
    if (v.deviceType === 'Mobile' || v.deviceType === 'Tablet') d.mobile += 1;
    dailyMap.set(v.visitDate, d);

    if (v.ipoSlug) {
      const ipoEntry = ipoMap.get(v.ipoSlug) ?? { ipoName: v.ipoName || v.ipoSlug, views: 0, visitors: new Set() };
      ipoEntry.views += 1;
      ipoEntry.visitors.add(v.visitorHash);
      if (v.ipoName) ipoEntry.ipoName = v.ipoName;
      ipoMap.set(v.ipoSlug, ipoEntry);
    }

    const pEntry = pageMap.get(v.path) ?? { views: 0, visitors: new Set() };
    pEntry.views += 1;
    pEntry.visitors.add(v.visitorHash);
    pageMap.set(v.path, pEntry);

    deviceMap.set(v.deviceType, (deviceMap.get(v.deviceType) ?? 0) + 1);
    const refKey = v.referrer || 'Direct / Bookmark';
    referrerMap.set(refKey, (referrerMap.get(refKey) ?? 0) + 1);
  }

  const daily: AnalyticsDailyPoint[] = [];
  const now = new Date();
  for (let offset = boundedDays - 1; offset >= 0; offset -= 1) {
    const dateStr = getIstDateString(new Date(now.getTime() - offset * 86_400_000));
    const entry = dailyMap.get(dateStr);
    daily.push({
      date: dateStr,
      views: entry?.views ?? 0,
      uniqueVisitors: entry?.visitors.size ?? 0,
      desktopViews: entry?.desktop ?? 0,
      mobileViews: entry?.mobile ?? 0,
    });
  }

  return {
    days: boundedDays,
    todayIst,
    todayViews: nonBotToday.length,
    todayUniqueVisitors: new Set(nonBotToday.map((v) => v.visitorHash)).size,
    periodViews: nonBotPeriod.length,
    periodUniqueVisitors: new Set(nonBotPeriod.map((v) => v.visitorHash)).size,
    periodSessions: new Set(nonBotPeriod.map((v) => v.sessionId)).size,
    allTimeViews: nonBotAll.length,
    allTimeUniqueVisitors: new Set(nonBotAll.map((v) => v.visitorHash)).size,
    botHits,
    daily,
    topIpos: [...ipoMap.entries()]
      .map(([ipoSlug, e]) => ({
        ipoSlug,
        ipoName: e.ipoName,
        views: e.views,
        uniqueVisitors: e.visitors.size,
      }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 15),
    topPages: [...pageMap.entries()]
      .map(([path, e]) => ({
        path,
        views: e.views,
        uniqueVisitors: e.visitors.size,
      }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 10),
    devices: [...deviceMap.entries()]
      .map(([deviceType, views]) => ({ deviceType, views }))
      .sort((a, b) => b.views - a.views),
    referrers: [...referrerMap.entries()]
      .map(([referrer, views]) => ({ referrer, views }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 10),
    recentVisits: [...nonBotAll]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 25)
      .map((r) => ({
        id: r.id,
        path: r.path,
        ipoSlug: r.ipoSlug,
        ipoName: r.ipoName,
        deviceType: r.deviceType,
        referrer: r.referrer,
        visitDate: r.visitDate,
        createdAt: r.createdAt.toISOString(),
      })),
  };
}
