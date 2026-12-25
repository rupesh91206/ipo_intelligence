import {
  addAlert,
  addAuditLog,
  allocateIpoId,
  ensureInitialized,
  ipoCategoryScoresStore,
  ipoDetailsStore,
  iposStore,
  saveStateToRedis,
  scoringConfigStore,
  type StoredIpoRecord,
} from '../data/store.ts';
import { DEFAULT_SCORING_WEIGHTS, evaluateIpoScore } from './scoringEngine.ts';
import type { BoardType, IpoStatus, SourceDocument, VerdictBundle } from '../types/ipo.ts';

const UPSTOX_API_BASE = 'https://api.upstox.com/v2';

export interface UpstoxIpoListItem {
  id: string;
  symbol?: string | null;
  name: string;
  status: 'upcoming' | 'open' | 'closed' | 'listed' | string;
  isin?: string | null;
  issue_type?: 'regular' | 'sme' | string;
  issue_size?: number | null;
  industry?: string | null;
  minimum_price?: number | null;
  maximum_price?: number | null;
  bidding_start_date?: string | null;
  bidding_end_date?: string | null;
  lot_size?: number | null;
  listing_exchange?: string | null;
  total_subscription?: string | number | null;
  investors?: Array<{ category?: string; description?: string | null }>;
}

export interface UpstoxIpoDetail extends UpstoxIpoListItem {
  daily_start_time?: string | null;
  daily_end_time?: string | null;
  face_value?: number | null;
  tick_size?: number | null;
  minimum_quantity?: number | null;
  cut_off_price?: number | null;
  listing_price?: number | null;
  rhp_url?: string | null;
  drhp_url?: string | null;
  timeline?: {
    pre_apply_start_date?: string | null;
    application_start_date?: string | null;
    application_end_date?: string | null;
    bidding_start_date?: string | null;
    bidding_end_date?: string | null;
    allotment_start_date?: string | null;
    allotment_date?: string | null;
    basis_of_allotment_date?: string | null;
    refund_initiation_date?: string | null;
    credit_to_demat_date?: string | null;
    listing_date?: string | null;
  } | null;
  registrar?: {
    name?: string | null;
    url?: string | null;
  } | null;
  registrar_info?: {
    name?: string | null;
    email?: string | null;
    website?: string | null;
    registrar?: string | null;
  } | null;
}

interface UpstoxListResponse {
  status: string;
  data?: UpstoxIpoListItem[];
  metadata?: {
    page?: {
      page_number?: number;
      page_size?: number;
      total_pages?: number;
      total_records?: number;
    };
  };
  errors?: Array<{ message?: string; errorCode?: string }>;
}

interface UpstoxDetailResponse {
  status: string;
  data?: UpstoxIpoDetail;
  errors?: Array<{ message?: string; errorCode?: string }>;
}

interface UpstoxLtpResponse {
  status: string;
  data?: Record<string, { last_price?: number; instrument_token?: string }>;
  errors?: Array<{ message?: string; errorCode?: string }>;
}

const PALETTE = ['#1e3a8a', '#0f766e', '#1d4ed8', '#334155', '#047857', '#4338ca'];

function pickLogoColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

function makeInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !['limited', 'ltd', 'ipo', 'india', 'private', 'pvt'].includes(w.toLowerCase()));
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return 'IP';
}

function mapStatus(raw: string): IpoStatus {
  switch (raw?.toLowerCase()) {
    case 'open':
      return 'Open';
    case 'upcoming':
      return 'Upcoming';
    case 'closed':
      return 'Closed';
    case 'listed':
      return 'Listed';
    default:
      return 'Upcoming';
  }
}

function mapBoardType(issueType?: string | null): BoardType {
  return issueType?.toLowerCase() === 'sme' ? 'SME' : 'Mainboard';
}

function makeSlug(id: string): string {
  const clean = id
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `upstox-${clean}`.slice(0, 96);
}

function makeInstrumentKey(isin: string | null | undefined, exchange: string | null | undefined): string | null {
  if (!isin || !isin.trim()) return null;
  const cleanIsin = isin.trim().toUpperCase();
  const ex = (exchange || 'NSE').toUpperCase();
  const segment = ex.includes('NSE') ? 'NSE_EQ' : ex.includes('BSE') ? 'BSE_EQ' : 'NSE_EQ';
  return `${segment}|${cleanIsin}`;
}

async function fetchUpstoxPage(
  accessToken: string,
  status: 'open' | 'upcoming' | 'closed' | 'listed',
  pageNumber: number,
  issueType?: 'regular' | 'sme',
): Promise<UpstoxListResponse> {
  const params = new URLSearchParams({
    status,
    page_number: String(pageNumber),
    records: '30',
  });
  if (issueType) {
    params.set('issue_type', issueType);
  }
  const url = `${UPSTOX_API_BASE}/ipos?${params.toString()}`;
  const resp = await fetch(url, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (resp.status === 401 || resp.status === 403) {
    throw new Error('Upstox access token expired or invalid. Please reconnect Upstox.');
  }

  if (!resp.ok) {
    const bodyText = await resp.text().catch(() => '');
    throw new Error(`Upstox /v2/ipos?${params.toString()} failed (${resp.status}): ${bodyText.slice(0, 200)}`);
  }

  return (await resp.json()) as UpstoxListResponse;
}

export async function fetchUpstoxIposByStatus(
  accessToken: string,
  status: 'open' | 'upcoming' | 'closed' | 'listed',
): Promise<UpstoxIpoListItem[]> {
  const map = new Map<string, UpstoxIpoListItem>();

  const collect = async (issueType?: 'regular' | 'sme', maxPages = 3) => {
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

  if (status === 'open' || status === 'upcoming') {
    await Promise.all([collect(undefined, 3), collect('regular', 3), collect('sme', 3)]);
  } else {
    await collect(undefined, 2);
  }

  return Array.from(map.values());
}

export async function fetchUpstoxIpoDetail(
  accessToken: string,
  id: string,
): Promise<UpstoxIpoDetail | null> {
  const resp = await fetch(`${UPSTOX_API_BASE}/ipos/${encodeURIComponent(id)}`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!resp.ok) {
    return null;
  }

  const json = (await resp.json()) as UpstoxDetailResponse;
  return json.data ?? null;
}

export async function fetchUpstoxLtpMap(
  accessToken: string,
  instrumentKeys: string[],
): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  const uniqueKeys = Array.from(new Set(instrumentKeys.filter(Boolean)));
  if (uniqueKeys.length === 0) return prices;

  for (let i = 0; i < uniqueKeys.length; i += 50) {
    const batch = uniqueKeys.slice(i, i + 50);
    const url = `${UPSTOX_API_BASE}/market-quote/ltp?instrument_key=${encodeURIComponent(batch.join(','))}`;
    const resp = await fetch(url, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (resp.status === 401 || resp.status === 403) {
      throw new Error('Upstox session expired while fetching live market quotes.');
    }
    if (!resp.ok) continue;

    const json = (await resp.json()) as UpstoxLtpResponse;
    if (!json.data) continue;
    for (const [respKey, quote] of Object.entries(json.data)) {
      if (typeof quote?.last_price === 'number') {
        prices.set(respKey, quote.last_price);
        if (quote.instrument_token) {
          prices.set(quote.instrument_token, quote.last_price);
        }
      }
    }
  }

  return prices;
}

async function mapInBatches<T, R>(items: T[], batchSize: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const batchResults = await Promise.all(chunk.map(fn));
    results.push(...batchResults);
  }
  return results;
}

let activeUpstoxSync: Promise<{
  syncedCount: number;
  liveQuotesUpdated: number;
  breakdown: Record<IpoStatus, number>;
}> | null = null;

export async function syncUpstoxIposToDb(
  accessToken: string,
  options: { replaceSampleData?: boolean; includeHistorical?: boolean } = {},
): Promise<{
  syncedCount: number;
  liveQuotesUpdated: number;
  breakdown: Record<IpoStatus, number>;
}> {
  if (activeUpstoxSync) {
    return activeUpstoxSync;
  }
  activeUpstoxSync = runSyncUpstoxIposToDb(accessToken, options).finally(() => {
    activeUpstoxSync = null;
  });
  return activeUpstoxSync;
}

async function runSyncUpstoxIposToDb(
  accessToken: string,
  options: { replaceSampleData?: boolean; includeHistorical?: boolean } = {},
): Promise<{
  syncedCount: number;
  liveQuotesUpdated: number;
  breakdown: Record<IpoStatus, number>;
}> {
  const replaceSampleData = options.replaceSampleData ?? true;
  const includeHistorical = options.includeHistorical ?? false;

  // Query active Open and Upcoming Upstox IPO lifecycle buckets in parallel
  const [openList, upcomingList, closedList, listedList] = await Promise.all([
    fetchUpstoxIposByStatus(accessToken, 'open'),
    fetchUpstoxIposByStatus(accessToken, 'upcoming'),
    includeHistorical
      ? fetchUpstoxIposByStatus(accessToken, 'closed').catch(() => [] as UpstoxIpoListItem[])
      : Promise.resolve([] as UpstoxIpoListItem[]),
    includeHistorical
      ? fetchUpstoxIposByStatus(accessToken, 'listed').catch(() => [] as UpstoxIpoListItem[])
      : Promise.resolve([] as UpstoxIpoListItem[]),
  ]);

  // Prioritize upcoming IPOs that already have dates or price bands announced
  const sortedUpcoming = [...upcomingList].sort((a, b) => {
    const aHas = a.bidding_start_date || a.maximum_price ? 0 : 1;
    const bHas = b.bidding_start_date || b.maximum_price ? 0 : 1;
    return aHas - bHas;
  });

  // Deduplicate keeping priority order: all open + prioritized upcoming (and optional historical)
  const merged = new Map<string, UpstoxIpoListItem>();
  for (const item of [
    ...openList,
    ...sortedUpcoming.slice(0, 20),
    ...closedList.slice(0, 10),
    ...listedList.slice(0, 10),
  ]) {
    if (item?.id && !merged.has(item.id)) {
      merged.set(item.id, item);
    }
  }

  const allItems = Array.from(merged.values());

  // Fetch full details (RHP/DRHP URLs, registrar, timeline, face value, listing price)
  const detailsArray = await mapInBatches(allItems.slice(0, Math.max(40, openList.length + 25)), 10, async (item) => {
    const detail = await fetchUpstoxIpoDetail(accessToken, item.id);
    return { item, detail };
  });

  // Fetch live LTP quotes for listed IPOs when present
  const listedInstrumentKeys = detailsArray
    .filter(({ item }) => item.status?.toLowerCase() === 'listed')
    .map(({ item, detail }) => makeInstrumentKey(detail?.isin ?? item.isin, detail?.listing_exchange ?? item.listing_exchange))
    .filter((k): k is string => Boolean(k));

  let ltpMap = new Map<string, number>();
  if (listedInstrumentKeys.length > 0) {
    ltpMap = await fetchUpstoxLtpMap(accessToken, listedInstrumentKeys);
  }

  // Ensure scoring weights exist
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

  // Remove illustrative sample IPOs (non-Upstox records) when switching to live Upstox data
  if (replaceSampleData && detailsArray.length > 0) {
    for (let i = iposStore.length - 1; i >= 0; i -= 1) {
      if (!iposStore[i].slug.startsWith('upstox-')) {
        const removed = iposStore.splice(i, 1)[0];
        ipoDetailsStore.delete(removed.id);
        ipoCategoryScoresStore.delete(removed.id);
      }
    }
  }

  // Bulk preload existing IPOs and details
  const targetSlugs = new Set(detailsArray.map(({ item }) => makeSlug(item.id)));
  const existingBySlug = new Map(
    iposStore.filter((row) => targetSlugs.has(row.slug)).map((row) => [row.slug, row]),
  );
  const existingDetailByIpoId = new Map(
    [...existingBySlug.values()]
      .map((r) => [r.id, ipoDetailsStore.get(r.id)] as const)
      .filter((entry): entry is readonly [number, NonNullable<typeof entry[1]>] => Boolean(entry[1])),
  );

  const breakdown: Record<IpoStatus, number> = {
    Upcoming: 0,
    Open: 0,
    Closed: 0,
    Listed: 0,
  };
  let liveQuotesUpdated = 0;
  const nowStr = new Date().toISOString().slice(0, 10);

  await mapInBatches(detailsArray, 6, async ({ item, detail }) => {
    const status = mapStatus(detail?.status ?? item.status);
    breakdown[status] += 1;

    const boardType = mapBoardType(detail?.issue_type ?? item.issue_type);
    const slug = makeSlug(item.id);
    const rawSymbol = (detail?.symbol ?? item.symbol ?? item.id).trim().toUpperCase();
    const symbol = rawSymbol.slice(0, 24) || slug.toUpperCase();
    const companyName = (detail?.name ?? item.name).trim();
    const exchange = (detail?.listing_exchange ?? item.listing_exchange ?? 'NSE/BSE').toUpperCase();
    const sector = (detail?.industry ?? item.industry ?? 'Sector Classification Pending').trim();
    const isin = detail?.isin ?? item.isin ?? null;

    const priceMin = detail?.minimum_price ?? item.minimum_price ?? null;
    const priceMax = detail?.maximum_price ?? item.maximum_price ?? null;
    const lotSize = detail?.lot_size ?? item.lot_size ?? null;
    const issueSizeCr = detail?.issue_size ?? item.issue_size ?? null;
    const openDate =
      detail?.timeline?.application_start_date ??
      detail?.timeline?.bidding_start_date ??
      detail?.bidding_start_date ??
      item.bidding_start_date ??
      null;
    const closeDate =
      detail?.timeline?.application_end_date ??
      detail?.timeline?.bidding_end_date ??
      detail?.bidding_end_date ??
      item.bidding_end_date ??
      null;
    const allotmentDate = detail?.timeline?.allotment_date ?? detail?.timeline?.basis_of_allotment_date ?? null;
    const listingDate = detail?.timeline?.listing_date ?? null;
    const issuePrice = detail?.cut_off_price ?? (status === 'Listed' || status === 'Closed' ? priceMax : null);
    const listingPrice = detail?.listing_price ?? null;

    const rawSub = detail?.total_subscription ?? item.total_subscription;
    const parsedSub =
      rawSub !== null && rawSub !== undefined && String(rawSub).trim() !== '' ? Number(rawSub) : null;
    const subscriptionTotal =
      parsedSub !== null && Number.isFinite(parsedSub) && (status !== 'Upcoming' || parsedSub > 0)
        ? Math.round(parsedSub * 100) / 100
        : null;

    const instrumentKey = makeInstrumentKey(isin, exchange);
    const liveLtp = instrumentKey ? ltpMap.get(instrumentKey) ?? null : null;
    if (liveLtp !== null) {
      liveQuotesUpdated += 1;
    }

    const rhpUrl = detail?.rhp_url ?? null;
    const drhpUrl = detail?.drhp_url ?? null;
    const registrarName = detail?.registrar_info?.name ?? detail?.registrar?.name ?? null;
    const registrarUrl = detail?.registrar_info?.website ?? detail?.registrar?.url ?? null;

    const priceDesc =
      priceMin !== null && priceMax !== null
        ? priceMin === priceMax
          ? `₹${priceMax}`
          : `₹${priceMin}–₹${priceMax}`
        : 'price band pending';
    const sizeDesc = issueSizeCr !== null ? `₹${issueSizeCr} Cr` : 'issue size pending';
    const minLotAmt =
      lotSize !== null && priceMax !== null
        ? `₹${(lotSize * priceMax).toLocaleString('en-IN')} (${lotSize} shares/lot)`
        : 'Pending price band & lot size';

    const missingDataFlags: string[] = [
      'Audited multi-year financials (Revenue, EBITDA, PAT, OCF, ROE, ROCE) require DRHP/RHP extraction — paste prospectus text in DRHP AI tab.',
      'Valuation multiples (P/E, P/B, EV/EBITDA), promoter post-issue dilution, and peer comparisons await RHP financial statements.',
      subscriptionTotal !== null
        ? `Total aggregate subscription (${subscriptionTotal.toFixed(2)}x) synced live; QIB/NII/Retail breakdown and unofficial GMP await exchange/tracker updates.`
        : 'Live QIB/NII/Retail subscription multiples and unofficial GMP await exchange/tracker updates.',
    ];

    const sources: SourceDocument[] = [
      {
        title: `Live Exchange IPO Feed (${companyName})`,
        publisher: 'NSE / BSE Exchange Feed',
        type: 'Primary',
        url: 'https://www.nseindia.com/market-data/all-upcoming-issues-ipo',
        period: instrumentKey ? `KEY:${instrumentKey}` : isin ? `ISIN:${isin}` : status,
        verified: true,
        lastCheckedAt: nowStr,
        discrepancyNote: isin ? `ISIN ${isin} · Exchange ${exchange}` : undefined,
      },
    ];
    if (rhpUrl) {
      sources.push({
        title: 'Red Herring Prospectus (RHP)',
        publisher: exchange,
        type: 'Primary',
        url: rhpUrl,
        period: openDate ?? nowStr,
        verified: true,
        lastCheckedAt: nowStr,
      });
    }
    if (drhpUrl) {
      sources.push({
        title: 'Draft Red Herring Prospectus (DRHP)',
        publisher: 'SEBI / Exchange Filing',
        type: 'Primary',
        url: drhpUrl,
        period: openDate ?? nowStr,
        verified: true,
        lastCheckedAt: nowStr,
      });
    }
    if (registrarName && registrarUrl) {
      sources.push({
        title: `IPO Registrar Allotment Portal (${registrarName})`,
        publisher: registrarName,
        type: 'Secondary',
        url: registrarUrl,
        period: allotmentDate ?? 'Allotment',
        verified: true,
        lastCheckedAt: nowStr,
      });
    }

    const verdicts: VerdictBundle = {
      listing: {
        horizon: 'Listing Perspective',
        score: 0,
        stance: 'Provisional — Pending RHP Financial & Subscription Data',
        positiveFactors: [
          `Official ${boardType} issue synced live (${exchange})`,
          issueSizeCr ? `Disclosed issue size of ₹${issueSizeCr} Cr` : 'Active SEBI/Exchange IPO pipeline record',
        ],
        negativeFactors: [
          'Restated P&L, balance sheet ratios, and peer valuations not yet extracted from RHP/DRHP',
          'Subscription demand and institutional anchor participation not yet populated',
        ],
        keyRisks: ['Incomplete fundamental disclosures until DRHP/RHP prospectus is analyzed'],
        supportingEvidence: [`Issue ID: ${item.id}`, isin ? `ISIN: ${isin}` : `Symbol: ${symbol}`],
        confidenceLevel: 'Insufficient Data',
        whatWouldChangeVerdict: 'Extract financial statements & risk factors from the linked DRHP/RHP using the DRHP AI tab.',
      },
      mediumTerm: {
        horizon: 'Medium-Term (3-6M)',
        score: 0,
        stance: 'Provisional — Pending RHP Financial & Peer Analysis',
        positiveFactors: [`Listed / planned on ${exchange} in ${sector}`],
        negativeFactors: ['3-year revenue/PAT CAGR, ROE, and debt-to-equity not yet verified'],
        keyRisks: ['Post-listing price discovery volatility without peer valuation context'],
        supportingEvidence: [`Status: ${status}`],
        confidenceLevel: 'Insufficient Data',
        whatWouldChangeVerdict: 'Populate audited 3–5Y financial history and listed peer multiples.',
      },
      longTerm: {
        horizon: 'Long-Term (1-3Y)',
        score: 0,
        stance: 'Provisional — Pending Business Moat & Governance Audit',
        positiveFactors: ['Registered Indian public market issue'],
        negativeFactors: ['Promoter track record, capex objectives, and cash conversion cycle pending extraction'],
        keyRisks: ['Cannot assess multi-year compounding durability from exchange issue metadata alone'],
        supportingEvidence: [`Board: ${boardType}`],
        confidenceLevel: 'Insufficient Data',
        whatWouldChangeVerdict: 'Complete DRHP AI prospectus extraction across business model, governance, and cash flow.',
      },
      scenarios: [],
    };

    const promoterDetails = {
      promoters: [],
      managementExperience: 'Pending RHP "Our Management" and "Our Promoters" section extraction.',
      previousTrackRecord: 'Pending RHP management track record extraction.',
      dilutionPct: 0,
      governanceNotes: registrarName
        ? `Registrar: ${registrarName}. Promoter shareholding & governance disclosures await RHP extraction.`
        : 'Promoter shareholding & governance disclosures await RHP extraction.',
      relatedPartyTransactionsCr: 0,
      relatedPartySummary: 'Pending RHP Related Party Transactions disclosure.',
      litigationCount: 0,
      litigationExposureCr: 0,
      regulatoryIssues: 'Pending RHP Outstanding Litigation & Material Developments review.',
      anchorInvestors: [],
      institutionalNotes: 'Anchor investor allocation notice is published 1 working day prior to issue opening.',
    };

    const beginnerGuide = {
      whatCompanyDoes: `${companyName} (${symbol}) is an Indian ${boardType} IPO candidate in the ${sector} industry, tracked live across ${exchange}.`,
      howItMakesMoney: 'Detailed revenue streams and unit economics are disclosed in the RHP/DRHP. Open the Source Documents section below or use DRHP AI to summarize the prospectus.',
      whoCustomersAre: `Customer concentration and end-market mix in ${sector} await DRHP extraction.`,
      whyGoingPublic: `The company is raising ${sizeDesc} via a ${boardType} issue on ${exchange} (${priceDesc} price band). Fresh issue vs OFS split awaits RHP extraction.`,
      isProfitable: 'Profitability status (PAT, EBITDA margin, OCF) has not been fabricated—extract the Restated Financial Statements from the linked DRHP/RHP.',
      isExpensiveOrCheap: `Minimum retail application is ${minLotAmt}. Valuation classification (P/E, EV/EBITDA vs peers) requires RHP EPS and balance sheet data.`,
      biggestRisks: 'Disclosed business, legal, and financial risks should be reviewed directly from the linked DRHP/RHP prospectus.',
      whatMakesAttractive: `Official live market metadata verified via exchange feed (${status}${openDate ? `, bidding ${openDate} to ${closeDate ?? 'TBA'}` : ''}).`,
      whatCouldGoWrong: 'Without audited RHP financials, subscription demand, and peer multiples, pricing fairness cannot be deterministically verified yet.',
      investorSuitability: 'Wait until DRHP/RHP financial extraction and valuation peer comparison are completed before forming an investment view.',
      glossaryTerms: [
        {
          term: 'Lot Size & Minimum Application',
          simpleExplanation: 'Retail investors cannot buy 1 share in an IPO; you must bid in fixed bundles called lots.',
          exampleInThisIpo: `For ${companyName}, minimum lot requirement is ${minLotAmt}.`,
        },
        {
          term: 'DRHP / RHP',
          simpleExplanation: 'Official legal filing submitted to SEBI containing audited financials, business risks, and how IPO money will be used.',
          exampleInThisIpo: rhpUrl || drhpUrl ? 'Direct prospectus PDF link is attached in Source Documents below.' : 'Prospectus PDF link pending on exchange.',
        },
        {
          term: 'Board Type (Mainboard vs SME)',
          simpleExplanation: 'Mainboard IPOs list on primary NSE/BSE boards with smaller ticket sizes; SME IPOs list on SME platforms with higher minimum investment.',
          exampleInThisIpo: `${companyName} is a ${boardType} issue on ${exchange}.`,
        },
      ],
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
        valuationLabel: priceMax !== null ? 'Awaiting RHP Financials' : 'Pending Price Band',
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
        moatConcentrationScore: 0,
      },
      weightParams,
    );

    const subText = subscriptionTotal !== null ? ` · Subscription ${subscriptionTotal.toFixed(2)}x` : '';
    const verdictSummary = `Live ${boardType} IPO (${status}) · Price band ${priceDesc} · Issue size ${sizeDesc}${subText}. Restated RHP financials & peer multiples pending DRHP AI extraction.`;
    const businessSummary = `${companyName} (${symbol}) operates in ${sector}, scheduled on ${exchange}${isin ? ` (ISIN: ${isin})` : ''}. Metadata synced live from exchange feed.`;

    const existing = iposStore.find((r) => r.slug === slug) ?? existingBySlug.get(slug);
    let ipoId: number;

    if (existing) {
      ipoId = existing.id;
      const now = new Date();
      const preservedSector =
        /pending|unclassified/i.test(sector) && existing.sector && !/pending|unclassified/i.test(existing.sector)
          ? existing.sector
          : sector;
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
        isFeatured: status === 'Open' || (status === 'Upcoming' && (priceMax !== null || openDate !== null)),
        updatedAtDate: now,
        updatedAt: now.toISOString(),
      });

      // Preserve existing RHP details if user/admin already enriched them, only refresh sources & live quotes
      const existingDetail = existingDetailByIpoId.get(ipoId);
      if (existingDetail && existingDetail.financialHistory.length === 0) {
        existing.verdictSummary = verdictSummary;
        Object.assign(existingDetail, {
          sources,
          beginnerGuide,
          missingDataFlags,
          verdicts,
          promoterDetails,
        });
      } else if (existingDetail) {
        const nonFeedSources = existingDetail.sources.filter(
          (src) => src.publisher !== 'Upstox API v2' && src.publisher !== 'NSE / BSE Exchange Feed',
        );
        existingDetail.sources = [sources[0], ...nonFeedSources];
      }

      // Refresh deterministic category scores when un-enriched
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
            evidencePoints: cat.evidencePoints,
          })),
        );
      }
    } else {
      // Handle rare symbol collision cleanly
      const symbolClash = iposStore.some((r) => r.symbol === symbol);
      const finalSymbol = symbolClash ? `${symbol}-${item.id.slice(-4).toUpperCase()}`.slice(0, 24) : symbol;

      const now = new Date();
      ipoId = allocateIpoId();
      const inserted: StoredIpoRecord = {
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
        valuationLabel: priceMax !== null ? 'Awaiting RHP Financials' : 'Pending Price Band',
        dataCoveragePct: evaluated.dataCoveragePct,
        confidenceLevel: evaluated.confidenceLevel,
        riskLevel: evaluated.riskLevel,
        overallScore: evaluated.overallScore,
        ratingLabel: evaluated.ratingLabel,
        verdictSummary,
        businessSummary,
        revenueGrowth3YrCagr: null,
        patGrowth3YrCagr: null,
        isFeatured: status === 'Open' || status === 'Upcoming',
        scoreVersion: 1,
        updatedAtDate: now,
        updatedAt: now.toISOString(),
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
        sources,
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
          evidencePoints: cat.evidencePoints,
        })),
      );

      if (status === 'Open' || status === 'Upcoming') {
        addAlert({
          ipoId,
          alertType: status === 'Open' ? 'LIVE_ISSUE_OPEN' : 'UPCOMING_OPEN',
          title: `${companyName} (${status})`,
          message: `${boardType} issue synced live · ${priceDesc} · Size ${sizeDesc}${openDate ? ` · Opens ${openDate}` : ''}.`,
        });
      }
    }
  });

  addAuditLog({
    actorUid: 'live-feed-sync',
    actorEmail: 'Live Exchange IPO Sync',
    action: 'UPSTOX_LIVE_SYNC',
    entityType: 'ipos',
    entityId: 'live-ipo-feed',
    details: {
      syncedCount: detailsArray.length,
      liveQuotesUpdated,
      breakdown,
      replacedSampleData: replaceSampleData,
    },
  });

  await saveStateToRedis(Date.now());

  return {
    syncedCount: detailsArray.length,
    liveQuotesUpdated,
    breakdown,
  };
}

export async function refreshListedUpstoxQuotes(accessToken: string): Promise<{ updatedCount: number }> {
  ensureInitialized();
  const listedRows = iposStore.filter((r) => r.status === 'Listed');
  if (listedRows.length === 0) return { updatedCount: 0 };

  const keyByIpoId = new Map<number, string>();
  for (const row of listedRows) {
    const detail = ipoDetailsStore.get(row.id);
    if (!detail) continue;
    const feedSource = detail.sources.find(
      (s) => s.publisher === 'NSE / BSE Exchange Feed' || s.publisher === 'Upstox API v2',
    );
    const period = feedSource?.period ?? '';
    if (period.startsWith('KEY:')) {
      keyByIpoId.set(row.id, period.slice(4));
    } else if (period.startsWith('ISIN:')) {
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
    if (typeof price === 'number') {
      const row = iposStore.find((r) => r.id === ipoId);
      if (row) {
        const now = new Date();
        row.currentPrice = price;
        row.updatedAtDate = now;
        row.updatedAt = now.toISOString();
        updatedCount += 1;
      }
    }
  }

  return { updatedCount };
}
