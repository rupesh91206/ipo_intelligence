import { useMemo, useState } from 'react';
import { GitCompare, RotateCcw, Search } from 'lucide-react';
import type { IpoSummary } from '../types/ipo.ts';
import {
  formatDateRange,
  formatInrCr,
  formatPriceBand,
  getRiskTextColor,
  getScoreTextColor,
  getValuationTextColor,
} from './ScoreIndicators.tsx';

interface ScreenerViewProps {
  ipos: IpoSummary[];
  compareSlugs: string[];
  onOpenIpo: (slug: string) => void;
  onToggleCompare: (slug: string) => void;
}

type SortKey =
  | 'score_desc'
  | 'risk_asc'
  | 'growth_desc'
  | 'valuation_best'
  | 'subscription_desc'
  | 'long_term_desc';

export default function ScreenerView({
  ipos,
  compareSlugs,
  onOpenIpo,
  onToggleCompare,
}: ScreenerViewProps) {
  const [search, setSearch] = useState('');
  const [boardFilter, setBoardFilter] = useState<'All' | 'Mainboard' | 'SME'>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Upcoming' | 'Open'>('All');
  const [sectorFilter, setSectorFilter] = useState('All');
  const [riskFilter, setRiskFilter] = useState('All');
  const [valuationFilter, setValuationFilter] = useState('All');
  const [profitabilityFilter, setProfitabilityFilter] = useState<'All' | 'Profitable' | 'Loss-Making'>('All');
  const [minScore, setMinScore] = useState(0);
  const [sortBy, setSortBy] = useState<SortKey>('score_desc');

  const scopedIpos = useMemo(
    () => ipos.filter((i) => i.status === 'Open' || (i.status === 'Upcoming' && Boolean(i.openDate))),
    [ipos],
  );

  const sectors = useMemo(() => ['All', ...Array.from(new Set(scopedIpos.map((i) => i.sector)))], [scopedIpos]);

  const hasActiveFilters =
    search.trim() !== '' ||
    boardFilter !== 'All' ||
    statusFilter !== 'All' ||
    sectorFilter !== 'All' ||
    riskFilter !== 'All' ||
    valuationFilter !== 'All' ||
    profitabilityFilter !== 'All' ||
    minScore > 0;

  function resetFilters() {
    setSearch('');
    setBoardFilter('All');
    setStatusFilter('All');
    setSectorFilter('All');
    setRiskFilter('All');
    setValuationFilter('All');
    setProfitabilityFilter('All');
    setMinScore(0);
    setSortBy('score_desc');
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = scopedIpos.filter((i) => {
      if (q && !i.companyName.toLowerCase().includes(q) && !i.symbol.toLowerCase().includes(q) && !i.sector.toLowerCase().includes(q)) {
        return false;
      }
      if (boardFilter !== 'All' && i.boardType !== boardFilter) return false;
      if (statusFilter !== 'All' && i.status !== statusFilter) return false;
      if (sectorFilter !== 'All' && i.sector !== sectorFilter) return false;
      if (riskFilter !== 'All' && i.riskLevel !== riskFilter) return false;
      if (valuationFilter !== 'All' && i.valuationLabel !== valuationFilter) return false;
      if (profitabilityFilter === 'Profitable' && !i.isProfitable) return false;
      if (profitabilityFilter === 'Loss-Making' && i.isProfitable) return false;
      if (minScore > 0 && (i.overallScore ?? 0) < minScore) return false;
      return true;
    });

    const riskRank = { Low: 1, Medium: 2, High: 3, Critical: 4 };
    const valRank: Record<string, number> = {
      Undervalued: 1,
      'Fairly Valued': 2,
      'Pending Price Band': 3,
      'Expensively Valued': 4,
      'Extremely Overvalued': 5,
    };

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'score_desc':
          return (b.overallScore ?? -1) - (a.overallScore ?? -1);
        case 'risk_asc':
          return riskRank[a.riskLevel] - riskRank[b.riskLevel];
        case 'growth_desc':
          return (b.revenueGrowth3YrCagr ?? -99) - (a.revenueGrowth3YrCagr ?? -99);
        case 'valuation_best':
          return (valRank[a.valuationLabel] ?? 9) - (valRank[b.valuationLabel] ?? 9);
        case 'subscription_desc':
          return (b.subscriptionTotal ?? -1) - (a.subscriptionTotal ?? -1);
        case 'long_term_desc':
          return (b.rocePct ?? -99) - (a.rocePct ?? -99);
      }
    });
  }, [scopedIpos, search, boardFilter, statusFilter, sectorFilter, riskFilter, valuationFilter, profitabilityFilter, minScore, sortBy]);

  const selectCls =
    'h-9 px-3 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100';

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            IPO Discovery &amp; Multi-Factor Screener
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
            Filter currently open and scheduled upcoming Mainboard &amp; SME issues by deterministic score, valuation tier, risk profile, subscription depth, and profitability.
          </p>
        </div>

        <div className="flex items-center gap-3 self-start md:self-auto">
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
            Showing {filtered.length} of {scopedIpos.length} active IPOs
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Unified Filter Controls */}
      <section aria-label="Screener Filters" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, NSE/BSE symbol, or sector..."
              className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Filter by status"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-700"
            >
              {(
                [
                  { key: 'All', label: 'All Active' },
                  { key: 'Open', label: 'Open' },
                  { key: 'Upcoming', label: 'Upcoming' },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setStatusFilter(item.key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === item.key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div
              role="group"
              aria-label="Filter by board"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-700"
            >
              {(['All', 'Mainboard', 'SME'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setBoardFilter(item)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    boardFilter === item
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {item === 'All' ? 'All Boards' : item}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <select aria-label="Filter by sector" value={sectorFilter} onChange={(e) => setSectorFilter(e.target.value)} className={selectCls}>
            {sectors.map((s) => (
              <option key={s} value={s}>
                {s === 'All' ? 'All Sectors' : s}
              </option>
            ))}
          </select>

          <select aria-label="Filter by risk level" value={riskFilter} onChange={(e) => setRiskFilter(e.target.value)} className={selectCls}>
            <option value="All">All Risk Levels</option>
            <option value="Low">Low Risk</option>
            <option value="Medium">Medium Risk</option>
            <option value="High">High Risk</option>
            <option value="Critical">Critical Risk</option>
          </select>

          <select aria-label="Filter by valuation" value={valuationFilter} onChange={(e) => setValuationFilter(e.target.value)} className={selectCls}>
            <option value="All">All Valuations</option>
            <option value="Undervalued">Undervalued</option>
            <option value="Fairly Valued">Fairly Valued</option>
            <option value="Expensively Valued">Expensively Valued</option>
            <option value="Extremely Overvalued">Extremely Overvalued</option>
          </select>

          <select
            aria-label="Filter by profitability"
            value={profitabilityFilter}
            onChange={(e) => setProfitabilityFilter(e.target.value as any)}
            className={selectCls}
          >
            <option value="All">All Profitability</option>
            <option value="Profitable">Profitable Only</option>
            <option value="Loss-Making">Loss-Making</option>
          </select>

          <select aria-label="Minimum IPO score" value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} className={selectCls}>
            <option value={0}>Any Score</option>
            <option value={70}>Score 70+ (Good)</option>
            <option value={80}>Score 80+ (Strong)</option>
          </select>

          <select aria-label="Sort IPO results" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortKey)} className={selectCls}>
            <option value="score_desc">Sort: Highest Score</option>
            <option value="risk_asc">Sort: Lowest Risk</option>
            <option value="growth_desc">Sort: Highest Rev Growth</option>
            <option value="valuation_best">Sort: Best Valuation</option>
            <option value="subscription_desc">Sort: Top Subscription</option>
            <option value="long_term_desc">Sort: Highest ROCE</option>
          </select>
        </div>
      </section>

      {/* Institutional Screener Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <th className="py-3.5 px-4">Company &amp; Issue Window</th>
                <th className="py-3.5 px-3">Status</th>
                <th className="py-3.5 px-3 text-right">Price Band</th>
                <th className="py-3.5 px-3 text-right">Issue Size</th>
                <th className="py-3.5 px-3 text-right">P/E</th>
                <th className="py-3.5 px-3 text-right">ROE</th>
                <th className="py-3.5 px-3 text-right">Sub (x)</th>
                <th className="py-3.5 px-3 text-right">GMP %</th>
                <th className="py-3.5 px-3">Valuation &amp; Risk</th>
                <th className="py-3.5 px-3 text-right">Score</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-14 px-4 text-center space-y-3">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      No open or upcoming IPOs match your current filter criteria.
                    </p>
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset All Filters</span>
                    </button>
                  </td>
                </tr>
              ) : (
                filtered.map((ipo) => {
                  const isCompared = compareSlugs.includes(ipo.slug);
                  return (
                    <tr
                      key={ipo.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4 min-w-[230px]">
                        <button
                          type="button"
                          onClick={() => onOpenIpo(ipo.slug)}
                          className="text-left group block w-full"
                        >
                          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                            {ipo.companyName}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {ipo.symbol} · {ipo.boardType} · {formatDateRange(ipo.openDate, ipo.closeDate)}
                          </div>
                        </button>
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap font-semibold">
                        <span className={ipo.status === 'Open' ? 'text-emerald-700 dark:text-emerald-400' : 'text-blue-700 dark:text-blue-400'}>
                          {ipo.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatPriceBand(ipo.priceMin, ipo.priceMax)}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatInrCr(ipo.issueSizeCr)}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {ipo.peRatio ? `${ipo.peRatio.toFixed(1)}x` : ipo.isProfitable ? 'Pending' : 'Loss'}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {ipo.roePct !== null ? `${ipo.roePct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {ipo.subscriptionTotal !== null ? `${ipo.subscriptionTotal.toFixed(2)}x` : '—'}
                      </td>
                      <td
                        className={`py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          ipo.gmpPct === null
                            ? 'text-slate-400'
                            : ipo.gmpPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {ipo.gmpPct !== null ? `${ipo.gmpPct > 0 ? '+' : ''}${ipo.gmpPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <div className={`font-medium ${getValuationTextColor(ipo.valuationLabel)}`}>
                          {ipo.valuationLabel}
                        </div>
                        <div className={`text-[11px] ${getRiskTextColor(ipo.riskLevel)}`}>
                          {ipo.riskLevel} Risk
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <div className={`font-mono font-bold text-sm tabular-nums ${getScoreTextColor(ipo.overallScore)}`}>
                          {ipo.overallScore !== null ? ipo.overallScore.toFixed(1) : 'Prov.'}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">{ipo.ratingLabel}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onToggleCompare(ipo.slug)}
                            title={isCompared ? 'Remove from Comparison' : 'Add to Comparison'}
                            aria-label={isCompared ? 'Remove from Comparison' : 'Add to Comparison'}
                            className={`p-1.5 rounded-lg border transition-colors ${
                              isCompared
                                ? 'bg-slate-900 dark:bg-slate-100 border-slate-900 text-white dark:text-slate-900'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                            }`}
                          >
                            <GitCompare className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenIpo(ipo.slug)}
                            className="px-3 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors whitespace-nowrap"
                          >
                            View
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
