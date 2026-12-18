import { cubaTimeZone } from '@tricigo/utils';

// Server timestamps are UTC; the admin manages Cuba data, so pin display to
// Cuba's clock (cubaTimeZone; project convention) — otherwise the admin's own browser zone
// shifts every timestamp (audit trails became untraceable for non-Cuba admins).
//
// TG-155: every date and time the panel shows comes from this file. A guard
// (lib/__tests__/dateFormat.test.ts) fails when another file formats a date itself.

const DASH = '\u2014';

type DateInput = string | Date | null | undefined;

/** "15 ene 2026, 13:30": the panel's date and time. */
export function formatAdminDate(date: DateInput): string {
  if (!date) return DASH;
  const d = new Date(date);
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: cubaTimeZone(d) });
}

/** "15 ene": the panel's day, for a moment in time. */
export function formatAdminDateShort(date: DateInput): string {
  if (!date) return DASH;
  const d = new Date(date);
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', timeZone: cubaTimeZone(d) });
}

/** "13:30": the time part of formatAdminDate, alone. */
export function formatAdminTime(date: DateInput): string {
  if (!date) return DASH;
  const d = new Date(date);
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: cubaTimeZone(d) });
}

/**
 * "15 ene" for a calendar day stored as YYYY-MM-DD (already a Havana day:
 * read as that day, never shifted by a zone). plusDays moves it forward.
 */
export function formatAdminDay(ymd: string | null | undefined, plusDays = 0): string {
  if (!ymd) return DASH;
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return DASH;
  d.setUTCDate(d.getUTCDate() + plusDays);
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

/**
 * "15 ene 2026": a YYYY-MM-DD calendar day with its year (for periods that can
 * span years, such as a quest's dates). Read as that day, never zone-shifted.
 */
export function formatAdminDayYear(ymd: string | null | undefined): string {
  if (!ymd) return DASH;
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return DASH;
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "miércoles, 14 de enero de 2026": the home greeting's date, in Cuba. */
export function formatAdminLongDay(date: Date): string {
  return date.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: cubaTimeZone(date) });
}

/** The hour of the day (0–23) in Cuba. */
export function cubaHour(date: Date): number {
  const h = Number(date.toLocaleTimeString('es-ES', { hour: '2-digit', hour12: false, timeZone: cubaTimeZone(date) }).replace(/\D/g, ''));
  return h === 24 ? 0 : h;
}

/**
 * "1:30 p.m.": the clock the rain button uses for its "until" (TG-168 chose
 * how people in Cuba read the hour). The one 12-hour time in the panel.
 */
export function formatAdminClock12(date: DateInput): string {
  if (!date) return DASH;
  const d = new Date(date);
  return d.toLocaleTimeString('es-CU', { timeZone: cubaTimeZone(d), hour: 'numeric', minute: '2-digit' });
}
