import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { safeReadJson } from './lib/http.ts';
import type {
  AlertItem,
  HistoricalBacktestRow,
  IpoDetailBundle,
  IpoSummary,
  ScoringConfigItem,
  WatchlistEntry,
} from './types/ipo.ts';
import DashboardView from './components/DashboardView.tsx';
import ScreenerView from './components/ScreenerView.tsx';
import IpoDetailView from './components/IpoDetailView.tsx';
import CompareView from './components/CompareView.tsx';
import WatchlistView from './components/WatchlistView.tsx';
import AdminView from './components/AdminView.tsx';
import AnalyticsView from './components/AnalyticsView.tsx';
import type { EnrichmentStatus } from './components/UpstoxSyncPanel.tsx';

type ActiveTab = 'market' | 'screener' | 'detail' | 'compare' | 'watchlist' | 'admin' | 'analytics';

function getOrCreateAnalyticsSessionId(): string {
  try {
    const key = 'ipo_intel_sid';
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const created = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 20)
      : Math.random().toString(36).slice(2, 18);
    sessionStorage.setItem(key, created);
    return created;
  } catch {
    return 'anon-session';
  }
}

export default function App() {
  const [isDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('ipo_intel_theme') === 'dark';
  });

  const [tab, setTab] = useState<ActiveTab>(() => {
    if (typeof window === 'undefined') return 'market';
    const params = new URLSearchParams(window.location.search);
    if (window.location.hash === '#analytics' || params.get('view') === 'analytics') {
      return 'analytics';
    }
    return 'market';
  });
  const user = useMemo(() => ({ uid: 'local-user', email: 'local@ipo-intelligence.app' }), []);
  const authReady = true;

  const [ipos, setIpos] = useState<IpoSummary[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<IpoDetailBundle | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [backtestRows, setBacktestRows] = useState<HistoricalBacktestRow[]>([]);

  const [scoringConfig, setScoringConfig] = useState<ScoringConfigItem[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [compareSlugs, setCompareSlugs] = useState<string[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [enrichmentStatus, setEnrichmentStatus] = useState<EnrichmentStatus | null>(null);
  const [isBatchEnriching, setIsBatchEnriching] = useState(false);
  const [enrichingDetail, setEnrichingDetail] = useState(false);

  const batchActiveRef = useRef(false);
  const batchPausedRef = useRef(false);
  const attemptedSlugsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('ipo_intel_theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  const lastTrackedRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const trackPageView = useCallback((path: string, ipoSlug?: string, ipoName?: string) => {
    if (path === 'analytics' || path === 'admin') return;
    const dedupeKey = `${path}|${ipoSlug ?? ''}`;
    const now = Date.now();
    if (lastTrackedRef.current.key === dedupeKey && now - lastTrackedRef.current.at < 2000) {
      return;
    }
    lastTrackedRef.current = { key: dedupeKey, at: now };

    const sessionId = getOrCreateAnalyticsSessionId();
    const referrer = typeof document !== 'undefined' ? document.referrer : '';
    void fetch('/api/analytics/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, ipoSlug, ipoName, sessionId, referrer }),
      keepalive: true,
    }).catch(() => {
      // Ignore silent tracking errors
    });
  }, []);

  useEffect(() => {
    if (tab === 'market' || tab === 'screener' || tab === 'compare') {
      trackPageView(tab);
    }
  }, [tab, trackPageView]);

  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash === '#analytics') {
        setTab('analytics');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Keep the richer copy of an IPO so a cold Vercel serverless instance never overwrites enriched data
  const mergeIposMonotonic = useCallback((prev: IpoSummary[], incoming: IpoSummary[]): IpoSummary[] => {
    const prevBySlug = new Map(prev.map((i) => [i.slug, i]));
    const deduped = new Map<string, IpoSummary>();
    for (const next of incoming) {
      const existing = deduped.get(next.slug) ?? prevBySlug.get(next.slug);
      if (!existing) {
        deduped.set(next.slug, next);
        continue;
      }
      const existingCov = existing.dataCoveragePct ?? 0;
      const nextCov = next.dataCoveragePct ?? 0;
      if (existingCov > nextCov || (existing.overallScore !== null && next.overallScore === null)) {
        deduped.set(next.slug, existing);
      } else {
        deduped.set(next.slug, next);
      }
    }
    return [...deduped.values()];
  }, []);

  const refreshIposSilent = useCallback(async () => {
    try {
      const [iposRes, statusRes] = await Promise.all([
        fetch('/api/ipos'),
        fetch('/api/ipos/enrichment-status'),
      ]);
      if (iposRes.ok) {
        const iposData = await safeReadJson<{ ipos?: IpoSummary[] }>(iposRes);
        const incoming = iposData.ipos ?? [];
        if (incoming.length > 0) {
          setIpos((prev) => mergeIposMonotonic(prev, incoming));
        }
      }
      if (statusRes.ok && !batchActiveRef.current) {
        const st = await safeReadJson<EnrichmentStatus>(statusRes);
        setEnrichmentStatus(st);
      }
    } catch {
      // Ignore silent refresh error
    }
  }, [mergeIposMonotonic]);

  const runBatchEnrichment = useCallback(async (initialPendingSlugs?: string[]) => {
    if (batchActiveRef.current) return;
    batchActiveRef.current = true;
    batchPausedRef.current = false;
    setIsBatchEnriching(true);

    const MAX_BATCH_ITERATIONS = 30;
    let consecutiveFailures = 0;
    let iterations = 0;

    try {
      let queue = Array.isArray(initialPendingSlugs)
        ? initialPendingSlugs.filter((slug) => !attemptedSlugsRef.current.has(slug))
        : [];

      if (queue.length === 0) {
        const statusRes = await fetch('/api/ipos/enrichment-status');
        if (statusRes.ok) {
          const st = await safeReadJson<EnrichmentStatus>(statusRes);
          if (Array.isArray(st.pendingSlugs)) {
            queue = st.pendingSlugs.filter((slug) => !attemptedSlugsRef.current.has(slug));
          }
        }
      }

      if (queue.length === 0) return;

      const totalCountGuess = queue.length + attemptedSlugsRef.current.size;

      while (!batchPausedRef.current && queue.length > 0 && iterations < MAX_BATCH_ITERATIONS) {
        iterations += 1;
        const batchSlugs = queue.slice(0, 2);
        queue = queue.slice(2);
        for (const s of batchSlugs) {
          attemptedSlugsRef.current.add(s);
        }

        const res = await fetch('/api/ipos/enrich-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ limit: batchSlugs.length, slugs: batchSlugs }),
        });
        const data = await safeReadJson<{
          processed?: number;
          succeeded?: number;
          failed?: number;
          totalCount?: number;
          analyzedCount?: number;
          remainingCount?: number;
          error?: string;
        }>(res);

        if (!res.ok) {
          throw new Error(data.error || 'Batch IPO research failed.');
        }

        const total = typeof data.totalCount === 'number' && data.totalCount > 0 ? data.totalCount : totalCountGuess;
        const clientAnalyzed = Math.min(total, total - queue.length);
        const serverAnalyzed = typeof data.analyzedCount === 'number' ? data.analyzedCount : 0;
        const displayAnalyzed = Math.max(clientAnalyzed, serverAnalyzed);

        setEnrichmentStatus({
          totalCount: total,
          analyzedCount: Math.min(total, displayAnalyzed),
          pendingCount: queue.length,
        });

        await refreshIposSilent();

        if ((data.succeeded ?? 0) === 0 && (data.failed ?? 0) > 0) {
          consecutiveFailures += 1;
          if (consecutiveFailures >= 2) {
            break;
          }
        } else {
          consecutiveFailures = 0;
        }
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Grounded IPO research encountered an issue.');
    } finally {
      batchActiveRef.current = false;
      setIsBatchEnriching(false);
    }
  }, [refreshIposSilent]);

  const handlePauseBatchEnrich = useCallback(() => {
    batchPausedRef.current = true;
  }, []);

  const loadPublicData = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const [iposRes, btRes, alertsRes, cfgRes, logRes, enrRes] = await Promise.all([
        fetch('/api/ipos'),
        fetch('/api/backtest'),
        fetch('/api/alerts'),
        fetch('/api/scoring-config'),
        fetch('/api/admin/audit-logs'),
        fetch('/api/ipos/enrichment-status'),
      ]);

      const [iposData, btData, alertsData, cfgData, logData, enrData] = await Promise.all([
        safeReadJson<{ ipos?: IpoSummary[]; error?: string }>(iposRes),
        safeReadJson<{ rows?: HistoricalBacktestRow[] }>(btRes),
        safeReadJson<{ alerts?: AlertItem[] }>(alertsRes),
        safeReadJson<{ config?: ScoringConfigItem[] }>(cfgRes),
        safeReadJson<{ logs?: any[] }>(logRes),
        enrRes.ok ? safeReadJson<EnrichmentStatus>(enrRes) : Promise.resolve(null),
      ]);

      if (!iposRes.ok) throw new Error(iposData.error || 'Failed to load IPO listings.');

      setIpos((prev) => mergeIposMonotonic(prev, iposData.ipos ?? []));
      setBacktestRows(btData.rows ?? []);
      setAlerts(alertsData.alerts ?? []);
      setScoringConfig(cfgData.config ?? []);
      setAuditLogs(logData.logs ?? []);
      if (enrData) {
        setEnrichmentStatus(enrData as EnrichmentStatus);
        const unattempted = (enrData.pendingSlugs ?? []).filter(
          (slug) => !attemptedSlugsRef.current.has(slug),
        );
        if (unattempted.length > 0 && !batchPausedRef.current) {
          void runBatchEnrichment(unattempted);
        }
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to reach IPO Intelligence API.');
    } finally {
      setLoading(false);
    }
  }, [runBatchEnrichment]);

  useEffect(() => {
    loadPublicData();
  }, [loadPublicData]);

  const loadWatchlist = useCallback(async () => {
    if (!authReady || !user) {
      setWatchlist([]);
      return;
    }
    try {
      const res = await fetch('/api/watchlist');
      if (!res.ok) return;
      const data = await res.json();
      setWatchlist(data.watchlist ?? []);
    } catch {
      // Ignore silent background sync issue
    }
  }, [authReady, user]);

  useEffect(() => {
    loadWatchlist();
  }, [loadWatchlist]);

  const watchlistIds = useMemo(() => new Set(watchlist.map((w) => w.ipoId)), [watchlist]);
  const ipoSlugById = useMemo(() => new Map(ipos.map((i) => [i.id, i.slug])), [ipos]);

  async function handleSignIn() {
    // Local mode: no external authentication required
  }

  async function enrichSingleIpo(slug: string, force = false) {
    setEnrichingDetail(true);
    try {
      const res = await fetch(`/api/ipos/${slug}/enrich`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = await safeReadJson<IpoDetailBundle & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed to analyze IPO.');
      setSelectedDetail((prev) => {
        if (
          prev &&
          prev.summary.slug === data.summary.slug &&
          (prev.summary.dataCoveragePct ?? 0) > (data.summary.dataCoveragePct ?? 0)
        ) {
          return prev;
        }
        return data;
      });
      await refreshIposSilent();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not run grounded IPO analysis.');
    } finally {
      setEnrichingDetail(false);
    }
  }

  async function handleOpenIpo(slug: string) {
    setDetailLoading(true);
    setTab('detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      const res = await fetch(`/api/ipos/${slug}`);
      const data = await safeReadJson<IpoDetailBundle & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load IPO details.');
      setSelectedDetail(data);
      setDetailLoading(false);
      trackPageView('detail', slug, data.summary?.companyName);

      if ((data.financialHistory?.length ?? 0) === 0 && (data.strengths?.length ?? 0) === 0) {
        void enrichSingleIpo(slug, false);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not load IPO detail.');
      setDetailLoading(false);
    }
  }

  async function handleToggleWatchlist(ipoId: number) {
    if (!user) {
      await handleSignIn();
      return;
    }
    try {
      if (watchlistIds.has(ipoId)) {
        const res = await fetch(`/api/watchlist/${ipoId}`, { method: 'DELETE' });
        const data = await res.json();
        if (res.ok) setWatchlist(data.watchlist ?? []);
      } else {
        const res = await fetch('/api/watchlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ipoId }),
        });
        const data = await res.json();
        if (res.ok) setWatchlist(data.watchlist ?? []);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Watchlist update failed.');
    }
  }

  async function handleUpdateWatchlistAlerts(entry: WatchlistEntry, patch: Partial<WatchlistEntry>) {
    try {
      const res = await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ipoId: entry.ipoId,
          alertOnOpen: patch.alertOnOpen ?? entry.alertOnOpen,
          alertOnSubscription: patch.alertOnSubscription ?? entry.alertOnSubscription,
          alertOnGmp: patch.alertOnGmp ?? entry.alertOnGmp,
          alertOnListing: patch.alertOnListing ?? entry.alertOnListing,
          notes: patch.notes ?? entry.notes,
        }),
      });
      const data = await res.json();
      if (res.ok) setWatchlist(data.watchlist ?? []);
    } catch {
      // handled cleanly
    }
  }

  async function handleMarkAlertRead(alertId: number) {
    try {
      const res = await fetch(`/api/alerts/${alertId}/read`, { method: 'POST' });
      if (res.ok) {
        setAlerts((prev) => prev.map((a) => (a.id === alertId ? { ...a, isRead: true } : a)));
      }
    } catch {
      // ignore
    }
  }

  function handleToggleCompare(slug: string) {
    setCompareSlugs((prev) => {
      if (prev.includes(slug)) return prev.filter((s) => s !== slug);
      if (prev.length >= 4) return [...prev.slice(1), slug];
      return [...prev, slug];
    });
  }

  const navItems: Array<{ key: ActiveTab; label: string }> = [
    { key: 'market', label: 'Market' },
    { key: 'screener', label: 'Screener' },
    { key: 'compare', label: 'Compare' },
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors flex flex-col">
      {/* Clean Single-Row Navigation Header */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200/90 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={() => setTab('market')}
            className="text-base sm:text-lg font-display font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0 hover:opacity-85 transition-opacity"
          >
            IPO Intelligence
          </button>

          <nav aria-label="Primary Navigation" className="flex items-center gap-5 sm:gap-7 text-xs sm:text-sm font-medium">
            {navItems.map((item) => {
              const active = tab === item.key || (tab === 'detail' && item.key === 'market');
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative py-2 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                    active
                      ? 'border-blue-600 text-slate-900 dark:text-white font-semibold'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {errorBanner && (
          <div role="alert" className="mb-6 p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-4">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="font-semibold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {loading ? (
          <div className="space-y-6">
            <div className="h-16 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
              ))}
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="h-60 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
              ))}
            </div>
          </div>
        ) : (
          <>
            {tab === 'market' && (
              <DashboardView
                ipos={ipos}
                compareSlugs={compareSlugs}
                onOpenIpo={handleOpenIpo}
                onToggleCompare={handleToggleCompare}
                onNavigateScreener={() => setTab('screener')}
                onUpstoxSynced={loadPublicData}
                enrichmentStatus={enrichmentStatus}
                isBatchEnriching={isBatchEnriching}
                onStartBatchEnrich={() => {
                  batchPausedRef.current = false;
                  void runBatchEnrichment();
                }}
                onPauseBatchEnrich={handlePauseBatchEnrich}
              />
            )}

            {tab === 'screener' && (
              <ScreenerView
                ipos={ipos}
                compareSlugs={compareSlugs}
                onOpenIpo={handleOpenIpo}
                onToggleCompare={handleToggleCompare}
              />
            )}

            {tab === 'detail' && (
              detailLoading ? (
                <div className="py-16 text-center text-sm text-slate-500">Loading 15-category IPO research profile...</div>
              ) : selectedDetail ? (
                <IpoDetailView
                  detail={selectedDetail}
                  isDark={isDark}
                  isCompared={compareSlugs.includes(selectedDetail.summary.slug)}
                  enriching={enrichingDetail}
                  onBack={() => setTab('market')}
                  onToggleCompare={handleToggleCompare}
                  onRefreshResearch={(force) => void enrichSingleIpo(selectedDetail.summary.slug, force)}
                />
              ) : (
                <div className="py-16 text-center text-sm text-slate-500">Select an IPO from Market or Screener.</div>
              )
            )}

            {tab === 'compare' && (
              <CompareView
                allIpos={ipos}
                selectedSlugs={compareSlugs}
                isDark={isDark}
                onUpdateSlugs={setCompareSlugs}
                onOpenIpo={handleOpenIpo}
              />
            )}

            {tab === 'watchlist' && (
              <WatchlistView
                isAuthenticated={Boolean(user)}
                userEmail={user?.email ?? null}
                watchlist={watchlist}
                alerts={alerts}
                onSignIn={handleSignIn}
                onOpenIpo={handleOpenIpo}
                onRemoveWatchlist={handleToggleWatchlist}
                onUpdateWatchlistAlerts={handleUpdateWatchlistAlerts}
                onMarkAlertRead={handleMarkAlertRead}
                ipoSlugById={ipoSlugById}
              />
            )}

            {tab === 'admin' && (
              <AdminView
                isAuthenticated={Boolean(user)}
                ipos={ipos}
                scoringConfig={scoringConfig}
                aiReports={[]}
                auditLogs={auditLogs}
                onSignIn={handleSignIn}
                onRefreshAll={loadPublicData}
              />
            )}

            {tab === 'analytics' && (
              <AnalyticsView
                isAuthenticated={Boolean(user)}
                userEmail={user?.email ?? null}
                isDark={isDark}
                onSignIn={handleSignIn}
                onSignOut={() => undefined}
                onBack={() => {
                  if (window.location.hash === '#analytics') {
                    window.history.replaceState(null, '', window.location.pathname + window.location.search);
                  }
                  setTab('market');
                }}
                onOpenIpo={handleOpenIpo}
              />
            )}
          </>
        )}
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 py-5 px-4 sm:px-6 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>IPO Intelligence · Educational &amp; Quantitative Indian IPO Research Platform</span>
          <div className="flex items-center gap-4">
            <span>Data sourced from SEBI, NSE, BSE, DRHP/RHP disclosures. Not personalized investment advice.</span>
            <button
              type="button"
              onClick={() => {
                window.location.hash = '#analytics';
                setTab('analytics');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 transition-colors whitespace-nowrap shrink-0"
            >
              Owner Analytics
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
