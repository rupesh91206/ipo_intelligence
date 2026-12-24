import { useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import type { BacktestAnalytics } from '../lib/backtestEngine.ts';
import type { HistoricalBacktestRow } from '../types/ipo.ts';
import EChart from './EChart.tsx';

interface BacktestViewProps {
  rows: HistoricalBacktestRow[];
  analytics: BacktestAnalytics | null;
  isDark: boolean;
}

export default function BacktestView({ rows, analytics, isDark }: BacktestViewProps) {
  const [splitFilter, setSplitFilter] = useState<'All' | 'Train' | 'Test'>('All');

  const visibleRows = useMemo(() => {
    if (splitFilter === 'Train') return rows.filter((r) => r.datasetSplit.startsWith('Train'));
    if (splitFilter === 'Test') return rows.filter((r) => r.datasetSplit.startsWith('Test'));
    return rows;
  }, [rows, splitFilter]);

  const cohortOption = useMemo<EChartsOption>(() => {
    if (!analytics) return {};
    const cohorts = analytics.highVsLowScoreCohorts;
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { data: ['Listing Day %', '1-Month %', '3-Month %', '6-Month %'], bottom: 0 },
      grid: { top: 24, left: 48, right: 20, bottom: 48 },
      xAxis: { type: 'category', data: cohorts.map((c) => c.cohort), axisLabel: { fontSize: 11 } },
      yAxis: { type: 'value', name: 'Avg Return %', splitLine: { lineStyle: { opacity: 0.15 } } },
      series: [
        { name: 'Listing Day %', type: 'bar', data: cohorts.map((c) => c.avgListingReturn), itemStyle: { color: '#2563eb' } },
        { name: '1-Month %', type: 'bar', data: cohorts.map((c) => c.avg1MonthReturn), itemStyle: { color: '#0f766e' } },
        { name: '3-Month %', type: 'bar', data: cohorts.map((c) => c.avg3MonthReturn), itemStyle: { color: '#d97706' } },
        { name: '6-Month %', type: 'bar', data: cohorts.map((c) => c.avg6MonthReturn), itemStyle: { color: '#16a34a' } },
      ],
    };
  }, [analytics]);

  const correlationOption = useMemo<EChartsOption>(() => {
    if (!analytics) return {};
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { data: ['Train (2021–2023) r', 'Out-of-Sample Test (2024–2026) r'], bottom: 0 },
      grid: { top: 20, left: 165, right: 24, bottom: 48 },
      xAxis: { type: 'value', min: -1, max: 1, splitLine: { lineStyle: { opacity: 0.15 } } },
      yAxis: {
        type: 'category',
        data: analytics.correlations.map((c) => c.factor),
        axisLabel: { fontSize: 11 },
      },
      series: [
        {
          name: 'Train (2021–2023) r',
          type: 'bar',
          data: analytics.correlations.map((c) => c.trainPearsonR),
          itemStyle: { color: '#64748b' },
        },
        {
          name: 'Out-of-Sample Test (2024–2026) r',
          type: 'bar',
          data: analytics.correlations.map((c) => c.testPearsonR),
          itemStyle: { color: '#2563eb' },
        },
      ],
    };
  }, [analytics]);

  const sectorOption = useMemo<EChartsOption>(() => {
    if (!analytics) return {};
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['Avg Listing %', 'Avg 6-Month %'], bottom: 0 },
      grid: { top: 24, left: 48, right: 20, bottom: 52 },
      xAxis: {
        type: 'category',
        data: analytics.sectorPerformance.map((s) => s.sector),
        axisLabel: { fontSize: 10, rotate: 16, interval: 0 },
      },
      yAxis: { type: 'value', name: 'Return %', splitLine: { lineStyle: { opacity: 0.15 } } },
      series: [
        { name: 'Avg Listing %', type: 'bar', data: analytics.sectorPerformance.map((s) => s.avgListingReturnPct), itemStyle: { color: '#0f766e' } },
        { name: 'Avg 6-Month %', type: 'bar', data: analytics.sectorPerformance.map((s) => s.avgSixMonthReturnPct), itemStyle: { color: '#2563eb' } },
      ],
    };
  }, [analytics]);

  if (!analytics) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Historical IPO Intelligence &amp; Backtesting Lab
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Chronologically split evaluation comparing RHP-time metrics against Listing Day, 1W, 1M, 3M, 6M, and 1Y post-IPO performance.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 self-start">
          {(['All', 'Train', 'Test'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSplitFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                splitFilter === tab
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab === 'All'
                ? `All (${analytics.totalSampleSize})`
                : tab === 'Train'
                  ? `Train 2021–23 (${analytics.trainCount})`
                  : `Out-of-Sample 2024–26 (${analytics.outOfSampleCount})`}
            </button>
          ))}
        </div>
      </div>

      {/* Bias Prevention Methodology Banner */}
      <div className="p-4 rounded-xl bg-slate-100/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
        <div className="font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
          <ShieldAlert className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <span>Statistical Rigor: Chronological Split &amp; Bias Controls</span>
        </div>
        <ul className="list-disc pl-5 space-y-0.5">
          {analytics.methodologyNotes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">
            Multi-Horizon Return by Score Cohort
          </h2>
          <EChart option={cohortOption} height={270} isDark={isDark} />
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">
            In-Sample vs Out-of-Sample Factor Correlation (r)
          </h2>
          <EChart option={correlationOption} height={270} isDark={isDark} />
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">
            Sector-Wise Historical Outcomes
          </h2>
          <EChart option={sectorOption} height={270} isDark={isDark} />
        </div>
      </div>

      {/* Successful vs Unsuccessful Traits */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5">
          <h3 className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
            Common Traits Among Outperforming IPOs
          </h3>
          <ul className="list-disc pl-5 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
            {analytics.successfulTraits.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5">
          <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-400">
            Common Traits Among Underperforming IPOs
          </h3>
          <ul className="list-disc pl-5 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
            {analytics.unsuccessfulTraits.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Historical Backtest Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-xs text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <th className="py-3 px-4">Company</th>
              <th className="py-3 px-3">Cohort</th>
              <th className="py-3 px-3 text-right">Issue Score</th>
              <th className="py-3 px-3 text-right">P/E</th>
              <th className="py-3 px-3 text-right">Sub (x)</th>
              <th className="py-3 px-3 text-right">Listing</th>
              <th className="py-3 px-3 text-right">1W</th>
              <th className="py-3 px-3 text-right">1M</th>
              <th className="py-3 px-3 text-right">3M</th>
              <th className="py-3 px-3 text-right">6M</th>
              <th className="py-3 px-4 text-right">1Y</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
            {visibleRows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-sans">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{r.companyName}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {r.symbol} · {r.sector} · {r.listingYear}
                  </div>
                </td>
                <td className="py-2.5 px-3 font-sans text-slate-600 dark:text-slate-400">
                  {r.datasetSplit.startsWith('Train') ? 'Train (21–23)' : 'Out-of-Sample'}
                </td>
                <td className="py-2.5 px-3 text-right font-semibold">{r.overallScoreAtIssue}/100</td>
                <td className="py-2.5 px-3 text-right">{r.peAtIssue > 0 ? `${r.peAtIssue}x` : 'Loss'}</td>
                <td className="py-2.5 px-3 text-right">{r.subscriptionTotal}x</td>
                <ReturnCell val={r.listingDayReturnPct} />
                <ReturnCell val={r.week1ReturnPct} />
                <ReturnCell val={r.month1ReturnPct} />
                <ReturnCell val={r.month3ReturnPct} />
                <ReturnCell val={r.month6ReturnPct} />
                <ReturnCell val={r.year1ReturnPct} padRight />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReturnCell({ val, padRight = false }: { val: number | null; padRight?: boolean }) {
  if (val === null) {
    return <td className={`py-2.5 ${padRight ? 'px-4' : 'px-3'} text-right text-slate-400`}>N/A</td>;
  }
  const color = val >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
  return (
    <td className={`py-2.5 ${padRight ? 'px-4' : 'px-3'} text-right font-semibold ${color}`}>
      {val > 0 ? '+' : ''}
      {val.toFixed(1)}%
    </td>
  );
}
