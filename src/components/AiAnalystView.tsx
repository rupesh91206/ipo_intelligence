import { useState } from 'react';
import { Bot, FileText, Sparkles } from 'lucide-react';
import type { DrhpAnalysisOutput } from '../lib/geminiAnalyst.ts';
import type { IpoSummary } from '../types/ipo.ts';

interface AiReportRow {
  id: number;
  companyLabel: string;
  reportType: string;
  modelUsed: string;
  contentJson: DrhpAnalysisOutput;
  evidenceCitations: string[];
  reviewStatus: string;
  createdAt: string;
}

interface AiAnalystViewProps {
  ipos: IpoSummary[];
  savedReports: AiReportRow[];
  onReportCreated: () => void;
}

const SAMPLE_DRHP_EXCERPT = `Company: Sahyadri Specialty Polymers Ltd. (Draft RHP Summary)
Issue Structure: Total ₹820 Cr comprising ₹600 Cr Fresh Issue (₹390 Cr Pune Reactor Expansion, ₹120 Cr Term Debt Repayment, ₹90 Cr GCP) and ₹220 Cr Offer for Sale by PE investor.
Financials (Restated):
- FY23: Revenue ₹512 Cr | EBITDA ₹86 Cr (16.8%) | PAT ₹44 Cr | OCF ₹51 Cr | Borrowings ₹210 Cr
- FY24: Revenue ₹648 Cr | EBITDA ₹119 Cr (18.4%) | PAT ₹67 Cr | OCF ₹79 Cr | Borrowings ₹185 Cr
- FY25: Revenue ₹810 Cr | EBITDA ₹158 Cr (19.5%) | PAT ₹94 Cr | OCF ₹112 Cr | Borrowings ₹165 Cr
Valuation Context: Upper band not finalized in DRHP; indicative peer P/E range is 34x–42x.
Key Risks Disclosed:
1. Top 4 automotive & industrial coatings clients account for 49% of FY25 sales.
2. Key monomer feedstock (38% of COGS) is imported from East Asia with 60-day shipping lead time.
3. Related-Party Transactions: ₹16.4 Cr annual logistics & warehouse lease paid to promoter-owned entity (2.0% of revenue).
4. Pending Gujarat Pollution Control Board compliance upgrade notice for older Ankleshwar unit (estimated ₹18 Cr remediation capex).`;

export default function AiAnalystView({ ipos, savedReports, onReportCreated }: AiAnalystViewProps) {
  const [companyName, setCompanyName] = useState('Sahyadri Specialty Polymers Ltd.');
  const [linkedSlug, setLinkedSlug] = useState('');
  const [documentText, setDocumentText] = useState(SAMPLE_DRHP_EXCERPT);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DrhpAnalysisOutput | null>(null);

  async function handleRunAnalysis(e: React.FormEvent) {
    e.preventDefault();
    if (!documentText.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/analyze-drhp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: companyName.trim(),
          documentText,
          ipoSlug: linkedSlug || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'DRHP analysis failed.');
      setResult(data.analysis);
      onReportCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete AI DRHP extraction.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          AI DRHP / RHP Research Analyst
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Extract financial statements, related-party flags, risk disclosures, and beginner-friendly 2-minute summaries strictly grounded in prospectus text—without fabricating metrics.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleRunAnalysis}
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 h-fit"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Prospectus / DRHP Input</span>
            </h2>
            <button
              type="button"
              onClick={() => {
                setCompanyName('Sahyadri Specialty Polymers Ltd.');
                setDocumentText(SAMPLE_DRHP_EXCERPT);
              }}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
            >
              Load Sample DRHP
            </button>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Company Name</label>
            <input
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Link Verified IPO Context (Optional)
            </label>
            <select
              value={linkedSlug}
              onChange={(e) => setLinkedSlug(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="">Standalone DRHP Excerpt</option>
              {ipos.map((i) => (
                <option key={i.slug} value={i.slug}>
                  {i.companyName} ({i.symbol})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              DRHP / RHP / Financial Statement Text
            </label>
            <textarea
              rows={11}
              value={documentText}
              onChange={(e) => setDocumentText(e.target.value)}
              placeholder="Paste DRHP objects, financial table, risk factors, or related-party notes..."
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors"
          >
            <Bot className="w-4 h-4" />
            <span>{loading ? 'Extracting Evidence & Analyzing...' : 'Run Grounded DRHP Analysis'}</span>
          </button>
        </form>

        <div className="lg:col-span-7 space-y-4">
          {result ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 text-xs">
              <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="text-slate-500 dark:text-slate-400 font-mono">AI Extraction Report · Saved to PostgreSQL</div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-50 mt-0.5">{companyName}</h3>
              </div>

              <div className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-slate-100">Executive Summary</h4>
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{result.executiveSummary}</p>
              </div>

              <div className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-slate-100">Beginner 2-Minute Takeaway</h4>
                <p className="p-3 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900 text-slate-800 dark:text-slate-200 leading-relaxed">
                  {result.beginnerTwoMinuteTakeaway}
                </p>
              </div>

              <div>
                <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-2">Extracted Financial Highlights</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {result.extractedFinancialHighlights.map((m, i) => (
                    <div key={i} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50">
                      <div className="text-slate-500 dark:text-slate-400">{m.metric}</div>
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">{m.value}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{m.sourceEvidence}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-2">Identified Risks &amp; Severity</h4>
                <div className="space-y-2">
                  {result.keyRisksIdentified.map((r, i) => (
                    <div key={i} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                      <div className="flex justify-between font-semibold">
                        <span className="text-slate-900 dark:text-slate-100">{r.riskTitle}</span>
                        <span className="font-mono text-amber-600 dark:text-amber-400">{r.severity}</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 mt-0.5">{r.evidence}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Related-Party &amp; Governance Flags</h4>
                  <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                    {result.relatedPartyAndGovernanceFlags.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Missing Data / Inconsistencies</h4>
                  <ul className="list-disc pl-4 space-y-1 text-amber-700 dark:text-amber-300">
                    {result.inconsistenciesOrMissingData.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] font-mono text-slate-500">
                Citations: {result.evidenceCitations.join(' · ')}
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
              <Sparkles className="w-6 h-6 text-blue-600 dark:text-blue-400 mx-auto" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Ready for DRHP / RHP Extraction
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Submit the sample prospectus excerpt or paste any SEBI filing section on the left to generate a structured, evidence-cited analyst report.
              </p>
            </div>
          )}

          {/* Saved Reports History */}
          {savedReports.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Persisted AI Research Reports ({savedReports.length})
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {savedReports.slice(0, 5).map((rep) => (
                  <div key={rep.id} className="py-2.5 flex items-center justify-between gap-4">
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setCompanyName(rep.companyLabel);
                          setResult(rep.contentJson);
                        }}
                        className="font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 text-left"
                      >
                        {rep.companyLabel}
                      </button>
                      <div className="text-[11px] font-mono text-slate-500">
                        {rep.modelUsed} · Status: {rep.reviewStatus}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCompanyName(rep.companyLabel);
                        setResult(rep.contentJson);
                      }}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                    >
                      Load Report
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
