import { useCallback, useEffect, useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { ArrowLeft, BarChart3, Lock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { safeReadJson } from '../lib/http.ts';
import type { AnalyticsSummary } from '../types/ipo.ts';
import EChart from './EChart.tsx';

interface AnalyticsViewProps {
  isAuthenticated: boolean;
  userEmail: string | null;
  isDark: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onBack: () => void;
  onOpenIpo: (slug: string) => void;
}

const PAGE_LABELS: Record<string, string> = {
  market: 'Market Overview',
  screener: 'IPO Screener',
  compare: 'Side-by-Side Compare',
  detail: 'IPO Research Profile',
};

function formatIstTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function AnalyticsView({
  isAuthenticated,
  userEmail,
  isDark,
  onSignIn,
  onSignOut,
  onBack,
  onOpenIpo,
}: AnalyticsViewProps) {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const loadSummary = useCallback(async () => {
    if (!isAuthenticated) {
      setSummary(null);
      setForbidden(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch(`/api/analytics/summary?days=${days}`);
      if (res.status === 403) {
        setForbidden(true);
        setSummary(null);
        return;
      }
      const data = await safeReadJson<AnalyticsSummary & { error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load visitor analytics.');
      }
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load visitor analytics.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, days]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const trafficOption = useMemo<EChartsOption>(() => {
    const daily = summary?.daily ?? [];
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['Page Views', 'Unique Visitors'], bottom: 0 },
      grid: { top: 24, left: 48, right: 24, bottom: 48 },
      xAxis: {
        type: 'category',
        data: daily.map((d) => d.date.slice(5)),
        axisLabel: { fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { opacity: 0.15 } },
      },
      series: [
        {
          name: 'Page Views',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: '#2563eb', borderRadius: [4, 4, 0, 0] },
          data: daily.map((d) => d.views),
        },
        {
          name: 'Unique Visitors',
          type: 'line',
          smooth: true,
          itemStyle: { color: '#16a34a' },
          lineStyle: { width: 2.5 },
          data: daily.map((d) => d.uniqueVisitors),
        },
      ],
    };
  }, [summary]);

  if (!isAuthenticated) {
    return (
      <div className="max-w-lg mx-auto py-12 space-y-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to IPO Market</span>
        </button>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">
            Owner Visitor Analytics
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Sign in with the authorized owner Google account to view anonymous daily traffic, unique visitors, and IPO page engagement.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center justify-center px-5 py-2.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
          >
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="max-w-lg mx-auto py-12 space-y-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to IPO Market</span>
        </button>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-50">
            Owner Access Required
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Signed in as <span className="font-mono font-medium">{userEmail}</span>. Visitor analytics are restricted to the site owner account.
          </p>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Switch Account</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white mb-2 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Market</span>
          </button>
          <div className="flex items-center gap-2.5">
            <BarChart3 className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Visitor &amp; Page-View Analytics
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Privacy-safe visitor metrics stored in PostgreSQL · Signed in as <span className="font-mono">{userEmail}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5 text-xs">
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                  days === d
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {d}D
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSummary()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading && !summary ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
          ))}
        </div>
      ) : summary ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <MetricCard label="Today's Visitors" value={String(summary.todayUniqueVisitors)} sub={`${summary.todayIst} (IST)`} tone="blue" />
            <MetricCard label="Today's Page Views" value={String(summary.todayViews)} sub="Human visits today" tone="green" />
            <MetricCard label={`${summary.days}D Unique Visitors`} value={String(summary.periodUniqueVisitors)} sub={`${summary.periodSessions} sessions`} />
            <MetricCard label={`${summary.days}D Page Views`} value={String(summary.periodViews)} sub="Across all tabs & IPOs" />
            <MetricCard label="All-Time Views" value={String(summary.allTimeViews)} sub={`${summary.allTimeUniqueVisitors} unique visitors`} />
            <MetricCard label="Filtered Bot Hits" value={String(summary.botHits)} sub={`Excluded in ${summary.days}D view`} />
          </div>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Daily Visits &amp; Unique Visitors (Last {summary.days} Days)
              </h2>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                IST Calendar Days
              </span>
            </div>
            <EChart option={trafficOption} height={240} isDark={isDark} />
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Most Viewed IPOs
              </h2>
              {summary.topIpos.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                  No IPO detail views recorded in this window yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3">IPO Name</th>
                        <th className="py-2 px-2 text-right">Views</th>
                        <th className="py-2 pl-2 text-right">Unique</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                      {summary.topIpos.map((row) => (
                        <tr key={row.ipoSlug}>
                          <td className="py-2 pr-3 font-sans">
                            <button
                              type="button"
                              onClick={() => onOpenIpo(row.ipoSlug)}
                              className="text-left font-medium text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              {row.ipoName}
                            </button>
                          </td>
                          <td className="py-2 px-2 text-right text-slate-800 dark:text-slate-200">{row.views}</td>
                          <td className="py-2 pl-2 text-right text-slate-600 dark:text-slate-400">{row.uniqueVisitors}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
              <div className="space-y-2.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Pages &amp; Sections Visited
                </h2>
                {summary.topPages.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No page views recorded yet.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {summary.topPages.map((p) => (
                      <div key={p.path} className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 pb-1.5">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {PAGE_LABELS[p.path] ?? p.path}
                        </span>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {p.views} views · {p.uniqueVisitors} unique
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Devices</div>
                  {summary.devices.length === 0 ? (
                    <div className="text-xs text-slate-500">No data</div>
                  ) : (
                    summary.devices.map((d) => (
                      <div key={d.deviceType} className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">{d.deviceType}</span>
                        <span className="font-mono tabular-nums font-medium">{d.views}</span>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Traffic Sources</div>
                  {summary.referrers.length === 0 ? (
                    <div className="text-xs text-slate-500">No data</div>
                  ) : (
                    summary.referrers.map((r) => (
                      <div key={r.referrer} className="flex justify-between text-xs gap-2">
                        <span className="text-slate-600 dark:text-slate-400 truncate">{r.referrer}</span>
                        <span className="font-mono tabular-nums font-medium shrink-0">{r.views}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>
          </div>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Anonymous Activity
            </h2>
            {summary.recentVisits.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No recent activity recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3">Time (IST)</th>
                      <th className="py-2 px-3">Page / IPO</th>
                      <th className="py-2 px-3">Device</th>
                      <th className="py-2 pl-3">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {summary.recentVisits.map((v) => (
                      <tr key={v.id}>
                        <td className="py-2 pr-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatIstTimestamp(v.createdAt)}
                        </td>
                        <td className="py-2 px-3 text-slate-800 dark:text-slate-200">
                          {v.ipoName ? (
                            <button
                              type="button"
                              onClick={() => v.ipoSlug && onOpenIpo(v.ipoSlug)}
                              className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                            >
                              {v.ipoName}
                            </button>
                          ) : (
                            PAGE_LABELS[v.path] ?? v.path
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-400">{v.deviceType}</td>
                        <td className="py-2 pl-3 text-slate-500 dark:text-slate-400 font-mono truncate max-w-[200px]">
                          {v.referrer || 'Direct'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

function MetricCard({
  label,
  value,
  sub,
  tone = 'default',
}: {
  label: string;
  value: string;
  sub: string;
  tone?: 'default' | 'blue' | 'green';
}) {
  const toneClass =
    tone === 'blue'
      ? 'text-blue-600 dark:text-blue-400'
      : tone === 'green'
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-slate-900 dark:text-slate-50';

  return (
    <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl p-4">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold font-mono tabular-nums tracking-tight ${toneClass}`}>{value}</div>
      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">{sub}</div>
    </div>
  );
}
