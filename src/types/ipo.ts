export type BoardType = 'Mainboard' | 'SME';
export type IpoStatus = 'Upcoming' | 'Open' | 'Closed' | 'Listed';
export type RiskLevel = 'Low' | 'Medium' | 'High' | 'Critical';
export type ValuationLabel =
  | 'Undervalued'
  | 'Fairly Valued'
  | 'Expensively Valued'
  | 'Extremely Overvalued'
  | 'Pending Price Band'
  | 'Awaiting RHP Financials';
export type ConfidenceLevel = 'High' | 'Moderate' | 'Low' | 'Insufficient Data';

export interface FinancialYearMetric {
  fy: string;
  revenueCr: number;
  ebitdaCr: number;
  ebitdaMarginPct: number;
  patCr: number;
  patMarginPct: number;
  eps: number;
  ocfCr: number;
  fcfCr: number;
  borrowingsCr: number;
  cashCr: number;
  roePct: number;
  rocePct: number;
  source: string;
  sourceUrl: string;
  updatedAt: string;
}

export interface CompetitorPeer {
  name: string;
  ticker: string;
  marketCapCr: number;
  revenueCr: number;
  patCr: number;
  ebitdaMarginPct: number;
  peRatio: number;
  roePct: number;
  rocePct: number;
  debtToEquity: number;
  revenueGrowthPct: number;
  source: string;
}

export interface FundUtilizationItem {
  objective: string;
  amountCr: number;
  pct: number;
  category: 'Capex' | 'Debt Repayment' | 'Working Capital' | 'General Corporate' | 'OFS to Selling Shareholders';
  description: string;
}

export interface GmpPoint {
  date: string;
  gmpInr: number;
  gmpPct: number;
  source: string;
}

export interface SubscriptionPoint {
  day: string;
  qib: number;
  nii: number;
  retail: number;
  total: number;
}

export interface RiskItem {
  title: string;
  category: 'Business' | 'Financial' | 'Legal' | 'Regulatory' | 'Customer Concentration' | 'Supplier' | 'Competitive' | 'Valuation';
  severity: RiskLevel;
  explanation: string;
  evidence: string;
}

export interface StrengthWeaknessItem {
  title: string;
  detail: string;
  metric: string;
}

export interface GlossaryTerm {
  term: string;
  simpleExplanation: string;
  exampleInThisIpo: string;
}

export interface BeginnerGuide {
  whatCompanyDoes: string;
  howItMakesMoney: string;
  whoCustomersAre: string;
  whyGoingPublic: string;
  isProfitable: string;
  isExpensiveOrCheap: string;
  biggestRisks: string;
  whatMakesAttractive: string;
  whatCouldGoWrong: string;
  investorSuitability: string;
  glossaryTerms: GlossaryTerm[];
}

export interface PromoterDetails {
  promoters: string[];
  managementExperience: string;
  previousTrackRecord: string;
  dilutionPct: number;
  governanceNotes: string;
  relatedPartyTransactionsCr: number;
  relatedPartySummary: string;
  litigationCount: number;
  litigationExposureCr: number;
  regulatoryIssues: string;
  anchorInvestors: string[];
  institutionalNotes: string;
}

export interface VerdictPerspective {
  horizon: 'Listing Perspective' | 'Medium-Term (3-6M)' | 'Long-Term (1-3Y)';
  score: number;
  stance: string;
  positiveFactors: string[];
  negativeFactors: string[];
  keyRisks: string[];
  supportingEvidence: string[];
  confidenceLevel: ConfidenceLevel;
  whatWouldChangeVerdict: string;
}

export interface ScenarioCase {
  label: 'Bull Case' | 'Base Case' | 'Bear Case';
  listingRangeInr: string;
  impliedReturnPct: string;
  assumptions: string;
}

export interface VerdictBundle {
  listing: VerdictPerspective;
  mediumTerm: VerdictPerspective;
  longTerm: VerdictPerspective;
  scenarios: ScenarioCase[];
}

export interface SourceDocument {
  title: string;
  publisher: string;
  type: 'Primary' | 'Secondary';
  url: string;
  period: string;
  verified: boolean;
  lastCheckedAt: string;
  discrepancyNote?: string;
}

export interface CategoryScoreResult {
  categoryKey: string;
  categoryName: string;
  weightPct: number;
  rawScore: number | null;
  dataCoveragePct: number;
  weightedContribution: number;
  rationale: string;
  evidencePoints: string[];
}

export interface IpoSummary {
  id: number;
  slug: string;
  companyName: string;
  symbol: string;
  logoInitials: string;
  logoColor: string;
  exchange: string;
  boardType: BoardType;
  sector: string;
  status: IpoStatus;
  priceMin: number | null;
  priceMax: number | null;
  lotSize: number | null;
  issueSizeCr: number | null;
  freshIssueCr: number | null;
  ofsCr: number | null;
  openDate: string | null;
  closeDate: string | null;
  allotmentDate: string | null;
  listingDate: string | null;
  issuePrice: number | null;
  listingPrice: number | null;
  currentPrice: number | null;
  gmpValue: number | null;
  gmpPct: number | null;
  gmpSource: string | null;
  gmpUpdatedAt: string | null;
  subscriptionQib: number | null;
  subscriptionNii: number | null;
  subscriptionRetail: number | null;
  subscriptionEmployee: number | null;
  subscriptionShareholder: number | null;
  subscriptionTotal: number | null;
  promoterHoldingPre: number | null;
  promoterHoldingPost: number | null;
  pledgedPct: number | null;
  peRatio: number | null;
  pbRatio: number | null;
  evEbitda: number | null;
  priceToSales: number | null;
  marketCapCr: number | null;
  earningsYieldPct: number | null;
  roePct: number | null;
  rocePct: number | null;
  debtToEquity: number | null;
  currentRatio: number | null;
  interestCoverage: number | null;
  isProfitable: boolean;
  valuationLabel: ValuationLabel;
  dataCoveragePct: number;
  confidenceLevel: ConfidenceLevel;
  riskLevel: RiskLevel;
  overallScore: number | null;
  ratingLabel: string;
  verdictSummary: string;
  businessSummary: string;
  revenueGrowth3YrCagr: number | null;
  patGrowth3YrCagr: number | null;
  isFeatured: boolean;
  scoreVersion: number;
  updatedAt: string;
}

export interface IpoDetailBundle {
  summary: IpoSummary;
  categoryScores: CategoryScoreResult[];
  financialHistory: FinancialYearMetric[];
  competitors: CompetitorPeer[];
  fundUtilization: FundUtilizationItem[];
  gmpHistory: GmpPoint[];
  subscriptionHistory: SubscriptionPoint[];
  risks: RiskItem[];
  strengths: StrengthWeaknessItem[];
  weaknesses: StrengthWeaknessItem[];
  missingDataFlags: string[];
  beginnerGuide: BeginnerGuide;
  promoterDetails: PromoterDetails;
  verdicts: VerdictBundle;
  sources: SourceDocument[];
}

export interface HistoricalBacktestRow {
  id: number;
  companyName: string;
  symbol: string;
  sector: string;
  boardType: BoardType;
  listingYear: number;
  datasetSplit: 'Train (2021-2023)' | 'Test Out-of-Sample (2024-2026)';
  issuePrice: number;
  peAtIssue: number;
  roeAtIssue: number;
  revenueGrowthAtIssue: number;
  subscriptionTotal: number;
  gmpPctAtClose: number;
  overallScoreAtIssue: number;
  listingDayReturnPct: number;
  week1ReturnPct: number;
  month1ReturnPct: number;
  month3ReturnPct: number;
  month6ReturnPct: number;
  year1ReturnPct: number | null;
  source: string;
}

export interface ScoringConfigItem {
  id: number;
  categoryKey: string;
  categoryName: string;
  weightPct: number;
  description: string;
  updatedAt: string;
}

export interface WatchlistEntry {
  id: number;
  ipoId: number;
  companyName: string;
  symbol: string;
  status: IpoStatus;
  boardType: BoardType;
  sector: string;
  openDate: string | null;
  closeDate: string | null;
  listingDate: string | null;
  overallScore: number | null;
  ratingLabel: string;
  gmpPct: number | null;
  subscriptionTotal: number | null;
  alertOnOpen: boolean;
  alertOnSubscription: boolean;
  alertOnGmp: boolean;
  alertOnListing: boolean;
  notes: string;
  createdAt: string;
}

export interface AlertItem {
  id: number;
  ipoId: number;
  companyName: string;
  alertType: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface AnalyticsDailyPoint {
  date: string;
  views: number;
  uniqueVisitors: number;
  desktopViews: number;
  mobileViews: number;
}

export interface AnalyticsTopIpo {
  ipoSlug: string;
  ipoName: string;
  views: number;
  uniqueVisitors: number;
}

export interface AnalyticsPageCount {
  path: string;
  views: number;
  uniqueVisitors: number;
}

export interface AnalyticsDeviceCount {
  deviceType: string;
  views: number;
}

export interface AnalyticsReferrerCount {
  referrer: string;
  views: number;
}

export interface AnalyticsRecentVisit {
  id: number;
  path: string;
  ipoSlug: string | null;
  ipoName: string | null;
  deviceType: string;
  referrer: string | null;
  visitDate: string;
  createdAt: string;
}

export interface AnalyticsSummary {
  days: number;
  todayIst: string;
  todayViews: number;
  todayUniqueVisitors: number;
  periodViews: number;
  periodUniqueVisitors: number;
  periodSessions: number;
  allTimeViews: number;
  allTimeUniqueVisitors: number;
  botHits: number;
  daily: AnalyticsDailyPoint[];
  topIpos: AnalyticsTopIpo[];
  topPages: AnalyticsPageCount[];
  devices: AnalyticsDeviceCount[];
  referrers: AnalyticsReferrerCount[];
  recentVisits: AnalyticsRecentVisit[];
}

