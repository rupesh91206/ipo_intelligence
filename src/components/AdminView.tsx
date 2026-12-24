import { useEffect, useState } from 'react';
import { RefreshCw, Save, ShieldCheck } from 'lucide-react';
import { safeReadJson } from '../lib/http.ts';
import type { IpoSummary, ScoringConfigItem } from '../types/ipo.ts';

interface AuditLogRow {
  id: number;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  createdAt: string;
}

interface AiReportItem {
  id: number;
  companyLabel: string;
  modelUsed: string;
  reviewStatus: string;
  createdAt: string;
}

interface AdminViewProps {
  isAuthenticated: boolean;
  ipos: IpoSummary[];
  scoringConfig: ScoringConfigItem[];
  aiReports: AiReportItem[];
  auditLogs: AuditLogRow[];
  onSignIn: () => void;
  onRefreshAll: () => void;
}

export default function AdminView({
  isAuthenticated,
  ipos,
  scoringConfig,
  aiReports,
  auditLogs,
  onSignIn,
  onRefreshAll,
}: AdminViewProps) {
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [selectedIpoId, setSelectedIpoId] = useState<number>(ipos[0]?.id ?? 0);
  const [patchStatus, setPatchStatus] = useState('');
  const [patchPe, setPatchPe] = useState('');
  const [patchSub, setPatchSub] = useState('');
  const [patchGmp, setPatchGmp] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const next: Record<string, number> = {};
    for (const c of scoringConfig) {
      next[c.categoryKey] = c.weightPct;
    }
    setWeights(next);
  }, [scoringConfig]);

  useEffect(() => {
    const target = ipos.find((i) => i.id === selectedIpoId) ?? ipos[0];
    if (target) {
      setSelectedIpoId(target.id);
      setPatchStatus(target.status);
      setPatchPe(target.peRatio !== null ? String(target.peRatio) : '');
      setPatchSub(target.subscriptionTotal !== null ? String(target.subscriptionTotal) : '');
      setPatchGmp(target.gmpPct !== null ? String(target.gmpPct) : '');
    }
  }, [selectedIpoId, ipos]);

  const totalWeight = Object.values(weights).reduce((a, b) => a + Number(b || 0), 0);

  async function handleSaveWeights() {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const payload = Object.entries(weights).map(([categoryKey, weightPct]) => ({
        categoryKey,
        weightPct: Number(weightPct),
      }));
      const res = await fetch('/api/admin/scoring-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weights: payload }),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed to update weights.');
      setFeedback('Scoring weights saved and all IPO scores recalculated deterministically.');
      onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed updating scoring weights.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecalculateAll() {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/recalculate-all', { method: 'POST' });
      const data = await safeReadJson<{ count?: number; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Recalculation failed.');
      setFeedback(`Recalculated 15-category deterministic scores across ${data.count} IPOs.`);
      onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recalculation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateIpoMetrics(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedIpoId) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/ipos/${selectedIpoId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: patchStatus,
          peRatio: patchPe ? Number(patchPe) : null,
          subscriptionTotal: patchSub ? Number(patchSub) : null,
          gmpPct: patchGmp ? Number(patchGmp) : null,
        }),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed to update IPO record.');
      setFeedback('IPO metrics updated and score version incremented.');
      onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update IPO record.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewAiReport(id: number, reviewStatus: 'Approved' | 'Flagged') {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/ai-reports/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewStatus }),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Review update failed.');
      setFeedback(`AI Report #${id} marked as ${reviewStatus}.`);
      onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review update failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Admin, Scoring Calibration &amp; Data Audit Console
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Manage verified IPO disclosures, calibrate 15-category deterministic weights, review AI extraction reports, and inspect PostgreSQL audit trails.
          </p>
        </div>

        {isAuthenticated ? (
          <button
            type="button"
            disabled={busy}
            onClick={handleRecalculateAll}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>Recalculate All IPO Scores</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0"
          >
            Sign in with Google to Edit Records
          </button>
        )}
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
          {feedback}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 15-Category Scoring Weights */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              15-Category Scoring Weights
            </h2>
            <span
              className={`font-mono text-xs font-bold tabular-nums ${
                Math.abs(totalWeight - 100) < 0.01
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              Total: {totalWeight.toFixed(1)}% (Must = 100%)
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto pr-1">
            {scoringConfig.map((c) => (
              <div
                key={c.categoryKey}
                className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 text-xs"
              >
                <span className="text-slate-800 dark:text-slate-200 truncate">{c.categoryName}</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="50"
                  disabled={!isAuthenticated}
                  value={weights[c.categoryKey] ?? c.weightPct}
                  onChange={(e) => setWeights({ ...weights, [c.categoryKey]: Number(e.target.value) })}
                  className="w-16 px-2 py-1 text-right font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                />
              </div>
            ))}
          </div>

          {isAuthenticated && (
            <button
              type="button"
              disabled={busy || Math.abs(totalWeight - 100) > 0.01}
              onClick={handleSaveWeights}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Weights &amp; Recalculate</span>
            </button>
          )}
        </div>

        {/* Update Verified IPO Metrics */}
        <form
          onSubmit={handleUpdateIpoMetrics}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 h-fit"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Update Verified IPO Disclosure Metrics
          </h2>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Select IPO Record</label>
            <select
              value={selectedIpoId}
              onChange={(e) => setSelectedIpoId(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {ipos.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.companyName} ({i.symbol}) · v{i.scoreVersion}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <label className="font-medium text-slate-700 dark:text-slate-300">Status</label>
              <select
                value={patchStatus}
                disabled={!isAuthenticated}
                onChange={(e) => setPatchStatus(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="Upcoming">Upcoming</option>
                <option value="Open">Open</option>
                <option value="Closed">Closed</option>
                <option value="Listed">Listed</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-700 dark:text-slate-300">Post-Issue P/E (x)</label>
              <input
                type="number"
                step="0.1"
                disabled={!isAuthenticated}
                value={patchPe}
                onChange={(e) => setPatchPe(e.target.value)}
                placeholder="Pending"
                className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-700 dark:text-slate-300">Total Subscription (x)</label>
              <input
                type="number"
                step="0.1"
                disabled={!isAuthenticated}
                value={patchSub}
                onChange={(e) => setPatchSub(e.target.value)}
                placeholder="Pending"
                className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-700 dark:text-slate-300">Indicative GMP (%)</label>
              <input
                type="number"
                step="0.1"
                disabled={!isAuthenticated}
                value={patchGmp}
                onChange={(e) => setPatchGmp(e.target.value)}
                placeholder="Not Tracked"
                className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
          </div>

          {isAuthenticated && (
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
            >
              Update Metrics &amp; Recalculate Score
            </button>
          )}
        </form>
      </div>

      {/* AI Reports Review & Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            AI Research Report Governance Queue ({aiReports.length})
          </h2>
          {aiReports.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">No AI extraction reports generated yet.</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {aiReports.map((r) => (
                <div key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{r.companyLabel}</div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {r.modelUsed} · Status: {r.reviewStatus}
                    </div>
                  </div>
                  {isAuthenticated && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleReviewAiReport(r.id, 'Approved')}
                        className="px-2 py-1 rounded border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReviewAiReport(r.id, 'Flagged')}
                        className="px-2 py-1 rounded border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950"
                      >
                        Flag
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>PostgreSQL Audit Trail ({auditLogs.length})</span>
          </h2>
          {auditLogs.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">No administrative mutations logged yet.</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-72 overflow-y-auto">
              {auditLogs.map((log) => (
                <div key={log.id} className="py-2">
                  <div className="flex justify-between font-mono text-[11px]">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">{log.action}</span>
                    <span className="text-slate-400">{new Date(log.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Actor: {log.actorEmail} · Target: {log.entityType}#{log.entityId}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
