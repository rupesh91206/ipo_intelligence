import { useMemo, useState } from 'react';
import { ArrowRight, GitCompare, RefreshCw } from 'lucide-react';
import type { IpoSummary } from '../types/ipo.ts';
import type { EnrichmentStatus } from './UpstoxSyncPanel.tsx';
import { safeReadJson } from '../lib/http.ts';
import {
  formatDateRange,
  formatDisplayDate,
  formatInrCr,
  formatPriceBand,
  getRiskTextColor,
  getScoreTextColor,
  ScoreRing,
} from './ScoreIndicators.tsx';

interface DashboardViewProps {
  ipos: IpoSummary[];
  compareSlugs: string[];
  onOpenIpo: (slug: string) => void;
  onToggleCompare: (slug: string) => void;
  onNavigateScreener: () => void;
  onUpstoxSynced: () => Promise<void> | void;
  enrichmentStatus?: EnrichmentStatus | null;
  isBatchEnriching?: boolean;
  onStartBatchEnrich?: () => void;
  onPauseBatchEnrich?: () => void;
}

export default function DashboardView({
  ipos,
  compareSlugs,
  onOpenIpo,
  onToggleCompare,
  onNavigateScreener,
  onUpstoxSynced,
}: DashboardViewProps) {
  const [boardFilter, setBoardFilter] = useState<'All' | 'Mainboard' | 'SME'>('All');
  const [statusFilter, setStatusFilter] = useState<'Open' | 'Upcoming'>('Open');
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  async function handleSyncOpenIpos() {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch('/api/upstox/sync', { method: 'POST' });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to sync live IPOs.');
      }
      await onUpstoxSynced();
      setBoardFilter('All');
      setStatusFilter('Open');
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to sync live IPOs.');
    } finally {
      setSyncing(false);
    }
  }

  const filtered = useMemo(() => {
    const list = ipos.filter((i) => {
      if (boardFilter !== 'All' && i.boardType !== boardFilter) return false;
      if (i.status !== statusFilter) return false;
      if (statusFilter === 'Upcoming' && !i.openDate) return false;
      return true;
    });
    if (statusFilter === 'Upcoming') {
      return [...list].sort((a, b) => (a.openDate ?? '').localeCompare(b.openDate ?? ''));
    }
    return list;
  }, [ipos, boardFilter, statusFilter]);

  const activeScopeIpos = useMemo(
    () => ipos.filter((i) => i.status === 'Open' || (i.status === 'Upcoming' && Boolean(i.openDate))),
    [ipos],
  );

  const stats = useMemo(() => {
    const upcoming = activeScopeIpos.filter((i) => i.status === 'Upcoming').length;
    const open = activeScopeIpos.filter((i) => i.status === 'Open').length;
    const scored = activeScopeIpos.filter((i) => i.overallScore !== null);
    const avgScore = scored.length
      ? Math.round((scored.reduce((s, i) => s + (i.overallScore ?? 0), 0) / scored.length) * 10) / 10
      : 0;
    const strongFundamentals = activeScopeIpos.filter((i) => (i.overallScore ?? 0) >= 75).length;
    const highRisk = activeScopeIpos.filter((i) => i.riskLevel === 'High' || i.riskLevel === 'Critical').length;
    return {
      totalActive: upcoming + open,
      upcoming,
      open,
      avgScore,
      strongFundamentals,
      highRisk,
    };
  }, [activeScopeIpos]);

  const featuredOrPrimary = filtered;

  const mainboardCount = activeScopeIpos.filter((i) => i.boardType === 'Mainboard').length;
  const smeCount = activeScopeIpos.filter((i) => i.boardType === 'SME').length;

  const scheduledUpcomingCount = stats.upcoming;

  return (
    <div className="space-y-7">
      {/* Market Overview Header & Board Segmented Control */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            Indian IPO Market Research Terminal
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
            Deterministic 15-category scoring across NSE &amp; BSE Mainboard and SME listings, grounded in RHP disclosures and peer valuation multiples.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
          <div
            role="group"
            aria-label="Filter by listing board"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-700"
          >
            {(['All', 'Mainboard', 'SME'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setBoardFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  boardFilter === tab
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab === 'All' ? `All (${activeScopeIpos.length})` : tab === 'Mainboard' ? `Mainboard (${mainboardCount})` : `SME (${smeCount})`}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleSyncOpenIpos()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Sync'}</span>
          </button>
        </div>
      </div>

      {syncError && (
        <div role="alert" className="px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3">
          <span>{syncError}</span>
          <button
            type="button"
            onClick={() => setSyncError(null)}
            className="font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 6-Metric Open & Upcoming KPI Grid */}
      <section aria-label="IPO Market Overview" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <KpiMetric label="Active Pipeline" value={String(stats.totalActive)} sub="Open + Upcoming" />
        <KpiMetric label="Upcoming" value={String(stats.upcoming)} sub="Scheduled dates" tone="blue" onClick={() => setStatusFilter('Upcoming')} active={statusFilter === 'Upcoming'} />
        <KpiMetric label="Currently Open" value={String(stats.open)} sub="Live bidding" tone="green" onClick={() => setStatusFilter('Open')} active={statusFilter === 'Open'} />
        <KpiMetric label="Avg IPO Score" value={stats.avgScore > 0 ? `${stats.avgScore}/100` : 'Prov.'} sub="15-cat weighted" tone="blue" />
        <KpiMetric label="Strong Fundamentals" value={String(stats.strongFundamentals)} sub="Score 75+" tone="green" />
        <KpiMetric label="High / Critical Risk" value={String(stats.highRisk)} sub="Elevated caution" tone="red" />
      </section>

      {/* Featured IPOs Section */}
      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {statusFilter === 'Open' ? 'Currently Open IPOs' : 'Upcoming IPOs'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {statusFilter === 'Open' ? (
                <>
                  Showing {stats.open} live bidding IPOs on NSE/BSE
                  {scheduledUpcomingCount > 0 && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        onClick={() => setStatusFilter('Upcoming')}
                        className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                      >
                        {scheduledUpcomingCount} announced IPOs opening next in Upcoming
                      </button>
                    </>
                  )}
                  . Click any company for its 15-category audit.
                </>
              ) : (
                'Click any company for its 2-minute beginner guide, 15-category audit, and prospectus links.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-700 text-xs">
              {(
                [
                  { key: 'Open', label: `Open (${stats.open})` },
                  { key: 'Upcoming', label: `Upcoming (${stats.upcoming})` },
                ] as const
              ).map((sTab) => (
                <button
                  key={sTab.key}
                  type="button"
                  onClick={() => setStatusFilter(sTab.key)}
                  className={`px-2.5 py-1 font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === sTab.key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {sTab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onNavigateScreener}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              <span>Open Full Screener</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {featuredOrPrimary.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No {statusFilter.toLowerCase()} IPOs found for {boardFilter === 'All' ? 'the selected view' : `${boardFilter} issues`}.
            </p>
            {boardFilter !== 'All' && (
              <button
                type="button"
                onClick={() => setBoardFilter('All')}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Show All Boards
              </button>
            )}
          </div>
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {featuredOrPrimary.map((ipo) => {
            const isCompared = compareSlugs.includes(ipo.slug);
            return (
              <article
                key={ipo.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 transition-colors hover:border-slate-300 dark:hover:border-slate-700 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div
                      className="w-11 h-11 rounded-lg flex items-center justify-center text-white font-display font-bold text-sm shrink-0"
                      style={{ backgroundColor: ipo.logoColor }}
                    >
                      {ipo.logoInitials}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className={`font-semibold ${ipo.status === 'Open' ? 'text-emerald-700 dark:text-emerald-400' : 'text-blue-700 dark:text-blue-400'}`}>
                          {ipo.status}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{ipo.boardType}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{ipo.sector}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenIpo(ipo.slug)}
                        className="mt-1 text-left text-base font-semibold text-slate-900 dark:text-slate-50 hover:text-blue-600 dark:hover:text-blue-400 transition-colors block truncate w-full"
                      >
                        {ipo.companyName}
                      </button>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                        {ipo.symbol} · {ipo.exchange} · {formatDateRange(ipo.openDate, ipo.closeDate)}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col items-end shrink-0">
                    <ScoreRing score={ipo.overallScore} size={54} />
                    <span className={`mt-1 text-[11px] font-medium whitespace-nowrap ${getScoreTextColor(ipo.overallScore)}`}>
                      {ipo.ratingLabel}
                    </span>
                  </div>
                </div>

                {/* Key Financial Snapshot Row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3.5 border-y border-slate-100 dark:border-slate-800/80 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Price Band</div>
                    <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatPriceBand(ipo.priceMin, ipo.priceMax)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Issue Size</div>
                    <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatInrCr(ipo.issueSizeCr)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Subscription</div>
                    <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {ipo.subscriptionTotal !== null
                        ? `${ipo.subscriptionTotal.toFixed(2)}x Total`
                        : ipo.status === 'Upcoming' && ipo.openDate
                          ? `Opens ${formatDisplayDate(ipo.openDate)}`
                          : 'Awaiting Bids'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Unofficial GMP</div>
                    <div
                      className={`mt-1 font-mono font-semibold tabular-nums ${
                        ipo.gmpPct === null
                          ? 'text-slate-500 dark:text-slate-400'
                          : ipo.gmpPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {ipo.gmpPct !== null ? `${ipo.gmpValue! >= 0 ? '+' : ''}₹${ipo.gmpValue} (${ipo.gmpPct > 0 ? '+' : ''}${ipo.gmpPct.toFixed(1)}%)` : 'Not Tracked'}
                    </div>
                    {ipo.gmpUpdatedAt && (
                      <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500 truncate">
                        {ipo.gmpSource} · {ipo.gmpUpdatedAt}
                      </div>
                    )}
                  </div>
                </div>

                {/* Verdict Summary + Action Footer */}
                <div className="space-y-3.5">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Analyst Verdict: </span>
                    {ipo.verdictSummary}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-xs">
                      <span className={`font-semibold ${getRiskTextColor(ipo.riskLevel)}`}>
                        {ipo.riskLevel} Risk
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        Data: {ipo.dataCoveragePct}% ({ipo.confidenceLevel})
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleCompare(ipo.slug)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                          isCompared
                            ? 'bg-slate-900 dark:bg-slate-100 border-slate-900 dark:border-slate-100 text-white dark:text-slate-900'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <GitCompare className="w-3.5 h-3.5" />
                        <span>{isCompared ? 'In Compare' : 'Compare'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenIpo(ipo.slug)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0"
                      >
                        <span>Analyze</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        )}
      </section>
    </div>
  );
}

function KpiMetric({
  label,
  value,
  sub,
  tone = 'default',
  onClick,
  active = false,
}: {
  label: string;
  value: string;
  sub: string;
  tone?: 'default' | 'green' | 'blue' | 'red';
  onClick?: () => void;
  active?: boolean;
}) {
  const toneClass =
    tone === 'green'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'blue'
        ? 'text-blue-600 dark:text-blue-400'
        : tone === 'red'
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-slate-900 dark:text-slate-50';

  const borderClass = active
    ? 'border-blue-500 dark:border-blue-500 bg-blue-50/30 dark:bg-blue-950/20'
    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900';

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        className={`text-left border ${borderClass} rounded-xl p-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors flex flex-col justify-between`}
      >
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate w-full">{label}</div>
        <div className={`mt-1.5 text-2xl font-bold font-mono tabular-nums tracking-tight ${toneClass}`}>{value}</div>
        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate w-full">{sub}</div>
      </button>
    );
  }

  return (
    <div className={`border ${borderClass} rounded-xl p-4 flex flex-col justify-between`}>
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold font-mono tabular-nums tracking-tight ${toneClass}`}>{value}</div>
      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">{sub}</div>
    </div>
  );
}
