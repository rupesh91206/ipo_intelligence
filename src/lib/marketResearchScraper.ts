import type {
  CompetitorPeer,
  FinancialYearMetric,
  FundUtilizationItem,
  RiskItem,
  SourceDocument,
  StrengthWeaknessItem,
} from '../types/ipo.ts';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
};

function decodeHtml(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#8377;/gi, '₹')
    .replace(/&#39;/gi, "'")
    .replace(/&minus;/gi, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html: string): string {
  return decodeHtml(html.replace(/<[^>]+>/g, ' '));
}

function parseNumber(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const cleaned = decodeHtml(raw)
    .replace(/[₹,%xX]/g, '')
    .replace(/Cr\.?/gi, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned === 'N/A' || cleaned === 'NA') return null;
  const match = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
}

const STOP_WORDS = new Set([
  'limited',
  'ltd',
  'ipo',
  'india',
  'private',
  'pvt',
  'holdings',
  'holding',
  'technologies',
  'technology',
  'industries',
  'enterprises',
  'solutions',
  'services',
  'group',
  'the',
  'and',
  'of',
]);

function normalizeTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w));
}

export function isSameCompanyName(target: string, candidate: string): boolean {
  const tTokens = normalizeTokens(target);
  const cTokens = normalizeTokens(candidate);
  if (tTokens.length === 0 || cTokens.length === 0) return false;

  // Primary distinctive word (index 0) must match or closely prefix-match when full phrase matches
  const tSet = new Set(tTokens);
  const cSet = new Set(cTokens);
  let overlap = 0;
  for (const t of tSet) {
    if (cSet.has(t)) overlap += 1;
  }

  // Exact primary word + prefix check on second token catches e.g. "Svatantra Microfin" vs "Svatantra Micro"
  if (tTokens[0] === cTokens[0] && tTokens.length >= 2 && cTokens.length >= 2) {
    const a = tTokens[1];
    const b = cTokens[1];
    if (a.startsWith(b) || b.startsWith(a)) return true;
  }

  // Exact primary word check prevents "InCred" matching "Incredible"
  if (tTokens[0] !== cTokens[0]) {
    // Allow minor alias like "Oravel" vs "OYO" only when majority of other tokens overlap
    if (overlap < Math.max(2, tTokens.length)) return false;
  }

  const ratio = overlap / Math.max(tSet.size, 1);
  return ratio >= 0.65 || (overlap >= 2 && tTokens[0] === cTokens[0]);
}

function extractTableRows(tableHtml: string): string[][] {
  const rows: string[][] = [];
  const rowMatches = tableHtml.matchAll(/<tr[\s\S]*?<\/tr>/gi);
  for (const rm of rowMatches) {
    const cells: string[] = [];
    const cellMatches = rm[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi);
    for (const cm of cellMatches) {
      cells.push(stripTags(cm[1]).replace(/\+$/, '').trim());
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function sliceSection(html: string, id: string): string {
  const idx = html.indexOf(`id="${id}"`);
  if (idx < 0) return '';
  const end = html.indexOf('</section>', idx);
  return end > idx ? html.slice(idx, end) : '';
}

export interface ScreenerExtractedData {
  companyUrl: string;
  companyName: string;
  aboutSummary: string;
  screenerIndustry: string | null;
  marketCapCr: number | null;
  peRatio: number | null;
  bookValue: number | null;
  roePct: number | null;
  rocePct: number | null;
  currentPrice: number | null;
  debtToEquity: number | null;
  interestCoverage: number | null;
  financialHistory: FinancialYearMetric[];
  competitors: CompetitorPeer[];
  pros: string[];
  cons: string[];
  extraSources: SourceDocument[];
}

export async function fetchScreenerCompanyData(companyName: string): Promise<ScreenerExtractedData | null> {
  const cleanName = companyName
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+IPO$/i, '')
    .replace(/\s+(Limited|Ltd\.?)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const queries = [cleanName];
  const words = cleanName.split(/\s+/);
  if (words.length >= 2) queries.push(words.slice(0, 2).join(' '));
  const parenMatch = companyName.match(/\(([^)]+)\)/);
  if (parenMatch) queries.push(parenMatch[1]);

  let matchedHit: { name: string; url: string } | null = null;
  for (const q of queries) {
    try {
      const resp = await fetch(`https://www.screener.in/api/company/search/?q=${encodeURIComponent(q)}`, {
        headers: HEADERS,
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) continue;
      const list = (await resp.json()) as Array<{ id?: number; name?: string; url?: string }>;
      if (!Array.isArray(list)) continue;
      const match = list.find((item) => item.name && item.url && isSameCompanyName(companyName, item.name));
      if (match && match.url && match.name) {
        matchedHit = { name: match.name, url: match.url };
        break;
      }
    } catch {
      // continue trying next query
    }
  }

  if (!matchedHit) return null;

  const fullUrl = `https://www.screener.in${matchedHit.url}`;
  const pageResp = await fetch(fullUrl, { headers: HEADERS, signal: AbortSignal.timeout(9000) });
  if (!pageResp.ok) return null;
  const html = await pageResp.text();
  const nowStr = new Date().toISOString().slice(0, 10);

  // Top ratios
  const ratioMap = new Map<string, number | null>();
  for (const m of html.matchAll(/<li class="flex flex-space-between"[^>]*>([\s\S]*?)<\/li>/gi)) {
    const label = stripTags(m[1].split('</span>')[0] || m[1]);
    const valMatch = m[1].match(/class="number"[^>]*>([\s\S]*?)<\/span>/i);
    const val = parseNumber(valMatch ? stripTags(valMatch[1]) : stripTags(m[1]));
    ratioMap.set(label.toLowerCase(), val);
  }

  const getTopRatio = (kw: string): number | null => {
    for (const [k, v] of ratioMap.entries()) {
      if (k.includes(kw)) return v;
    }
    return null;
  };

  const marketCapCr = getTopRatio('market cap');
  const peRatio = getTopRatio('stock p/e');
  const bookValue = getTopRatio('book value');
  const roePct = getTopRatio('roe');
  const rocePct = getTopRatio('roce');
  const currentPrice = getTopRatio('current price');

  // About description
  const profileIdx = html.indexOf('company-profile');
  let aboutSummary = '';
  if (profileIdx >= 0) {
    const profileChunk = html.slice(profileIdx, profileIdx + 4000);
    const paragraphs = [...profileChunk.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => stripTags(m[1]).replace(/\[\d+\]/g, '').trim())
      .filter((t) => t.length > 25);
    aboutSummary = paragraphs.slice(0, 2).join(' ');
  }

  // P&L, Balance Sheet, Cash Flow, Ratios tables
  const plSec = sliceSection(html, 'profit-loss');
  const bsSec = sliceSection(html, 'balance-sheet');
  const cfSec = sliceSection(html, 'cash-flow');
  const rtSec = sliceSection(html, 'ratios');

  const plRows = extractTableRows(plSec);
  const bsRows = extractTableRows(bsSec);
  const cfRows = extractTableRows(cfSec);
  const rtRows = extractTableRows(rtSec);

  const findRow = (rows: string[][], exactNames: string[]): string[] | undefined =>
    rows.find((r) => {
      const cell = (r[0] || '').trim().toLowerCase();
      return exactNames.some((p) => cell === p.toLowerCase());
    });

  const plHeaders = plRows[0] ?? [];
  const bsHeaders = bsRows[0] ?? [];
  const cfHeaders = cfRows[0] ?? [];
  const rtHeaders = rtRows[0] ?? [];

  const salesRow = findRow(plRows, ['Sales', 'Revenue', 'Interest Earned', 'Total Income']);
  const opProfitRow = findRow(plRows, ['Operating Profit', 'Financing Profit']);
  const opmRow = findRow(plRows, ['OPM %', 'Financing Margin %']);
  const interestRow = findRow(plRows, ['Interest']);
  const netProfitRow = findRow(plRows, ['Net Profit']);
  const epsRow = findRow(plRows, ['EPS in Rs']);

  const eqCapRow = findRow(bsRows, ['Equity Capital']);
  const resRow = findRow(bsRows, ['Reserves']);
  const borrowRow = findRow(bsRows, ['Borrowings']);
  const investRow = findRow(bsRows, ['Investments']);

  const ocfRow = findRow(cfRows, ['Cash from Operating Activity']);
  const fcfRow = findRow(cfRows, ['Free Cash Flow']);
  const roceRow = findRow(rtRows, ['ROCE %']);

  // Build up to 4-5 annual fiscal columns (ignore TTM or half-year partial if annual exists)
  const fyCols = plHeaders
    .map((h, idx) => ({ label: h, idx }))
    .filter((c) => c.idx > 0 && /^(Mar|Dec|Jun|Sep)\s+\d{4}$/i.test(c.label));

  const selectedCols = fyCols.slice(-4);
  const financialHistory: FinancialYearMetric[] = [];

  for (const col of selectedCols) {
    const rev = parseNumber(salesRow?.[col.idx]);
    const pat = parseNumber(netProfitRow?.[col.idx]);
    if (rev === null || pat === null) continue;

    const ebitda = parseNumber(opProfitRow?.[col.idx]) ?? 0;
    const opm = parseNumber(opmRow?.[col.idx]) ?? (rev > 0 ? Math.round((ebitda / rev) * 1000) / 10 : 0);
    const patMargin = rev > 0 ? Math.round((pat / rev) * 1000) / 10 : 0;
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
    const fyRoe = netWorth > 0 ? Math.round((pat / netWorth) * 1000) / 10 : roePct ?? 0;

    const fyShort = col.label.replace(/^Mar\s+20(\d{2})$/i, 'FY$1');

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
      source: 'Screener.in (Restated Filings)',
      sourceUrl: fullUrl,
      updatedAt: nowStr,
    });
  }

  // Latest Debt-to-Equity and Interest Coverage
  let debtToEquity: number | null = null;
  if (bsHeaders.length > 1) {
    const lastBsIdx = bsHeaders.length - 1;
    const latestBorrow = parseNumber(borrowRow?.[lastBsIdx]);
    const latestEq = (parseNumber(eqCapRow?.[lastBsIdx]) ?? 0) + (parseNumber(resRow?.[lastBsIdx]) ?? 0);
    if (latestBorrow !== null && latestEq > 0) {
      debtToEquity = Math.round((latestBorrow / latestEq) * 100) / 100;
    }
  }

  let interestCoverage: number | null = null;
  if (plHeaders.length > 1) {
    const lastPlCol = fyCols[fyCols.length - 1]?.idx ?? plHeaders.length - 1;
    const latestOp = parseNumber(opProfitRow?.[lastPlCol]);
    const latestInt = parseNumber(interestRow?.[lastPlCol]);
    if (latestOp !== null && latestInt !== null && latestInt > 0) {
      interestCoverage = Math.round((latestOp / latestInt) * 10) / 10;
    }
  }

  // Pros & Cons
  const analysisSec = sliceSection(html, 'analysis');
  const prosBlock = analysisSec.match(/<div class="pros"[\s\S]*?<\/div>/i)?.[0] ?? '';
  const consBlock = analysisSec.match(/<div class="cons"[\s\S]*?<\/div>/i)?.[0] ?? '';
  const pros = [...prosBlock.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => stripTags(m[1]));
  const cons = [...consBlock.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => stripTags(m[1]));

  // Peers: strictly close category peers before "Other similar companies", never generic unlisted IPO dumps ("Company")
  const peersSec = sliceSection(html, 'peers');
  const firstPeerThMatch = peersSec.match(/<th[^>]*>([\s\S]*?)<\/th>/i);
  const firstPeerTh = firstPeerThMatch ? stripTags(firstPeerThMatch[1]) : '';
  const isGenericUnlistedTable = !firstPeerTh || firstPeerTh.toLowerCase() === 'company';
  const screenerIndustry = isGenericUnlistedTable ? null : firstPeerTh;

  const peerCandidates: Array<{ href: string; fallback: CompetitorPeer }> = [];
  if (!isGenericUnlistedTable && peersSec) {
    const peerTrs = [...peersSec.matchAll(/<tr[\s\S]*?<\/tr>/gi)];
    for (const tr of peerTrs.slice(1)) {
      const trHtml = tr[0];
      // Stop before "Other similar companies" cross-category rows
      if (/other similar companies|row-group-start/i.test(trHtml)) break;

      const firstTd = trHtml.match(/<td[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? '';
      const linkMatch = firstTd.match(/<a[^>]+href="(\/company\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      const hrefSlug = linkMatch?.[1].match(/\/company\/([^/]+)/i)?.[1]?.toLowerCase() ?? '';
      const matchedSlug = matchedHit.url.match(/\/company\/([^/]+)/i)?.[1]?.toLowerCase() ?? '';
      if (hrefSlug && matchedSlug && hrefSlug === matchedSlug) continue;
      const cleanAnchor = linkMatch ? linkMatch[2].replace(/<(small|sub)[^>]*>[\s\S]*?<\/\1>/gi, ' ') : firstTd;
      const rawPeerName = stripTags(cleanAnchor);
      if (!rawPeerName || /^Median/i.test(rawPeerName) || isSameCompanyName(companyName, rawPeerName)) continue;

      const tdCells = [...trHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripTags(m[1]));
      if (tdCells.length < 9) continue;
      // Trailing 9 cells are always: CMP, P/E, Mar Cap, Div Yld, NP Qtr, Qtr Profit Var, Sales Qtr, Qtr Sales Var, ROCE
      const tail = tdCells.slice(-9);
      const pe = parseNumber(tail[1]) ?? 0;
      const mcap = parseNumber(tail[2]) ?? 0;
      const qNp = parseNumber(tail[4]) ?? 0;
      const qSales = parseNumber(tail[6]) ?? 0;
      const salesGrowth = parseNumber(tail[7]) ?? 0;
      const roce = parseNumber(tail[8]) ?? 0;
      if (mcap <= 0) continue;

      const tickerMatch = linkMatch?.[1].match(/\/company\/([^/]+)/i);
      const ticker = (
        tickerMatch?.[1] ||
        rawPeerName.toUpperCase().replace(/[^A-Z0-9]/g, '')
      ).slice(0, 12);

      const patMarginEst = qSales > 0 ? Math.round((qNp / qSales) * 1000) / 10 : 0;
      peerCandidates.push({
        href: linkMatch?.[1] ?? '',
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
          source: 'Screener.in Peers',
        },
      });
      if (peerCandidates.length >= 4) break;
    }
  }

  // Resolve exact live ROE, OPM %, and D/E for each category peer from its Screener company profile
  const competitors: CompetitorPeer[] = (
    await Promise.all(
      peerCandidates.map(async (c) => {
        if (!c.href) return c.fallback;
        const exact = await fetchScreenerPeerSnapshot(c.href);
        return exact ?? c.fallback;
      }),
    )
  ).slice(0, 4);

  // Document links from #documents (SEBI / CRISIL / CARE)
  const docsSec = sliceSection(html, 'documents');
  const extraSources: SourceDocument[] = [
    {
      title: `Screener.in Consolidated Financials (${matchedHit.name})`,
      publisher: 'Screener.in',
      type: 'Secondary',
      url: fullUrl,
      period: selectedCols.map((c) => c.label).join(', ') || nowStr,
      verified: true,
      lastCheckedAt: nowStr,
    },
  ];
  for (const dm of docsSec.matchAll(/href="(https:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const u = dm[1];
    const lbl = stripTags(dm[2]);
    if (u.includes('sebi.gov.in') || u.includes('crisil.com') || u.includes('careratings.com')) {
      extraSources.push({
        title: lbl || 'Regulatory / Credit Rating Filing',
        publisher: u.includes('sebi') ? 'SEBI' : u.includes('crisil') ? 'CRISIL' : 'CARE Ratings',
        type: 'Primary',
        url: u,
        period: nowStr,
        verified: true,
        lastCheckedAt: nowStr,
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
    extraSources,
  };
}

const peerSnapshotCache = new Map<string, { fetchedAt: number; peer: CompetitorPeer | null }>();

export async function fetchScreenerPeerSnapshot(hrefOrTicker: string): Promise<CompetitorPeer | null> {
  const cacheKey = hrefOrTicker.trim().toUpperCase();
  const cached = peerSnapshotCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 30 * 60_000) {
    return cached.peer;
  }

  const candidatePaths = hrefOrTicker.startsWith('/company/')
    ? [hrefOrTicker]
    : [`/company/${hrefOrTicker}/consolidated/`, `/company/${hrefOrTicker}/`];

  for (const path of candidatePaths) {
    try {
      const resp = await fetch(`https://www.screener.in${path}`, {
        headers: HEADERS,
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) continue;
      const html = await resp.text();

      const ratioMap = new Map<string, number | null>();
      for (const m of html.matchAll(/<li class="flex flex-space-between"[^>]*>([\s\S]*?)<\/li>/gi)) {
        const label = stripTags(m[1].split('</span>')[0] || m[1]);
        const valMatch = m[1].match(/class="number"[^>]*>([\s\S]*?)<\/span>/i);
        const val = parseNumber(valMatch ? stripTags(valMatch[1]) : stripTags(m[1]));
        ratioMap.set(label.toLowerCase(), val);
      }

      const getRatio = (kw: string): number | null => {
        for (const [k, v] of ratioMap.entries()) {
          if (k.includes(kw)) return v;
        }
        return null;
      };

      const marketCapCr = getRatio('market cap');
      if (marketCapCr === null || marketCapCr <= 0) continue;

      const rawTitle = stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '');
      const peRatio = getRatio('stock p/e') ?? 0;
      const roePct = getRatio('roe') ?? 0;
      const rocePct = getRatio('roce') ?? 0;

      const plRows = extractTableRows(sliceSection(html, 'profit-loss'));
      const bsRows = extractTableRows(sliceSection(html, 'balance-sheet'));
      const findRow = (rows: string[][], names: string[]) =>
        rows.find((r) => names.some((n) => (r[0] || '').trim().toLowerCase() === n.toLowerCase()));

      const plHeaders = plRows[0] ?? [];
      const bsHeaders = bsRows[0] ?? [];
      const fyCols = plHeaders
        .map((h, idx) => ({ label: h, idx }))
        .filter((c) => c.idx > 0 && /^(Mar|Dec|Jun|Sep)\s+\d{4}$/i.test(c.label));
      const lastCol = fyCols[fyCols.length - 1];
      const prevCol = fyCols.length >= 2 ? fyCols[fyCols.length - 2] : undefined;

      const salesRow = findRow(plRows, ['Sales', 'Revenue', 'Interest Earned', 'Total Income']);
      const opmRow = findRow(plRows, ['OPM %', 'Financing Margin %']);
      const opProfitRow = findRow(plRows, ['Operating Profit', 'Financing Profit']);
      const patRow = findRow(plRows, ['Net Profit']);

      const latestRev = lastCol ? parseNumber(salesRow?.[lastCol.idx]) ?? 0 : 0;
      const prevRev = prevCol ? parseNumber(salesRow?.[prevCol.idx]) ?? 0 : 0;
      const latestPat = lastCol ? parseNumber(patRow?.[lastCol.idx]) ?? 0 : 0;
      const latestOp = lastCol ? parseNumber(opProfitRow?.[lastCol.idx]) ?? 0 : 0;
      const latestOpm =
        (lastCol ? parseNumber(opmRow?.[lastCol.idx]) : null) ??
        (latestRev > 0 ? Math.round((latestOp / latestRev) * 1000) / 10 : 0);
      const revGrowth = prevRev > 0 && latestRev > 0 ? Math.round(((latestRev - prevRev) / prevRev) * 1000) / 10 : 0;

      const eqCapRow = findRow(bsRows, ['Equity Capital']);
      const resRow = findRow(bsRows, ['Reserves']);
      const borrowRow = findRow(bsRows, ['Borrowings']);
      let debtToEquity = 0;
      if (bsHeaders.length > 1) {
        const lastBs = bsHeaders.length - 1;
        const borrow = parseNumber(borrowRow?.[lastBs]) ?? 0;
        const eq = (parseNumber(eqCapRow?.[lastBs]) ?? 0) + (parseNumber(resRow?.[lastBs]) ?? 0);
        if (eq > 0) debtToEquity = Math.round((borrow / eq) * 100) / 100;
      }

      const tickerMatch = path.match(/\/company\/([^/]+)/i);
      const ticker = (tickerMatch?.[1] || rawTitle.toUpperCase().replace(/[^A-Z0-9]/g, '')).slice(0, 12);

      const peer: CompetitorPeer = {
        name: (rawTitle || ticker).replace(/\s+(Limited|Ltd\.?)$/i, '').slice(0, 40),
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
        source: 'Screener.in Peers',
      };
      peerSnapshotCache.set(cacheKey, { fetchedAt: Date.now(), peer });
      return peer;
    } catch {
      // try standalone path
    }
  }

  peerSnapshotCache.set(cacheKey, { fetchedAt: Date.now(), peer: null });
  return null;
}

const CATEGORY_PEER_TICKERS: Array<{ match: RegExp; tickers: string[] }> = [
  { match: /steel tubes|engineering.*industrial|seamless|forging/i, tickers: ['GOODLUCK', 'APLAPOLLO', 'RATNAMANI', 'MAHSEAMLES'] },
  { match: /dairy|consumer food/i, tickers: ['HATSUN', 'DODLA', 'HERITGFOOD', 'PARAGMILK'] },
  { match: /paper/i, tickers: ['JKPAPER', 'WSTCSTPAPR', 'SESHAPAPER', 'ANDHRAPAP'] },
  { match: /microfinance/i, tickers: ['CREDITACC', 'SATIN', 'MUTHOOTMF'] },
  { match: /finance.*nbfc|nbfc|fintech|lending/i, tickers: ['SBFC', 'POONAWALLA', 'LTF', 'CREDITACC'] },
  { match: /electric equipment|transformer/i, tickers: ['CGPOWER', 'VOLTAMP', 'TDPOWERSYS', 'TARIL'] },
  { match: /hospital|healthcare|medtech/i, tickers: ['MAXHEALTH', 'NH', 'KIMS', 'JLHL'] },
  { match: /fan|consumer electrical|consumer durables|domestic appliances/i, tickers: ['CROMPTON', 'ORIENTELEC', 'BAJAJELEC', 'VGUARD'] },
  { match: /hospitality|hotel|travel/i, tickers: ['INDHOTEL', 'ITCHOTELS', 'TBOTEK', 'LEMONTREE'] },
  { match: /container|packaging/i, tickers: ['TIMETECHNO', 'MOLDTKPAC', 'EPL'] },
  { match: /edtech|saas|commtech|software|internet/i, tickers: ['TANLA', 'ROUTE', 'NAUKRI'] },
];

export async function fetchCategoryPeersFromScreener(
  sector: string,
  screenerIndustry: string | null,
  aboutSummary: string,
  excludeNames: string[],
  maxNeeded = 4,
): Promise<CompetitorPeer[]> {
  if (maxNeeded <= 0) return [];
  const haystack = `${screenerIndustry ?? ''} | ${sector} | ${aboutSummary}`.trim();
  const bucket = CATEGORY_PEER_TICKERS.find((entry) => entry.match.test(haystack));
  if (!bucket) return [];

  const candidates = bucket.tickers.slice(0, maxNeeded + excludeNames.length);
  const resolved = await Promise.all(candidates.map((t) => fetchScreenerPeerSnapshot(t)));
  const out: CompetitorPeer[] = [];
  for (const p of resolved) {
    if (!p) continue;
    if (excludeNames.some((ex) => isSameCompanyName(ex, p.name) || ex.toUpperCase() === p.ticker)) continue;
    out.push(p);
    if (out.length >= maxNeeded) break;
  }
  return out;
}

// Cached Chittorgarh & IPOWatch indices (15 min TTL)
let cgIndexCache: { fetchedAt: number; links: Array<{ name: string; url: string }> } | null = null;
let iwGmpCache: {
  fetchedAt: number;
  rows: Array<{ name: string; gmpInr: number; gmpPct: number; updatedAt: string }>;
} | null = null;

async function getChittorgarhIndex(): Promise<Array<{ name: string; url: string }>> {
  if (cgIndexCache && Date.now() - cgIndexCache.fetchedAt < 15 * 60_000) {
    return cgIndexCache.links;
  }
  const urls = [
    'https://www.chittorgarh.com/report/ipo-in-india-list-main-board-sme/82/',
    'https://www.chittorgarh.com/report/mainboard-ipo-list-in-india-bse-nse/83/',
    'https://www.chittorgarh.com/report/sme-ipo-list-in-india-bse-sme-nse-emerge/84/',
  ];
  const map = new Map<string, { name: string; url: string }>();
  await Promise.allSettled(
    urls.map(async (u) => {
      const resp = await fetch(u, { headers: HEADERS, signal: AbortSignal.timeout(7000) });
      if (!resp.ok) return;
      const html = await resp.text();
      for (const m of html.matchAll(/href="(https:\/\/www\.chittorgarh\.com\/ipo\/[^"]+\/\d+\/)"[^>]*>([^<]+)</gi)) {
        const linkUrl = m[1];
        const linkName = stripTags(m[2]);
        if (linkUrl && linkName && !map.has(linkUrl)) {
          map.set(linkUrl, { name: linkName, url: linkUrl });
        }
      }
    }),
  );
  const links = Array.from(map.values());
  cgIndexCache = { fetchedAt: Date.now(), links };
  return links;
}

export interface ChittorgarhExtractedData {
  url: string;
  freshIssueCr: number | null;
  ofsCr: number | null;
  promoterHoldingPre: number | null;
  promoterHoldingPost: number | null;
  peRatio: number | null;
  pbRatio: number | null;
  roePct: number | null;
  rocePct: number | null;
  debtToEquity: number | null;
  marketCapCr: number | null;
  subscriptionQib: number | null;
  subscriptionNii: number | null;
  subscriptionRetail: number | null;
  subscriptionTotal: number | null;
  financialHistory: FinancialYearMetric[];
  fundUtilization: FundUtilizationItem[];
  strengths: StrengthWeaknessItem[];
  anchorNotes: string;
}

export async function fetchChittorgarhIpoData(companyName: string): Promise<ChittorgarhExtractedData | null> {
  try {
    const index = await getChittorgarhIndex();
    const hit = index.find((item) => isSameCompanyName(companyName, item.name));
    if (!hit) return null;

    const resp = await fetch(hit.url, { headers: HEADERS, signal: AbortSignal.timeout(9000) });
    if (!resp.ok) return null;
    const html = await resp.text();

    let freshIssueCr: number | null = null;
    let ofsCr: number | null = null;
    let promoterHoldingPre: number | null = null;
    let promoterHoldingPost: number | null = null;
    let peRatio: number | null = null;
    let pbRatio: number | null = null;
    let roePct: number | null = null;
    let rocePct: number | null = null;
    let debtToEquity: number | null = null;
    let marketCapCr: number | null = null;
    let subscriptionQib: number | null = null;
    let subscriptionNii: number | null = null;
    let subscriptionRetail: number | null = null;
    let subscriptionTotal: number | null = null;
    const fundUtilization: FundUtilizationItem[] = [];
    const anchorParts: string[] = [];

    const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)].map((m) => extractTableRows(m[0]));

    for (const rows of tables) {
      for (const r of rows) {
        const k = (r[0] || '').toLowerCase();
        if (k.startsWith('fresh issue')) {
          const m = (r[1] || '').match(/₹\s*([\d,.]+)\s*Cr/i);
          if (m) freshIssueCr = parseNumber(m[1]);
        } else if (k.startsWith('offer for sale')) {
          const m = (r[1] || '').match(/₹\s*([\d,.]+)\s*Cr/i);
          if (m) ofsCr = parseNumber(m[1]);
        } else if (k.includes('promoter and promoter group')) {
          promoterHoldingPre = parseNumber(r[1]);
          promoterHoldingPost = parseNumber(r[2]);
        } else if (k === 'roe' && r.length >= 2) {
          roePct = roePct ?? parseNumber(r[r.length - 1]) ?? parseNumber(r[1]);
        } else if (k === 'roce' && r.length >= 2) {
          rocePct = rocePct ?? parseNumber(r[r.length - 1]) ?? parseNumber(r[1]);
        } else if (k === 'debt/equity' && r.length >= 2) {
          debtToEquity = debtToEquity ?? parseNumber(r[r.length - 1]) ?? parseNumber(r[1]);
        } else if (k.startsWith('p/b') && r.length >= 2) {
          pbRatio = pbRatio ?? parseNumber(r[r.length - 1]) ?? parseNumber(r[1]);
        } else if (k.startsWith('p/e') && r.length >= 3) {
          peRatio = parseNumber(r[2]) ?? parseNumber(r[1]);
        } else if (k.includes('market cap at offer price') && r.length >= 2) {
          marketCapCr = parseNumber(r[r.length - 1]);
        } else if (k.startsWith('qib')) {
          subscriptionQib = parseNumber(r[1]);
        } else if (k === 'nii' || k.startsWith('nii ')) {
          subscriptionNii = parseNumber(r[1]);
        } else if (k === 'retail') {
          subscriptionRetail = parseNumber(r[1]);
        } else if (k === 'total' && rows[0]?.[1]?.toLowerCase().includes('subscription')) {
          subscriptionTotal = parseNumber(r[1]);
        } else if (['fpi', 'mutual fund', 'insurance', 'aif'].includes(k) && r.length >= 3) {
          anchorParts.push(`${r[0]}: ${r[2]}% (₹${r[1]} Cr)`);
        }
      }

      // Issue Objects table
      if (rows[0]?.some((c) => c.toLowerCase().includes('issue objects'))) {
        for (const r of rows.slice(1)) {
          const obj = r[1] || r[0];
          if (!obj || obj.toLowerCase() === 'total') continue;
          const amt = parseNumber(r[2]) ?? 0;
          const cat: FundUtilizationItem['category'] = /debt|repay|loan/i.test(obj)
            ? 'Debt Repayment'
            : /working capital/i.test(obj)
              ? 'Working Capital'
              : /capex|plant|machinery|subsidiary|capital/i.test(obj)
                ? 'Capex'
                : 'General Corporate';
          fundUtilization.push({
            objective: obj.slice(0, 120),
            amountCr: amt,
            pct: 0,
            category: cat,
            description: obj,
          });
        }
      }
    }

    // Add OFS slice and normalize fundUtilization percentages
    const totalDeclared = (freshIssueCr ?? 0) + (ofsCr ?? 0);
    if (ofsCr && ofsCr > 0) {
      fundUtilization.push({
        objective: 'Offer for Sale (Proceeds to Selling Shareholders)',
        amountCr: ofsCr,
        pct: totalDeclared > 0 ? Math.round((ofsCr / totalDeclared) * 1000) / 10 : 0,
        category: 'OFS to Selling Shareholders',
        description: 'Goes directly to exiting selling shareholders, not to the company balance sheet.',
      });
    }
    if (fundUtilization.length > 0 && totalDeclared > 0) {
      const freshItems = fundUtilization.filter((f) => f.category !== 'OFS to Selling Shareholders');
      const freshPctPool = freshIssueCr ? (freshIssueCr / totalDeclared) * 100 : 100;
      const sumFreshAmt = freshItems.reduce((acc, f) => acc + f.amountCr, 0);
      for (const f of freshItems) {
        if (sumFreshAmt > 0 && f.amountCr > 0) {
          f.pct = Math.round((f.amountCr / totalDeclared) * 1000) / 10;
        } else {
          f.pct = Math.round((freshPctPool / Math.max(1, freshItems.length)) * 10) / 10;
          f.amountCr = freshIssueCr ? Math.round((freshIssueCr / Math.max(1, freshItems.length)) * 10) / 10 : 0;
        }
      }
    }

    // Strengths bullet section
    const strengths: StrengthWeaknessItem[] = [];
    const strIdx = html.search(/<h[23][^>]*>[^<]*Strengths/i);
    if (strIdx >= 0) {
      const chunk = html.slice(strIdx, strIdx + 3000);
      const listEnd = chunk.indexOf('</ul>');
      const listHtml = listEnd > 0 ? chunk.slice(0, listEnd) : chunk;
      for (const li of listHtml.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
        const text = stripTags(li[1]);
        const parts = text.split(':');
        if (parts.length >= 2) {
          strengths.push({
            title: parts[0].trim().slice(0, 60),
            detail: parts.slice(1).join(':').trim(),
            metric: 'RHP Disclosed',
          });
        } else if (text.length > 12) {
          strengths.push({
            title: text.slice(0, 48),
            detail: text,
            metric: 'RHP Disclosed',
          });
        }
        if (strengths.length >= 4) break;
      }
    }

    const financialHistory: FinancialYearMetric[] = [];
    const nowStr = new Date().toISOString().slice(0, 10);
    for (const rows of tables) {
      const header = rows[0] ?? [];
      if (header[0]?.toLowerCase() === 'period ended' && header.length >= 3) {
        const revRow = rows.find((r) => /^(total income|revenue|sales)/i.test(r[0] || ''));
        const patRow = rows.find((r) => /^(profit after tax|pat|net profit)/i.test(r[0] || ''));
        const ebitdaRow = rows.find((r) => /^ebitda/i.test(r[0] || ''));
        const nwRow = rows.find((r) => /^net worth/i.test(r[0] || ''));
        const borrowRow = rows.find((r) => /borrowing/i.test(r[0] || ''));
        if (revRow && patRow) {
          // Chittorgarh lists newest column first; build chronological fiscal columns (prefer Mar 31 annuals when >=2 exist)
          const periodCols = header
            .map((label, idx) => ({ label, idx }))
            .filter((c) => c.idx > 0 && /\d{4}/.test(c.label));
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
              ebitdaMarginPct: rev > 0 ? Math.round((ebitda / rev) * 1000) / 10 : 0,
              patCr: Math.round(pat * 100) / 100,
              patMarginPct: rev > 0 ? Math.round((pat / rev) * 1000) / 10 : 0,
              eps: 0,
              ocfCr: 0,
              fcfCr: 0,
              borrowingsCr: Math.round(borrow * 100) / 100,
              cashCr: 0,
              roePct: netWorth > 0 ? Math.round((pat / netWorth) * 1000) / 10 : roePct ?? 0,
              rocePct: rocePct ?? 0,
              source: 'Chittorgarh (RHP Filings)',
              sourceUrl: hit.url,
              updatedAt: nowStr,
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
      anchorNotes: anchorParts.length > 0 ? `Anchor allocation mix: ${anchorParts.join(', ')}` : '',
    };
  } catch {
    return null;
  }
}

export async function fetchIpoWatchGmp(companyName: string): Promise<{
  gmpValue: number;
  gmpPct: number;
  gmpSource: string;
  gmpUpdatedAt: string;
} | null> {
  try {
    if (!iwGmpCache || Date.now() - iwGmpCache.fetchedAt > 15 * 60_000) {
      const resp = await fetch('https://ipowatch.in/ipo-grey-market-premium-latest-ipo-gmp/', {
        headers: HEADERS,
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) return null;
      const html = await resp.text();
      const tableMatches = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)];
      const parsedRows: Array<{ name: string; gmpInr: number; gmpPct: number; updatedAt: string }> = [];
      for (const tm of tableMatches) {
        const rows = extractTableRows(tm[0]);
        if (rows.length < 2) continue;
        const headerLower = rows[0].map((h) => h.toLowerCase());
        const hasGmpCol = headerLower.some((h) => h.includes('ipo gmp') || h === 'gmp');
        const hasPctCol = headerLower.some(
          (h) => h.includes('% change') || h.includes('gmp %') || h.includes('unlisted price'),
        );
        // Strictly skip Listed IPO performance table ("Company | List Date | Issue Price | List Price | List Gain")
        if (!hasGmpCol || !hasPctCol) continue;

        for (const r of rows.slice(1)) {
          if (r.length < 5) continue;
          const name = r[0];
          if (!name || /ipo name/i.test(name)) continue;
          const gmpInr = parseNumber(r[1]);
          const pctParenMatch = (r[4] || '').match(/\(\s*(-?\d+(?:\.\d+)?)\s*%\s*\)/);
          const gmpPct = pctParenMatch
            ? Number(pctParenMatch[1])
            : headerLower[4]?.includes('unlisted')
              ? null
              : parseNumber(r[4]);
          if (gmpInr === null || gmpPct === null || !Number.isFinite(gmpPct)) continue;
          // Skip placeholder rows where price band is ₹0 and GMP is ₹0
          if (parseNumber(r[3]) === 0 && gmpInr === 0) continue;
          parsedRows.push({
            name,
            gmpInr,
            gmpPct: Math.round(gmpPct * 100) / 100,
            updatedAt: r[8] || new Date().toISOString().slice(0, 10),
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
      gmpSource: 'IPOWatch',
      gmpUpdatedAt: match.updatedAt,
    };
  } catch {
    return null;
  }
}
