import { cubaTimeZone } from '@tricigo/utils';

const DATE_LOCALES: Record<string, string> = { es: 'es-CU', en: 'en-US', pt: 'pt-BR' };

/** A date of the profile pages, in Cuba's time and in the language in use. */
export function formatProfileDate(
  iso: string,
  language: string | undefined,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const locale = DATE_LOCALES[(language ?? 'es').slice(0, 2)] ?? 'es-CU';
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: cubaTimeZone(iso) }).format(date);
}
