'use client';

interface ReportBar {
  label: string;
  value: number;
  description: string;
}

/** A definite-height track keeps percentage bars measurable; zero remains empty. */
export function ReportBars({ name, label, bars, hours = false }: {
  name: string;
  label: string;
  bars: ReportBar[];
  hours?: boolean;
}) {
  const maximum = Math.max(0, ...bars.map(bar => bar.value));
  return (
    <div data-report-plot={name} role="group" aria-label={label}>
      <div className={`flex items-end gap-1 ${hours ? 'h-32' : 'h-40'}`}>
        {bars.map(bar => (
          <div key={bar.label} className="group relative flex h-full min-w-0 flex-1 items-end" title={bar.description}>
            <div
              data-report-bar=""
              data-value={bar.value}
              role="img"
              aria-label={bar.description}
              className="w-full rounded-t-sm bg-primary-500/80 transition-all hover:bg-primary-600"
              style={{ height: `${maximum > 0 ? Math.max(0, bar.value) / maximum * 100 : 0}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between gap-1 text-[10px] text-ink-subtle">
        {bars.map((bar, i) => (
          (hours ? i % 6 === 0 || i === 23 : i === 0 || i === bars.length - 1)
            ? <span key={bar.label}>{bar.label}</span> : null
        ))}
      </div>
    </div>
  );
}
