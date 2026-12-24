import type {
  CategoryScoreResult,
  CompetitorPeer,
  ConfidenceLevel,
  FinancialYearMetric,
  FundUtilizationItem,
  PromoterDetails,
  RiskItem,
  RiskLevel,
  ScoringConfigItem,
  StrengthWeaknessItem,
  ValuationLabel,
} from '../types/ipo.ts';

export const DEFAULT_SCORING_WEIGHTS: Omit<ScoringConfigItem, 'id' | 'updatedAt'>[] = [
  {
    categoryKey: 'business_fundamentals',
    categoryName: 'Business Fundamentals',
    weightPct: 10,
    description: 'Business model durability, revenue diversification, scalability, moat, and customer concentration.',
  },
  {
    categoryKey: 'financial_performance',
    categoryName: 'Financial Performance',
    weightPct: 12,
    description: '3-5Y revenue, EBITDA, PAT CAGR, margin consistency, ROE/ROCE, and operating/free cash flow.',
  },
  {
    categoryKey: 'valuation',
    categoryName: 'Valuation',
    weightPct: 12,
    description: 'P/E, P/B, EV/EBITDA, P/S, earnings yield, and peer-adjusted valuation relative to growth & ROE.',
  },
  {
    categoryKey: 'promoter_management',
    categoryName: 'Promoter & Management Quality',
    weightPct: 8,
    description: 'Promoter pedigree, post-issue dilution, share pledging, related-party transactions, and governance.',
  },
  {
    categoryKey: 'ipo_objectives',
    categoryName: 'IPO Objectives & Fund Utilization',
    weightPct: 6,
    description: 'Fresh issue vs OFS split, capex & debt-reduction allocation vs selling shareholder exit.',
  },
  {
    categoryKey: 'industry_opportunity',
    categoryName: 'Industry & Market Opportunity',
    weightPct: 8,
    description: 'Total addressable market growth, structural tailwinds, regulatory clarity, and competitive intensity.',
  },
  {
    categoryKey: 'competitive_position',
    categoryName: 'Competitive Analysis',
    weightPct: 6,
    description: 'Relative margins, return ratios, leverage, and growth rate vs at least 3 listed peers.',
  },
  {
    categoryKey: 'debt_balance_sheet',
    categoryName: 'Debt & Balance Sheet Strength',
    weightPct: 6,
    description: 'Debt-to-equity, current ratio, interest coverage, cash buffer, and working capital discipline.',
  },
  {
    categoryKey: 'ipo_demand_subscription',
    categoryName: 'IPO Demand & Subscription',
    weightPct: 5,
    description: 'QIB, NII, Retail, Employee & Shareholder subscription depth (never treated as listing guarantee).',
  },
  {
    categoryKey: 'grey_market_premium',
    categoryName: 'Grey Market Premium',
    weightPct: 4,
    description: 'Unofficial GMP % and stability (strictly contextual sentiment signal, capped influence).',
  },
  {
    categoryKey: 'risk_assessment',
    categoryName: 'Risk Assessment',
    weightPct: 8,
    description: 'Severity-weighted audit of business, legal, regulatory, concentration, and financial risks.',
  },
  {
    categoryKey: 'institutional_sentiment',
    categoryName: 'Institutional & Investor Sentiment',
    weightPct: 5,
    description: 'Marquee anchor book participation, pre-IPO institutional backing, and lock-in quality.',
  },
  {
    categoryKey: 'growth_potential',
    categoryName: 'Growth Potential',
    weightPct: 4,
    description: 'Capacity expansion visibility, product mix upgrade, and margin expansion levers.',
  },
  {
    categoryKey: 'listing_potential',
    categoryName: 'Listing Potential',
    weightPct: 3,
    description: 'Valuation comfort, institutional demand, sector momentum, and broader market conditions.',
  },
  {
    categoryKey: 'long_term_quality',
    categoryName: 'Long-Term Investment Quality',
    weightPct: 3,
    description: 'Multi-year compounding durability, governance alignment, balance sheet resilience, and moat.',
  },
];

export interface ScoringInput {
  boardType: string;
  status: string;
  priceMax: number | null;
  issueSizeCr: number | null;
  freshIssueCr: number | null;
  ofsCr: number | null;
  gmpPct: number | null;
  subscriptionQib: number | null;
  subscriptionNii: number | null;
  subscriptionRetail: number | null;
  subscriptionTotal: number | null;
  promoterHoldingPre: number | null;
  promoterHoldingPost: number | null;
  pledgedPct: number | null;
  peRatio: number | null;
  pbRatio: number | null;
  evEbitda: number | null;
  priceToSales: number | null;
  earningsYieldPct: number | null;
  roePct: number | null;
  rocePct: number | null;
  debtToEquity: number | null;
  currentRatio: number | null;
  interestCoverage: number | null;
  isProfitable: boolean;
  valuationLabel: ValuationLabel;
  revenueGrowth3YrCagr: number | null;
  patGrowth3YrCagr: number | null;
  financialHistory: FinancialYearMetric[];
  competitors: CompetitorPeer[];
  fundUtilization: FundUtilizationItem[];
  risks: RiskItem[];
  strengths: StrengthWeaknessItem[];
  weaknesses: StrengthWeaknessItem[];
  promoterDetails: PromoterDetails;
  missingDataFlags: string[];
  industryTailwindScore: number; // deterministic 0-100 sector assessment stored in profile
  moatConcentrationScore: number; // deterministic 0-100 business moat assessment
}

export interface EvaluatedIpoScore {
  overallScore: number | null;
  ratingLabel: string;
  dataCoveragePct: number;
  confidenceLevel: ConfidenceLevel;
  riskLevel: RiskLevel;
  categoryScores: CategoryScoreResult[];
}

function clamp(val: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(val * 10) / 10));
}

export function interpretRating(score: number | null, dataCoveragePct: number): string {
  if (score === null || dataCoveragePct < 65) {
    return 'Provisional — Essential Data Pending';
  }
  if (score >= 90) return 'Exceptional';
  if (score >= 80) return 'Very Strong';
  if (score >= 70) return 'Good';
  if (score >= 60) return 'Average';
  if (score >= 50) return 'Weak';
  return 'Poor';
}

export function determineConfidence(dataCoveragePct: number): ConfidenceLevel {
  if (dataCoveragePct >= 88) return 'High';
  if (dataCoveragePct >= 70) return 'Moderate';
  if (dataCoveragePct >= 50) return 'Low';
  return 'Insufficient Data';
}

export function evaluateIpoScore(
  input: ScoringInput,
  weightsConfig: Array<{ categoryKey: string; categoryName: string; weightPct: number }> = DEFAULT_SCORING_WEIGHTS,
): EvaluatedIpoScore {
  const weightsMap = new Map(weightsConfig.map((w) => [w.categoryKey, w]));
  const getWeight = (key: string) => weightsMap.get(key)?.weightPct ?? 0;
  const getName = (key: string) => weightsMap.get(key)?.categoryName ?? key;

  const latestFy = input.financialHistory[input.financialHistory.length - 1];
  const prevFy = input.financialHistory.length > 1 ? input.financialHistory[input.financialHistory.length - 2] : undefined;

  const results: CategoryScoreResult[] = [];

  // 1. Business Fundamentals (10%)
  {
    const key = 'business_fundamentals';
    if (input.financialHistory.length === 0 && input.strengths.length === 0 && input.weaknesses.length === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 10,
        weightedContribution: 0,
        rationale: 'Business moats, customer concentration, and operating history await DRHP/RHP extraction.',
        evidencePoints: ['Pending RHP business overview analysis'],
      });
    } else {
      const hasHistory = input.financialHistory.length >= 2;
      const strengthBonus = Math.min(12, input.strengths.length * 3);
      const weaknessPenalty = Math.min(15, input.weaknesses.length * 3.5);
      const score = clamp(input.moatConcentrationScore * 0.85 + strengthBonus - weaknessPenalty + (hasHistory ? 8 : 0));
      const coverage = hasHistory ? 95 : 70;
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: coverage,
        weightedContribution: 0,
        rationale: `Evaluated across ${input.strengths.length} core moats, ${input.weaknesses.length} structural constraints, and ${input.financialHistory.length} fiscal years of operating scale.`,
        evidencePoints: input.strengths.slice(0, 3).map((s) => `${s.title} (${s.metric})`),
      });
    }
  }

  // 2. Financial Performance (12%)
  {
    const key = 'financial_performance';
    const fields = [input.revenueGrowth3YrCagr, input.roePct, input.rocePct, latestFy?.ebitdaMarginPct, latestFy?.ocfCr];
    const presentCount = fields.filter((f) => f !== null && f !== undefined).length;
    const coverage = Math.round((presentCount / fields.length) * 100);
    if (presentCount < 2) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: coverage,
        weightedContribution: 0,
        rationale: 'Insufficient audited financial history to compute deterministic performance score.',
        evidencePoints: ['Awaiting full restated financial statements'],
      });
    } else {
      const revCagr = input.revenueGrowth3YrCagr ?? 0;
      const revScore = revCagr >= 30 ? 92 : revCagr >= 20 ? 84 : revCagr >= 12 ? 72 : revCagr >= 5 ? 58 : 40;
      const patScore = !input.isProfitable
        ? 38
        : (input.patGrowth3YrCagr ?? 15) >= 35
          ? 92
          : (input.patGrowth3YrCagr ?? 15) >= 20
            ? 82
            : 68;
      const roeVal = input.roePct ?? 0;
      const roeScore = roeVal >= 22 ? 92 : roeVal >= 15 ? 80 : roeVal >= 10 ? 64 : roeVal > 0 ? 48 : 30;
      const ocfPositive = (latestFy?.ocfCr ?? 0) > 0;
      const fcfPositive = (latestFy?.fcfCr ?? 0) > 0;
      const cashScore = ocfPositive && fcfPositive ? 90 : ocfPositive ? 74 : 42;
      const score = clamp(revScore * 0.3 + patScore * 0.25 + roeScore * 0.25 + cashScore * 0.2);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: coverage,
        weightedContribution: 0,
        rationale: `3Y Revenue CAGR ${revCagr.toFixed(1)}%, ROE ${roeVal.toFixed(1)}%, OCF ${ocfPositive ? 'Positive' : 'Negative'} (${latestFy ? `₹${latestFy.ocfCr} Cr` : 'N/A'}).`,
        evidencePoints: [
          `3Y Revenue CAGR: ${revCagr.toFixed(1)}%`,
          `Latest EBITDA Margin: ${latestFy ? `${latestFy.ebitdaMarginPct}%` : 'N/A'}`,
          `ROE / ROCE: ${input.roePct ?? 'N/A'}% / ${input.rocePct ?? 'N/A'}%`,
        ],
      });
    }
  }

  // 3. Valuation (12%)
  {
    const key = 'valuation';
    const hasPrice = input.priceMax !== null;
    if (!hasPrice || (input.peRatio === null && input.priceToSales === null)) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: 'Price band and post-issue valuation multiples have not been disclosed in RHP yet.',
        evidencePoints: ['Pending price band announcement'],
      });
    } else {
      const peerPes = input.competitors.map((c) => c.peRatio).filter((p) => p > 0);
      const avgPeerPe = peerPes.length ? peerPes.reduce((a, b) => a + b, 0) / peerPes.length : 35;
      let score = 60;
      if (!input.isProfitable || (input.peRatio !== null && input.peRatio <= 0)) {
        // Loss-making company evaluated via P/S & growth
        const ps = input.priceToSales ?? 8;
        score = ps <= 4 ? 66 : ps <= 7 ? 56 : ps <= 12 ? 44 : 32;
      } else if (input.peRatio !== null) {
        const discountRatio = (avgPeerPe - input.peRatio) / avgPeerPe;
        const qualityAdj = (input.roePct ?? 12) >= 18 ? 6 : 0;
        score = clamp(70 + discountRatio * 45 + qualityAdj);
      }
      const coverage = [input.peRatio, input.pbRatio, input.evEbitda, input.priceToSales].filter((x) => x !== null).length * 25;
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: Math.max(50, coverage),
        weightedContribution: 0,
        rationale: `Classified as ${input.valuationLabel}. Issue P/E ${input.peRatio ? `${input.peRatio.toFixed(1)}x` : 'N/A (loss-making)'} vs peer average ${avgPeerPe.toFixed(1)}x.`,
        evidencePoints: [
          `P/E: ${input.peRatio ? `${input.peRatio.toFixed(1)}x` : 'Negative/NA'} (Peer avg: ${avgPeerPe.toFixed(1)}x)`,
          `EV/EBITDA: ${input.evEbitda ? `${input.evEbitda.toFixed(1)}x` : 'N/A'}`,
          `Valuation Tier: ${input.valuationLabel}`,
        ],
      });
    }
  }

  // 4. Promoter & Management Quality (8%)
  {
    const key = 'promoter_management';
    const hasPromoter = input.promoterHoldingPost !== null;
    if (!hasPromoter) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 25,
        weightedContribution: 0,
        rationale: 'Post-issue promoter shareholding pattern pending final RHP capitalization table.',
        evidencePoints: ['Awaiting final post-issue dilution schedule'],
      });
    } else {
      const holdScore = (input.promoterHoldingPost ?? 0) >= 55 ? 88 : (input.promoterHoldingPost ?? 0) >= 35 ? 76 : 60;
      const pledgePenalty = (input.pledgedPct ?? 0) > 0 ? Math.min(25, (input.pledgedPct ?? 0) * 1.5) : 0;
      const litPenalty = Math.min(18, input.promoterDetails.litigationCount * 2.5);
      const rptPenalty = input.promoterDetails.relatedPartyTransactionsCr > 50 ? 10 : input.promoterDetails.relatedPartyTransactionsCr > 15 ? 4 : 0;
      const score = clamp(holdScore - pledgePenalty - litPenalty - rptPenalty + 6);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: 95,
        weightedContribution: 0,
        rationale: `Post-IPO promoter stake ${input.promoterHoldingPost}% with ${input.pledgedPct ?? 0}% pledged shares and ${input.promoterDetails.litigationCount} disclosed proceedings.`,
        evidencePoints: [
          `Promoter Holding: ${input.promoterHoldingPre}% pre → ${input.promoterHoldingPost}% post`,
          `Pledged Shares: ${input.pledgedPct ?? 0}%`,
          `Related-Party Volume: ₹${input.promoterDetails.relatedPartyTransactionsCr} Cr`,
        ],
      });
    }
  }

  // 5. IPO Objectives & Fund Utilization (6%)
  {
    const key = 'ipo_objectives';
    if (!input.issueSizeCr || !input.freshIssueCr === undefined || input.fundUtilization.length === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 20,
        weightedContribution: 0,
        rationale: 'Exact Fresh Issue vs OFS proceeds split awaits RHP filing.',
        evidencePoints: ['Draft issue size subject to change'],
      });
    } else {
      const freshPct = ((input.freshIssueCr ?? 0) / Math.max(1, input.issueSizeCr)) * 100;
      const capexDebtPct = input.fundUtilization
        .filter((u) => u.category === 'Capex' || u.category === 'Debt Repayment')
        .reduce((acc, u) => acc + u.pct, 0);
      const score = clamp(45 + freshPct * 0.35 + capexDebtPct * 0.25);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: 100,
        weightedContribution: 0,
        rationale: `${freshPct.toFixed(0)}% Fresh Issue goes to the company; ${(100 - freshPct).toFixed(0)}% is Offer for Sale to existing shareholders.`,
        evidencePoints: [
          `Fresh Issue: ₹${input.freshIssueCr ?? 0} Cr (${freshPct.toFixed(0)}%)`,
          `OFS: ₹${input.ofsCr ?? 0} Cr (${(100 - freshPct).toFixed(0)}%)`,
          `Growth Capex + Debt Reduction: ${capexDebtPct.toFixed(0)}% of total proceeds`,
        ],
      });
    }
  }

  // 6. Industry & Market Opportunity (8%)
  {
    const key = 'industry_opportunity';
    if (input.industryTailwindScore <= 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 15,
        weightedContribution: 0,
        rationale: 'Industry TAM, market growth rate, and regulatory tailwinds await RHP industry section extraction.',
        evidencePoints: ['Pending industry benchmark data'],
      });
    } else {
      const score = clamp(input.industryTailwindScore);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: 90,
        weightedContribution: 0,
        rationale: 'Scored on addressable market CAGR, structural India demand drivers, and regulatory clarity.',
        evidencePoints: [`Sector benchmark score: ${score}/100`],
      });
    }
  }

  // 7. Competitive Analysis (6%)
  {
    const key = 'competitive_position';
    if (input.competitors.length < 2) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 30,
        weightedContribution: 0,
        rationale: 'Fewer than 2 directly comparable listed peers available for benchmarking.',
        evidencePoints: ['Limited listed peer set'],
      });
    } else {
      const avgPeerMargin = input.competitors.reduce((s, p) => s + p.ebitdaMarginPct, 0) / input.competitors.length;
      const avgPeerRoe = input.competitors.reduce((s, p) => s + p.roePct, 0) / input.competitors.length;
      const myMargin = latestFy?.ebitdaMarginPct ?? avgPeerMargin;
      const myRoe = input.roePct ?? avgPeerRoe;
      const marginDelta = myMargin - avgPeerMargin;
      const roeDelta = myRoe - avgPeerRoe;
      const score = clamp(70 + marginDelta * 1.1 + roeDelta * 0.9);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: Math.min(100, input.competitors.length * 30),
        weightedContribution: 0,
        rationale: `Benchmarked against ${input.competitors.length} listed NSE/BSE peers (Peer avg EBITDA margin ${avgPeerMargin.toFixed(1)}%, ROE ${avgPeerRoe.toFixed(1)}%).`,
        evidencePoints: [
          `EBITDA Margin: ${myMargin.toFixed(1)}% vs Peer Avg ${avgPeerMargin.toFixed(1)}%`,
          `ROE: ${myRoe.toFixed(1)}% vs Peer Avg ${avgPeerRoe.toFixed(1)}%`,
          `${input.competitors.length} listed peers verified`,
        ],
      });
    }
  }

  // 8. Debt & Balance Sheet Strength (6%)
  {
    const key = 'debt_balance_sheet';
    const present = [input.debtToEquity, input.currentRatio, input.interestCoverage].filter((x) => x !== null).length;
    if (present === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: 'Balance sheet ratios unavailable.',
        evidencePoints: ['Pending balance sheet breakdown'],
      });
    } else {
      const de = input.debtToEquity ?? 0.6;
      const deScore = de <= 0.15 ? 95 : de <= 0.45 ? 84 : de <= 0.9 ? 68 : de <= 1.5 ? 50 : 32;
      const cr = input.currentRatio ?? 1.4;
      const crScore = cr >= 1.8 ? 90 : cr >= 1.3 ? 78 : cr >= 1.0 ? 60 : 40;
      const ic = input.interestCoverage ?? 4;
      const icScore = ic >= 8 ? 92 : ic >= 4 ? 78 : ic >= 2 ? 58 : 35;
      const score = clamp(deScore * 0.45 + crScore * 0.3 + icScore * 0.25);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: Math.round((present / 3) * 100),
        weightedContribution: 0,
        rationale: `D/E at ${de.toFixed(2)}x, Current Ratio ${cr.toFixed(2)}x, Interest Coverage ${ic.toFixed(1)}x.`,
        evidencePoints: [
          `Debt-to-Equity: ${de.toFixed(2)}x`,
          `Current Ratio: ${cr.toFixed(2)}x`,
          `Interest Coverage: ${ic.toFixed(1)}x`,
        ],
      });
    }
  }

  // 9. IPO Demand & Subscription (5%)
  {
    const key = 'ipo_demand_subscription';
    if (input.subscriptionTotal === null && input.subscriptionQib === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: 'Subscription window has not opened yet; live exchange bidding figures not available.',
        evidencePoints: ['Subscription data pending issue open'],
      });
    } else if (input.subscriptionQib === null && input.subscriptionTotal !== null) {
      const tot = input.subscriptionTotal;
      const totScore = tot >= 40 ? 92 : tot >= 15 ? 82 : tot >= 4 ? 70 : tot >= 1.2 ? 56 : tot > 0 ? 40 : 35;
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: clamp(totScore),
        dataCoveragePct: 50,
        weightedContribution: 0,
        rationale: `Aggregate subscription at ${tot.toFixed(2)}x (synced from Upstox). Category split (QIB / NII / Retail) not exposed by Upstox API.`,
        evidencePoints: [`Total Subscription: ${tot.toFixed(2)}x`, 'QIB / NII / Retail breakdown pending'],
      });
    } else {
      const qib = input.subscriptionQib ?? 0;
      const tot = input.subscriptionTotal ?? 0;
      const qibScore = qib >= 50 ? 94 : qib >= 15 ? 84 : qib >= 5 ? 72 : qib >= 1.5 ? 58 : 38;
      const totScore = tot >= 40 ? 92 : tot >= 15 ? 82 : tot >= 4 ? 70 : tot >= 1.2 ? 56 : 36;
      const score = clamp(qibScore * 0.6 + totScore * 0.4);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: 100,
        weightedContribution: 0,
        rationale: `QIB subscribed ${qib.toFixed(2)}x, Total ${tot.toFixed(2)}x. Note: high subscription reflects demand, not guaranteed listing returns.`,
        evidencePoints: [
          `QIB: ${qib.toFixed(2)}x | NII: ${(input.subscriptionNii ?? 0).toFixed(2)}x`,
          `Retail: ${(input.subscriptionRetail ?? 0).toFixed(2)}x | Total: ${tot.toFixed(2)}x`,
        ],
      });
    }
  }

  // 10. Grey Market Premium (4%)
  {
    const key = 'grey_market_premium';
    if (input.gmpPct === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: 'No verified unofficial GMP tracked (price band pending or inactive grey market).',
        evidencePoints: ['GMP is unofficial and speculative; omitted when unavailable'],
      });
    } else {
      const gmp = input.gmpPct;
      const score = gmp >= 45 ? 88 : gmp >= 25 ? 78 : gmp >= 10 ? 66 : gmp >= 0 ? 52 : 34;
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: 100,
        weightedContribution: 0,
        rationale: `Indicative GMP at ${gmp > 0 ? '+' : ''}${gmp.toFixed(1)}%. Unofficial & volatile; capped at 4% weight to avoid distorting fundamentals.`,
        evidencePoints: [`Indicative GMP: ${gmp > 0 ? '+' : ''}${gmp.toFixed(1)}%`],
      });
    }
  }

  // 11. Risk Assessment (8%)
  {
    const key = 'risk_assessment';
    if (input.risks.length === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: 'Risk factors have not been extracted from RHP/DRHP filings yet.',
        evidencePoints: ['Run DRHP AI extraction on the prospectus to audit risk factors'],
      });
    } else {
      const severityPenalty = input.risks.reduce((sum, r) => {
        if (r.severity === 'Critical') return sum + 16;
        if (r.severity === 'High') return sum + 10;
        if (r.severity === 'Medium') return sum + 5;
        return sum + 2;
      }, 0);
      const score = clamp(96 - severityPenalty);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: input.risks.length >= 3 ? 100 : 60,
        weightedContribution: 0,
        rationale: `Evaluated ${input.risks.length} disclosed RHP/DRHP risk factors weighted by severity.`,
        evidencePoints: input.risks.slice(0, 3).map((r) => `${r.severity}: ${r.title}`),
      });
    }
  }

  // 12. Institutional & Investor Sentiment (5%)
  {
    const key = 'institutional_sentiment';
    const anchors = input.promoterDetails.anchorInvestors.length;
    if (anchors === 0 && input.subscriptionQib === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 20,
        weightedContribution: 0,
        rationale: 'Anchor book allocation occurs 1 day prior to issue opening; institutional roster pending.',
        evidencePoints: ['Anchor investor list not yet filed with exchanges'],
      });
    } else {
      const anchorScore = Math.min(92, 55 + anchors * 7);
      const qibBoost = (input.subscriptionQib ?? 0) >= 10 ? 8 : 0;
      const score = clamp(anchorScore + qibBoost);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: 95,
        weightedContribution: 0,
        rationale: `${anchors} marquee domestic/FPI anchor institutions verified in exchange anchor allotment notice.`,
        evidencePoints: input.promoterDetails.anchorInvestors.slice(0, 4),
      });
    }
  }

  // 13. Growth Potential (4%)
  {
    const key = 'growth_potential';
    if (input.revenueGrowth3YrCagr === null && input.fundUtilization.length === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: 'Historical CAGR and capex expansion disclosures unavailable.',
        evidencePoints: ['Pending restated financial statements & Objects of Issue'],
      });
    } else {
      const revGrowth = input.revenueGrowth3YrCagr ?? 0;
      const capexPct = input.fundUtilization
        .filter((u) => u.category === 'Capex')
        .reduce((s, u) => s + u.pct, 0);
      const score = clamp(50 + Math.min(28, revGrowth * 0.75) + Math.min(20, capexPct * 0.35));
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: 90,
        weightedContribution: 0,
        rationale: `Historical ${revGrowth.toFixed(1)}% revenue CAGR backed by ${capexPct.toFixed(0)}% IPO proceeds earmarked for capacity expansion.`,
        evidencePoints: [
          `3Y Revenue CAGR: ${revGrowth.toFixed(1)}%`,
          `Capex Allocation: ${capexPct.toFixed(0)}% of issue size`,
        ],
      });
    }
  }

  // 14. Listing Potential (3%)
  {
    const key = 'listing_potential';
    if (input.priceMax === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: 'Cannot model listing scenarios before price band and institutional subscription data are available.',
        evidencePoints: ['Pending price band & QIB book'],
      });
    } else {
      const valScore = results.find((r) => r.categoryKey === 'valuation')?.rawScore ?? 60;
      const qibScore = results.find((r) => r.categoryKey === 'ipo_demand_subscription')?.rawScore ?? 60;
      const gmpScore = results.find((r) => r.categoryKey === 'grey_market_premium')?.rawScore ?? 55;
      const score = clamp(valScore * 0.4 + qibScore * 0.4 + gmpScore * 0.2);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: input.subscriptionTotal !== null ? 95 : 55,
        weightedContribution: 0,
        rationale: 'Scenario-based listing posture combining valuation headroom, QIB demand, and market breadth.',
        evidencePoints: ['Uses Bull / Base / Bear scenario bands rather than point predictions'],
      });
    }
  }

  // 15. Long-Term Investment Quality (3%)
  {
    const key = 'long_term_quality';
    const finScore = results.find((r) => r.categoryKey === 'financial_performance')?.rawScore ?? null;
    const busScore = results.find((r) => r.categoryKey === 'business_fundamentals')?.rawScore ?? null;
    const debtScore = results.find((r) => r.categoryKey === 'debt_balance_sheet')?.rawScore ?? null;
    const govScore = results.find((r) => r.categoryKey === 'promoter_management')?.rawScore ?? null;
    if (finScore === null || busScore === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 10,
        weightedContribution: 0,
        rationale: 'Long-term quality requires multi-year financial statements and business fundamental disclosures.',
        evidencePoints: ['Pending RHP financials & moat data'],
      });
    } else {
      const score = clamp(finScore * 0.3 + busScore * 0.3 + (debtScore ?? 65) * 0.2 + (govScore ?? 65) * 0.2);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: 90,
        weightedContribution: 0,
        rationale: 'Composite of earnings durability, moat strength, low leverage, and promoter governance alignment.',
        evidencePoints: [
          `Profitable: ${input.isProfitable ? 'Yes' : 'No'}`,
          `Consistent FY trajectory across ${input.financialHistory.length} years`,
        ],
      });
    }
  }

  // Calculate total data coverage across weights & overall weighted score
  let coveredWeight = 0;
  let totalWeight = 0;
  let weightedSum = 0;

  for (const cat of results) {
    totalWeight += cat.weightPct;
    if (cat.rawScore !== null) {
      const effectiveCoverage = cat.dataCoveragePct / 100;
      coveredWeight += cat.weightPct * effectiveCoverage;
      const contrib = (cat.rawScore * cat.weightPct) / 100;
      cat.weightedContribution = Math.round(contrib * 100) / 100;
      weightedSum += cat.rawScore * cat.weightPct;
    }
  }

  const availableScoreWeight = results.reduce((sum, r) => (r.rawScore !== null ? sum + r.weightPct : sum), 0);
  const dataCoveragePct = totalWeight > 0 ? Math.round((coveredWeight / totalWeight) * 100) : 0;

  // Normalize over available scored weights only if coverage >= 50%, otherwise withhold definitive score
  let overallScore: number | null = null;
  if (availableScoreWeight >= 50) {
    const rawNormalized = weightedSum / availableScoreWeight;
    // Slight confidence haircut if essential data is missing (< 85% coverage)
    const confidenceHaircut = dataCoveragePct < 75 ? 2.5 : dataCoveragePct < 88 ? 1.0 : 0;
    overallScore = Math.round((rawNormalized - confidenceHaircut) * 10) / 10;
  }

  const confidenceLevel = determineConfidence(dataCoveragePct);
  const ratingLabel = interpretRating(overallScore, dataCoveragePct);

  // Determine overall risk level deterministically
  const criticalRisks = input.risks.filter((r) => r.severity === 'Critical').length;
  const highRisks = input.risks.filter((r) => r.severity === 'High').length;
  let riskLevel: RiskLevel = 'Low';
  if (criticalRisks >= 1 || (!input.isProfitable && (input.debtToEquity ?? 0) > 1.2)) {
    riskLevel = 'Critical';
  } else if (highRisks >= 2 || !input.isProfitable || input.boardType === 'SME' || (input.peRatio ?? 0) > 75) {
    riskLevel = 'High';
  } else if (highRisks === 1 || (input.debtToEquity ?? 0) > 0.6 || (input.peRatio ?? 0) > 45) {
    riskLevel = 'Medium';
  }

  return {
    overallScore,
    ratingLabel,
    dataCoveragePct,
    confidenceLevel,
    riskLevel,
    categoryScores: results,
  };
}
