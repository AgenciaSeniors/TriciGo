/**
 * How the rider app should narrate the wait for a driver.
 *
 * THE BUG THIS EXISTS TO KILL. The app declared failure — "No encontramos
 * conductor", a retry button, the whole search UI replaced — on a hardcoded
 * 120 s timer. The server does no such thing. Verified against the live
 * functions, not the migrations:
 *
 *   * `retry_dispatch_expired_rides` (cron, every minute) re-dispatches ANY
 *     ride still `searching` whose last dispatch is 30 s old with no live
 *     offer. It has no time cap whatsoever.
 *   * `notify_offline_drivers_for_searching_rides` keeps pinging offline
 *     drivers for as long as the ride searches.
 *   * `cleanup_orphan_searching_rides` cancels only when `searching_seen_at`
 *     is stale by `searching_abandon_seconds` — i.e. when the rider's app
 *     stopped watching. The app beats that column every 30 s from
 *     `useRideInit`, so a search the rider is looking at is never reaped.
 *
 * So while the screen is up, the search is unbounded, and the failure screen
 * was pure theatre — its "Reintentar búsqueda" button called `requestEstimate`
 * and never touched dispatch, because there was nothing to restart.
 *
 * MEASURED 2026-09-10 against prod, over the 29 rides with a real accepted
 * offer (`ride_offers.responded_at - rides.created_at`):
 *
 *   p50 = 29 s · p75 = 72 s · p90 = 145 s · max = 1256 s (that one completed)
 *   6 of the 29 (21 %) were accepted AFTER the app had announced there was
 *   no driver.
 *
 *   (An earlier read put the median at 120 s. That was an artifact: 14 seeded
 *   June rides sit at exactly 120 s and 6 at exactly 180 s, none with an offer
 *   row. Filtering to rides with a real accepted offer removes them.)
 *
 * Dispatch is demonstrably still working through that window: 19 of the 111
 * rides that ever got an offer received a BRAND NEW offer after the 120 s
 * mark, the latest at 690 s. One ride (2026-08-26) was offered at 0 s, 255 s
 * and 310 s and accepted at 1256 s — every one of those offers went out while
 * that passenger's screen read "No encontramos conductor".
 *
 * And 27 riders cancelled a still-searching ride between 122 s and 179 s —
 * the minute that opens the instant the lie appears.
 *
 * The stages below replace the timer. There is no failure stage, because
 * there is no failure to report: the rider's exit is the cancel button, which
 * already carries their own elapsed clock.
 */

/**
 * The wait the progress bar measures, in seconds. 23 of those 29 rides
 * (79 %) were accepted inside it. Filling the bar is not a failure — it is
 * the point past which this ride is slower than most.
 */
export const SEARCH_TYPICAL_WAIT_S = 120;

/**
 * Past this the app should say out loud that it is taking longer than usual.
 * Set just beyond p90 (145 s): exactly one real ride was ever accepted later,
 * and it did complete.
 */
export const SEARCH_LONG_WAIT_S = 180;

/** Under this, tell the rider what a normal wait looks like. */
const OPENING_S = 15;

/** From here on, silence starts reading as a stuck app. */
const REASSURE_S = 45;

/**
 * What the rider is told at a given point in the wait.
 *
 *   opening   set the expectation ("normalmente menos de 2 minutos")
 *   normal    say nothing — most rides are accepted in this stretch
 *   extended  reassure that the search is still running
 *   long      admit it is slower than usual, and say what dispatch is doing
 */
export type SearchWaitStage = 'opening' | 'normal' | 'extended' | 'long';

export function searchWaitStage(elapsedSeconds: number): SearchWaitStage {
  // A nonsense clock must fall back to the mildest stage, never skip the
  // rider to "this is taking a long time".
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < OPENING_S) return 'opening';
  if (elapsedSeconds < REASSURE_S) return 'normal';
  if (elapsedSeconds < SEARCH_LONG_WAIT_S) return 'extended';
  return 'long';
}

/** What the waiting screen knows about right now. */
export interface SearchWaitInput {
  /** Seconds since the ride was requested. */
  elapsedSeconds: number;
  /** Drivers holding a live offer for this ride (`ride_offers.pending_count`). */
  pendingOfferCount: number;
  /** Seconds left on the earliest live offer, or null when none is open. */
  offerSecondsLeft: number | null;
}

/**
 * Everything the waiting screen renders, as one decision.
 *
 * Note what is NOT in this type: a failure state. There is no elapsed time at
 * which the app may claim the search is over, because the server never stops
 * while this screen is open.
 */
export interface SearchWaitView {
  stage: SearchWaitStage;
  /** Reassurance line under the status message, or none. */
  hint: 'typical' | 'still_searching' | null;
  /** The "this is taking longer than usual" panel, with what dispatch is doing. */
  longNotice: boolean;
  /**
   * Which progress bar to draw. The bar measures the search, as the "Buscando" step above it
   * and the "Buscando hace 1:02" under it do.
   *   typical  filling over the typical wait
   *   sweep    indeterminate, because the wait has no end to fill toward
   * A live offer is not drawn here (TG-107): the bar used to switch to the offer window, measured
   * it over 30 s when an offer lasts 60 (offer_ttl_seconds) and stayed full for half of it, so it
   * read as a finished search. The offer keeps its own clock in words ("· 49 s para responder").
   */
  progress: 'typical' | 'sweep';
}

export function searchWaitView(input: SearchWaitInput): SearchWaitView {
  const stage = searchWaitStage(input.elapsedSeconds);

  // A live offer countdown already answers "is anything happening?", and more
  // specifically than any of our copy can. Everything else stays quiet.
  const quiet = input.pendingOfferCount > 0;

  const hint = quiet ? null
    : stage === 'opening' ? 'typical' as const
    : stage === 'extended' ? 'still_searching' as const
    : null;

  const progress = Number.isFinite(input.elapsedSeconds) && input.elapsedSeconds >= SEARCH_TYPICAL_WAIT_S
    ? 'sweep' as const
    : 'typical' as const;

  return { stage, hint, longNotice: !quiet && stage === 'long', progress };
}

/**
 * Whether the searching screen offers "Pedir ayuda" (support helps the rider find a driver).
 * From 45 s, the stage where the screen starts reassuring: before that most rides are still
 * being accepted, and a help button would only add work for support. Not while a driver holds
 * a live offer (`liveOfferCount`, the count the screen shows, searchingDriverCount): "Pide
 * ayuda" next to "1 conductor revisando tu solicitud" asked the rider to call support while a
 * driver was deciding (TG-107). It comes back when the offer ends without an answer.
 */
export function searchHelpAvailable(elapsedSeconds: number, liveOfferCount = 0): boolean {
  if (Number.isFinite(liveOfferCount) && liveOfferCount > 0) return false;
  const stage = searchWaitStage(elapsedSeconds);
  return stage === 'extended' || stage === 'long';
}

/** The offer settings the searching screen reads from platform_config. */
export interface OfferWindowSettings {
  /** offer_ttl_seconds: how long dispatch_ride gives an offer. */
  offerTtlSeconds: number | null | undefined;
  /** support_offer_ttl_s: how long admin_offer_ride_to_driver gives an offer from support (00628). */
  supportOfferTtlSeconds: number | null | undefined;
}

/**
 * The offer window when the settings cannot be read: the longest of the server's defaults
 * (support_offer_ttl_s, 120 s). offer_ttl_seconds defaults to 30 s in dispatch_ride.
 */
export const SEARCH_OFFER_WINDOW_UNKNOWN_S = 120;

const finitePositive = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * The longest an offer of this ride can live, as the server sets it. An offer comes from
 * dispatch_ride (offer_ttl_seconds; missing or under 5 is 30, 00524), also when it re-arms one,
 * or from support (support_offer_ttl_s; at least 30, 120 when missing, 00628).
 * Null settings (not read yet, or the read failed): SEARCH_OFFER_WINDOW_UNKNOWN_S.
 */
export function offerWindowSeconds(settings: OfferWindowSettings | null): number {
  if (!settings) return SEARCH_OFFER_WINDOW_UNKNOWN_S;
  const dispatchTtl = finitePositive(settings.offerTtlSeconds) && settings.offerTtlSeconds >= 5
    ? settings.offerTtlSeconds
    : 30;
  const supportTtl = Math.max(30, finitePositive(settings.supportOfferTtlSeconds) ? settings.supportOfferTtlSeconds : 120);
  return Math.max(dispatchTtl, supportTtl);
}

/** The last answer of get_ride_offer_stats the searching screen got. */
export interface OfferSnapshotInput {
  /** Live offers in that answer (`pending_count`). */
  pendingCount: number;
  /** When that answer arrived, on a monotonic clock (monotonicNowMs); null before the first one. */
  snapshotAtMs: number | null;
  /** Now, on the same clock. */
  nowMs: number;
  /** The longest an offer can live (offerWindowSeconds). */
  windowSeconds: number;
}

/**
 * Whether the last answer still says a driver may be deciding: it had live offers, and not all
 * of them can have ended since it arrived.
 *
 * get_ride_offer_stats gives only the earliest expiry of the live offers (00127), so the first
 * offer's end says nothing about a second one (cross-review of #1505, R1). And when the poll
 * fails, useRideOfferStats keeps its last answer (review of #1505, dispatch P2). What holds either
 * way: an offer live when an answer was read ends within the offer window of it. With the poll
 * working, the next answer (3 s) says when they are gone; in an outage the button comes back
 * once that window has passed. The clock is monotonic, so setting the phone's time cannot
 * release it early; a "now" before the answer keeps it held.
 */
export function offerSnapshotLive(input: OfferSnapshotInput): boolean {
  if (!Number.isFinite(input.pendingCount) || input.pendingCount <= 0) return false;
  if (input.snapshotAtMs === null || !Number.isFinite(input.snapshotAtMs) || !Number.isFinite(input.nowMs)) return false;
  const window = Number.isFinite(input.windowSeconds) && input.windowSeconds > 0
    ? input.windowSeconds
    : SEARCH_OFFER_WINDOW_UNKNOWN_S;
  return input.nowMs - input.snapshotAtMs < window * 1000;
}

/**
 * A clock that only moves forward (performance.now), for timing on the phone that setting its
 * time must not move. Date.now where there is none.
 */
export function monotonicNowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof perf?.now === 'function' ? perf.now() : Date.now();
}

/** The ride times the searching screen counts from. */
export interface SearchStartRide {
  created_at?: string | null;
  /** A scheduled ride starts searching when it activates, at this time. */
  scheduled_at?: string | null;
}

/**
 * Seconds the search has been running, counted from the request (the later of `created_at`
 * and `scheduled_at`), never negative. Null when the ride carries no readable time, so the
 * caller can fall back to when its screen mounted.
 *
 * Counted from the ride and not from the screen (TG-70): the rider who taps "Pide ayuda",
 * goes to WhatsApp and comes back to an app Android had killed has been waiting 5 minutes,
 * and the screen must say so, keep "Pide ayuda" and the long-wait notice up, and not start
 * the messages over. The web tracking page counts the same way. `nowMs` should be the
 * server's clock (serverNowMs), the one `created_at` was written with.
 */
export function searchElapsedSeconds(ride: SearchStartRide, nowMs: number): number | null {
  const created = Date.parse(ride.created_at ?? '');
  if (!Number.isFinite(created) || !Number.isFinite(nowMs)) return null;
  const scheduled = Date.parse(ride.scheduled_at ?? '');
  const startedAt = Number.isFinite(scheduled) ? Math.max(created, scheduled) : created;
  return Math.max(0, Math.floor((nowMs - startedAt) / 1000));
}

/**
 * Which rotating line the searching screen shows while no offer is live:
 *   0 from the start   "Buscando el mejor conductor para ti..."
 *   1 from 15 s         "Revisando conductores cercanos..."
 *   2 from 45 s         "Ampliando la búsqueda, un momento..." (dispatch opens the radius from
 *                       the first round after 45 s of ride age, dispatch_stage1_seconds)
 *   3 from 90 s         "Ningún conductor aceptó todavía. Seguimos buscando..."
 * None of them names a number of drivers (TG-70: one said "2 conductores evaluando" with no
 * offer at all). A number only comes from live offers, through searchingDriverCount.
 */
export function searchMessagePhase(elapsedSeconds: number): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < 15) return 0;
  if (elapsedSeconds < 45) return 1;
  if (elapsedSeconds < 90) return 2;
  return 3;
}

/** The two places the searching screen learns about drivers. */
export interface SearchingDriverCountInput {
  /** Drivers whose phone holds a live offer (`get_ride_offer_stats.pending_count`, polled every 3 s). */
  pendingOfferCount: number;
  /** Drivers with the offer open on screen right now (the `ride-search:<rideId>` presence channel). */
  reviewingDriverCount: number;
}

/**
 * How many drivers the searching screen says are looking at the ride. The card header, its
 * badge and the status line under it all show this one number.
 *
 * They used to disagree. On 2026-11-17 (ride c4d2110e) the server held live offers for César
 * and Jasmany, but only César had the offer open, so the card said "1 conductor revisando tu
 * solicitud" while the line under it said "2 conductores evaluando". A driver joins presence
 * only while the offer card is on screen, so presence misses everyone who got the push and has
 * not opened it yet. The offer count is the truth about who can still accept; presence only
 * counts first because it arrives over realtime, before the first 3 s poll.
 */
export function searchingDriverCount(input: SearchingDriverCountInput): number {
  const whole = (n: number) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  return Math.max(whole(input.pendingOfferCount), whole(input.reviewingDriverCount));
}

/**
 * The ride code the rider and support talk about: the first 8 characters of the id, upper
 * case. The same as the server's _ride_short_code (00628), so the app can write it on
 * WhatsApp even when request_ride_help did not answer.
 */
export function rideShortCode(rideId: string): string {
  return rideId.slice(0, 8).toUpperCase();
}

/** A line of the "Pide ayuda" text: support_help_whatsapp_text, _pickup or _dropoff. */
export type SupportHelpLine = 'text' | 'pickup' | 'dropoff';

export interface SupportHelpRide {
  id: string;
  pickup_address?: string | null;
  dropoff_address?: string | null;
}

/** An address on one line, or null when there is none. */
function oneLineAddress(address: string | null | undefined): string | null {
  const text = (address ?? '').replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

/**
 * What "Pide ayuda" types into WhatsApp: the ride code, then the pickup and the destination
 * on their own lines, so support knows where the rider is and where they go before opening
 * the panel. `translate` turns a line key into the screen's text (code or address in `vars`);
 * an address the ride does not have leaves its line out.
 */
export function supportHelpWhatsAppText(
  translate: (line: SupportHelpLine, vars: Record<string, string>) => string,
  ride: SupportHelpRide,
): string {
  const lines = [translate('text', { code: rideShortCode(ride.id) })];
  const pickup = oneLineAddress(ride.pickup_address);
  if (pickup) lines.push(translate('pickup', { address: pickup }));
  const dropoff = oneLineAddress(ride.dropoff_address);
  if (dropoff) lines.push(translate('dropoff', { address: dropoff }));
  return lines.join('\n');
}
