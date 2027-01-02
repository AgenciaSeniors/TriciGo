// ============================================================
// Driver inbox (app/notifications/index.tsx): how old a notification is, and
// under which day header it goes (TG-102).
//
// The headers ("Hoy", "Ayer", "Anteriores") follow the calendar day in Cuba,
// not the phone's: a phone in another time zone moved notifications to the
// wrong day. The age reads like getRelativeTime in @tricigo/utils ("ahora",
// "hace 5 min", "hace 2 h", "ayer", "hace 11 días"), translated in es, en and
// pt (that helper only knows es and en). The numbers are the time that passed.
// "ayer" is the day before in Cuba, so a row never says it under "Anteriores":
// 24 h old and two Cuba days back, it says "hace 1 día".
//
// "Now" is the server's clock (serverNowMs), not the phone's: many phones in Cuba
// were set an hour ahead by hand on 2026-11-01, and with the phone's clock a
// five-minute-old notice read "hace 1 h" under "Ayer" just before midnight.
// ============================================================

import { serverNowMs } from '@tricigo/api/serverClock';
import { cubaTimeZone } from '@tricigo/utils';

type Translate = (key: string, options?: Record<string, unknown>) => string;

export type NotificationDayGroup = 'today' | 'yesterday' | 'older';

const DAY_MS = 86_400_000;

/** Days since 1970-01-01 of the calendar date in Cuba at `instant`. */
function cubaDayNumber(instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: cubaTimeZone(instant),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Math.round(Date.UTC(get('year'), get('month') - 1, get('day')) / DAY_MS);
}

/** Cuba calendar days from `then` to `now` (0 the same day, 1 the day before, negative if later). */
function cubaDaysBetween(then: Date, now: Date): number {
  return cubaDayNumber(now) - cubaDayNumber(then);
}

/** The day header for a notification created at `createdAt`. A time ahead of `now` counts as today. */
export function notificationDayGroup(createdAt: string, now: Date = new Date(serverNowMs())): NotificationDayGroup {
  const created = new Date(createdAt);
  if (!Number.isFinite(created.getTime())) return 'older';
  const days = cubaDaysBetween(created, now);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return 'older';
}

/** "ahora", "hace 5 min", "hace 2 h", "ayer", "hace 11 días", in the app's language. */
export function notificationTimeAgo(createdAt: string, t: Translate, now: Date = new Date(serverNowMs())): string {
  const created = new Date(createdAt);
  if (!Number.isFinite(created.getTime())) return '';
  const elapsedMs = now.getTime() - created.getTime();
  // A clock a few seconds behind the server's (under the 30 s serverNowMs ignores) shows a fresh notification in the future.
  if (elapsedMs < 60_000) return t('notifications.time_now', { ns: 'driver' });

  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 60) return t('notifications.time_minutes', { ns: 'driver', minutes });
  const hours = Math.floor(minutes / 60);
  const cubaDays = cubaDaysBetween(created, now);
  // A 25-hour day in Cuba (when summer time ends) can be 24 h old and still today.
  if (hours < 24 || cubaDays < 1) return t('notifications.time_hours', { ns: 'driver', hours });
  if (cubaDays === 1) return t('notifications.time_yesterday', { ns: 'driver' });
  const days = Math.floor(hours / 24);
  return days === 1 ? t('notifications.time_one_day', { ns: 'driver' }) : t('notifications.time_days', { ns: 'driver', days });
}
