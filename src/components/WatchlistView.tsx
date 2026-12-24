import { useState } from 'react';
import { Bell, Bookmark, Check, Trash2 } from 'lucide-react';
import type { AlertItem, WatchlistEntry } from '../types/ipo.ts';
import { getScoreTextColor } from './ScoreIndicators.tsx';

interface WatchlistViewProps {
  isAuthenticated: boolean;
  userEmail: string | null;
  watchlist: WatchlistEntry[];
  alerts: AlertItem[];
  onSignIn: () => void;
  onOpenIpo: (slug: string) => void;
  onRemoveWatchlist: (ipoId: number) => void;
  onUpdateWatchlistAlerts: (entry: WatchlistEntry, patch: Partial<WatchlistEntry>) => void;
  onMarkAlertRead: (alertId: number) => void;
  ipoSlugById: Map<number, string>;
}

export default function WatchlistView({
  isAuthenticated,
  userEmail,
  watchlist,
  alerts,
  onSignIn,
  onOpenIpo,
  onRemoveWatchlist,
  onUpdateWatchlistAlerts,
  onMarkAlertRead,
  ipoSlugById,
}: WatchlistViewProps) {
  const [notifSaved, setNotifSaved] = useState(false);
  const [prefs, setPrefs] = useState({
    emailAlerts: true,
    openingReminders: true,
    subscriptionUpdates: true,
    gmpAlerts: false,
    listingAlerts: true,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            IPO Watchlist &amp; Market Alerts
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Track upcoming issues, live subscription milestones, listing dates, and post-listing performance.
          </p>
        </div>
        {userEmail && (
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Signed in as {userEmail}
          </div>
        )}
      </div>

      {!isAuthenticated ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
          <Bookmark className="w-7 h-7 text-blue-600 dark:text-blue-400 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Sign in to Save Your Personal Watchlist &amp; Alert Rules
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Your watchlist items and opening/subscription/listing alert toggles are securely synced to PostgreSQL under your Google account.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
          >
            Sign in with Google
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Watchlist Table */}
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Tracked IPOs ({watchlist.length})
            </h2>

            {watchlist.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                No IPOs saved yet. Click &quot;Watch&quot; on any IPO card in the Market or Screener view.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {watchlist.map((w) => {
                  const slug = ipoSlugById.get(w.ipoId);
                  return (
                    <div key={w.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <button
                            type="button"
                            onClick={() => slug && onOpenIpo(slug)}
                            className="text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 text-left"
                          >
                            {w.companyName}
                          </button>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {w.symbol} · {w.status} · Open {w.openDate ?? 'TBA'} · Listing {w.listingDate ?? 'TBA'}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className={`font-mono font-bold text-sm ${getScoreTextColor(w.overallScore)}`}>
                            {w.overallScore !== null ? `${w.overallScore.toFixed(1)}/100` : 'Prov.'}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRemoveWatchlist(w.ipoId)}
                            className="p-1.5 text-slate-400 hover:text-rose-600"
                            title="Remove from watchlist"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={w.alertOnOpen}
                            onChange={(e) => onUpdateWatchlistAlerts(w, { alertOnOpen: e.target.checked })}
                          />
                          <span>Opening Reminder</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={w.alertOnSubscription}
                            onChange={(e) => onUpdateWatchlistAlerts(w, { alertOnSubscription: e.target.checked })}
                          />
                          <span>Subscription Updates</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={w.alertOnGmp}
                            onChange={(e) => onUpdateWatchlistAlerts(w, { alertOnGmp: e.target.checked })}
                          />
                          <span>GMP Movement</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={w.alertOnListing}
                            onChange={(e) => onUpdateWatchlistAlerts(w, { alertOnListing: e.target.checked })}
                          />
                          <span>Listing Date</span>
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Notification Delivery Preferences */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 h-fit">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Notification Channels
            </h2>
            <div className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
              <label className="flex items-center justify-between cursor-pointer">
                <span>Email Digest Alerts</span>
                <input
                  type="checkbox"
                  checked={prefs.emailAlerts}
                  onChange={(e) => {
                    setPrefs({ ...prefs, emailAlerts: e.target.checked });
                    setNotifSaved(false);
                  }}
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span>IPO Opening Reminders</span>
                <input
                  type="checkbox"
                  checked={prefs.openingReminders}
                  onChange={(e) => {
                    setPrefs({ ...prefs, openingReminders: e.target.checked });
                    setNotifSaved(false);
                  }}
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span>Daily QIB/Retail Book Milestones</span>
                <input
                  type="checkbox"
                  checked={prefs.subscriptionUpdates}
                  onChange={(e) => {
                    setPrefs({ ...prefs, subscriptionUpdates: e.target.checked });
                    setNotifSaved(false);
                  }}
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span>Listing Day Price Alerts</span>
                <input
                  type="checkbox"
                  checked={prefs.listingAlerts}
                  onChange={(e) => {
                    setPrefs({ ...prefs, listingAlerts: e.target.checked });
                    setNotifSaved(false);
                  }}
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => setNotifSaved(true)}
              className="w-full py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90"
            >
              {notifSaved ? 'Preferences Saved' : 'Save Alert Preferences'}
            </button>
          </div>
        </div>
      )}

      {/* Market Alerts Feed */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Exchange &amp; Subscription Alerts ({alerts.length})
          </h2>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {alerts.map((a) => (
            <div key={a.id} className="py-3 flex items-start justify-between gap-4">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {a.title} {!a.isRead && <span className="text-blue-600 dark:text-blue-400 font-mono">· New</span>}
                </div>
                <p className="text-slate-600 dark:text-slate-300 mt-0.5">{a.message}</p>
              </div>
              {isAuthenticated && !a.isRead && (
                <button
                  type="button"
                  onClick={() => onMarkAlertRead(a.id)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Mark Read</span>
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
