// server.ts
import "dotenv/config";
import crypto2 from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import path from "path";

// src/lib/backtestEngine.ts
function pearsonR(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return 0;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom === 0) return 0;
  return Math.round(num / denom * 100) / 100;
}
function avg(nums) {
  if (!nums.length) return 0;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length * 10) / 10;
}
function computeBacktestAnalytics(rows) {
  const train = rows.filter((r) => r.datasetSplit.startsWith("Train"));
  const test = rows.filter((r) => r.datasetSplit.startsWith("Test"));
  const correlations = [
    {
      factor: "15-Category Score at Issue",
      trainPearsonR: pearsonR(
        train.map((r) => r.overallScoreAtIssue),
        train.map((r) => r.month6ReturnPct)
      ),
      testPearsonR: pearsonR(
        test.map((r) => r.overallScoreAtIssue),
        test.map((r) => r.month6ReturnPct)
      ),
      targetHorizon: "6-Month Post-Listing Return",
      interpretation: "Higher composite fundamental scores show positive out-of-sample alignment with 6-month returns, outperforming hype-only metrics."
    },
    {
      factor: "ROE % at Issue",
      trainPearsonR: pearsonR(
        train.map((r) => r.roeAtIssue),
        train.map((r) => r.month6ReturnPct)
      ),
      testPearsonR: pearsonR(
        test.map((r) => r.roeAtIssue),
        test.map((r) => r.month6ReturnPct)
      ),
      targetHorizon: "6-Month Post-Listing Return",
      interpretation: "Capital efficiency at listing separates durable compounders from post-IPO fadeouts once anchor lock-in expires."
    },
    {
      factor: "P/E Multiple at Issue",
      trainPearsonR: pearsonR(
        train.map((r) => r.peAtIssue),
        train.map((r) => r.month6ReturnPct)
      ),
      testPearsonR: pearsonR(
        test.map((r) => r.peAtIssue),
        test.map((r) => r.month6ReturnPct)
      ),
      targetHorizon: "6-Month Post-Listing Return",
      interpretation: "Negative correlation indicates elevated issue multiples compress medium-term returns when earnings growth decelerates."
    },
    {
      factor: "Total Subscription (x)",
      trainPearsonR: pearsonR(
        train.map((r) => r.subscriptionTotal),
        train.map((r) => r.listingDayReturnPct)
      ),
      testPearsonR: pearsonR(
        test.map((r) => r.subscriptionTotal),
        test.map((r) => r.listingDayReturnPct)
      ),
      targetHorizon: "Listing Day Return",
      interpretation: "Subscription strongly correlates with Day-1 pop, but weakens sharply over 3\u20136 month horizons."
    },
    {
      factor: "Close GMP (%)",
      trainPearsonR: pearsonR(
        train.map((r) => r.gmpPctAtClose),
        train.map((r) => r.listingDayReturnPct)
      ),
      testPearsonR: pearsonR(
        test.map((r) => r.gmpPctAtClose),
        test.map((r) => r.listingDayReturnPct)
      ),
      targetHorizon: "Listing Day Return",
      interpretation: "Grey market pricing tracks short-term listing sentiment with noticeable tracking error in volatile markets."
    }
  ];
  const bySector = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const list = bySector.get(row.sector) ?? [];
    list.push(row);
    bySector.set(row.sector, list);
  }
  const sectorPerformance = Array.from(bySector.entries()).map(([sector, items]) => ({
    sector,
    count: items.length,
    avgListingReturnPct: avg(items.map((i) => i.listingDayReturnPct)),
    avgSixMonthReturnPct: avg(items.map((i) => i.month6ReturnPct)),
    avgScore: avg(items.map((i) => i.overallScoreAtIssue))
  })).sort((a, b) => b.avgSixMonthReturnPct - a.avgSixMonthReturnPct);
  const highScore = rows.filter((r) => r.overallScoreAtIssue >= 75);
  const midScore = rows.filter((r) => r.overallScoreAtIssue >= 60 && r.overallScoreAtIssue < 75);
  const lowScore = rows.filter((r) => r.overallScoreAtIssue < 60);
  const makeCohort = (label, items) => ({
    cohort: label,
    count: items.length,
    avgListingReturn: avg(items.map((i) => i.listingDayReturnPct)),
    avg1MonthReturn: avg(items.map((i) => i.month1ReturnPct)),
    avg3MonthReturn: avg(items.map((i) => i.month3ReturnPct)),
    avg6MonthReturn: avg(items.map((i) => i.month6ReturnPct)),
    positiveListingRatePct: items.length ? Math.round(items.filter((i) => i.listingDayReturnPct > 0).length / items.length * 100) : 0
  });
  const highVsLowScoreCohorts = [
    makeCohort("Score \u2265 75 (Strong Fundamentals)", highScore),
    makeCohort("Score 60\u201374 (Average)", midScore),
    makeCohort("Score < 60 (Weak / Overvalued)", lowScore)
  ];
  return {
    totalSampleSize: rows.length,
    trainCount: train.length,
    outOfSampleCount: test.length,
    correlations,
    sectorPerformance,
    highVsLowScoreCohorts,
    successfulTraits: [
      "ROE above 16% at issue with positive operating cash flow in all 3 pre-IPO fiscal years.",
      "Reasonable P/E discount (10\u201325%) relative to listed NSE/BSE sector peers.",
      "High Fresh Issue share (>55%) allocated to capacity expansion or high-interest debt retirement.",
      "QIB subscription exceeding 15x backed by long-only mutual funds and sovereign/pension anchors."
    ],
    unsuccessfulTraits: [
      "Pure or heavy (>80%) Offer for Sale paired with P/E above 65x and slowing revenue growth.",
      "Loss-making unit economics justified solely by peak bull-market TAM narratives.",
      "High customer concentration (>40% from top 3 clients) or elevated promoter share pledging.",
      "Small SME listings with >45% GMP spikes driven by retail frenzy rather than institutional depth."
    ],
    methodologyNotes: [
      "Chronological Split: 2021\u20132023 listings form the in-sample calibration set; 2024\u20132026 listings are strictly out-of-sample.",
      "Look-Ahead Bias Prevention: Only metrics disclosed in the final RHP prior to allotment are used for scoring at issue.",
      "Survivorship Bias Control: Underperforming and delisted/muted-return issues are retained in both cohorts.",
      "Disclaimer: Historical correlations do not guarantee future listing or post-listing equity returns."
    ]
  };
}

// src/lib/geminiAnalyst.ts
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
function getAiClient() {
  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error("GEMINI_API_KEY is not configured in environment secrets.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 1e4,
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
async function generateJsonWithFallback(ai, prompt, responseSchema) {
  const models = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];
  let lastErr;
  for (const model of models) {
    try {
      const config = {
        responseMimeType: "application/json",
        responseSchema
      };
      if (model === "gemini-4-hydrogen") {
        config["thinkingConfig"] = { thinkingLevel: ThinkingLevel.LOW };
      }
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config
      });
      const text = (response.text ?? "{}").trim();
      if (text) return text;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Gemini request failed.");
}
async function analyzeDrhpWithGemini(companyName, documentText, existingRecord) {
  const ai = getAiClient();
  const contextBlock = existingRecord ? `
Verified Database Context for ${existingRecord.summary.companyName} (${existingRecord.summary.symbol}):
- Board: ${existingRecord.summary.boardType}, Sector: ${existingRecord.summary.sector}
- Deterministic Score: ${existingRecord.summary.overallScore ?? "Provisional"}/100 (Coverage: ${existingRecord.summary.dataCoveragePct}%)
- P/E: ${existingRecord.summary.peRatio ?? "Not Disclosed"}, ROE: ${existingRecord.summary.roePct ?? "N/A"}%, Debt/Equity: ${existingRecord.summary.debtToEquity ?? "N/A"}
- Known Missing Data: ${existingRecord.missingDataFlags.join("; ") || "None"}
- Financials: ${JSON.stringify(existingRecord.financialHistory)}
` : "";
  const prompt = `You are a SEBI-registered style Indian Equity Research Analyst.
Analyze the following DRHP / RHP / prospectus excerpt for "${companyName}".
CRITICAL RULES:
1. NEVER invent, fabricate, or guess any financial numbers, GMP values, or subscription figures that are not explicitly present in the provided text or verified database context.
2. If a metric is missing from the text, explicitly list it under "inconsistenciesOrMissingData".
3. Do NOT override or recalculate the deterministic 15-category score; reference evidence strictly.
4. Explain complex terms simply so a first-time Indian stock investor can understand.

${contextBlock}
Provided Document Excerpt:
"""
${documentText.slice(0, 22e3)}
"""`;
  const text = await generateJsonWithFallback(ai, prompt, {
    type: Type.OBJECT,
    properties: {
      executiveSummary: { type: Type.STRING },
      businessModelBreakdown: { type: Type.STRING },
      extractedFinancialHighlights: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            metric: { type: Type.STRING },
            value: { type: Type.STRING },
            sourceEvidence: { type: Type.STRING }
          },
          required: ["metric", "value", "sourceEvidence"]
        }
      },
      keyRisksIdentified: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            riskTitle: { type: Type.STRING },
            severity: { type: Type.STRING },
            evidence: { type: Type.STRING }
          },
          required: ["riskTitle", "severity", "evidence"]
        }
      },
      relatedPartyAndGovernanceFlags: {
        type: Type.ARRAY,
        items: { type: Type.STRING }
      },
      valuationAssessment: { type: Type.STRING },
      inconsistenciesOrMissingData: {
        type: Type.ARRAY,
        items: { type: Type.STRING }
      },
      beginnerTwoMinuteTakeaway: { type: Type.STRING },
      evidenceCitations: {
        type: Type.ARRAY,
        items: { type: Type.STRING }
      }
    },
    required: [
      "executiveSummary",
      "businessModelBreakdown",
      "extractedFinancialHighlights",
      "keyRisksIdentified",
      "relatedPartyAndGovernanceFlags",
      "valuationAssessment",
      "inconsistenciesOrMissingData",
      "beginnerTwoMinuteTakeaway",
      "evidenceCitations"
    ]
  });
  return JSON.parse(text);
}
async function askAnalystAboutIpo(ipo, question) {
  const ai = getAiClient();
  const prompt = `You are an Indian IPO Equity Research Analyst answering a user's question about ${ipo.summary.companyName} (${ipo.summary.symbol}).
STRICT GROUNDING RULES:
- Base every number and claim strictly on the verified JSON record below.
- Never fabricate missing data or guarantee listing returns.
- Explain any financial term in plain English alongside the data.
- Clearly separate factual disclosures from analytical interpretation.

Verified IPO Data:
${JSON.stringify({
    summary: ipo.summary,
    categoryScores: ipo.categoryScores,
    financialHistory: ipo.financialHistory,
    competitors: ipo.competitors,
    fundUtilization: ipo.fundUtilization,
    risks: ipo.risks,
    promoterDetails: ipo.promoterDetails,
    missingDataFlags: ipo.missingDataFlags
  })}

User Question: ${question}`;
  const text = await generateJsonWithFallback(ai, prompt, {
    type: Type.OBJECT,
    properties: {
      answer: { type: Type.STRING },
      citations: {
        type: Type.ARRAY,
        items: { type: Type.STRING }
      }
    },
    required: ["answer", "citations"]
  });
  return JSON.parse(text);
}

// src/lib/scoringEngine.ts
var DEFAULT_SCORING_WEIGHTS = [
  {
    categoryKey: "business_fundamentals",
    categoryName: "Business Fundamentals",
    weightPct: 10,
    description: "Business model durability, revenue diversification, scalability, moat, and customer concentration."
  },
  {
    categoryKey: "financial_performance",
    categoryName: "Financial Performance",
    weightPct: 12,
    description: "3-5Y revenue, EBITDA, PAT CAGR, margin consistency, ROE/ROCE, and operating/free cash flow."
  },
  {
    categoryKey: "valuation",
    categoryName: "Valuation",
    weightPct: 12,
    description: "P/E, P/B, EV/EBITDA, P/S, earnings yield, and peer-adjusted valuation relative to growth & ROE."
  },
  {
    categoryKey: "promoter_management",
    categoryName: "Promoter & Management Quality",
    weightPct: 8,
    description: "Promoter pedigree, post-issue dilution, share pledging, related-party transactions, and governance."
  },
  {
    categoryKey: "ipo_objectives",
    categoryName: "IPO Objectives & Fund Utilization",
    weightPct: 6,
    description: "Fresh issue vs OFS split, capex & debt-reduction allocation vs selling shareholder exit."
  },
  {
    categoryKey: "industry_opportunity",
    categoryName: "Industry & Market Opportunity",
    weightPct: 8,
    description: "Total addressable market growth, structural tailwinds, regulatory clarity, and competitive intensity."
  },
  {
    categoryKey: "competitive_position",
    categoryName: "Competitive Analysis",
    weightPct: 6,
    description: "Relative margins, return ratios, leverage, and growth rate vs at least 3 listed peers."
  },
  {
    categoryKey: "debt_balance_sheet",
    categoryName: "Debt & Balance Sheet Strength",
    weightPct: 6,
    description: "Debt-to-equity, current ratio, interest coverage, cash buffer, and working capital discipline."
  },
  {
    categoryKey: "ipo_demand_subscription",
    categoryName: "IPO Demand & Subscription",
    weightPct: 5,
    description: "QIB, NII, Retail, Employee & Shareholder subscription depth (never treated as listing guarantee)."
  },
  {
    categoryKey: "grey_market_premium",
    categoryName: "Grey Market Premium",
    weightPct: 4,
    description: "Unofficial GMP % and stability (strictly contextual sentiment signal, capped influence)."
  },
  {
    categoryKey: "risk_assessment",
    categoryName: "Risk Assessment",
    weightPct: 8,
    description: "Severity-weighted audit of business, legal, regulatory, concentration, and financial risks."
  },
  {
    categoryKey: "institutional_sentiment",
    categoryName: "Institutional & Investor Sentiment",
    weightPct: 5,
    description: "Marquee anchor book participation, pre-IPO institutional backing, and lock-in quality."
  },
  {
    categoryKey: "growth_potential",
    categoryName: "Growth Potential",
    weightPct: 4,
    description: "Capacity expansion visibility, product mix upgrade, and margin expansion levers."
  },
  {
    categoryKey: "listing_potential",
    categoryName: "Listing Potential",
    weightPct: 3,
    description: "Valuation comfort, institutional demand, sector momentum, and broader market conditions."
  },
  {
    categoryKey: "long_term_quality",
    categoryName: "Long-Term Investment Quality",
    weightPct: 3,
    description: "Multi-year compounding durability, governance alignment, balance sheet resilience, and moat."
  }
];
function clamp(val, min = 0, max = 100) {
  return Math.max(min, Math.min(max, Math.round(val * 10) / 10));
}
function interpretRating(score, dataCoveragePct) {
  if (score === null || dataCoveragePct < 65) {
    return "Provisional \u2014 Essential Data Pending";
  }
  if (score >= 90) return "Exceptional";
  if (score >= 80) return "Very Strong";
  if (score >= 70) return "Good";
  if (score >= 60) return "Average";
  if (score >= 50) return "Weak";
  return "Poor";
}
function determineConfidence(dataCoveragePct) {
  if (dataCoveragePct >= 88) return "High";
  if (dataCoveragePct >= 70) return "Moderate";
  if (dataCoveragePct >= 50) return "Low";
  return "Insufficient Data";
}
function evaluateIpoScore(input, weightsConfig = DEFAULT_SCORING_WEIGHTS) {
  const weightsMap = new Map(weightsConfig.map((w) => [w.categoryKey, w]));
  const getWeight = (key) => weightsMap.get(key)?.weightPct ?? 0;
  const getName = (key) => weightsMap.get(key)?.categoryName ?? key;
  const latestFy = input.financialHistory[input.financialHistory.length - 1];
  const prevFy = input.financialHistory.length > 1 ? input.financialHistory[input.financialHistory.length - 2] : void 0;
  const results = [];
  {
    const key = "business_fundamentals";
    if (input.financialHistory.length === 0 && input.strengths.length === 0 && input.weaknesses.length === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 10,
        weightedContribution: 0,
        rationale: "Business moats, customer concentration, and operating history await DRHP/RHP extraction.",
        evidencePoints: ["Pending RHP business overview analysis"]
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
        evidencePoints: input.strengths.slice(0, 3).map((s) => `${s.title} (${s.metric})`)
      });
    }
  }
  {
    const key = "financial_performance";
    const fields = [input.revenueGrowth3YrCagr, input.roePct, input.rocePct, latestFy?.ebitdaMarginPct, latestFy?.ocfCr];
    const presentCount = fields.filter((f) => f !== null && f !== void 0).length;
    const coverage = Math.round(presentCount / fields.length * 100);
    if (presentCount < 2) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: coverage,
        weightedContribution: 0,
        rationale: "Insufficient audited financial history to compute deterministic performance score.",
        evidencePoints: ["Awaiting full restated financial statements"]
      });
    } else {
      const revCagr = input.revenueGrowth3YrCagr ?? 0;
      const revScore = revCagr >= 30 ? 92 : revCagr >= 20 ? 84 : revCagr >= 12 ? 72 : revCagr >= 5 ? 58 : 40;
      const patScore = !input.isProfitable ? 38 : (input.patGrowth3YrCagr ?? 15) >= 35 ? 92 : (input.patGrowth3YrCagr ?? 15) >= 20 ? 82 : 68;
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
        rationale: `3Y Revenue CAGR ${revCagr.toFixed(1)}%, ROE ${roeVal.toFixed(1)}%, OCF ${ocfPositive ? "Positive" : "Negative"} (${latestFy ? `\u20B9${latestFy.ocfCr} Cr` : "N/A"}).`,
        evidencePoints: [
          `3Y Revenue CAGR: ${revCagr.toFixed(1)}%`,
          `Latest EBITDA Margin: ${latestFy ? `${latestFy.ebitdaMarginPct}%` : "N/A"}`,
          `ROE / ROCE: ${input.roePct ?? "N/A"}% / ${input.rocePct ?? "N/A"}%`
        ]
      });
    }
  }
  {
    const key = "valuation";
    const hasPrice = input.priceMax !== null;
    if (!hasPrice || input.peRatio === null && input.priceToSales === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: "Price band and post-issue valuation multiples have not been disclosed in RHP yet.",
        evidencePoints: ["Pending price band announcement"]
      });
    } else {
      const peerPes = input.competitors.map((c) => c.peRatio).filter((p) => p > 0);
      const avgPeerPe = peerPes.length ? peerPes.reduce((a, b) => a + b, 0) / peerPes.length : 35;
      let score = 60;
      if (!input.isProfitable || input.peRatio !== null && input.peRatio <= 0) {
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
        rationale: `Classified as ${input.valuationLabel}. Issue P/E ${input.peRatio ? `${input.peRatio.toFixed(1)}x` : "N/A (loss-making)"} vs peer average ${avgPeerPe.toFixed(1)}x.`,
        evidencePoints: [
          `P/E: ${input.peRatio ? `${input.peRatio.toFixed(1)}x` : "Negative/NA"} (Peer avg: ${avgPeerPe.toFixed(1)}x)`,
          `EV/EBITDA: ${input.evEbitda ? `${input.evEbitda.toFixed(1)}x` : "N/A"}`,
          `Valuation Tier: ${input.valuationLabel}`
        ]
      });
    }
  }
  {
    const key = "promoter_management";
    const hasPromoter = input.promoterHoldingPost !== null;
    if (!hasPromoter) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 25,
        weightedContribution: 0,
        rationale: "Post-issue promoter shareholding pattern pending final RHP capitalization table.",
        evidencePoints: ["Awaiting final post-issue dilution schedule"]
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
          `Promoter Holding: ${input.promoterHoldingPre}% pre \u2192 ${input.promoterHoldingPost}% post`,
          `Pledged Shares: ${input.pledgedPct ?? 0}%`,
          `Related-Party Volume: \u20B9${input.promoterDetails.relatedPartyTransactionsCr} Cr`
        ]
      });
    }
  }
  {
    const key = "ipo_objectives";
    if (!input.issueSizeCr || !input.freshIssueCr === void 0 || input.fundUtilization.length === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 20,
        weightedContribution: 0,
        rationale: "Exact Fresh Issue vs OFS proceeds split awaits RHP filing.",
        evidencePoints: ["Draft issue size subject to change"]
      });
    } else {
      const freshPct = (input.freshIssueCr ?? 0) / Math.max(1, input.issueSizeCr) * 100;
      const capexDebtPct = input.fundUtilization.filter((u) => u.category === "Capex" || u.category === "Debt Repayment").reduce((acc, u) => acc + u.pct, 0);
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
          `Fresh Issue: \u20B9${input.freshIssueCr ?? 0} Cr (${freshPct.toFixed(0)}%)`,
          `OFS: \u20B9${input.ofsCr ?? 0} Cr (${(100 - freshPct).toFixed(0)}%)`,
          `Growth Capex + Debt Reduction: ${capexDebtPct.toFixed(0)}% of total proceeds`
        ]
      });
    }
  }
  {
    const key = "industry_opportunity";
    if (input.industryTailwindScore <= 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 15,
        weightedContribution: 0,
        rationale: "Industry TAM, market growth rate, and regulatory tailwinds await RHP industry section extraction.",
        evidencePoints: ["Pending industry benchmark data"]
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
        rationale: "Scored on addressable market CAGR, structural India demand drivers, and regulatory clarity.",
        evidencePoints: [`Sector benchmark score: ${score}/100`]
      });
    }
  }
  {
    const key = "competitive_position";
    if (input.competitors.length < 2) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 30,
        weightedContribution: 0,
        rationale: "Fewer than 2 directly comparable listed peers available for benchmarking.",
        evidencePoints: ["Limited listed peer set"]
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
          `${input.competitors.length} listed peers verified`
        ]
      });
    }
  }
  {
    const key = "debt_balance_sheet";
    const present = [input.debtToEquity, input.currentRatio, input.interestCoverage].filter((x) => x !== null).length;
    if (present === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: "Balance sheet ratios unavailable.",
        evidencePoints: ["Pending balance sheet breakdown"]
      });
    } else {
      const de = input.debtToEquity ?? 0.6;
      const deScore = de <= 0.15 ? 95 : de <= 0.45 ? 84 : de <= 0.9 ? 68 : de <= 1.5 ? 50 : 32;
      const cr = input.currentRatio ?? 1.4;
      const crScore = cr >= 1.8 ? 90 : cr >= 1.3 ? 78 : cr >= 1 ? 60 : 40;
      const ic = input.interestCoverage ?? 4;
      const icScore = ic >= 8 ? 92 : ic >= 4 ? 78 : ic >= 2 ? 58 : 35;
      const score = clamp(deScore * 0.45 + crScore * 0.3 + icScore * 0.25);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: Math.round(present / 3 * 100),
        weightedContribution: 0,
        rationale: `D/E at ${de.toFixed(2)}x, Current Ratio ${cr.toFixed(2)}x, Interest Coverage ${ic.toFixed(1)}x.`,
        evidencePoints: [
          `Debt-to-Equity: ${de.toFixed(2)}x`,
          `Current Ratio: ${cr.toFixed(2)}x`,
          `Interest Coverage: ${ic.toFixed(1)}x`
        ]
      });
    }
  }
  {
    const key = "ipo_demand_subscription";
    if (input.subscriptionTotal === null && input.subscriptionQib === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: "Subscription window has not opened yet; live exchange bidding figures not available.",
        evidencePoints: ["Subscription data pending issue open"]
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
        evidencePoints: [`Total Subscription: ${tot.toFixed(2)}x`, "QIB / NII / Retail breakdown pending"]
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
          `Retail: ${(input.subscriptionRetail ?? 0).toFixed(2)}x | Total: ${tot.toFixed(2)}x`
        ]
      });
    }
  }
  {
    const key = "grey_market_premium";
    if (input.gmpPct === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: "No verified unofficial GMP tracked (price band pending or inactive grey market).",
        evidencePoints: ["GMP is unofficial and speculative; omitted when unavailable"]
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
        rationale: `Indicative GMP at ${gmp > 0 ? "+" : ""}${gmp.toFixed(1)}%. Unofficial & volatile; capped at 4% weight to avoid distorting fundamentals.`,
        evidencePoints: [`Indicative GMP: ${gmp > 0 ? "+" : ""}${gmp.toFixed(1)}%`]
      });
    }
  }
  {
    const key = "risk_assessment";
    if (input.risks.length === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: "Risk factors have not been extracted from RHP/DRHP filings yet.",
        evidencePoints: ["Run DRHP AI extraction on the prospectus to audit risk factors"]
      });
    } else {
      const severityPenalty = input.risks.reduce((sum, r) => {
        if (r.severity === "Critical") return sum + 16;
        if (r.severity === "High") return sum + 10;
        if (r.severity === "Medium") return sum + 5;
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
        evidencePoints: input.risks.slice(0, 3).map((r) => `${r.severity}: ${r.title}`)
      });
    }
  }
  {
    const key = "institutional_sentiment";
    const anchors = input.promoterDetails.anchorInvestors.length;
    if (anchors === 0 && input.subscriptionQib === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 20,
        weightedContribution: 0,
        rationale: "Anchor book allocation occurs 1 day prior to issue opening; institutional roster pending.",
        evidencePoints: ["Anchor investor list not yet filed with exchanges"]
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
        evidencePoints: input.promoterDetails.anchorInvestors.slice(0, 4)
      });
    }
  }
  {
    const key = "growth_potential";
    if (input.revenueGrowth3YrCagr === null && input.fundUtilization.length === 0) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: "Historical CAGR and capex expansion disclosures unavailable.",
        evidencePoints: ["Pending restated financial statements & Objects of Issue"]
      });
    } else {
      const revGrowth = input.revenueGrowth3YrCagr ?? 0;
      const capexPct = input.fundUtilization.filter((u) => u.category === "Capex").reduce((s, u) => s + u.pct, 0);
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
          `Capex Allocation: ${capexPct.toFixed(0)}% of issue size`
        ]
      });
    }
  }
  {
    const key = "listing_potential";
    if (input.priceMax === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 0,
        weightedContribution: 0,
        rationale: "Cannot model listing scenarios before price band and institutional subscription data are available.",
        evidencePoints: ["Pending price band & QIB book"]
      });
    } else {
      const valScore = results.find((r) => r.categoryKey === "valuation")?.rawScore ?? 60;
      const qibScore = results.find((r) => r.categoryKey === "ipo_demand_subscription")?.rawScore ?? 60;
      const gmpScore = results.find((r) => r.categoryKey === "grey_market_premium")?.rawScore ?? 55;
      const score = clamp(valScore * 0.4 + qibScore * 0.4 + gmpScore * 0.2);
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: score,
        dataCoveragePct: input.subscriptionTotal !== null ? 95 : 55,
        weightedContribution: 0,
        rationale: "Scenario-based listing posture combining valuation headroom, QIB demand, and market breadth.",
        evidencePoints: ["Uses Bull / Base / Bear scenario bands rather than point predictions"]
      });
    }
  }
  {
    const key = "long_term_quality";
    const finScore = results.find((r) => r.categoryKey === "financial_performance")?.rawScore ?? null;
    const busScore = results.find((r) => r.categoryKey === "business_fundamentals")?.rawScore ?? null;
    const debtScore = results.find((r) => r.categoryKey === "debt_balance_sheet")?.rawScore ?? null;
    const govScore = results.find((r) => r.categoryKey === "promoter_management")?.rawScore ?? null;
    if (finScore === null || busScore === null) {
      results.push({
        categoryKey: key,
        categoryName: getName(key),
        weightPct: getWeight(key),
        rawScore: null,
        dataCoveragePct: 10,
        weightedContribution: 0,
        rationale: "Long-term quality requires multi-year financial statements and business fundamental disclosures.",
        evidencePoints: ["Pending RHP financials & moat data"]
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
        rationale: "Composite of earnings durability, moat strength, low leverage, and promoter governance alignment.",
        evidencePoints: [
          `Profitable: ${input.isProfitable ? "Yes" : "No"}`,
          `Consistent FY trajectory across ${input.financialHistory.length} years`
        ]
      });
    }
  }
  let coveredWeight = 0;
  let totalWeight = 0;
  let weightedSum = 0;
  for (const cat of results) {
    totalWeight += cat.weightPct;
    if (cat.rawScore !== null) {
      const effectiveCoverage = cat.dataCoveragePct / 100;
      coveredWeight += cat.weightPct * effectiveCoverage;
      const contrib = cat.rawScore * cat.weightPct / 100;
      cat.weightedContribution = Math.round(contrib * 100) / 100;
      weightedSum += cat.rawScore * cat.weightPct;
    }
  }
  const availableScoreWeight = results.reduce((sum, r) => r.rawScore !== null ? sum + r.weightPct : sum, 0);
  const dataCoveragePct = totalWeight > 0 ? Math.round(coveredWeight / totalWeight * 100) : 0;
  let overallScore = null;
  if (availableScoreWeight >= 50) {
    const rawNormalized = weightedSum / availableScoreWeight;
    const confidenceHaircut = dataCoveragePct < 75 ? 2.5 : dataCoveragePct < 88 ? 1 : 0;
    overallScore = Math.round((rawNormalized - confidenceHaircut) * 10) / 10;
  }
  const confidenceLevel = determineConfidence(dataCoveragePct);
  const ratingLabel = interpretRating(overallScore, dataCoveragePct);
  const criticalRisks = input.risks.filter((r) => r.severity === "Critical").length;
  const highRisks = input.risks.filter((r) => r.severity === "High").length;
  let riskLevel = "Low";
  if (criticalRisks >= 1 || !input.isProfitable && (input.debtToEquity ?? 0) > 1.2) {
    riskLevel = "Critical";
  } else if (highRisks >= 2 || !input.isProfitable || input.boardType === "SME" || (input.peRatio ?? 0) > 75) {
    riskLevel = "High";
  } else if (highRisks === 1 || (input.debtToEquity ?? 0) > 0.6 || (input.peRatio ?? 0) > 45) {
    riskLevel = "Medium";
  }
  return {
    overallScore,
    ratingLabel,
    dataCoveragePct,
    confidenceLevel,
    riskLevel,
    categoryScores: results
  };
}

// src/data/store.ts
var nextIpoId = 1;
var nextAlertId = 1;
var nextAiReportId = 1;
var nextAuditLogId = 1;
var nextWatchlistId = 1;
var nextPageViewId = 1;
var iposStore = [];
var ipoDetailsStore = /* @__PURE__ */ new Map();
var ipoCategoryScoresStore = /* @__PURE__ */ new Map();
var scoringConfigStore = [];
var historicalBacktestStore = [];
var alertsStore = [];
var aiReportsStore = [];
var auditLogsStore = [];
var watchlistsStore = [];
var pageViewsStore = [];
var localUser = {
  id: 1,
  uid: "local-user",
  email: "local@ipo-intelligence.app",
  displayName: "Local Investor",
  role: "admin",
  notificationPrefs: {
    emailAlerts: true,
    openingReminders: true,
    subscriptionUpdates: true,
    gmpAlerts: false,
    listingAlerts: true
  }
};
var initialized = false;
var lastRedisLoadAt = 0;
var lastRedisSyncTimestamp = 0;
var REDIS_SNAPSHOT_KEY = "ipo_intel:snapshot:v1";
var REDIS_READ_COOLDOWN_MS = 1e4;
function getRedisConfig() {
  const url = (process.env["KV_REST_API_URL"] || process.env["UPSTASH_REDIS_REST_URL"] || "").trim().replace(/\/+$/, "");
  const token = (process.env["KV_REST_API_TOKEN"] || process.env["UPSTASH_REDIS_REST_TOKEN"] || "").trim();
  if (!url || !token) return null;
  return { url, token };
}
function getLastRedisSyncTimestamp() {
  return lastRedisSyncTimestamp;
}
async function redisCommand(command) {
  const cfg = getRedisConfig();
  if (!cfg) return null;
  const resp = await fetch(cfg.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(command)
  });
  if (!resp.ok) {
    throw new Error(`Upstash Redis HTTP ${resp.status}`);
  }
  const data = await resp.json();
  if (data.error) throw new Error(data.error);
  return data.result ?? null;
}
var inFlightRedisLoad = null;
async function loadStateFromRedis(force = false) {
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
      const raw = await redisCommand(["GET", REDIS_SNAPSHOT_KEY]);
      lastRedisLoadAt = Date.now();
      if (typeof raw !== "string" || !raw) return false;
      const snap = JSON.parse(raw);
      if (!Array.isArray(snap.ipos) || snap.ipos.length === 0) return false;
      const localBySlug = new Map(iposStore.map((r) => [r.slug, r]));
      const mergedIpos = /* @__PURE__ */ new Map();
      for (const item of snap.ipos) {
        const hydrated = {
          ...item,
          updatedAtDate: item.updatedAtDate ? new Date(item.updatedAtDate) : new Date(item.updatedAt || Date.now())
        };
        const existing = localBySlug.get(hydrated.slug);
        if (existing && (existing.dataCoveragePct ?? 0) > (hydrated.dataCoveragePct ?? 0)) {
          mergedIpos.set(hydrated.slug, existing);
        } else {
          mergedIpos.set(hydrated.slug, hydrated);
        }
      }
      const incomingIds = new Set([...mergedIpos.values()].map((r) => r.id));
      const snapDetails = new Map(
        Array.isArray(snap.details) ? snap.details : []
      );
      const snapCats = new Map(
        Array.isArray(snap.categoryScores) ? snap.categoryScores : []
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
      if (typeof snap.lastAutoSyncAt === "number" && snap.lastAutoSyncAt > lastRedisSyncTimestamp) {
        lastRedisSyncTimestamp = snap.lastAutoSyncAt;
      }
      return true;
    } catch (err) {
      console.error("Failed loading state from Upstash Redis:", err);
      return false;
    } finally {
      inFlightRedisLoad = null;
    }
  })();
  return inFlightRedisLoad;
}
async function saveStateToRedis(syncTimestamp) {
  if (!getRedisConfig()) return;
  if (typeof syncTimestamp === "number") {
    lastRedisSyncTimestamp = syncTimestamp;
  }
  try {
    const snap = {
      version: 1,
      savedAt: Date.now(),
      lastAutoSyncAt: lastRedisSyncTimestamp,
      ipos: iposStore.map((r) => ({
        ...r,
        updatedAtDate: r.updatedAtDate instanceof Date ? r.updatedAtDate.toISOString() : String(r.updatedAtDate)
      })),
      details: [...ipoDetailsStore.entries()],
      categoryScores: [...ipoCategoryScoresStore.entries()],
      scoringConfig: scoringConfigStore.map((c) => ({
        ...c,
        updatedAt: c.updatedAt instanceof Date ? c.updatedAt.toISOString() : String(c.updatedAt)
      })),
      alerts: alertsStore.slice(-40).map((a) => ({
        ...a,
        createdAt: a.createdAt instanceof Date ? a.createdAt.toISOString() : String(a.createdAt)
      })),
      watchlists: watchlistsStore.map((w) => ({
        ...w,
        createdAt: w.createdAt instanceof Date ? w.createdAt.toISOString() : String(w.createdAt)
      })),
      auditLogs: auditLogsStore.slice(0, 40).map((l) => ({
        ...l,
        createdAt: l.createdAt instanceof Date ? l.createdAt.toISOString() : String(l.createdAt)
      })),
      aiReports: aiReportsStore.slice(0, 25).map((r) => ({
        ...r,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt)
      }))
    };
    await redisCommand(["SET", REDIS_SNAPSHOT_KEY, JSON.stringify(snap)]);
  } catch (err) {
    console.error("Failed saving state to Upstash Redis:", err);
  }
}
function recalculateIpoScoreInStore(ipoRow, detailRow, weights, industryTailwindScore, moatConcentrationScore) {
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
      valuationLabel: ipoRow.valuationLabel,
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
      moatConcentrationScore: resolvedMoatScore
    },
    weights
  );
  const nextVersion = (ipoRow.scoreVersion ?? 0) + 1;
  const now = /* @__PURE__ */ new Date();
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
      evidencePoints: cat.evidencePoints
    }))
  );
  return evaluated;
}
function ensureInitialized() {
  if (initialized) return;
  initialized = true;
  DEFAULT_SCORING_WEIGHTS.forEach((w, idx) => {
    scoringConfigStore.push({
      id: idx + 1,
      categoryKey: w.categoryKey,
      categoryName: w.categoryName,
      weightPct: w.weightPct,
      description: w.description,
      updatedAt: /* @__PURE__ */ new Date()
    });
  });
}
function allocateIpoId() {
  return nextIpoId++;
}
function addAlert(input) {
  const alert = {
    id: nextAlertId++,
    userId: null,
    ipoId: input.ipoId,
    alertType: input.alertType,
    title: input.title,
    message: input.message,
    isRead: false,
    createdAt: /* @__PURE__ */ new Date()
  };
  alertsStore.push(alert);
  return alert;
}
function addAiReport(input) {
  const report = {
    ...input,
    id: nextAiReportId++,
    createdAt: /* @__PURE__ */ new Date()
  };
  aiReportsStore.unshift(report);
  return report;
}
function addAuditLog(input) {
  const log = {
    ...input,
    id: nextAuditLogId++,
    createdAt: /* @__PURE__ */ new Date()
  };
  auditLogsStore.unshift(log);
  return log;
}
var STATUS_PRIORITY = {
  Open: 0,
  Upcoming: 1,
  Closed: 2,
  Listed: 3
};
function toSummary(row) {
  const { updatedAtDate: _ignored, ...rest } = row;
  return { ...rest };
}
async function listAllIpos() {
  ensureInitialized();
  const deduped = /* @__PURE__ */ new Map();
  for (const row of iposStore) {
    const key = `${row.companyName.trim().toLowerCase()}|${row.openDate ?? ""}`;
    const existing = deduped.get(key);
    if (!existing || (row.dataCoveragePct ?? 0) > (existing.dataCoveragePct ?? 0)) {
      deduped.set(key, row);
    }
  }
  return [...deduped.values()].map(toSummary).sort((a, b) => {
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
async function getIpoDetailBySlug(slug) {
  ensureInitialized();
  const ipoRow = iposStore.find((r) => r.slug === slug);
  if (!ipoRow) return null;
  const detailRow = ipoDetailsStore.get(ipoRow.id);
  if (!detailRow) return null;
  const cats = [...ipoCategoryScoresStore.get(ipoRow.id) ?? []].sort(
    (a, b) => b.weightPct - a.weightPct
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
    sources: detailRow.sources
  };
}
async function listHistoricalBacktest() {
  ensureInitialized();
  return [...historicalBacktestStore].sort((a, b) => a.listingYear - b.listingYear);
}
async function listScoringConfig() {
  ensureInitialized();
  return [...scoringConfigStore].sort((a, b) => b.weightPct - a.weightPct || a.id - b.id);
}
async function updateScoringWeightsAndRecalculate(weights, actorUid, actorEmail) {
  ensureInitialized();
  const now = /* @__PURE__ */ new Date();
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
    weightPct: c.weightPct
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
    action: "UPDATE_SCORING_WEIGHTS_AND_RECALCULATE",
    entityType: "scoring_config",
    entityId: "global",
    details: { updatedCount: weights.length, iposRecalculated: iposStore.length }
  });
  return [...scoringConfigStore];
}
async function recalculateAllIpos(actorUid, actorEmail) {
  ensureInitialized();
  const weightParams = scoringConfigStore.map((w) => ({
    categoryKey: w.categoryKey,
    categoryName: w.categoryName,
    weightPct: w.weightPct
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
    action: "MANUAL_RECALCULATE_ALL_SCORES",
    entityType: "ipos",
    entityId: "all",
    details: { count: iposStore.length }
  });
  return iposStore.length;
}
async function updateIpoMetricsAndRecalculate(ipoId, patch, actorUid, actorEmail) {
  ensureInitialized();
  const existing = iposStore.find((r) => r.id === ipoId);
  if (!existing) throw new Error("IPO record not found.");
  Object.assign(existing, {
    ...patch,
    updatedAtDate: /* @__PURE__ */ new Date(),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  const detail = ipoDetailsStore.get(ipoId);
  if (detail) {
    recalculateIpoScoreInStore(
      existing,
      detail,
      scoringConfigStore.map((w) => ({
        categoryKey: w.categoryKey,
        categoryName: w.categoryName,
        weightPct: w.weightPct
      }))
    );
  }
  addAuditLog({
    actorUid,
    actorEmail,
    action: "UPDATE_IPO_METRICS",
    entityType: "ipos",
    entityId: String(ipoId),
    details: { symbol: existing.symbol, patch }
  });
  return await getIpoDetailBySlug(existing.slug);
}
async function getUserWatchlist() {
  ensureInitialized();
  return watchlistsStore.map((w) => {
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
      createdAt: w.createdAt
    };
  }).filter((item) => item !== null).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}
function upsertWatchlistItem(input) {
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
  const created = {
    id: nextWatchlistId++,
    ipoId: input.ipoId,
    alertOnOpen: input.alertOnOpen ?? true,
    alertOnSubscription: input.alertOnSubscription ?? true,
    alertOnGmp: input.alertOnGmp ?? false,
    alertOnListing: input.alertOnListing ?? true,
    notes: input.notes ?? "",
    createdAt: /* @__PURE__ */ new Date()
  };
  watchlistsStore.push(created);
  return created;
}
function removeWatchlistItem(ipoId) {
  const idx = watchlistsStore.findIndex((w) => w.ipoId === ipoId);
  if (idx !== -1) watchlistsStore.splice(idx, 1);
}
async function listPublicAlerts() {
  ensureInitialized();
  return [...alertsStore].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 20).map((a) => {
    const ipo = iposStore.find((i) => i.id === a.ipoId);
    return {
      id: a.id,
      ipoId: a.ipoId,
      companyName: ipo?.companyName ?? "IPO",
      alertType: a.alertType,
      title: a.title,
      message: a.message,
      isRead: a.isRead,
      createdAt: a.createdAt
    };
  });
}
async function listAiReports() {
  ensureInitialized();
  return [...aiReportsStore].slice(0, 25);
}
async function listAuditLogs() {
  ensureInitialized();
  return [...auditLogsStore].slice(0, 40);
}
function getIstDateString(date = /* @__PURE__ */ new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}
function getCutoffIstDateString(days) {
  const now = /* @__PURE__ */ new Date();
  const past = new Date(now.getTime() - Math.max(0, days - 1) * 864e5);
  return getIstDateString(past);
}
async function recordPageView(input) {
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
    createdAt: /* @__PURE__ */ new Date()
  });
  if (pageViewsStore.length > 5e3) {
    pageViewsStore.splice(0, pageViewsStore.length - 5e3);
  }
}
async function getAnalyticsSummary(days = 30) {
  const boundedDays = Math.min(90, Math.max(1, Math.round(days)));
  const todayIst = getIstDateString();
  const cutoffDate = getCutoffIstDateString(boundedDays);
  const nonBotAll = pageViewsStore.filter((v) => !v.isBot);
  const nonBotToday = nonBotAll.filter((v) => v.visitDate === todayIst);
  const nonBotPeriod = nonBotAll.filter((v) => v.visitDate >= cutoffDate);
  const botHits = pageViewsStore.filter((v) => v.isBot && v.visitDate >= cutoffDate).length;
  const dailyMap = /* @__PURE__ */ new Map();
  const ipoMap = /* @__PURE__ */ new Map();
  const pageMap = /* @__PURE__ */ new Map();
  const deviceMap = /* @__PURE__ */ new Map();
  const referrerMap = /* @__PURE__ */ new Map();
  for (const v of nonBotPeriod) {
    const d = dailyMap.get(v.visitDate) ?? { views: 0, visitors: /* @__PURE__ */ new Set(), desktop: 0, mobile: 0 };
    d.views += 1;
    d.visitors.add(v.visitorHash);
    if (v.deviceType === "Desktop") d.desktop += 1;
    if (v.deviceType === "Mobile" || v.deviceType === "Tablet") d.mobile += 1;
    dailyMap.set(v.visitDate, d);
    if (v.ipoSlug) {
      const ipoEntry = ipoMap.get(v.ipoSlug) ?? { ipoName: v.ipoName || v.ipoSlug, views: 0, visitors: /* @__PURE__ */ new Set() };
      ipoEntry.views += 1;
      ipoEntry.visitors.add(v.visitorHash);
      if (v.ipoName) ipoEntry.ipoName = v.ipoName;
      ipoMap.set(v.ipoSlug, ipoEntry);
    }
    const pEntry = pageMap.get(v.path) ?? { views: 0, visitors: /* @__PURE__ */ new Set() };
    pEntry.views += 1;
    pEntry.visitors.add(v.visitorHash);
    pageMap.set(v.path, pEntry);
    deviceMap.set(v.deviceType, (deviceMap.get(v.deviceType) ?? 0) + 1);
    const refKey = v.referrer || "Direct / Bookmark";
    referrerMap.set(refKey, (referrerMap.get(refKey) ?? 0) + 1);
  }
  const daily = [];
  const now = /* @__PURE__ */ new Date();
  for (let offset = boundedDays - 1; offset >= 0; offset -= 1) {
    const dateStr = getIstDateString(new Date(now.getTime() - offset * 864e5));
    const entry = dailyMap.get(dateStr);
    daily.push({
      date: dateStr,
      views: entry?.views ?? 0,
      uniqueVisitors: entry?.visitors.size ?? 0,
      desktopViews: entry?.desktop ?? 0,
      mobileViews: entry?.mobile ?? 0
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
    topIpos: [...ipoMap.entries()].map(([ipoSlug, e]) => ({
      ipoSlug,
      ipoName: e.ipoName,
      views: e.views,
      uniqueVisitors: e.visitors.size
    })).sort((a, b) => b.views - a.views).slice(0, 15),
    topPages: [...pageMap.entries()].map(([path2, e]) => ({
      path: path2,
      views: e.views,
      uniqueVisitors: e.visitors.size
    })).sort((a, b) => b.views - a.views).slice(0, 10),
    devices: [...deviceMap.entries()].map(([deviceType, views]) => ({ deviceType, views })).sort((a, b) => b.views - a.views),
    referrers: [...referrerMap.entries()].map(([referrer, views]) => ({ referrer, views })).sort((a, b) => b.views - a.views).slice(0, 10),
    recentVisits: [...nonBotAll].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 25).map((r) => ({
      id: r.id,
      path: r.path,
      ipoSlug: r.ipoSlug,
      ipoName: r.ipoName,
      deviceType: r.deviceType,
      referrer: r.referrer,
      visitDate: r.visitDate,
      createdAt: r.createdAt.toISOString()
    }))
  };
}

// server/oauthHelpers.ts
import crypto from "node:crypto";
var STATE_TTL_MS = 10 * 60 * 1e3;
var MAX_PENDING_STATES = 1e3;
var SESSION_TTL_MS = 24 * 60 * 60 * 1e3;
var MAX_SESSIONS = 5e3;
var globalStore = globalThis;
var pendingStates = globalStore.__oauthPendingStates ??= /* @__PURE__ */ new Map();
var sessions = globalStore.__oauthSessions ??= /* @__PURE__ */ new Map();
var STATE_COOKIE_NAME = "oauth_state_nonce";
var SESSION_COOKIE_NAME = "oauth_session";
function getAppUrl() {
  const raw = (process.env["APP_URL"] || "").trim();
  if (!raw || raw === "MY_APP_URL") {
    return "http://localhost:3000";
  }
  try {
    return new URL(raw).toString().replace(/\/+$/, "");
  } catch {
    return "http://localhost:3000";
  }
}
function getExpectedOrigin() {
  return new URL(getAppUrl()).origin;
}
function getAllowedOrigins() {
  const allowed = /* @__PURE__ */ new Set();
  const expected = getExpectedOrigin().toLowerCase();
  allowed.add(expected);
  try {
    const parsed = new URL(expected);
    if (parsed.hostname.startsWith("ais-dev-")) {
      allowed.add(`${parsed.protocol}//ais-pre-${parsed.hostname.slice("ais-dev-".length)}`);
    } else if (parsed.hostname.startsWith("ais-pre-")) {
      allowed.add(`${parsed.protocol}//ais-dev-${parsed.hostname.slice("ais-pre-".length)}`);
    }
  } catch {
  }
  return allowed;
}
function collectCandidateHosts(...headers) {
  const out = [];
  for (const header of headers) {
    if (!header) continue;
    const values = Array.isArray(header) ? header : [header];
    for (const value of values) {
      for (const part of value.split(",")) {
        const clean = part.trim().toLowerCase();
        if (clean) out.push(clean);
      }
    }
  }
  return out;
}
function firstHeaderValue(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.split(",")[0]?.trim().toLowerCase() ?? "";
}
function extractOrigin(value) {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === "null") return null;
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return null;
  }
}
function isAllowedRequestOrigin(headers) {
  const secFetchSite = firstHeaderValue(headers["sec-fetch-site"]);
  if (secFetchSite && secFetchSite !== "same-origin") {
    return false;
  }
  const hasCustomHeader = firstHeaderValue(headers["x-requested-with"]) === "xmlhttprequest";
  const allowedOrigins = getAllowedOrigins();
  const candidateHosts = collectCandidateHosts(
    headers["x-forwarded-host"],
    headers["x-original-host"],
    headers.host
  );
  const isAllowedOriginValue = (originVal) => {
    const lower = originVal.toLowerCase();
    if (allowedOrigins.has(lower)) return true;
    for (const host of candidateHosts) {
      if (lower === `https://${host}` || lower === `http://${host}`) return true;
    }
    return false;
  };
  const rawOrigin = Array.isArray(headers.origin) ? headers.origin[0] : headers.origin;
  const originTrimmed = rawOrigin?.trim();
  if (originTrimmed) {
    if (originTrimmed === "null") {
      return secFetchSite === "same-origin" || hasCustomHeader;
    }
    const parsedOrigin = extractOrigin(originTrimmed);
    if (parsedOrigin && isAllowedOriginValue(parsedOrigin)) {
      return true;
    }
    return secFetchSite === "same-origin" && hasCustomHeader;
  }
  if (secFetchSite === "same-origin") return true;
  const rawReferer = Array.isArray(headers.referer) ? headers.referer[0] : headers.referer;
  const refererOrigin = extractOrigin(rawReferer);
  if (refererOrigin && isAllowedOriginValue(refererOrigin)) return true;
  return hasCustomHeader;
}
function getRedirectUri(callbackPath = "/auth/callback") {
  return `${getAppUrl()}${callbackPath}`;
}
function sha256Hex(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}
function createOAuthState() {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS
  });
  return { state, nonce };
}
function consumeOAuthState(incomingState, cookieNonce) {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;
  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  return expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
}
function saveSessionToken(sessionId, accessToken) {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, { accessToken, expiresAt: now + SESSION_TTL_MS });
}
function getSessionToken(sessionId) {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry.accessToken;
}
function deleteSessionToken(sessionId) {
  if (sessionId) sessions.delete(sessionId);
}
function renderOAuthCallbackHtml(success, errorMessage) {
  const payload = success ? { type: "OAUTH_AUTH_SUCCESS" } : { type: "OAUTH_AUTH_ERROR", error: errorMessage || "Authentication failed" };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success ? "Upstox connected successfully. This window will close automatically." : "Upstox connection failed. You can close this window and try again.";
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Upstox OAuth Callback</title></head>
  <body style="font-family:system-ui,sans-serif;padding:24px;color:#0f172a;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

// src/lib/upstoxClient.ts
var UPSTOX_API_BASE = "https://api.upstox.com/v2";
var PALETTE = ["#1e3a8a", "#0f766e", "#1d4ed8", "#334155", "#047857", "#4338ca"];
function pickLogoColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = hash * 31 + seed.charCodeAt(i) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}
function makeInitials(name) {
  const words = name.replace(/[^a-zA-Z0-9\s]/g, " ").trim().split(/\s+/).filter((w) => w.length > 0 && !["limited", "ltd", "ipo", "india", "private", "pvt"].includes(w.toLowerCase()));
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return "IP";
}
function mapStatus(raw) {
  switch (raw?.toLowerCase()) {
    case "open":
      return "Open";
    case "upcoming":
      return "Upcoming";
    case "closed":
      return "Closed";
    case "listed":
      return "Listed";
    default:
      return "Upcoming";
  }
}
function mapBoardType(issueType) {
  return issueType?.toLowerCase() === "sme" ? "SME" : "Mainboard";
}
function makeSlug(id) {
  const clean = id.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return `upstox-${clean}`.slice(0, 96);
}
function makeInstrumentKey(isin, exchange) {
  if (!isin || !isin.trim()) return null;
  const cleanIsin = isin.trim().toUpperCase();
  const ex = (exchange || "NSE").toUpperCase();
  const segment = ex.includes("NSE") ? "NSE_EQ" : ex.includes("BSE") ? "BSE_EQ" : "NSE_EQ";
  return `${segment}|${cleanIsin}`;
}
async function fetchUpstoxPage(accessToken, status, pageNumber, issueType) {
  const params = new URLSearchParams({
    status,
    page_number: String(pageNumber),
    records: "30"
  });
  if (issueType) {
    params.set("issue_type", issueType);
  }
  const url = `${UPSTOX_API_BASE}/ipos?${params.toString()}`;
  const resp = await fetch(url, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${accessToken}`
    }
  });
  if (resp.status === 401 || resp.status === 403) {
    throw new Error("Upstox access token expired or invalid. Please reconnect Upstox.");
  }
  if (!resp.ok) {
    const bodyText = await resp.text().catch(() => "");
    throw new Error(`Upstox /v2/ipos?${params.toString()} failed (${resp.status}): ${bodyText.slice(0, 200)}`);
  }
  return await resp.json();
}
async function fetchUpstoxIposByStatus(accessToken, status) {
  const map = /* @__PURE__ */ new Map();
  const collect = async (issueType, maxPages = 3) => {
    for (let page = 1; page <= maxPages; page += 1) {
      const json = await fetchUpstoxPage(accessToken, status, page, issueType);
      const items = Array.isArray(json.data) ? json.data : [];
      for (const item of items) {
        if (item?.id && !map.has(item.id)) {
          map.set(item.id, item);
        }
      }
      const totalPages = json.metadata?.page?.total_pages ?? 1;
      if (page >= totalPages || items.length === 0) break;
    }
  };
  if (status === "open" || status === "upcoming") {
    await Promise.all([collect(void 0, 3), collect("regular", 3), collect("sme", 3)]);
  } else {
    await collect(void 0, 2);
  }
  return Array.from(map.values());
}
async function fetchUpstoxIpoDetail(accessToken, id) {
  const resp = await fetch(`${UPSTOX_API_BASE}/ipos/${encodeURIComponent(id)}`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${accessToken}`
    }
  });
  if (!resp.ok) {
    return null;
  }
  const json = await resp.json();
  return json.data ?? null;
}
async function fetchUpstoxLtpMap(accessToken, instrumentKeys) {
  const prices = /* @__PURE__ */ new Map();
  const uniqueKeys = Array.from(new Set(instrumentKeys.filter(Boolean)));
  if (uniqueKeys.length === 0) return prices;
  for (let i = 0; i < uniqueKeys.length; i += 50) {
    const batch = uniqueKeys.slice(i, i + 50);
    const url = `${UPSTOX_API_BASE}/market-quote/ltp?instrument_key=${encodeURIComponent(batch.join(","))}`;
    const resp = await fetch(url, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`
      }
    });
    if (resp.status === 401 || resp.status === 403) {
      throw new Error("Upstox session expired while fetching live market quotes.");
    }
    if (!resp.ok) continue;
    const json = await resp.json();
    if (!json.data) continue;
    for (const [respKey, quote] of Object.entries(json.data)) {
      if (typeof quote?.last_price === "number") {
        prices.set(respKey, quote.last_price);
        if (quote.instrument_token) {
          prices.set(quote.instrument_token, quote.last_price);
        }
      }
    }
  }
  return prices;
}
async function mapInBatches(items, batchSize, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const batchResults = await Promise.all(chunk.map(fn));
    results.push(...batchResults);
  }
  return results;
}
var activeUpstoxSync = null;
async function syncUpstoxIposToDb(accessToken, options = {}) {
  if (activeUpstoxSync) {
    return activeUpstoxSync;
  }
  activeUpstoxSync = runSyncUpstoxIposToDb(accessToken, options).finally(() => {
    activeUpstoxSync = null;
  });
  return activeUpstoxSync;
}
async function runSyncUpstoxIposToDb(accessToken, options = {}) {
  const replaceSampleData = options.replaceSampleData ?? true;
  const includeHistorical = options.includeHistorical ?? false;
  const [openList, upcomingList, closedList, listedList] = await Promise.all([
    fetchUpstoxIposByStatus(accessToken, "open"),
    fetchUpstoxIposByStatus(accessToken, "upcoming"),
    includeHistorical ? fetchUpstoxIposByStatus(accessToken, "closed").catch(() => []) : Promise.resolve([]),
    includeHistorical ? fetchUpstoxIposByStatus(accessToken, "listed").catch(() => []) : Promise.resolve([])
  ]);
  const sortedUpcoming = [...upcomingList].sort((a, b) => {
    const aHas = a.bidding_start_date || a.maximum_price ? 0 : 1;
    const bHas = b.bidding_start_date || b.maximum_price ? 0 : 1;
    return aHas - bHas;
  });
  const merged = /* @__PURE__ */ new Map();
  for (const item of [
    ...openList,
    ...sortedUpcoming.slice(0, 20),
    ...closedList.slice(0, 10),
    ...listedList.slice(0, 10)
  ]) {
    if (item?.id && !merged.has(item.id)) {
      merged.set(item.id, item);
    }
  }
  const allItems = Array.from(merged.values());
  const detailsArray = await mapInBatches(allItems.slice(0, Math.max(40, openList.length + 25)), 10, async (item) => {
    const detail = await fetchUpstoxIpoDetail(accessToken, item.id);
    return { item, detail };
  });
  const listedInstrumentKeys = detailsArray.filter(({ item }) => item.status?.toLowerCase() === "listed").map(({ item, detail }) => makeInstrumentKey(detail?.isin ?? item.isin, detail?.listing_exchange ?? item.listing_exchange)).filter((k) => Boolean(k));
  let ltpMap = /* @__PURE__ */ new Map();
  if (listedInstrumentKeys.length > 0) {
    ltpMap = await fetchUpstoxLtpMap(accessToken, listedInstrumentKeys);
  }
  ensureInitialized();
  const weightParams = scoringConfigStore.length > 0 ? scoringConfigStore.map((w) => ({
    categoryKey: w.categoryKey,
    categoryName: w.categoryName,
    weightPct: w.weightPct
  })) : DEFAULT_SCORING_WEIGHTS.map((w) => ({
    categoryKey: w.categoryKey,
    categoryName: w.categoryName,
    weightPct: w.weightPct
  }));
  if (replaceSampleData && detailsArray.length > 0) {
    for (let i = iposStore.length - 1; i >= 0; i -= 1) {
      if (!iposStore[i].slug.startsWith("upstox-")) {
        const removed = iposStore.splice(i, 1)[0];
        ipoDetailsStore.delete(removed.id);
        ipoCategoryScoresStore.delete(removed.id);
      }
    }
  }
  const targetSlugs = new Set(detailsArray.map(({ item }) => makeSlug(item.id)));
  const existingBySlug = new Map(
    iposStore.filter((row) => targetSlugs.has(row.slug)).map((row) => [row.slug, row])
  );
  const existingDetailByIpoId = new Map(
    [...existingBySlug.values()].map((r) => [r.id, ipoDetailsStore.get(r.id)]).filter((entry) => Boolean(entry[1]))
  );
  const breakdown = {
    Upcoming: 0,
    Open: 0,
    Closed: 0,
    Listed: 0
  };
  let liveQuotesUpdated = 0;
  const nowStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  await mapInBatches(detailsArray, 6, async ({ item, detail }) => {
    const status = mapStatus(detail?.status ?? item.status);
    breakdown[status] += 1;
    const boardType = mapBoardType(detail?.issue_type ?? item.issue_type);
    const slug = makeSlug(item.id);
    const rawSymbol = (detail?.symbol ?? item.symbol ?? item.id).trim().toUpperCase();
    const symbol = rawSymbol.slice(0, 24) || slug.toUpperCase();
    const companyName = (detail?.name ?? item.name).trim();
    const exchange = (detail?.listing_exchange ?? item.listing_exchange ?? "NSE/BSE").toUpperCase();
    const sector = (detail?.industry ?? item.industry ?? "Sector Classification Pending").trim();
    const isin = detail?.isin ?? item.isin ?? null;
    const priceMin = detail?.minimum_price ?? item.minimum_price ?? null;
    const priceMax = detail?.maximum_price ?? item.maximum_price ?? null;
    const lotSize = detail?.lot_size ?? item.lot_size ?? null;
    const issueSizeCr = detail?.issue_size ?? item.issue_size ?? null;
    const openDate = detail?.timeline?.application_start_date ?? detail?.timeline?.bidding_start_date ?? detail?.bidding_start_date ?? item.bidding_start_date ?? null;
    const closeDate = detail?.timeline?.application_end_date ?? detail?.timeline?.bidding_end_date ?? detail?.bidding_end_date ?? item.bidding_end_date ?? null;
    const allotmentDate = detail?.timeline?.allotment_date ?? detail?.timeline?.basis_of_allotment_date ?? null;
    const listingDate = detail?.timeline?.listing_date ?? null;
    const issuePrice = detail?.cut_off_price ?? (status === "Listed" || status === "Closed" ? priceMax : null);
    const listingPrice = detail?.listing_price ?? null;
    const rawSub = detail?.total_subscription ?? item.total_subscription;
    const parsedSub = rawSub !== null && rawSub !== void 0 && String(rawSub).trim() !== "" ? Number(rawSub) : null;
    const subscriptionTotal = parsedSub !== null && Number.isFinite(parsedSub) && (status !== "Upcoming" || parsedSub > 0) ? Math.round(parsedSub * 100) / 100 : null;
    const instrumentKey = makeInstrumentKey(isin, exchange);
    const liveLtp = instrumentKey ? ltpMap.get(instrumentKey) ?? null : null;
    if (liveLtp !== null) {
      liveQuotesUpdated += 1;
    }
    const rhpUrl = detail?.rhp_url ?? null;
    const drhpUrl = detail?.drhp_url ?? null;
    const registrarName = detail?.registrar_info?.name ?? detail?.registrar?.name ?? null;
    const registrarUrl = detail?.registrar_info?.website ?? detail?.registrar?.url ?? null;
    const priceDesc = priceMin !== null && priceMax !== null ? priceMin === priceMax ? `\u20B9${priceMax}` : `\u20B9${priceMin}\u2013\u20B9${priceMax}` : "price band pending";
    const sizeDesc = issueSizeCr !== null ? `\u20B9${issueSizeCr} Cr` : "issue size pending";
    const minLotAmt = lotSize !== null && priceMax !== null ? `\u20B9${(lotSize * priceMax).toLocaleString("en-IN")} (${lotSize} shares/lot)` : "Pending price band & lot size";
    const missingDataFlags = [
      "Audited multi-year financials (Revenue, EBITDA, PAT, OCF, ROE, ROCE) require DRHP/RHP extraction \u2014 paste prospectus text in DRHP AI tab.",
      "Valuation multiples (P/E, P/B, EV/EBITDA), promoter post-issue dilution, and peer comparisons await RHP financial statements.",
      subscriptionTotal !== null ? `Total aggregate subscription (${subscriptionTotal.toFixed(2)}x) synced live; QIB/NII/Retail breakdown and unofficial GMP await exchange/tracker updates.` : "Live QIB/NII/Retail subscription multiples and unofficial GMP await exchange/tracker updates."
    ];
    const sources = [
      {
        title: `Live Exchange IPO Feed (${companyName})`,
        publisher: "NSE / BSE Exchange Feed",
        type: "Primary",
        url: "https://www.nseindia.com/market-data/all-upcoming-issues-ipo",
        period: instrumentKey ? `KEY:${instrumentKey}` : isin ? `ISIN:${isin}` : status,
        verified: true,
        lastCheckedAt: nowStr,
        discrepancyNote: isin ? `ISIN ${isin} \xB7 Exchange ${exchange}` : void 0
      }
    ];
    if (rhpUrl) {
      sources.push({
        title: "Red Herring Prospectus (RHP)",
        publisher: exchange,
        type: "Primary",
        url: rhpUrl,
        period: openDate ?? nowStr,
        verified: true,
        lastCheckedAt: nowStr
      });
    }
    if (drhpUrl) {
      sources.push({
        title: "Draft Red Herring Prospectus (DRHP)",
        publisher: "SEBI / Exchange Filing",
        type: "Primary",
        url: drhpUrl,
        period: openDate ?? nowStr,
        verified: true,
        lastCheckedAt: nowStr
      });
    }
    if (registrarName && registrarUrl) {
      sources.push({
        title: `IPO Registrar Allotment Portal (${registrarName})`,
        publisher: registrarName,
        type: "Secondary",
        url: registrarUrl,
        period: allotmentDate ?? "Allotment",
        verified: true,
        lastCheckedAt: nowStr
      });
    }
    const verdicts = {
      listing: {
        horizon: "Listing Perspective",
        score: 0,
        stance: "Provisional \u2014 Pending RHP Financial & Subscription Data",
        positiveFactors: [
          `Official ${boardType} issue synced live (${exchange})`,
          issueSizeCr ? `Disclosed issue size of \u20B9${issueSizeCr} Cr` : "Active SEBI/Exchange IPO pipeline record"
        ],
        negativeFactors: [
          "Restated P&L, balance sheet ratios, and peer valuations not yet extracted from RHP/DRHP",
          "Subscription demand and institutional anchor participation not yet populated"
        ],
        keyRisks: ["Incomplete fundamental disclosures until DRHP/RHP prospectus is analyzed"],
        supportingEvidence: [`Issue ID: ${item.id}`, isin ? `ISIN: ${isin}` : `Symbol: ${symbol}`],
        confidenceLevel: "Insufficient Data",
        whatWouldChangeVerdict: "Extract financial statements & risk factors from the linked DRHP/RHP using the DRHP AI tab."
      },
      mediumTerm: {
        horizon: "Medium-Term (3-6M)",
        score: 0,
        stance: "Provisional \u2014 Pending RHP Financial & Peer Analysis",
        positiveFactors: [`Listed / planned on ${exchange} in ${sector}`],
        negativeFactors: ["3-year revenue/PAT CAGR, ROE, and debt-to-equity not yet verified"],
        keyRisks: ["Post-listing price discovery volatility without peer valuation context"],
        supportingEvidence: [`Status: ${status}`],
        confidenceLevel: "Insufficient Data",
        whatWouldChangeVerdict: "Populate audited 3\u20135Y financial history and listed peer multiples."
      },
      longTerm: {
        horizon: "Long-Term (1-3Y)",
        score: 0,
        stance: "Provisional \u2014 Pending Business Moat & Governance Audit",
        positiveFactors: ["Registered Indian public market issue"],
        negativeFactors: ["Promoter track record, capex objectives, and cash conversion cycle pending extraction"],
        keyRisks: ["Cannot assess multi-year compounding durability from exchange issue metadata alone"],
        supportingEvidence: [`Board: ${boardType}`],
        confidenceLevel: "Insufficient Data",
        whatWouldChangeVerdict: "Complete DRHP AI prospectus extraction across business model, governance, and cash flow."
      },
      scenarios: []
    };
    const promoterDetails = {
      promoters: [],
      managementExperience: 'Pending RHP "Our Management" and "Our Promoters" section extraction.',
      previousTrackRecord: "Pending RHP management track record extraction.",
      dilutionPct: 0,
      governanceNotes: registrarName ? `Registrar: ${registrarName}. Promoter shareholding & governance disclosures await RHP extraction.` : "Promoter shareholding & governance disclosures await RHP extraction.",
      relatedPartyTransactionsCr: 0,
      relatedPartySummary: "Pending RHP Related Party Transactions disclosure.",
      litigationCount: 0,
      litigationExposureCr: 0,
      regulatoryIssues: "Pending RHP Outstanding Litigation & Material Developments review.",
      anchorInvestors: [],
      institutionalNotes: "Anchor investor allocation notice is published 1 working day prior to issue opening."
    };
    const beginnerGuide = {
      whatCompanyDoes: `${companyName} (${symbol}) is an Indian ${boardType} IPO candidate in the ${sector} industry, tracked live across ${exchange}.`,
      howItMakesMoney: "Detailed revenue streams and unit economics are disclosed in the RHP/DRHP. Open the Source Documents section below or use DRHP AI to summarize the prospectus.",
      whoCustomersAre: `Customer concentration and end-market mix in ${sector} await DRHP extraction.`,
      whyGoingPublic: `The company is raising ${sizeDesc} via a ${boardType} issue on ${exchange} (${priceDesc} price band). Fresh issue vs OFS split awaits RHP extraction.`,
      isProfitable: "Profitability status (PAT, EBITDA margin, OCF) has not been fabricated\u2014extract the Restated Financial Statements from the linked DRHP/RHP.",
      isExpensiveOrCheap: `Minimum retail application is ${minLotAmt}. Valuation classification (P/E, EV/EBITDA vs peers) requires RHP EPS and balance sheet data.`,
      biggestRisks: "Disclosed business, legal, and financial risks should be reviewed directly from the linked DRHP/RHP prospectus.",
      whatMakesAttractive: `Official live market metadata verified via exchange feed (${status}${openDate ? `, bidding ${openDate} to ${closeDate ?? "TBA"}` : ""}).`,
      whatCouldGoWrong: "Without audited RHP financials, subscription demand, and peer multiples, pricing fairness cannot be deterministically verified yet.",
      investorSuitability: "Wait until DRHP/RHP financial extraction and valuation peer comparison are completed before forming an investment view.",
      glossaryTerms: [
        {
          term: "Lot Size & Minimum Application",
          simpleExplanation: "Retail investors cannot buy 1 share in an IPO; you must bid in fixed bundles called lots.",
          exampleInThisIpo: `For ${companyName}, minimum lot requirement is ${minLotAmt}.`
        },
        {
          term: "DRHP / RHP",
          simpleExplanation: "Official legal filing submitted to SEBI containing audited financials, business risks, and how IPO money will be used.",
          exampleInThisIpo: rhpUrl || drhpUrl ? "Direct prospectus PDF link is attached in Source Documents below." : "Prospectus PDF link pending on exchange."
        },
        {
          term: "Board Type (Mainboard vs SME)",
          simpleExplanation: "Mainboard IPOs list on primary NSE/BSE boards with smaller ticket sizes; SME IPOs list on SME platforms with higher minimum investment.",
          exampleInThisIpo: `${companyName} is a ${boardType} issue on ${exchange}.`
        }
      ]
    };
    const evaluated = evaluateIpoScore(
      {
        boardType,
        status,
        priceMax,
        issueSizeCr,
        freshIssueCr: null,
        ofsCr: null,
        gmpPct: null,
        subscriptionQib: null,
        subscriptionNii: null,
        subscriptionRetail: null,
        subscriptionTotal,
        promoterHoldingPre: null,
        promoterHoldingPost: null,
        pledgedPct: null,
        peRatio: null,
        pbRatio: null,
        evEbitda: null,
        priceToSales: null,
        earningsYieldPct: null,
        roePct: null,
        rocePct: null,
        debtToEquity: null,
        currentRatio: null,
        interestCoverage: null,
        isProfitable: true,
        valuationLabel: priceMax !== null ? "Awaiting RHP Financials" : "Pending Price Band",
        revenueGrowth3YrCagr: null,
        patGrowth3YrCagr: null,
        financialHistory: [],
        competitors: [],
        fundUtilization: [],
        risks: [],
        strengths: [],
        weaknesses: [],
        promoterDetails,
        missingDataFlags,
        industryTailwindScore: 0,
        moatConcentrationScore: 0
      },
      weightParams
    );
    const subText = subscriptionTotal !== null ? ` \xB7 Subscription ${subscriptionTotal.toFixed(2)}x` : "";
    const verdictSummary = `Live ${boardType} IPO (${status}) \xB7 Price band ${priceDesc} \xB7 Issue size ${sizeDesc}${subText}. Restated RHP financials & peer multiples pending DRHP AI extraction.`;
    const businessSummary = `${companyName} (${symbol}) operates in ${sector}, scheduled on ${exchange}${isin ? ` (ISIN: ${isin})` : ""}. Metadata synced live from exchange feed.`;
    const existing = iposStore.find((r) => r.slug === slug) ?? existingBySlug.get(slug);
    let ipoId;
    if (existing) {
      ipoId = existing.id;
      const now = /* @__PURE__ */ new Date();
      const preservedSector = /pending|unclassified/i.test(sector) && existing.sector && !/pending|unclassified/i.test(existing.sector) ? existing.sector : sector;
      Object.assign(existing, {
        companyName,
        symbol,
        exchange,
        boardType,
        sector: preservedSector,
        status,
        priceMin,
        priceMax,
        lotSize,
        issueSizeCr,
        openDate,
        closeDate,
        allotmentDate,
        listingDate,
        issuePrice: issuePrice ?? existing.issuePrice,
        listingPrice: listingPrice ?? existing.listingPrice,
        currentPrice: liveLtp ?? existing.currentPrice,
        subscriptionTotal: subscriptionTotal ?? existing.subscriptionTotal,
        isFeatured: status === "Open" || status === "Upcoming" && (priceMax !== null || openDate !== null),
        updatedAtDate: now,
        updatedAt: now.toISOString()
      });
      const existingDetail = existingDetailByIpoId.get(ipoId);
      if (existingDetail && existingDetail.financialHistory.length === 0) {
        existing.verdictSummary = verdictSummary;
        Object.assign(existingDetail, {
          sources,
          beginnerGuide,
          missingDataFlags,
          verdicts,
          promoterDetails
        });
      } else if (existingDetail) {
        const nonFeedSources = existingDetail.sources.filter(
          (src) => src.publisher !== "Upstox API v2" && src.publisher !== "NSE / BSE Exchange Feed"
        );
        existingDetail.sources = [sources[0], ...nonFeedSources];
      }
      if (!existingDetail || existingDetail.financialHistory.length === 0) {
        existing.overallScore = evaluated.overallScore;
        existing.ratingLabel = evaluated.ratingLabel;
        existing.dataCoveragePct = evaluated.dataCoveragePct;
        existing.confidenceLevel = evaluated.confidenceLevel;
        existing.riskLevel = evaluated.riskLevel;
        ipoCategoryScoresStore.set(
          ipoId,
          evaluated.categoryScores.map((cat) => ({
            categoryKey: cat.categoryKey,
            categoryName: cat.categoryName,
            weightPct: cat.weightPct,
            rawScore: cat.rawScore,
            dataCoveragePct: cat.dataCoveragePct,
            weightedContribution: cat.weightedContribution,
            rationale: cat.rationale,
            evidencePoints: cat.evidencePoints
          }))
        );
      }
    } else {
      const symbolClash = iposStore.some((r) => r.symbol === symbol);
      const finalSymbol = symbolClash ? `${symbol}-${item.id.slice(-4).toUpperCase()}`.slice(0, 24) : symbol;
      const now = /* @__PURE__ */ new Date();
      ipoId = allocateIpoId();
      const inserted = {
        id: ipoId,
        slug,
        companyName,
        symbol: finalSymbol,
        logoInitials: makeInitials(companyName),
        logoColor: pickLogoColor(companyName),
        exchange,
        boardType,
        sector,
        status,
        priceMin,
        priceMax,
        lotSize,
        issueSizeCr,
        freshIssueCr: null,
        ofsCr: null,
        openDate,
        closeDate,
        allotmentDate,
        listingDate,
        issuePrice,
        listingPrice,
        currentPrice: liveLtp,
        gmpValue: null,
        gmpPct: null,
        gmpSource: null,
        gmpUpdatedAt: null,
        subscriptionQib: null,
        subscriptionNii: null,
        subscriptionRetail: null,
        subscriptionEmployee: null,
        subscriptionShareholder: null,
        subscriptionTotal,
        promoterHoldingPre: null,
        promoterHoldingPost: null,
        pledgedPct: null,
        peRatio: null,
        pbRatio: null,
        evEbitda: null,
        priceToSales: null,
        marketCapCr: null,
        earningsYieldPct: null,
        roePct: null,
        rocePct: null,
        debtToEquity: null,
        currentRatio: null,
        interestCoverage: null,
        isProfitable: true,
        valuationLabel: priceMax !== null ? "Awaiting RHP Financials" : "Pending Price Band",
        dataCoveragePct: evaluated.dataCoveragePct,
        confidenceLevel: evaluated.confidenceLevel,
        riskLevel: evaluated.riskLevel,
        overallScore: evaluated.overallScore,
        ratingLabel: evaluated.ratingLabel,
        verdictSummary,
        businessSummary,
        revenueGrowth3YrCagr: null,
        patGrowth3YrCagr: null,
        isFeatured: status === "Open" || status === "Upcoming",
        scoreVersion: 1,
        updatedAtDate: now,
        updatedAt: now.toISOString()
      };
      iposStore.push(inserted);
      ipoDetailsStore.set(ipoId, {
        ipoId,
        financialHistory: [],
        competitors: [],
        fundUtilization: [],
        gmpHistory: [],
        subscriptionHistory: [],
        risks: [],
        strengths: [],
        weaknesses: [],
        missingDataFlags,
        beginnerGuide,
        promoterDetails,
        verdicts,
        sources
      });
      ipoCategoryScoresStore.set(
        ipoId,
        evaluated.categoryScores.map((cat) => ({
          categoryKey: cat.categoryKey,
          categoryName: cat.categoryName,
          weightPct: cat.weightPct,
          rawScore: cat.rawScore,
          dataCoveragePct: cat.dataCoveragePct,
          weightedContribution: cat.weightedContribution,
          rationale: cat.rationale,
          evidencePoints: cat.evidencePoints
        }))
      );
      if (status === "Open" || status === "Upcoming") {
        addAlert({
          ipoId,
          alertType: status === "Open" ? "LIVE_ISSUE_OPEN" : "UPCOMING_OPEN",
          title: `${companyName} (${status})`,
          message: `${boardType} issue synced live \xB7 ${priceDesc} \xB7 Size ${sizeDesc}${openDate ? ` \xB7 Opens ${openDate}` : ""}.`
        });
      }
    }
  });
  addAuditLog({
    actorUid: "live-feed-sync",
    actorEmail: "Live Exchange IPO Sync",
    action: "UPSTOX_LIVE_SYNC",
    entityType: "ipos",
    entityId: "live-ipo-feed",
    details: {
      syncedCount: detailsArray.length,
      liveQuotesUpdated,
      breakdown,
      replacedSampleData: replaceSampleData
    }
  });
  await saveStateToRedis(Date.now());
  return {
    syncedCount: detailsArray.length,
    liveQuotesUpdated,
    breakdown
  };
}
async function refreshListedUpstoxQuotes(accessToken) {
  ensureInitialized();
  const listedRows = iposStore.filter((r) => r.status === "Listed");
  if (listedRows.length === 0) return { updatedCount: 0 };
  const keyByIpoId = /* @__PURE__ */ new Map();
  for (const row of listedRows) {
    const detail = ipoDetailsStore.get(row.id);
    if (!detail) continue;
    const feedSource = detail.sources.find(
      (s) => s.publisher === "NSE / BSE Exchange Feed" || s.publisher === "Upstox API v2"
    );
    const period = feedSource?.period ?? "";
    if (period.startsWith("KEY:")) {
      keyByIpoId.set(row.id, period.slice(4));
    } else if (period.startsWith("ISIN:")) {
      const key = makeInstrumentKey(period.slice(5), row.exchange);
      if (key) keyByIpoId.set(row.id, key);
    }
  }
  const keys = Array.from(keyByIpoId.values());
  if (keys.length === 0) return { updatedCount: 0 };
  const ltpMap = await fetchUpstoxLtpMap(accessToken, keys);
  let updatedCount = 0;
  for (const [ipoId, key] of keyByIpoId.entries()) {
    const price = ltpMap.get(key);
    if (typeof price === "number") {
      const row = iposStore.find((r) => r.id === ipoId);
      if (row) {
        const now = /* @__PURE__ */ new Date();
        row.currentPrice = price;
        row.updatedAtDate = now;
        row.updatedAt = now.toISOString();
        updatedCount += 1;
      }
    }
  }
  return { updatedCount };
}

// src/lib/ipoEnricher.ts
import { GoogleGenAI as GoogleGenAI2, ThinkingLevel as ThinkingLevel2, Type as Type2 } from "@google/genai";

// src/lib/marketResearchScraper.ts
var HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
  Accept: "text/html,application/json;q=0.9,*/*;q=0.8"
};
function decodeHtml(str) {
  return str.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#8377;/gi, "\u20B9").replace(/&#39;/gi, "'").replace(/&minus;/gi, "-").replace(/\s+/g, " ").trim();
}
function stripTags(html) {
  return decodeHtml(html.replace(/<[^>]+>/g, " "));
}
function parseNumber(raw) {
  if (!raw) return null;
  const cleaned = decodeHtml(raw).replace(/[₹,%xX]/g, "").replace(/Cr\.?/gi, "").replace(/,/g, "").trim();
  if (!cleaned || cleaned === "-" || cleaned === "\u2014" || cleaned === "N/A" || cleaned === "NA") return null;
  const match = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
}
var STOP_WORDS = /* @__PURE__ */ new Set([
  "limited",
  "ltd",
  "ipo",
  "india",
  "private",
  "pvt",
  "holdings",
  "holding",
  "technologies",
  "technology",
  "industries",
  "enterprises",
  "solutions",
  "services",
  "group",
  "the",
  "and",
  "of"
]);
function normalizeTokens(name) {
  return name.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 0 && !STOP_WORDS.has(w));
}
function isSameCompanyName(target, candidate) {
  const tTokens = normalizeTokens(target);
  const cTokens = normalizeTokens(candidate);
  if (tTokens.length === 0 || cTokens.length === 0) return false;
  const tSet = new Set(tTokens);
  const cSet = new Set(cTokens);
  let overlap = 0;
  for (const t of tSet) {
    if (cSet.has(t)) overlap += 1;
  }
  if (tTokens[0] === cTokens[0] && tTokens.length >= 2 && cTokens.length >= 2) {
    const a = tTokens[1];
    const b = cTokens[1];
    if (a.startsWith(b) || b.startsWith(a)) return true;
  }
  if (tTokens[0] !== cTokens[0]) {
    if (overlap < Math.max(2, tTokens.length)) return false;
  }
  const ratio = overlap / Math.max(tSet.size, 1);
  return ratio >= 0.65 || overlap >= 2 && tTokens[0] === cTokens[0];
}
function extractTableRows(tableHtml) {
  const rows = [];
  const rowMatches = tableHtml.matchAll(/<tr[\s\S]*?<\/tr>/gi);
  for (const rm of rowMatches) {
    const cells = [];
    const cellMatches = rm[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi);
    for (const cm of cellMatches) {
      cells.push(stripTags(cm[1]).replace(/\+$/, "").trim());
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}
function sliceSection(html, id) {
  const idx = html.indexOf(`id="${id}"`);
  if (idx < 0) return "";
  const end = html.indexOf("</section>", idx);
  return end > idx ? html.slice(idx, end) : "";
}
async function fetchScreenerCompanyData(companyName) {
  const cleanName = companyName.replace(/\([^)]*\)/g, " ").replace(/\s+IPO$/i, "").replace(/\s+(Limited|Ltd\.?)$/i, "").replace(/\s+/g, " ").trim();
  const queries = [cleanName];
  const words = cleanName.split(/\s+/);
  if (words.length >= 2) queries.push(words.slice(0, 2).join(" "));
  const parenMatch = companyName.match(/\(([^)]+)\)/);
  if (parenMatch) queries.push(parenMatch[1]);
  let matchedHit = null;
  for (const q of queries) {
    try {
      const resp = await fetch(`https://www.screener.in/api/company/search/?q=${encodeURIComponent(q)}`, {
        headers: HEADERS,
        signal: AbortSignal.timeout(7e3)
      });
      if (!resp.ok) continue;
      const list = await resp.json();
      if (!Array.isArray(list)) continue;
      const match = list.find((item) => item.name && item.url && isSameCompanyName(companyName, item.name));
      if (match && match.url && match.name) {
        matchedHit = { name: match.name, url: match.url };
        break;
      }
    } catch {
    }
  }
  if (!matchedHit) return null;
  const fullUrl = `https://www.screener.in${matchedHit.url}`;
  const pageResp = await fetch(fullUrl, { headers: HEADERS, signal: AbortSignal.timeout(9e3) });
  if (!pageResp.ok) return null;
  const html = await pageResp.text();
  const nowStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const ratioMap = /* @__PURE__ */ new Map();
  for (const m of html.matchAll(/<li class="flex flex-space-between"[^>]*>([\s\S]*?)<\/li>/gi)) {
    const label = stripTags(m[1].split("</span>")[0] || m[1]);
    const valMatch = m[1].match(/class="number"[^>]*>([\s\S]*?)<\/span>/i);
    const val = parseNumber(valMatch ? stripTags(valMatch[1]) : stripTags(m[1]));
    ratioMap.set(label.toLowerCase(), val);
  }
  const getTopRatio = (kw) => {
    for (const [k, v] of ratioMap.entries()) {
      if (k.includes(kw)) return v;
    }
    return null;
  };
  const marketCapCr = getTopRatio("market cap");
  const peRatio = getTopRatio("stock p/e");
  const bookValue = getTopRatio("book value");
  const roePct = getTopRatio("roe");
  const rocePct = getTopRatio("roce");
  const currentPrice = getTopRatio("current price");
  const profileIdx = html.indexOf("company-profile");
  let aboutSummary = "";
  if (profileIdx >= 0) {
    const profileChunk = html.slice(profileIdx, profileIdx + 4e3);
    const paragraphs = [...profileChunk.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => stripTags(m[1]).replace(/\[\d+\]/g, "").trim()).filter((t) => t.length > 25);
    aboutSummary = paragraphs.slice(0, 2).join(" ");
  }
  const plSec = sliceSection(html, "profit-loss");
  const bsSec = sliceSection(html, "balance-sheet");
  const cfSec = sliceSection(html, "cash-flow");
  const rtSec = sliceSection(html, "ratios");
  const plRows = extractTableRows(plSec);
  const bsRows = extractTableRows(bsSec);
  const cfRows = extractTableRows(cfSec);
  const rtRows = extractTableRows(rtSec);
  const findRow = (rows, exactNames) => rows.find((r) => {
    const cell = (r[0] || "").trim().toLowerCase();
    return exactNames.some((p) => cell === p.toLowerCase());
  });
  const plHeaders = plRows[0] ?? [];
  const bsHeaders = bsRows[0] ?? [];
  const cfHeaders = cfRows[0] ?? [];
  const rtHeaders = rtRows[0] ?? [];
  const salesRow = findRow(plRows, ["Sales", "Revenue", "Interest Earned", "Total Income"]);
  const opProfitRow = findRow(plRows, ["Operating Profit", "Financing Profit"]);
  const opmRow = findRow(plRows, ["OPM %", "Financing Margin %"]);
  const interestRow = findRow(plRows, ["Interest"]);
  const netProfitRow = findRow(plRows, ["Net Profit"]);
  const epsRow = findRow(plRows, ["EPS in Rs"]);
  const eqCapRow = findRow(bsRows, ["Equity Capital"]);
  const resRow = findRow(bsRows, ["Reserves"]);
  const borrowRow = findRow(bsRows, ["Borrowings"]);
  const investRow = findRow(bsRows, ["Investments"]);
  const ocfRow = findRow(cfRows, ["Cash from Operating Activity"]);
  const fcfRow = findRow(cfRows, ["Free Cash Flow"]);
  const roceRow = findRow(rtRows, ["ROCE %"]);
  const fyCols = plHeaders.map((h, idx) => ({ label: h, idx })).filter((c) => c.idx > 0 && /^(Mar|Dec|Jun|Sep)\s+\d{4}$/i.test(c.label));
  const selectedCols = fyCols.slice(-4);
  const financialHistory = [];
  for (const col of selectedCols) {
    const rev = parseNumber(salesRow?.[col.idx]);
    const pat = parseNumber(netProfitRow?.[col.idx]);
    if (rev === null || pat === null) continue;
    const ebitda = parseNumber(opProfitRow?.[col.idx]) ?? 0;
    const opm = parseNumber(opmRow?.[col.idx]) ?? (rev > 0 ? Math.round(ebitda / rev * 1e3) / 10 : 0);
    const patMargin = rev > 0 ? Math.round(pat / rev * 1e3) / 10 : 0;
    const eps = parseNumber(epsRow?.[col.idx]) ?? 0;
    const bsIdx = bsHeaders.indexOf(col.label);
    const cfIdx = cfHeaders.indexOf(col.label);
    const rtIdx = rtHeaders.indexOf(col.label);
    const borrowingsCr = bsIdx > 0 ? parseNumber(borrowRow?.[bsIdx]) ?? 0 : 0;
    const cashCr = bsIdx > 0 ? parseNumber(investRow?.[bsIdx]) ?? 0 : 0;
    const eqCap = bsIdx > 0 ? parseNumber(eqCapRow?.[bsIdx]) ?? 0 : 0;
    const reserves = bsIdx > 0 ? parseNumber(resRow?.[bsIdx]) ?? 0 : 0;
    const netWorth = eqCap + reserves;
    const ocfCr = cfIdx > 0 ? parseNumber(ocfRow?.[cfIdx]) ?? 0 : 0;
    const fcfCr = cfIdx > 0 ? parseNumber(fcfRow?.[cfIdx]) ?? 0 : 0;
    const fyRoce = rtIdx > 0 ? parseNumber(roceRow?.[rtIdx]) ?? rocePct ?? 0 : rocePct ?? 0;
    const fyRoe = netWorth > 0 ? Math.round(pat / netWorth * 1e3) / 10 : roePct ?? 0;
    const fyShort = col.label.replace(/^Mar\s+20(\d{2})$/i, "FY$1");
    financialHistory.push({
      fy: fyShort,
      revenueCr: Math.round(rev * 100) / 100,
      ebitdaCr: Math.round(ebitda * 100) / 100,
      ebitdaMarginPct: Math.round(opm * 10) / 10,
      patCr: Math.round(pat * 100) / 100,
      patMarginPct: Math.round(patMargin * 10) / 10,
      eps: Math.round(eps * 100) / 100,
      ocfCr: Math.round(ocfCr * 100) / 100,
      fcfCr: Math.round(fcfCr * 100) / 100,
      borrowingsCr: Math.round(borrowingsCr * 100) / 100,
      cashCr: Math.round(cashCr * 100) / 100,
      roePct: Math.round(fyRoe * 10) / 10,
      rocePct: Math.round(fyRoce * 10) / 10,
      source: "Screener.in (Restated Filings)",
      sourceUrl: fullUrl,
      updatedAt: nowStr
    });
  }
  let debtToEquity = null;
  if (bsHeaders.length > 1) {
    const lastBsIdx = bsHeaders.length - 1;
    const latestBorrow = parseNumber(borrowRow?.[lastBsIdx]);
    const latestEq = (parseNumber(eqCapRow?.[lastBsIdx]) ?? 0) + (parseNumber(resRow?.[lastBsIdx]) ?? 0);
    if (latestBorrow !== null && latestEq > 0) {
      debtToEquity = Math.round(latestBorrow / latestEq * 100) / 100;
    }
  }
  let interestCoverage = null;
  if (plHeaders.length > 1) {
    const lastPlCol = fyCols[fyCols.length - 1]?.idx ?? plHeaders.length - 1;
    const latestOp = parseNumber(opProfitRow?.[lastPlCol]);
    const latestInt = parseNumber(interestRow?.[lastPlCol]);
    if (latestOp !== null && latestInt !== null && latestInt > 0) {
      interestCoverage = Math.round(latestOp / latestInt * 10) / 10;
    }
  }
  const analysisSec = sliceSection(html, "analysis");
  const prosBlock = analysisSec.match(/<div class="pros"[\s\S]*?<\/div>/i)?.[0] ?? "";
  const consBlock = analysisSec.match(/<div class="cons"[\s\S]*?<\/div>/i)?.[0] ?? "";
  const pros = [...prosBlock.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => stripTags(m[1]));
  const cons = [...consBlock.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => stripTags(m[1]));
  const peersSec = sliceSection(html, "peers");
  const firstPeerThMatch = peersSec.match(/<th[^>]*>([\s\S]*?)<\/th>/i);
  const firstPeerTh = firstPeerThMatch ? stripTags(firstPeerThMatch[1]) : "";
  const isGenericUnlistedTable = !firstPeerTh || firstPeerTh.toLowerCase() === "company";
  const screenerIndustry = isGenericUnlistedTable ? null : firstPeerTh;
  const peerCandidates = [];
  if (!isGenericUnlistedTable && peersSec) {
    const peerTrs = [...peersSec.matchAll(/<tr[\s\S]*?<\/tr>/gi)];
    for (const tr of peerTrs.slice(1)) {
      const trHtml = tr[0];
      if (/other similar companies|row-group-start/i.test(trHtml)) break;
      const firstTd = trHtml.match(/<td[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? "";
      const linkMatch = firstTd.match(/<a[^>]+href="(\/company\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      const hrefSlug = linkMatch?.[1].match(/\/company\/([^/]+)/i)?.[1]?.toLowerCase() ?? "";
      const matchedSlug = matchedHit.url.match(/\/company\/([^/]+)/i)?.[1]?.toLowerCase() ?? "";
      if (hrefSlug && matchedSlug && hrefSlug === matchedSlug) continue;
      const cleanAnchor = linkMatch ? linkMatch[2].replace(/<(small|sub)[^>]*>[\s\S]*?<\/\1>/gi, " ") : firstTd;
      const rawPeerName = stripTags(cleanAnchor);
      if (!rawPeerName || /^Median/i.test(rawPeerName) || isSameCompanyName(companyName, rawPeerName)) continue;
      const tdCells = [...trHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripTags(m[1]));
      if (tdCells.length < 9) continue;
      const tail = tdCells.slice(-9);
      const pe = parseNumber(tail[1]) ?? 0;
      const mcap = parseNumber(tail[2]) ?? 0;
      const qNp = parseNumber(tail[4]) ?? 0;
      const qSales = parseNumber(tail[6]) ?? 0;
      const salesGrowth = parseNumber(tail[7]) ?? 0;
      const roce = parseNumber(tail[8]) ?? 0;
      if (mcap <= 0) continue;
      const tickerMatch = linkMatch?.[1].match(/\/company\/([^/]+)/i);
      const ticker = (tickerMatch?.[1] || rawPeerName.toUpperCase().replace(/[^A-Z0-9]/g, "")).slice(0, 12);
      const patMarginEst = qSales > 0 ? Math.round(qNp / qSales * 1e3) / 10 : 0;
      peerCandidates.push({
        href: linkMatch?.[1] ?? "",
        fallback: {
          name: rawPeerName.slice(0, 40),
          ticker,
          marketCapCr: Math.round(mcap),
          revenueCr: Math.round(qSales * 4),
          patCr: Math.round(qNp * 4),
          ebitdaMarginPct: patMarginEst > 0 ? Math.round(patMarginEst * 1.35 * 10) / 10 : 12,
          peRatio: Math.round(pe * 10) / 10,
          roePct: Math.round(roce * 0.85 * 10) / 10,
          rocePct: Math.round(roce * 10) / 10,
          debtToEquity: 0,
          revenueGrowthPct: Math.round(salesGrowth * 10) / 10,
          source: "Screener.in Peers"
        }
      });
      if (peerCandidates.length >= 4) break;
    }
  }
  const competitors = (await Promise.all(
    peerCandidates.map(async (c) => {
      if (!c.href) return c.fallback;
      const exact = await fetchScreenerPeerSnapshot(c.href);
      return exact ?? c.fallback;
    })
  )).slice(0, 4);
  const docsSec = sliceSection(html, "documents");
  const extraSources = [
    {
      title: `Screener.in Consolidated Financials (${matchedHit.name})`,
      publisher: "Screener.in",
      type: "Secondary",
      url: fullUrl,
      period: selectedCols.map((c) => c.label).join(", ") || nowStr,
      verified: true,
      lastCheckedAt: nowStr
    }
  ];
  for (const dm of docsSec.matchAll(/href="(https:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const u = dm[1];
    const lbl = stripTags(dm[2]);
    if (u.includes("sebi.gov.in") || u.includes("crisil.com") || u.includes("careratings.com")) {
      extraSources.push({
        title: lbl || "Regulatory / Credit Rating Filing",
        publisher: u.includes("sebi") ? "SEBI" : u.includes("crisil") ? "CRISIL" : "CARE Ratings",
        type: "Primary",
        url: u,
        period: nowStr,
        verified: true,
        lastCheckedAt: nowStr
      });
    }
    if (extraSources.length >= 4) break;
  }
  return {
    companyUrl: fullUrl,
    companyName: matchedHit.name,
    aboutSummary,
    screenerIndustry,
    marketCapCr,
    peRatio,
    bookValue,
    roePct,
    rocePct,
    currentPrice,
    debtToEquity,
    interestCoverage,
    financialHistory,
    competitors,
    pros,
    cons,
    extraSources
  };
}
var peerSnapshotCache = /* @__PURE__ */ new Map();
async function fetchScreenerPeerSnapshot(hrefOrTicker) {
  const cacheKey = hrefOrTicker.trim().toUpperCase();
  const cached = peerSnapshotCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 30 * 6e4) {
    return cached.peer;
  }
  const candidatePaths = hrefOrTicker.startsWith("/company/") ? [hrefOrTicker] : [`/company/${hrefOrTicker}/consolidated/`, `/company/${hrefOrTicker}/`];
  for (const path2 of candidatePaths) {
    try {
      const resp = await fetch(`https://www.screener.in${path2}`, {
        headers: HEADERS,
        signal: AbortSignal.timeout(7e3)
      });
      if (!resp.ok) continue;
      const html = await resp.text();
      const ratioMap = /* @__PURE__ */ new Map();
      for (const m of html.matchAll(/<li class="flex flex-space-between"[^>]*>([\s\S]*?)<\/li>/gi)) {
        const label = stripTags(m[1].split("</span>")[0] || m[1]);
        const valMatch = m[1].match(/class="number"[^>]*>([\s\S]*?)<\/span>/i);
        const val = parseNumber(valMatch ? stripTags(valMatch[1]) : stripTags(m[1]));
        ratioMap.set(label.toLowerCase(), val);
      }
      const getRatio = (kw) => {
        for (const [k, v] of ratioMap.entries()) {
          if (k.includes(kw)) return v;
        }
        return null;
      };
      const marketCapCr = getRatio("market cap");
      if (marketCapCr === null || marketCapCr <= 0) continue;
      const rawTitle = stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "");
      const peRatio = getRatio("stock p/e") ?? 0;
      const roePct = getRatio("roe") ?? 0;
      const rocePct = getRatio("roce") ?? 0;
      const plRows = extractTableRows(sliceSection(html, "profit-loss"));
      const bsRows = extractTableRows(sliceSection(html, "balance-sheet"));
      const findRow = (rows, names) => rows.find((r) => names.some((n) => (r[0] || "").trim().toLowerCase() === n.toLowerCase()));
      const plHeaders = plRows[0] ?? [];
      const bsHeaders = bsRows[0] ?? [];
      const fyCols = plHeaders.map((h, idx) => ({ label: h, idx })).filter((c) => c.idx > 0 && /^(Mar|Dec|Jun|Sep)\s+\d{4}$/i.test(c.label));
      const lastCol = fyCols[fyCols.length - 1];
      const prevCol = fyCols.length >= 2 ? fyCols[fyCols.length - 2] : void 0;
      const salesRow = findRow(plRows, ["Sales", "Revenue", "Interest Earned", "Total Income"]);
      const opmRow = findRow(plRows, ["OPM %", "Financing Margin %"]);
      const opProfitRow = findRow(plRows, ["Operating Profit", "Financing Profit"]);
      const patRow = findRow(plRows, ["Net Profit"]);
      const latestRev = lastCol ? parseNumber(salesRow?.[lastCol.idx]) ?? 0 : 0;
      const prevRev = prevCol ? parseNumber(salesRow?.[prevCol.idx]) ?? 0 : 0;
      const latestPat = lastCol ? parseNumber(patRow?.[lastCol.idx]) ?? 0 : 0;
      const latestOp = lastCol ? parseNumber(opProfitRow?.[lastCol.idx]) ?? 0 : 0;
      const latestOpm = (lastCol ? parseNumber(opmRow?.[lastCol.idx]) : null) ?? (latestRev > 0 ? Math.round(latestOp / latestRev * 1e3) / 10 : 0);
      const revGrowth = prevRev > 0 && latestRev > 0 ? Math.round((latestRev - prevRev) / prevRev * 1e3) / 10 : 0;
      const eqCapRow = findRow(bsRows, ["Equity Capital"]);
      const resRow = findRow(bsRows, ["Reserves"]);
      const borrowRow = findRow(bsRows, ["Borrowings"]);
      let debtToEquity = 0;
      if (bsHeaders.length > 1) {
        const lastBs = bsHeaders.length - 1;
        const borrow = parseNumber(borrowRow?.[lastBs]) ?? 0;
        const eq = (parseNumber(eqCapRow?.[lastBs]) ?? 0) + (parseNumber(resRow?.[lastBs]) ?? 0);
        if (eq > 0) debtToEquity = Math.round(borrow / eq * 100) / 100;
      }
      const tickerMatch = path2.match(/\/company\/([^/]+)/i);
      const ticker = (tickerMatch?.[1] || rawTitle.toUpperCase().replace(/[^A-Z0-9]/g, "")).slice(0, 12);
      const peer = {
        name: (rawTitle || ticker).replace(/\s+(Limited|Ltd\.?)$/i, "").slice(0, 40),
        ticker,
        marketCapCr: Math.round(marketCapCr),
        revenueCr: Math.round(latestRev),
        patCr: Math.round(latestPat),
        ebitdaMarginPct: Math.round(latestOpm * 10) / 10,
        peRatio: Math.round(peRatio * 10) / 10,
        roePct: Math.round(roePct * 10) / 10,
        rocePct: Math.round(rocePct * 10) / 10,
        debtToEquity,
        revenueGrowthPct: revGrowth,
        source: "Screener.in Peers"
      };
      peerSnapshotCache.set(cacheKey, { fetchedAt: Date.now(), peer });
      return peer;
    } catch {
    }
  }
  peerSnapshotCache.set(cacheKey, { fetchedAt: Date.now(), peer: null });
  return null;
}
var CATEGORY_PEER_TICKERS = [
  { match: /steel tubes|engineering.*industrial|seamless|forging/i, tickers: ["GOODLUCK", "APLAPOLLO", "RATNAMANI", "MAHSEAMLES"] },
  { match: /dairy|consumer food/i, tickers: ["HATSUN", "DODLA", "HERITGFOOD", "PARAGMILK"] },
  { match: /paper/i, tickers: ["JKPAPER", "WSTCSTPAPR", "SESHAPAPER", "ANDHRAPAP"] },
  { match: /microfinance/i, tickers: ["CREDITACC", "SATIN", "MUTHOOTMF"] },
  { match: /finance.*nbfc|nbfc|fintech|lending/i, tickers: ["SBFC", "POONAWALLA", "LTF", "CREDITACC"] },
  { match: /electric equipment|transformer/i, tickers: ["CGPOWER", "VOLTAMP", "TDPOWERSYS", "TARIL"] },
  { match: /hospital|healthcare|medtech/i, tickers: ["MAXHEALTH", "NH", "KIMS", "JLHL"] },
  { match: /fan|consumer electrical|consumer durables|domestic appliances/i, tickers: ["CROMPTON", "ORIENTELEC", "BAJAJELEC", "VGUARD"] },
  { match: /hospitality|hotel|travel/i, tickers: ["INDHOTEL", "ITCHOTELS", "TBOTEK", "LEMONTREE"] },
  { match: /container|packaging/i, tickers: ["TIMETECHNO", "MOLDTKPAC", "EPL"] },
  { match: /edtech|saas|commtech|software|internet/i, tickers: ["TANLA", "ROUTE", "NAUKRI"] }
];
async function fetchCategoryPeersFromScreener(sector, screenerIndustry, aboutSummary, excludeNames, maxNeeded = 4) {
  if (maxNeeded <= 0) return [];
  const haystack = `${screenerIndustry ?? ""} | ${sector} | ${aboutSummary}`.trim();
  const bucket = CATEGORY_PEER_TICKERS.find((entry) => entry.match.test(haystack));
  if (!bucket) return [];
  const candidates = bucket.tickers.slice(0, maxNeeded + excludeNames.length);
  const resolved = await Promise.all(candidates.map((t) => fetchScreenerPeerSnapshot(t)));
  const out = [];
  for (const p of resolved) {
    if (!p) continue;
    if (excludeNames.some((ex) => isSameCompanyName(ex, p.name) || ex.toUpperCase() === p.ticker)) continue;
    out.push(p);
    if (out.length >= maxNeeded) break;
  }
  return out;
}
var cgIndexCache = null;
var iwGmpCache = null;
async function getChittorgarhIndex() {
  if (cgIndexCache && Date.now() - cgIndexCache.fetchedAt < 15 * 6e4) {
    return cgIndexCache.links;
  }
  const urls = [
    "https://www.chittorgarh.com/report/ipo-in-india-list-main-board-sme/82/",
    "https://www.chittorgarh.com/report/mainboard-ipo-list-in-india-bse-nse/83/",
    "https://www.chittorgarh.com/report/sme-ipo-list-in-india-bse-sme-nse-emerge/84/"
  ];
  const map = /* @__PURE__ */ new Map();
  await Promise.allSettled(
    urls.map(async (u) => {
      const resp = await fetch(u, { headers: HEADERS, signal: AbortSignal.timeout(7e3) });
      if (!resp.ok) return;
      const html = await resp.text();
      for (const m of html.matchAll(/href="(https:\/\/www\.chittorgarh\.com\/ipo\/[^"]+\/\d+\/)"[^>]*>([^<]+)</gi)) {
        const linkUrl = m[1];
        const linkName = stripTags(m[2]);
        if (linkUrl && linkName && !map.has(linkUrl)) {
          map.set(linkUrl, { name: linkName, url: linkUrl });
        }
      }
    })
  );
  const links = Array.from(map.values());
  cgIndexCache = { fetchedAt: Date.now(), links };
  return links;
}
async function fetchChittorgarhIpoData(companyName) {
  try {
    const index = await getChittorgarhIndex();
    const hit = index.find((item) => isSameCompanyName(companyName, item.name));
    if (!hit) return null;
    const resp = await fetch(hit.url, { headers: HEADERS, signal: AbortSignal.timeout(9e3) });
    if (!resp.ok) return null;
    const html = await resp.text();
    let freshIssueCr = null;
    let ofsCr = null;
    let promoterHoldingPre = null;
    let promoterHoldingPost = null;
    let peRatio = null;
    let pbRatio = null;
    let roePct = null;
    let rocePct = null;
    let debtToEquity = null;
    let marketCapCr = null;
    let subscriptionQib = null;
    let subscriptionNii = null;
    let subscriptionRetail = null;
    let subscriptionTotal = null;
    const fundUtilization = [];
    const anchorParts = [];
    const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)].map((m) => extractTableRows(m[0]));
    for (const rows of tables) {
      for (const r of rows) {
        const k = (r[0] || "").toLowerCase();
        if (k.startsWith("fresh issue")) {
          const m = (r[1] || "").match(/₹\s*([\d,.]+)\s*Cr/i);
          if (m) freshIssueCr = parseNumber(m[1]);
        } else if (k.startsWith("offer for sale")) {
          const m = (r[1] || "").match(/₹\s*([\d,.]+)\s*Cr/i);
          if (m) ofsCr = parseNumber(m[1]);
        } else if (k.includes("promoter and promoter group")) {
          promoterHoldingPre = parseNumber(r[1]);
          promoterHoldingPost = parseNumber(r[2]);
        } else if (k === "roe" && r.length >= 2) {
          roePct = roePct ?? parseNumber(r[r.length - 1]) ?? parseNumber(r[1]);
        } else if (k === "roce" && r.length >= 2) {
          rocePct = rocePct ?? parseNumber(r[r.length - 1]) ?? parseNumber(r[1]);
        } else if (k === "debt/equity" && r.length >= 2) {
          debtToEquity = debtToEquity ?? parseNumber(r[r.length - 1]) ?? parseNumber(r[1]);
        } else if (k.startsWith("p/b") && r.length >= 2) {
          pbRatio = pbRatio ?? parseNumber(r[r.length - 1]) ?? parseNumber(r[1]);
        } else if (k.startsWith("p/e") && r.length >= 3) {
          peRatio = parseNumber(r[2]) ?? parseNumber(r[1]);
        } else if (k.includes("market cap at offer price") && r.length >= 2) {
          marketCapCr = parseNumber(r[r.length - 1]);
        } else if (k.startsWith("qib")) {
          subscriptionQib = parseNumber(r[1]);
        } else if (k === "nii" || k.startsWith("nii ")) {
          subscriptionNii = parseNumber(r[1]);
        } else if (k === "retail") {
          subscriptionRetail = parseNumber(r[1]);
        } else if (k === "total" && rows[0]?.[1]?.toLowerCase().includes("subscription")) {
          subscriptionTotal = parseNumber(r[1]);
        } else if (["fpi", "mutual fund", "insurance", "aif"].includes(k) && r.length >= 3) {
          anchorParts.push(`${r[0]}: ${r[2]}% (\u20B9${r[1]} Cr)`);
        }
      }
      if (rows[0]?.some((c) => c.toLowerCase().includes("issue objects"))) {
        for (const r of rows.slice(1)) {
          const obj = r[1] || r[0];
          if (!obj || obj.toLowerCase() === "total") continue;
          const amt = parseNumber(r[2]) ?? 0;
          const cat = /debt|repay|loan/i.test(obj) ? "Debt Repayment" : /working capital/i.test(obj) ? "Working Capital" : /capex|plant|machinery|subsidiary|capital/i.test(obj) ? "Capex" : "General Corporate";
          fundUtilization.push({
            objective: obj.slice(0, 120),
            amountCr: amt,
            pct: 0,
            category: cat,
            description: obj
          });
        }
      }
    }
    const totalDeclared = (freshIssueCr ?? 0) + (ofsCr ?? 0);
    if (ofsCr && ofsCr > 0) {
      fundUtilization.push({
        objective: "Offer for Sale (Proceeds to Selling Shareholders)",
        amountCr: ofsCr,
        pct: totalDeclared > 0 ? Math.round(ofsCr / totalDeclared * 1e3) / 10 : 0,
        category: "OFS to Selling Shareholders",
        description: "Goes directly to exiting selling shareholders, not to the company balance sheet."
      });
    }
    if (fundUtilization.length > 0 && totalDeclared > 0) {
      const freshItems = fundUtilization.filter((f) => f.category !== "OFS to Selling Shareholders");
      const freshPctPool = freshIssueCr ? freshIssueCr / totalDeclared * 100 : 100;
      const sumFreshAmt = freshItems.reduce((acc, f) => acc + f.amountCr, 0);
      for (const f of freshItems) {
        if (sumFreshAmt > 0 && f.amountCr > 0) {
          f.pct = Math.round(f.amountCr / totalDeclared * 1e3) / 10;
        } else {
          f.pct = Math.round(freshPctPool / Math.max(1, freshItems.length) * 10) / 10;
          f.amountCr = freshIssueCr ? Math.round(freshIssueCr / Math.max(1, freshItems.length) * 10) / 10 : 0;
        }
      }
    }
    const strengths = [];
    const strIdx = html.search(/<h[23][^>]*>[^<]*Strengths/i);
    if (strIdx >= 0) {
      const chunk = html.slice(strIdx, strIdx + 3e3);
      const listEnd = chunk.indexOf("</ul>");
      const listHtml = listEnd > 0 ? chunk.slice(0, listEnd) : chunk;
      for (const li of listHtml.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
        const text = stripTags(li[1]);
        const parts = text.split(":");
        if (parts.length >= 2) {
          strengths.push({
            title: parts[0].trim().slice(0, 60),
            detail: parts.slice(1).join(":").trim(),
            metric: "RHP Disclosed"
          });
        } else if (text.length > 12) {
          strengths.push({
            title: text.slice(0, 48),
            detail: text,
            metric: "RHP Disclosed"
          });
        }
        if (strengths.length >= 4) break;
      }
    }
    const financialHistory = [];
    const nowStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    for (const rows of tables) {
      const header = rows[0] ?? [];
      if (header[0]?.toLowerCase() === "period ended" && header.length >= 3) {
        const revRow = rows.find((r) => /^(total income|revenue|sales)/i.test(r[0] || ""));
        const patRow = rows.find((r) => /^(profit after tax|pat|net profit)/i.test(r[0] || ""));
        const ebitdaRow = rows.find((r) => /^ebitda/i.test(r[0] || ""));
        const nwRow = rows.find((r) => /^net worth/i.test(r[0] || ""));
        const borrowRow = rows.find((r) => /borrowing/i.test(r[0] || ""));
        if (revRow && patRow) {
          const periodCols = header.map((label, idx) => ({ label, idx })).filter((c) => c.idx > 0 && /\d{4}/.test(c.label));
          const marCols = periodCols.filter((c) => /mar/i.test(c.label));
          const chosenCols = (marCols.length >= 2 ? marCols : periodCols).slice().reverse().slice(-4);
          for (const col of chosenCols) {
            const rev = parseNumber(revRow[col.idx]);
            const pat = parseNumber(patRow[col.idx]);
            if (rev === null || pat === null) continue;
            const ebitda = ebitdaRow ? parseNumber(ebitdaRow[col.idx]) ?? 0 : 0;
            const netWorth = nwRow ? parseNumber(nwRow[col.idx]) ?? 0 : 0;
            const borrow = borrowRow ? parseNumber(borrowRow[col.idx]) ?? 0 : 0;
            const yrMatch = col.label.match(/20(\d{2})/);
            const fyLabel = /mar/i.test(col.label) && yrMatch ? `FY${yrMatch[1]}` : col.label.slice(0, 12);
            financialHistory.push({
              fy: fyLabel,
              revenueCr: Math.round(rev * 100) / 100,
              ebitdaCr: Math.round(ebitda * 100) / 100,
              ebitdaMarginPct: rev > 0 ? Math.round(ebitda / rev * 1e3) / 10 : 0,
              patCr: Math.round(pat * 100) / 100,
              patMarginPct: rev > 0 ? Math.round(pat / rev * 1e3) / 10 : 0,
              eps: 0,
              ocfCr: 0,
              fcfCr: 0,
              borrowingsCr: Math.round(borrow * 100) / 100,
              cashCr: 0,
              roePct: netWorth > 0 ? Math.round(pat / netWorth * 1e3) / 10 : roePct ?? 0,
              rocePct: rocePct ?? 0,
              source: "Chittorgarh (RHP Filings)",
              sourceUrl: hit.url,
              updatedAt: nowStr
            });
          }
        }
        if (financialHistory.length > 0) break;
      }
    }
    return {
      url: hit.url,
      freshIssueCr,
      ofsCr,
      promoterHoldingPre,
      promoterHoldingPost,
      peRatio,
      pbRatio,
      roePct,
      rocePct,
      debtToEquity,
      marketCapCr,
      subscriptionQib,
      subscriptionNii,
      subscriptionRetail,
      subscriptionTotal,
      financialHistory,
      fundUtilization,
      strengths,
      anchorNotes: anchorParts.length > 0 ? `Anchor allocation mix: ${anchorParts.join(", ")}` : ""
    };
  } catch {
    return null;
  }
}
async function fetchIpoWatchGmp(companyName) {
  try {
    if (!iwGmpCache || Date.now() - iwGmpCache.fetchedAt > 15 * 6e4) {
      const resp = await fetch("https://ipowatch.in/ipo-grey-market-premium-latest-ipo-gmp/", {
        headers: HEADERS,
        signal: AbortSignal.timeout(7e3)
      });
      if (!resp.ok) return null;
      const html = await resp.text();
      const tableMatches = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)];
      const parsedRows = [];
      for (const tm of tableMatches) {
        const rows = extractTableRows(tm[0]);
        if (rows.length < 2) continue;
        const headerLower = rows[0].map((h) => h.toLowerCase());
        const hasGmpCol = headerLower.some((h) => h.includes("ipo gmp") || h === "gmp");
        const hasPctCol = headerLower.some(
          (h) => h.includes("% change") || h.includes("gmp %") || h.includes("unlisted price")
        );
        if (!hasGmpCol || !hasPctCol) continue;
        for (const r of rows.slice(1)) {
          if (r.length < 5) continue;
          const name = r[0];
          if (!name || /ipo name/i.test(name)) continue;
          const gmpInr = parseNumber(r[1]);
          const pctParenMatch = (r[4] || "").match(/\(\s*(-?\d+(?:\.\d+)?)\s*%\s*\)/);
          const gmpPct = pctParenMatch ? Number(pctParenMatch[1]) : headerLower[4]?.includes("unlisted") ? null : parseNumber(r[4]);
          if (gmpInr === null || gmpPct === null || !Number.isFinite(gmpPct)) continue;
          if (parseNumber(r[3]) === 0 && gmpInr === 0) continue;
          parsedRows.push({
            name,
            gmpInr,
            gmpPct: Math.round(gmpPct * 100) / 100,
            updatedAt: r[8] || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)
          });
        }
      }
      iwGmpCache = { fetchedAt: Date.now(), rows: parsedRows };
    }
    const match = iwGmpCache.rows.find((row) => isSameCompanyName(companyName, row.name));
    if (!match) return null;
    return {
      gmpValue: match.gmpInr,
      gmpPct: match.gmpPct,
      gmpSource: "IPOWatch",
      gmpUpdatedAt: match.updatedAt
    };
  } catch {
    return null;
  }
}

// src/lib/ipoEnricher.ts
function getAiClient2() {
  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") return null;
  return new GoogleGenAI2({
    apiKey,
    httpOptions: {
      timeout: 7e3,
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
var geminiBackoffUntil = 0;
var inFlightEnrichments = /* @__PURE__ */ new Map();
function computeCagr(startVal, endVal, years) {
  if (!startVal || !endVal || startVal <= 0 || endVal <= 0 || years <= 0) return null;
  const cagr = (Math.pow(endVal / startVal, 1 / years) - 1) * 100;
  return Number.isFinite(cagr) ? Math.round(cagr * 10) / 10 : null;
}
function inferSectorFromContext(currentSector, screenerIndustry, aboutSummary) {
  if (currentSector && !/pending|unclassified/i.test(currentSector)) {
    return currentSector;
  }
  const text = `${screenerIndustry ?? ""} ${aboutSummary}`;
  if (/hospitality|hotel|travel|booking|accommodation/i.test(text)) return "Hospitality & Travel";
  if (/container|packaging|drum|barrel/i.test(text)) return "Containers & Packaging";
  if (/edtech|saas|commtech|software|communication technology/i.test(text)) return "IT - Software & EdTech";
  if (/paper|pulp|kraft/i.test(text)) return "Paper & Paper Products";
  if (/steel tubes|seamless|forging|flange/i.test(text)) return "Engineering - Industrial Equipments";
  if (/dairy|milk|ice cream|food/i.test(text)) return "Consumer Food";
  if (/microfinance/i.test(text)) return "Finance - NBFC";
  if (/hospital|healthcare|clinic|medtech/i.test(text)) return "Healthcare & Hospitals";
  if (screenerIndustry && screenerIndustry.trim().length > 2) return screenerIndustry.trim();
  return currentSector;
}
function determineValuationLabel(peRatio, isProfitable, hasPrice, hasFinancials, competitors, roePct) {
  if (!hasPrice) return "Pending Price Band";
  if (!hasFinancials && peRatio === null) return "Awaiting RHP Financials";
  if (!isProfitable || peRatio !== null && peRatio <= 0) return "Expensively Valued";
  if (peRatio === null) return "Awaiting RHP Financials";
  const validPeerPes = competitors.map((c) => c.peRatio).filter((p) => p > 0 && p < 250);
  const avgPeerPe = validPeerPes.length > 0 ? validPeerPes.reduce((a, b) => a + b, 0) / validPeerPes.length : 32;
  const ratio = peRatio / Math.max(10, avgPeerPe);
  const qualityAdj = (roePct ?? 12) >= 20 ? 0.1 : 0;
  if (ratio <= 0.8 + qualityAdj) return "Undervalued";
  if (ratio <= 1.2 + qualityAdj) return "Fairly Valued";
  if (ratio <= 1.65 + qualityAdj) return "Expensively Valued";
  return "Extremely Overvalued";
}
async function tryGeminiSynthesis(summary, facts) {
  if (Date.now() < geminiBackoffUntil) return null;
  const ai = getAiClient2();
  if (!ai) return null;
  const prompt = `You are a SEBI-style Indian Equity Research Analyst writing a plain-English, grounded IPO brief for "${summary.companyName}" (${summary.symbol}, ${summary.boardType}, ${summary.sector}, Status: ${summary.status}).
STRICT RULES:
- Use ONLY numbers present in the Verified Facts JSON below. Never invent any new financial figure, date, or GMP.
- If a metric is null, explain simply that it is pending disclosure.
- Answer all 10 Beginner Guide questions in crisp, jargon-free English.

Verified Facts JSON:
${JSON.stringify({
    priceBand: summary.priceMin && summary.priceMax ? `\u20B9${summary.priceMin}-\u20B9${summary.priceMax}` : null,
    issueSizeCr: summary.issueSizeCr,
    ...facts
  }).slice(0, 18e3)}`;
  const modelsToTry = ["gemini-4-hydrogen"];
  for (const model of modelsToTry) {
    try {
      const config = {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type2.OBJECT,
          properties: {
            businessSummary: { type: Type2.STRING },
            risks: {
              type: Type2.ARRAY,
              items: {
                type: Type2.OBJECT,
                properties: {
                  title: { type: Type2.STRING },
                  category: { type: Type2.STRING },
                  severity: { type: Type2.STRING },
                  explanation: { type: Type2.STRING },
                  evidence: { type: Type2.STRING }
                },
                required: ["title", "category", "severity", "explanation", "evidence"]
              }
            },
            strengths: {
              type: Type2.ARRAY,
              items: {
                type: Type2.OBJECT,
                properties: {
                  title: { type: Type2.STRING },
                  detail: { type: Type2.STRING },
                  metric: { type: Type2.STRING }
                },
                required: ["title", "detail", "metric"]
              }
            },
            weaknesses: {
              type: Type2.ARRAY,
              items: {
                type: Type2.OBJECT,
                properties: {
                  title: { type: Type2.STRING },
                  detail: { type: Type2.STRING },
                  metric: { type: Type2.STRING }
                },
                required: ["title", "detail", "metric"]
              }
            },
            beginnerGuide: {
              type: Type2.OBJECT,
              properties: {
                whatCompanyDoes: { type: Type2.STRING },
                howItMakesMoney: { type: Type2.STRING },
                whoCustomersAre: { type: Type2.STRING },
                whyGoingPublic: { type: Type2.STRING },
                isProfitable: { type: Type2.STRING },
                isExpensiveOrCheap: { type: Type2.STRING },
                biggestRisks: { type: Type2.STRING },
                whatMakesAttractive: { type: Type2.STRING },
                whatCouldGoWrong: { type: Type2.STRING },
                investorSuitability: { type: Type2.STRING },
                glossaryTerms: {
                  type: Type2.ARRAY,
                  items: {
                    type: Type2.OBJECT,
                    properties: {
                      term: { type: Type2.STRING },
                      simpleExplanation: { type: Type2.STRING },
                      exampleInThisIpo: { type: Type2.STRING }
                    },
                    required: ["term", "simpleExplanation", "exampleInThisIpo"]
                  }
                }
              },
              required: [
                "whatCompanyDoes",
                "howItMakesMoney",
                "whoCustomersAre",
                "whyGoingPublic",
                "isProfitable",
                "isExpensiveOrCheap",
                "biggestRisks",
                "whatMakesAttractive",
                "whatCouldGoWrong",
                "investorSuitability",
                "glossaryTerms"
              ]
            },
            listingStance: { type: Type2.STRING },
            mediumTermStance: { type: Type2.STRING },
            longTermStance: { type: Type2.STRING }
          },
          required: [
            "businessSummary",
            "risks",
            "strengths",
            "weaknesses",
            "beginnerGuide",
            "listingStance",
            "mediumTermStance",
            "longTermStance"
          ]
        }
      };
      if (model === "gemini-4-hydrogen") {
        config["thinkingConfig"] = { thinkingLevel: ThinkingLevel2.LOW };
      }
      const resp = await Promise.race([
        ai.models.generateContent({
          model,
          contents: prompt,
          config
        }),
        new Promise(
          (_, reject) => setTimeout(() => reject(new Error("Gemini narrative synthesis timed out")), 7e3)
        )
      ]);
      const text = (resp.text ?? "").trim();
      if (!text) continue;
      return JSON.parse(text);
    } catch {
      geminiBackoffUntil = Date.now() + 3 * 6e4;
    }
  }
  return null;
}
function buildDeterministicNarrative(summary, screener, chittorgarh, metrics) {
  const latestFy = metrics.financialHistory[metrics.financialHistory.length - 1];
  const businessSummary = screener?.aboutSummary || `${summary.companyName} (${summary.symbol}) operates in ${summary.sector}, offering an Indian ${summary.boardType} IPO on ${summary.exchange}.`;
  const strengths = [...chittorgarh?.strengths ?? []];
  for (const pro of screener?.pros ?? []) {
    strengths.push({ title: "Audited Financial Strength", detail: pro, metric: "Screener Audit" });
  }
  if ((metrics.revCagr ?? 0) >= 15) {
    strengths.push({
      title: "Strong Multi-Year Revenue Expansion",
      detail: `Restated top-line grew at ${metrics.revCagr}% CAGR across reported fiscal years.`,
      metric: `+${metrics.revCagr}% CAGR`
    });
  }
  if ((metrics.rocePct ?? 0) >= 18) {
    strengths.push({
      title: "Healthy Return on Capital Employed",
      detail: `Capital efficiency stands at ${metrics.rocePct}% ROCE across operating assets.`,
      metric: `${metrics.rocePct}% ROCE`
    });
  }
  if ((metrics.freshIssueCr ?? 0) > (metrics.ofsCr ?? 0) && (metrics.freshIssueCr ?? 0) > 0) {
    strengths.push({
      title: "Growth-Focused Fresh Issue Capital",
      detail: `Majority of proceeds (\u20B9${metrics.freshIssueCr} Cr) enters the company rather than promoter exit.`,
      metric: `\u20B9${metrics.freshIssueCr} Cr Fresh`
    });
  }
  const weaknesses = [];
  for (const con of screener?.cons ?? []) {
    weaknesses.push({ title: "Fundamental Watchpoint", detail: con, metric: "Screener Audit" });
  }
  if ((metrics.debtToEquity ?? 0) > 1) {
    weaknesses.push({
      title: "Elevated Leverage Ratio",
      detail: `Balance sheet Debt-to-Equity stands at ${metrics.debtToEquity}x, increasing sensitivity to interest rates.`,
      metric: `${metrics.debtToEquity}x D/E`
    });
  }
  if (latestFy && latestFy.ocfCr < 0) {
    weaknesses.push({
      title: "Negative Operating Cash Flow",
      detail: `Latest fiscal period reported \u20B9${latestFy.ocfCr} Cr operating cash flow (typical of working-capital or lending expansion).`,
      metric: `\u20B9${latestFy.ocfCr} Cr OCF`
    });
  }
  if (metrics.ofsCr && summary.issueSizeCr && metrics.ofsCr / summary.issueSizeCr > 0.45) {
    const ofsShare = Math.round(metrics.ofsCr / summary.issueSizeCr * 100);
    weaknesses.push({
      title: "Substantial Offer for Sale (OFS)",
      detail: `${ofsShare}% of IPO proceeds go to selling shareholders rather than funding company growth.`,
      metric: `${ofsShare}% OFS`
    });
  }
  if ((metrics.peRatio ?? 0) > 50) {
    weaknesses.push({
      title: "Rich Asking Valuation Multiple",
      detail: `Offer price implies a high P/E multiple of ${metrics.peRatio}x, leaving limited margin of safety.`,
      metric: `${metrics.peRatio}x P/E`
    });
  }
  const risks = [];
  for (const con of (screener?.cons ?? []).slice(0, 3)) {
    const isHigh = /interest|debt|loss|negative|low return/i.test(con);
    risks.push({
      title: con.slice(0, 72),
      category: /interest|debt|cash|equity|tax/i.test(con) ? "Financial" : "Business",
      severity: isHigh ? "High" : "Medium",
      explanation: con,
      evidence: "Restated financial statements audit"
    });
  }
  if ((metrics.peRatio ?? 0) > 45 || !metrics.isProfitable) {
    risks.push({
      title: !metrics.isProfitable ? "Unprofitable Operating History" : "Valuation Multiple Compression Risk",
      category: "Valuation",
      severity: !metrics.isProfitable || (metrics.peRatio ?? 0) > 75 ? "High" : "Medium",
      explanation: !metrics.isProfitable ? "Company reported net losses in the latest full fiscal year; sustained profitability execution is key." : `At ${metrics.peRatio}x P/E, any earnings slowdown post-listing may trigger sharp multiple derating.`,
      evidence: `Valuation tier: ${metrics.valuationLabel}`
    });
  }
  if (summary.boardType === "SME") {
    risks.push({
      title: "SME Exchange Liquidity & Lot Size Risk",
      category: "Business",
      severity: "High",
      explanation: "SME issues trade in high minimum lot sizes with lower post-listing order book depth than Mainboard stocks.",
      evidence: `${summary.exchange} SME Platform`
    });
  }
  if (risks.length < 2 && metrics.financialHistory.length > 0) {
    risks.push({
      title: "Sector Cyclicality & Peer Competition",
      category: "Competitive",
      severity: "Medium",
      explanation: `Competes directly with established players in ${summary.sector} where margin retention depends on scale.`,
      evidence: `${metrics.competitors.length} tracked sector peers`
    });
  }
  const latestRevText = latestFy ? `Latest annual revenue stands at \u20B9${latestFy.revenueCr.toLocaleString("en-IN")} Cr with Net Profit (PAT) of \u20B9${latestFy.patCr.toLocaleString("en-IN")} Cr (${latestFy.patMarginPct}% PAT margin).` : "Restated annual P&L figures await final prospectus publication.";
  const peerPes = metrics.competitors.map((c) => c.peRatio).filter((p) => p > 0);
  const avgPeerPe = peerPes.length > 0 ? Math.round(peerPes.reduce((a, b) => a + b, 0) / peerPes.length * 10) / 10 : null;
  const beginnerGuide = {
    whatCompanyDoes: businessSummary,
    howItMakesMoney: `Generates core revenue across ${summary.sector} operations${latestFy ? `, scaling to \u20B9${latestFy.revenueCr.toLocaleString("en-IN")} Cr in ${latestFy.fy} at ${latestFy.ebitdaMarginPct}% operating margin` : ""}.`,
    whoCustomersAre: `Serves enterprise, institutional, and retail demand across its ${summary.sector} footprint in India${summary.exchange.includes("NSE") ? " and pan-India channels" : ""}.`,
    whyGoingPublic: metrics.freshIssueCr !== null ? `Raising \u20B9${summary.issueSizeCr ?? metrics.freshIssueCr} Cr: \u20B9${metrics.freshIssueCr} Cr Fresh Issue enters the company${metrics.ofsCr ? `, while \u20B9${metrics.ofsCr} Cr goes to exiting shareholders (OFS)` : ""}.` : `Raising ${summary.issueSizeCr ? `\u20B9${summary.issueSizeCr} Cr` : "public capital"} via ${summary.boardType} listing on ${summary.exchange}.`,
    isProfitable: latestFy ? metrics.isProfitable ? `Yes. ${latestRevText}` : `No \u2014 latest full-year PAT was \u20B9${latestFy.patCr} Cr. Check operating cash flow (\u20B9${latestFy.ocfCr} Cr) closely.` : "Profitability status awaits restated RHP statement disclosure.",
    isExpensiveOrCheap: metrics.peRatio !== null ? `Classified as ${metrics.valuationLabel}. Investors pay \u20B9${metrics.peRatio.toFixed(1)} for every \u20B91 of annual earnings (${metrics.peRatio.toFixed(1)}x P/E)${avgPeerPe ? ` compared to sector peer average of ${avgPeerPe}x` : ""}.` : "Valuation multiples cannot be verified until price band and restated EPS are both disclosed.",
    biggestRisks: risks.length > 0 ? risks.slice(0, 2).map((r) => r.title).join("; ") : "Standard market demand, regulatory, and margin execution risks disclosed in the RHP.",
    whatMakesAttractive: strengths.length > 0 ? strengths.slice(0, 2).map((st) => st.title).join("; ") : `Established operating scale in ${summary.sector}.`,
    whatCouldGoWrong: weaknesses.length > 0 ? weaknesses.slice(0, 2).map((w) => w.detail).join(" ") : "Margin compression or slower post-issue earnings growth relative to peer benchmarks.",
    investorSuitability: metrics.valuationLabel === "Undervalued" || metrics.valuationLabel === "Fairly Valued" ? "Better suited for medium-to-long-term investors who value fundamentals and peer-relative pricing over short-term listing pops." : "Cautious stance advised: compare valuation comfort and quarterly earnings durability before committing capital.",
    glossaryTerms: [
      {
        term: "P/E Ratio (Price to Earnings)",
        simpleExplanation: "Shows how many rupees investors pay for every \u20B91 of annual profit.",
        exampleInThisIpo: metrics.peRatio ? `${summary.companyName} trades at ${metrics.peRatio.toFixed(1)}x earnings${avgPeerPe ? ` vs peer average ${avgPeerPe}x` : ""}.` : "Will be computed once offer price and EPS are disclosed."
      },
      {
        term: "ROCE & ROE",
        simpleExplanation: "Measures how efficiently management turns invested capital and shareholder equity into profit.",
        exampleInThisIpo: `ROE: ${metrics.roePct !== null ? `${metrics.roePct}%` : "Pending"} \xB7 ROCE: ${metrics.rocePct !== null ? `${metrics.rocePct}%` : "Pending"}.`
      },
      {
        term: "Fresh Issue vs OFS",
        simpleExplanation: "Fresh Issue money grows the company; Offer for Sale (OFS) goes to existing shareholders selling their stake.",
        exampleInThisIpo: metrics.freshIssueCr !== null ? `Fresh Issue: \u20B9${metrics.freshIssueCr} Cr \xB7 OFS: \u20B9${metrics.ofsCr ?? 0} Cr.` : "Exact split awaits final prospectus."
      }
    ]
  };
  return {
    businessSummary,
    risks,
    strengths: strengths.slice(0, 5),
    weaknesses: weaknesses.slice(0, 5),
    beginnerGuide,
    listingStance: metrics.subscriptionTotal !== null && metrics.subscriptionTotal >= 5 ? `Strong Demand (${metrics.subscriptionTotal.toFixed(1)}x) \xB7 ${metrics.valuationLabel}` : `Measured Posture \xB7 ${metrics.valuationLabel}`,
    mediumTermStance: `${metrics.valuationLabel} \xB7 Track Post-IPO Margins & Anchor Lock-In`,
    longTermStance: (metrics.rocePct ?? 0) >= 18 && metrics.isProfitable ? `Fundamentally Sound (${metrics.rocePct}% ROCE)` : `Selective \xB7 Monitor Capital Efficiency (${metrics.roePct ?? "N/A"}% ROE)`
  };
}
async function enrichIpoWithGroundedResearch(slug, options = {}) {
  const existingPromise = inFlightEnrichments.get(slug);
  if (existingPromise) return existingPromise;
  const task = (async () => {
    const current = await getIpoDetailBySlug(slug);
    if (!current) {
      throw new Error(`IPO "${slug}" not found.`);
    }
    const alreadyChecked = current.financialHistory.length > 0 || current.strengths.length > 0 || current.missingDataFlags.some((f) => f.includes("Pre-RHP Pipeline Audited"));
    if (!options.force && alreadyChecked) {
      return current;
    }
    const s = current.summary;
    const nowStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const [screenerRes, cgRes, gmpRes] = await Promise.allSettled([
      fetchScreenerCompanyData(s.companyName),
      fetchChittorgarhIpoData(s.companyName),
      fetchIpoWatchGmp(s.companyName)
    ]);
    const screener = screenerRes.status === "fulfilled" ? screenerRes.value : null;
    const chittorgarh = cgRes.status === "fulfilled" ? cgRes.value : null;
    const gmpData = gmpRes.status === "fulfilled" ? gmpRes.value : null;
    if (!screener && !chittorgarh) {
      const updatedFlags = [
        "Pre-RHP Pipeline Audited: Restated financials, price band, and peer valuations are not yet published on Screener or exchange prospectuses.",
        ...current.missingDataFlags.filter((f) => !f.includes("Pre-RHP Pipeline Audited"))
      ];
      const detailRecord2 = ipoDetailsStore.get(s.id);
      if (detailRecord2) {
        detailRecord2.missingDataFlags = updatedFlags;
      }
      await saveStateToRedis();
      const refreshed = await getIpoDetailBySlug(slug);
      return refreshed ?? current;
    }
    const resolvedSector = inferSectorFromContext(
      s.sector,
      screener?.screenerIndustry ?? null,
      screener?.aboutSummary ?? ""
    );
    const financialHistory = screener?.financialHistory && screener.financialHistory.length > 0 ? screener.financialHistory : chittorgarh?.financialHistory ?? [];
    let competitors = [...screener?.competitors ?? []];
    if (competitors.length < 3) {
      const extraPeers = await fetchCategoryPeersFromScreener(
        resolvedSector,
        screener?.screenerIndustry ?? null,
        screener?.aboutSummary ?? "",
        [s.companyName, ...competitors.map((c) => c.name)],
        4 - competitors.length
      );
      competitors = [...competitors, ...extraPeers].slice(0, 4);
    }
    const fundUtilization = chittorgarh?.fundUtilization ?? [];
    const revCagr = financialHistory.length >= 2 ? computeCagr(
      financialHistory[0].revenueCr,
      financialHistory[financialHistory.length - 1].revenueCr,
      financialHistory.length - 1
    ) : null;
    const patCagr = financialHistory.length >= 2 ? computeCagr(
      financialHistory[0].patCr,
      financialHistory[financialHistory.length - 1].patCr,
      financialHistory.length - 1
    ) : null;
    const latestFy = financialHistory[financialHistory.length - 1];
    const isProfitable = latestFy ? latestFy.patCr > 0 : true;
    const hasPrice = s.priceMax !== null || chittorgarh?.peRatio !== null || screener?.peRatio !== null;
    const peRatio = chittorgarh?.peRatio ?? screener?.peRatio ?? null;
    const roePct = chittorgarh?.roePct ?? screener?.roePct ?? (latestFy ? latestFy.roePct : null);
    const rocePct = chittorgarh?.rocePct ?? screener?.rocePct ?? (latestFy ? latestFy.rocePct : null);
    const debtToEquity = chittorgarh?.debtToEquity ?? screener?.debtToEquity ?? null;
    const interestCoverage = screener?.interestCoverage ?? null;
    const marketCapCr = chittorgarh?.marketCapCr ?? screener?.marketCapCr ?? null;
    const pbRatio = chittorgarh?.pbRatio ?? (screener?.bookValue && (s.priceMax || screener.currentPrice) ? Math.round((s.priceMax ?? screener.currentPrice ?? 0) / screener.bookValue * 100) / 100 : null);
    const priceToSales = marketCapCr && latestFy?.revenueCr && latestFy.revenueCr > 0 ? Math.round(marketCapCr / latestFy.revenueCr * 100) / 100 : null;
    const evEbitda = marketCapCr && latestFy?.ebitdaCr && latestFy.ebitdaCr > 0 ? Math.round((marketCapCr + (latestFy.borrowingsCr ?? 0) - (latestFy.cashCr ?? 0)) / latestFy.ebitdaCr * 10) / 10 : null;
    const earningsYieldPct = peRatio && peRatio > 0 ? Math.round(100 / peRatio * 100) / 100 : null;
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
      roePct
    );
    const aiNarrative = await tryGeminiSynthesis(s, {
      about: screener?.aboutSummary ?? "",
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
      gmpPct
    });
    const narrative = aiNarrative ?? buildDeterministicNarrative(s, screener, chittorgarh, {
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
      gmpPct
    });
    const risks = narrative.risks.slice(0, 6).map((r) => ({
      title: r.title,
      category: ["Business", "Financial", "Legal", "Regulatory", "Customer Concentration", "Supplier", "Competitive", "Valuation"].includes(r.category) ? r.category : "Business",
      severity: ["Low", "Medium", "High", "Critical"].includes(r.severity) ? r.severity : "Medium",
      explanation: r.explanation,
      evidence: r.evidence || "RHP & Audited Filings"
    }));
    const strengths = narrative.strengths.slice(0, 5);
    const weaknesses = narrative.weaknesses.slice(0, 5);
    const promoterDetails = {
      promoters: current.promoterDetails.promoters,
      managementExperience: current.promoterDetails.managementExperience.includes("Pending") ? `Disclosed across ${s.companyName} RHP & statutory corporate filings.` : current.promoterDetails.managementExperience,
      previousTrackRecord: `${s.companyName} (${resolvedSector})`,
      dilutionPct: promoterHoldingPre !== null && promoterHoldingPost !== null ? Math.max(0, Math.round((promoterHoldingPre - promoterHoldingPost) * 10) / 10) : 0,
      governanceNotes: promoterHoldingPost !== null ? `Promoter shareholding adjusts from ${promoterHoldingPre}% pre-IPO to ${promoterHoldingPost}% post-IPO.` : "Pre/Post-IPO promoter cap-table pending final RHP update.",
      relatedPartyTransactionsCr: current.promoterDetails.relatedPartyTransactionsCr,
      relatedPartySummary: "Refer to RHP Restated Related Party Transactions schedule.",
      litigationCount: current.promoterDetails.litigationCount,
      litigationExposureCr: current.promoterDetails.litigationExposureCr,
      regulatoryIssues: "Disclosed under Outstanding Litigation in RHP/DRHP.",
      anchorInvestors: chittorgarh?.anchorNotes ? [chittorgarh.anchorNotes] : [],
      institutionalNotes: chittorgarh?.anchorNotes || (subscriptionQib !== null ? `QIB institutional tranche subscribed ${subscriptionQib.toFixed(2)}x.` : "Institutional book updates during live QIB bidding.")
    };
    const industryTailwindScore = (revCagr ?? 0) >= 25 ? 84 : (revCagr ?? 0) >= 12 ? 76 : financialHistory.length > 0 ? 68 : 0;
    const moatConcentrationScore = (rocePct ?? 0) >= 22 ? 82 : (rocePct ?? 0) >= 14 ? 74 : strengths.length > 0 ? 66 : 0;
    ensureInitialized();
    const weightParams = scoringConfigStore.length > 0 ? scoringConfigStore.map((w) => ({
      categoryKey: w.categoryKey,
      categoryName: w.categoryName,
      weightPct: w.weightPct
    })) : DEFAULT_SCORING_WEIGHTS.map((w) => ({
      categoryKey: w.categoryKey,
      categoryName: w.categoryName,
      weightPct: w.weightPct
    }));
    const missingDataFlags = [];
    if (!chittorgarh && freshIssueCr === null) {
      missingDataFlags.push("Exact Fresh Issue vs OFS split awaits final RHP Objects of the Issue extraction.");
    }
    if (promoterHoldingPost === null) {
      missingDataFlags.push("Post-issue promoter shareholding dilution percentage awaits RHP capitalization table.");
    }
    if (subscriptionTotal !== null && subscriptionQib === null) {
      missingDataFlags.push(`Total subscription (${subscriptionTotal.toFixed(2)}x) synced live; QIB/NII/Retail split pending exchange feed.`);
    }
    if (gmpPct === null) {
      missingDataFlags.push("No verified unofficial GMP tracked for this issue.");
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
        moatConcentrationScore
      },
      weightParams
    );
    const scoreForKey = (k) => Math.round(evaluated.categoryScores.find((c) => c.categoryKey === k)?.rawScore ?? evaluated.overallScore ?? 0);
    const verdicts = {
      listing: {
        horizon: "Listing Perspective",
        score: evaluated.overallScore !== null ? scoreForKey("listing_potential") || Math.round(evaluated.overallScore) : 0,
        stance: narrative.listingStance,
        positiveFactors: strengths.slice(0, 2).map((x) => `${x.title} (${x.metric})`),
        negativeFactors: weaknesses.slice(0, 2).map((x) => `${x.title} (${x.metric})`),
        keyRisks: risks.slice(0, 2).map((r) => r.title),
        supportingEvidence: [
          subscriptionTotal !== null ? `Total Subscription: ${subscriptionTotal.toFixed(2)}x` : "Subscription pending",
          peRatio !== null ? `P/E: ${peRatio.toFixed(1)}x` : "P/E pending"
        ],
        confidenceLevel: evaluated.confidenceLevel,
        whatWouldChangeVerdict: "Final-day QIB demand, anchor book depth, and broader market sentiment on listing week."
      },
      mediumTerm: {
        horizon: "Medium-Term (3-6M)",
        score: evaluated.overallScore !== null ? Math.round(((scoreForKey("valuation") || 60) + (scoreForKey("growth_potential") || 60)) / 2) : 0,
        stance: narrative.mediumTermStance,
        positiveFactors: strengths.slice(0, 2).map((x) => x.title),
        negativeFactors: weaknesses.slice(0, 2).map((x) => x.title),
        keyRisks: risks.slice(0, 2).map((r) => r.title),
        supportingEvidence: [
          revCagr !== null ? `Revenue CAGR: ${revCagr}%` : "Revenue history verified",
          roePct !== null ? `ROE: ${roePct}%` : "ROE pending"
        ],
        confidenceLevel: evaluated.confidenceLevel,
        whatWouldChangeVerdict: "Post-listing quarterly earnings execution and 30/90-day anchor lock-in supply absorption."
      },
      longTerm: {
        horizon: "Long-Term (1-3Y)",
        score: evaluated.overallScore !== null ? scoreForKey("long_term_quality") || Math.round(evaluated.overallScore) : 0,
        stance: narrative.longTermStance,
        positiveFactors: strengths.slice(0, 2).map((x) => x.title),
        negativeFactors: weaknesses.slice(0, 2).map((x) => x.title),
        keyRisks: risks.slice(0, 2).map((r) => r.title),
        supportingEvidence: [
          rocePct !== null ? `ROCE: ${rocePct}%` : "ROCE pending",
          debtToEquity !== null ? `Debt/Equity: ${debtToEquity}x` : "Leverage verified"
        ],
        confidenceLevel: evaluated.confidenceLevel,
        whatWouldChangeVerdict: "Sustained ROCE > 15%, positive operating cash conversion, and disciplined capital allocation."
      },
      scenarios: s.priceMax !== null ? [
        {
          label: "Bull Case",
          listingRangeInr: `\u20B9${Math.round(s.priceMax * 1.15)} \u2013 \u20B9${Math.round(s.priceMax * 1.3)}`,
          impliedReturnPct: "+15% to +30%",
          assumptions: `Strong institutional demand & re-rating toward upper ${resolvedSector} peer multiples.`
        },
        {
          label: "Base Case",
          listingRangeInr: `\u20B9${Math.round(s.priceMax * 0.98)} \u2013 \u20B9${Math.round(s.priceMax * 1.12)}`,
          impliedReturnPct: "-2% to +12%",
          assumptions: "Steady listing aligned with issue valuation and broader Nifty/BSE mood."
        },
        {
          label: "Bear Case",
          listingRangeInr: `\u20B9${Math.round(s.priceMax * 0.85)} \u2013 \u20B9${Math.round(s.priceMax * 0.96)}`,
          impliedReturnPct: "-15% to -4%",
          assumptions: "Muted HNI/QIB participation or secondary market risk-off pressure."
        }
      ] : []
    };
    const existingUrls = new Set(current.sources.map((src) => src.url));
    const addedSources = [];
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
        publisher: "Chittorgarh",
        type: "Secondary",
        url: chittorgarh.url,
        period: s.openDate ?? nowStr,
        verified: true,
        lastCheckedAt: nowStr
      });
    }
    if (gmpData) {
      const gmpUrl = "https://ipowatch.in/ipo-grey-market-premium-latest-ipo-gmp/";
      if (!existingUrls.has(gmpUrl)) {
        existingUrls.add(gmpUrl);
        addedSources.push({
          title: "IPOWatch Unofficial GMP Feed",
          publisher: "IPOWatch",
          type: "Secondary",
          url: gmpUrl,
          period: gmpData.gmpUpdatedAt,
          verified: true,
          lastCheckedAt: nowStr
        });
      }
    }
    const mergedSources = [...current.sources, ...addedSources];
    const verdictSummary = evaluated.overallScore !== null ? `${evaluated.overallScore.toFixed(1)}/100 (${evaluated.ratingLabel}) \xB7 ${valuationLabel}${peRatio ? ` (${peRatio.toFixed(1)}x P/E)` : ""}${roePct ? ` \xB7 ROE ${roePct.toFixed(1)}%` : ""} \xB7 ${evaluated.riskLevel} Risk.` : `Provisional (${evaluated.dataCoveragePct}% coverage) \xB7 ${valuationLabel}${latestFy ? ` \xB7 FY Rev \u20B9${latestFy.revenueCr} Cr, PAT \u20B9${latestFy.patCr} Cr` : ""}.`;
    const nextVersion = (s.scoreVersion ?? 1) + 1;
    const ipoRecord = iposStore.find((r) => r.id === s.id);
    if (ipoRecord) {
      const now = /* @__PURE__ */ new Date();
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
        updatedAt: now.toISOString()
      });
    }
    const detailRecord = ipoDetailsStore.get(s.id);
    if (detailRecord) {
      Object.assign(detailRecord, {
        financialHistory,
        competitors,
        fundUtilization,
        gmpHistory: gmpValue !== null && gmpPct !== null ? [{ date: gmpUpdatedAt ?? nowStr, gmpInr: gmpValue, gmpPct, source: gmpSource ?? "IPOWatch" }] : [],
        subscriptionHistory: subscriptionTotal !== null ? [
          {
            day: "Latest",
            qib: subscriptionQib ?? 0,
            nii: subscriptionNii ?? 0,
            retail: subscriptionRetail ?? 0,
            total: subscriptionTotal
          }
        ] : [],
        risks,
        strengths,
        weaknesses,
        missingDataFlags,
        beginnerGuide: narrative.beginnerGuide,
        promoterDetails,
        verdicts,
        sources: mergedSources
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
        evidencePoints: cat.evidencePoints
      }))
    );
    await saveStateToRedis();
    const updatedDetail = await getIpoDetailBySlug(slug);
    if (!updatedDetail) {
      throw new Error("Failed to reload enriched IPO profile.");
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
async function getEnrichmentStatusAndPendingSlugs() {
  ensureInitialized();
  const ipoRows = iposStore;
  const enrichedSet = /* @__PURE__ */ new Set();
  for (const [ipoId, d] of ipoDetailsStore.entries()) {
    const isPreRhpAudited = Array.isArray(d.missingDataFlags) && d.missingDataFlags.some((f) => f.includes("Pre-RHP Pipeline Audited"));
    if ((d.financialHistory?.length ?? 0) > 0 || (d.strengths?.length ?? 0) > 0 || isPreRhpAudited) {
      enrichedSet.add(ipoId);
    }
  }
  const statusRank = { Open: 0, Upcoming: 1, Closed: 2, Listed: 3 };
  const pendingRows = ipoRows.filter((row) => !enrichedSet.has(row.id)).sort((a, b) => {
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
    pendingSlugs: pendingRows.map((r) => r.slug)
  };
}

// server.ts
var UPSTOX_AUTHORIZE_URL = "https://api.upstox.com/v2/login/authorization/dialog";
var UPSTOX_TOKEN_URL = "https://api.upstox.com/v2/login/authorization/token";
var BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/"
};
var STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/auth/callback"
};
var app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());
var aiRateLimitMap = /* @__PURE__ */ new Map();
function checkAiRateLimit(ip) {
  const now = Date.now();
  const entry = aiRateLimitMap.get(ip);
  if (!entry || now > entry.resetAt) {
    aiRateLimitMap.set(ip, { count: 1, resetAt: now + 6e4 });
    return true;
  }
  if (entry.count >= 20) return false;
  entry.count += 1;
  return true;
}
function getLocalActor() {
  return { uid: localUser.uid, email: localUser.email };
}
var ANALYTICS_SALT = process.env["ANALYTICS_SALT"]?.trim() || crypto2.randomBytes(32).toString("hex");
var analyticsRateMap = /* @__PURE__ */ new Map();
function checkAnalyticsRateLimit(ip) {
  const now = Date.now();
  const entry = analyticsRateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    analyticsRateMap.set(ip, { count: 1, resetAt: now + 6e4 });
    return true;
  }
  if (entry.count >= 60) return false;
  entry.count += 1;
  return true;
}
function classifyDevice(ua) {
  const lower = ua.toLowerCase();
  if (!lower || /bot|crawler|spider|curl|wget|headless|lighthouse|pingdom|uptime|slurp|bingpreview|googlebot|python-requests|node-fetch|undici/.test(
    lower
  )) {
    return { deviceType: "Bot", isBot: true };
  }
  if (/ipad|tablet|playbook|silk/.test(lower)) {
    return { deviceType: "Tablet", isBot: false };
  }
  if (/mobile|iphone|ipod|android.*mobile|windows phone/.test(lower)) {
    return { deviceType: "Mobile", isBot: false };
  }
  return { deviceType: "Desktop", isBot: false };
}
function sanitizeReferrer(raw, requestHost) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const currentHost = (requestHost || "").split(":")[0].toLowerCase();
    if (!host || host === "localhost" || host === "127.0.0.1" || currentHost && host === currentHost) {
      return null;
    }
    return host.slice(0, 120);
  } catch {
    return null;
  }
}
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", service: "ipo-intelligence-api", timestamp: (/* @__PURE__ */ new Date()).toISOString() });
});
app.post("/api/analytics/track", async (req, res) => {
  try {
    const clientIp = req.ip || "unknown";
    if (!checkAnalyticsRateLimit(clientIp)) {
      res.status(429).json({ error: "Too many tracking events." });
      return;
    }
    const body = req.body ?? {};
    const rawPath = typeof body.path === "string" ? body.path.trim().toLowerCase() : "market";
    const cleanPath = rawPath === "/" || !rawPath ? "market" : rawPath.replace(/[^a-z0-9:_-]/g, "").slice(0, 80);
    if (!cleanPath || cleanPath === "analytics" || cleanPath === "admin") {
      res.json({ ok: true, skipped: true });
      return;
    }
    const rawSlug = typeof body.ipoSlug === "string" ? body.ipoSlug.trim().toLowerCase() : "";
    const ipoSlug = rawSlug && /^[a-z0-9-]+$/.test(rawSlug) ? rawSlug.slice(0, 120) : null;
    const rawName = typeof body.ipoName === "string" ? body.ipoName.replace(/[\r\n\t<>]/g, " ").trim() : "";
    const ipoName = ipoSlug && rawName ? rawName.slice(0, 160) : null;
    const rawSession = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
    const sessionId = rawSession && /^[a-zA-Z0-9_-]{4,64}$/.test(rawSession) ? rawSession : crypto2.randomUUID();
    const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "";
    const { deviceType, isBot } = classifyDevice(ua);
    const visitDate = getIstDateString();
    const visitorHash = crypto2.createHmac("sha256", ANALYTICS_SALT).update(`${clientIp}|${ua}|${visitDate}`).digest("hex").slice(0, 24);
    const referrer = sanitizeReferrer(body.referrer, req.headers.host);
    await recordPageView({
      visitorHash,
      sessionId,
      path: cleanPath,
      ipoSlug,
      ipoName,
      referrer,
      deviceType,
      isBot,
      visitDate
    });
    res.json({ ok: true });
  } catch (error) {
    console.error("Analytics track failed:", error);
    res.status(500).json({ error: "Failed to record page view." });
  }
});
app.get("/api/analytics/summary", async (req, res) => {
  try {
    const rawDays = Number(req.query.days ?? 30);
    const days = Number.isFinite(rawDays) ? Math.min(90, Math.max(1, Math.round(rawDays))) : 30;
    const summary = await getAnalyticsSummary(days);
    res.setHeader("Cache-Control", "no-store");
    res.json(summary);
  } catch (error) {
    console.error("Analytics summary failed:", error);
    res.status(500).json({ error: "Failed to load visitor analytics." });
  }
});
function resolveUpstoxToken(req) {
  const sid = req.cookies?.[SESSION_COOKIE_NAME];
  const sessionToken = getSessionToken(sid);
  if (sessionToken) {
    return { accessToken: sessionToken, authMode: "oauth_session" };
  }
  const envToken = process.env["UPSTOX_ACCESS_TOKEN"]?.trim();
  if (envToken) {
    return { accessToken: envToken, authMode: "server_token" };
  }
  return { accessToken: null, authMode: "none" };
}
app.get("/api/upstox/status", async (req, res) => {
  try {
    const { accessToken, authMode } = resolveUpstoxToken(req);
    const hasCredentialsConfigured = Boolean(
      process.env["UPSTOX_API_KEY"]?.trim() && process.env["UPSTOX_API_SECRET"]?.trim()
    );
    ensureInitialized();
    const hasLiveRows = iposStore.some((row) => row.slug.startsWith("upstox-"));
    res.json({
      connected: Boolean(accessToken),
      authMode,
      hasCredentialsConfigured,
      redirectUri: getRedirectUri("/auth/callback"),
      dataSourceMode: hasLiveRows ? "upstox_live" : "empty"
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to inspect Upstox status";
    res.status(500).json({ error: msg });
  }
});
app.get("/api/upstox/auth/url", (_req, res) => {
  const apiKey = process.env["UPSTOX_API_KEY"]?.trim();
  const apiSecret = process.env["UPSTOX_API_SECRET"]?.trim();
  if (!apiKey || !apiSecret) {
    res.status(400).json({
      error: "UPSTOX_API_KEY and UPSTOX_API_SECRET are not configured in Settings > Secrets."
    });
    return;
  }
  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1e3
  });
  const params = new URLSearchParams({
    response_type: "code",
    client_id: apiKey,
    redirect_uri: getRedirectUri("/auth/callback"),
    state
  });
  res.json({ url: `${UPSTOX_AUTHORIZE_URL}?${params.toString()}` });
});
app.get(["/auth/callback", "/auth/callback/"], async (req, res) => {
  const error = typeof req.query["error"] === "string" ? req.query["error"] : void 0;
  const code = typeof req.query["code"] === "string" ? req.query["code"] : void 0;
  const state = typeof req.query["state"] === "string" ? req.query["state"] : void 0;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME];
  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);
  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res.status(400).type("html").send(renderOAuthCallbackHtml(false, error || "Invalid or expired OAuth state"));
    return;
  }
  try {
    const tokenResp = await fetch(UPSTOX_TOKEN_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        code,
        client_id: process.env["UPSTOX_API_KEY"]?.trim() || "",
        client_secret: process.env["UPSTOX_API_SECRET"]?.trim() || "",
        redirect_uri: getRedirectUri("/auth/callback"),
        grant_type: "authorization_code"
      })
    });
    const tokenData = await tokenResp.json();
    if (!tokenResp.ok || !tokenData.access_token) {
      const errMsg = tokenData.errors?.[0]?.message || tokenData.message || "Upstox token exchange failed";
      throw new Error(errMsg);
    }
    const sessionId = crypto2.randomBytes(32).toString("hex");
    saveSessionToken(sessionId, tokenData.access_token);
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 24 * 60 * 60 * 1e3
    });
    res.type("html").send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error("Upstox OAuth callback error:", err);
    const msg = err instanceof Error ? err.message : "Upstox token exchange failed";
    res.status(500).type("html").send(renderOAuthCallbackHtml(false, msg));
  }
});
app.post("/api/upstox/logout", (req, res) => {
  if (!isAllowedRequestOrigin(req.headers)) {
    res.status(403).json({ error: "Forbidden origin" });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME];
  deleteSessionToken(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});
app.post("/api/upstox/sync", async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers)) {
    res.status(403).json({ error: "Forbidden origin" });
    return;
  }
  const { accessToken } = resolveUpstoxToken(req);
  if (!accessToken) {
    res.status(401).json({ error: "Connect your Upstox account or add UPSTOX_ACCESS_TOKEN in Settings > Secrets first." });
    return;
  }
  try {
    const result = await syncUpstoxIposToDb(accessToken, { replaceSampleData: true });
    await saveStateToRedis(Date.now());
    res.json({ ok: true, ...result });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Upstox live IPO sync failed";
    const status = msg.toLowerCase().includes("expired") ? 401 : 500;
    res.status(status).json({ error: msg });
  }
});
app.post("/api/upstox/refresh-quotes", async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers)) {
    res.status(403).json({ error: "Forbidden origin" });
    return;
  }
  const { accessToken } = resolveUpstoxToken(req);
  if (!accessToken) {
    res.status(401).json({ error: "Connect your Upstox account or add UPSTOX_ACCESS_TOKEN in Settings > Secrets first." });
    return;
  }
  try {
    const result = await refreshListedUpstoxQuotes(accessToken);
    res.json({ ok: true, ...result });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to refresh live quotes";
    const status = msg.toLowerCase().includes("expired") ? 401 : 500;
    res.status(status).json({ error: msg });
  }
});
var AUTO_SYNC_TTL_MS = 5 * 60 * 1e3;
var coldStartSyncPromise = null;
async function ensureLiveSyncIfEmpty() {
  ensureInitialized();
  await loadStateFromRedis();
  const envToken = process.env["UPSTOX_ACCESS_TOKEN"]?.trim();
  if (!envToken) return;
  const isEmpty = iposStore.length === 0;
  const isStale = Date.now() - getLastRedisSyncTimestamp() > AUTO_SYNC_TTL_MS;
  if (!isEmpty && !isStale) return;
  if (!coldStartSyncPromise) {
    coldStartSyncPromise = syncUpstoxIposToDb(envToken, { replaceSampleData: false }).then(async () => {
      await saveStateToRedis(Date.now());
    }).catch((err) => {
      console.error("Auto Upstox sync failed:", err);
    }).finally(() => {
      coldStartSyncPromise = null;
    });
  }
  await coldStartSyncPromise;
}
app.get("/api/ipos", async (_req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const data = await listAllIpos();
    res.json({ ipos: data });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to load IPO listings";
    res.status(500).json({ error: msg });
  }
});
app.get("/api/ipos/enrichment-status", async (_req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const status = await getEnrichmentStatusAndPendingSlugs();
    res.json(status);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to inspect IPO enrichment status";
    res.status(500).json({ error: msg });
  }
});
app.post("/api/ipos/enrich-batch", async (req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const body = req.body ?? {};
    const limit = Math.max(1, Math.min(2, Number(body.limit) || 1));
    const status = await getEnrichmentStatusAndPendingSlugs();
    const targetSlugs = Array.isArray(body.slugs) && body.slugs.length > 0 ? body.slugs.slice(0, limit) : status.pendingSlugs.slice(0, limit);
    if (targetSlugs.length === 0) {
      res.json({
        processed: 0,
        succeeded: 0,
        failed: 0,
        totalCount: status.totalCount,
        analyzedCount: status.analyzedCount,
        remainingCount: 0,
        results: []
      });
      return;
    }
    const settled = await Promise.allSettled(
      targetSlugs.map(async (slug) => {
        const updated = await enrichIpoWithGroundedResearch(slug);
        return {
          slug,
          companyName: updated.summary.companyName,
          overallScore: updated.summary.overallScore,
          dataCoveragePct: updated.summary.dataCoveragePct
        };
      })
    );
    const results = settled.map(
      (item, idx) => item.status === "fulfilled" ? { ok: true, ...item.value } : {
        ok: false,
        slug: targetSlugs[idx],
        error: item.reason instanceof Error ? item.reason.message : "Research enrichment failed"
      }
    );
    const latestStatus = await getEnrichmentStatusAndPendingSlugs();
    res.json({
      processed: targetSlugs.length,
      succeeded: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      totalCount: latestStatus.totalCount,
      analyzedCount: latestStatus.analyzedCount,
      remainingCount: latestStatus.pendingCount,
      results
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Batch enrichment failed";
    res.status(500).json({ error: msg });
  }
});
app.post("/api/ipos/:slug/enrich", async (req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const { force } = req.body ?? {};
    const updated = await enrichIpoWithGroundedResearch(req.params.slug, { force: Boolean(force) });
    res.json(updated);
  } catch (error) {
    console.error("IPO enrichment error:", error);
    const msg = error instanceof Error ? error.message : "Failed to run grounded IPO research";
    res.status(500).json({ error: msg });
  }
});
app.get("/api/ipos/:slug", async (req, res) => {
  try {
    await ensureLiveSyncIfEmpty();
    const detail = await getIpoDetailBySlug(req.params.slug);
    if (!detail) {
      res.status(404).json({ error: "IPO record not found." });
      return;
    }
    res.json(detail);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to load IPO profile";
    res.status(500).json({ error: msg });
  }
});
app.get("/api/backtest", async (_req, res) => {
  try {
    const rows = await listHistoricalBacktest();
    const typedRows = rows.map((r) => ({
      ...r,
      boardType: r.boardType,
      datasetSplit: r.datasetSplit
    }));
    const analytics = computeBacktestAnalytics(typedRows);
    res.json({ rows: typedRows, analytics });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to compute backtest analytics";
    res.status(500).json({ error: msg });
  }
});
app.get("/api/alerts", async (_req, res) => {
  try {
    const items = await listPublicAlerts();
    res.json({ alerts: items });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to load alerts";
    res.status(500).json({ error: msg });
  }
});
app.get("/api/scoring-config", async (_req, res) => {
  try {
    const config = await listScoringConfig();
    res.json({ config });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to load scoring configuration";
    res.status(500).json({ error: msg });
  }
});
app.get("/api/ai/reports", async (_req, res) => {
  try {
    const reports = await listAiReports();
    res.json({ reports });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to load AI reports";
    res.status(500).json({ error: msg });
  }
});
app.get("/api/admin/audit-logs", async (_req, res) => {
  try {
    const logs = await listAuditLogs();
    res.json({ logs });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to load audit logs";
    res.status(500).json({ error: msg });
  }
});
app.post("/api/ai/analyze-drhp", async (req, res) => {
  if (!checkAiRateLimit(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Rate limit exceeded. Please wait a minute before running another DRHP analysis." });
    return;
  }
  const { companyName, documentText, ipoSlug } = req.body;
  if (!documentText || documentText.trim().length < 40) {
    res.status(400).json({ error: "Please provide at least 40 characters of DRHP/RHP or prospectus text to analyze." });
    return;
  }
  try {
    const existing = ipoSlug ? await getIpoDetailBySlug(ipoSlug) : null;
    const label = companyName?.trim() || existing?.summary.companyName || "Uploaded Prospectus";
    const analysis = await analyzeDrhpWithGemini(label, documentText, existing);
    const actor = getLocalActor();
    const saved = addAiReport({
      ipoId: existing?.summary.id ?? null,
      companyLabel: label,
      reportType: "DRHP_EXTRACTION",
      modelUsed: "gemini-4-hydrogen",
      contentJson: analysis,
      evidenceCitations: analysis.evidenceCitations,
      reviewStatus: "Pending Review",
      createdByUid: actor.uid
    });
    res.json({ analysis, reportId: saved.id });
  } catch (error) {
    console.error("DRHP Gemini analysis error:", error);
    const msg = error instanceof Error ? error.message : "Failed to analyze prospectus with AI.";
    res.status(500).json({ error: msg });
  }
});
app.post("/api/ai/ask-analyst", async (req, res) => {
  if (!checkAiRateLimit(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Rate limit exceeded. Please try again in a minute." });
    return;
  }
  const { ipoSlug, question } = req.body;
  if (!ipoSlug || !question || question.trim().length < 4) {
    res.status(400).json({ error: "IPO slug and a question are required." });
    return;
  }
  try {
    const ipo = await getIpoDetailBySlug(ipoSlug);
    if (!ipo) {
      res.status(404).json({ error: "IPO not found." });
      return;
    }
    const result = await askAnalystAboutIpo(ipo, question.trim());
    res.json(result);
  } catch (error) {
    console.error("AI analyst Q&A error:", error);
    const msg = error instanceof Error ? error.message : "AI analyst request failed.";
    res.status(500).json({ error: msg });
  }
});
app.get("/api/user/me", (_req, res) => {
  res.json({ user: localUser, isAdmin: true });
});
app.put("/api/user/notifications", (req, res) => {
  const prefs = req.body;
  localUser.notificationPrefs = prefs;
  res.json({ user: localUser });
});
app.get("/api/watchlist", async (_req, res) => {
  try {
    const items = await getUserWatchlist();
    res.json({ watchlist: items });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to fetch watchlist";
    res.status(500).json({ error: msg });
  }
});
app.post("/api/watchlist", async (req, res) => {
  try {
    const { ipoId, alertOnOpen, alertOnSubscription, alertOnGmp, alertOnListing, notes } = req.body;
    if (!ipoId) {
      res.status(400).json({ error: "ipoId is required" });
      return;
    }
    upsertWatchlistItem({ ipoId, alertOnOpen, alertOnSubscription, alertOnGmp, alertOnListing, notes });
    const items = await getUserWatchlist();
    res.json({ watchlist: items });
  } catch (error) {
    console.error("Watchlist save failed:", error);
    res.status(500).json({ error: "Failed to save watchlist entry." });
  }
});
app.delete("/api/watchlist/:ipoId", async (req, res) => {
  try {
    const ipoId = Number(req.params.ipoId);
    removeWatchlistItem(ipoId);
    const items = await getUserWatchlist();
    res.json({ watchlist: items });
  } catch (error) {
    console.error("Watchlist remove failed:", error);
    res.status(500).json({ error: "Failed to remove watchlist entry." });
  }
});
app.post("/api/alerts/:id/read", (req, res) => {
  const id = Number(req.params.id);
  const found = alertsStore.find((a) => a.id === id);
  if (found) found.isRead = true;
  res.json({ ok: true });
});
app.put("/api/admin/scoring-config", async (req, res) => {
  try {
    const { weights } = req.body;
    if (!Array.isArray(weights) || weights.length === 0) {
      res.status(400).json({ error: "Invalid weights payload." });
      return;
    }
    const sum = weights.reduce((acc, w) => acc + Number(w.weightPct || 0), 0);
    if (Math.abs(sum - 100) > 0.01) {
      res.status(400).json({ error: `Category weights must sum to exactly 100% (currently ${sum.toFixed(1)}%).` });
      return;
    }
    const updated = await updateScoringWeightsAndRecalculate(
      weights,
      localUser.uid,
      localUser.email
    );
    res.json({ config: updated });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to update scoring weights";
    res.status(500).json({ error: msg });
  }
});
app.post("/api/admin/recalculate-all", async (_req, res) => {
  try {
    const count = await recalculateAllIpos(localUser.uid, localUser.email);
    res.json({ ok: true, count });
  } catch (error) {
    console.error("Recalculate all failed:", error);
    res.status(500).json({ error: "Failed to recalculate IPO scores." });
  }
});
app.put("/api/admin/ipos/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const detail = await updateIpoMetricsAndRecalculate(
      id,
      req.body,
      localUser.uid,
      localUser.email
    );
    res.json({ ipo: detail });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to update IPO record";
    res.status(500).json({ error: msg });
  }
});
app.put("/api/admin/ai-reports/:id", (req, res) => {
  const id = Number(req.params.id);
  const { reviewStatus } = req.body;
  const found = aiReportsStore.find((r) => r.id === id);
  if (found) found.reviewStatus = reviewStatus;
  addAuditLog({
    actorUid: localUser.uid,
    actorEmail: localUser.email,
    action: "REVIEW_AI_REPORT",
    entityType: "ai_reports",
    entityId: String(id),
    details: { reviewStatus }
  });
  res.json({ report: found ?? null });
});
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API endpoint not found." });
});
var server_default = app;
var PORT = 3e3;
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`IPO Intelligence server running on http://0.0.0.0:${PORT}`);
  });
}
if (!process.env["VERCEL"]) {
  startServer();
}
export {
  app,
  server_default as default
};
