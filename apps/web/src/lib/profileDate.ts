import { cubaTimeZone } from '@tricigo/utils';

const DATE_LOCALES: Record<string, string> = { es: 'es-CU', en: 'en-US', pt: 'pt-BR' };

const localeOf = (language: string | undefined) => DATE_LOCALES[(language ?? 'es').slice(0, 2)] ?? 'es-CU';

/** A date of the profile pages, in Cuba's time and in the language in use. */
export function formatProfileDate(
  iso: string,
  language: string | undefined,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(localeOf(language), { ...options, timeZone: cubaTimeZone(iso) }).format(date);
}

/** An hour kept without a day ("08:30:00"), said like the other hours of these pages: "8:30 a.m.", which is never cut in two lines. */
export function formatProfileHour(time: string, language: string | undefined): string {
  const [hour = NaN, minute = NaN] = time.split(':').map(Number);
  const date = new Date(Date.UTC(2000, 0, 1, hour, minute));
  if (Number.isNaN(date.getTime())) return time;
  return new Intl.DateTimeFormat(localeOf(language), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(date).replace(/\s/g, '\u00a0');
}
