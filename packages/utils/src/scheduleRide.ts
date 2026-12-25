/**
 * Scheduling a ride for later (TG-90, TG-86): how far ahead, and the hour, always on Cuba's clock.
 *
 * A date field or picker works in the zone of the browser or the phone, and a rider abroad (or with
 * a phone whose zone is wrong) would schedule for another hour. Everything here reads and writes
 * Cuba's wall clock (cubaTimeZone).
 */
import { cubaTimeZone, havanaLocalToUtcIso, utcIsoToHavanaLocal } from './date';

/** The least and the most a ride can be scheduled ahead. tg_rides_schedule_window (00739) enforces the same. */
export const SCHEDULE_MIN_ADVANCE_MIN = 30;
export const SCHEDULE_MAX_ADVANCE_DAYS = 7;

const MIN_MS = SCHEDULE_MIN_ADVANCE_MIN * 60_000;
const MAX_MS = SCHEDULE_MAX_ADVANCE_DAYS * 24 * 60 * 60_000;
/** Between choosing "in 30 minutes" and confirming. The server gives two minutes. */
const CONFIRM_SLACK_MS = 60_000;
const STEP_MS = 5 * 60_000;

export type ScheduleProblem = 'invalid' | 'too_soon' | 'too_far';

/** Why a ride cannot be scheduled for `at`, or null. `nowMs` should be the server's clock. */
export function scheduleProblem(at: Date | null | undefined, nowMs: number): ScheduleProblem | null {
  const ms = at ? at.getTime() : Number.NaN;
  if (!Number.isFinite(ms)) return 'invalid';
  if (ms < nowMs + MIN_MS - CONFIRM_SLACK_MS) return 'too_soon';
  if (ms > nowMs + MAX_MS) return 'too_far';
  return null;
}

/** The sentence for each problem: key under `common:schedule` and its Spanish text. */
export const SCHEDULE_PROBLEM_TEXT: Record<ScheduleProblem, string> = {
  invalid: 'Elige una fecha y una hora.',
  too_soon: 'Programa el viaje con al menos 30 minutos de anticipación.',
  too_far: 'Puedes programar un viaje hasta con 7 días de anticipación.',
};

export type SchedulePriceNote = 'price_note' | 'price_note_forecast' | 'price_note_now' | 'price_note_no_forecast'
  | 'price_note_follows' | 'price_note_forecast_follows' | 'price_note_no_forecast_follows';

/** What the price of a scheduled ride says of the weather: key under `common:schedule` and its Spanish text. */
export const SCHEDULE_PRICE_NOTE_TEXT: Record<SchedulePriceNote, string> = {
  price_note: 'El precio es el de esa hora y no cambia.',
  price_note_forecast: 'Se espera mal tiempo a esa hora: el precio ya incluye ese recargo y no cambia.',
  price_note_now: 'Ahora hay mal tiempo: el precio ya incluye ese recargo y no cambia.',
  price_note_no_forecast: 'Aún no hay pronóstico del tiempo para esa hora: el precio va sin ese recargo y no cambia.',
  price_note_follows: 'El precio es el de esa hora. Si después se espera mal tiempo, te preguntamos antes de subirlo.',
  price_note_forecast_follows: 'Se espera mal tiempo a esa hora y el precio ya incluye ese recargo. Si el pronóstico mejora, el precio baja.',
  price_note_no_forecast_follows: 'Aún no hay pronóstico del tiempo para esa hora. Si se espera mal tiempo, te preguntamos antes de subir el precio.',
};

/**
 * The one for this quote. A server that does not say which weather it used (before 00834) gets the plain
 * one, and one whose prices do not follow the forecast (00835 off), one that says that it does not change.
 */
export function schedulePriceNote(
  estimate: { surge_multiplier: number; weather_source?: 'now' | 'forecast' | 'none' | 'off'; weather_may_change?: boolean } | null | undefined,
): SchedulePriceNote {
  const follows = estimate?.weather_may_change === true;
  if (estimate?.weather_source === 'none') return follows ? 'price_note_no_forecast_follows' : 'price_note_no_forecast';
  if (!estimate || !(estimate.surge_multiplier > 1)) return follows ? 'price_note_follows' : 'price_note';
  if (estimate.weather_source === 'forecast') return follows ? 'price_note_forecast_follows' : 'price_note_forecast';
  return estimate.weather_source === 'now' ? 'price_note_now' : 'price_note';
}

/** Is this notice about the price of a scheduled ride (00835)? Its question is in the detail of the ride. */
export function isScheduledPriceNotice(data: Record<string, unknown> | null | undefined): boolean {
  return data?.event === 'scheduled_price_up' || data?.event === 'scheduled_price_down';
}

/** The hour offered first: in an hour, on the next five minutes. */
export function defaultScheduleAt(nowMs: number): Date {
  return new Date(Math.ceil((nowMs + 60 * 60_000) / STEP_MS) * STEP_MS);
}

/** The limits of a date field: the first whole minute allowed and the last. */
export function scheduleLimits(nowMs: number): { min: Date; max: Date } {
  return { min: new Date(Math.ceil((nowMs + MIN_MS) / 60_000) * 60_000), max: new Date(nowMs + MAX_MS) };
}

/** A `datetime-local` value read on Cuba's clock; null when it is empty or not a real date. */
export function scheduleFromField(value: string): Date | null {
  try {
    return new Date(havanaLocalToUtcIso(value));
  } catch {
    return null;
  }
}

/** The `datetime-local` value that shows `at` on Cuba's clock. */
export function scheduleToField(at: Date): string {
  return utcIsoToHavanaLocal(at.toISOString());
}

/**
 * The zone the native picker is told to show (its `timeZoneName`). The picker holds a Date and shows
 * it in some zone; in the phone's zone, a Cuban hour that does not exist there (the hour the phone's
 * clock skips when its summer time starts) cannot be shown nor picked: with the phone in Madrid,
 * 2027-03-28 02:30 in Cuba came back as 03:30 (TG-90 cross-review, R1). UTC has no such hour, so the
 * picker gets Cuba's wall clock written as that same wall clock in UTC, and the phone's zone never
 * takes part.
 */
export const SCHEDULE_PICKER_TIME_ZONE = 'UTC';

/** The date to give the picker (shown in SCHEDULE_PICKER_TIME_ZONE): Cuba's wall clock of `at`. */
export function scheduleToPicker(at: Date): Date {
  const [y, mo, d, h, mi] = scheduleToField(at).split(/[-T:]/).map(Number) as [number, number, number, number, number];
  return new Date(Date.UTC(y, mo - 1, d, h, mi));
}

/** The instant the rider chose: the picker's wall clock (in SCHEDULE_PICKER_TIME_ZONE) read in Cuba. */
export function scheduleFromPicker(picked: Date): Date | null {
  if (!Number.isFinite(picked.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return scheduleFromField(
    `${picked.getUTCFullYear()}-${pad(picked.getUTCMonth() + 1)}-${pad(picked.getUTCDate())}T${pad(picked.getUTCHours())}:${pad(picked.getUTCMinutes())}`,
  );
}

/**
 * The date to give Android's calendar, for the value and for both limits: noon, in the phone's zone,
 * of the day `at` has on Cuba's clock. The calendar gets no `timeZoneName`.
 *
 * The library takes each limit to the start (or the end) of its day in the zone it was told to show,
 * but the system's calendar reads the result in the phone's zone. With UTC, a phone west of it (any
 * phone in Cuba) offered yesterday, and one east of it, a day past the last. In the phone's own zone
 * both agree. No clock change skips noon, and the hour is not chosen here (scheduleWithDay keeps it).
 */
export function scheduleDayToCalendar(at: Date): Date {
  const [y, mo, d] = scheduleToField(at).slice(0, 10).split('-').map(Number) as [number, number, number];
  return new Date(y, mo - 1, d, 12);
}

/** `at` moved to the day chosen in that calendar, at the same hour of Cuba. */
export function scheduleWithDay(at: Date, picked: Date): Date | null {
  if (!Number.isFinite(picked.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return scheduleFromField(
    `${picked.getFullYear()}-${pad(picked.getMonth() + 1)}-${pad(picked.getDate())}${scheduleToField(at).slice(10)}`,
  );
}

/** "vie, 11 dic, 8:30 p. m." on Cuba's clock, in the app's language. */
export function formatScheduledAt(at: Date | string, locale = 'es'): string {
  const instant = typeof at === 'string' ? new Date(at) : at;
  if (!Number.isFinite(instant.getTime())) return '';
  return new Intl.DateTimeFormat(locale, {
    timeZone: cubaTimeZone(instant),
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    // hourCycle, not hour12: see formatArrivalTime.
    hourCycle: 'h12',
  }).format(instant);
}

/** The fields that say whether a scheduled ride still waits for its time. */
export interface ScheduledRideLike {
  status: string;
  is_scheduled?: boolean | null;
  scheduled_at?: string | null;
  /** The server opened the search (activate_scheduled_rides). */
  scheduled_notified?: boolean | null;
}

/** A ride booked for later whose search has not started: nobody is looking for a driver yet. */
export function isWaitingForItsTime(ride: ScheduledRideLike): boolean {
  return ride.status === 'searching' && !!ride.is_scheduled && !ride.scheduled_notified;
}

const LIVE_STATUSES = ['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];

/** A ride booked for later that is under way: its search opened, or a driver took it. */
export function isScheduledRideLive(ride: ScheduledRideLike): boolean {
  return !!ride.is_scheduled && LIVE_STATUSES.includes(ride.status) && !isWaitingForItsTime(ride);
}

/** How often an open detail reads again a scheduled ride that may have moved. */
export const SCHEDULED_DETAIL_REFRESH_MS = 30_000;

// activate_scheduled_rides opens a search at most 2 hours ahead (scheduled_search_lead_min, up to 120),
// and support may offer or assign it scheduled_support_early_min (120 by default) before that (00739).
// A larger support margin set in the panel is not followed here.
const EARLIEST_SEARCH_MS = (120 + 120 + 5) * 60_000;

/** The ride can change without the rider doing anything: it is under way, or its search may open. */
export function scheduledRideMayMove(ride: ScheduledRideLike, nowMs: number): boolean {
  if (isScheduledRideLive(ride)) return true;
  return isWaitingForItsTime(ride) && !!ride.scheduled_at && Date.parse(ride.scheduled_at) - nowMs <= EARLIEST_SEARCH_MS;
}

/** The fields that say when the rider starts to wait for the driver. */
export interface WaitStartRideLike {
  driver_arrived_at?: string | null;
  is_scheduled?: boolean | null;
  scheduled_at?: string | null;
}

/**
 * When the rider starts to wait for the driver, as the server counts it (_ride_wait_starts_at, 00740):
 * the waiting charge and the verified no-show count from here. A scheduled ride opens its search 20
 * minutes early, and a driver who arrives before the agreed hour does not start the wait: it starts at
 * the later of the arrival and the hour. Any other ride: the arrival. Null without a valid arrival.
 */
export function waitStartsAt(ride: WaitStartRideLike): string | null {
  const arrived = ride.driver_arrived_at ?? null;
  if (!arrived || !Number.isFinite(Date.parse(arrived))) return null;
  const hour = ride.is_scheduled && ride.scheduled_at ? Date.parse(ride.scheduled_at) : Number.NaN;
  return Number.isFinite(hour) && hour > Date.parse(arrived) ? (ride.scheduled_at as string) : arrived;
}
