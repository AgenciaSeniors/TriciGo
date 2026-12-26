import { cubaTimeZone, havanaDayRangeUtc, utcIsoToHavanaLocal } from '@tricigo/utils';

// Server timestamps are UTC; the admin manages Cuba data, so pin display to
// Cuba's clock (cubaTimeZone; project convention) \u2014 otherwise the admin's own browser zone
// shifts every timestamp (audit trails became untraceable for non-Cuba admins).
export function formatAdminDate(date: string | Date | null | undefined): string {
  if (!date) return '\u2014';
  const d = new Date(date);
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: cubaTimeZone(d) });
}

export function formatAdminDateShort(date: string | Date | null | undefined): string {
  if (!date) return '\u2014';
  const d = new Date(date);
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', timeZone: cubaTimeZone(d) });
}

/** '7 dic 2026': the day alone, for a narrow column. Put formatAdminDate in the title. */
export function formatAdminDay(date: string): string {
  return Number.isFinite(Date.parse(date)) ? dayText(utcIsoToHavanaLocal(date).slice(0, 10), true) : '\u2014';
}

export interface PeriodText {
  /** '1 dic 2026', '20 dic' when the end carries the same year, '20 dic, 18:00' when it does not start the day. */
  start: string;
  /** null for a period of one whole day: `start` says it all. */
  end: string | null;
  /** Both ends in full, with the hour when there is one. */
  title: string;
}

/** The Cuban day an end of the period falls on, and the hour only when it cuts that day. */
function periodEdge(value: string, edge: 'from' | 'until'): { day: string; hour: string | null } | null {
  // A `date` column is a day, not an instant: no time zone may move it.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { day: value, hour: null };
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return null;
  const [day, clock] = utcIsoToHavanaLocal(value).split('T') as [string, string];
  const { start, end } = havanaDayRangeUtc(day);
  const minute = 60_000;
  if (edge === 'from') return { day, hour: at - start.getTime() < minute ? null : clock };
  // The end is not included, so 00:00 closes the day before.
  if (at - start.getTime() < minute) return { day: utcIsoToHavanaLocal(new Date(start.getTime() - 1).toISOString()).slice(0, 10), hour: null };
  return { day, hour: end.getTime() - at <= minute ? null : clock };
}

function dayText(day: string, withYear: boolean): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('es-ES', {
    day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC',
  });
}

/**
 * The dates something is valid between, short enough for a table: '1 dic 2026 → 31 ene 2027'. Takes
 * instants (Cuba's clock) or plain 'YYYY-MM-DD' days. The hour shows only when the period does not
 * start or end with the day, and always in `title`. Without an end, '∞'.
 */
export function formatPeriod(from: string | null | undefined, until: string | null | undefined): PeriodText {
  const a = from ? periodEdge(from, 'from') : null;
  const b = until ? periodEdge(until, 'until') : null;
  const full = (value: string | null | undefined, edge: typeof a, none: string) =>
    !value || !edge ? none : value.length === 10 ? dayText(edge.day, true) : formatAdminDate(value);
  const text = (edge: NonNullable<typeof a>, withYear: boolean) =>
    dayText(edge.day, withYear) + (edge.hour ? `, ${edge.hour}` : '');
  const title = `${full(from, a, '—')} → ${full(until, b, '∞')}`;
  if (a && b && a.day === b.day && !a.hour && !b.hour) return { start: text(a, true), end: null, title };
  return {
    start: a ? text(a, !b || a.day.slice(0, 4) !== b.day.slice(0, 4)) : '—',
    end: b ? text(b, true) : '∞',
    title,
  };
}
