// ============================================================
// TriciGo — Date & Time Utilities
// Timezone: Cuba (see cubaTimeZone)
// ============================================================

/**
 * Cuba kept summer time (UTC−4) from 2026-11-01 until 2027-11-07 to reduce
 * evening blackouts. tzdata (phones, Node, browsers, Postgres) still applies
 * the old rule and falls back to UTC−5 on 2026-11-01, so 'America/Havana'
 * reads an hour behind until March 2027. Inside that span Cuba's clock equals
 * America/Santo_Domingo (UTC−4 all year, no DST); outside it tzdata is right.
 * The span runs from the old fall-back instant (2026-11-01 01:00 CDT) to the
 * announced one (2027-11-07 01:00 CDT), which is also when tzdata falls back.
 *
 * Keep in sync with public.cuba_tz() (SQL) and supabase/functions/_shared/cuba-time.ts.
 */
export const CUBA_SUMMER_TIME_EXTENSION = {
  startMs: Date.UTC(2026, 10, 1, 5, 0, 0),
  endMs: Date.UTC(2027, 10, 7, 5, 0, 0),
} as const;

/**
 * Where "now" comes from for the times this module works out from the present:
 * the arrival time ("Llegas ~1:28 a. m.") and the relative labels ("hace 5 min",
 * "Hoy"/"Ayer"). Defaults to the device clock.
 *
 * cubaTimeZone() fixes the zone but not a device whose UTC is wrong. Since
 * 2026-11-01 many phones in Cuba have the clock set by hand, an hour forward,
 * to undo the old rule: the clock looks right, but the phone's UTC runs an hour
 * ahead of the server, and the arrival time came out an hour late (QA R9-04).
 * The passenger app and the web plug in the server's clock (serverNowMs() of
 * @tricigo/api, installServerClock()); this package cannot import it.
 *
 * Only for comparing with "now" something the server wrote or what is about to
 * happen. A timestamp the device took itself (an offline queue item, a cached
 * position) is measured against Date.now(), not this. Never for a session or
 * token expiry: auth-js compares expires_at with the device clock, and
 * clockSafeAuth.ts anchors it to that clock on purpose.
 */
let clockSource: (() => number) | null = null;

/** Set the clock this module reads for "now"; null goes back to the device clock. */
export function setClockSource(source: (() => number) | null): void {
  clockSource = source;
}

/** The current time per the clock source, in ms since the epoch. Falls back to Date.now(). */
export function clockNowMs(): number {
  if (clockSource) {
    try {
      const ms = clockSource();
      if (Number.isFinite(ms)) return ms;
    } catch {
      /* a broken source must not break a label: use the device clock */
    }
  }
  return Date.now();
}

/** The IANA zone that shows Cuba's official clock at an instant (default: now). */
export function cubaTimeZone(at?: Date | number | string | null): string {
  const ms =
    at == null ? Date.now() : at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(ms)) return 'America/Havana';
  return ms >= CUBA_SUMMER_TIME_EXTENSION.startMs && ms < CUBA_SUMMER_TIME_EXTENSION.endMs
    ? 'America/Santo_Domingo'
    : 'America/Havana';
}

/**
 * Format an ISO timestamp for display in Havana timezone.
 */
export function formatDateTime(
  isoString: string,
  options: Intl.DateTimeFormatOptions = {},
): string {
  const date = new Date(isoString);
  return date.toLocaleString('es-CU', {
    timeZone: cubaTimeZone(date),
    ...options,
  });
}

/**
 * Format a date as "dd/MM/yyyy"
 */
export function formatDate(isoString: string): string {
  return formatDateTime(isoString, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Format time as "HH:mm"
 */
export function formatTime(isoString: string): string {
  return formatDateTime(isoString, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/**
 * Format duration in seconds to human-readable string.
 * Examples:
 *   formatDuration(90) → "1 min 30 s"
 *   formatDuration(3661) → "1 h 1 min"
 */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours > 0) {
    return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  }
  const remainingSeconds = seconds % 60;
  return remainingSeconds > 0
    ? `${minutes} min ${remainingSeconds} s`
    : `${minutes} min`;
}

/**
 * Format distance in meters to human-readable string.
 * Examples:
 *   formatDistance(500) → "500 m"
 *   formatDistance(2500) → "2.5 km"
 */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Get relative day label ("Hoy", "Ayer") or short date, using calendar-day
 * comparison in Havana timezone (not millisecond diff).
 */
export function getRelativeDay(
  isoString: string,
  todayLabel: string,
  yesterdayLabel: string,
  locale = 'es-CU',
): string {
  const date = new Date(isoString);
  const now = new Date(clockNowMs());

  // Compare calendar dates in Havana timezone (YYYY-MM-DD via en-CA)
  const dateDay = date.toLocaleDateString('en-CA', { timeZone: cubaTimeZone(date) });
  const todayDay = now.toLocaleDateString('en-CA', { timeZone: cubaTimeZone(now) });

  if (dateDay === todayDay) return todayLabel;

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayDay = yesterday.toLocaleDateString('en-CA', { timeZone: cubaTimeZone(yesterday) });
  if (dateDay === yesterdayDay) return yesterdayLabel;

  return date.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: cubaTimeZone(date),
  });
}

/**
 * Get relative time string (e.g., "hace 5 min", "hace 2 h")
 */
export function getRelativeTime(isoString: string, locale = 'es'): string {
  const now = clockNowMs();
  const date = new Date(isoString).getTime();
  const diffMs = now - date;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (locale === 'es') {
    if (diffSec < 60) return 'ahora';
    if (diffMin < 60) return `hace ${diffMin} min`;
    if (diffHour < 24) return `hace ${diffHour} h`;
    if (diffDay === 1) return 'ayer';
    return `hace ${diffDay} días`;
  }

  // English fallback
  if (diffSec < 60) return 'now';
  if (diffMin < 60) return `${diffMin} min ago`;
  if (diffHour < 24) return `${diffHour}h ago`;
  if (diffDay === 1) return 'yesterday';
  return `${diffDay} days ago`;
}

const MONTH_NAMES_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// Extract calendar/clock parts in America/Havana. The Date part getters
// (getDate/getMonth/getHours…) use the DEVICE timezone, which shows the wrong
// hour/day for any user not on Cuba time; Intl with an explicit timeZone fixes it.
function havanaParts(d: Date): { day: number; month: number; year: number; hours: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: cubaTimeZone(d),
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { day: get('day'), month: get('month') - 1, year: get('year'), hours: get('hour') % 24, minutes: get('minute') };
}

/**
 * Format a timestamp in one of three styles:
 *  - `relative`: "hace 5 min", "hace 2h", "hace 3d", "ayer"
 *  - `absolute`: "22 mar 2026, 14:30"
 *  - `short`:    "22 mar"
 *
 * Uses plain Date operations — no external library.
 */
export function formatTimestamp(
  date: string | Date,
  style: 'relative' | 'absolute' | 'short',
): string {
  const d = typeof date === 'string' ? new Date(date) : date;

  if (style === 'relative') {
    const now = clockNowMs();
    const diffMs = now - d.getTime();
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHour = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHour / 24);

    if (diffSec < 60) return 'ahora';
    if (diffMin < 60) return `hace ${diffMin} min`;
    if (diffHour < 24) return `hace ${diffHour}h`;
    if (diffDay === 1) return 'ayer';
    if (diffDay < 30) return `hace ${diffDay}d`;
    const p = havanaParts(d);
    return `${p.day} ${MONTH_NAMES_ES[p.month]}`;
  }

  if (style === 'absolute') {
    const p = havanaParts(d);
    const month = MONTH_NAMES_ES[p.month];
    const hours = String(p.hours).padStart(2, '0');
    const minutes = String(p.minutes).padStart(2, '0');
    return `${p.day} ${month} ${p.year}, ${hours}:${minutes}`;
  }

  // short
  const p = havanaParts(d);
  return `${p.day} ${MONTH_NAMES_ES[p.month]}`;
}

/**
 * Convert an ETA in minutes to a Havana clock time ("1:24 a. m.").
 *
 * The ride happens in Cuba, so the arrival is Cuba time, like every other
 * time in the app. It used the phone's clock and a hand-written "AM"/"PM", so a
 * phone set to another time zone read "Llegas ~1:24 AM" while the chat of the
 * same ride said "12:27 a.m." (QA R6-05).
 *
 * "Now" is the clock source (setClockSource): on a phone whose clock was set by
 * hand an hour forward, Date.now() read "Llegas ~2:28 a. m." at 1:27 (QA R9-04).
 */
export function formatArrivalTime(etaMinutes: number, now: Date = new Date(clockNowMs())): string {
  const arrival = new Date(now.getTime() + etaMinutes * 60_000);
  return new Intl.DateTimeFormat('es', {
    hour: 'numeric',
    minute: '2-digit',
    // hourCycle, not hour12: with hour12 each ICU picks the cycle, and the
    // ICU of Node 20 picks h11 for 'es' ("0:24 a. m." after midnight).
    hourCycle: 'h12',
    timeZone: cubaTimeZone(arrival),
  }).format(arrival);
}

/**
 * Returns the current Havana-local calendar date's midnight, expressed as a
 * UTC `Date`. Suitable for `>= midnight` Postgres `timestamptz` comparisons
 * that anchor to the user's "today" rather than UTC midnight (which can be
 * 4–5h off depending on DST).
 *
 * Robust to DST transitions because we query the OS/Intl tz database for
 * the actual instant rather than hardcoding the offset.
 *
 * Caveat: on the SPRING-FORWARD day itself (2nd Sunday of March in Cuba),
 * the result may be off by 1h from the pure-CST interpretation because
 * the offset probe at UTC noon already returns the CDT offset. The
 * missing wall-clock hour (00:00-01:00 local) doesn't exist that day
 * due to the spring-forward, so the gap is harmless for typical
 * "since-midnight" timestamptz comparisons.
 *
 * Examples:
 *   // CST (UTC-5, Nov–Mar)
 *   havanaMidnightUtc(new Date('2026-01-15T15:30:00Z')) → 2026-01-15T05:00:00Z
 *   // CDT (UTC-4, Mar–Nov DST)
 *   havanaMidnightUtc(new Date('2026-07-15T15:30:00Z')) → 2026-07-15T04:00:00Z
 *   // UTC and Havana on different calendar days (UTC 03:00 = Havana 22:00 prev day):
 *   havanaMidnightUtc(new Date('2026-01-15T03:00:00Z')) → 2026-01-14T05:00:00Z
 *
 * Cherry-picked from abandoned branch `claude/jovial-mclean-56212b`
 * (commit aa52e4c). Replaces the inline calculation that lived in
 * apps/driver/app/(tabs)/index.tsx for the today-earnings query.
 */
export function havanaMidnightUtc(now: Date = new Date()): Date {
  // Pull the Havana-local calendar date (handles the case where UTC and
  // Havana are on different days, e.g. UTC 02:00 = Havana 21:00 yesterday).
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: cubaTimeZone(now),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return havanaMidnightOf(
    parseInt(get('year'), 10),
    parseInt(get('month'), 10),
    parseInt(get('day'), 10),
  );
}

/** Havana 00:00 of a specific calendar date (1-based month), as a UTC Date. */
function havanaMidnightOf(year: number, month: number, day: number): Date {
  // Determine Havana's UTC offset for that calendar date by asking what
  // Havana clock-hour corresponds to 12:00 UTC. CST → 7 (offset 5h),
  // CDT → 8 (offset 4h). Robust to DST transitions because we query the
  // OS/Intl tz database for the actual instant.
  const utcNoon = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const havanaHourAtUtcNoon = parseInt(
    new Intl.DateTimeFormat('en-US', {
      timeZone: cubaTimeZone(utcNoon),
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(utcNoon),
    10,
  );
  const offsetHours = 12 - havanaHourAtUtcNoon;

  // Havana 00:00 wall-clock = UTC `offsetHours`:00 of the same date.
  return new Date(Date.UTC(year, month - 1, day, offsetHours, 0, 0));
}

/**
 * UTC instants covering one Havana calendar day, for `created_at >= start
 * AND created_at < end` timestamptz filters driven by an
 * `<input type="date">` value. Without this, a raw 'YYYY-MM-DD' string is
 * interpreted as UTC midnight by Postgres — 4–5h off Cuba's real day.
 *
 * @param ymd 'YYYY-MM-DD' (as emitted by date inputs)
 */
export function havanaDayRangeUtc(ymd: string): { start: Date; end: Date } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) throw new Error(`havanaDayRangeUtc: expected YYYY-MM-DD, got "${ymd}"`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const start = havanaMidnightOf(year, month, day);
  // Next calendar day via UTC arithmetic (handles month/year rollover).
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const end = havanaMidnightOf(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  return { start, end };
}

/**
 * Havana wall-clock parts of an instant, 1-based month. (Not `havanaParts` above: that one feeds
 * formatTimestamp with a 0-based month.)
 */
function havanaWallClock(instant: Date): { y: number; mo: number; d: number; h: number; mi: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: cubaTimeZone(instant),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour'), mi: get('minute') };
}

/**
 * Minutes that UTC is ahead of Havana at an instant (300 in winter, 240 in summer).
 * Seconds are dropped: datetime-local values have minute precision.
 */
function havanaOffsetMinutes(instant: Date): number {
  const p = havanaWallClock(instant);
  const wallAsUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
  const instantToMinute = Math.floor(instant.getTime() / 60000) * 60000;
  return Math.round((instantToMinute - wallAsUtc) / 60000);
}

/**
 * A `datetime-local` value ('YYYY-MM-DDTHH:mm') read as Havana wall-clock time, as a UTC ISO
 * string. Sent raw, Postgres reads that value as UTC: 4–5 hours off Cuba's clock.
 *
 * Throws on anything that is not that format or not a real date and time (2026-02-30, 24:00,
 * 10:60). A time in the spring gap (00:00–00:59 on the March change day) does not exist and is
 * moved forward an hour; a time in the repeated hour (00:00–00:59 on the November change day)
 * happens twice and reads as the first one, still on summer time.
 */
export function havanaLocalToUtcIso(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) throw new Error(`havanaLocalToUtcIso: expected YYYY-MM-DDTHH:mm, got "${value}"`);
  const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map(Number) as [number, number, number, number, number];
  const wallAsUtc = Date.UTC(y, mo - 1, d, h, mi);
  // Date.UTC rolls an impossible value over (Feb 30 -> Mar 2, 24:00 -> next day): refuse it.
  const probe = new Date(wallAsUtc);
  if (h > 23 || mi > 59 || probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) {
    throw new Error(`havanaLocalToUtcIso: not a real date and time: "${value}"`);
  }
  // Correct by the offset at the guessed instant, then once more in case the guess fell on the
  // other side of a DST change.
  const first = wallAsUtc + havanaOffsetMinutes(new Date(wallAsUtc)) * 60000;
  const second = wallAsUtc + havanaOffsetMinutes(new Date(first)) * 60000;
  // A wall clock in the spring gap (00:00–00:59 on the March change day) does not exist, so the
  // second pass misses it; the first pass reads it with the winter offset, one hour later.
  const utc = utcIsoToHavanaLocal(new Date(second).toISOString()) === value ? second : first;
  return new Date(utc).toISOString();
}

/** The Havana wall clock of a UTC instant, as a `datetime-local` value ('YYYY-MM-DDTHH:mm'). */
export function utcIsoToHavanaLocal(iso: string): string {
  const p = havanaWallClock(new Date(iso));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

/**
 * The hour (0–23) on Cuba's clock at an instant, whatever the phone's time zone; null for an
 * unreadable instant. `new Date(x).getHours()` reads the phone's zone, which is often not Cuba's
 * (a phone set to another country, or Havana's tzdata during the 2026–27 summer-time extension):
 * "Actividad por hora" put QA Triciclo's 2pm trips at 3pm (TG-97).
 */
export function havanaHourOf(at: Date | number | string): number | null {
  const instant = at instanceof Date ? at : new Date(at);
  if (!Number.isFinite(instant.getTime())) return null;
  return havanaWallClock(instant).h;
}
