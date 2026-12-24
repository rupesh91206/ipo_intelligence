import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, RefreshCw, X } from 'lucide-react';
import { safeReadJson } from '../lib/http.ts';

export interface LiveFeedStatus {
  connected: boolean;
  authMode: 'oauth_session' | 'server_token' | 'none';
  hasCredentialsConfigured: boolean;
  redirectUri: string;
  dataSourceMode: 'upstox_live' | 'empty';
}

export interface EnrichmentStatus {
  totalCount: number;
  analyzedCount: number;
  pendingCount: number;
  pendingSlugs?: string[];
}

interface UpstoxSyncPanelProps {
  onSynced: () => Promise<void> | void;
  enrichmentStatus?: EnrichmentStatus | null;
  isBatchEnriching?: boolean;
  onStartBatchEnrich?: () => void;
  onPauseBatchEnrich?: () => void;
}

export default function UpstoxSyncPanel({
  onSynced,
  enrichmentStatus,
  isBatchEnriching = false,
  onStartBatchEnrich,
  onPauseBatchEnrich,
}: UpstoxSyncPanelProps) {
  const [status, setStatus] = useState<LiveFeedStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const autoSyncedRef = useRef(false);

  const fetchStatus = useCallback(async (): Promise<LiveFeedStatus | null> => {
    try {
      const res = await fetch('/api/upstox/status', { credentials: 'include' });
      if (!res.ok) return null;
      const data = await safeReadJson<LiveFeedStatus>(res);
      setStatus(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  const runLiveSync = useCallback(async () => {
    setSyncing(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/upstox/sync', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      const data = await safeReadJson<{
        syncedCount?: number;
        breakdown?: Record<string, number>;
        error?: string;
      }>(res);
      if (!res.ok) {
        if (res.status === 401) {
          await fetchStatus();
        }
        throw new Error(data.error || 'Failed to sync live IPOs.');
      }
      setMessage(
        `Live feed synced: ${data.breakdown?.Open ?? 0} currently open and ${data.breakdown?.Upcoming ?? 0} upcoming IPOs updated.`,
      );
      await fetchStatus();
      await onSynced();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live IPO sync failed.');
    } finally {
      setSyncing(false);
    }
  }, [fetchStatus, onSynced]);

  useEffect(() => {
    let active = true;
    fetchStatus().then((initial) => {
      if (
        active &&
        initial &&
        initial.connected &&
        initial.authMode === 'server_token' &&
        initial.dataSourceMode === 'empty' &&
        !autoSyncedRef.current
      ) {
        autoSyncedRef.current = true;
        void runLiveSync();
      }
    });

    // Periodically check for newly listed / announced IPOs every 5 minutes
    const interval = window.setInterval(() => {
      fetchStatus().then((latest) => {
        if (active && latest && latest.connected && latest.authMode === 'server_token') {
          void runLiveSync();
        }
      });
    }, 5 * 60 * 1000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [fetchStatus, runLiveSync]);

  if (!status) return null;

  return (
    <div aria-label="Live IPO Sync" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
        <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
          {syncing ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
              <span className="font-medium text-slate-800 dark:text-slate-100">Auto-syncing live IPOs...</span>
            </>
          ) : (
            <>
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  status.connected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                }`}
              />
              <span className="font-medium text-slate-800 dark:text-slate-100">
                {status.connected ? 'Live auto-sync active' : 'Auto-sync waiting for Upstox token'}
              </span>
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">
                · Checks automatically for new IPOs every 5 min
              </span>
            </>
          )}
        </div>

        {enrichmentStatus && enrichmentStatus.totalCount > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-slate-600 dark:text-slate-300 font-mono tabular-nums whitespace-nowrap">
              Research coverage: {enrichmentStatus.analyzedCount} / {enrichmentStatus.totalCount} analyzed
            </span>
            {isBatchEnriching && onPauseBatchEnrich ? (
              <button
                type="button"
                onClick={onPauseBatchEnrich}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                Pause Analysis
              </button>
            ) : enrichmentStatus.pendingCount > 0 && onStartBatchEnrich ? (
              <button
                type="button"
                onClick={onStartBatchEnrich}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                Analyze Remaining ({enrichmentStatus.pendingCount})
              </button>
            ) : null}
          </div>
        )}
      </div>

      {enrichmentStatus && isBatchEnriching && enrichmentStatus.totalCount > 0 && (
        <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-600 dark:bg-blue-500 transition-all duration-300"
            style={{
              width: `${Math.round((enrichmentStatus.analyzedCount / Math.max(1, enrichmentStatus.totalCount)) * 100)}%`,
            }}
          />
        </div>
      )}

      {message && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{message}</span>
          </div>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label="Dismiss sync notice"
            className="p-0.5 text-emerald-700 dark:text-emerald-300 hover:opacity-75"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error notice"
            className="p-0.5 text-rose-700 dark:text-rose-300 hover:opacity-75"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
