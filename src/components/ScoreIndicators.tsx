import type { ConfidenceLevel, RiskLevel, ValuationLabel } from '../types/ipo.ts';

export function getScoreTextColor(score: number | null): string {
  if (score === null) return 'text-slate-500 dark:text-slate-400';
  if (score >= 80) return 'text-emerald-600 dark:text-emerald-400';
  if (score >= 70) return 'text-blue-600 dark:text-blue-400';
  if (score >= 60) return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-600 dark:text-rose-400';
}

export function getScoreStrokeColor(score: number | null): string {
  if (score === null) return '#94a3b8';
  if (score >= 80) return '#16a34a';
  if (score >= 70) return '#2563eb';
  if (score >= 60) return '#d97706';
  return '#dc2626';
}

export function getRiskTextColor(risk: RiskLevel): string {
  switch (risk) {
    case 'Low':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Medium':
      return 'text-amber-700 dark:text-amber-400';
    case 'High':
      return 'text-orange-700 dark:text-orange-400';
    case 'Critical':
      return 'text-rose-700 dark:text-rose-400';
  }
}

export function getValuationTextColor(label: ValuationLabel): string {
  switch (label) {
    case 'Undervalued':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Fairly Valued':
      return 'text-blue-700 dark:text-blue-400';
    case 'Expensively Valued':
      return 'text-amber-700 dark:text-amber-400';
    case 'Extremely Overvalued':
      return 'text-rose-700 dark:text-rose-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function ScoreRing({
  score,
  size = 56,
  strokeWidth = 5,
}: {
  score: number | null;
  size?: number;
  strokeWidth?: number;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = score !== null ? Math.max(0, Math.min(100, score)) : 0;
  const offset = circumference - (pct / 100) * circumference;
  const stroke = getScoreStrokeColor(score);

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-200 dark:text-slate-800"
        />
        {score !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            strokeLinecap="round"
          />
        )}
      </svg>
      <span className={`absolute font-mono font-semibold tabular-nums ${size >= 88 ? 'text-xl' : 'text-xs'} ${getScoreTextColor(score)}`}>
        {score !== null ? Math.round(score) : '—'}
      </span>
    </div>
  );
}

export function ConfidenceText({ level, coverage }: { level: ConfidenceLevel; coverage: number }) {
  const tone =
    level === 'High'
      ? 'text-emerald-700 dark:text-emerald-400'
      : level === 'Moderate'
        ? 'text-blue-700 dark:text-blue-400'
        : 'text-amber-700 dark:text-amber-400';

  return (
    <span className={`font-mono text-xs tabular-nums ${tone}`}>
      {level} ({coverage}% data)
    </span>
  );
}

export function formatInrCr(value: number | null): string {
  if (value === null || value === undefined) return 'Pending';
  return `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })} Cr`;
}

export function formatPriceBand(min: number | null, max: number | null): string {
  if (min === null || max === null) return 'Price Band Pending';
  if (min === max) return `₹${min.toLocaleString('en-IN')}`;
  return `₹${min.toLocaleString('en-IN')} – ₹${max.toLocaleString('en-IN')}`;
}

export function formatDisplayDate(isoDate: string | null): string {
  if (!isoDate) return 'TBA';
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDateRange(openDate: string | null, closeDate: string | null): string {
  if (!openDate && !closeDate) return 'Dates TBA';
  if (openDate && closeDate) {
    const o = new Date(`${openDate}T00:00:00Z`);
    const c = new Date(`${closeDate}T00:00:00Z`);
    if (!Number.isNaN(o.getTime()) && !Number.isNaN(c.getTime()) && o.getUTCFullYear() === c.getUTCFullYear()) {
      const oShort = o.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
      const cFull = c.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
      return `${oShort} – ${cFull}`;
    }
  }
  return `${formatDisplayDate(openDate)} – ${formatDisplayDate(closeDate)}`;
}

