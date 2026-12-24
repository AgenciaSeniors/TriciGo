import { cubaTimeZone } from '@tricigo/utils';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The calendar day (YYYY-MM-DD) of a timestamp in Cuba time. Server rows are UTC. */
function havanaDayKey(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: cubaTimeZone(d) });
}

/** The calendar day before a YYYY-MM-DD. 24 hours less is another day when Cuba changes its clock. */
function dayBefore(key: string): string {
  return new Date(Date.parse(`${key}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
}

function capitalizeFirst(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/**
 * The time of one notification in the inbox: relative for the last week,
 * then the date in the page's language (TG-120: it used the browser's).
 */
export function notificationTimeLabel(dateStr: string, t: Translate, lang: string, now: number = Date.now()): string {
  const date = new Date(dateStr);
  const diffMs = now - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return t('web:notifications.time_now');
  if (diffMins < 60) return t('web:notifications.time_mins_ago', { count: diffMins });
  if (diffHours < 24) return t('web:notifications.time_hours_ago', { count: diffHours });
  if (diffDays < 7) return t('web:notifications.time_days_ago', { count: diffDays });
  return date.toLocaleDateString(lang, { day: 'numeric', month: 'short', timeZone: cubaTimeZone(date) }).replace(/\.$/, '');
}

/**
 * The header of a day group: "Hoy", "Ayer", or the date in the page's
 * language with only its first letter in capitals ("Domingo, 6 de diciembre",
 * never "Domingo, 6 De Diciembre").
 */
export function notificationDayLabel(dateStr: string, t: Translate, lang: string, now: number = Date.now()): string {
  const date = new Date(dateStr);
  const notifKey = havanaDayKey(date);
  if (notifKey === havanaDayKey(new Date(now))) return t('web:notifications.date_today');
  if (notifKey === dayBefore(havanaDayKey(new Date(now)))) return t('web:notifications.date_yesterday');
  return capitalizeFirst(
    date.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long', timeZone: cubaTimeZone(date) }),
  );
}
