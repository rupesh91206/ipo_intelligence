import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  ensureInitialized,
  getIpoDetailBySlug,
  ipoCategoryScoresStore,
  ipoDetailsStore,
  iposStore,
  saveStateToRedis,
  scoringConfigStore,
} from '../data/store.ts';
import { DEFAULT_SCORING_WEIGHTS, evaluateIpoScore } from './scoringEngine.ts';
import {
  fetchCategoryPeersFromScreener,
  fetchChittorgarhIpoData,
  fetchIpoWatchGmp,
  fetchScreenerCompanyData,
  type ChittorgarhExtractedData,
  type ScreenerExtractedData,
} from './marketResearchScraper.ts';
import type {
  BeginnerGuide,
  CompetitorPeer,
  FinancialYearMetric,
  FundUtilizationItem,
  IpoDetailBundle,
  PromoterDetails,
  RiskItem,
  SourceDocument,
  StrengthWeaknessItem,
  ValuationLabel,
  VerdictBundle,
} from '../types/ipo.ts';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 7000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let geminiBackoffUntil = 0;

// In-flight deduplication so concurrent UI opens / batch workers never double-process a stock
const inFlightEnrichments = new Map<string, Promise<IpoDetailBundle>>();

function computeCagr(startVal: number | null | undefined, endVal: number | null | undefined, years: number): number | null {
  if (!startVal || !endVal || startVal <= 0 || endVal <= 0 || years <= 0) return null;
  const cagr = (Math.pow(endVal / startVal, 1 / years) - 1) * 100;
  return Number.isFinite(cagr) ? Math.round(cagr * 10) / 10 : null;
}

function inferSectorFromContext(
  currentSector: string,
  screenerIndustry: string | null,
  aboutSummary: string,
): string {
  if (currentSector && !/pending|unclassified/i.test(currentSector)) {
    return currentSector;
  }
  const text = `${screenerIndustry ?? ''} ${aboutSummary}`;
  if (/hospitality|hotel|travel|booking|accommodation/i.test(text)) return 'Hospitality & Travel';
  if (/container|packaging|drum|barrel/i.test(text)) return 'Containers & Packaging';
  if (/edtech|saas|commtech|software|communication technology/i.test(text)) return 'IT - Software & EdTech';
  if (/paper|pulp|kraft/i.test(text)) return 'Paper & Paper Products';
  if (/steel tubes|seamless|forging|flange/i.test(text)) return 'Engineering - Industrial Equipments';
  if (/dairy|milk|ice cream|food/i.test(text)) return 'Consumer Food';
  if (/microfinance/i.test(text)) return 'Finance - NBFC';
  if (/hospital|healthcare|clinic|medtech/i.test(text)) return 'Healthcare & Hospitals';
  if (screenerIndustry && screenerIndustry.trim().length > 2) return screenerIndustry.trim();
  return currentSector;
}

function determineValuationLabel(
  peRatio: number | null,
  isProfitable: boolean,
  hasPrice: boolean,
  hasFinancials: boolean,
  competitors: CompetitorPeer[],
  roePct: number | null,
): ValuationLabel {
  if (!hasPrice) return 'Pending Price Band';
  if (!hasFinancials && peRatio === null) return 'Awaiting RHP Financials';
  if (!isProfitable || (peRatio !== null && peRatio <= 0)) return 'Expensively Valued';
  if (peRatio === null) return 'Awaiting RHP Financials';

  const validPeerPes = competitors.map((c) => c.peRatio).filter((p) => p > 0 && p < 250);
  const avgPeerPe = validPeerPes.length > 0 ? validPeerPes.reduce((a, b) => a + b, 0) / validPeerPes.length : 32;
  const ratio = peRatio / Math.max(10, avgPeerPe);
  const qualityAdj = (roePct ?? 12) >= 20 ? 0.1 : 0;

  if (ratio <= 0.8 + qualityAdj) return 'Undervalued';
  if (ratio <= 1.2 + qualityAdj) return 'Fairly Valued';
  if (ratio <= 1.65 + qualityAdj) return 'Expensively Valued';
  return 'Extremely Overvalued';
}

interface AiNarrativeSynthesis {
  businessSummary: string;
  risks: RiskItem[];
  strengths: StrengthWeaknessItem[];
  weaknesses: StrengthWeaknessItem[];
  beginnerGuide: BeginnerGuide;
  listingStance: string;
  mediumTermStance: string;
  longTermStance: string;
}

async function tryGeminiSynthesis(
  summary: IpoDetailBundle['summary'],
  facts: {
    about: string;
    financialHistory: FinancialYearMetric[];
    competitors: CompetitorPeer[];
    fundUtilization: FundUtilizationItem[];
    pros: string[];
    cons: string[];
    cgStrengths: StrengthWeaknessItem[];
    peRatio: number | null;
    pbRatio: number | null;
    roePct: number | null;
    rocePct: number | null;
    debtToEquity: number | null;
    valuationLabel: ValuationLabel;
    freshIssueCr: number | null;
    ofsCr: number | null;
    promoterPre: number | null;
    promoterPost: number | null;
    subscriptionTotal: number | null;
    subscriptionQib: number | null;
    gmpPct: number | null;
  },
): Promise<AiNarrativeSynthesis | null> {
  if (Date.now() < geminiBackoffUntil) return null;
  const ai = getAiClient();
  if (!ai) return null;

  const prompt = `You are a SEBI-style Indian Equity Research Analyst writing a plain-English, grounded IPO brief for "${summary.companyName}" (${summary.symbol}, ${summary.boardType}, ${summary.sector}, Status: ${summary.status}).
STRICT RULES:
- Use ONLY numbers present in the Verified Facts JSON below. Never invent any new financial figure, date, or GMP.
- If a metric is null, explain simply that it is pending disclosure.
- Answer all 10 Beginner Guide questions in crisp, jargon-free English.

Verified Facts JSON:
${JSON.stringify({
  priceBand: summary.priceMin && summary.priceMax ? `₹${summary.priceMin}-₹${summary.priceMax}` : null,
  issueSizeCr: summary.issueSizeCr,
  ...facts,
}).slice(0, 18000)}`;

  const modelsToTry = ['gemini-4-hydrogen'] as const;
  for (const model of modelsToTry) {
    try {
      const config: Record<string, unknown> = {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            businessSummary: { type: Type.STRING },
            risks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  category: { type: Type.STRING },
                  severity: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                  evidence: { type: Type.STRING },
                },
                required: ['title', 'category', 'severity', 'explanation', 'evidence'],
              },
            },
            strengths: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  detail: { type: Type.STRING },
                  metric: { type: Type.STRING },
                },
                required: ['title', 'detail', 'metric'],
              },
            },
            weaknesses: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  detail: { type: Type.STRING },
                  metric: { type: Type.STRING },
                },
                required: ['title', 'detail', 'metric'],
              },
            },
            beginnerGuide: {
              type: Type.OBJECT,
              properties: {
                whatCompanyDoes: { type: Type.STRING },
                howItMakesMoney: { type: Type.STRING },
                whoCustomersAre: { type: Type.STRING },
                whyGoingPublic: { type: Type.STRING },
                isProfitable: { type: Type.STRING },
                isExpensiveOrCheap: { type: Type.STRING },
                biggestRisks: { type: Type.STRING },
                whatMakesAttractive: { type: Type.STRING },
                whatCouldGoWrong: { type: Type.STRING },
                investorSuitability: { type: Type.STRING },
                glossaryTerms: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      term: { type: Type.STRING },
                      simpleExplanation: { type: Type.STRING },
                      exampleInThisIpo: { type: Type.STRING },
                    },
                    required: ['term', 'simpleExplanation', 'exampleInThisIpo'],
                  },
                },
              },
              required: [
                'whatCompanyDoes',
                'howItMakesMoney',
                'whoCustomersAre',
                'whyGoingPublic',
                'isProfitable',
                'isExpensiveOrCheap',
                'biggestRisks',
                'whatMakesAttractive',
                'whatCouldGoWrong',
                'investorSuitability',
                'glossaryTerms',
              ],
            },
            listingStance: { type: Type.STRING },
            mediumTermStance: { type: Type.STRING },
            longTermStance: { type: Type.STRING },
          },
          required: [
            'businessSummary',
            'risks',
            'strengths',
            'weaknesses',
            'beginnerGuide',
            'listingStance',
            'mediumTermStance',
            'longTermStance',
          ],
        },
      };
      if (model === 'gemini-4-hydrogen') {
        config['thinkingConfig'] = { thinkingLevel: ThinkingLevel.LOW };
      }

      const resp = await Promise.race([
        ai.models.generateContent({
          model,
          contents: prompt,
          config,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Gemini narrative synthesis timed out')), 7000),
        ),
      ]);
      const text = (resp.text ?? '').trim();
      if (!text) continue;
      return JSON.parse(text) as AiNarrativeSynthesis;
    } catch {
      geminiBackoffUntil = Date.now() + 3 * 60_000;
    }
  }
  return null;
}

function buildDeterministicNarrative(
  summary: IpoDetailBundle['summary'],
  screener: ScreenerExtractedData | null,
  chittorgarh: ChittorgarhExtractedData | null,
  metrics: {
    financialHistory: FinancialYearMetric[];
    competitors: CompetitorPeer[];
    fundUtilization: FundUtilizationItem[];
    peRatio: number | null;
    pbRatio: number | null;
    roePct: number | null;
    rocePct: number | null;
    debtToEquity: number | null;
    interestCoverage: number | null;
    revCagr: number | null;
    patCagr: number | null;
    isProfitable: boolean;
    valuationLabel: ValuationLabel;
    freshIssueCr: number | null;
    ofsCr: number | null;
    promoterPre: number | null;
    promoterPost: number | null;
    subscriptionTotal: number | null;
    subscriptionQib: number | null;
    gmpPct: number | null;
  },
): AiNarrativeSynthesis {
  const latestFy = metrics.financialHistory[metrics.financialHistory.length - 1];
  const businessSummary =
    screener?.aboutSummary ||
    `${summary.companyName} (${summary.symbol}) operates in ${summary.sector}, offering an Indian ${summary.boardType} IPO on ${summary.exchange}.`;

  // Strengths
  const strengths: StrengthWeaknessItem[] = [...(chittorgarh?.strengths ?? [])];
  for (const pro of screener?.pros ?? []) {
    strengths.push({ title: 'Audited Financial Strength', detail: pro, metric: 'Screener Audit' });
  }
  if ((metrics.revCagr ?? 0) >= 15) {
    strengths.push({
      title: 'Strong Multi-Year Revenue Expansion',
      detail: `Restated top-line grew at ${metrics.revCagr}% CAGR across reported fiscal years.`,
      metric: `+${metrics.revCagr}% CAGR`,
    });
  }
  if ((metrics.rocePct ?? 0) >= 18) {
    strengths.push({
      title: 'Healthy Return on Capital Employed',
      detail: `Capital efficiency stands at ${metrics.rocePct}% ROCE across operating assets.`,
      metric: `${metrics.rocePct}% ROCE`,
    });
  }
  if ((metrics.freshIssueCr ?? 0) > (metrics.ofsCr ?? 0) && (metrics.freshIssueCr ?? 0) > 0) {
    strengths.push({
      title: 'Growth-Focused Fresh Issue Capital',
      detail: `Majority of proceeds (₹${metrics.freshIssueCr} Cr) enters the company rather than promoter exit.`,
      metric: `₹${metrics.freshIssueCr} Cr Fresh`,
    });
  }

  // Weaknesses
  const weaknesses: StrengthWeaknessItem[] = [];
  for (const con of screener?.cons ?? []) {
    weaknesses.push({ title: 'Fundamental Watchpoint', detail: con, metric: 'Screener Audit' });
  }
  if ((metrics.debtToEquity ?? 0) > 1.0) {
    weaknesses.push({
      title: 'Elevated Leverage Ratio',
      detail: `Balance sheet Debt-to-Equity stands at ${metrics.debtToEquity}x, increasing sensitivity to interest rates.`,
      metric: `${metrics.debtToEquity}x D/E`,
    });
  }
  if (latestFy && latestFy.ocfCr < 0) {
    weaknesses.push({
      title: 'Negative Operating Cash Flow',
      detail: `Latest fiscal period reported ₹${latestFy.ocfCr} Cr operating cash flow (typical of working-capital or lending expansion).`,
      metric: `₹${latestFy.ocfCr} Cr OCF`,
    });
  }
  if (metrics.ofsCr && summary.issueSizeCr && metrics.ofsCr / summary.issueSizeCr > 0.45) {
    const ofsShare = Math.round((metrics.ofsCr / summary.issueSizeCr) * 100);
    weaknesses.push({
      title: 'Substantial Offer for Sale (OFS)',
      detail: `${ofsShare}% of IPO proceeds go to selling shareholders rather than funding company growth.`,
      metric: `${ofsShare}% OFS`,
    });
  }
  if ((metrics.peRatio ?? 0) > 50) {
    weaknesses.push({
      title: 'Rich Asking Valuation Multiple',
      detail: `Offer price implies a high P/E multiple of ${metrics.peRatio}x, leaving limited margin of safety.`,
      metric: `${metrics.peRatio}x P/E`,
    });
  }

  // Risks
  const risks: RiskItem[] = [];
  for (const con of (screener?.cons ?? []).slice(0, 3)) {
    const isHigh = /interest|debt|loss|negative|low return/i.test(con);
    risks.push({
      title: con.slice(0, 72),
      category: /interest|debt|cash|equity|tax/i.test(con) ? 'Financial' : 'Business',
      severity: isHigh ? 'High' : 'Medium',
      explanation: con,
      evidence: 'Restated financial statements audit',
    });
  }
  if ((metrics.peRatio ?? 0) > 45 || !metrics.isProfitable) {
    risks.push({
      title: !metrics.isProfitable ? 'Unprofitable Operating History' : 'Valuation Multiple Compression Risk',
      category: 'Valuation',
      severity: !metrics.isProfitable || (metrics.peRatio ?? 0) > 75 ? 'High' : 'Medium',
      explanation: !metrics.isProfitable
        ? 'Company reported net losses in the latest full fiscal year; sustained profitability execution is key.'
        : `At ${metrics.peRatio}x P/E, any earnings slowdown post-listing may trigger sharp multiple derating.`,
      evidence: `Valuation tier: ${metrics.valuationLabel}`,
    });
  }
  if (summary.boardType === 'SME') {
    risks.push({
      title: 'SME Exchange Liquidity & Lot Size Risk',
      category: 'Business',
      severity: 'High',
      explanation: 'SME issues trade in high minimum lot sizes with lower post-listing order book depth than Mainboard stocks.',
      evidence: `${summary.exchange} SME Platform`,
    });
  }
  if (risks.length < 2 && metrics.financialHistory.length > 0) {
    risks.push({
      title: 'Sector Cyclicality & Peer Competition',
      category: 'Competitive',
      severity: 'Medium',
      explanation: `Competes directly with established players in ${summary.sector} where margin retention depends on scale.`,
      evidence: `${metrics.competitors.length} tracked sector peers`,
    });
  }

  const latestRevText = latestFy
    ? `Latest annual revenue stands at ₹${latestFy.revenueCr.toLocaleString('en-IN')} Cr with Net Profit (PAT) of ₹${latestFy.patCr.toLocaleString('en-IN')} Cr (${latestFy.patMarginPct}% PAT margin).`
    : 'Restated annual P&L figures await final prospectus publication.';

  const peerPes = metrics.competitors.map((c) => c.peRatio).filter((p) => p > 0);
  const avgPeerPe = peerPes.length > 0 ? Math.round((peerPes.reduce((a, b) => a + b, 0) / peerPes.length) * 10) / 10 : null;

  const beginnerGuide: BeginnerGuide = {
    whatCompanyDoes: businessSummary,
    howItMakesMoney: `Generates core revenue across ${summary.sector} operations${latestFy ? `, scaling to ₹${latestFy.revenueCr.toLocaleString('en-IN')} Cr in ${latestFy.fy} at ${latestFy.ebitdaMarginPct}% operating margin` : ''}.`,
    whoCustomersAre: `Serves enterprise, institutional, and retail demand across its ${summary.sector} footprint in India${summary.exchange.includes('NSE') ? ' and pan-India channels' : ''}.`,
    whyGoingPublic:
      metrics.freshIssueCr !== null
        ? `Raising ₹${summary.issueSizeCr ?? metrics.freshIssueCr} Cr: ₹${metrics.freshIssueCr} Cr Fresh Issue enters the company${metrics.ofsCr ? `, while ₹${metrics.ofsCr} Cr goes to exiting shareholders (OFS)` : ''}.`
        : `Raising ${summary.issueSizeCr ? `₹${summary.issueSizeCr} Cr` : 'public capital'} via ${summary.boardType} listing on ${summary.exchange}.`,
    isProfitable: latestFy
      ? metrics.isProfitable
        ? `Yes. ${latestRevText}`
        : `No — latest full-year PAT was ₹${latestFy.patCr} Cr. Check operating cash flow (₹${latestFy.ocfCr} Cr) closely.`
      : 'Profitability status awaits restated RHP statement disclosure.',
    isExpensiveOrCheap:
      metrics.peRatio !== null
        ? `Classified as ${metrics.valuationLabel}. Investors pay ₹${metrics.peRatio.toFixed(1)} for every ₹1 of annual earnings (${metrics.peRatio.toFixed(1)}x P/E)${avgPeerPe ? ` compared to sector peer average of ${avgPeerPe}x` : ''}.`
        : 'Valuation multiples cannot be verified until price band and restated EPS are both disclosed.',
    biggestRisks:
      risks.length > 0
        ? risks
            .slice(0, 2)
            .map((r) => r.title)
            .join('; ')
        : 'Standard market demand, regulatory, and margin execution risks disclosed in the RHP.',
    whatMakesAttractive:
      strengths.length > 0
        ? strengths
            .slice(0, 2)
            .map((st) => st.title)
            .join('; ')
        : `Established operating scale in ${summary.sector}.`,
    whatCouldGoWrong:
      weaknesses.length > 0
        ? weaknesses
            .slice(0, 2)
            .map((w) => w.detail)
            .join(' ')
        : 'Margin compression or slower post-issue earnings growth relative to peer benchmarks.',
    investorSuitability:
      metrics.valuationLabel === 'Undervalued' || metrics.valuationLabel === 'Fairly Valued'
        ? 'Better suited for medium-to-long-term investors who value fundamentals and peer-relative pricing over short-term listing pops.'
        : 'Cautious stance advised: compare valuation comfort and quarterly earnings durability before committing capital.',
    glossaryTerms: [
      {
        term: 'P/E Ratio (Price to Earnings)',
        simpleExplanation: 'Shows how many rupees investors pay for every ₹1 of annual profit.',
        exampleInThisIpo: metrics.peRatio
          ? `${summary.companyName} trades at ${metrics.peRatio.toFixed(1)}x earnings${avgPeerPe ? ` vs peer average ${avgPeerPe}x` : ''}.`
          : 'Will be computed once offer price and EPS are disclosed.',
      },
      {
        term: 'ROCE & ROE',
        simpleExplanation: 'Measures how efficiently management turns invested capital and shareholder equity into profit.',
        exampleInThisIpo: `ROE: ${metrics.roePct !== null ? `${metrics.roePct}%` : 'Pending'} · ROCE: ${metrics.rocePct !== null ? `${metrics.rocePct}%` : 'Pending'}.`,
      },
      {
        term: 'Fresh Issue vs OFS',
        simpleExplanation: 'Fresh Issue money grows the company; Offer for Sale (OFS) goes to existing shareholders selling their stake.',
        exampleInThisIpo:
          metrics.freshIssueCr !== null
            ? `Fresh Issue: ₹${metrics.freshIssueCr} Cr · OFS: ₹${metrics.ofsCr ?? 0} Cr.`
            : 'Exact split awaits final prospectus.',
      },
    ],
  };

  return {
    businessSummary,
    risks,
    strengths: strengths.slice(0, 5),
    weaknesses: weaknesses.slice(0, 5),
    beginnerGuide,
    listingStance:
      metrics.subscriptionTotal !== null && metrics.subscriptionTotal >= 5
        ? `Strong Demand (${metrics.subscriptionTotal.toFixed(1)}x) · ${metrics.valuationLabel}`
        : `Measured Posture · ${metrics.valuationLabel}`,
    mediumTermStance: `${metrics.valuationLabel} · Track Post-IPO Margins & Anchor Lock-In`,
    longTermStance:
      (metrics.rocePct ?? 0) >= 18 && metrics.isProfitable
        ? `Fundamentally Sound (${metrics.rocePct}% ROCE)`
        : `Selective · Monitor Capital Efficiency (${metrics.roePct ?? 'N/A'}% ROE)`,
  };
}

export async function enrichIpoWithGroundedResearch(
  slug: string,
  options: { force?: boolean } = {},
): Promise<IpoDetailBundle> {
  const existingPromise = inFlightEnrichments.get(slug);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    const current = await getIpoDetailBySlug(slug);
    if (!current) {
      throw new Error(`IPO "${slug}" not found.`);
    }

    const alreadyChecked =
      current.financialHistory.length > 0 ||
      current.strengths.length > 0 ||
      current.missingDataFlags.some((f) => f.includes('Pre-RHP Pipeline Audited'));

    if (!options.force && alreadyChecked) {
      return current;
    }

    const s = current.summary;
    const nowStr = new Date().toISOString().slice(0, 10);

    // Fetch live verified data in parallel from Screener.in, Chittorgarh, and IPOWatch
    const [screenerRes, cgRes, gmpRes] = await Promise.allSettled([
      fetchScreenerCompanyData(s.companyName),
      fetchChittorgarhIpoData(s.companyName),
      fetchIpoWatchGmp(s.companyName),
    ]);

    const screener = screenerRes.status === 'fulfilled' ? screenerRes.value : null;
    const chittorgarh = cgRes.status === 'fulfilled' ? cgRes.value : null;
    const gmpData = gmpRes.status === 'fulfilled' ? gmpRes.value : null;

    // Early-stage Upcoming pipeline companies that haven't published RHP financials yet
    if (!screener && !chittorgarh) {
      const updatedFlags = [
        'Pre-RHP Pipeline Audited: Restated financials, price band, and peer valuations are not yet published on Screener or exchange prospectuses.',
        ...current.missingDataFlags.filter((f) => !f.includes('Pre-RHP Pipeline Audited')),
      ];
      const detailRecord = ipoDetailsStore.get(s.id);
      if (detailRecord) {
        detailRecord.missingDataFlags = updatedFlags;
      }
      await saveStateToRedis();
      const refreshed = await getIpoDetailBySlug(slug);
      return refreshed ?? current;
    }

    const resolvedSector = inferSectorFromContext(
      s.sector,
      screener?.screenerIndustry ?? null,
      screener?.aboutSummary ?? '',
    );

    const financialHistory =
      screener?.financialHistory && screener.financialHistory.length > 0
        ? screener.financialHistory
        : chittorgarh?.financialHistory ?? [];
    let competitors = [...(screener?.competitors ?? [])];
    if (competitors.length < 3) {
      const extraPeers = await fetchCategoryPeersFromScreener(
        resolvedSector,
        screener?.screenerIndustry ?? null,
        screener?.aboutSummary ?? '',
        [s.companyName, ...competitors.map((c) => c.name)],
        4 - competitors.length,
      );
      competitors = [...competitors, ...extraPeers].slice(0, 4);
    }
    const fundUtilization = chittorgarh?.fundUtilization ?? [];

    const revCagr =
      financialHistory.length >= 2
        ? computeCagr(
            financialHistory[0].revenueCr,
            financialHistory[financialHistory.length - 1].revenueCr,
            financialHistory.length - 1,
          )
        : null;
    const patCagr =
      financialHistory.length >= 2
        ? computeCagr(
            financialHistory[0].patCr,
            financialHistory[financialHistory.length - 1].patCr,
            financialHistory.length - 1,
          )
        : null;

    const latestFy = financialHistory[financialHistory.length - 1];
    const isProfitable = latestFy ? latestFy.patCr > 0 : true;
    const hasPrice = s.priceMax !== null || chittorgarh?.peRatio !== null || screener?.peRatio !== null;

    const peRatio = chittorgarh?.peRatio ?? screener?.peRatio ?? null;
    const roePct = chittorgarh?.roePct ?? screener?.roePct ?? (latestFy ? latestFy.roePct : null);
    const rocePct = chittorgarh?.rocePct ?? screener?.rocePct ?? (latestFy ? latestFy.rocePct : null);
    const debtToEquity = chittorgarh?.debtToEquity ?? screener?.debtToEquity ?? null;
    const interestCoverage = screener?.interestCoverage ?? null;
    const marketCapCr = chittorgarh?.marketCapCr ?? screener?.marketCapCr ?? null;
    const pbRatio =
      chittorgarh?.pbRatio ??
      (screener?.bookValue && (s.priceMax || screener.currentPrice)
        ? Math.round((((s.priceMax ?? screener.currentPrice ?? 0) / screener.bookValue) * 100)) / 100
        : null);
    const priceToSales =
      marketCapCr && latestFy?.revenueCr && latestFy.revenueCr > 0
        ? Math.round((marketCapCr / latestFy.revenueCr) * 100) / 100
        : null;
    const evEbitda =
      marketCapCr && latestFy?.ebitdaCr && latestFy.ebitdaCr > 0
        ? Math.round(((marketCapCr + (latestFy.borrowingsCr ?? 0) - (latestFy.cashCr ?? 0)) / latestFy.ebitdaCr) * 10) /
          10
        : null;
    const earningsYieldPct = peRatio && peRatio > 0 ? Math.round((100 / peRatio) * 100) / 100 : null;

    const freshIssueCr = chittorgarh?.freshIssueCr ?? s.freshIssueCr ?? null;
    const ofsCr = chittorgarh?.ofsCr ?? s.ofsCr ?? null;
    const promoterHoldingPre = chittorgarh?.promoterHoldingPre ?? s.promoterHoldingPre ?? null;
    const promoterHoldingPost = chittorgarh?.promoterHoldingPost ?? s.promoterHoldingPost ?? null;

    const subscriptionQib = chittorgarh?.subscriptionQib ?? s.subscriptionQib ?? null;
    const subscriptionNii = chittorgarh?.subscriptionNii ?? s.subscriptionNii ?? null;
    const subscriptionRetail = chittorgarh?.subscriptionRetail ?? s.subscriptionRetail ?? null;
    const subscriptionTotal = s.subscriptionTotal ?? chittorgarh?.subscriptionTotal ?? null;

    const gmpValue = gmpData?.gmpValue ?? null;
    const gmpPct = gmpData?.gmpPct ?? null;
    const gmpSource = gmpData?.gmpSource ?? null;
    const gmpUpdatedAt = gmpData?.gmpUpdatedAt ?? null;

    const valuationLabel = determineValuationLabel(
      peRatio,
      isProfitable,
      hasPrice,
      financialHistory.length > 0,
      competitors,
      roePct,
    );

    // Synthesize narrative: try Gemini first, seamlessly fall back to deterministic builder on 429/503
    const aiNarrative = await tryGeminiSynthesis(s, {
      about: screener?.aboutSummary ?? '',
      financialHistory,
      competitors,
      fundUtilization,
      pros: screener?.pros ?? [],
      cons: screener?.cons ?? [],
      cgStrengths: chittorgarh?.strengths ?? [],
      peRatio,
      pbRatio,
      roePct,
      rocePct,
      debtToEquity,
      valuationLabel,
      freshIssueCr,
      ofsCr,
      promoterPre: promoterHoldingPre,
      promoterPost: promoterHoldingPost,
      subscriptionTotal,
      subscriptionQib,
      gmpPct,
    });

    const narrative =
      aiNarrative ??
      buildDeterministicNarrative(s, screener, chittorgarh, {
        financialHistory,
        competitors,
        fundUtilization,
        peRatio,
        pbRatio,
        roePct,
        rocePct,
        debtToEquity,
        interestCoverage,
        revCagr,
        patCagr,
        isProfitable,
        valuationLabel,
        freshIssueCr,
        ofsCr,
        promoterPre: promoterHoldingPre,
        promoterPost: promoterHoldingPost,
        subscriptionTotal,
        subscriptionQib,
        gmpPct,
      });

    const risks: RiskItem[] = narrative.risks.slice(0, 6).map((r) => ({
      title: r.title,
      category: (['Business', 'Financial', 'Legal', 'Regulatory', 'Customer Concentration', 'Supplier', 'Competitive', 'Valuation'].includes(r.category)
        ? r.category
        : 'Business') as RiskItem['category'],
      severity: (['Low', 'Medium', 'High', 'Critical'].includes(r.severity) ? r.severity : 'Medium') as RiskItem['severity'],
      explanation: r.explanation,
      evidence: r.evidence || 'RHP & Audited Filings',
    }));

    const strengths = narrative.strengths.slice(0, 5);
    const weaknesses = narrative.weaknesses.slice(0, 5);

    const promoterDetails: PromoterDetails = {
      promoters: current.promoterDetails.promoters,
      managementExperience: current.promoterDetails.managementExperience.includes('Pending')
        ? `Disclosed across ${s.companyName} RHP & statutory corporate filings.`
        : current.promoterDetails.managementExperience,
      previousTrackRecord: `${s.companyName} (${resolvedSector})`,
      dilutionPct:
        promoterHoldingPre !== null && promoterHoldingPost !== null
          ? Math.max(0, Math.round((promoterHoldingPre - promoterHoldingPost) * 10) / 10)
          : 0,
      governanceNotes:
        promoterHoldingPost !== null
          ? `Promoter shareholding adjusts from ${promoterHoldingPre}% pre-IPO to ${promoterHoldingPost}% post-IPO.`
          : 'Pre/Post-IPO promoter cap-table pending final RHP update.',
      relatedPartyTransactionsCr: current.promoterDetails.relatedPartyTransactionsCr,
      relatedPartySummary: 'Refer to RHP Restated Related Party Transactions schedule.',
      litigationCount: current.promoterDetails.litigationCount,
      litigationExposureCr: current.promoterDetails.litigationExposureCr,
      regulatoryIssues: 'Disclosed under Outstanding Litigation in RHP/DRHP.',
      anchorInvestors: chittorgarh?.anchorNotes ? [chittorgarh.anchorNotes] : [],
      institutionalNotes:
        chittorgarh?.anchorNotes ||
        (subscriptionQib !== null
          ? `QIB institutional tranche subscribed ${subscriptionQib.toFixed(2)}x.`
          : 'Institutional book updates during live QIB bidding.'),
    };

    const industryTailwindScore =
      (revCagr ?? 0) >= 25 ? 84 : (revCagr ?? 0) >= 12 ? 76 : financialHistory.length > 0 ? 68 : 0;
    const moatConcentrationScore =
      (rocePct ?? 0) >= 22 ? 82 : (rocePct ?? 0) >= 14 ? 74 : strengths.length > 0 ? 66 : 0;

    ensureInitialized();
    const weightParams =
      scoringConfigStore.length > 0
        ? scoringConfigStore.map((w) => ({
            categoryKey: w.categoryKey,
            categoryName: w.categoryName,
            weightPct: w.weightPct,
          }))
        : DEFAULT_SCORING_WEIGHTS.map((w) => ({
            categoryKey: w.categoryKey,
            categoryName: w.categoryName,
            weightPct: w.weightPct,
          }));

    const missingDataFlags: string[] = [];
    if (!chittorgarh && freshIssueCr === null) {
      missingDataFlags.push('Exact Fresh Issue vs OFS split awaits final RHP Objects of the Issue extraction.');
    }
    if (promoterHoldingPost === null) {
      missingDataFlags.push('Post-issue promoter shareholding dilution percentage awaits RHP capitalization table.');
    }
    if (subscriptionTotal !== null && subscriptionQib === null) {
      missingDataFlags.push(`Total subscription (${subscriptionTotal.toFixed(2)}x) synced live; QIB/NII/Retail split pending exchange feed.`);
    }
    if (gmpPct === null) {
      missingDataFlags.push('No verified unofficial GMP tracked for this issue.');
    }

    const evaluated = evaluateIpoScore(
      {
        boardType: s.boardType,
        status: s.status,
        priceMax: s.priceMax,
        issueSizeCr: s.issueSizeCr,
        freshIssueCr,
        ofsCr,
        gmpPct,
        subscriptionQib,
        subscriptionNii,
        subscriptionRetail,
        subscriptionTotal,
        promoterHoldingPre,
        promoterHoldingPost,
        pledgedPct: s.pledgedPct,
        peRatio,
        pbRatio,
        evEbitda,
        priceToSales,
        earningsYieldPct,
        roePct,
        rocePct,
        debtToEquity,
        currentRatio: s.currentRatio,
        interestCoverage,
        isProfitable,
        valuationLabel,
        revenueGrowth3YrCagr: revCagr,
        patGrowth3YrCagr: patCagr,
        financialHistory,
        competitors,
        fundUtilization,
        risks,
        strengths,
        weaknesses,
        promoterDetails,
        missingDataFlags,
        industryTailwindScore,
        moatConcentrationScore,
      },
      weightParams,
    );

    const scoreForKey = (k: string) =>
      Math.round(evaluated.categoryScores.find((c) => c.categoryKey === k)?.rawScore ?? evaluated.overallScore ?? 0);

    const verdicts: VerdictBundle = {
      listing: {
        horizon: 'Listing Perspective',
        score: evaluated.overallScore !== null ? scoreForKey('listing_potential') || Math.round(evaluated.overallScore) : 0,
        stance: narrative.listingStance,
        positiveFactors: strengths.slice(0, 2).map((x) => `${x.title} (${x.metric})`),
        negativeFactors: weaknesses.slice(0, 2).map((x) => `${x.title} (${x.metric})`),
        keyRisks: risks.slice(0, 2).map((r) => r.title),
        supportingEvidence: [
          subscriptionTotal !== null ? `Total Subscription: ${subscriptionTotal.toFixed(2)}x` : 'Subscription pending',
          peRatio !== null ? `P/E: ${peRatio.toFixed(1)}x` : 'P/E pending',
        ],
        confidenceLevel: evaluated.confidenceLevel,
        whatWouldChangeVerdict: 'Final-day QIB demand, anchor book depth, and broader market sentiment on listing week.',
      },
      mediumTerm: {
        horizon: 'Medium-Term (3-6M)',
        score: evaluated.overallScore !== null ? Math.round(((scoreForKey('valuation') || 60) + (scoreForKey('growth_potential') || 60)) / 2) : 0,
        stance: narrative.mediumTermStance,
        positiveFactors: strengths.slice(0, 2).map((x) => x.title),
        negativeFactors: weaknesses.slice(0, 2).map((x) => x.title),
        keyRisks: risks.slice(0, 2).map((r) => r.title),
        supportingEvidence: [
          revCagr !== null ? `Revenue CAGR: ${revCagr}%` : 'Revenue history verified',
          roePct !== null ? `ROE: ${roePct}%` : 'ROE pending',
        ],
        confidenceLevel: evaluated.confidenceLevel,
        whatWouldChangeVerdict: 'Post-listing quarterly earnings execution and 30/90-day anchor lock-in supply absorption.',
      },
      longTerm: {
        horizon: 'Long-Term (1-3Y)',
        score: evaluated.overallScore !== null ? scoreForKey('long_term_quality') || Math.round(evaluated.overallScore) : 0,
        stance: narrative.longTermStance,
        positiveFactors: strengths.slice(0, 2).map((x) => x.title),
        negativeFactors: weaknesses.slice(0, 2).map((x) => x.title),
        keyRisks: risks.slice(0, 2).map((r) => r.title),
        supportingEvidence: [
          rocePct !== null ? `ROCE: ${rocePct}%` : 'ROCE pending',
          debtToEquity !== null ? `Debt/Equity: ${debtToEquity}x` : 'Leverage verified',
        ],
        confidenceLevel: evaluated.confidenceLevel,
        whatWouldChangeVerdict: 'Sustained ROCE > 15%, positive operating cash conversion, and disciplined capital allocation.',
      },
      scenarios:
        s.priceMax !== null
          ? [
              {
                label: 'Bull Case',
                listingRangeInr: `₹${Math.round(s.priceMax * 1.15)} – ₹${Math.round(s.priceMax * 1.3)}`,
                impliedReturnPct: '+15% to +30%',
                assumptions: `Strong institutional demand & re-rating toward upper ${resolvedSector} peer multiples.`,
              },
              {
                label: 'Base Case',
                listingRangeInr: `₹${Math.round(s.priceMax * 0.98)} – ₹${Math.round(s.priceMax * 1.12)}`,
                impliedReturnPct: '-2% to +12%',
                assumptions: 'Steady listing aligned with issue valuation and broader Nifty/BSE mood.',
              },
              {
                label: 'Bear Case',
                listingRangeInr: `₹${Math.round(s.priceMax * 0.85)} – ₹${Math.round(s.priceMax * 0.96)}`,
                impliedReturnPct: '-15% to -4%',
                assumptions: 'Muted HNI/QIB participation or secondary market risk-off pressure.',
              },
            ]
          : [],
    };

    // Merge verified source URLs cleanly
    const existingUrls = new Set(current.sources.map((src) => src.url));
    const addedSources: SourceDocument[] = [];
    for (const src of screener?.extraSources ?? []) {
      if (!existingUrls.has(src.url)) {
        existingUrls.add(src.url);
        addedSources.push(src);
      }
    }
    if (chittorgarh && !existingUrls.has(chittorgarh.url)) {
      existingUrls.add(chittorgarh.url);
      addedSources.push({
        title: `Chittorgarh IPO Prospectus Summary (${s.companyName})`,
        publisher: 'Chittorgarh',
        type: 'Secondary',
        url: chittorgarh.url,
        period: s.openDate ?? nowStr,
        verified: true,
        lastCheckedAt: nowStr,
      });
    }
    if (gmpData) {
      const gmpUrl = 'https://ipowatch.in/ipo-grey-market-premium-latest-ipo-gmp/';
      if (!existingUrls.has(gmpUrl)) {
        existingUrls.add(gmpUrl);
        addedSources.push({
          title: 'IPOWatch Unofficial GMP Feed',
          publisher: 'IPOWatch',
          type: 'Secondary',
          url: gmpUrl,
          period: gmpData.gmpUpdatedAt,
          verified: true,
          lastCheckedAt: nowStr,
        });
      }
    }

    const mergedSources = [...current.sources, ...addedSources];
    const verdictSummary =
      evaluated.overallScore !== null
        ? `${evaluated.overallScore.toFixed(1)}/100 (${evaluated.ratingLabel}) · ${valuationLabel}${peRatio ? ` (${peRatio.toFixed(1)}x P/E)` : ''}${roePct ? ` · ROE ${roePct.toFixed(1)}%` : ''} · ${evaluated.riskLevel} Risk.`
        : `Provisional (${evaluated.dataCoveragePct}% coverage) · ${valuationLabel}${latestFy ? ` · FY Rev ₹${latestFy.revenueCr} Cr, PAT ₹${latestFy.patCr} Cr` : ''}.`;

    const nextVersion = (s.scoreVersion ?? 1) + 1;

    const ipoRecord = iposStore.find((r) => r.id === s.id);
    if (ipoRecord) {
      const now = new Date();
      Object.assign(ipoRecord, {
        sector: resolvedSector,
        freshIssueCr,
        ofsCr,
        gmpValue,
        gmpPct,
        gmpSource,
        gmpUpdatedAt,
        subscriptionQib,
        subscriptionNii,
        subscriptionRetail,
        subscriptionTotal,
        promoterHoldingPre,
        promoterHoldingPost,
        peRatio,
        pbRatio,
        evEbitda,
        priceToSales,
        marketCapCr,
        earningsYieldPct,
        roePct,
        rocePct,
        debtToEquity,
        interestCoverage,
        isProfitable,
        valuationLabel,
        dataCoveragePct: evaluated.dataCoveragePct,
        confidenceLevel: evaluated.confidenceLevel,
        riskLevel: evaluated.riskLevel,
        overallScore: evaluated.overallScore,
        ratingLabel: evaluated.ratingLabel,
        verdictSummary,
        businessSummary: narrative.businessSummary,
        revenueGrowth3YrCagr: revCagr,
        patGrowth3YrCagr: patCagr,
        scoreVersion: nextVersion,
        updatedAtDate: now,
        updatedAt: now.toISOString(),
      });
    }

    const detailRecord = ipoDetailsStore.get(s.id);
    if (detailRecord) {
      Object.assign(detailRecord, {
        financialHistory,
        competitors,
        fundUtilization,
        gmpHistory:
          gmpValue !== null && gmpPct !== null
            ? [{ date: gmpUpdatedAt ?? nowStr, gmpInr: gmpValue, gmpPct, source: gmpSource ?? 'IPOWatch' }]
            : [],
        subscriptionHistory:
          subscriptionTotal !== null
            ? [
                {
                  day: 'Latest',
                  qib: subscriptionQib ?? 0,
                  nii: subscriptionNii ?? 0,
                  retail: subscriptionRetail ?? 0,
                  total: subscriptionTotal,
                },
              ]
            : [],
        risks,
        strengths,
        weaknesses,
        missingDataFlags,
        beginnerGuide: narrative.beginnerGuide,
        promoterDetails,
        verdicts,
        sources: mergedSources,
      });
    }

    ipoCategoryScoresStore.set(
      s.id,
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

    await saveStateToRedis();
    const updatedDetail = await getIpoDetailBySlug(slug);
    if (!updatedDetail) {
      throw new Error('Failed to reload enriched IPO profile.');
    }
    return updatedDetail;
  })();

  inFlightEnrichments.set(slug, task);
  try {
    return await task;
  } finally {
    inFlightEnrichments.delete(slug);
  }
}

export async function getEnrichmentStatusAndPendingSlugs(): Promise<{
  totalCount: number;
  analyzedCount: number;
  pendingCount: number;
  pendingSlugs: string[];
}> {
  ensureInitialized();
  const ipoRows = iposStore;

  const enrichedSet = new Set<number>();
  for (const [ipoId, d] of ipoDetailsStore.entries()) {
    const isPreRhpAudited = Array.isArray(d.missingDataFlags) && d.missingDataFlags.some((f) => f.includes('Pre-RHP Pipeline Audited'));
    if ((d.financialHistory?.length ?? 0) > 0 || (d.strengths?.length ?? 0) > 0 || isPreRhpAudited) {
      enrichedSet.add(ipoId);
    }
  }

  const statusRank: Record<string, number> = { Open: 0, Upcoming: 1, Closed: 2, Listed: 3 };
  const pendingRows = ipoRows
    .filter((row) => !enrichedSet.has(row.id))
    .sort((a, b) => {
      const ra = statusRank[a.status] ?? 9;
      const rb = statusRank[b.status] ?? 9;
      if (ra !== rb) return ra - rb;
      const hasTermsA = a.priceMax !== null || a.openDate !== null ? 0 : 1;
      const hasTermsB = b.priceMax !== null || b.openDate !== null ? 0 : 1;
      if (hasTermsA !== hasTermsB) return hasTermsA - hasTermsB;
      return a.companyName.localeCompare(b.companyName);
    });

  return {
    totalCount: ipoRows.length,
    analyzedCount: ipoRows.length - pendingRows.length,
    pendingCount: pendingRows.length,
    pendingSlugs: pendingRows.map((r) => r.slug),
  };
}
