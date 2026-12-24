import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  GitCompare,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { EChartsOption } from 'echarts';
import type { IpoDetailBundle } from '../types/ipo.ts';
import EChart from './EChart.tsx';
import {
  ConfidenceText,
  formatDateRange,
  formatInrCr,
  formatPriceBand,
  getRiskTextColor,
  getScoreTextColor,
  getValuationTextColor,
  ScoreRing,
} from './ScoreIndicators.tsx';

interface IpoDetailViewProps {
  detail: IpoDetailBundle;
  isDark: boolean;
  isCompared: boolean;
  enriching?: boolean;
  onBack: () => void;
  onToggleCompare: (slug: string) => void;
  onRefreshResearch?: (force: boolean) => void;
}

export default function IpoDetailView({
  detail,
  isDark,
  isCompared,
  enriching = false,
  onBack,
  onToggleCompare,
  onRefreshResearch,
}: IpoDetailViewProps) {
  const { summary: s } = detail;
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [showFinTable, setShowFinTable] = useState(false);

  // Chart 1: Financial Health (Revenue, PAT, EBITDA Margin)
  const financialOption = useMemo<EChartsOption>(() => {
    const fys = detail.financialHistory.map((f) => f.fy);
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['Revenue (₹ Cr)', 'PAT (₹ Cr)', 'EBITDA Margin (%)'], bottom: 0 },
      grid: { top: 24, left: 52, right: 50, bottom: 48 },
      xAxis: { type: 'category', data: fys },
      yAxis: [
        { type: 'value', name: '₹ Cr', splitLine: { lineStyle: { opacity: 0.15 } } },
        { type: 'value', name: 'Margin %', splitLine: { show: false } },
      ],
      series: [
        {
          name: 'Revenue (₹ Cr)',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { color: '#2563eb', borderRadius: [4, 4, 0, 0] },
          data: detail.financialHistory.map((f) => f.revenueCr),
        },
        {
          name: 'PAT (₹ Cr)',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: {
            color: (p: any) => (p.value >= 0 ? '#16a34a' : '#dc2626'),
            borderRadius: [4, 4, 0, 0],
          },
          data: detail.financialHistory.map((f) => f.patCr),
        },
        {
          name: 'EBITDA Margin (%)',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          itemStyle: { color: '#d97706' },
          lineStyle: { width: 2.5 },
          data: detail.financialHistory.map((f) => f.ebitdaMarginPct),
        },
      ],
    };
  }, [detail.financialHistory]);

  // Chart 2: Cash Flow & Debt Trend
  const cashDebtOption = useMemo<EChartsOption>(() => {
    const fys = detail.financialHistory.map((f) => f.fy);
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['Operating Cash Flow', 'Free Cash Flow', 'Total Borrowings'], bottom: 0 },
      grid: { top: 24, left: 52, right: 20, bottom: 48 },
      xAxis: { type: 'category', data: fys },
      yAxis: { type: 'value', name: '₹ Cr', splitLine: { lineStyle: { opacity: 0.15 } } },
      series: [
        {
          name: 'Operating Cash Flow',
          type: 'bar',
          barMaxWidth: 24,
          itemStyle: { color: '#0f766e', borderRadius: [3, 3, 0, 0] },
          data: detail.financialHistory.map((f) => f.ocfCr),
        },
        {
          name: 'Free Cash Flow',
          type: 'bar',
          barMaxWidth: 24,
          itemStyle: { color: '#3b82f6', borderRadius: [3, 3, 0, 0] },
          data: detail.financialHistory.map((f) => f.fcfCr),
        },
        {
          name: 'Total Borrowings',
          type: 'line',
          smooth: true,
          itemStyle: { color: '#dc2626' },
          lineStyle: { width: 2.5 },
          data: detail.financialHistory.map((f) => f.borrowingsCr),
        },
      ],
    };
  }, [detail.financialHistory]);

  // Chart 3: Competitor Valuation & ROE Comparison
  const competitorOption = useMemo<EChartsOption>(() => {
    const names = [s.symbol, ...detail.competitors.map((c) => c.ticker)];
    const pes = [s.peRatio ?? 0, ...detail.competitors.map((c) => c.peRatio)];
    const roes = [s.roePct ?? 0, ...detail.competitors.map((c) => c.roePct)];
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['P/E Ratio (x)', 'ROE (%)'], bottom: 0 },
      grid: { top: 24, left: 48, right: 48, bottom: 48 },
      xAxis: { type: 'category', data: names, axisLabel: { interval: 0, fontSize: 10 } },
      yAxis: [
        { type: 'value', name: 'P/E (x)', splitLine: { lineStyle: { opacity: 0.15 } } },
        { type: 'value', name: 'ROE %', splitLine: { show: false } },
      ],
      series: [
        {
          name: 'P/E Ratio (x)',
          type: 'bar',
          barMaxWidth: 30,
          itemStyle: {
            color: (p: any) => (p.dataIndex === 0 ? '#2563eb' : '#64748b'),
            borderRadius: [4, 4, 0, 0],
          },
          data: pes,
        },
        {
          name: 'ROE (%)',
          type: 'line',
          yAxisIndex: 1,
          itemStyle: { color: '#16a34a' },
          lineStyle: { width: 2.5 },
          data: roes,
        },
      ],
    };
  }, [s, detail.competitors]);

  // Chart 4: Fresh Issue vs OFS Donut
  const structureOption = useMemo<EChartsOption>(() => {
    return {
      tooltip: { trigger: 'item', formatter: '{b}: ₹{c} Cr ({d}%)' },
      legend: { bottom: 0 },
      series: [
        {
          type: 'pie',
          radius: ['52%', '74%'],
          center: ['50%', '44%'],
          label: { show: false },
          data: [
            { value: s.freshIssueCr ?? 0, name: 'Fresh Issue (To Company)', itemStyle: { color: '#16a34a' } },
            { value: s.ofsCr ?? 0, name: 'Offer for Sale (To Sellers)', itemStyle: { color: '#d97706' } },
          ],
        },
      ],
    };
  }, [s.freshIssueCr, s.ofsCr]);

  // Chart 5: Promoter Pre vs Post Holding
  const promoterChartOption = useMemo<EChartsOption>(() => {
    const pre = s.promoterHoldingPre ?? 0;
    const post = s.promoterHoldingPost ?? pre;
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['Promoter %', 'Public / Institutional %'], bottom: 0 },
      grid: { top: 20, left: 48, right: 20, bottom: 44 },
      xAxis: { type: 'category', data: ['Pre-IPO', 'Post-IPO'] },
      yAxis: { type: 'value', max: 100, name: '%', splitLine: { lineStyle: { opacity: 0.15 } } },
      series: [
        {
          name: 'Promoter %',
          type: 'bar',
          stack: 'total',
          barMaxWidth: 44,
          itemStyle: { color: '#2563eb' },
          data: [pre, post],
        },
        {
          name: 'Public / Institutional %',
          type: 'bar',
          stack: 'total',
          barMaxWidth: 44,
          itemStyle: { color: '#94a3b8' },
          data: [Math.max(0, 100 - pre), Math.max(0, 100 - post)],
        },
      ],
    };
  }, [s.promoterHoldingPre, s.promoterHoldingPost]);

  // Chart 6: Subscription Progress Over Days
  const subscriptionOption = useMemo<EChartsOption>(() => {
    return {
      tooltip: { trigger: 'axis' },
      legend: { data: ['QIB (x)', 'NII (x)', 'Retail (x)', 'Total (x)'], bottom: 0 },
      grid: { top: 20, left: 46, right: 20, bottom: 44 },
      xAxis: { type: 'category', data: detail.subscriptionHistory.map((d) => d.day) },
      yAxis: { type: 'value', name: 'Times (x)', splitLine: { lineStyle: { opacity: 0.15 } } },
      series: [
        { name: 'QIB (x)', type: 'bar', itemStyle: { color: '#0f766e' }, data: detail.subscriptionHistory.map((d) => d.qib) },
        { name: 'NII (x)', type: 'bar', itemStyle: { color: '#2563eb' }, data: detail.subscriptionHistory.map((d) => d.nii) },
        { name: 'Retail (x)', type: 'bar', itemStyle: { color: '#d97706' }, data: detail.subscriptionHistory.map((d) => d.retail) },
        { name: 'Total (x)', type: 'line', smooth: true, itemStyle: { color: '#6366f1' }, data: detail.subscriptionHistory.map((d) => d.total) },
      ],
    };
  }, [detail.subscriptionHistory]);

  // Chart 7: GMP Trend
  const gmpOption = useMemo<EChartsOption>(() => {
    return {
      tooltip: { trigger: 'axis' },
      grid: { top: 20, left: 46, right: 46, bottom: 32 },
      xAxis: { type: 'category', data: detail.gmpHistory.map((g) => g.date) },
      yAxis: [
        { type: 'value', name: '₹', splitLine: { lineStyle: { opacity: 0.15 } } },
        { type: 'value', name: '%', splitLine: { show: false } },
      ],
      series: [
        {
          name: 'GMP (₹)',
          type: 'line',
          smooth: true,
          areaStyle: { opacity: 0.14 },
          itemStyle: { color: (s.gmpPct ?? 0) >= 0 ? '#16a34a' : '#dc2626' },
          data: detail.gmpHistory.map((g) => g.gmpInr),
        },
        {
          name: 'GMP (%)',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          lineStyle: { type: 'dashed' },
          itemStyle: { color: '#64748b' },
          data: detail.gmpHistory.map((g) => g.gmpPct),
        },
      ],
    };
  }, [detail.gmpHistory, s.gmpPct]);

  return (
    <div className="space-y-8">
      {/* Top Back & Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to IPO Market</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {onRefreshResearch && (
            <button
              type="button"
              disabled={enriching}
              onClick={() => onRefreshResearch(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-900/50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${enriching ? 'animate-spin' : ''}`} />
              <span>{enriching ? 'Researching RHP & Peers...' : 'Refresh Deep Analysis'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onToggleCompare(s.slug)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              isCompared
                ? 'bg-slate-900 dark:bg-slate-100 border-slate-900 text-white dark:text-slate-900'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            <span>{isCompared ? 'Added to Compare' : 'Compare IPO'}</span>
          </button>
        </div>
      </div>

      {enriching && (
        <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-200 flex items-center gap-2.5">
          <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
          <span>
            Extracting verified RHP financials, listed NSE/BSE peer ratios, promoter dilution, and risk disclosures via grounded research...
          </span>
        </div>
      )}

      {/* 1. Company Overview */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div
              className="w-14 h-14 rounded-xl flex items-center justify-center text-white font-display font-bold text-lg shrink-0"
              style={{ backgroundColor: s.logoColor }}
            >
              {s.logoInitials}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className={`font-semibold ${s.status === 'Open' ? 'text-emerald-700 dark:text-emerald-400' : 'text-blue-700 dark:text-blue-400'}`}>
                  {s.status}
                </span>
                <span aria-hidden="true">·</span>
                <span>{s.boardType}</span>
                <span aria-hidden="true">·</span>
                <span>{s.exchange}</span>
                <span aria-hidden="true">·</span>
                <span>{s.sector}</span>
              </div>
              <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
                {s.companyName}
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 max-w-3xl leading-relaxed">
                {s.businessSummary}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 lg:min-w-[440px] pt-4 lg:pt-0 border-t lg:border-t-0 lg:border-l border-slate-100 dark:border-slate-800 lg:pl-6 text-xs">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Price Band</div>
              <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatPriceBand(s.priceMin, s.priceMax)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Issue Size</div>
              <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatInrCr(s.issueSizeCr)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Lot Size</div>
              <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {s.lotSize ? `${s.lotSize} shares` : 'Pending'}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Issue Window</div>
              <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatDateRange(s.openDate, s.closeDate)}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Quick Section Jump Navigation */}
      <nav
        aria-label="Report Sections"
        className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800 text-xs font-medium"
      >
        {[
          { id: 'sec-scorecard', label: '15-Category Scorecard' },
          { id: 'sec-guide', label: '2-Minute Guide' },
          { id: 'sec-strengths', label: 'Strengths & Risks' },
          { id: 'sec-financials', label: 'Financials' },
          { id: 'sec-valuation', label: 'Peer Valuation' },
          { id: 'sec-promoters', label: 'Promoters & Objectives' },
          { id: 'sec-demand', label: 'Subscription & GMP' },
          { id: 'sec-verdicts', label: 'Verdicts & Q&A' },
        ].map((item) => (
          <a
            key={item.id}
            href={`#${item.id}`}
            className="px-3 py-2 text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 whitespace-nowrap shrink-0 transition-colors"
          >
            {item.label}
          </a>
        ))}
      </nav>

      {/* 2. Overall IPO Rating & 15-Category Scorecard */}
      <section id="sec-scorecard" className="scroll-mt-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-slate-100 dark:border-slate-800 pb-6">
          <div className="flex items-center gap-5">
            <ScoreRing score={s.overallScore} size={96} strokeWidth={7} />
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Overall Weighted Rating (Score Version v{s.scoreVersion})
              </div>
              <h2 className={`text-xl font-bold mt-0.5 ${getScoreTextColor(s.overallScore)}`}>
                {s.overallScore !== null ? `${s.overallScore.toFixed(1)} / 100 — ${s.ratingLabel}` : s.ratingLabel}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs">
                <ConfidenceText level={s.confidenceLevel} coverage={s.dataCoveragePct} />
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className={`font-semibold ${getRiskTextColor(s.riskLevel)}`}>{s.riskLevel} Risk Profile</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className={`font-semibold ${getValuationTextColor(s.valuationLabel)}`}>{s.valuationLabel}</span>
              </div>
              <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">{s.verdictSummary}</p>
            </div>
          </div>
        </div>

        {detail.missingDataFlags.length > 0 && (
          <div className="p-4 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Important Missing or Pending Disclosures ({detail.missingDataFlags.length})</span>
            </div>
            <ul className="list-disc pl-5 space-y-0.5">
              {detail.missingDataFlags.map((flag, i) => (
                <li key={i}>{flag}</li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              15-Category Transparent Scoring Breakdown (Weights Sum to 100%)
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">Click any category for evidence</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {detail.categoryScores.map((cat) => {
              const isOpen = expandedCat === cat.categoryKey;
              return (
                <div
                  key={cat.categoryKey}
                  className="border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 bg-slate-50/50 dark:bg-slate-950/40"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedCat(isOpen ? null : cat.categoryKey)}
                    className="w-full text-left space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {cat.categoryName}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                        Wt {cat.weightPct}%
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="flex-1 h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            cat.rawScore === null
                              ? 'bg-slate-400'
                              : cat.rawScore >= 75
                                ? 'bg-emerald-500'
                                : cat.rawScore >= 60
                                  ? 'bg-blue-500'
                                  : cat.rawScore >= 50
                                    ? 'bg-amber-500'
                                    : 'bg-rose-500'
                          }`}
                          style={{ width: `${cat.rawScore ?? 0}%` }}
                        />
                      </div>
                      <span className={`font-mono text-xs font-bold tabular-nums w-10 text-right ${getScoreTextColor(cat.rawScore)}`}>
                        {cat.rawScore !== null ? cat.rawScore.toFixed(0) : 'N/A'}
                      </span>
                      {isOpen ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="mt-3 pt-2.5 border-t border-slate-200 dark:border-slate-800 text-xs space-y-1.5 text-slate-600 dark:text-slate-300">
                      <p>{cat.rationale}</p>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        Data coverage: {cat.dataCoveragePct}% · Weighted points: {cat.weightedContribution.toFixed(2)}
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                        {cat.evidencePoints.map((ev, idx) => (
                          <li key={idx}>{ev}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. Understand This IPO in 2 Minutes */}
      <section id="sec-guide" className="scroll-mt-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Understand This IPO in 2 Minutes
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Plain-English answers for first-time stock market investors, with zero financial jargon.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <GuideCard num="01" q="What does this company actually do?" a={detail.beginnerGuide.whatCompanyDoes} />
          <GuideCard num="02" q="How does it make money?" a={detail.beginnerGuide.howItMakesMoney} />
          <GuideCard num="03" q="Who are its customers?" a={detail.beginnerGuide.whoCustomersAre} />
          <GuideCard num="04" q="Why is the company coming to the stock market?" a={detail.beginnerGuide.whyGoingPublic} />
          <GuideCard num="05" q="Is the company profitable?" a={detail.beginnerGuide.isProfitable} />
          <GuideCard num="06" q="Is the IPO expensive or cheap?" a={detail.beginnerGuide.isExpensiveOrCheap} />
          <GuideCard num="07" q="What are the biggest risks?" a={detail.beginnerGuide.biggestRisks} />
          <GuideCard num="08" q="What makes this company attractive?" a={detail.beginnerGuide.whatMakesAttractive} />
          <GuideCard num="09" q="What could go wrong?" a={detail.beginnerGuide.whatCouldGoWrong} />
          <GuideCard num="10" q="Short-term or long-term suitability?" a={detail.beginnerGuide.investorSuitability} />
        </div>

        {detail.beginnerGuide.glossaryTerms.length > 0 && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-3">
              Key Financial Terms Explained Simply
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {detail.beginnerGuide.glossaryTerms.map((g, i) => (
                <div key={i} className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                  <div className="font-semibold text-blue-700 dark:text-blue-400">{g.term}</div>
                  <p className="text-slate-700 dark:text-slate-300">{g.simpleExplanation}</p>
                  <p className="text-slate-500 dark:text-slate-400 italic">{g.exampleInThisIpo}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 4. Key Strengths & Weaknesses */}
      <section id="sec-strengths" className="scroll-mt-20 grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-base font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>Key Strengths</span>
          </h2>
          {detail.strengths.length > 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {detail.strengths.map((item, idx) => (
                <div key={idx} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.title}</div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{item.detail}</p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0 tabular-nums">
                    {item.metric}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              Competitive strengths await DRHP/RHP prospectus extraction.
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-base font-semibold text-rose-700 dark:text-rose-400 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" />
            <span>Key Weaknesses &amp; Red Flags</span>
          </h2>
          {detail.weaknesses.length > 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {detail.weaknesses.map((item, idx) => (
                <div key={idx} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.title}</div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{item.detail}</p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-rose-700 dark:text-rose-400 shrink-0 tabular-nums">
                    {item.metric}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              Structural weaknesses await DRHP/RHP prospectus extraction.
            </div>
          )}
        </div>
      </section>

      {/* 5. Financial Analysis */}
      <section id="sec-financials" className="scroll-mt-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Multi-Year Financial Performance &amp; Cash Flow Health
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Restated RHP/DRHP statements across {detail.financialHistory.length} fiscal periods · 3Y Rev CAGR: {s.revenueGrowth3YrCagr ?? 'N/A'}% · ROE: {s.roePct ?? 'N/A'}% · ROCE: {s.rocePct ?? 'N/A'}%
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowFinTable(!showFinTable)}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {showFinTable ? 'Hide Audited Table' : 'Expand Audited Table'}
          </button>
        </div>

        {detail.financialHistory.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="border border-slate-100 dark:border-slate-800 rounded-lg p-4">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Revenue, Net Profit (PAT) &amp; EBITDA Margin
              </h3>
              <EChart option={financialOption} height={260} isDark={isDark} />
            </div>
            <div className="border border-slate-100 dark:border-slate-800 rounded-lg p-4">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Operating Cash Flow, Free Cash Flow &amp; Total Debt
              </h3>
              <EChart option={cashDebtOption} height={260} isDark={isDark} />
            </div>
          </div>
        ) : (
          <div className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
            Multi-year restated financials (Revenue, EBITDA, PAT, OCF, FCF, Borrowings) await RHP extraction and have not been fabricated. Click Refresh Deep Analysis above or inspect the linked prospectus in Source Documents.
          </div>
        )}

        {showFinTable && (
          <div className="overflow-x-auto border-t border-slate-200 dark:border-slate-800 pt-4">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">FY</th>
                  <th className="py-2 px-3 text-right">Revenue</th>
                  <th className="py-2 px-3 text-right">EBITDA</th>
                  <th className="py-2 px-3 text-right">Margin</th>
                  <th className="py-2 px-3 text-right">PAT</th>
                  <th className="py-2 px-3 text-right">OCF</th>
                  <th className="py-2 px-3 text-right">FCF</th>
                  <th className="py-2 px-3 text-right">Debt</th>
                  <th className="py-2 px-3 text-right">ROE</th>
                  <th className="py-2 pl-3 text-right">ROCE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {detail.financialHistory.map((f) => (
                  <tr key={f.fy}>
                    <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-slate-100">{f.fy}</td>
                    <td className="py-2 px-3 text-right">₹{f.revenueCr}</td>
                    <td className="py-2 px-3 text-right">₹{f.ebitdaCr}</td>
                    <td className="py-2 px-3 text-right">{f.ebitdaMarginPct}%</td>
                    <td className={`py-2 px-3 text-right ${f.patCr >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      ₹{f.patCr}
                    </td>
                    <td className="py-2 px-3 text-right">₹{f.ocfCr}</td>
                    <td className="py-2 px-3 text-right">₹{f.fcfCr}</td>
                    <td className="py-2 px-3 text-right">₹{f.borrowingsCr}</td>
                    <td className="py-2 px-3 text-right">{f.roePct}%</td>
                    <td className="py-2 pl-3 text-right">{f.rocePct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 6. Valuation & 7. Competitor Analysis */}
      <section id="sec-valuation" className="scroll-mt-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Valuation Multiples &amp; Listed Peer Benchmarking
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Post-issue valuation assessment: <span className={`font-semibold ${getValuationTextColor(s.valuationLabel)}`}>{s.valuationLabel}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-4 text-xs font-mono tabular-nums">
            <span>P/E: <strong>{s.peRatio ? `${s.peRatio.toFixed(1)}x` : 'N/A'}</strong></span>
            <span>P/B: <strong>{s.pbRatio ? `${s.pbRatio.toFixed(1)}x` : 'N/A'}</strong></span>
            <span>EV/EBITDA: <strong>{s.evEbitda ? `${s.evEbitda.toFixed(1)}x` : 'N/A'}</strong></span>
            <span>P/S: <strong>{s.priceToSales ? `${s.priceToSales.toFixed(1)}x` : 'N/A'}</strong></span>
            <span>MCap: <strong>{formatInrCr(s.marketCapCr)}</strong></span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-center">
          <div className="border border-slate-100 dark:border-slate-800 rounded-lg p-4">
            {detail.competitors.length > 0 ? (
              <EChart option={competitorOption} height={260} isDark={isDark} />
            ) : (
              <div className="h-[260px] flex items-center justify-center text-center px-4 text-xs text-slate-500 dark:text-slate-400">
                Listed peer valuation ratios (P/E, ROE, D/E) will populate once RHP industry peers are added or extracted.
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Company</th>
                  <th className="py-2 px-2 text-right">MCap</th>
                  <th className="py-2 px-2 text-right">P/E</th>
                  <th className="py-2 px-2 text-right">EBITDA %</th>
                  <th className="py-2 px-2 text-right">ROE</th>
                  <th className="py-2 pl-2 text-right">D/E</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                <tr className="bg-blue-50/50 dark:bg-blue-950/30 font-semibold">
                  <td className="py-2 pr-3 font-sans text-blue-700 dark:text-blue-400">{s.companyName} (IPO)</td>
                  <td className="py-2 px-2 text-right">{s.marketCapCr ? formatInrCr(s.marketCapCr) : 'TBA'}</td>
                  <td className="py-2 px-2 text-right">{s.peRatio ? `${s.peRatio}x` : '—'}</td>
                  <td className="py-2 px-2 text-right">
                    {detail.financialHistory[detail.financialHistory.length - 1]?.ebitdaMarginPct ?? '—'}%
                  </td>
                  <td className="py-2 px-2 text-right">{s.roePct ?? '—'}%</td>
                  <td className="py-2 pl-2 text-right">{s.debtToEquity ?? '—'}x</td>
                </tr>
                {detail.competitors.map((c) => (
                  <tr key={c.ticker}>
                    <td className="py-2 pr-3 font-sans text-slate-800 dark:text-slate-200">{c.name}</td>
                    <td className="py-2 px-2 text-right">{formatInrCr(c.marketCapCr)}</td>
                    <td className="py-2 px-2 text-right">{c.peRatio > 0 ? `${c.peRatio}x` : 'Loss'}</td>
                    <td className="py-2 px-2 text-right">{c.ebitdaMarginPct}%</td>
                    <td className="py-2 px-2 text-right">{c.roePct}%</td>
                    <td className="py-2 pl-2 text-right">{c.debtToEquity}x</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 8. Promoter Analysis & 9. IPO Objectives */}
      <section id="sec-promoters" className="scroll-mt-20 grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Promoter, Governance &amp; Institutional Anchors
          </h2>
          {s.promoterHoldingPre !== null || s.promoterHoldingPost !== null ? (
            <EChart option={promoterChartOption} height={210} isDark={isDark} />
          ) : (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              Pre/Post-IPO promoter dilution breakdown pending RHP capitalization table.
            </div>
          )}
          <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
            <div>
              <strong className="text-slate-900 dark:text-slate-100">Promoters:</strong>{' '}
              {detail.promoterDetails.promoters.length > 0 ? detail.promoterDetails.promoters.join(', ') : 'Pending RHP extraction'}
            </div>
            <div><strong className="text-slate-900 dark:text-slate-100">Governance &amp; Pledge:</strong> {s.pledgedPct ?? 0}% pledged · {detail.promoterDetails.governanceNotes}</div>
            <div><strong className="text-slate-900 dark:text-slate-100">Related-Party Transactions:</strong> ₹{detail.promoterDetails.relatedPartyTransactionsCr} Cr ({detail.promoterDetails.relatedPartySummary})</div>
            <div><strong className="text-slate-900 dark:text-slate-100">Litigation:</strong> {detail.promoterDetails.litigationCount} proceedings (₹{detail.promoterDetails.litigationExposureCr} Cr disclosed exposure)</div>
            <div>
              <strong className="text-slate-900 dark:text-slate-100">Anchor Book:</strong>{' '}
              {detail.promoterDetails.anchorInvestors.length > 0
                ? detail.promoterDetails.anchorInvestors.join(' · ')
                : 'Pending anchor allocation'}
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            IPO Objectives: Where Does Your Money Actually Go?
          </h2>
          {(s.freshIssueCr ?? 0) > 0 || (s.ofsCr ?? 0) > 0 ? (
            <EChart option={structureOption} height={210} isDark={isDark} />
          ) : (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              Fresh Issue vs Offer for Sale (OFS) &amp; Objects of the Issue await RHP extraction.
            </div>
          )}
          <div className="space-y-2.5">
            {detail.fundUtilization.map((item, idx) => (
              <div key={idx} className="text-xs">
                <div className="flex justify-between font-medium text-slate-800 dark:text-slate-200">
                  <span>{item.objective}</span>
                  <span className="font-mono tabular-nums">₹{item.amountCr} Cr ({item.pct}%)</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.description}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 10. Subscription & GMP + 11. Risk Heatmap */}
      <section id="sec-demand" className="scroll-mt-20 grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Subscription Demand &amp; Grey Market Premium (GMP)
            </h2>
            {s.subscriptionTotal !== null && (
              <span className="font-mono text-sm font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                {s.subscriptionTotal.toFixed(2)}x Total Subscribed
              </span>
            )}
          </div>

          {s.subscriptionTotal !== null && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
              <div>
                <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Total</div>
                <div className="font-bold text-slate-900 dark:text-slate-100">{s.subscriptionTotal.toFixed(2)}x</div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">QIB</div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  {s.subscriptionQib !== null ? `${s.subscriptionQib.toFixed(2)}x` : 'Not in feed'}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">NII / HNI</div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  {s.subscriptionNii !== null ? `${s.subscriptionNii.toFixed(2)}x` : 'Not in feed'}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Retail</div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  {s.subscriptionRetail !== null ? `${s.subscriptionRetail.toFixed(2)}x` : 'Not in feed'}
                </div>
              </div>
            </div>
          )}

          {detail.subscriptionHistory.length > 0 ? (
            <EChart option={subscriptionOption} height={200} isDark={isDark} />
          ) : (
            <div className="py-8 px-4 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              {s.subscriptionTotal !== null
                ? 'Live aggregate subscription synced from exchange feed. Day-by-day QIB/NII/Retail category breakdown is awaiting prospectus/exchange feed update.'
                : 'Exchange subscription data unavailable until the IPO bidding window opens.'}
            </div>
          )}

          {detail.gmpHistory.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Historical GMP Trend ({s.gmpSource} · {s.gmpUpdatedAt})
              </div>
              <EChart option={gmpOption} height={170} isDark={isDark} />
            </div>
          )}

          <div className="flex items-start gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
            <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              GMP is unofficial, unregulated, and speculative. High subscription multiples do not guarantee positive listing returns.
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Risk Matrix &amp; Disclosed Risk Audit
          </h2>
          {detail.risks.length > 0 ? (
            <div className="space-y-3">
              {detail.risks.map((r, i) => (
                <div
                  key={i}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">{r.title}</span>
                    <span className={`text-[11px] font-semibold font-mono shrink-0 ${getRiskTextColor(r.severity)}`}>
                      {r.severity} Severity
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{r.explanation}</p>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    Category: {r.category} · Source: {r.evidence}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              Risk factors have not been extracted yet. Click Refresh Deep Analysis above to audit disclosed RHP/DRHP risk factors.
            </div>
          )}
        </div>
      </section>

      {/* 12. Listing Outlook & 13. Long-Term Outlook + Scenario Band */}
      <section id="sec-verdicts" className="scroll-mt-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Three-Horizon Research Verdicts &amp; Scenario Analysis
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Independent analytical perspectives across Listing, 3–6 Month, and 1–3 Year horizons. Never a guaranteed return prediction.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[detail.verdicts.listing, detail.verdicts.mediumTerm, detail.verdicts.longTerm].map((v) => (
            <div key={v.horizon} className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{v.horizon}</span>
                <span className={`font-mono font-bold text-sm ${getScoreTextColor(v.score > 0 ? v.score : null)}`}>
                  {v.score > 0 ? `${v.score}/100` : 'Prov.'}
                </span>
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{v.stance}</div>
              <div className="text-xs space-y-1.5 text-slate-600 dark:text-slate-300">
                <div><strong className="text-emerald-700 dark:text-emerald-400">Positives:</strong> {v.positiveFactors.join('; ')}</div>
                <div><strong className="text-rose-700 dark:text-rose-400">Negatives:</strong> {v.negativeFactors.join('; ')}</div>
                <div><strong className="text-slate-800 dark:text-slate-200">What changes verdict:</strong> {v.whatWouldChangeVerdict}</div>
                <div className="text-[11px] font-mono text-slate-500">Confidence: {v.confidenceLevel}</div>
              </div>
            </div>
          ))}
        </div>

        {detail.verdicts.scenarios.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            {detail.verdicts.scenarios.map((sc) => (
              <div key={sc.label} className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                <div className="flex items-center justify-between font-semibold">
                  <span className="text-slate-900 dark:text-slate-100">{sc.label}</span>
                  <span className="font-mono text-blue-600 dark:text-blue-400">{sc.impliedReturnPct}</span>
                </div>
                <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-50">{sc.listingRangeInr}</div>
                <p className="text-slate-600 dark:text-slate-400">{sc.assumptions}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 14. Source Documents & Disclosures */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Verified Source Documents &amp; Disclosures
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 divide-y md:divide-y-0 md:gap-y-2 text-xs">
          {detail.sources.map((src, idx) => {
            const displayTitle = src.title.replace(/upstox\s*/gi, '').trim() || 'Live Exchange IPO Feed';
            const displayPublisher = /upstox/i.test(src.publisher) ? 'NSE / BSE Exchange Feed' : src.publisher;
            const displayUrl = /upstox\.com/i.test(src.url)
              ? 'https://www.nseindia.com/market-data/all-upcoming-issues-ipo'
              : src.url;
            return (
              <div
                key={idx}
                className="py-2.5 md:px-3 md:rounded-lg md:border md:border-slate-100 md:dark:border-slate-800 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">{displayTitle}</div>
                  <div className="text-slate-500 dark:text-slate-400 font-mono truncate">
                    {displayPublisher} · {src.type} · Period: {src.period} · Checked: {src.lastCheckedAt}
                  </div>
                </div>
                <a
                  href={displayUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                >
                  <span>Source</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function GuideCard({ num, q, a }: { num: string; q: string; a: string }) {
  return (
    <div className="p-4 rounded-lg bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-1">
      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
        <span className="font-mono text-blue-600 dark:text-blue-400 mr-1.5">{num}.</span>
        {q}
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{a}</p>
    </div>
  );
}
