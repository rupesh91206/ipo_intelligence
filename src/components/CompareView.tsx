import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import type { IpoDetailBundle, IpoSummary } from '../types/ipo.ts';
import { safeReadJson } from '../lib/http.ts';
import EChart from './EChart.tsx';
import {
  formatDateRange,
  formatInrCr,
  formatPriceBand,
  getRiskTextColor,
  getScoreTextColor,
} from './ScoreIndicators.tsx';

interface CompareViewProps {
  allIpos: IpoSummary[];
  selectedSlugs: string[];
  isDark: boolean;
  onUpdateSlugs: (slugs: string[]) => void;
  onOpenIpo: (slug: string) => void;
}

const SERIES_COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626'];

export default function CompareView({
  allIpos,
  selectedSlugs,
  isDark,
  onUpdateSlugs,
  onOpenIpo,
}: CompareViewProps) {
  const [bundles, setBundles] = useState<IpoDetailBundle[]>([]);
  const [loading, setLoading] = useState(false);

  const eligibleIpos = useMemo(() => {
    const filtered = allIpos.filter(
      (i) => i.status === 'Open' || (i.status === 'Upcoming' && Boolean(i.openDate)),
    );
    return [...filtered].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'Open' ? -1 : 1;
      const dateCmp = (a.openDate ?? '').localeCompare(b.openDate ?? '');
      if (dateCmp !== 0) return dateCmp;
      return a.companyName.localeCompare(b.companyName);
    });
  }, [allIpos]);

  const activeSlugs = useMemo(() => {
    const eligibleSet = new Set(eligibleIpos.map((i) => i.slug));
    const validSelected = selectedSlugs.filter((slug) => eligibleSet.has(slug));
    if (validSelected.length >= 2) return validSelected.slice(0, 4);
    const defaults = eligibleIpos.slice(0, 3).map((i) => i.slug);
    return Array.from(new Set([...validSelected, ...defaults])).slice(0, 3);
  }, [selectedSlugs, eligibleIpos]);

  const activeSlugsKey = activeSlugs.join('|');

  useEffect(() => {
    const slugs = activeSlugsKey ? activeSlugsKey.split('|') : [];
    if (slugs.length === 0) return;

    let cancelled = false;
    async function loadAll() {
      setLoading(true);
      try {
        const loaded = await Promise.all(
          slugs.map(async (slug) => {
            const res = await fetch(`/api/ipos/${slug}`);
            if (!res.ok) return null;
            return await safeReadJson<IpoDetailBundle>(res);
          }),
        );
        if (!cancelled) {
          const valid = loaded.filter((x): x is IpoDetailBundle => x !== null);
          setBundles((prev) => {
            const prevBySlug = new Map(prev.map((b) => [b.summary.slug, b]));
            return valid.map((next) => {
              const existing = prevBySlug.get(next.summary.slug);
              if (!existing) return next;
              const existingCov = existing.summary.dataCoveragePct ?? 0;
              const nextCov = next.summary.dataCoveragePct ?? 0;
              if (existingCov > nextCov) return existing;
              if (existing.summary.overallScore !== null && next.summary.overallScore === null) return existing;
              return next;
            });
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadAll();
    return () => {
      cancelled = true;
    };
  }, [activeSlugsKey]);

  const radarOption = useMemo<EChartsOption>(() => {
    if (bundles.length === 0) return {};
    const keys = [
      'business_fundamentals',
      'financial_performance',
      'valuation',
      'promoter_management',
      'debt_balance_sheet',
      'ipo_demand_subscription',
      'risk_assessment',
      'long_term_quality',
    ];
    const indicators = keys.map((k) => {
      const cat = bundles[0].categoryScores.find((c) => c.categoryKey === k);
      return { name: cat?.categoryName ?? k, max: 100 };
    });

    return {
      tooltip: { trigger: 'item' },
      legend: { data: bundles.map((b) => b.summary.symbol), bottom: 4 },
      radar: {
        indicator: indicators,
        radius: '56%',
        center: ['50%', '45%'],
      },
      series: [
        {
          type: 'radar',
          data: bundles.map((b, idx) => ({
            name: b.summary.symbol,
            itemStyle: { color: SERIES_COLORS[idx % SERIES_COLORS.length] },
            areaStyle: { opacity: 0.1 },
            value: keys.map((k) => b.categoryScores.find((c) => c.categoryKey === k)?.rawScore ?? 0),
          })),
        },
      ],
    };
  }, [bundles]);

  const financialCompareOption = useMemo<EChartsOption>(() => {
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { data: ['3Y Rev CAGR (%)', 'ROE (%)', 'ROCE (%)', 'P/E (x)'], bottom: 4 },
      grid: { top: 24, left: 48, right: 20, bottom: 56 },
      xAxis: { type: 'category', data: bundles.map((b) => b.summary.symbol) },
      yAxis: { type: 'value', splitLine: { lineStyle: { opacity: 0.15 } } },
      series: [
        { name: '3Y Rev CAGR (%)', type: 'bar', data: bundles.map((b) => b.summary.revenueGrowth3YrCagr ?? 0), itemStyle: { color: '#2563eb' } },
        { name: 'ROE (%)', type: 'bar', data: bundles.map((b) => b.summary.roePct ?? 0), itemStyle: { color: '#16a34a' } },
        { name: 'ROCE (%)', type: 'bar', data: bundles.map((b) => b.summary.rocePct ?? 0), itemStyle: { color: '#0f766e' } },
        { name: 'P/E (x)', type: 'bar', data: bundles.map((b) => b.summary.peRatio ?? 0), itemStyle: { color: '#d97706' } },
      ],
    };
  }, [bundles]);

  const categoryLeaders = useMemo(() => {
    if (bundles.length < 2) return [];
    return bundles[0].categoryScores.map((cat) => {
      const candidates = bundles
        .map((b) => ({
          company: b.summary.companyName,
          symbol: b.summary.symbol,
          score: b.categoryScores.find((c) => c.categoryKey === cat.categoryKey)?.rawScore ?? null,
          rationale: b.categoryScores.find((c) => c.categoryKey === cat.categoryKey)?.rationale ?? '',
        }))
        .filter((c) => c.score !== null)
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

      return {
        categoryName: cat.categoryName,
        weightPct: cat.weightPct,
        leader: candidates[0] ?? null,
        runnerUp: candidates[1] ?? null,
      };
    });
  }, [bundles]);

  function addIpo(slug: string) {
    if (!slug || activeSlugs.includes(slug) || activeSlugs.length >= 4) return;
    onUpdateSlugs([...activeSlugs, slug]);
  }

  function removeIpo(slug: string) {
    if (activeSlugs.length <= 2) return;
    onUpdateSlugs(activeSlugs.filter((s) => s !== slug));
  }

  const cardGridCols =
    bundles.length <= 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : bundles.length === 3
        ? 'grid-cols-1 sm:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';

  const availableToAdd = eligibleIpos.filter((i) => !activeSlugs.includes(i.slug));

  return (
    <div className="space-y-7">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            Side-by-Side IPO Comparison Engine
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
            Compare 2 to 4 active open &amp; upcoming IPOs across fundamentals, valuation, balance sheet quality, subscription, and category-level leadership.
          </p>
        </div>

        {activeSlugs.length < 4 && availableToAdd.length > 0 && (
          <select
            aria-label="Add IPO to comparison"
            defaultValue=""
            onChange={(e) => {
              addIpo(e.target.value);
              e.target.value = '';
            }}
            className="h-9 px-3.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 self-start md:self-auto min-w-[240px]"
          >
            <option value="" disabled>
              + Add IPO to compare ({activeSlugs.length}/4)...
            </option>
            {availableToAdd.map((i) => (
              <option key={i.slug} value={i.slug}>
                {i.companyName} ({i.symbol}) · {i.status}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Selected IPO Header Cards */}
      <section aria-label="Selected IPOs" className={`grid ${cardGridCols} gap-4`}>
        {bundles.map((b, idx) => (
          <div
            key={b.summary.slug}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <span
                    className="inline-block w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                  />
                  <span className="truncate">{b.summary.symbol} · {b.summary.boardType} · {b.summary.status}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenIpo(b.summary.slug)}
                  className="mt-1.5 text-base font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 truncate block text-left w-full transition-colors"
                >
                  {b.summary.companyName}
                </button>
                <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatDateRange(b.summary.openDate, b.summary.closeDate)}
                </div>
              </div>
              {bundles.length > 2 && (
                <button
                  type="button"
                  onClick={() => removeIpo(b.summary.slug)}
                  className="p-1 text-slate-400 hover:text-rose-600 transition-colors shrink-0"
                  title="Remove from comparison"
                  aria-label={`Remove ${b.summary.companyName} from comparison`}
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-baseline justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
              <span className={`font-mono font-bold text-xl tabular-nums ${getScoreTextColor(b.summary.overallScore)}`}>
                {b.summary.overallScore !== null ? `${b.summary.overallScore.toFixed(1)}/100` : 'Provisional'}
              </span>
              <div className="flex items-center gap-3">
                <span className={`text-xs font-semibold ${getRiskTextColor(b.summary.riskLevel)}`}>
                  {b.summary.riskLevel} Risk
                </span>
                <button
                  type="button"
                  onClick={() => onOpenIpo(b.summary.slug)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  <span>Audit</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </section>

      {loading && bundles.length === 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="h-[390px] rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
          <div className="h-[390px] rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
        </div>
      ) : (
        <div className={`space-y-7 transition-opacity duration-150 ${loading ? 'opacity-60' : 'opacity-100'}`}>
          {/* Radar & Financial Bar Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2 mb-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Multi-Axis Scorecard Radar
                </h2>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">8 Core Pillars</span>
              </div>
              <EChart option={radarOption} height={340} isDark={isDark} />
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2 mb-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Growth, Return Ratios &amp; Valuation Comparison
                </h2>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">% vs Multiple</span>
              </div>
              <EChart option={financialCompareOption} height={340} isDark={isDark} />
            </div>
          </div>

          {/* Side-by-side Matrix Table */}
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Side-by-Side Financial &amp; Valuation Matrix
            </h2>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                    <th className="py-3.5 px-4 font-semibold text-slate-600 dark:text-slate-400 w-52">Dimension</th>
                    {bundles.map((b) => (
                      <th key={b.summary.slug} className="py-3.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                        {b.summary.companyName}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  <CompareRow
                    label="Status & Issue Window"
                    values={bundles.map((b) => `${b.summary.status} · ${formatDateRange(b.summary.openDate, b.summary.closeDate)}`)}
                    mono
                  />
                  <CompareRow
                    label="Overall Score & Rating"
                    values={bundles.map((b) => `${b.summary.overallScore ?? 'Prov.'}/100 (${b.summary.ratingLabel})`)}
                    mono
                  />
                  <CompareRow label="Sector & Board" values={bundles.map((b) => `${b.summary.sector} · ${b.summary.boardType}`)} />
                  <CompareRow
                    label="Price Band & Issue Size"
                    values={bundles.map((b) => `${formatPriceBand(b.summary.priceMin, b.summary.priceMax)} · ${formatInrCr(b.summary.issueSizeCr)}`)}
                    mono
                  />
                  <CompareRow
                    label="Valuation Tier & P/E"
                    values={bundles.map((b) => `${b.summary.valuationLabel} (${b.summary.peRatio ? `${b.summary.peRatio}x` : 'N/A'})`)}
                  />
                  <CompareRow
                    label="3Y Rev CAGR / ROE / ROCE"
                    values={bundles.map((b) => `${b.summary.revenueGrowth3YrCagr ?? '—'}% / ${b.summary.roePct ?? '—'}% / ${b.summary.rocePct ?? '—'}%`)}
                    mono
                  />
                  <CompareRow
                    label="Debt-to-Equity & Pledge"
                    values={bundles.map((b) => `${b.summary.debtToEquity ?? '—'}x D/E · ${b.summary.pledgedPct ?? 0}% Pledged`)}
                    mono
                  />
                  <CompareRow
                    label="Subscription & Unofficial GMP"
                    values={bundles.map((b) => `${b.summary.subscriptionTotal ? `${b.summary.subscriptionTotal.toFixed(2)}x` : 'Not Open'} · GMP ${b.summary.gmpPct !== null ? `${b.summary.gmpPct > 0 ? '+' : ''}${b.summary.gmpPct.toFixed(1)}%` : 'N/A'}`)}
                    mono
                  />
                  <CompareRow
                    label="Risk & Data Confidence"
                    values={bundles.map((b) => `${b.summary.riskLevel} Risk · ${b.summary.confidenceLevel} (${b.summary.dataCoveragePct}%)`)}
                  />
                </tbody>
              </table>
            </div>
          </section>

          {/* Category-by-Category Leader Analysis */}
          <section className="space-y-4">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Category-by-Category Strength Analysis
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Each dimension highlights which IPO leads and why—avoiding simplistic single-winner rankings across different investor goals.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {categoryLeaders.map((item) => (
                <div
                  key={item.categoryName}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs flex flex-col justify-between gap-2"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 font-semibold text-slate-900 dark:text-slate-100">
                      <span className="truncate">{item.categoryName}</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">Wt {item.weightPct}%</span>
                    </div>
                    {item.leader ? (
                      <>
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold font-mono tabular-nums">
                          Stronger: {item.leader.symbol} ({item.leader.score}/100)
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{item.leader.rationale}</p>
                      </>
                    ) : (
                      <div className="text-slate-500 dark:text-slate-400">Pending disclosure across selected IPOs.</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function CompareRow({ label, values, mono = false }: { label: string; values: string[]; mono?: boolean }) {
  return (
    <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
      <td className="py-3 px-4 font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">{label}</td>
      {values.map((v, idx) => (
        <td key={idx} className={`py-3 px-4 text-slate-900 dark:text-slate-100 ${mono ? 'font-mono tabular-nums' : ''}`}>
          {v}
        </td>
      ))}
    </tr>
  );
}
