import { formatPeriod } from '@/lib/formatDate';

/** The dates of a row on two lines at most: it can only break after the arrow, never inside a date. */
export function PeriodCell({ from, until }: { from: string | null | undefined; until: string | null | undefined }) {
  const { start, end, title } = formatPeriod(from, until);
  return (
    <span className="text-[11.5px] text-ink-muted" title={title}>
      <span className="whitespace-nowrap">{end === null ? start : `${start} →`}</span>
      {end !== null && <> <span className="whitespace-nowrap">{end}</span></>}
    </span>
  );
}
