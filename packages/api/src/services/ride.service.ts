// ============================================================
// TriciGo — Ride Service
// Ride lifecycle operations.
// ============================================================

import { optionalRateWithin } from './_optional-rate';
import type { RideDetailGroup } from '../rideDetail';
import type {
  Ride,
  RideWithDriver,
  RideWithRider,
  RidePricingSnapshot,
  RideTransition,
  FareEstimate,
  ZoneFareMinimum,
  ServiceTypeConfig,
  PricingRule,
  Promotion,
  Tip,
  SurgeType,
  DemandHotspot,
  PopularLocation,
  RideOfferStats,
  TripInsuranceConfig,
  RidePreferences,
  CancellationRatingImpact,
  CancellationReasonCode,
  DriverCancellationExpectation,
  DriverCancellationPreview,
  DriverCancellationResult,
  Waypoint,
  RideSplit,
  SplitInvite,
  SharedRideView,
  SharedTripState,
} from '@tricigo/types';
import type { PackageCategory, PaymentMethod, RideStatus, ServiceTypeSlug, VehicleType } from '@tricigo/types';
import {
  cubaTimeZone,
  haversineDistance,
  stopsMayGoRoundBay,
  rideTooFarCause,
  usablePosition,
  plausibleRoute,
  estimateRoadDistance,
  estimateDuration,
  adjustRouteDuration,
  calculateTripDuration,
  cupToTrc,
  calculateBaseFare,
  calculateCargoFare,
  applySurge,
  matchPricingRule,
  orderPricingRules,
  pricingClock,
  calculateFareRange,
  maskPhone,
  isLocationInCuba,
  fetchRoute,
  fetchMultiStopRoute,
  deriveReceiptNo,
  driverFare,
  chargedMixed,
  isCompanyChargeUnknown,
  rideCharge,
  rideFareBreakdown,
  rideFareRecord,
  trimNotes,
  guestRideFields,
  isLiveActiveRide,
  applyMotoDeportivaOffset,
  MOTO_DEPORTIVA_OFFSET_KEY,
  MOTO_DEPORTIVA_DEFAULT_OFFSET_CUP,
  RIDE_CONFIG,
} from '@tricigo/utils';
import { getSupabaseClient } from '../client';
import { RIDE_COLUMNS, RIDE_COLUMNS_WITH_GUEST, missingGuestColumn, readRideWithGuest, type ProjectedRide } from './_ride-projection';
import { transformRideCoordinates } from './_ride-coordinates';
import { exchangeRateService } from './exchange-rate.service';
import { currentCallerId, requireCallerId } from './_caller';
import { corporateService } from './corporate.service';
import { corporatePreCheckRejection, corporateServerRejection } from './_corporate-rides';
import { notificationService } from './notification.service';
import { validate, createRideSchema, uuidSchema } from '../schemas';
import { logger } from '@tricigo/utils';
import type { ArrivalAnswerResult, DriverFareMoney, FareSnapshotRow, GeoPoint, ReceiptData, RideFareRecord, RideTooFarCause } from '@tricigo/utils';
import { realtimeStatusLogger } from './_realtime-status';
import { AppError, AuthError, NetworkError, ValidationError, ForbiddenError, isPostgrestTransportError } from '../errors';
import { deliveryService, deliveryDetailsRow, type CreateDeliveryParams } from './delivery.service';
import { serverNowMs } from '../serverClock';
import { quoteRoutes, readFlagAhead } from '../vehicleRoutes';
import { isMissingRpc } from './_ops-rpc';

/** The parts of a PostgREST error createRide reads. */
interface PostgrestLikeError {
  code?: string;
  message: string;
  details?: string | null;
  hint?: string | null;
}

// An uncertain insert is retried with the same primary key, including if it
// completed while the rider was offline. Only its owner and slot can recover it.
const pendingBookings = new Map<string, {
  id: string;
  params: ReturnType<typeof createRideSchema.parse>;
  waypointIds: string[];
  /** Sent through create_ride_with_delivery: a saved ride has its package details and stops. */
  atomic?: boolean;
  /** The promotion of each request sent under this id: a lost one can still be the one saved. */
  promosSent?: (string | null)[];
}>();

/** A stable text of a parsed booking draft: the same fields and values give the same text, in any key order. */
function bookingDraftText(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return '[' + value.map(bookingDraftText).join(',') + ']';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, field]) => field !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return '{' + entries.map(([key, field]) => JSON.stringify(key) + ':' + bookingDraftText(field)).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'undefined';
}

/**
 * The fields of a booking the sheet recomputes when it refreshes the price. The promotion is one of
 * them (TG-84): a code stops being sent when a partner place gives more, and it is refused as already
 * used once the ride whose answer was lost is saved. As part of the key, either booked a second ride.
 */
const QUOTE_FIELDS = [
  'estimated_fare_cup', 'estimated_distance_m', 'estimated_duration_s', 'base_fare_cup',
  'per_km_rate_cup', 'per_minute_rate_cup', 'min_fare_cup', 'surge_multiplier',
  'stops_surcharge_cup', 'pricing_rule_id', 'promo_code_id', 'discount_amount_cup', 'insurance_premium_cup',
] as const;

/** A booking draft without its quote: what the rider chose. */
function withoutQuote(params: ReturnType<typeof createRideSchema.parse>): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...params };
  for (const field of QUOTE_FIELDS) delete rest[field];
  return rest;
}

function newBookingId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (digit) => {
    const random = Math.floor(Math.random() * 16);
    return (digit === 'x' ? random : (random & 3) | 8).toString(16);
  });
}

type CargoDeliveryInput = NonNullable<CreateRideParams['delivery_details']>;

/** The package field a createRideSchema failure is about, with its limit when
 *  the text is too long, or null when no package field failed. The screens turn
 *  it into a sentence in the rider's language (deliveryDetailsErrorText). */
function deliveryValidationProblem(issues: unknown): { field: string | null; max: number | null } | null {
  if (!Array.isArray(issues)) return null;
  const issue = (issues as Array<{ path?: unknown[]; code?: string; maximum?: unknown }>)
    .find((i) => Array.isArray(i.path) && i.path[0] === 'delivery_details');
  if (!issue) return null;
  const field = issue.path?.[1];
  return {
    field: typeof field === 'string' ? field : null,
    max: issue.code === 'too_big' && issue.maximum != null ? Number(issue.maximum) : null,
  };
}

/** The package details of a delivery, as createRide received them, in the
 *  shape deliveryDetailsRow and createDeliveryDetails take. */
function cargoDeliveryParams(d: CargoDeliveryInput): Omit<CreateDeliveryParams, 'ride_id'> {
  return {
    package_description: d.package_description,
    recipient_name: d.recipient_name,
    recipient_phone: d.recipient_phone,
    estimated_weight_kg: d.estimated_weight_kg ?? undefined,
    special_instructions: d.special_instructions ?? undefined,
    // No category stays no category (NULL): find_best_drivers matches every
    // vehicle then, and a category restricts the offer to vehicles that
    // accept it. The callers pick it: the web and the home screen's web branch
    // always send one, the rider app sends none when the rider picks none.
    package_category: (d.package_category ?? undefined) as PackageCategory | undefined,
    package_length_cm: d.package_length_cm ?? undefined,
    package_width_cm: d.package_width_cm ?? undefined,
    package_height_cm: d.package_height_cm ?? undefined,
    client_accompanies: d.client_accompanies,
    delivery_vehicle_type: (d.delivery_vehicle_type ?? undefined) as VehicleType | undefined,
  };
}

/** PostgREST's "column does not exist" for exactly the 00578 note columns. */
function isMissingNotesColumn(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err || err.code !== 'PGRST204') return false;
  return /\b(pickup|dropoff)_notes\b/.test(err.message ?? '');
}

/** PostgREST's error for a select of rides.vehicle_id before migration 00713. */
function isMissingVehicleIdColumn(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42703') return true;
  return /vehicle_id/.test(err.message ?? '') && /does not exist|schema cache/i.test(err.message ?? '');
}

// ─── What the server recorded about a ride's price (TG-36) ───

const FARE_SNAPSHOT_COLUMNS = 'snapshot_type, total, surge_multiplier, commission_rate, commission_amount, '
  + 'pre_waypoints_total, corporate_commission_rate, default_commission_rate_snapshot, '
  + 'rule:pricing_rules(time_window_start, time_window_end)';

type FareSnapshot = FareSnapshotRow & { commission_rate?: number | string | null; commission_amount?: number | null };

/** The estimate and final snapshots of a ride. The zone columns come with 00725: before it, they are read without. */
async function readFareSnapshots(rideId: string): Promise<FareSnapshot[]> {
  const read = (columns: string) => getSupabaseClient().from('ride_pricing_snapshots').select(columns).eq('ride_id', rideId);
  let { data, error } = await read(`${FARE_SNAPSHOT_COLUMNS}, zone_min_fare, zone:zones(name)`);
  if (error && (error.code === '42703' || error.code === 'PGRST200')) ({ data, error } = await read(FARE_SNAPSHOT_COLUMNS));
  if (error) throw error;
  return (data ?? []) as unknown as FareSnapshot[];
}

/** The commission of a charged ride and its rate: only the 'final' snapshot has the ones that were charged. */
function chargedCommission(snapshots: readonly FareSnapshot[]): Pick<DriverFareMoney, 'commissionCup' | 'commissionRate'> {
  const final = snapshots.find((snap) => snap.snapshot_type === 'final');
  return { commissionCup: final?.commission_amount ?? null, commissionRate: final?.commission_rate ?? null };
}

/** Cuba's clock when a ride for now was booked, "HH:MM". Null for a ride booked for later. */
function bookedAtInCuba(ride: Pick<Ride, 'created_at'> & Partial<Pick<Ride, 'is_scheduled' | 'scheduled_at'>>): string | null {
  if (ride.is_scheduled || ride.scheduled_at) return null;
  const at = new Date(ride.created_at);
  return Number.isNaN(at.getTime()) ? null : pricingClock(at, cubaTimeZone(at)).hhmm;
}

/** 00665: the promotion linked to the code the user registered with, when the server would apply it now. */
export interface SignupPromotion {
  /** The promotion's code; the booking screens put it in the promo field. */
  code: string;
  type: Promotion['type'];
  discountPercent: number | null;
  discountFixedCup: number | null;
  firstRideOnly: boolean;
  validUntil: string | null;
  /** The signup code the user typed (MOTORENKO), for the label. */
  signupCode: string;
}

export interface CreateRideParams {
  service_type: ServiceTypeSlug;
  payment_method: PaymentMethod;
  pickup_latitude: number;
  pickup_longitude: number;
  pickup_address: string;
  dropoff_latitude: number;
  dropoff_longitude: number;
  dropoff_address: string;
  /** 00578: rider notes for the driver at each endpoint (≤200 chars). */
  pickup_notes?: string | null;
  dropoff_notes?: string | null;
  estimated_fare_cup?: number;
  estimated_distance_m?: number;
  estimated_duration_s?: number;
  /** Breakdown que vio el rider al confirmar el viaje. Si se proveen,
   *  `createRide` persiste un `ride_pricing_snapshots` row con
   *  `snapshot_type='estimate'` y `complete_ride_and_pay` los usa al
   *  cobrar (parity surge + pricing_rule_id + rates). Si no, el RPC cae
   *  a `service_type_configs` defaults (comportamiento actual). */
  base_fare_cup?: number;
  per_km_rate_cup?: number;
  per_minute_rate_cup?: number;
  min_fare_cup?: number;
  surge_multiplier?: number;
  /** 00633: the part of estimated_fare_cup that prices the stops
   *  (FareEstimate.stops_surcharge_cup). With waypoints the ride is created
   *  without it; the server adds it when the stops are inserted. */
  stops_surcharge_cup?: number;
  pricing_rule_id?: string;
  scheduled_at?: string;
  promo_code_id?: string;
  discount_amount_cup?: number;
  waypoints?: Array<{
    sort_order: number;
    latitude: number;
    longitude: number;
    address: string;
  }>;
  corporate_account_id?: string;
  insurance_selected?: boolean;
  insurance_premium_cup?: number;
  rider_preferences?: RidePreferences;
  wallet_ratio?: number;
  ride_mode?: 'passenger' | 'cargo';
  requester_rides_along?: boolean;
  passenger_name?: string;
  passenger_phone?: string;
  /** "Compartir viaje": rider allows the driver to fill empty seats. */
  share_ride?: boolean;
  /** Seats the rider occupies (incl. themselves); drives the free-seat discount. */
  declared_passengers?: number;
  /** How many people travel, the rider included. Stored on passenger rides only (TG-478). */
  passenger_count?: number;
  delivery_details?: {
    package_description: string;
    recipient_name: string;
    recipient_phone: string;
    estimated_weight_kg?: number | null;
    special_instructions?: string | null;
    package_category?: string | null;
    package_length_cm?: number | null;
    package_width_cm?: number | null;
    package_height_cm?: number | null;
    client_accompanies?: boolean;
    delivery_vehicle_type?: string | null;
  };
}

// ─── Zone minimums (00725: the airport) ───
// One call per route, shared by the service cards of the home screen. Any error
// (the migration not applied yet, no network) means "no zone minimum": the quote
// never fails because of the zone, and the server accepts it while
// zone_fare_floor_enforced is off. TG-36: a read that failed is null, not an empty
// list, so quoteZoneMinimums does not keep it for the next quotes of the route.
async function fetchZoneFareMinimums(
  supabase: ReturnType<typeof getSupabaseClient>,
  pickupLat: number, pickupLng: number, dropoffLat: number, dropoffLng: number,
): Promise<ZoneFareMinimum[] | null> {
  try {
    const res = await supabase.rpc('get_zone_fare_minimums', {
      p_pickup_lat: pickupLat,
      p_pickup_lng: pickupLng,
      p_dropoff_lat: dropoffLat,
      p_dropoff_lng: dropoffLng,
    });
    // A server without the function has no zones: that is an answer.
    if (res?.error && isMissingRpc(res.error)) return [];
    if (!res || res.error || !Array.isArray(res.data)) return null;
    return (res.data as ZoneFareMinimum[]).filter(
      (z) => typeof z?.service_type === 'string' && Number.isFinite(Number(z.min_fare_cup)),
    );
  } catch {
    return null;
  }
}

// ─── In-flight request dedupe (coalesces concurrent calls) ───
// Used to prevent the 4-service-type fare estimate burst from firing
// the same heavy request (Mapbox route, surge RPC, exchange rate)
// four times in parallel.
const _dedupeCache = new Map<string, { at: number; promise: Promise<unknown> }>();
const DEDUPE_TTL_MS = 20_000;

function isFreshQuoteRead(now: number, at: number): boolean {
  const age = now - at;
  // A device clock correction can put a previous read in the future.
  return Number.isFinite(age) && age >= 0 && age < DEDUPE_TTL_MS;
}

function dedupe<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const existing = _dedupeCache.get(key);
  if (existing && isFreshQuoteRead(now, existing.at)) {
    return existing.promise as Promise<T>;
  }
  // Share the same promise while pending and after it resolves.
  const promise = fetcher();
  _dedupeCache.set(key, { at: now, promise });
  // Garbage-collect expired entries opportunistically.
  if (_dedupeCache.size > 50) {
    for (const [k, v] of _dedupeCache) {
      if (!isFreshQuoteRead(now, v.at)) _dedupeCache.delete(k);
    }
  }
  return promise;
}

// Share a read among the quotes of the moment; one that failed (null) must be asked again next time.
function dedupeRead<T>(key: string, fetcher: () => Promise<T | null>): Promise<T | null> {
  const pending = dedupe(key, fetcher);
  void pending.then((value) => {
    if (value === null && _dedupeCache.get(key)?.promise === pending) _dedupeCache.delete(key);
  });
  return pending;
}

function quoteExchangeRate(): Promise<number | null> {
  return dedupeRead('exchange:usd_cup', () => optionalRateWithin(() => exchangeRateService.getConfirmedUsdCupRate(), 1000));
}

// ─── Waiting at the pickup, to say it before booking (TG-36) ───
// The server charges it at the end (_wait_charge_for, 00660); nothing here changes a price.

/** The server's COALESCE(free_wait_minutes, 5) and get_platform_config_numeric(..., 20). */
const WAIT_DEFAULTS = { freeMinutes: 5, maxMinutes: 20 };
const WAIT_CAP_TIMEOUT_MS = 1000;

/** platform_config.max_billable_wait_minutes, or null when it could not be read in time. */
function quoteWaitCap(supabase: ReturnType<typeof getSupabaseClient>): Promise<number | null> {
  return dedupeRead('wait_cap', async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        supabase.from('platform_config').select('value').eq('key', 'max_billable_wait_minutes').maybeSingle(),
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), WAIT_CAP_TIMEOUT_MS); }),
      ]);
      if (!res || res.error) return null;
      const raw = (res.data as { value?: unknown } | null)?.value;
      const cap = raw == null ? Number.NaN : Number(String(raw).replace(/"/g, ''));
      return Number.isFinite(cap) ? Math.max(0, Math.round(cap)) : WAIT_DEFAULTS.maxMinutes;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  });
}

// ─── Riders the server already told us about (TG-96) ───
// The driver chat opens with the name the trip screen loaded, also with no connection. They are
// one account's: two drivers can share a phone, and after A signs out B must not see the name or
// the photo of a passenger only A could see. So the riders belong to the account that asked
// (the session when the call started), a read gives them only to that account, the app empties
// them on sign-out (forgetKnownRiders, in the driver's SIGNED_OUT handler), and an answer that
// arrives after a sign-out is dropped: `_knownRidersEpoch` moves on each one.
// Each read takes a ticket when it starts. About one ride and one account, the newest answer wins:
// an older answer arriving late never puts back a rider a newer read was refused (or replaces a
// newer one). Another account signing in without a sign-out is told apart by the tickets too: its
// answer takes the riders over only when its read started after the owner's newest answer applied,
// and every account's earlier answers keep their order through the changes (TG-96 reviews v4 and v5).

/** What identifies the rider of a ride on the driver's screens. */
export interface KnownRider {
  customer_id: string;
  rider_name: string;
  rider_avatar_url: string | null;
  rider_rating: number;
}

const _knownRiders = new Map<string, KnownRider>();
let _knownRidersOwner: string | null = null;
let _knownRidersEpoch = 0;
const KNOWN_RIDERS_MAX = 20;
let _knownRiderTicket = 0;
/** The newest ticket among the owner's answers applied. */
let _knownRidersOwnerTicket = 0;
/** Per account and ride (`account:ride`), the ticket of the newest read whose answer was applied. */
const _knownRiderAnswered = new Map<string, number>();
const KNOWN_RIDER_ANSWERS_MAX = 100;

function forgetKnownRiders(): void {
  _knownRiders.clear();
  _knownRiderAnswered.clear();
  _knownRidersOwner = null;
  _knownRidersOwnerTicket = 0;
  _knownRidersEpoch += 1;
}

/** True, and recorded, when no read of this ride by this account that started later has had its answer applied. */
function isNewestRiderAnswer(ownerId: string, rideId: string, ticket: number): boolean {
  const key = ownerId + ':' + rideId;
  if ((_knownRiderAnswered.get(key) ?? 0) > ticket) return false;
  _knownRiderAnswered.delete(key);
  _knownRiderAnswered.set(key, ticket);
  if (_knownRiderAnswered.size > KNOWN_RIDER_ANSWERS_MAX) {
    _knownRiderAnswered.delete(_knownRiderAnswered.keys().next().value as string);
  }
  if (ownerId === _knownRidersOwner) _knownRidersOwnerTicket = Math.max(_knownRidersOwnerTicket, ticket);
  return true;
}

/**
 * `epoch` is `_knownRidersEpoch` and `ticket` the read's ticket (`++_knownRiderTicket`) when the
 * call that learned the rider started.
 */
function rememberRider(
  ownerId: string,
  epoch: number,
  ticket: number,
  rideId: string,
  rider: KnownRider,
): void {
  if (epoch !== _knownRidersEpoch) return; // asked before a sign-out
  if (_knownRidersOwner !== ownerId) {
    // Another account, without a sign-out. Asked before the owner's newest answer: that account was
    // replaced since, so the answer is late. Otherwise it takes over: the previous account's riders
    // go. Every account's answers stay: they only order reads of that same account and ride, so a
    // refusal still holds through any number of changes in between (TG-96 review v5, R1).
    if (_knownRidersOwner !== null && ticket < _knownRidersOwnerTicket) return;
    _knownRiders.clear();
    _knownRidersOwner = ownerId;
    _knownRidersOwnerTicket = ticket;
    for (const [key, answered] of _knownRiderAnswered) {
      if (key.startsWith(ownerId + ':')) _knownRidersOwnerTicket = Math.max(_knownRidersOwnerTicket, answered);
    }
  }
  // A newer read of this ride already answered (perhaps that this account cannot see it).
  if (!isNewestRiderAnswer(ownerId, rideId, ticket)) return;
  _knownRiders.delete(rideId);
  _knownRiders.set(rideId, rider);
  if (_knownRiders.size > KNOWN_RIDERS_MAX) {
    _knownRiders.delete(_knownRiders.keys().next().value as string);
  }
}

function knownRiderFor(viewerId: string | null | undefined, rideId: string): KnownRider | null {
  if (!viewerId || viewerId !== _knownRidersOwner) return null;
  return _knownRiders.get(rideId) ?? null;
}

/** One row of the get_my_split_invites RPC (migration 00616). */
interface SplitInviteRow {
  id: string;
  ride_id: string;
  share_pct: number | string;
  invited_by: string;
  inviter_name: string | null;
  created_at: string;
  ride_status: RideStatus;
  pickup_address: string;
  dropoff_address: string;
  estimated_fare_trc: number | null;
  /** Not returned by 00616; read if a later version of the function adds them. */
  estimated_fare_cup?: number | null;
  discount_amount_cup?: number | null;
}

/**
 * declineSplitInvite before migration 00617: deletes the caller's own
 * unanswered invite through RLS split_delete_invitee (00614), which 00617
 * drops. Kept only for the window between this code shipping and 00617
 * being applied.
 */
async function declineSplitInviteDirect(splitId: string, userId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('ride_splits')
    .delete()
    .eq('id', splitId)
    .eq('user_id', userId)
    .is('accepted_at', null)
    .select('id');
  if (error) throw error;
  if (data && data.length > 0) return;

  const { data: kept, error: readError } = await supabase
    .from('ride_splits')
    .select('id, accepted_at')
    .eq('id', splitId)
    .eq('user_id', userId)
    .maybeSingle();
  if (readError) throw readError;
  if (!kept) return;
  if (kept.accepted_at) {
    throw new AppError('declineSplitInvite: already accepted', 'SPLIT_ALREADY_ACCEPTED', 409);
  }
  throw new AppError('declineSplitInvite: the invite was not deleted', 'SPLIT_DECLINE_FAILED', 409);
}

/**
 * removeSplitInvite before migration 00620: deletes the invite through RLS
 * split_delete (00031), which takes no lock on the ride. Kept only for the
 * window between this code shipping and 00620 being applied.
 */
async function removeSplitInviteDirect(rideId: string, splitId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('ride_splits')
    .delete()
    .eq('id', splitId)
    .eq('ride_id', rideId)
    .select('id');
  if (error) throw error;
  if (data && data.length > 0) return;

  const { data: kept, error: readError } = await supabase
    .from('ride_splits')
    .select('id')
    .eq('id', splitId)
    .eq('ride_id', rideId)
    .maybeSingle();
  if (readError) throw readError;
  if (!kept) return;
  throw new AppError('removeSplitInvite: the invite was not withdrawn', 'SPLIT_WITHDRAW_FAILED', 409);
}

/**
 * TG-149 (00734), extended by TG-112 (00759) to any assigned state:
 * the driver of the rider's own ride, at any age: the driver's user id and
 * a display name (first name and initial). get_assigned_driver_info only answers rides with that driver
 * from the last 24 hours, so without this the ride detail loses the driver
 * after a day, and with him rating, reporting a lost item and blocking.
 * Nothing else comes from here: phone, rating and vehicle stay behind the
 * 24-hour window. Never throws: before 00734 is applied the function is
 * missing (PGRST202) and the answer is silently null; any other error is
 * logged and null. `transient` says the null came from a failure another
 * attempt can fix (network, timeout, 429, 5xx), not from an answer (B2).
 */
async function fetchFinishedRideDriver(
  rideId: string,
): Promise<{ driver: { driverUserId: string; displayName: string | null } | null; transient: boolean }> {
  // TG-170 B2 v6: a transient failure (network, timeout, 429, 5xx) is reported apart from a
  // definitive answer, so the caller can mark the identity pending instead of showing "no driver".
  const outcome = await settleRead<unknown>(() => getSupabaseClient()
    .rpc('get_finished_ride_driver', { p_ride_id: rideId }));
  const { data, error } = outcome;
  if (error) {
    const missing = error.code === 'PGRST202' || /could not find the function/i.test(error.message ?? '');
    if (!missing && outcome.status !== 0) {
      logger.warn('get_finished_ride_driver_failed', { error: error.message, rideId });
    }
    // A missing function or a refusal (permission denied) is final; only a transient failure is retried.
    return { driver: null, transient: !missing && isTransientReadFailure(outcome) };
  }
  const row = (Array.isArray(data) ? data[0] : null) as
    { driver_user_id?: string | null; driver_display_name?: string | null } | null | undefined;
  if (!row?.driver_user_id) return { driver: null, transient: false };
  return {
    driver: {
      driverUserId: row.driver_user_id,
      displayName: row.driver_display_name ? row.driver_display_name : null,
    },
    transient: false,
  };
}

/**
 * The detour surcharge for a booking's stops (00633): what
 * trg_recalc_fare_on_waypoint_change adds to the ride's price when createRide
 * inserts the stops. Asked to the server (preview_stops_surcharge, the formula
 * of _waypoint_pricing) so the quote is the price charged; while 00633 is not
 * applied, the same formula on the device, with straight lines that can differ
 * from the server's by a few pesos. Not across the bay: there that is the price of the tunnel
 * (TG-89), so without an answer there is no price.
 */
async function previewStopsSurcharge(args: {
  serviceType: ServiceTypeSlug;
  pickup: { latitude: number; longitude: number };
  dropoff: { latitude: number; longitude: number };
  stops: { lat: number; lng: number }[];
  surge: number;
  perKmCup: number;
}): Promise<number> {
  try {
    const { data, error } = await getSupabaseClient().rpc('preview_stops_surcharge', {
      p_service_type: args.serviceType,
      p_pickup_lat: args.pickup.latitude,
      p_pickup_lng: args.pickup.longitude,
      p_dropoff_lat: args.dropoff.latitude,
      p_dropoff_lng: args.dropoff.longitude,
      p_stops: args.stops.map((stop) => ({ lat: stop.lat, lng: stop.lng })),
      p_surge: args.surge,
    });
    if (!error && typeof data === 'number' && Number.isFinite(data)) return data;
    if (error && error.code !== 'PGRST202' && !/could not find the function/i.test(error.message ?? '')) {
      logger.warn('preview_stops_surcharge_failed', { error: error.message });
    }
  } catch {
    // Network or client error: price the stops on the device.
  }
  const points = [
    args.pickup,
    ...args.stops.map((stop) => ({ latitude: stop.lat, longitude: stop.lng })),
    args.dropoff,
  ];
  assertStopsPricedHere(points, args.serviceType);
  let pathM = 0;
  for (let i = 0; i < points.length - 1; i++) pathM += haversineDistance(points[i]!, points[i + 1]!);
  const extraRoadM = Math.max(pathM - haversineDistance(args.pickup, args.dropoff), 0) * 1.3;
  const surge = Math.min(Math.max(args.surge || 1, 1), 3);
  return Math.round((extraRoadM / 1000) * args.perKmCup * surge);
}

/** Driver-side refusals of driver_cancel_ride (00726), as AppError codes the app turns into text. */
const DRIVER_CANCEL_ERRORS: Record<string, string> = {
  // TG-447: after pickup a shipment of the business pilot is not canceled, it is reported.
  parcel_on_board: 'PARCEL_ON_BOARD',
  note_required: 'DRIVER_CANCEL_NOTE_REQUIRED',
  note_too_long: 'DRIVER_CANCEL_NOTE_TOO_LONG',
  invalid_reason: 'DRIVER_CANCEL_INVALID_REASON',
};

/** The answer of cancel_ride / driver_cancel_ride; a refusal becomes an error. */
/** Optional metadata: SELECT * remains compatible before 00753 is installed. */
export type RideWithRedispatch<T = Ride> = T & { driver_redispatch_at?: string | null };

export type RideWithDriverDetail = RideWithRedispatch<RideWithDriver> & { detail_unresolved?: RideDetailGroup[] };

type ReadOutcome<T> = { data: T | null; error: { code?: string; message?: string } | null; status?: number };

/** A read failure that another attempt can fix: transport, timeout, 429 or 5xx (TG-170). */
function isTransientReadFailure(outcome: ReadOutcome<unknown>): boolean {
  const { error, status } = outcome;
  if (!error) return false;
  if (status === 429 || (typeof status === 'number' && status >= 500)) return true;
  if (status === 0) return true;
  if (isPostgrestTransportError(error)) return true;
  return /^PGRST00[0-3]$/.test(error.code ?? '') || /timed? ?out|timeout/i.test(error.message ?? '');
}

/** Run one secondary read; a thrown client error is reported as a transport failure. */
async function settleRead<T>(read: () => PromiseLike<ReadOutcome<T>>): Promise<ReadOutcome<T>> {
  try {
    return await read();
  } catch (err) {
    return { data: null, error: { code: '', message: String(err) }, status: 0 };
  }
}

/** The version displayed when the passenger opened the confirmation. Keep timestamps verbatim. */
export interface RideCancelExpectation {
  status: RideStatus;
  driver_id: string | null;
  driver_redispatch_at: string | null;
}

interface CancelRideResult {
  ratingImpact: CancellationRatingImpact;
  driverCancellation: DriverCancellationResult | null;
  status?: RideStatus;
  redispatched?: boolean;
}

// TG-90 B2: whether cancel_scheduled_ride exists, per client (a new client is a new session).
const NIL_RIDE_ID = '00000000-0000-0000-0000-000000000000';
const scheduledCancelProbes = new WeakMap<object, Promise<boolean | null>>();
function isMissingScheduledCancel(error: { code?: string; message?: string } | null): boolean {
  return !!error && ['PGRST202', '42883'].includes(error.code ?? '') && /cancel_scheduled_ride/.test(error.message ?? '');
}

function parseCancelRideResult(data: unknown): CancelRideResult {
  const result = data as {
    success?: boolean;
    error?: string;
    status?: RideStatus;
    redispatched?: boolean;
    rating_penalized?: boolean;
    is_grace?: boolean;
    cancel_count_24h?: number;
    rating_value?: number | null;
    stars_before?: number | null;
    stars_after?: number | null;
    driver_cancellation?: Record<string, unknown> | null;
  } | null;

  if (!result || result.error) {
    const code = result?.error ?? 'unknown';
    if (code === 'unauthorized') {
      throw new ForbiddenError('User is not the customer or driver of this ride');
    }
    // The ride is already terminal (the other party or an admin cancelled it,
    // or this is a double-tap). Typed so callers can treat it as "intent
    // already satisfied" and clear their local trip instead of reporting a
    // failure — the ride IS cancelled, just not by this call.
    if (code === 'ride_already_closed') {
      throw new AppError(`cancel_ride failed: ${code}`, 'RIDE_ALREADY_CLOSED', 409, {
        status: result?.status ?? null,
      });
    }
    // A driver took the scheduled ride before this call (00739): nothing was cancelled.
    if (code === 'ride_changed') {
      throw new AppError(`cancel_scheduled_ride refused: ${code}`, 'RIDE_CHANGED', 409, {
        status: result?.status ?? null,
      });
    }
    // The consequence the sheet showed is not the verdict the server applies now (00726): nothing
    // was cancelled. The details carry the verdict now; the sheet asks again and shows it whole.
    if (code === 'ride_cancel_version_changed') {
      throw new AppError('The displayed ride changed before cancellation', 'RIDE_CANCEL_VERSION_CHANGED', 409, {
        ...(result as Record<string, unknown>),
      });
    }
    if (code === 'verdict_changed') {
      const r = result as Record<string, unknown> | null;
      throw new AppError(`driver_cancel_ride refused: ${code}`, 'DRIVER_CANCEL_VERDICT_CHANGED', 409, {
        kind: r?.kind ?? null,
        pause_minutes: r?.pause_minutes == null ? null : Number(r.pause_minutes),
      });
    }
    if (DRIVER_CANCEL_ERRORS[code]) {
      throw new AppError(`driver_cancel_ride refused: ${code}`, DRIVER_CANCEL_ERRORS[code]!, 400);
    }
    throw new Error(`cancel_ride failed: ${code}`);
  }

  const ratingImpact: CancellationRatingImpact = {
    rating_penalized: result.rating_penalized ?? false,
    is_grace: result.is_grace ?? true,
    cancel_count_24h: result.cancel_count_24h ?? 0,
    rating_value: result.rating_value ?? null,
    stars_before: result.stars_before ?? null,
    stars_after: result.stars_after ?? null,
  };

  const dc = result.driver_cancellation;
  const driverCancellation: DriverCancellationResult | null = dc && typeof dc.kind === 'string'
    ? {
      kind: dc.kind as DriverCancellationResult['kind'],
      counted: dc.counted === true,
      strike: dc.strike == null ? null : Number(dc.strike),
      pause_minutes: Number(dc.pause_minutes ?? 0),
      pause_until: (dc.pause_until as string | null | undefined) ?? null,
      needs_review: dc.needs_review === true,
    }
    : null;

  return { ratingImpact, driverCancellation,
    ...(result.status ? { status: result.status } : {}),
    ...(typeof result.redispatched === 'boolean' ? { redispatched: result.redispatched } : {}),
  };
}

/** What the stops cost could not be read. getErrorMessage says it in the rider's language. */
function stopsPriceUnavailable(): AppError {
  return new AppError('stops_price_unavailable', 'STOPS_PRICE_UNAVAILABLE', 400);
}

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** TG-89: the device cannot price a stop that may take the vehicle round the bay. */
function assertStopsPricedHere(points: GeoPoint[], service: string | null | undefined): void {
  if (stopsMayGoRoundBay(points.map((p) => ({ lat: p.latitude, lng: p.longitude })), service)) {
    throw stopsPriceUnavailable();
  }
}

/** RIDE_TOO_FAR: over the longest ride TriciGo does. getErrorMessage says it in the rider's language. */
function rideTooFarError(cause: RideTooFarCause): AppError {
  return new AppError('ride_too_far', 'RIDE_TOO_FAR', 400, { max_km: RIDE_CONFIG.MAX_DISTANCE_M / 1000, cause });
}

type RideEnds = { pickup: GeoPoint; dropoff: GeoPoint };

/** Both ends of a ride, or null: a ride read without its coordinates has 0,0 there (_ride-coordinates). */
function usableEnds(ends: RideEnds | undefined): RideEnds | null {
  const pickup = usablePosition(ends?.pickup?.latitude, ends?.pickup?.longitude);
  const dropoff = usablePosition(ends?.dropoff?.latitude, ends?.dropoff?.longitude);
  return pickup && dropoff ? { pickup, dropoff } : null;
}

/** Throws RIDE_TOO_FAR when `stop`, after `stops`, makes the ride longer than the longest one TriciGo does. */
function assertStopFits(ends: RideEnds | null, stops: GeoPoint[], stop: GeoPoint) {
  if (ends && rideTooFarCause([ends.pickup, ...stops, stop, ends.dropoff])) throw rideTooFarError('stops');
}

/** The ends to measure a stop with before saving it: the screen's, or the server's when those are missing. */
async function endsToMeasure(rideId: string, ends: RideEnds): Promise<RideEnds> {
  const known = usableEnds(ends);
  if (known) return known;
  const { data, error } = await getSupabaseClient()
    .from('rides')
    .select('pickup_lat, pickup_lng, dropoff_lat, dropoff_lng')
    .eq('id', rideId)
    .maybeSingle();
  if (error) throw error;
  const read = usableEnds(data ? {
    pickup: { latitude: data.pickup_lat, longitude: data.pickup_lng },
    dropoff: { latitude: data.dropoff_lat, longitude: data.dropoff_lng },
  } : undefined);
  if (!read) throw new AppError('ride_without_coordinates', 'RIDE_WITHOUT_COORDINATES', 409);
  return read;
}

const addingStop = new Map<string, Promise<unknown>>();

/** One stop of a ride at a time: two confirmed together were each measured without the other. */
function afterOtherStops<T>(rideId: string, add: () => Promise<T>): Promise<T> {
  const turn = (addingStop.get(rideId) ?? Promise.resolve()).then(add);
  const settled = turn.then(() => undefined, () => undefined);
  addingStop.set(rideId, settled);
  void settled.then(() => {
    if (addingStop.get(rideId) === settled) addingStop.delete(rideId);
  });
  return turn;
}

/** respondDriverArrival: the saved answer, or `legacy` when the server has no request UUIDs. */
export type RiderArrivalResponse = { legacy: true } | ({ legacy: false } & ArrivalAnswerResult);

/** Why the server refuses a promo code: every reason of validate_promo_code (00684) that is about the code. */
const PROMO_REFUSALS: ReadonlySet<string> = new Set(['invalid', 'expired', 'max_uses', 'already_used', 'phone_required', 'first_ride_only']);

export const rideService = {
  /**
   * Get fare estimate using local calculation (no RPC needed).
   * Fetches service_type_configs and computes fare with Haversine distance.
   */
  async getLocalFareEstimate(params: {
    service_type: ServiceTypeSlug;
    pickup_lat: number;
    pickup_lng: number;
    dropoff_lat: number;
    dropoff_lng: number;
    waypoints?: { lat: number; lng: number }[];
    /**
     * Quote for this rider instead of the signed-in user (support re-quoting a rider's ride):
     * a pricing experiment uses the rider's variant, and the quote is not counted as an
     * experiment ride.
     */
    for_user_id?: string;
    /** IANA zone for the time band. Default: Cuba's official clock (cubaTimeZone). */
    time_zone?: string;
    /** A ride for later (TG-90): priced with the time band of this instant, not of now. */
    scheduled_at?: string;
  }): Promise<FareEstimate> {
    // Moto Deportiva: the moto fare for the same trip plus a configurable offset
    // (−200 CUP), floored at its own minimum. Both reads are best-effort: with the
    // migration not applied, fall back to the default offset and no minimum.
    if (params.service_type === 'moto_deportiva') {
      const moto = await this.getLocalFareEstimate({ ...params, service_type: 'moto_standard' });
      const sb = getSupabaseClient();
      const [cfgRes, svcRes] = await Promise.all([
        sb.from('platform_config').select('value').eq('key', MOTO_DEPORTIVA_OFFSET_KEY).maybeSingle()
          .then((r) => r, () => ({ data: null })),
        sb.from('service_type_configs').select('min_fare_cup').eq('slug', 'moto_deportiva').maybeSingle()
          .then((r) => r, () => ({ data: null })),
      ]);
      const rawOffset = (cfgRes.data as { value?: unknown } | null)?.value;
      const parsedOffset = rawOffset == null ? Number.NaN : Number(rawOffset);
      const offset = Number.isFinite(parsedOffset) ? parsedOffset : MOTO_DEPORTIVA_DEFAULT_OFFSET_CUP;
      const rawMin = Number((svcRes.data as { min_fare_cup?: unknown } | null)?.min_fare_cup);
      const minFare = Number.isFinite(rawMin) ? rawMin : 0;
      const apply = (v: number) => applyMotoDeportivaOffset(v, offset, minFare);
      const fare = apply(moto.estimated_fare_cup);
      return {
        ...moto,
        service_type: 'moto_deportiva',
        estimated_fare_cup: fare,
        estimated_fare_trc: fare,
        ...(moto.fare_if_clear_cup !== undefined ? { fare_if_clear_cup: apply(moto.fare_if_clear_cup) } : {}),
        ...(moto.fare_if_rain_cup !== undefined ? { fare_if_rain_cup: apply(moto.fare_if_rain_cup) } : {}),
        fare_range_min_cup: apply(moto.fare_range_min_cup),
        fare_range_max_cup: apply(moto.fare_range_max_cup),
        fare_range_min_trc: apply(moto.fare_range_min_trc),
        fare_range_max_trc: apply(moto.fare_range_max_trc),
      };
    }

    // Validate ride distance is within reasonable bounds (50km max, stops included: TG-397).
    // TG-357: a typed code, so screens say it in the rider's language and do
    // not offer a retry that cannot change the distance (getErrorMessage maps it).
    const tooFar = rideTooFarCause([
      { latitude: params.pickup_lat, longitude: params.pickup_lng },
      ...(params.waypoints ?? []).map((w) => ({ latitude: w.lat, longitude: w.lng })),
      { latitude: params.dropoff_lat, longitude: params.dropoff_lng },
    ]);
    if (tooFar) throw rideTooFarError(tooFar);

    const supabase = getSupabaseClient();

    const pickup = { latitude: params.pickup_lat, longitude: params.pickup_lng };
    const dropoff = { latitude: params.dropoff_lat, longitude: params.dropoff_lng };

    // ─── Parallel Block: fetch all independent data at once ───
    // Shared fetches (route, surge, exchange rate) are keyed by their
    // inputs and deduped — so when the home screen fires 4 concurrent
    // getLocalFareEstimate calls (one per service_type), each shared
    // request hits the wire exactly once instead of four times.
    const waypointKeyPart = params.waypoints?.map((w) => `${w.lat.toFixed(6)},${w.lng.toFixed(6)}`).join('+') ?? '';
    const routeKey = `route:${params.pickup_lat.toFixed(6)},${params.pickup_lng.toFixed(6)}->${waypointKeyPart ? waypointKeyPart + '->' : ''}${params.dropoff_lat.toFixed(6)},${params.dropoff_lng.toFixed(6)}`;
    // Share weather only for the exact pickup sent to the server. Rounding can
    // put two points on opposite sides of a service area's boundary in one key.
    const forecastAt = params.scheduled_at ? Date.parse(params.scheduled_at) : Number.NaN;
    const isForecast = params.scheduled_at !== undefined;
    const slotStart = Number.isFinite(forecastAt) ? new Date(Math.floor(forecastAt / 10_800_000) * 10_800_000).toISOString() : 'none';
    const pickupKey = `${params.pickup_lat},${params.pickup_lng}`;
    const surgeKey = isForecast ? `weather_forecast:${slotStart}:${pickupKey}` : `weather_surge:${pickupKey}`;

    const allRoutePoints = [
      { lat: params.pickup_lat, lng: params.pickup_lng },
      ...(params.waypoints ?? []),
      { lat: params.dropoff_lat, lng: params.dropoff_lng },
    ];
    // 00633: with stops, the fare is the direct route's plus the detour
    // surcharge the server adds when the stops are inserted. The route through
    // the stops only feeds the distance and time the rider sees.
    const stops = params.waypoints ?? [];
    const hasStops = stops.length > 0;
    const directRouteKey = `route:${params.pickup_lat.toFixed(6)},${params.pickup_lng.toFixed(6)}->${params.dropoff_lat.toFixed(6)},${params.dropoff_lng.toFixed(6)}`;
    const zoneKey = `zonemin:${params.pickup_lat.toFixed(6)},${params.pickup_lng.toFixed(6)}->${params.dropoff_lat.toFixed(6)},${params.dropoff_lng.toFixed(6)}`;

    // TG-89: with the rest, so the quote does not wait for the switch after the route.
    readFlagAhead(allRoutePoints, params.service_type);
    const [configResult, rulesResult, routeResult, surgeResult, experimentResult, exchangeRate, directRouteResult, insuranceConfig, zoneMinimums, waitCap] =
      await Promise.all([
        supabase
          .from('service_type_configs')
          .select('*')
          .eq('slug', params.service_type)
          .eq('is_active', true)
          .single(),
        // 00725: a zone never lives in pricing_rules (the apps installed before it
        // would apply such a row citywide); read only the citywide rules.
        supabase
          .from('pricing_rules')
          .select('*')
          .eq('service_type', params.service_type)
          .eq('is_active', true)
          .is('zone_id', null),
        dedupe(routeKey, () =>
          allRoutePoints.length > 2
            ? fetchMultiStopRoute(allRoutePoints).catch(() => null)
            : fetchRoute(
                { lat: params.pickup_lat, lng: params.pickup_lng },
                { lat: params.dropoff_lat, lng: params.dropoff_lng },
              ).catch(() => null),
        ),
        dedupe(surgeKey, async () => {
          try {
            // A scheduled quote never substitutes current weather for an absent forecast.
            const point = { p_lat: params.pickup_lat, p_lng: params.pickup_lng };
            if (isForecast) {
              if (!Number.isFinite(forecastAt)) return { data: null, error: null };
              const forecast = await supabase.rpc('get_weather_forecast_surge', { p_at: params.scheduled_at!, ...point });
              return forecast.error?.code === 'PGRST202'
                ? await supabase.rpc('get_weather_forecast_surge', { p_at: params.scheduled_at! })
                : forecast;
            }
            const weather = await supabase.rpc('get_weather_surge_at', point);
            return weather.error?.code === 'PGRST202' ? await supabase.rpc('get_weather_surge') : weather;
          } catch { return { data: null, error: null }; }
        }),
        supabase
          .from('pricing_experiments')
          .select('*')
          .eq('status', 'active')
          .eq('service_type', params.service_type)
          .maybeSingle(),
        quoteExchangeRate(),
        hasStops
          ? dedupe(directRouteKey, () =>
              fetchRoute(
                { lat: params.pickup_lat, lng: params.pickup_lng },
                { lat: params.dropoff_lat, lng: params.dropoff_lng },
              ).catch(() => null),
            )
          : Promise.resolve(null),
        // Not critical, and it depends on nothing above: read with the rest
        // instead of one more round trip after them (TG-79).
        this.getInsuranceConfig(params.service_type).catch(() => null),
        dedupeRead(zoneKey, () =>
          fetchZoneFareMinimums(supabase, params.pickup_lat, params.pickup_lng, params.dropoff_lat, params.dropoff_lng),
        ),
        quoteWaitCap(supabase),
      ]);

    // PGRST116: no row. The service has no active price, which is not a failure that passes (TG-100).
    if (configResult.error && configResult.error.code !== 'PGRST116') throw configResult.error;
    const svcConfig = configResult.data as ServiceTypeConfig | null;
    if (!svcConfig) throw new AppError(`Service type config not found for ${params.service_type}`, 'SERVICE_NOT_PRICED', 404);
    const pricingRules = rulesResult.data;

    // Find matching time-based rule (using pure function)
    // The time band follows Cuba's official clock read on the server's time,
    // not the phone's clock or zone: phones disagree with Cuba on both since
    // 2026-11-01 (see cubaTimeZone, serverClock.ts), and the server picks the
    // band for the snapshot the same way. A scheduled ride is priced for its
    // own hour (TG-90).
    const scheduledMs = params.scheduled_at ? Date.parse(params.scheduled_at) : Number.NaN;
    const pricingAt = new Date(Number.isFinite(scheduledMs) ? scheduledMs : serverNowMs());
    const { hhmm: currentHour, day: currentDay } = pricingClock(pricingAt, params.time_zone ?? cubaTimeZone(pricingAt));

    let baseFare = svcConfig.base_fare_cup;
    let perKmRate = svcConfig.per_km_rate_cup;
    let perMinRate = svcConfig.per_minute_rate_cup;
    let minFare = svcConfig.min_fare_cup;
    let ruleId = svcConfig.id;
    let pricingBand: FareEstimate['pricing_band'];
    let waitRate = svcConfig.per_wait_minute_rate_cup;

    if (pricingRules && pricingRules.length > 0) {
      const orderedRules = orderPricingRules(pricingRules as PricingRule[]);
      const matchingRule = matchPricingRule(orderedRules, currentHour, currentDay);
      // The band of the wait is its own: the first one with a wait rate (_wait_charge_for).
      waitRate = matchPricingRule(orderedRules.filter((r) => r.per_wait_minute_rate_cup != null), currentHour, currentDay)
        ?.per_wait_minute_rate_cup ?? waitRate;

      if (matchingRule) {
        baseFare = matchingRule.base_fare_cup;
        perKmRate = matchingRule.per_km_rate_cup;
        perMinRate = matchingRule.per_minute_rate_cup;
        minFare = matchingRule.min_fare_cup;
        ruleId = matchingRule.id;
        if (matchingRule.time_window_start && matchingRule.time_window_end) {
          pricingBand = { from: matchingRule.time_window_start.slice(0, 5), to: matchingRule.time_window_end.slice(0, 5) };
        }
      }
    }
    const waitTerms: FareEstimate['wait_terms'] = Number(waitRate) > 0 && waitCap !== 0
      ? { free_minutes: svcConfig.free_wait_minutes ?? WAIT_DEFAULTS.freeMinutes, per_minute_cup: Number(waitRate), max_minutes: waitCap }
      : undefined;

    // 00725: the zone minimum (the airport) works like the band's minimum fare,
    // and a pricing experiment never takes the fare under it (buildEstimate). It
    // is reported only when it is what set the fare. A delivery keeps the band's
    // minimum (the server leaves deliveries out of the zone).
    const bandMinFare = minFare;
    const zoneMin = zoneMinimums?.find((z) => z.service_type === params.service_type);
    if (zoneMin && Number(zoneMin.min_fare_cup) > minFare) {
      minFare = Number(zoneMin.min_fare_cup);
    }

    // BUG-221: separate two durations.
    //   - displayDuration → shown to the user (per-vehicle SPEED_PROFILE,
    //     e.g. triciclo 9.4 km/h ≈ 64 min for 9.9 km).
    //   - fareDuration → fed into per-minute fare component, calculated
    //     using OSRM's neutral car-equivalent time (~40 km/h ≈ 15 min for
    //     9.9 km). Without this split, slow vehicles (triciclo) would be
    //     PUNISHED by their own slowness on long trips: per_minute × 64
    //     blows up the fare. Rates per service still differ (triciclo has
    //     lower per_km/per_min than auto), so the relative ordering is
    //     preserved without time penalising the slow option.
    // TG-106: a road route shorter than the straight line through its points
    // (~0 m when the router snaps both points onto one segment) is lifted to
    // the straight line through the same points, stops included, and
    // keeps the larger duration (plausibleRoute, @tricigo/utils). The fare only
    // grows from such an answer, never shrinks. A plausible route is unchanged.
    const toGeo = (p: { lat: number; lng: number }) => ({ latitude: p.lat, longitude: p.lng });
    // TG-89: the router answers for a car. A vehicle that may not use the bay tunnel is quoted the
    // way round it, when vehicle_routes_enabled is on; otherwise this is the same route.
    const ends = [allRoutePoints[0]!, allRoutePoints[allRoutePoints.length - 1]!];
    const forVehicle = await quoteRoutes(routeResult, directRouteResult, allRoutePoints, params.service_type);
    const route = forVehicle.route ? plausibleRoute(forVehicle.route, allRoutePoints.map(toGeo)) : null;
    const directRoute = forVehicle.directRoute ? plausibleRoute(forVehicle.directRoute, ends.map(toGeo)) : null;

    let roadDistance: number;
    let displayDuration: number;
    if (route) {
      roadDistance = route.distance_m;
      displayDuration = calculateTripDuration(route.distance_m, params.service_type);
    } else {
      // TG-353: through every stop, like the route it stands in for. The fare's
      // fallback below stays the direct line (00633).
      let straightLine = 0;
      for (let i = 1; i < allRoutePoints.length; i++) {
        straightLine += haversineDistance(toGeo(allRoutePoints[i - 1]!), toGeo(allRoutePoints[i]!));
      }
      roadDistance = estimateRoadDistance(straightLine);
      // TG-107: the same speed model as with a route, so the trip in progress agrees.
      displayDuration = calculateTripDuration(roadDistance, params.service_type);
    }

    // The fare's route: the direct one when there are stops (00633).
    const fareRoute = hasStops ? directRoute : route;
    let fareDistance: number;
    let fareDuration: number;
    if (fareRoute) {
      fareDistance = fareRoute.distance_m;
      fareDuration = fareRoute.duration_s; // neutral OSRM duration
    } else {
      fareDistance = estimateRoadDistance(haversineDistance(pickup, dropoff));
      // No OSRM result; approximate neutral duration with auto profile.
      fareDuration = estimateDuration(fareDistance, 'auto_standard');
    }

    const distanceKm = fareDistance / 1000;
    const fareDurationMin = fareDuration / 60;

    // Calculate fare using pure function — uses fareDuration (neutral)
    const isCargo = params.service_type === 'triciclo_cargo';
    const fareWithMinimum = (minimumFare: number) =>
      isCargo
        ? calculateCargoFare({
            durationMin: fareDurationMin > 0 ? fareDurationMin : 60, // default 1 hour
            baseFare,
            perMinRate,
            minimumFare,
          })
        : calculateBaseFare({
            distanceKm,
            durationMin: fareDurationMin,
            baseFare,
            perKmRate,
            perMinRate,
            minimumFare,
          });
    const fareResult = fareWithMinimum(minFare);

    // ─── Weather surge (global, the only surge left) ───
    // Bad weather (rain / storm / extreme / cold front) is the sole factor that
    // can raise fares. Zone-based and demand-based surge were removed.
    let surgeMultiplier = 1.0;
    let surgeType: SurgeType = 'none';
    const forecast = isForecast && !surgeResult?.error && typeof surgeResult?.data === 'object' && surgeResult.data !== null
      ? surgeResult.data as { multiplier?: number; potential_multiplier?: number; pop?: number; condition?: string; source?: string }
      : null;
    const forecastAvailable = forecast?.source === 'forecast' && typeof forecast.pop === 'number'
      && forecast.pop >= 0 && forecast.pop <= 1;
    const surgeData = isForecast ? (forecastAvailable && forecast.pop! >= 0.5 ? forecast.multiplier : 1) : surgeResult?.data;
    if (typeof surgeData === 'number' && surgeData > 1.0) {
      surgeMultiplier = Math.min(3, surgeData);
      surgeType = 'weather';
    }

    // ─── A/B Pricing Experiment (conditional user check) ───
    let experimentMultiplier = 1.0;
    try {
      const experiment = experimentResult.data;
      if (experiment) {
        // Only fetch user if we have an active experiment
        const userId = params.for_user_id ?? (await currentCallerId(supabase));
        if (userId) {
          // Simple hash: sum of char codes mod 2
          const hash = userId.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
          const isVariantB = hash % 2 === 1;
          const variant = isVariantB ? 'b' : 'a';
          const multiplier = isVariantB ? experiment.variant_b_multiplier : experiment.variant_a_multiplier;

          // Applied to the fare below.
          if (multiplier && multiplier !== 1.0) {
            experimentMultiplier = multiplier;
          }

          // Increment rides counter (non-blocking, fire-and-forget). A quote made for someone
          // else (support) is not an experiment ride.
          if (!params.for_user_id) {
            void supabase.rpc('increment_experiment_rides', {
              p_experiment_id: experiment.id,
              p_variant: variant,
            });
          }
        }
      }
    } catch { /* experiments are optional, don't break pricing */ }

    // ─── Stops: the server's detour surcharge (00633) ───
    const stopsSurchargeCup = hasStops
      ? await previewStopsSurcharge({
          serviceType: params.service_type,
          pickup,
          dropoff,
          stops,
          surge: surgeMultiplier,
          perKmCup: svcConfig.per_km_rate_cup,
        })
      : 0;
    const stopsSurchargeTrc = cupToTrc(stopsSurchargeCup);
    const potentialSurge = forecastAvailable ? Math.min(3, Math.max(1, Number(forecast?.potential_multiplier) || 1)) : 1;
    const alternateStops = async (surge: number) => hasStops
      ? previewStopsSurcharge({ serviceType: params.service_type, pickup, dropoff, stops, surge, perKmCup: svcConfig.per_km_rate_cup })
      : 0;
    const [clearStops, rainStops] = isForecast
      ? await Promise.all([alternateStops(1), alternateStops(potentialSurge)])
      : [0, 0];

    // The quote for a fare (the passenger one, and the delivery one when a zone
    // minimum applies): surge, experiment, stops, range and insurance on top.
    // `zone` is the zone minimum of this route and service, if any.
    const buildEstimate = (
      fare: { fare: number; minFareApplied: boolean },
      floorCup: number,
      zone: ZoneFareMinimum | undefined,
    ): FareEstimate => {
      // 00725: the surge and the experiment multiply the fare together and the
      // result is rounded once, as the server's zone ceiling does
      // (tg_rides_validate_estimated_fare: ceil(minimum x surge x variant)).
      // Rounding after each one could quote a peso above that ceiling (25025 x
      // 1.1 x 1.2: 33034 against 33033), and the booking was rejected.
      let surgedFare = applySurge(fare.fare, surgeMultiplier * experimentMultiplier);
      // 00725: a pricing experiment may raise a zone fare, never take it under
      // the zone minimum. The server's floor is the bare minimum, at booking
      // (tg_rides_validate_estimated_fare) and on support's service change
      // (_ride_service_change_error): a variant under 1 would quote less, and
      // with zone_fare_floor_enforced on that quote is rejected. Support's quote
      // goes through here too (for_user_id).
      const zoneCup = zone ? Number(zone.min_fare_cup) : 0;
      const zoneLifted = surgedFare < zoneCup;
      if (zoneLifted) surgedFare = zoneCup;
      // The zone minimum set this fare: it lifted the band formula, or the
      // experiment would have taken the fare under it.
      const zoneSetFare = zone !== undefined
        && (zoneLifted || (fare.minFareApplied && zoneCup > bandMinFare));
      const totalFare = surgedFare + stopsSurchargeCup;
      const alternativeFare = (weather: number, stopCup: number) =>
        Math.max(applySurge(fare.fare, weather * experimentMultiplier), zoneCup) + stopCup;

      // ─── Exchange Rate: convert CUP → TRC ───
      const estimatedFareTrc = cupToTrc(totalFare);

      // ─── Fare Range (min-max considering traffic variance) ───
      // The stops' surcharge is fixed: it moves both ends by the same amount.
      const fareRange = calculateFareRange({
        fareCup: surgedFare,
        surgeMultiplier,
        exchangeRate: exchangeRate ?? 0,
      });

      // ─── Insurance Premium (optional) ───
      let insurancePremiumCup: number | undefined;
      let insurancePremiumTrc: number | undefined;
      let insuranceAvailable = false;
      let insuranceCoverageDesc: string | undefined;

      try {
        if (insuranceConfig) {
          insuranceAvailable = true;
          const premium = this.calculateInsurancePremium(totalFare, insuranceConfig);
          insurancePremiumCup = premium;
          insurancePremiumTrc = cupToTrc(premium);
          insuranceCoverageDesc = insuranceConfig.coverage_description_es;
        }
      } catch {
        // Insurance not available — not critical
      }

      return {
        service_type: params.service_type,
        estimated_fare_cup: totalFare,
        estimated_fare_trc: estimatedFareTrc,
        stops_surcharge_cup: stopsSurchargeCup,
        ...(isForecast ? {
          is_forecast: true,
          forecast_source: forecastAvailable ? 'forecast' as const : 'none' as const,
          forecast_pop: forecastAvailable ? forecast!.pop : undefined,
          forecast_condition: forecastAvailable ? forecast!.condition : undefined,
          ...(surgeMultiplier > 1 ? { fare_if_clear_cup: alternativeFare(1, clearStops) } : {}),
          ...(forecastAvailable && forecast!.pop! >= 0.3 && forecast!.pop! < 0.5 && potentialSurge > 1
            ? { fare_if_rain_cup: alternativeFare(potentialSurge, rainStops) } : {}),
        } : {}),
        estimated_distance_m: Math.round(roadDistance),
        // BUG-221 (final): expose PER-VEHICLE duration to the client so each
        // card shows the realistic ETA for that specific service (moto 25,
        // triciclo 64, auto 30, confort 28). The FARE component still uses
        // fareDuration (neutral 40 km/h) internally so slow vehicles aren't
        // punished — but the user-facing "min" reflects what they'll actually
        // experience in the trip.
        estimated_duration_s: displayDuration,
        surge_multiplier: surgeMultiplier,
        surge_type: surgeType,
        pricing_rule_id: ruleId,
        per_km_rate_cup: perKmRate,
        base_fare_cup: baseFare,
        per_minute_rate_cup: perMinRate,
        min_fare_applied: fare.minFareApplied || zoneLifted,
        // BUG-fare-audit-followup Cambio 3: exponer el min_fare efectivo
        // (puede venir de la pricing rule o del service default) para que
        // el client lo pase a createRide y el RPC lo use como floor.
        min_fare_cup: floorCup,
        exchange_rate_usd_cup: exchangeRate,
        fare_range_min_cup: fareRange.minFareCup + stopsSurchargeCup,
        fare_range_max_cup: fareRange.maxFareCup + stopsSurchargeCup,
        fare_range_min_trc: fareRange.minFareTrc + stopsSurchargeTrc,
        fare_range_max_trc: fareRange.maxFareTrc + stopsSurchargeTrc,
        insurance_premium_cup: insurancePremiumCup,
        insurance_premium_trc: insurancePremiumTrc,
        insurance_available: insuranceAvailable,
        insurance_coverage_desc: insuranceCoverageDesc,
        ...(zone && zoneSetFare
          ? { zone_min_fare_cup: zoneCup, pricing_zone_name: zone.zone_name }
          : {}),
        ...(forVehicle.notice ? { vehicle_route: forVehicle.notice } : {}),
        quoted_route: forVehicle.quoted,
        ...(pricingBand ? { pricing_band: pricingBand } : {}),
        ...(waitTerms ? { wait_terms: waitTerms } : {}),
      };
    };

    const estimate = buildEstimate(fareResult, minFare, zoneMin);
    // A delivery keeps its vehicle's price: when the zone minimum is what set
    // this fare, the delivery copy is the same quote with the band's minimum.
    if (estimate.zone_min_fare_cup !== undefined) {
      estimate.delivery_estimate = buildEstimate(fareWithMinimum(bandMinFare), bandMinFare, undefined);
    }
    return estimate;
  },

  /**
   * Get fare estimate via RPC (if available, falls back to local).
   */
  async getFareEstimate(params: {
    service_type: ServiceTypeSlug;
    pickup_lat: number;
    pickup_lng: number;
    dropoff_lat: number;
    dropoff_lng: number;
  }): Promise<FareEstimate> {
    // Use local calculation (RPC not deployed)
    return this.getLocalFareEstimate(params);
  },

  /**
   * Request a new ride.
   */
  async createRide(params: CreateRideParams, options?: {
    recoverResponse?: boolean;
    expectedCustomerId?: string;
    /**
     * Asked right before the first write (TG-90 B2, cross-review round 2): createRide
     * awaits GoTrue and the earlier booking before it, and the rider can change the draft
     * meanwhile (turn "Programar" on or off, change the hour). False sends nothing and
     * throws BOOKING_CHANGED; the caller has already told the rider to confirm again.
     */
    stillConfirmed?: () => boolean;
    /**
     * Told before each write, or when an earlier write is recovered, with the ride id (TG-355).
     */
    onSend?: (rideId: string) => void;
    /**
     * An earlier request of this same scheduled ride was saved, with another promotion than the one
     * sent now: the ride returned is that one, as it was confirmed the first time (TG-84).
     */
    onEarlierBookingKept?: () => void;
  }): Promise<Ride> {
    // Validate coordinates are within Cuba (skipped in demo mode for testing abroad).
    //
    // This MUST run before validate(): createRideSchema bounds the coordinates
    // to the very same box, so with the order reversed Zod always won and these
    // two branches were unreachable. What the rider got instead was a 264-char
    // dump of every failing field, which getErrorMessage then discarded — the
    // toast read "Error inesperado" and named no cause.
    const IS_DEMO = process.env.EXPO_PUBLIC_DEMO_MODE === 'true';
    if (!IS_DEMO) {
      if (!isLocationInCuba(params.pickup_latitude, params.pickup_longitude)) {
        throw new ValidationError('Pickup location is outside the service area');
      }
      if (!isLocationInCuba(params.dropoff_latitude, params.dropoff_longitude)) {
        throw new ValidationError('Dropoff location is outside the service area');
      }
    }

    let validParams: ReturnType<typeof createRideSchema.parse>;
    try {
      validParams = validate(createRideSchema, params);
    } catch (err) {
      // A package field the API does not take (cross-review TG-117, R2): the
      // forms showed "Verifica origen y destino" for it. Name the field.
      const problem = err instanceof ValidationError ? deliveryValidationProblem(err.details?.issues) : null;
      if (problem) {
        throw new AppError(
          `createRide refused the delivery details: ${problem.field ?? 'unknown field'}`,
          'DELIVERY_DETAILS_INVALID',
          400,
          { ...(err as AppError).details, ...problem },
        );
      }
      throw err;
    }

    const supabase = getSupabaseClient();

    // GoTrue confirms the rider (a revoked session stops here), and a call
    // that got no answer is "Sin conexión", not "Sesión expirada" (TG-91).
    const user = { id: await requireCallerId(supabase) };
    if (options?.expectedCustomerId && options.expectedCustomerId !== user.id) {
      throw new ForbiddenError('The rider changed while booking');
    }
    const guest = validParams.requester_rides_along === false;
    // A scheduled ride is always recoverable, under a key that includes its time
    // (TG-90 B3). The one-active-ride index (00739) lets a rider keep several pending
    // scheduled rides, and getActiveRide skips them, so a confirmation whose INSERT
    // committed but whose answer was lost booked a second ride for the same time when
    // the rider tapped again. The booking id chosen here is reused by that retry, which
    // finds the committed ride instead of creating another. Booking another time is
    // another key; the same time after the first one was booked (or canceled) gets a
    // fresh id, because a booking that finishes clears its key.
    // A scheduled delivery is recoverable too (cross-review pr1434-tg90-v6, B3): it goes through
    // create_ride_with_delivery with the booking id, and the key holds its package details.
    //
    // The key also holds the rest of the draft except its quote (cross-review round 2, B3):
    // the booking sheet refreshes its price every 60 s, and a retry with the refreshed fare
    // is still the same confirmation. Other addresses, payment or passengers are another ride.
    const scheduledKey = !guest && validParams.scheduled_at
      ? user.id + '/scheduled/' + validParams.scheduled_at + '/' + bookingDraftText(withoutQuote(validParams)) : null;
    const recoveryKey = scheduledKey ?? (guest || (options?.recoverResponse && validParams.ride_mode !== 'cargo' && !validParams.scheduled_at)
      ? user.id + '/' + (guest ? 'guest' : 'standard') : null);
    let previous = recoveryKey ? pendingBookings.get(recoveryKey) : undefined;
    const promoNow = validParams.promo_code_id ?? null;
    let recovered = previous ? await this.getRideById(previous.id, user.id) : null;
    // That ride was made, or called off, since: what is asked for now is another one.
    if (recoveryKey && recovered && ['completed', 'canceled', 'disputed'].includes(recovered.status)) {
      if (pendingBookings.get(recoveryKey) === previous) pendingBookings.delete(recoveryKey);
      previous = undefined;
      recovered = null;
    }
    const promosBefore = scheduledKey ? previous?.promosSent ?? [] : [];
    let savedBefore = !!recovered; // surely by an earlier request
    let savedBySome = false; // by this request or an earlier one: the answer to this one was lost
    // A retry of the same confirmation resumes the interrupted request with its quote and
    // stops. A draft changed since (destination, contact, payment, price) never takes the
    // earlier one's place (TG-10 review v4, B1).
    // Under a scheduled key only the quote can differ, and that is not another draft.
    const draftChanged = !!previous && !scheduledKey && bookingDraftText(previous.params) !== bookingDraftText(validParams);
    if (recoveryKey && previous && draftChanged && !recovered) {
      // Nothing of the earlier request is saved: book the new draft. If that request still
      // commits, the one-active-ride-per-slot index refuses this one (CUSTOMER_HAS_ACTIVE_RIDE).
      if (pendingBookings.get(recoveryKey) === previous) pendingBookings.delete(recoveryKey);
      previous = undefined;
    }
    // The earlier request is saved: it is finished as it was, and the rider is told (below).
    const earlierBookingKept = draftChanged && !!recovered;
    // A scheduled ride not saved yet is sent at the refreshed quote, under the same ids: if
    // the earlier request still commits, this one meets its rides_pkey and reads it back.
    const requoted = !!(scheduledKey && previous && !recovered);
    if (previous && !requoted) validParams = previous.params;
    if (requoted && recoveryKey) {
      previous = { ...previous!, params: validParams };
      pendingBookings.set(recoveryKey, previous);
    }
    const booking = recoveryKey ? previous ?? {
      id: newBookingId(),
      params: validParams,
      waypointIds: (validParams.waypoints ?? []).map(() => newBookingId()),
    } : undefined;
    // Every ride goes with an id, so a refused request can tell whether that ride is saved (TG-499).
    const bookingId = booking?.id ?? newBookingId();

    // 00633: a quote with stops includes the detour surcharge the server adds
    // when the stops are inserted below. The ride is created without it, so
    // the surcharge is charged once and the total is the price the rider saw.
    const stopsSurchargeCup = validParams.waypoints && validParams.waypoints.length > 0
      ? (validParams.stops_surcharge_cup ?? 0)
      : 0;
    const quotedFareCup = validParams.estimated_fare_cup;
    const rideFareCup = quotedFareCup != null ? Math.max(quotedFareCup - stopsSurchargeCup, 0) : undefined;
    const estimatedFareTrc = rideFareCup ? cupToTrc(rideFareCup) : 0;

    // Validate a new corporate booking against the whole price, stops included.
    // A recovered ride already passed the corporate check on the server.
    let paymentMethod = validParams.payment_method;
    if (!recovered && validParams.corporate_account_id) {
      const validation = await corporateService.validateCorporateRide(
        validParams.corporate_account_id,
        user.id,
        quotedFareCup ? cupToTrc(quotedFareCup) : 0,
        validParams.service_type,
        validParams.ride_mode ?? 'passenger',
        validParams.scheduled_at,
      );
      if (!validation.valid) {
        throw corporatePreCheckRejection(validation.reason);
      }
      paymentMethod = 'corporate';
    }

    // 00578: the two note columns may not exist yet in an environment where
    // the migration has not been applied (MCP guard — see CLAUDE.md). The
    // insert is retried WITHOUT them on the precise PostgREST error for
    // those columns; any other missing column still fails loudly.
    const rideRow: Record<string, unknown> = {
        id: bookingId,
        ...(guest && guestRideFields({ name: validParams.passenger_name!, phone: validParams.passenger_phone! })),
        customer_id: user.id,
        service_type: validParams.service_type,
        payment_method: paymentMethod,
        pickup_location: `POINT(${validParams.pickup_longitude} ${validParams.pickup_latitude})`,
        pickup_address: validParams.pickup_address,
        dropoff_location: `POINT(${validParams.dropoff_longitude} ${validParams.dropoff_latitude})`,
        dropoff_address: validParams.dropoff_address,
        estimated_fare_cup: rideFareCup ?? 0,
        estimated_fare_trc: estimatedFareTrc,
        estimated_distance_m: validParams.estimated_distance_m ?? 0,
        estimated_duration_s: validParams.estimated_duration_s ?? 0,
        // BUG-fare-audit L2: surge snapshoteado al crear el ride en vez
        // del fetch live que hacía `complete_ride_and_pay`. Si el rider
        // confirma con surge 1.2× y la zona sale de surge mid-viaje, el
        // final cobra el 1.2× que se prometió, no el 1.0× live.
        surge_multiplier: validParams.surge_multiplier ?? 1,
        scheduled_at: validParams.scheduled_at ?? null,
        is_scheduled: !!validParams.scheduled_at,
        promo_code_id: validParams.promo_code_id ?? null,
        discount_amount_cup: validParams.discount_amount_cup ?? 0,
        corporate_account_id: validParams.corporate_account_id ?? null,
        insurance_selected: validParams.insurance_selected ?? false,
        insurance_premium_cup: validParams.insurance_premium_cup ?? 0,
        rider_preferences: validParams.rider_preferences ?? null,
        ride_mode: validParams.ride_mode ?? 'passenger',
        wallet_ratio: validParams.wallet_ratio ?? 0,
        // Shared-ride opt-in + declared seats. The discount itself is
        // computed server-side by the rides_validate_promo_discount
        // trigger (00347) — never trusted from the client.
        shared_ride: validParams.share_ride ?? false,
        shared_ride_seats_occupied: validParams.share_ride ? (validParams.declared_passengers ?? 1) : null,
        // TG-478: how many people the driver picks up. It was never sent, so every ride
        // said 1. A shared ride asks for the same number as the seats the rider takes.
        ...(validParams.ride_mode !== 'cargo' && {
          passenger_count: (validParams.share_ride ? validParams.declared_passengers : validParams.passenger_count) ?? 1,
        }),
        pickup_notes: trimNotes(validParams.pickup_notes),
        dropoff_notes: trimNotes(validParams.dropoff_notes),
        status: 'searching' as RideStatus,
    };
    // A delivery and its package details are created in one call (00733,
    // TG-117). Written as two requests, a lost answer to the first one (bad
    // network, the app closed) left a delivery with no delivery_details row,
    // and dispatch_ride never offers one (00512): the ride searched forever
    // with no offer and the rider could not book anything else. The function
    // runs the inserts as the rider, in one transaction: all rows or none.
    //
    // The stops go in the same call, before the details: inserting a stop adds
    // its surcharge to the fare, and inserting the details dispatches the
    // delivery. Sent afterwards, the offer went out without the stops and at
    // the fare before their surcharge (cross-review TG-117, R1).
    const deliveryParams = validParams.ride_mode === 'cargo' && validParams.delivery_details
      ? cargoDeliveryParams(validParams.delivery_details)
      : null;
    const waypointRows = (validParams.waypoints ?? []).map((wp) => ({
      sort_order: wp.sort_order,
      location: `POINT(${wp.longitude} ${wp.latitude})`,
      address: wp.address,
    }));
    // A draft changed while an earlier await was pending sends nothing. Asked right before every
    // write: the first one, and each one that follows a request that saved nothing (a missing
    // RPC, a missing notes column), because the rider can edit the draft while it is answered
    // (cross-review pr1434-tg90-v6, B2).
    const confirmBeforeWrite = () => {
      if (options?.stillConfirmed && !options.stillConfirmed()) {
        if (recoveryKey && booking && pendingBookings.get(recoveryKey) === booking) pendingBookings.delete(recoveryKey);
        throw new AppError('booking_changed', 'BOOKING_CHANGED', 409);
      }
      options?.onSend?.(bookingId);
    };
    // A ride that is already saved is followed, whatever changed meanwhile: forgetting it here booked
    // it a second time on the next tap.
    if (!recovered) confirmBeforeWrite();
    else if (!draftChanged) options?.onSend?.(bookingId);
    let data: unknown = recovered;
    let error: PostgrestLikeError | null = null;
    let deliverySaved = false;
    let insertedAtomically = false;
    if (recovered && deliveryParams) {
      // The earlier request of this confirmation is saved. Through create_ride_with_delivery it
      // has its details and stops; through the two-request fallback the details may be missing.
      if (previous?.atomic) {
        insertedAtomically = true;
        deliverySaved = true;
      } else {
        deliverySaved = !!(await deliveryService.getDeliveryDetails((recovered as Ride).id).catch(() => null));
      }
    }
    if (!recovered) {
      if (recoveryKey && booking) {
        const pending = pendingBookings.get(recoveryKey);
        if (pending && pending !== booking) throw new NetworkError();
        pendingBookings.set(recoveryKey, booking);
        booking.promosSent = [...(booking.promosSent ?? []), promoNow];
      }
      const stopsWithIds = waypointRows.map((wp, index) => ({
        ...(booking && { id: booking.waypointIds[index] }),
        ...wp,
      }));
      if (deliveryParams) {
        const res = await supabase.rpc('create_ride_with_delivery', {
          p_ride: rideRow,
          p_delivery: deliveryDetailsRow(deliveryParams),
          ...(stopsWithIds.length > 0 && { p_waypoints: stopsWithIds }),
        });
        if (res.error && isMissingRpc(res.error)) {
          // 00733 not applied yet: fall back to the two requests below.
          logger.warn('create_ride_with_delivery_missing', { error: res.error.message });
        } else {
          insertedAtomically = true;
          if (booking) booking.atomic = true;
          error = res.error;
          data = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data;
          deliverySaved = !res.error;
          if (!error && !data) {
            throw new Error('createRide failed: create_ride_with_delivery returned no ride');
          }
        }
      }
      // A ride with stops is created with them in one call (00773, TG-10 cross-review B1).
      // Written as two requests, a lost answer to the first one left the ride searching
      // without its stops and at the fare without their surcharge, and only this process's
      // memory (pendingBookings) could finish it: a restarted app followed the half booking.
      // The stops keep the ids of the booking, so a retry after a lost answer finds them.
      // A delivery is never created here: create_ride_with_delivery (00733) or its fallback.
      if (!insertedAtomically && waypointRows.length > 0 && validParams.ride_mode !== 'cargo') {
        confirmBeforeWrite();
        const res = await supabase.rpc('create_ride_with_stops', {
          p_ride: rideRow,
          p_waypoints: stopsWithIds,
        });
        if (res.error && isMissingRpc(res.error)) {
          // 00773 not applied yet: fall back to the two requests below.
          logger.warn('create_ride_with_stops_missing', { error: res.error.message });
        } else {
          insertedAtomically = true;
          error = res.error;
          data = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data;
          if (!error && !data) {
            throw new Error('createRide failed: create_ride_with_stops returned no ride');
          }
        }
      }
      if (!insertedAtomically) {
        const columns = guest ? RIDE_COLUMNS_WITH_GUEST : RIDE_COLUMNS;
        const insertRideRow = (row: Record<string, unknown>, projection = columns) =>
          supabase.from('rides').insert(row).select(projection).single();
        // After a missing RPC above nothing was saved, and the draft may have changed meanwhile.
        confirmBeforeWrite();
        ({ data, error } = await insertRideRow(rideRow));
        if (error && isMissingNotesColumn(error)) {
          console.warn('[rideService] rides.pickup_notes/dropoff_notes missing (00578 not applied) — retrying without notes');
          confirmBeforeWrite();
          const { pickup_notes: _pn, dropoff_notes: _dn, ...withoutNotes } = rideRow;
          ({ data, error } = await insertRideRow(withoutNotes, columns.replace('pickup_notes, ', '').replace('dropoff_notes, ', '')));
        }
      }
      if (error) {
        // One call can reach the server more than once: Android sends it again when the connection drops
        // (TG-499). The first copy books the ride and the next ones are refused because of it: its id,
        // the active ride, too many requests in a row. So a refusal asks for that id before it is an error.
        const unanswered = isPostgrestTransportError(error);
        const taken = error.code === '23505' || error.message === 'customer_has_active_ride';
        const existing = (unanswered ? recoveryKey : taken || error.code === 'P0001')
          ? await this.getRideById(bookingId, user.id).catch(() => undefined) : null;
        if (existing) {
          // Meeting its own id: an earlier request got there first. With any other answer it can be this one.
          if (error.code === '23505') savedBefore = true;
          else savedBySome = true;
          data = existing;
          error = null;
          // Saved by create_ride_with_delivery: the details and stops are in the same transaction.
          if (deliveryParams && insertedAtomically) deliverySaved = true;
        } else if (!unanswered) {
          // Nobody could say whether it is saved: its id stays for the next try. Without it, a scheduled
          // ride refused for too many requests in a row was booked twice (review of #2168, R1).
          const unknown = existing === undefined && (taken || error.message === 'ride_rate_limited');
          if (unknown || (taken && error.message.includes('"rides_pkey"'))) throw new NetworkError();
          if (recoveryKey && pendingBookings.get(recoveryKey) === booking) pendingBookings.delete(recoveryKey);
        }
      }
    }
    if (error) {
      if (guest && (missingGuestColumn(error) || error.message.includes('guest_rides_disabled'))) {
        throw new AppError('Guest ride booking is unavailable', 'GUEST_RIDES_DISABLED', 400);
      }
      // TG-247: a city that exists but is not active (00157/00238) raises
      // P0001 "city_not_active". It is not a point outside Cuba nor a network
      // error: the screens say it plainly, in the rider's language.
      if (error.code === 'P0001' && error.message === 'city_not_active') {
        throw new AppError('city_not_active', 'CITY_NOT_ACTIVE', 400);
      }
      if (error.code === '23505' && error.message.includes('"rides_one_active_per_customer_slot"')) {
        throw new AppError('customer_has_active_ride', 'CUSTOMER_HAS_ACTIVE_RIDE', 409);
      }
      // Too many requests in a row (00368): getErrorMessage says it from the status.
      if (error.message === 'ride_rate_limited') {
        throw new AppError('ride_rate_limited', 'RIDE_RATE_LIMITED', 429);
      }
      // The server refused the package details (00733): nothing was created.
      // It does not say which field, so the screens ask to check the package
      // and the recipient, in the rider's language. A retryable failure
      // (deadlock, lock, timeout) comes back unwrapped.
      if (error.details === 'delivery_details_invalid') {
        throw new AppError(
          error.message || 'delivery_details_invalid',
          'DELIVERY_DETAILS_INVALID',
          400,
          { field: null, max: null, hint: error.hint ?? null },
        );
      }
      // A company that will not pay this ride (00625): the server's message is
      // already a sentence for the rider.
      const corporateRejection = corporateServerRejection(error);
      if (corporateRejection) throw corporateRejection;
      // An estimate above what the tariff could produce (00631): the server's
      // message is a sentence for the rider; the HINT carries the numbers.
      // A ride without a price, or a sixth pending scheduled ride (00655): same.
      // A ride scheduled too soon or too far ahead (00739): same.
      // A fare under the zone minimum (00725, only with the floor switch on): same.
      // A service turned off between the quote and the request (00816): same.
      // A ride the booking functions could not read back (00805; nothing was created): same.
      if (
        (error.details === 'fare_above_ceiling'
          || error.details === 'fare_required'
          || error.details === 'scheduled_limit'
          || error.details === 'schedule_too_soon'
          || error.details === 'schedule_too_far'
          || error.details === 'moto_deportiva_unavailable'
          || error.details === 'zone_fare_minimum'
          || error.details === 'service_type_inactive'
          || error.details === 'ride_not_readable')
        && error.message
      ) {
        throw new AppError(error.message, error.details.toUpperCase(), 400);
      }
      // PostgrestError from Supabase is a plain object, not an Error
      // instance. If we throw it raw, callers that do `String(err)` or
      // `err instanceof Error` get "[object Object]" / `false`. Wrap
      // the most informative field in a real Error so the booking-page
      // toast (apps/web/src/app/book/page.tsx) can render `err.message`.
      // TG-91: no internet is "Sin conexión", not a raw English message.
      if (isPostgrestTransportError(error)) throw new NetworkError();
      const detail = error.message || error.details || error.hint || error.code || 'unknown error';
      throw new Error(`createRide failed: ${detail}`);
    }

    // P-CRIT-1/P-HIGH-4 (migration 00320): el trigger BEFORE INSERT en
    // `rides` (`tg_rides_validate_promo_discount`) hace el dedupe per-user
    // + el claim atómico del slot, así que el row de `promotion_uses` ya
    // existe cuando el trigger ACEPTA la promo. Este insert queda solo
    // como red de seguridad pre-migración y choca con el UNIQUE (23505),
    // que se ignora.
    //
    // CRÍTICO — gatear por la promo que quedó EN EL RIDE, no por la que
    // mandó el cliente. Cuando el trigger RECHAZA la promo (max_uses
    // agotado, valid_until vencido, first_ride_only, o el admin la
    // desactivó entre validar y confirmar) devuelve la fila con
    // `promo_code_id = NULL` y borra su propio `promotion_uses`. Insertar
    // igual acá creaba un canje FANTASMA: el usuario quedaba marcado como
    // que ya usó el código, SIN haber recibido descuento, y sin forma de
    // recuperarlo (`tg_rides_rollback_promo_on_cancel` sale temprano
    // cuando `promo_code_id IS NULL`, así que ni cancelando se libera).
    // Verificado en prod con RLS real (rol `authenticated`, txn rolleada):
    // ride.promo_code_id=null + promotion_uses=1 fila + current_uses=0.
    const persistedPromoId = (data as Ride | null)?.promo_code_id ?? null;
    if (persistedPromoId) {
      const { error: puErr } = await supabase.from('promotion_uses').insert({
        promotion_id: persistedPromoId,
        user_id: user.id,
        ride_id: (data as Ride).id,
      });
      if (puErr && puErr.code !== '23505') {
        // Real error, not the expected post-migration UNIQUE conflict.
        logger.warn('promo_use_insert_unexpected_error', {
          rideId: (data as Ride).id,
          error: puErr.message,
        });
      }
    } else if (validParams.promo_code_id) {
      // El servidor descartó la promo. No se cobra el canje; solo se deja
      // traza para poder diagnosticar por qué el rider no vio su descuento.
      logger.warn('promo_rejected_by_server', {
        rideId: (data as Ride | null)?.id,
        promoCodeId: validParams.promo_code_id,
      });
    }

    // Insert waypoints if provided
    const { passenger_name: _guestName, passenger_phone: _guestPhone, ...rideData } = data as Ride & {
      passenger_name?: string;
      passenger_phone?: string;
    };

    // BUG-fare-audit B1: persistir el breakdown del estimate como snapshot
    // canónico. `complete_ride_and_pay` lo lee al cobrar (via
    // `ride_pricing_snapshots` WHERE snapshot_type='estimate') para que el
    // final use exactamente los rates que el rider vio (incluye surge,
    // pricing_rule_id y per_km/per_min). Evita que cambios futuros de
    // pricing_rules o platform_config retroactive a este ride. Best-effort:
    // si falla, el RPC cae al fallback service_type_configs.
    const hasEstimateBreakdown =
      validParams.base_fare_cup != null &&
      validParams.per_km_rate_cup != null &&
      validParams.per_minute_rate_cup != null;
    if (hasEstimateBreakdown) {
      try {
        const subtotalEstimate = rideFareCup ?? 0;
        const surgeMult = validParams.surge_multiplier ?? 1;

        // BUG-fare-audit-followup Cambio 2: leer commission_rate del
        // platform_config en lugar de hardcodear 0.15. Si el default
        // cambia entre el pedido y el completion, el snapshot ahora
        // captura el valor real del momento — la migración 00283 lo lee
        // en `complete_ride_and_pay`. Best-effort: si falla, queda 0.15.
        let commissionRate = 0.15;
        try {
          const { data: cfg } = await supabase
            .from('platform_config')
            .select('value')
            .eq('key', 'commission_rate')
            .maybeSingle();
          const raw = cfg?.value;
          const parsed = raw != null ? parseFloat(String(raw).replace(/"/g, '')) : NaN;
          if (!isNaN(parsed) && parsed > 0 && parsed < 1) commissionRate = parsed;
        } catch { /* best-effort: queda 0.15 */ }

        // BUG-fare-audit-followup Cambio 4: snapshotear la commission_rate
        // del corporate account (si aplica). Acompañada del default
        // platform en `default_commission_rate_snapshot` para que la
        // lógica del 00236 (corporate override) sea estable ante cambios
        // mid-trip. Si el ride no es corporate, queda null.
        let corporateCommissionRate: number | null = null;
        if (validParams.corporate_account_id) {
          try {
            const { data: corp } = await supabase
              .from('corporate_accounts')
              .select('commission_percent')
              .eq('id', validParams.corporate_account_id)
              .maybeSingle();
            const pct = (corp as { commission_percent?: number | string } | null)?.commission_percent;
            if (pct != null) {
              const parsed = typeof pct === 'string' ? parseFloat(pct) : pct;
              if (!isNaN(parsed) && parsed > 0 && parsed < 100) {
                corporateCommissionRate = parsed / 100;
              }
            }
          } catch { /* best-effort: queda null, RPC lee live */ }
        }

        const commissionAmount = Math.round(subtotalEstimate * commissionRate);
        // BUG-fare-audit-followup Cambio 3+4: agregar min_fare,
        // corporate_commission_rate, default_commission_rate_snapshot al
        // INSERT. Estas columnas las agrega la migración 00283; si todavía
        // no se aplicó en prod, el INSERT falla con "columna desconocida"
        // y el catch externo deja todo en best-effort (sin romper el ride).
        await supabase.from('ride_pricing_snapshots').insert({
          id: bookingId,
          ride_id: rideData.id,
          snapshot_type: 'estimate',
          base_fare: validParams.base_fare_cup,
          per_km_rate: validParams.per_km_rate_cup,
          per_minute_rate: validParams.per_minute_rate_cup,
          min_fare: validParams.min_fare_cup ?? null,
          distance_m: validParams.estimated_distance_m ?? 0,
          duration_s: validParams.estimated_duration_s ?? 0,
          surge_multiplier: surgeMult,
          subtotal: subtotalEstimate,
          commission_rate: commissionRate,
          commission_amount: commissionAmount,
          total: subtotalEstimate,
          pricing_rule_id: validParams.pricing_rule_id || null,
          exchange_rate_usd_cup: rideData.exchange_rate_usd_cup ?? null,
          corporate_commission_rate: corporateCommissionRate,
          default_commission_rate_snapshot: commissionRate,
        });
      } catch (snapErr) {
        // Best-effort: snapshot failure does not block the ride. The RPC
        // will fall back to service_type_configs / live commission rates
        // at completion (mismo comportamiento que pre-PR #147).
        logger.warn('estimate_snapshot_insert_failed', {
          rideId: rideData.id,
          error: (snapErr as Error).message,
        });
      }
    }

    // The stops already went in with the ride (create_ride_with_delivery or
    // create_ride_with_stops), and a ride recovered after a lost answer to one of
    // those calls has them too: the call is one transaction.
    let bookedRide = rideData;
    if (waypointRows.length > 0 && !insertedAtomically) {
      const { error: waypointError } = await supabase.from('ride_waypoints').insert(
        waypointRows.map((wp, index) => ({
          ride_id: rideData.id,
          ...(booking && { id: booking.waypointIds[index] }),
          ...wp,
        })),
      );
      if (booking) {
        if (waypointError) {
          // The primary keys prevent duplicates. A replay can be rejected by the
          // waypoint guard before the PK check, so confirm every original stop.
          const saved = await this.getRideWaypoints(rideData.id).catch(() => null);
          if (!saved || !booking.waypointIds.every((id) => saved.some((stop) => stop.id === id))) {
            if (!saved || isPostgrestTransportError(waypointError)) throw new NetworkError();
            throw waypointError;
          }
        }
        // The waypoint trigger computes the surcharge in the same transaction.
        const priced = await this.getRideById(rideData.id, user.id);
        if (!priced) throw new NetworkError();
        bookedRide = priced;
      }
    }

    // Create delivery details if cargo ride.
    //
    // This used to swallow the failure with a logger.error and carry on, which
    // produced the worst possible outcome: a live cargo ride with no
    // delivery_details row. That ride can be dispatched and accepted, and then
    // NEVER completed — tg_rides_require_delivery_proof (00438) blocks the
    // transition to 'completed' because there is no row to hold the OTP and the
    // delivery photo. Only an admin can unstick it, and the driver discovers
    // this at the customer's door.
    //
    // So: atomic or cancelled. Since 00733 the details normally went in with
    // the ride above (deliverySaved). This is the path for a database without
    // that function: the details go in a second request, and if that fails the
    // ride is cancelled. A lost answer to the first request still leaves a
    // delivery without details on this path; only 00733 closes that.
    if (deliveryParams && !deliverySaved) {
      try {
        await deliveryService.createDeliveryDetails({ ride_id: rideData.id, ...deliveryParams });
      } catch (err) {
        logger.error('delivery_details_creation_failed', { error: (err as Error).message, rideId: rideData.id });

        // Cancel the ride we just created so it cannot be dispatched, accepted
        // and then stranded. Best-effort: if the cancel itself fails the ride
        // is still orphaned, so say so in the log and let the error surface —
        // the caller must not be told the booking succeeded.
        let canceled = true;
        try {
          await rideService.cancelRide(rideData.id, undefined, 'delivery_details_failed');
        } catch (cancelErr) {
          canceled = false;
          logger.error('delivery_details_orphan_cancel_failed', {
            error: (cancelErr as Error).message,
            rideId: rideData.id,
          });
        }

        // Typed so the booking screens can say what happened: the details were
        // not saved (nothing is left), or not even the cancel went through.
        throw new AppError(
          canceled
            ? `delivery_details_creation_failed: ${(err as Error).message}`
            : `delivery_details_creation_failed_and_ride_orphaned: ${(err as Error).message}`,
          canceled ? 'DELIVERY_DETAILS_FAILED' : 'DELIVERY_DETAILS_ORPHANED',
          canceled ? 400 : 500,
          { rideId: rideData.id },
        );
      }
    }

    logger.info('ride_created', {
      rideId: rideData.id,
      serviceType: validParams.service_type,
      userId: user.id,
    });

    // ── Match drivers (async, non-blocking) ──
    // Find best drivers and notify them via push. If no drivers found,
    // the ride stays in 'searching' status and cancel-stale-rides will
    // handle timeout after the configured window.
    this._matchDriversForRide(rideData, { ride_mode: validParams.ride_mode }).catch((err) => {
      logger.error('ride_creation_failed', { error: (err as Error).message, rideId: rideData.id });
    });

    if (recoveryKey && pendingBookings.get(recoveryKey) === booking) pendingBookings.delete(recoveryKey);
    // The earlier request was saved, and is now whole, but it is not the draft just
    // confirmed: the screens open the active ride and say so (TG-10 review v4, B1).
    if (earlierBookingKept) throw new AppError('customer_has_active_ride', 'CUSTOMER_HAS_ACTIVE_RIDE', 409);
    // When the answer was lost now too, the promotion the ride was saved with says whose it is.
    const promoKept = (data as Ride | null)?.promo_code_id ?? null;
    if (promoKept !== promoNow && promosBefore.some((promo) => promo !== promoNow)
      && (savedBefore || (savedBySome && promosBefore.includes(promoKept)))) options?.onEarlierBookingKept?.();
    return bookedRide;
  },

  /**
   * Internal: post-creation side-effects for a new ride.
   *
   * Driver matching + the wake-up push to drivers is handled SERVER-SIDE:
   * `on_ride_insert_dispatch` creates the authoritative `ride_offers`
   * (RLS-scoped) on insert, and the `notify_driver_new_offer` trigger sends
   * one `ride_offer` push per real offer. The driver app reads its incoming
   * requests from `ride_offers` (getSearchingRides + realtime), NOT from any
   * push payload — so a second client-side push (to a `findBestDrivers` set
   * that often had no matching offer) was redundant and misleading. Removed
   * (ride-flow audit #18). This now only sends the customer-facing
   * "matching started" notice for cargo/delivery requests.
   */
  async _matchDriversForRide(
    ride: Ride,
    params: { ride_mode?: string },
  ): Promise<void> {
    if (params.ride_mode !== 'cargo') return;
    try {
      await notificationService.notifyUser(
        ride.customer_id,
        'Buscando conductor para tu envío',
        'Estamos buscando un conductor para recoger tu paquete',
        { ride_id: ride.id, type: 'delivery_searching' },
      );
    } catch { /* non-blocking */ }
  },

  /**
   * Get a ride with driver details (manual join). `reassigned` is its own: this is the second read,
   * after the driver changed during the first one.
   */
  async getRideWithDriver(rideId: string, reassigned = false): Promise<RideWithDriverDetail | null> {
    const supabase = getSupabaseClient();

    // Fetch ride — pickup_lat/lng and dropoff_lat/lng columns are auto-synced
    // by a trigger from the geography columns, so we read them directly.
    const { data: ride, error: rideError } = await readRideWithGuest((columns) => supabase
      .from('rides')
      .select<string, ProjectedRide>(columns)
      .eq('id', rideId)
      .maybeSingle());
    // A link with an id that is not a uuid (22P02) names no ride: asking again would not find it.
    if (rideError?.code === '22P02') return null;
    if (rideError) throw rideError;
    if (!ride) {
      // Without a session the server shows no ride to anybody: that says nothing of this one.
      if (!(await currentCallerId(supabase))) throw new AuthError();
      return null;
    }

    const rideData = transformRideCoordinates(ride);
    const unresolved = new Set<RideDetailGroup>();
    const result: RideWithDriverDetail = {
      ...rideData,
      driver_user_id: null,
      driver_name: null,
      driver_avatar_url: null,
      driver_rating: null,
      driver_phone: null,
      driver_masked_phone: null,
      driver_total_rides: null,
      vehicle_make: null,
      vehicle_model: null,
      vehicle_color: null,
      vehicle_plate: null,
      vehicle_photo_url: null,
      vehicle_year: null,
      vehicle_type: null,
    };

    // If driver assigned, fetch details
    if (rideData.driver_id) {
      // BUG-123: dp_select_own no longer has the public "approved + online"
      // clause, so the rider can't read driver_profiles directly anymore.
      // get_assigned_driver_info() is a SECURITY DEFINER RPC that returns
      // only the safe fields (rating + ride count) and gates access to the
      // rider on an active/recent ride with this driver.
      const assigned = await settleRead<unknown[]>(() => supabase
        .rpc('get_assigned_driver_info', { p_driver_profile_id: rideData.driver_id }));
      const assignedRows = assigned.data;
      // TG-170: the reads below depend on this one. A transient failure leaves every group
      // unresolved, so their default nulls cannot erase what the rider already sees.
      if (isTransientReadFailure(assigned)) {
        for (const group of ['driver', 'profile', 'vehicle', 'contact'] as const) unresolved.add(group);
      }
      const driverProfile = (assignedRows && assignedRows[0]) as
        { user_id: string; rating_avg: number | null; total_rides_completed: number | null }
        | undefined;

      if (driverProfile) {
        result.driver_user_id = driverProfile.user_id;
        result.driver_rating = driverProfile.rating_avg;
        result.driver_total_rides = driverProfile.total_rides_completed ?? null;

        // Fetch user info for driver name/phone. RLS on public.users blocks
        // the rider from reading the driver's row, so try the direct read
        // first (works when caller IS the driver) and fall back to the
        // membership-gated RPC `get_ride_party_profiles` when it returns
        // null. Phone stays under the original RLS-aware path.
        const { data: driverUser } = await settleRead<{ full_name: string; phone: string | null; avatar_url: string | null }>(
          () => supabase
            .from('users')
            .select('full_name, phone, avatar_url')
            .eq('id', driverProfile.user_id)
            .single());

        if (driverUser) {
          result.driver_name = driverUser.full_name;
          result.driver_avatar_url = driverUser.avatar_url;
          result.driver_phone = driverUser.phone;
          result.driver_masked_phone = maskPhone(driverUser.phone);
        }

        // Repair the "Llamar al conductor" button: when the rider is the caller,
        // RLS on public.users blocks the direct read above so driver_phone stays
        // null and the call button is disabled. get_ride_contact_info is a
        // membership + active-trip-window gated SECURITY DEFINER RPC that
        // surfaces the driver's phone to the assigned rider. Best-effort +
        // tolerant (absent RPC / terminal ride → phone stays null).
        if (!result.driver_phone) {
          const contactRead = await settleRead<{ rider_phone: string | null; driver_phone: string | null }>(() => supabase
            .rpc('get_ride_contact_info', { p_ride_id: rideId })
            .maybeSingle());
          const phone = contactRead.data?.driver_phone;
          if (phone) {
            result.driver_phone = phone;
            result.driver_masked_phone = maskPhone(phone);
          } else if (isTransientReadFailure(contactRead)) {
            unresolved.add('contact');
          }
        }

        if (!driverUser) {
          // BUG-250: rider hits RLS — use the membership-gated RPC for the
          // public bits (name, avatar). It says whose they are, and it comes
          // after the phone, which does not.
          const partiesRead = await settleRead<{
            driver_id?: string | null;
            driver_name: string;
            driver_avatar_url: string | null;
            driver_rating: number;
          }>(() => supabase
            .rpc('get_ride_party_profiles', { p_ride_id: rideId })
            .maybeSingle());
          const parties = partiesRead.data;
          if (!parties && isTransientReadFailure(partiesRead)) {
            // Nobody said whose the phone is: the ride may have another driver by now.
            result.driver_phone = result.driver_masked_phone = null;
            unresolved.add('profile'); unresolved.add('contact');
          }
          if (parties && parties.driver_id !== undefined && parties.driver_id !== rideData.driver_id) {
            // Another driver took the ride between the first read and this one: the name and the
            // phone would be of one and the plate of the other. The whole card is read again, once.
            if (!reassigned) return this.getRideWithDriver(rideId, true);
            result.driver_phone = result.driver_masked_phone = null;
            unresolved.add('profile'); unresolved.add('contact');
          } else if (parties) {
            result.driver_name = parties.driver_name;
            result.driver_avatar_url = parties.driver_avatar_url;
          }
        }

        // Fetch vehicle: the one that serves this ride (00713). Before 00713
        // the row has no vehicle_id key, and the driver's active vehicle is
        // the only thing to show; with the column, a null means no vehicle.
        const hasVehicleColumn = Object.prototype.hasOwnProperty.call(ride, 'vehicle_id');
        const rideVehicleId = rideData.vehicle_id ?? null;
        if (!hasVehicleColumn || rideVehicleId) {
          const vehicleQuery = supabase
            .from('vehicles')
            .select('make, model, color, plate_number, photo_url, year');
          const vehicleRead = await settleRead<{
            make: string; model: string; color: string; plate_number: string;
            photo_url: string | null; year: number | null;
          }>(() => (rideVehicleId
            ? vehicleQuery.eq('id', rideVehicleId)
            : vehicleQuery.eq('driver_id', rideData.driver_id).eq('is_active', true)
          )
            .limit(1)
            .maybeSingle());
          const vehicle = vehicleRead.data;
          if (!vehicle && isTransientReadFailure(vehicleRead)) unresolved.add('vehicle');

          if (vehicle) {
            result.vehicle_make = vehicle.make;
            result.vehicle_model = vehicle.model;
            result.vehicle_color = vehicle.color;
            result.vehicle_plate = vehicle.plate_number;
            result.vehicle_photo_url = vehicle.photo_url ?? null;
            result.vehicle_year = vehicle.year ?? null;
          }
        }
      } else {
        // TG-112 (00759): any assigned ride can resolve its driver at any age.
        // The RPC checks customer_id and returns only user id and safe name.
        // Before 00759, 00734 still answers completed/disputed rides only.
        // No contact data is requested through this fallback.
        const finished = await fetchFinishedRideDriver(rideId);
        const finishedDriver = finished.driver;
        if (finishedDriver) {
          result.driver_user_id = finishedDriver.driverUserId;
          result.driver_name = finishedDriver.displayName;
        } else if (finished.transient) {
          // TG-170 B2 v6: the main query may legitimately be empty after 24 hours (00180), so a
          // failed fallback leaves the identity pending: the caller reads it again instead of
          // showing a ride without its driver for good.
          unresolved.add('driver'); unresolved.add('profile');
        }
      }
    }

    // Fetch waypoints
    const { data: waypoints } = await supabase
      .from('ride_waypoints')
      .select('*')
      .eq('ride_id', rideData.id)
      .order('sort_order', { ascending: true });

    if (waypoints && waypoints.length > 0) {
      result.waypoints = waypoints as Ride['waypoints'];
    }

    if (unresolved.size > 0) {
      result.detail_unresolved = (['driver', 'profile', 'vehicle', 'contact'] as const).filter((g) => unresolved.has(g));
    }
    return result;
  },

  /**
   * The rider of a ride that getRideWithRider already answered for, without asking again: the
   * chat opens with the name the trip screen has, also with no connection (TG-96). Only for the
   * account that loaded it: `viewerId` is the signed-in user, and any other account gets null.
   */
  getKnownRider(rideId: string, viewerId: string | null | undefined): KnownRider | null {
    return knownRiderFor(viewerId, rideId);
  },

  /** Empty the riders getRideWithRider remembered. The driver app calls it on sign-out. */
  forgetKnownRiders(): void {
    forgetKnownRiders();
  },

  /**
   * Get a ride with rider details (for driver display).
   * Joins user info + customer_profiles for name, avatar, and rating.
   */
  async getRideWithRider(rideId: string): Promise<RideWithRider | null> {
    const supabase = getSupabaseClient();
    // Which account this call may remember the rider for, and when it started (see rememberRider).
    const epoch = _knownRidersEpoch;
    const ticket = ++_knownRiderTicket;
    const ownerId = await currentCallerId(supabase);

    const { data: ride, error: rideError } = await readRideWithGuest((columns) => supabase
      .from('rides')
      .select<string, ProjectedRide>(columns)
      .eq('id', rideId)
      .maybeSingle());
    if (rideError) throw rideError;
    if (!ride) {
      // The server says this account does not see the ride: nothing about its rider stays, and an
      // older read of it still on the way may not put the rider back (see isNewestRiderAnswer).
      // The refusal is recorded even before this account remembers any rider.
      if (
        ownerId && epoch === _knownRidersEpoch && isNewestRiderAnswer(ownerId, rideId, ticket)
        && ownerId === _knownRidersOwner
      ) {
        _knownRiders.delete(rideId);
      }
      return null;
    }

    const rideData = transformRideCoordinates(ride);

    // BUG-250: RLS on public.users blocks the driver from SELECTing the rider's
    // row. Direct query silently returned null and the rating sheet fell back
    // to "Pasajero". Use the SECURITY DEFINER RPC `get_ride_party_profiles`
    // which gates by ride membership and returns the public profile fields.
    const { data: parties } = await supabase
      .rpc('get_ride_party_profiles', { p_ride_id: rideId })
      .maybeSingle<{
        rider_name: string;
        rider_avatar_url: string | null;
        rider_rating: number;
      }>();
    if (ownerId && parties?.rider_name) {
      rememberRider(ownerId, epoch, ticket, rideId, {
        customer_id: rideData.customer_id,
        rider_name: parties.rider_name,
        rider_avatar_url: parties.rider_avatar_url ?? null,
        rider_rating: parties.rider_rating ?? 5.0,
      });
    }
    // The profile call failed but an earlier one answered for this same account: keep that rider,
    // not "Pasajero". Another account's rider never fills in.
    const rider = parties ?? (epoch === _knownRidersEpoch ? knownRiderFor(ownerId, rideId) : null);

    // Phone for the in-ride "Llamar al pasajero" button. Best-effort + tolerant:
    // get_ride_contact_info is a membership + active-trip-window gated
    // SECURITY DEFINER RPC and may be absent until its migration lands, so any
    // failure (RPC missing, not authorized, terminal ride) simply leaves the
    // phone null → the call button renders disabled.
    let riderPhone: string | null = null;
    if (rideData.requester_rides_along !== false) {
      try {
        const { data: contact } = await supabase
          .rpc('get_ride_contact_info', { p_ride_id: rideId })
          .maybeSingle<{ rider_phone: string | null; driver_phone: string | null }>();
        riderPhone = contact?.rider_phone ?? null;
      } catch {
        /* RPC unavailable or not authorized — leave phone null (button disabled) */
      }
    }

    return {
      ...rideData,
      rider_name: rider?.rider_name ?? 'Pasajero',
      rider_avatar_url: rider?.rider_avatar_url ?? null,
      rider_rating: rider?.rider_rating ?? 5.0,
      rider_phone: riderPhone,
      rider_masked_phone: riderPhone ? maskPhone(riderPhone) : null,
    };
  },

  /**
   * Get the active ride for the current user (if any).
   */
  /**
   * BUG-244 legacy adapter: the ride-only "Sí" of servers without 00783. The apps call
   * respondDriverArrival, which falls back here only when rider_respond_driver_arrival is missing.
   */
  async riderConfirmDriverArrival(rideId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase.rpc('rider_confirm_driver_arrival', {
      p_ride_id: rideId,
    });
    if (error) throw new Error(error.message || JSON.stringify(error));
  },

  /**
   * TG-160 (00783): the booking customer answers the driver's arrival request, bound to its
   * opaque request UUID. A yes after a saved no names that refusal's UUID. Refusals from the
   * server become AppError codes ARRIVAL_<ERROR> (ARRIVAL_REQUEST_CHANGED, ARRIVAL_REFUSAL_CHANGED,
   * ARRIVAL_REQUEST_ALREADY_ANSWERED, ...). Without 00783 (no request UUID, or the RPC missing)
   * only a yes falls back to the legacy RPC; a no throws ARRIVAL_RESPONSE_UNAVAILABLE, because it
   * cannot be saved and must never be reported as saved.
   */
  async respondDriverArrival(
    rideId: string,
    answer: { requestId: string | null; confirm: boolean; reversesRejectionId?: string | null },
  ): Promise<RiderArrivalResponse> {
    const legacy = async (): Promise<RiderArrivalResponse> => {
      if (!answer.confirm) {
        throw new AppError('arrival response unavailable', 'ARRIVAL_RESPONSE_UNAVAILABLE', 503);
      }
      await this.riderConfirmDriverArrival(rideId);
      return { legacy: true };
    };
    if (!answer.requestId) return legacy();
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rider_respond_driver_arrival', {
      p_ride_id: rideId,
      p_request_id: answer.requestId,
      p_confirm: answer.confirm,
      p_reverses_rejection_id: answer.reversesRejectionId ?? null,
    });
    if (error) {
      if (isMissingRpc(error)) return legacy();
      if (isPostgrestTransportError(error)) throw new NetworkError();
      throw new AppError(error.message || 'arrival response failed', 'ARRIVAL_RESPONSE_FAILED', 400);
    }
    const result = (data ?? {}) as Record<string, unknown>;
    if (typeof result.error === 'string') {
      const { error: code, ...details } = result as { error: string } & Record<string, unknown>;
      throw new AppError(code, `ARRIVAL_${code.toUpperCase()}`, 409, details);
    }
    const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
    const requestId = text(result.request_id);
    const saved = result.answer === 'confirmed' || result.answer === 'rejected' ? result.answer : null;
    // A reply for another request, or without an answer, is not a saved answer.
    if (requestId !== answer.requestId || !saved || saved !== (answer.confirm ? 'confirmed' : 'rejected')) {
      throw new AppError('unexpected arrival response', 'ARRIVAL_RESPONSE_FAILED', 502);
    }
    const target = result.target === 'pickup' || result.target === 'destination' ? result.target : null;
    return {
      legacy: false,
      requestId,
      target,
      answer: saved,
      rejectionId: text(result.rejection_id),
      confirmedAt: text(result.confirmed_at),
      rejectedAt: text(result.rejected_at),
      rideVersion: typeof result.ride_version === 'number' ? result.ride_version : null,
    };
  },

  /**
   * BUG-246: rider responds to driver's "GPS unavailable" notification.
   * consent=true → ride continues without GPS proximity gates.
   * consent=false → ride is canceled without penalty for either party.
   */
  async riderRespondToGpsUnavailable(rideId: string, consent: boolean): Promise<{ canceled?: boolean }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rider_respond_to_gps_unavailable', {
      p_ride_id: rideId,
      p_consent: consent,
    });
    if (error) throw new Error(error.message || JSON.stringify(error));
    return data as { canceled?: boolean };
  },

  /**
   * 00697: the passenger answers "Tu chofer dice que el viaje terminó". It never charges: a
   * confirmation lets the driver's next driver_finish_ride close the ride. Refusals come back as
   * AppError codes FINISH_RESPONSE_<ERROR> (FINISH_RESPONSE_NO_REQUEST, ..._RIDE_NOT_ACTIVE, ...);
   * a deadlock with another call on the same ride (40P01) is FINISH_RESPONSE_RETRY, and any other
   * network or PostgREST failure is thrown as is.
   */
  async respondRideFinish(rideId: string, confirm: boolean): Promise<'confirmed' | 'rejected'> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rider_respond_ride_finish', {
      p_ride_id: rideId,
      p_confirm: confirm,
    });
    if (error) {
      if ((error as { code?: string }).code === '40P01') {
        throw new AppError(error.message || 'deadlock detected', 'FINISH_RESPONSE_RETRY', 409);
      }
      throw new Error(error.message || JSON.stringify(error));
    }
    const result = (data ?? {}) as { status?: 'confirmed' | 'rejected'; error?: string };
    if (typeof result.error === 'string') {
      throw new AppError(result.error, `FINISH_RESPONSE_${result.error.toUpperCase()}`, 400);
    }
    return result.status ?? (confirm ? 'confirmed' : 'rejected');
  },

  async getRideById(rideId: string, customerId?: string): Promise<RideWithRedispatch | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await readRideWithGuest((columns) => {
      const query = supabase.from('rides').select<string, ProjectedRide>(columns).eq('id', rideId);
      if (customerId) query.eq('customer_id', customerId);
      return query.maybeSingle();
    });
    if (error) throw error;
    return data ? transformRideCoordinates(data as Record<string, unknown>) : null;
  },

  /** Null when the server has nothing to say to this person; a read that did not get through throws. */
  async getRideGuestDetails(rideId: string) {
    const read = await settleRead<{ passenger_display_name: string; requester_phone: string | null }>(() => getSupabaseClient()
      .rpc('get_ride_guest_details', { p_ride_id: rideId })
      .maybeSingle());
    if (isTransientReadFailure(read)) throw read.error;
    return read.error ? null : read.data;
  },

  async getGuestPickupContact(rideId: string) {
    const details = await this.getRideGuestDetails(rideId);
    if (!details) return null;
    const { data, error } = await getSupabaseClient()
      .rpc('get_ride_contact_info', { p_ride_id: rideId })
      .maybeSingle<{ rider_phone: string | null }>();
    // A guest in the contact window always has a phone. A null contact can
    // mean the ride closed or was reassigned between the two RPCs.
    if (error || !data?.rider_phone) return null;
    return {
      name: details.passenger_display_name,
      passengerPhone: data.rider_phone,
      requesterPhone: details.requester_phone,
    };
  },

  async getActiveRides(customerId: string): Promise<Ride[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await readRideWithGuest((columns) => supabase
      .from('rides')
      .select<string, ProjectedRide>(columns)
      .eq('customer_id', customerId)
      .in('status', ['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'])
      .order('created_at', { ascending: false })
      .order('id', { ascending: true }));
    if (error) throw error;
    return (data ?? []).map((row) => transformRideCoordinates(row as Record<string, unknown>))
      .filter((ride) => isLiveActiveRide(ride, Date.now()))
      .sort((a, b) => Number(a.requester_rides_along === false) - Number(b.requester_rides_along === false));
  },

  async getActiveRideInSlot(customerId: string, guest: boolean): Promise<Ride | null> {
    const active = await this.getActiveRides(customerId);
    return active.find((ride) => (ride.requester_rides_along === false) === guest) ?? null;
  },

  async getActiveRide(userId: string): Promise<RideWithRedispatch | null> {
    const supabase = getSupabaseClient();
    // UX: `arrived_at_destination` was missing — if the driver tapped
    // "Llegué al destino" and the client reloaded during that window, the
    // client lost the ride and had to start from the home screen. The
    // transition is brief but real (driver may take ~30s to tap Finalizar
    // afterwards), and refresh/reconnect during it was a dead end.
    const activeStatuses: RideStatus[] = [
      'searching', 'accepted', 'driver_en_route',
      'arrived_at_pickup', 'in_progress', 'arrived_at_destination',
    ];

    const { data, error } = await readRideWithGuest((columns) => supabase
      .from('rides')
      .select<string, ProjectedRide>(columns)
      .eq('customer_id', userId)
      .in('status', activeStatuses)
      // TG-90: a ride booked for later is 'searching' from the moment it is
      // booked, but nobody looks for a driver until the server opens its search
      // (scheduled_notified). Before that it is not the active ride: it would
      // hold the app on "Buscando conductor" for hours and hide the ride in
      // progress. getScheduledRides returns it.
      .or('is_scheduled.is.false,scheduled_notified.is.true,status.neq.searching')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle());
    if (error) throw error;
    if (!data) return null;
    // BUG-228: transform PostGIS geometry into the GeoPoint shape the rest
    // of the app expects (pickup_location: { latitude, longitude }). Without
    // this, the raw EWKB hex string was being read as `pickup_location` and
    // `.latitude` returned undefined → markers rendered at (0,0) or random
    // garbage coords.
    const ride = data as Record<string, unknown>;
    return {
      ...(ride as unknown as Ride),
      pickup_location: {
        latitude: (ride.pickup_lat as number) ?? 0,
        longitude: (ride.pickup_lng as number) ?? 0,
      },
      dropoff_location: {
        latitude: (ride.dropoff_lat as number) ?? 0,
        longitude: (ride.dropoff_lng as number) ?? 0,
      },
    };
  },

  /**
   * Cancel a ride. Delegates everything (auth check, row lock,
   * reputation eligibility, offer supersession) to the `cancel_ride`
   * SECURITY DEFINER RPC. The `userId` parameter is retained for
   * backwards compatibility but IGNORED on the server — `canceled_by`
   * is derived from `auth.uid()`. See migrations 00121 / 00371.
   *
   * Cancelling no longer charges money: a late cancellation lowers the
   * canceller's visible star rating instead (returned as `ratingImpact`).
   */
  async cancelRide(
    rideId: string,
    _userId?: string,
    reason?: string,
    expected?: RideCancelExpectation,
  ): Promise<CancelRideResult | null> {
    const supabase = getSupabaseClient();
    // Copy all values before the first await. A polling update cannot change the confirmation.
    const args = { p_ride_id: rideId, p_reason: reason ?? null };
    let { data, error } = await supabase.rpc('cancel_ride', expected ? {
      ...args, p_expected_status: expected.status, p_expected_driver_id: expected.driver_id,
      p_expected_driver_redispatch_at: expected.driver_redispatch_at,
    } : args);
    // Only an explicit missing signature proves the server never executed the versioned call.
    // A conflict, permission failure or lost response must never retry the cancellation.
    if (expected && error && ['PGRST202', '42883'].includes(error.code ?? '')
      && /cancel_ride/.test(error.message ?? '') && /p_expected_status/.test(error.message ?? '')
      && /could not find|does not exist|schema cache/i.test(error.message ?? '')) {
      ({ data, error } = await supabase.rpc('cancel_ride', args));
    }
    if (error) throw error;
    return parseCancelRideResult(data);
  },

  /**
   * Cancel only if the consequence is still the one the rider confirmed (TG-507). An unknown result
   * must never trigger a second write. Only a server without 00871 proves that nothing ran: the
   * consequence is read again there and, if it is the same, the ride is canceled as before 00871.
   */
  async cancelRideWithImpact(
    rideId: string,
    reason: string,
    expected: RideCancelExpectation,
    impact: CancellationRatingImpact,
  ): Promise<CancelRideResult | { changedImpact: CancellationRatingImpact } | null> {
    const { data, error } = await getSupabaseClient().rpc('cancel_ride_with_impact', {
      p_ride_id: rideId,
      p_reason: reason,
      p_expected_status: expected.status,
      p_expected_driver_id: expected.driver_id,
      p_expected_driver_redispatch_at: expected.driver_redispatch_at,
      p_expected_penalized: impact.rating_penalized,
      p_expected_stars_before: impact.stars_before,
      p_expected_stars_after: impact.stars_after,
    });
    if (error && ['PGRST202', '42883'].includes(error.code ?? '') && /cancel_ride_with_impact/.test(error.message ?? '')) {
      const now = await this.previewCancellationImpact(rideId, reason, true);
      if (!now) throw error;
      const same = now.rating_penalized === impact.rating_penalized
        && (!now.rating_penalized || (now.stars_before === impact.stars_before && now.stars_after === impact.stars_after));
      if (!same) return { changedImpact: now };
      return this.cancelRide(rideId, undefined, reason, expected);
    }
    if (error) throw error;
    const changed = data?.error === 'ride_cancel_impact_changed';
    if (data?.error && !changed) return parseCancelRideResult(data);
    if ((!changed && data?.success !== true) || typeof data?.rating_penalized !== 'boolean'
      || ![data.stars_before, data.stars_after].every(value => value === null || Number.isFinite(value))) {
      throw new Error('Incomplete cancellation outcome');
    }
    if (changed) {
      const { ratingImpact } = parseCancelRideResult({ ...data, error: undefined });
      return { changedImpact: ratingImpact };
    }
    return parseCancelRideResult(data);
  },

  /**
   * What the ride says after a cancellation that ended in an error (TG-507). A lost answer does not say
   * whether the server canceled, and nobody cancels twice to find out. `refused` is the server's own no:
   * nothing was canceled. Without it and without `ride`, nobody knows.
   */
  async readAfterCancelError(
    rideId: string,
    customerId: string,
    err: unknown,
  ): Promise<{ refused: boolean; ride: RideWithRedispatch | null }> {
    const code = (err as { code?: unknown } | null)?.code;
    // postgrest-js leaves the code empty when there was no answer; class 08 is a connection lost halfway.
    const refused = !(err instanceof NetworkError) && typeof code === 'string' && code !== '' && !code.startsWith('08');
    if (refused) return { refused, ride: null };
    return { refused: false, ride: await this.getRideById(rideId, customerId).catch(() => null) };
  },

  /**
   * Cancel a ride booked for later from its detail, which says it is free (00739, TG-90). The server
   * does it only while nobody took the ride, under the ride's lock. Once a driver has it, canceling
   * can cost stars: it cancels nothing and this throws RIDE_CHANGED. Without the RPC (a server before
   * 00739) it throws SCHEDULED_CANCEL_UNAVAILABLE. There is no fallback to
   * cancel_ride: it would cancel an accepted ride on the strength of "it is free".
   */
  async cancelScheduledRide(
    rideId: string,
    reason = 'rider_canceled',
  ): Promise<{ ratingImpact: CancellationRatingImpact; driverCancellation: DriverCancellationResult | null }> {
    const client = getSupabaseClient();
    const { data, error } = await client.rpc('cancel_scheduled_ride', { p_ride_id: rideId, p_reason: reason });
    // A server without 00739: nothing was canceled and nothing can be here. Not a connection problem,
    // and never cancel_ride instead (it does not promise the cancellation is free).
    if (isMissingScheduledCancel(error)) {
      scheduledCancelProbes.set(client, Promise.resolve(false));
      throw new AppError('cancel_scheduled_ride is not deployed', 'SCHEDULED_CANCEL_UNAVAILABLE', 503);
    }
    if (error) throw error;
    return parseCancelRideResult(data);
  },

  /**
   * Whether this server can cancel a ride booked for later for free (cancel_scheduled_ride, 00739),
   * so the detail never offers a free cancel it cannot keep (TG-90 B2). Asked once per client with a
   * ride that cannot exist (the nil UUID, which gen_random_uuid never gives): the function answers
   * ride_not_found and changes nothing; a server without it answers PGRST202. null when no answer
   * could be read: nothing is kept, and the next call asks again.
   */
  canCancelScheduledForFree(): Promise<boolean | null> {
    const client = getSupabaseClient();
    const known = scheduledCancelProbes.get(client);
    if (known) return known;
    const asked = (async () => {
      try {
        const { error } = await client.rpc('cancel_scheduled_ride', { p_ride_id: NIL_RIDE_ID, p_reason: 'probe' });
        if (isMissingScheduledCancel(error)) return false;
        return error ? null : true;
      } catch {
        return null;
      }
    })();
    scheduledCancelProbes.set(client, asked);
    void asked.then((v) => { if (v === null && scheduledCancelProbes.get(client) === asked) scheduledCancelProbes.delete(client); });
    return asked;
  },

  /**
   * A driver cancels (00726, TG-64): the reason, an optional text (required for "other") and the
   * pause of offers the server starts when the cancellation counts. `expected` is the consequence
   * the sheet showed (null when it showed none): the server compares it with the verdict it would
   * apply now, by its own clock, and when they differ cancels nothing and the call throws
   * DRIVER_CANCEL_VERDICT_CHANGED. Before 00726 is deployed it falls back to cancel_ride, without the
   * text (there is no preview then either, so nothing was shown).
   */
  async driverCancelRide(
    rideId: string,
    reason: CancellationReasonCode,
    note?: string | null,
    expected?: DriverCancellationExpectation | null,
  ): Promise<CancelRideResult> {
    const supabase = getSupabaseClient();
    const text = note?.trim() ? note.trim() : null;
    let { data, error } = await supabase.rpc('driver_cancel_ride', {
      p_ride_id: rideId,
      p_reason: reason,
      p_note: text,
      p_expected_kind: expected?.kind ?? null,
      p_expected_pause_minutes: expected ? expected.pause_minutes : null,
    });
    if (error && isMissingRpc(error)) {
      ({ data, error } = await supabase.rpc('cancel_ride', { p_ride_id: rideId, p_reason: reason }));
    }
    if (error) throw error;
    return parseCancelRideResult(data);
  },

  /**
   * What cancelling now with this reason would do to the driver (00726): whether it counts and how
   * long the pause would be. Null when it cannot be known (function missing, offline, refused):
   * the sheet then shows no consequence line.
   */
  async previewDriverCancellation(
    rideId: string,
    reason: CancellationReasonCode,
  ): Promise<DriverCancellationPreview | null> {
    try {
      const { data, error } = await getSupabaseClient().rpc('preview_driver_cancellation', {
        p_ride_id: rideId,
        p_reason: reason,
      });
      if (error || !data) return null;
      const r = data as Record<string, unknown>;
      if (typeof r.error === 'string' || typeof r.kind !== 'string') return null;
      const left = r.changes_in_ms == null ? null : Number(r.changes_in_ms);
      return {
        kind: r.kind as DriverCancellationPreview['kind'],
        counted: r.counted === true,
        strike: r.strike == null ? null : Number(r.strike),
        pause_minutes: Number(r.pause_minutes ?? 0),
        pause_until: (r.pause_until as string | null | undefined) ?? null,
        grace_seconds: r.grace_seconds == null ? null : Number(r.grace_seconds),
        window_days: r.window_days == null ? null : Number(r.window_days),
        changes_at: (r.changes_at as string | null | undefined) ?? null,
        changes_in_ms: left != null && Number.isFinite(left) ? left : null,
      };
    } catch {
      return null;
    }
  },

  /**
   * Rider heartbeat for a searching ride (persistent search). The client
   * calls this every ~30s while on the "searching" screen so the server
   * knows the rider is still waiting — `cleanup_orphan_searching_rides`
   * only cancels rides whose heartbeat went stale (abandoned app).
   *
   * Fully best-effort: a missed beat is harmless (the next one retries
   * 30s later) and the RPC may be absent if migration 00269 hasn't
   * reached prod yet. All errors are swallowed.
   */
  async touchSearchingRide(rideId: string): Promise<void> {
    try {
      const supabase = getSupabaseClient();
      await supabase.rpc('touch_searching_ride', { p_ride_id: rideId });
    } catch {
      /* best-effort heartbeat — ignore */
    }
  },

  /**
   * Preview the RATING impact of cancelling now (without applying it).
   * Shows the user exactly how their visible stars would move before
   * confirming.
   *
   * Returns a grace / no-impact default ONLY when the RPC is genuinely absent
   * (migration 00371 not applied → the whole cancellation-rating system is off,
   * so "no penalty" is the truth). Any OTHER error (transient/unexpected) is
   * UNKNOWN and returns `null`, so the UI can show "couldn't compute" instead of
   * falsely reassuring the user that cancelling is free.
   */
  async previewCancellationImpact(
    rideId: string,
    reason?: string,
    requireVerdict = false,
  ): Promise<CancellationRatingImpact | null> {
    const grace: CancellationRatingImpact = {
      rating_penalized: false,
      is_grace: true,
      cancel_count_24h: 0,
      rating_value: null,
      stars_before: null,
      stars_after: null,
    };
    try {
      const supabase = getSupabaseClient();
      // p_reason lets the preview reflect the exemption for legit reasons
      // (safety/breakdown/no-show/emergency) — migration 00486. Older DBs
      // without the 2-arg overload ignore the extra key gracefully.
      const { data, error } = await supabase.rpc('preview_cancellation_rating_impact', {
        p_ride_id: rideId,
        p_reason: reason ?? null,
      });
      if (error) {
        // Only PostgREST's "RPC not in schema" signal counts as absent. A
        // generic runtime "does not exist" is deliberately NOT matched (it can
        // come from inside the RPC body — see the referral gen_random_bytes
        // incident) so it surfaces as unknown rather than a fake grace.
        const missingRpc =
          error.code === 'PGRST202' ||
          /could not find the function|not found in the schema cache/i.test(error.message ?? '');
        return missingRpc && !requireVerdict ? grace : null;
      }

      const row = (Array.isArray(data) ? data[0] : data) as
        | (Partial<CancellationRatingImpact> & { error?: string })
        | null;
      if (requireVerdict && typeof row?.rating_penalized !== 'boolean') return null;
      if (!row) return grace;
      if (row.error) return null;
      return {
        rating_penalized: row.rating_penalized ?? false,
        is_grace: row.is_grace ?? true,
        cancel_count_24h: row.cancel_count_24h ?? 0,
        rating_value: row.rating_value ?? null,
        stars_before: row.stars_before ?? null,
        stars_after: row.stars_after ?? null,
      };
    } catch {
      return null;
    }
  },

  /**
   * Get ride history for a user.
   */
  async getRideHistory(
    userId: string,
    page = 0,
    pageSize = 20,
  ): Promise<Ride[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('rides')
      .select<string, ProjectedRide>(RIDE_COLUMNS)
      .eq('customer_id', userId)
      // Disputed: a completed ride under review (see getRideHistoryFiltered).
      .in('status', ['completed', 'canceled', 'disputed'])
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);
    if (error) throw error;
    // Geography columns come back as WKB hex: hand the UI GeoPoints (R3-01).
    return (data ?? []).map((r) => transformRideCoordinates(r as Record<string, unknown>));
  },

  /**
   * Get ride history with optional filters.
   */
  async getRideHistoryFiltered(params: {
    userId: string;
    page?: number;
    pageSize?: number;
    status?: ('completed' | 'canceled' | 'disputed')[];
    serviceType?: ServiceTypeSlug;
    paymentMethod?: PaymentMethod;
    dateFrom?: string;
    dateTo?: string;
    /**
     * An answer without a list (null, an empty body) is an error instead of no rides. For a caller
     * that decides something from "no rides" (TG-84: the home's first-booking promotion).
     */
    requireList?: boolean;
  }): Promise<Ride[]> {
    const supabase = getSupabaseClient();
    const page = params.page ?? 0;
    const pageSize = params.pageSize ?? 20;
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const read = (columns: string) => {
      let query = supabase
        .from('rides')
        .select<string, ProjectedRide>(columns)
        .eq('customer_id', params.userId);

      // Status filter. A disputed ride is a completed one under review
      // (createDispute sets it, resolving the dispute sets it back): without it
      // a ride left the history as soon as the rider opened a dispute.
      const statuses = params.status ?? ['completed', 'canceled', 'disputed'];
      query = query.in('status', statuses);

      // Service type filter. A delivery is stored with the chosen vehicle's slug
      // and ride_mode 'cargo' (see isCargoRide in @tricigo/utils), so
      // "Mensajería" filters by ride_mode (plus any legacy row stored as
      // 'mensajeria'), and a vehicle filter leaves deliveries out. The
      // bicycle only carries deliveries (bicicleta_envio, ride_mode cargo;
      // 00780 refuses a passenger ride with it), so its filter keeps them (TG-286).
      if (params.serviceType === 'mensajeria') {
        query = query.or('ride_mode.eq.cargo,service_type.eq.mensajeria');
      } else if (params.serviceType === 'bicicleta_envio') {
        query = query.eq('service_type', 'bicicleta_envio');
      } else if (params.serviceType) {
        query = query.eq('service_type', params.serviceType).eq('ride_mode', 'passenger');
      }

      // Payment method filter
      if (params.paymentMethod) {
        query = query.eq('payment_method', params.paymentMethod);
      }

      // Date range filters
      if (params.dateFrom) {
        query = query.gte('created_at', params.dateFrom);
      }
      if (params.dateTo) {
        query = query.lte('created_at', params.dateTo);
      }

      // The id breaks ties between rides created at the same instant, so two
      // offset pages never disagree on their order.
      return query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to);
    };
    const { data, error } = await readRideWithGuest(read);
    if (error) throw error;
    if (params.requireList && !Array.isArray(data)) throw new Error('ride history: the answer had no list');
    // Geography columns come back as WKB hex. "¿Volver a [destino]?" hands
    // dropoff_location to the ride draft, so it must be a GeoPoint (R3-01).
    return (data ?? []).map((r) => transformRideCoordinates(r as Record<string, unknown>));
  },

  /**
   * Upcoming one-off scheduled rides for a customer, whose search has not
   * opened yet (then it is the active ride: getActiveRide). getRideHistoryFiltered CANNOT
   * return these — it restricts the query to completed/canceled/disputed — so the
   * "Programados" lists (web + móvil) need their own fetch. Additive: does not
   * touch getActiveRide or the dispatch/lock path.
   */
  async getScheduledRides(userId: string): Promise<Ride[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await readRideWithGuest((columns) => supabase
      .from('rides')
      .select<string, ProjectedRide>(columns)
      .eq('customer_id', userId)
      .eq('is_scheduled', true)
      .eq('status', 'searching')
      // No clock here: the server says whether the search opened. A phone an hour ahead (R9-04) lost
      // the next hour's rides when this compared scheduled_at with "now".
      .eq('scheduled_notified', false)
      .order('scheduled_at', { ascending: true }));
    if (error) throw error;
    return (data ?? []).map(transformRideCoordinates);
  },

  /**
   * TG332-R1-01: the promo subsidy the server credited to the caller (the driver) for a ride, in CUP
   * (1 TriciCoin = 1 CUP). complete_ride_and_pay (00481/00537, gate widened by 00560) tops the driver
   * up to the earnings of the undiscounted fare in its own ledger transaction, keyed
   * `promo_subsidy:<ride id>` and created by the driver, so lt_select shows it to them and le_select
   * shows only their own (credit) entry. The subsidy runs in a block that can fail without failing
   * the ride, so a promo on the ride proves nothing: only that posted transaction does. Returns 0
   * when none was posted; throws when it could not be read, so the caller can tell "not paid" from
   * "unknown".
   */
  async getDriverPromoSubsidy(rideId: string): Promise<number> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('ledger_transactions')
      .select('id, ledger_entries(amount)')
      .eq('idempotency_key', `promo_subsidy:${rideId}`)
      .eq('status', 'posted')
      .limit(1);
    if (error) throw error;
    const row = (data ?? [])[0] as { ledger_entries?: { amount: number }[] | null } | undefined;
    if (!row) return 0;
    return (row.ledger_entries ?? []).reduce((sum, e) => sum + Math.max(0, Number(e.amount) || 0), 0);
  },

  /**
   * TG-36: what a charged ride's row does not say about the driver's money, for driverFare: the
   * commission the server charged with its rate, and the promotion subsidy it paid. Throws when it
   * cannot be read: the caller leaves out what depends on it and asks again (useDriverFareMoney).
   */
  async getDriverFareMoney(rideId: string): Promise<DriverFareMoney> {
    const [snapshots, subsidyCup] = await Promise.all([readFareSnapshots(rideId), this.getDriverPromoSubsidy(rideId)]);
    return { ...chargedCommission(snapshots), subsidyCup };
  },

  /**
   * Get pricing snapshot for a ride.
   */
  async getPricingSnapshot(rideId: string): Promise<RidePricingSnapshot | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('ride_pricing_snapshots')
      .select('*')
      .eq('ride_id', rideId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    // An id that is not a uuid names no ride, as in getRideWithDriver.
    if (error?.code === '22P02') return null;
    if (error) throw error;
    return data as RidePricingSnapshot | null;
  },

  /**
   * TG-36: what the server recorded about a ride's price besides its row (the stops, the zone
   * minimum, the time band, the company rate), for rideFareBreakdown. Throws when it cannot be
   * read: the caller keeps showing the amounts of the row, which add up on their own, and asks
   * again (useRideFareRecord).
   */
  async getRideFareRecord(
    ride: Pick<Ride, 'id' | 'created_at'> & Partial<Pick<Ride, 'is_scheduled' | 'scheduled_at' | 'fare_raise_cup'>>,
  ): Promise<RideFareRecord> {
    const [snapshots, stops] = await Promise.all([
      readFareSnapshots(ride.id),
      getSupabaseClient().from('ride_waypoints').select('id').eq('ride_id', ride.id).limit(1),
    ]);
    if (stops.error) throw stops.error;
    return rideFareRecord({
      snapshots,
      raiseCup: ride.fare_raise_cup,
      hasStops: (stops.data ?? []).length > 0,
      bookedAt: bookedAtInCuba(ride),
    });
  },

  /**
   * Get transition history for a ride.
   */
  async getTransitions(rideId: string): Promise<RideTransition[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('ride_transitions')
      .select('*')
      .eq('ride_id', rideId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return data as RideTransition[];
  },

  /**
   * Get all rides currently offered to the authenticated driver
   * (pending offers that haven't expired). Replaces the legacy
   * `getSearchingRides` broadcast. RLS ensures drivers only see their
   * own offers (see migration 00120).
   *
   * Returns the joined `rides` rows with each offer's expires_at so
   * the UI can show remaining-time for the offer window.
   */
  async getSearchingRides(): Promise<Ride[]> {
    const supabase = getSupabaseClient();
    // The server's clock, not the phone's: a phone set an hour ahead
    // (Cuba, 2026-11-01) filtered out every open offer. See serverClock.ts.
    const nowIso = new Date(serverNowMs()).toISOString();
    const { data, error } = await supabase
      .from('ride_offers')
      .select('expires_at, rides!inner(' + RIDE_COLUMNS + ')')
      .eq('status', 'pending')
      .gt('expires_at', nowIso)
      .order('offered_at', { ascending: false });
    if (error) throw error;
    // Flatten: ride_offers → nested rides row.
    // The nested row is raw from PostgREST, so its geography columns are WKB
    // hex strings. transformRideCoordinates swaps in the auto-synced lat/lng
    // pair — without it the offer card's distance-to-pickup is always null
    // and the "AL RECOGER X KM" line silently disappears.
    type OfferRow = { expires_at: string; rides: Record<string, unknown> };
    return ((data as unknown as OfferRow[]) ?? []).map((row) => ({
      ...transformRideCoordinates(row.rides),
      offer_expires_at: row.expires_at,
    })) as Ride[];
  },

  /**
   * Subscribe to ride status changes (Postgres Changes).
   *
   * BUG-214 (mapa driver vacío + cliente sigue buscando):
   * `payload.new` from `postgres_changes` contains the raw Postgres row,
   * including `pickup_location` / `dropoff_location` as PostGIS geometry
   * (WKT/EWKB). The driver's `useRoutePolyline` (and any UI reading
   * `.pickup_location.latitude`) expects `{ latitude, longitude }`. Without
   * this transform, every realtime UPDATE clobbered the previously-fetched
   * `transformRideCoordinates`-produced shape with raw geometry — markers
   * and polyline disappeared from the driver map immediately after accept.
   *
   * We also log subscription status so we can see in the device console
   * whether the channel actually subscribed, and whether updates fire.
   * (Bug 5: cliente sigue buscando — silent subscription failure was the
   * leading hypothesis; the log will confirm or rule it out at runtime.)
   */
  /**
   * BUG-277 — Realtime DISABLED. Returns a no-op subscription.
   *
   * Forensic evidence (Supabase logs 2026-04-28 02:38–02:39):
   * driver upload gaps of 47.9s, 23.2s, 9.0s, 8.0s, 6.7s on a 810 Mbps
   * fiber WiFi 6 link with 30ms ping and 0% loss. Server logs show 0
   * 5xx and 100% success on the POSTs that arrived. The driver's
   * fetch() POSTs were not arriving at the server during the gaps.
   *
   * Root cause: OkHttp `maxRequestsPerHost = 5` (RN Android default).
   * WebSocket realtime channels (this `subscribeToRide` + the one in
   * `useDriverPosition`) hold connection slots indefinitely. With
   * heartbeat + update_driver_position + driver_profiles GET + rides
   * GET + buffer flush running in parallel, the pool saturates.
   *
   * Fix: remove the WebSocket entirely. Polling already covers ride
   * status updates via `useRideInit`'s 3-second watcher and the
   * `getActiveRide` checks. Freeing a slot per ride immediately
   * reduces concurrent request pressure on the OkHttp dispatcher.
   *
   * If realtime is ever re-enabled, restore from git history.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  subscribeToRide(_rideId: string, _onUpdate: (ride: Ride) => void) {
    return {
      unsubscribe: () => { /* no-op — realtime disabled per BUG-277 */ },
    };
  },

  /**
   * Validate a promo code for a ride.
   *
   * P-HIGH-6 (migration 00321): la tabla `promotions` ya no expone
   * SELECT a usuarios authenticated (RLS policy `promo_select`
   * eliminada). La RPC `validate_promo_code` SECURITY DEFINER hace
   * la validación + cálculo server-side y devuelve solo
   * `{ valid, promotion_id, code, type, discount_amount, error }`.
   * El client NO necesita ver `discount_percent`, `max_uses`,
   * `created_by`, etc.
   *
   * Tolerancia: si la migración 00321 no se aplicó aún (PGRST202 /
   * function does not exist), fallback al flujo legacy de query
   * directa a `promotions` — sigue funcionando porque la policy
   * vieja `promo_select` aún existe pre-migración.
   *
   * `valid: false` is a refusal of the code, for one of the reasons in PROMO_REFUSALS. Any other
   * answer (no body, another shape, a reason we do not know, no session) says nothing about the code
   * and throws, like a call that failed: the app takes the home's code out of the field when it is
   * refused (TG-84).
   */
  async validatePromoCode(params: {
    code: string;
    userId: string;
    fareAmount: number;
  }): Promise<{
    valid: boolean;
    promotion?: Promotion;
    discountAmount: number;
    error?: string;
  }> {
    const supabase = getSupabaseClient();

    const { data: rpcData, error: rpcError } = await supabase.rpc('validate_promo_code', {
      p_code: params.code.trim(),
      p_user_id: params.userId,
      p_fare_amount: params.fareAmount,
    });

    if (!rpcError) {
      const result = (rpcData ?? {}) as Record<string, unknown>;
      const { promotion_id: id, discount_amount: discount, error: reason } = result;
      if (result.valid === true && uuidSchema.safeParse(id).success && typeof discount === 'number' && Number.isFinite(discount) && discount >= 0) {
        return {
          valid: true,
          // Minimal Promotion stub — callers only need id + code + type.
          promotion: { id: id as string, code: result.code, type: result.type } as Promotion,
          discountAmount: discount,
        };
      }
      if (result.valid === false && typeof reason === 'string' && PROMO_REFUSALS.has(reason)) {
        return { valid: false, discountAmount: 0, error: reason };
      }
      throw new Error(`validate_promo_code: the code was not checked (${typeof reason === 'string' && reason.trim() ? reason : 'unexpected answer'})`);
    }

    // Tolerate missing RPC (migration 00321 not yet applied). This one: a helper it calls that is
    // missing (42883) is a failed check, not a server without the function.
    const isMissingFn =
      rpcError.code === 'PGRST202' ||
      /function (?:public\.)?validate_promo_code\b.* does not exist|could not find the function (?:public\.)?validate_promo_code\b/i.test(rpcError.message ?? '');
    if (!isMissingFn) {
      throw rpcError;
    }

    // ---- Legacy fallback (works only while pre-migration RLS allows it) ----
    const { data: promo, error } = await supabase
      .from('promotions')
      .select('*')
      .ilike('code', params.code.trim())
      .eq('is_active', true)
      .lte('valid_from', new Date().toISOString())
      .maybeSingle();
    if (error) throw error;
    if (!promo) return { valid: false, discountAmount: 0, error: 'invalid' };

    const promotion = promo as Promotion;

    if (promotion.valid_until && new Date(promotion.valid_until) < new Date()) {
      return { valid: false, discountAmount: 0, error: 'expired' };
    }
    if (promotion.max_uses !== null && promotion.current_uses >= promotion.max_uses) {
      return { valid: false, discountAmount: 0, error: 'max_uses' };
    }

    const { data: existing } = await supabase
      .from('promotion_uses')
      .select('id')
      .eq('promotion_id', promotion.id)
      .eq('user_id', params.userId)
      .maybeSingle();
    if (existing) {
      return { valid: false, discountAmount: 0, error: 'already_used' };
    }

    let discountAmount = 0;
    if (
      (promotion.type === 'percentage_discount' || promotion.type === 'bonus_credit') &&
      promotion.discount_percent
    ) {
      discountAmount = Math.min(
        Math.round(params.fareAmount * promotion.discount_percent / 100),
        params.fareAmount,
      );
    } else if (promotion.type === 'fixed_discount' && promotion.discount_fixed_cup) {
      discountAmount = Math.min(promotion.discount_fixed_cup, params.fareAmount);
    }

    return { valid: true, promotion, discountAmount };
  },

  /**
   * 00665: the promotion linked to the code the user registered with. Null only
   * when the server says there is none: an empty list (the function missing before
   * the migration, PGRST202, counts: that server applies none). Throws when it could
   * not be read, an answer with no list included, so a caller that puts another
   * promotion in its place can tell the two apart.
   */
  async readMySignupPromotion(): Promise<SignupPromotion | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_my_signup_promotion');
    if (error) {
      // This function missing, and no other one: a helper it calls that is missing is a failed read.
      if (error.code === 'PGRST202' || /could not find the function (public\.)?get_my_signup_promotion\b/i.test(error.message ?? '')) return null;
      logger.warn('get_my_signup_promotion_failed', { error: error.message });
      throw error;
    }
    if (Array.isArray(data) && data.length === 0) return null;
    const row = (Array.isArray(data) ? data[0] : null) as {
      code?: unknown;
      type: Promotion['type'];
      discount_percent: number | string | null;
      discount_fixed_cup: number | string | null;
      first_ride_only: boolean | null;
      valid_until: string | null;
      signup_code: string;
    } | null;
    if (typeof row?.code !== 'string' || !row.code.trim()) throw new Error('get_my_signup_promotion: unexpected answer');
    return {
      code: row.code,
      type: row.type,
      discountPercent: row.discount_percent == null ? null : Number(row.discount_percent),
      discountFixedCup: row.discount_fixed_cup == null ? null : Number(row.discount_fixed_cup),
      firstRideOnly: row.first_ride_only === true,
      validUntil: row.valid_until ?? null,
      signupCode: row.signup_code,
    };
  },

  /**
   * readMySignupPromotion for a screen that only shows it: never throws, and a
   * read that failed is null too. The server applies it to the next ride anyway.
   */
  async getMySignupPromotion(): Promise<SignupPromotion | null> {
    return rideService.readMySignupPromotion().catch(() => null);
  },

  /**
   * Subscribe to new ride OFFERS for the authenticated driver.
   * Replaces the legacy broadcast subscription to `rides:searching`.
   *
   * RLS filters on `ride_offers` ensure the driver only receives
   * offers targeted at them (see migration 00120). On INSERT we fetch
   * the full ride row (which the driver can now SELECT via the
   * updated r_select_driver policy). On UPDATE we notify the caller
   * so expired/superseded offers can be removed from UI, and optionally
   * fetch re-armed pending offers for onRearm.
   */
  subscribeToNewRides(
    onInsert: (ride: Ride) => void,
    onUpdate: (ride: Ride) => void,
    onRearm?: (ride: Ride) => void,
  ) {
    const supabase = getSupabaseClient();
    return supabase
      .channel('ride_offers:mine')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'ride_offers',
        },
        async (payload) => {
          const offer = payload.new as { ride_id: string; expires_at: string; status: string };
          if (offer.status !== 'pending') return;
          const { data: ride, error } = await supabase
            .from('rides')
            .select<string, ProjectedRide>(RIDE_COLUMNS)
            .eq('id', offer.ride_id)
            .maybeSingle();
          if (error || !ride) return;
          // This row is raw from PostgREST, so its geography columns are WKB
          // hex strings — exactly the case `transformRideCoordinates` exists
          // for. Without it `ride.pickup_location.latitude` is undefined and
          // the offer card's "AL RECOGER X KM" line silently disappears, with
          // the profitability indicator falling back to its default.
          //
          // getSearchingRides has always transformed; this path had not. It is
          // the FAST path — realtime paints the card first, and the 30s poll
          // cannot repair it because `addRequest` returns early for a ride
          // already in the list. So the broken card survived the whole offer
          // window, on the delivery route that serves nearly every offer.
          onInsert({
            ...transformRideCoordinates(ride as Record<string, unknown>),
            offer_expires_at: offer.expires_at,
          } as Ride);
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'ride_offers',
        },
        async (payload) => {
          const offer = payload.new as { ride_id: string; status: string; expires_at: string };
          if (offer.status === 'pending') {
            if (!onRearm) return;
            const { data: ride, error } = await supabase
              .from('rides')
              .select<string, ProjectedRide>(RIDE_COLUMNS)
              .eq('id', offer.ride_id)
              .maybeSingle();
            if (error || !ride) return;
            // The ride may have been taken while the row was read: the other driver's accept
            // supersedes this offer, and a card added after that would show a ride that is gone.
            const live = ride as { status?: string; driver_id?: string | null };
            if (live.status !== 'searching' || live.driver_id) return;
            onRearm({
              ...transformRideCoordinates(ride as Record<string, unknown>),
              offer_expires_at: offer.expires_at,
            } as Ride);
            return;
          }
          // Any offer leaving 'pending' means the ride is no longer
          // available to this driver; let the UI remove it.
          onUpdate({ id: offer.ride_id, status: offer.status === 'accepted' ? 'accepted' : 'canceled' } as unknown as Ride);
        },
      )
      .subscribe(realtimeStatusLogger('ride_offers'));
  },

  // ==================== PUBLIC / SHARE TOKEN ====================

  /**
   * Get a ride by its public share token (no auth required).
   * Returns full RideWithDriver — use getPublicRideByShareToken() for
   * unauthenticated consumers (web tracking page) to avoid leaking
   * private fields like driver phone, fare amounts, and addresses.
   * @deprecated Use getPublicRideByShareToken() for public endpoints.
   */
  async getRideByShareToken(token: string): Promise<RideWithDriver | null> {
    const supabase = getSupabaseClient();
    const { data: ride, error } = await supabase
      .from('rides')
      .select('id')
      .eq('share_token', token)
      .maybeSingle();
    if (error) throw error;
    if (!ride) return null;

    return this.getRideWithDriver(ride.id);
  },

  /** The stops of a shared ride, as they are now: one can be added, or left behind, during the trip. */
  async getSharedRideWaypoints(token: string): Promise<NonNullable<SharedRideView['waypoints']>> {
    const { data, error } = await getSupabaseClient()
      .rpc('get_ride_waypoints_by_share_token', { p_token: token });
    if (error) throw error;
    return ((data ?? []) as NonNullable<SharedRideView['waypoints']>).map((w) => ({
      id: w.id,
      sort_order: w.sort_order,
      latitude: w.latitude,
      longitude: w.longitude,
      arrived_at: w.arrived_at,
      departed_at: w.departed_at,
    }));
  },

  /**
   * Privacy-safe public lookup by share token.
   * Returns only fields safe for unauthenticated viewers:
   * - Status, coordinates (NOT addresses), timing
   * - Driver first name, avatar, rating, vehicle info
   * - NO: phone, fare, payment, promo, customer_id
   *
   * Also enforces token expiration (24h after completion).
   */
  async getPublicRideByShareToken(token: string): Promise<SharedRideView | null> {
    const supabase = getSupabaseClient();

    // BUG-118 fix: rides + driver_profiles + users + vehicles all have
    // RLS scoped to ride participants, so anonymous viewers (trusted
    // contacts opening the SMS link, web visitors not signed in) used
    // to receive empty rows from each direct table query. Now we go
    // through a single SECURITY DEFINER RPC that bundles the
    // privacy-safe fields and enforces share_token expiry inline.
    const { data, error } = await supabase
      .rpc('get_shared_ride_by_token', { p_token: token });
    if (error) throw error;
    const row = (data && data[0]) as Record<string, unknown> | undefined;
    if (!row) return null;

    const waypoints = await this.getSharedRideWaypoints(token).catch(() => []);

    const result: SharedRideView = {
      id: row.id as string,
      status: row.status as SharedRideView['status'],
      service_type: row.service_type as SharedRideView['service_type'],
      pickup_location: { latitude: (row.pickup_lat as number) ?? 0, longitude: (row.pickup_lng as number) ?? 0 },
      dropoff_location: { latitude: (row.dropoff_lat as number) ?? 0, longitude: (row.dropoff_lng as number) ?? 0 },
      pickup_address: (row.pickup_address as string | null) ?? null,
      dropoff_address: (row.dropoff_address as string | null) ?? null,
      estimated_duration_s: (row.estimated_duration_s as number) ?? 0,
      accepted_at: (row.accepted_at as string | null) ?? null,
      pickup_at: (row.pickup_at as string | null) ?? null,
      arrived_at_destination_at: (row.arrived_at_destination_at as string | null) ?? null,
      completed_at: (row.completed_at as string | null) ?? null,
      canceled_at: (row.canceled_at as string | null) ?? null,
      driver_first_name: (row.driver_first_name as string | null) ?? null,
      driver_avatar_url: (row.driver_avatar_url as string | null) ?? null,
      driver_rating: (row.driver_rating as number | null) ?? null,
      vehicle_make: (row.vehicle_make as string | null) ?? null,
      vehicle_model: (row.vehicle_model as string | null) ?? null,
      vehicle_color: (row.vehicle_color as string | null) ?? null,
      vehicle_plate: (row.vehicle_plate as string | null) ?? null,
      vehicle_photo_url: (row.vehicle_photo_url as string | null) ?? null,
      vehicle_type: (row.vehicle_type as string | null) ?? null,
      waypoints,
    };

    // Driver + vehicle fields come straight from get_shared_ride_by_token's
    // joined SELECT — no follow-up fetches needed. Saves the previous
    // N+1 round-trip pattern.

    return result;
  },

  /**
   * Bug A — poll endpoint for the public share-tracking page.
   *
   * Returns the LIVE slice of a shared ride: status + the latest driver
   * GPS sample. The static info (driver name, vehicle, route endpoints,
   * addresses) is fetched once via getPublicRideByShareToken(); this is
   * the small payload the page polls every few seconds.
   *
   * Why polling and not realtime: the driver's GPS loop writes
   * ride_location_events via the update_driver_position RPC and emits
   * NO broadcast (BUG-275). Realtime channels were also removed app-wide
   * (BUG-277). Polling a SECURITY DEFINER RPC is the canonical path —
   * works for anonymous viewers, zero extra load on the driver.
   *
   * null means one thing: the token leads nowhere (revoked or expired), which is final for
   * the page. Any failure throws, and the page keeps its last known state.
   */
  async getSharedTripState(token: string): Promise<SharedTripState | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_shared_trip_state', { p_token: token });
    if (error) throw error;
    const row = (data && data[0]) as Record<string, unknown> | undefined;
    if (!row) return null;

    const lat = row.driver_lat as number | null;
    const lng = row.driver_lng as number | null;
    return {
      status: row.status as SharedTripState['status'],
      accepted_at: (row.accepted_at as string | null) ?? null,
      pickup_at: (row.pickup_at as string | null) ?? null,
      arrived_at_destination_at: (row.arrived_at_destination_at as string | null) ?? null,
      completed_at: (row.completed_at as string | null) ?? null,
      canceled_at: (row.canceled_at as string | null) ?? null,
      driver_location:
        lat != null && lng != null ? { latitude: lat, longitude: lng } : null,
      driver_heading: (row.driver_heading as number | null) ?? null,
      driver_recorded_at: (row.driver_recorded_at as string | null) ?? null,
    };
  },

  /**
   * Revoke sharing — sets share_token to null.
   * Only the ride's customer can revoke.
   */
  async revokeShareToken(rideId: string, userId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('rides')
      .update({ share_token: null, share_token_expires_at: null })
      .eq('id', rideId)
      .eq('customer_id', userId)
      .select('id');
    if (error) throw error;
    // RLS answers a write it does not let through (an expired session, another
    // rider) with 0 rows and no error. Without this check the app said "Se dejó
    // de compartir" while the link stayed live.
    if (!data || data.length === 0) {
      throw new AppError('revokeShareToken: the link was not revoked', 'SHARE_REVOKE_FAILED', 409);
    }
  },

  /**
   * Get the share_token for a ride (used for live trip sharing).
   */
  async getShareTokenForRide(rideId: string): Promise<string | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('rides')
      .select('share_token')
      .eq('id', rideId)
      .single();
    if (error) throw error;
    return data?.share_token ?? null;
  },

  /**
   * Generate a share_token for a ride that doesn't have one yet.
   * Fallback for rides accepted before the trigger migration.
   */
  async generateShareToken(rideId: string): Promise<string> {
    // Generate 24-char hex token using cryptographically secure RNG
    const array = new Uint8Array(12);
    crypto.getRandomValues(array);
    const token = Array.from(array, (b) => b.toString(16).padStart(2, '0')).join('');
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('rides')
      .update({ share_token: token })
      .eq('id', rideId)
      .is('share_token', null)
      .select('share_token');
    if (error) throw error;
    if (data && data.length > 0) return token;
    // No row changed: another token got there first, or the row is not ours to
    // write. Returning our own token would share a link the server never stored.
    const current = await this.getShareTokenForRide(rideId);
    if (current) return current;
    throw new AppError('generateShareToken: the link was not saved', 'SHARE_TOKEN_NOT_SAVED', 409);
  },

  // ==================== TIPS ====================

  /** The tip that the ride has, 0 without one. It throws when it cannot be read. */
  async getRideTip(rideId: string): Promise<number> {
    const { data, error } = await getSupabaseClient().from('rides').select('tip_amount').eq('id', rideId).single();
    if (error) throw error;
    return Number(data.tip_amount) || 0;
  },

  /**
   * Whether the server takes one tip per ride, so that sending it again charges nothing (00818). false
   * until that is applied, and when it cannot be asked.
   */
  async takesOneTipPerRide(): Promise<boolean> {
    try {
      const { data, error } = await getSupabaseClient().rpc('one_tip_per_ride');
      return !error && data === true;
    } catch {
      return false;
    }
  },

  /**
   * Add a tip to a completed ride (100% to driver, no commission). A screen uses `giveTip`: this charges
   * on every call until 00818.
   *
   * A ride takes one tip from its rider (00818), so it can be sent again when its answer is lost: the
   * server answers with the tip that was charged. With another amount it throws `TIP_ALREADY_SENT`,
   * with what was charged in `details.amount`, and charges nothing. The messages are for a screen that
   * does not know the code yet.
   */
  async addTip(rideId: string, fromUserId: string, amount: number): Promise<string> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('add_tip', {
      p_ride_id: rideId,
      p_from_user_id: fromUserId,
      p_amount: amount,
    });
    if (error?.details === 'tip_already_sent') {
      throw new AppError(error.message, 'TIP_ALREADY_SENT', 409, { amount: Number(error.hint) });
    }
    if (error?.message === 'Insufficient balance for tip') {
      throw new AppError('No tienes saldo para esa propina.', 'TIP_NO_BALANCE', 400);
    }
    if (error) throw error;
    // Without the id of the tip nobody knows how it ended, as when the answer is lost.
    if (typeof data !== 'string') throw new NetworkError('No sabemos si la propina salió.');
    return data;
  },

  /**
   * Get tips for a ride.
   */
  async getTipsForRide(rideId: string): Promise<Tip[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('tips')
      .select('*')
      .eq('ride_id', rideId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data as Tip[];
  },

  /**
   * Fetch aggregate offer stats for a ride the caller owns (rider side).
   * Returns driver counts and dispatch-round info, NOT individual driver
   * identities. See migration 00127.
   */
  async getRideOfferStats(rideId: string): Promise<RideOfferStats | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_ride_offer_stats', {
      p_ride_id: rideId,
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return null;
    return {
      pending_count: row.pending_count ?? 0,
      accepted_count: row.accepted_count ?? 0,
      expired_count: row.expired_count ?? 0,
      earliest_expires_at: row.earliest_expires_at ?? null,
      last_dispatched_at: row.last_dispatched_at ?? null,
      dispatch_round: row.dispatch_round ?? 0,
    };
  },

  /**
   * Fetch up to 8 demand hotspots around a point. Combines a 28-day
   * historical pattern (matching the current hour-of-week) with a
   * live boost from `status='searching'` rides in the last 10 min.
   * See migration 00125. Returned intensity is normalized 0..1.
   */
  async getDemandHotspots(params: {
    lat: number;
    lng: number;
    radiusM?: number;
  }): Promise<DemandHotspot[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_demand_hotspots', {
      p_lat: params.lat,
      p_lng: params.lng,
      p_radius_m: params.radiusM ?? 5000,
    });
    if (error) throw error;
    return (data as DemandHotspot[] | null) ?? [];
  },

  /**
   * Fetch popular pickup/dropoff clusters around a point. Sourced
   * from the `popular_locations` materialized view (migration 00083),
   * which aggregates the last 90 days of completed rides via
   * ST_ClusterDBSCAN. Refreshed daily at 04:00 UTC. Different
   * semantics from `getDemandHotspots`: that one combines a live
   * boost with the matching hour-of-week pattern; this one is the
   * pure historical "where do trips usually start/end" view.
   */
  async getPopularLocations(params: {
    lat: number;
    lng: number;
    radiusM?: number;
    limit?: number;
  }): Promise<PopularLocation[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_popular_locations', {
      p_lat: params.lat,
      p_lng: params.lng,
      p_radius_m: params.radiusM ?? 5000,
      p_limit: params.limit ?? 20,
    });
    if (error) throw error;
    return (data as PopularLocation[] | null) ?? [];
  },

  /**
   * Assign a chained (next) ride to a driver currently on a ride.
   */
  async assignChainedRide(currentRideId: string, nextRideId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('rides')
      .update({ next_ride_id: nextRideId })
      .eq('id', currentRideId);
    if (error) throw error;

    // Mark the next ride as chained
    await supabase
      .from('rides')
      .update({ is_chained: true })
      .eq('id', nextRideId);
  },

  /**
   * What one more stop adds to a ride in course, before adding it. It does not change the ride.
   *
   * The amount is the server's (00386): the same `_waypoint_pricing` that charges the stop. Without
   * a whole answer there is no amount, STOPS_PRICE_UNAVAILABLE: the phone may not know yet the stops
   * the ride has, and a sum without them came out far below the charge (review of #2128).
   *
   * With `ends`, a stop that takes the ride over the longest one TriciGo does
   * is refused with RIDE_TOO_FAR (TG-397), as when the ride is priced.
   */
  async estimateWaypointAddition(
    rideId: string,
    latitude: number,
    longitude: number,
    /** The stops the screen knows, in visit order: only for the longest ride. */
    existingWaypointsLatLng: Array<{ latitude: number; longitude: number }> = [],
    ends?: { pickup: GeoPoint; dropoff: GeoPoint },
  ): Promise<{ extraDistanceKm: number; extraFareCup: number; newTotalCup: number }> {
    assertStopFits(usableEnds(ends), existingWaypointsLatLng, { latitude, longitude });
    const answer = await Promise.resolve(getSupabaseClient().rpc('estimate_waypoint_surcharge_preview', {
      p_ride_id: rideId,
      p_lat: latitude,
      p_lng: longitude,
    })).then(({ data, error }) => (error ? null : data as Record<string, unknown> | null), () => null);
    const [extraDistanceKm, extraFareCup, newTotalCup] = [answer?.extra_distance_km, answer?.extra_fare_cup, answer?.new_total_cup];
    if (!isAmount(extraDistanceKm) || !isAmount(extraFareCup) || !isAmount(newTotalCup)) throw stopsPriceUnavailable();
    return { extraDistanceKm, extraFareCup, newTotalCup };
  },

  /** The id of a stop about to be added, to keep for every try (addWaypointToActiveRide). createRide does the same. */
  newStopId(): string {
    return newBookingId();
  },

  /**
   * Add a waypoint to an active ride (max 3 waypoints).
   *
   * The stops are read here, right before saving, and not taken from the screen: its list
   * may not have loaded yet, or may have changed since the preview (TG-397). If they, or the
   * ends of the ride, cannot be read, nothing is saved.
   *
   * `stopId` is the id of the row, which the caller keeps for every try of one stop (TG-18).
   * It is the primary key, so a try whose answer was lost and the next one save one stop,
   * whatever order they arrive in: the one that is there is the answer.
   */
  addWaypointToActiveRide(
    rideId: string,
    address: string,
    latitude: number,
    longitude: number,
    ends: { pickup: GeoPoint; dropoff: GeoPoint },
    stopId?: string,
  ): Promise<Waypoint> {
    return afterOtherStops(rideId, async () => {
      const stops = await this.getRideWaypoints(rideId);
      const already = stopId && stops.find((stop) => stop.id === stopId);
      if (already) return already;
      const nextOrder = Math.max(0, ...stops.map((stop) => stop.sort_order)) + 1;
      if (nextOrder > 3) throw new ValidationError('MAX_WAYPOINTS_REACHED');
      assertStopFits(await endsToMeasure(rideId, ends), stops.map((stop) => stop.location), { latitude, longitude });
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from('ride_waypoints')
        .insert({
          ...(stopId ? { id: stopId } : {}),
          ride_id: rideId,
          address,
          location: `POINT(${longitude} ${latitude})`,
          sort_order: nextOrder,
        })
        .select()
        .single();
      if (error) {
        // The try before this one can be saved after the read above. The server refuses this one then, for
        // the id (23505) or, as the third stop, for the limit, which it looks at first.
        if (stopId && error.code) {
          const saved = (await this.getRideWaypoints(rideId).catch(() => [])).find((stop) => stop.id === stopId);
          if (saved) return saved;
        }
        // 00655: the server caps a ride at 3 stops and closes them once the trip ends.
        if (error.details === 'waypoint_limit') throw new ValidationError('MAX_WAYPOINTS_REACHED');
        if (error.details === 'waypoint_locked' && error.message) {
          throw new AppError(error.message, 'WAYPOINT_LOCKED', 409);
        }
        // 00834: the company that pays the ride does not pay it with this stop.
        const corporateRejection = corporateServerRejection(error);
        if (corporateRejection) throw corporateRejection;
        throw error;
      }
      return data as Waypoint;
    });
  },

  /**
   * Get waypoints for a ride.
   */
  async getRideWaypoints(rideId: string): Promise<Waypoint[]> {
    const supabase = getSupabaseClient();
    // Use RPC so we get numeric latitude/longitude columns. Raw
    // `.select('*')` would return the GEOGRAPHY `location` as an
    // opaque WKB hex the JS client can't read, leaving lat/lng
    // undefined on the waypoints state — which is why the route
    // polyline never included the stops in the map.
    const { data, error } = await supabase
      .rpc('get_ride_waypoints_with_coords', { p_ride_id: rideId });
    if (error) throw error;
    // The RPC answers the coordinates on their own. Returned as they came, every
    // reader of `location` failed: the rider's app never loaded a trip's stops and
    // the web's /track broke (TG-71).
    const rows = (data ?? []) as Array<Omit<Waypoint, 'location'> & Waypoint['location']>;
    return rows.map(({ latitude, longitude, ...row }) => ({ ...row, location: { latitude, longitude } }));
  },

  /**
   * Mark a waypoint as arrived (driver reached the stop).
   */
  async arriveAtWaypoint(waypointId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('ride_waypoints')
      .update({ arrived_at: new Date().toISOString() })
      .eq('id', waypointId)
      .is('arrived_at', null);
    if (error) throw error;
  },

  /**
   * Mark a waypoint as departed (driver left the stop, continuing to next).
   */
  async departFromWaypoint(waypointId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('ride_waypoints')
      .update({ departed_at: new Date().toISOString() })
      .eq('id', waypointId)
      .is('departed_at', null);
    if (error) throw error;
  },

  /**
   * Subscribe to waypoint changes (INSERT + UPDATE) for a ride.
   * Used by rider to see when driver arrives/departs stops.
   */
  subscribeToWaypoints(
    rideId: string,
    onInsert: (wp: Record<string, unknown>) => void,
    onUpdate: (wp: Record<string, unknown>) => void,
    // Optional suffix so two subscribers on the SAME device (e.g. the driver's
    // trip sheet + its map-data hook) don't collide on the same channel topic.
    channelSuffix?: string,
  ) {
    const supabase = getSupabaseClient();
    return supabase
      .channel(`waypoints-${rideId}${channelSuffix ? `-${channelSuffix}` : ''}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'ride_waypoints',
          filter: `ride_id=eq.${rideId}`,
        },
        (payload) => onInsert(payload.new),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'ride_waypoints',
          filter: `ride_id=eq.${rideId}`,
        },
        (payload) => onUpdate(payload.new),
      )
      .subscribe(realtimeStatusLogger('waypoints'));
  },

  // ============================================================
  // Fare Splitting
  // ============================================================

  /**
   * Invite a user to split the fare for a ride.
   * Only works for tricicoin payment method.
   */
  async createSplitInvite(
    rideId: string,
    invitedUserId: string,
    invitedByUserId: string,
    sharePct: number,
  ): Promise<RideSplit> {
    const supabase = getSupabaseClient();

    // Validate payment method is tricicoin
    const read = (includeGuest: boolean) => supabase
      .from('rides')
      .select<string, { payment_method: string; is_split: boolean; requester_rides_along?: boolean }>(
        includeGuest ? 'payment_method, is_split, requester_rides_along' : 'payment_method, is_split',
      )
      .eq('id', rideId)
      .single();
    const initial = await read(true);
    const { data: ride } = missingGuestColumn(initial.error) ? await read(false) : initial;
    if (ride?.requester_rides_along === false) throw new ValidationError('SPLIT_NOT_ALLOWED');
    if (ride?.payment_method !== 'tricicoin') {
      throw new ValidationError('SPLIT_ONLY_TRICICOIN');
    }

    // Mark ride as split if not already
    if (!ride.is_split) {
      await supabase.from('rides').update({ is_split: true }).eq('id', rideId);
    }

    const { data, error } = await supabase
      .from('ride_splits')
      .insert({
        ride_id: rideId,
        user_id: invitedUserId,
        invited_by: invitedByUserId,
        share_pct: sharePct,
      })
      .select()
      .single();
    if (error) throw error;
    return data as RideSplit;
  },

  /**
   * Remove a split invite (the requester withdraws it, before pickup).
   * The invitee declines with declineSplitInvite.
   *
   * Goes through the withdraw_split_invite RPC (migration 00620), which locks
   * the ride before deleting, as an invite does: an invite sent at the same
   * moment counts the withdrawn invitee only if it got the ride first, and a
   * withdraw racing the start of the trip sees the trip started. Accepted
   * invites can be withdrawn too, before pickup. The ride is not touched:
   * `is_split` stays true (clearing it raced with invites, and a split ride
   * with no accepted invite is charged like any other ride).
   *
   * Resolves when the invite is gone, including when it already was (declined,
   * withdrawn from another device, or the ride ended). Throws an AppError when
   * the server kept it: SPLIT_WITHDRAW_TOO_LATE once the trip started,
   * SPLIT_WITHDRAW_FAILED otherwise. Before 00620 is applied the RPC is
   * missing and the invite is deleted directly, as split_delete allows.
   */
  async removeSplitInvite(rideId: string, splitId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data: outcome, error: rpcError } = await supabase.rpc('withdraw_split_invite', {
      p_split_id: splitId,
    });
    if (rpcError) {
      if (
        rpcError.code === 'PGRST202' ||
        /could not find the function/i.test(rpcError.message ?? '')
      ) {
        return removeSplitInviteDirect(rideId, splitId);
      }
      throw rpcError;
    }
    if (outcome === 'withdrawn' || outcome === 'gone') return;
    if (outcome === 'too_late') {
      throw new AppError('removeSplitInvite: the trip already started', 'SPLIT_WITHDRAW_TOO_LATE', 409);
    }
    throw new AppError('removeSplitInvite: the invite was not withdrawn', 'SPLIT_WITHDRAW_FAILED', 409);
  },

  /**
   * Decline a split invite (the invited user turns it down).
   *
   * Goes through the decline_split_invite RPC (migration 00617), which locks
   * the ride before deleting, as an invite does: an invite sent at the same
   * moment counts the declined invitee only if it got the ride first, so the
   * shares always end as one of the two orders would leave them. Declining
   * moves no money: the requester pays the declined part, and no other share
   * goes up. The ride is not touched, so `is_split` stays as the requester
   * left it.
   *
   * Resolves when the invite is gone, including when the requester had already
   * withdrawn it or the ride had ended. Throws an AppError when the server kept
   * it: SPLIT_ALREADY_ACCEPTED if it was accepted meanwhile (from another
   * device), SPLIT_DECLINE_FAILED otherwise. Before 00617 is applied the RPC is
   * missing and the invite is deleted directly, as migration 00614 allowed.
   */
  async declineSplitInvite(splitId: string, userId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data: outcome, error: rpcError } = await supabase.rpc('decline_split_invite', {
      p_split_id: splitId,
    });
    if (rpcError) {
      if (
        rpcError.code === 'PGRST202' ||
        /could not find the function/i.test(rpcError.message ?? '')
      ) {
        return declineSplitInviteDirect(splitId, userId);
      }
      throw rpcError;
    }
    if (outcome === 'declined' || outcome === 'gone') return;
    if (outcome === 'accepted') {
      throw new AppError('declineSplitInvite: already accepted', 'SPLIT_ALREADY_ACCEPTED', 409);
    }
    throw new AppError('declineSplitInvite: the invite was not deleted', 'SPLIT_DECLINE_FAILED', 409);
  },

  /**
   * Accept a split invite (invited user accepts their share).
   *
   * Resolves when the invite is accepted, including when it already was (from
   * another device). Throws an AppError when it was not: SPLIT_INVITE_GONE if
   * the invite no longer exists (the requester withdrew it, or the ride ended
   * and migration 00616 removed it), SPLIT_ACCEPT_FAILED if the server kept it
   * unanswered (a 0-row UPDATE answers OK with no error).
   */
  async acceptSplitInvite(splitId: string, userId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('ride_splits')
      .update({ accepted_at: new Date().toISOString() })
      .eq('id', splitId)
      .eq('user_id', userId)
      .is('accepted_at', null)
      .select('id');
    if (error) throw error;
    if (data && data.length > 0) return;

    const { data: kept, error: readError } = await supabase
      .from('ride_splits')
      .select('id, accepted_at')
      .eq('id', splitId)
      .eq('user_id', userId)
      .maybeSingle();
    if (readError) throw readError;
    if (kept?.accepted_at) return;
    if (!kept) {
      throw new AppError('acceptSplitInvite: the invite no longer exists', 'SPLIT_INVITE_GONE', 409);
    }
    throw new AppError('acceptSplitInvite: the invite was not accepted', 'SPLIT_ACCEPT_FAILED', 409);
  },

  /**
   * Get all splits for a ride with user info.
   *
   * NO `users:user_id(...)` embed here: ride_splits.user_id FKs to
   * auth.users (not exposed to PostgREST) and public.users has no
   * raw_user_meta_data column, so the embed 400'd with PGRST200 on every
   * call — the participant list was permanently empty (PASS2 P1).
   * Display names come from the SECURITY DEFINER RPC (mig 00403) because
   * users RLS only lets a caller read their own row.
   */
  async getSplitsForRide(rideId: string): Promise<RideSplit[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('ride_splits')
      .select('*')
      .eq('ride_id', rideId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    const splits = (data ?? []) as RideSplit[];
    if (splits.length === 0) return splits;
    try {
      const ids = [...new Set(splits.map((s) => s.user_id))];
      const { data: names, error: rpcError } = await supabase.rpc('get_public_display_names', {
        p_user_ids: ids,
      });
      if (!rpcError && Array.isArray(names)) {
        const byId = new Map(
          (names as { user_id: string; full_name: string | null; avatar_url: string | null }[]).map(
            (n) => [n.user_id, n] as const,
          ),
        );
        for (const s of splits) {
          const n = byId.get(s.user_id);
          if (n) {
            s.user_name = n.full_name ?? undefined;
            s.user_avatar_url = n.avatar_url ?? undefined;
          }
        }
      }
    } catch {
      // Migration 00403 not applied yet → names degrade to the UI fallback
      // label; the split list itself still renders.
    }
    return splits;
  },

  /** Payment confirmations for invitations this rider accepted on this screen. */
  async getOwnSplitPayments(userId: string, splitIds: string[]) {
    const { data, error } = await getSupabaseClient()
      .from('ride_splits')
      .select('id, share_pct, payment_status, amount_trc')
      .eq('user_id', userId)
      .in('id', splitIds);
    if (error) throw error;
    return (data ?? []) as Pick<RideSplit, 'id' | 'share_pct' | 'payment_status' | 'amount_trc'>[];
  },

  /**
   * The caller's open split invites (unanswered, unpaid, on rides still in
   * progress), as the invitee's card shows them.
   *
   * Reads them through the get_my_split_invites RPC (migration 00616): rides
   * RLS hides the ride from the invitee, so a `rides!inner(...)` embed dropped
   * every invite and the card never showed anything. Before 00616 is applied
   * the RPC is missing and the card stays empty, as it always was.
   */
  async getMySplitInvites(userId: string): Promise<SplitInvite[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_my_split_invites');
    if (error) {
      if (error.code === 'PGRST202' || /could not find the function/i.test(error.message ?? '')) {
        return [];
      }
      throw error;
    }
    return ((data ?? []) as SplitInviteRow[]).map((row) => ({
      id: row.id,
      ride_id: row.ride_id,
      user_id: userId,
      share_pct: Number(row.share_pct),
      amount_trc: null,
      payment_status: 'pending',
      invited_by: row.invited_by,
      accepted_at: null,
      paid_at: null,
      created_at: row.created_at,
      inviter_name: row.inviter_name ?? undefined,
      rides: {
        status: row.ride_status,
        pickup_address: row.pickup_address,
        dropoff_address: row.dropoff_address,
        estimated_fare_trc: row.estimated_fare_trc,
        ...(row.discount_amount_cup !== undefined
          ? { estimated_fare_cup: row.estimated_fare_cup ?? null, discount_amount_cup: row.discount_amount_cup }
          : {}),
      },
    }));
  },

  /**
   * TG-106: the terms the server uses for "Compartir viaje" (00559), so the
   * booking can say how much it saves before the ride exists:
   * `shared_ride_discount_per_seat_pct` and `shared_ride_seats` (00861), both
   * public platform_config keys. The seats are not the triciclo's
   * `max_passengers`: a triciclo takes 6 people and the discount still counts 4
   * seats. Read like get_platform_config_numeric and the trigger read them: a
   * missing or non-numeric setting is 7 and 4, and the seats are rounded and
   * kept between 2 and 8. `null` when a read fails, and for a discount of 0 or
   * less (sharing saves nothing, or the server adds to the fare): the booking
   * then shows no amount and subtracts nothing.
   */
  async getShareRideTerms(): Promise<{ pctPerSeat: number; capacity: number } | null> {
    const supabase = getSupabaseClient();
    try {
      const [cfg, seats] = await Promise.all([
        supabase.from('platform_config').select('value').eq('key', 'shared_ride_discount_per_seat_pct').maybeSingle(),
        supabase.from('platform_config').select('value').eq('key', 'shared_ride_seats').maybeSingle(),
      ]);
      if (cfg.error || seats.error) return null;
      const numberOr = (row: unknown, fallback: number): number => {
        const raw = (row as { value?: unknown } | null)?.value;
        const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw.trim()) : raw;
        return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
      };
      const pctPerSeat = numberOr(cfg.data, 7);
      const capacity = Math.min(8, Math.max(2, Math.round(numberOr(seats.data, 4))));
      if (pctPerSeat <= 0) return null;
      return { pctPerSeat, capacity };
    } catch {
      return null;
    }
  },

  // ============================================================
  // Trip Insurance
  // ============================================================

  /**
   * Get the active insurance config for a service type.
   */
  async getInsuranceConfig(serviceType: ServiceTypeSlug): Promise<TripInsuranceConfig | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('trip_insurance_configs')
      .select('*')
      .eq('service_type', serviceType)
      .eq('is_active', true)
      .maybeSingle();
    if (error) throw error;
    return data as TripInsuranceConfig | null;
  },

  /**
   * Calculate the insurance premium in CUP for a given fare.
   * Returns the premium amount (>= min_premium_cup from config).
   */
  calculateInsurancePremium(
    estimatedFareCup: number,
    config: TripInsuranceConfig,
  ): number {
    const rawPremium = Math.round(estimatedFareCup * config.premium_pct);
    return Math.max(rawPremium, config.min_premium_cup);
  },

  /**
   * Subscribe to split changes for a ride.
   */
  subscribeToSplits(
    rideId: string,
    onInsert: (split: Record<string, unknown>) => void,
    onUpdate: (split: Record<string, unknown>) => void,
  ) {
    const supabase = getSupabaseClient();
    return supabase
      .channel(`splits-${rideId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'ride_splits', filter: `ride_id=eq.${rideId}` },
        (payload) => onInsert(payload.new),
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'ride_splits', filter: `ride_id=eq.${rideId}` },
        (payload) => onUpdate(payload.new),
      )
      .subscribe(realtimeStatusLogger('splits'));
  },

  /**
   * Build the data shape consumed by `generateReceiptHTML` for a single
   * completed ride: the ride's own amounts, what the server recorded about
   * the price, and the counterparty's name.
   *
   * TG-36: the lines and their sum are rideFareBreakdown and driverFare, the
   * ones the screens show. Nothing is worked out here. A receipt is a paper
   * someone keeps, so a read it needs that fails throws ("try again") instead
   * of printing fewer lines.
   */
  async getReceiptData(
    rideId: string,
    variant: 'passenger' | 'driver',
  ): Promise<ReceiptData> {
    const supabase = getSupabaseClient();

    const { data: _rideRaw, error: rideErr } = await supabase
      .from('rides')
      .select(
        'id, status, customer_id, driver_id, service_type, payment_method, ride_mode, ' +
        'pickup_address, dropoff_address, ' +
        'final_fare_cup, estimated_fare_cup, discount_amount_cup, shared_ride_discount_cup, ' +
        'fare_raise_cup, fare_raise_pct, wait_time_charge_cup, wait_time_minutes, tip_amount, ' +
        'wallet_amount_cup, cash_amount_cup, cancellation_fee_cup, ' +
        'surge_multiplier, exchange_rate_usd_cup, ' +
        'actual_distance_m, estimated_distance_m, actual_duration_s, estimated_duration_s, ' +
        'completed_at, created_at, is_scheduled, scheduled_at',
      )
      .eq('id', rideId)
      .single();
    if (rideErr) throw rideErr;
    if (!_rideRaw) throw new Error('RIDE_NOT_FOUND');
    const ride = _rideRaw as unknown as Ride;
    // TG-123: a receipt says "Total cobrado", so a ride nobody paid has none.
    if (rideCharge(ride).kind !== 'charged') throw new Error('RIDE_NOT_CHARGED');

    const [snapshots, waypoints] = await Promise.all([
      readFareSnapshots(rideId),
      supabase.from('ride_waypoints').select('address, sort_order').eq('ride_id', rideId).order('sort_order', { ascending: true }),
    ]);
    if (waypoints.error) throw waypoints.error;
    // Intermediate stops (mid-ride waypoints) → addresses in visit order, so
    // the receipt lists them between pickup and dropoff.
    const stopRows = (waypoints.data ?? []) as { address?: string | null }[];
    const stopAddresses = stopRows
      .map((w) => w.address)
      .filter((a): a is string => typeof a === 'string' && a.trim().length > 0);

    const dateISO = ride.completed_at ?? ride.created_at;
    const receiptNo = deriveReceiptNo(ride.id, dateISO);

    const base = {
      receiptNo,
      rideId: ride.id,
      date: dateISO,
      pickupAddress: ride.pickup_address,
      stops: stopAddresses.length > 0 ? stopAddresses : undefined,
      dropoffAddress: ride.dropoff_address,
      serviceType: ride.service_type,
      distanceM: ride.actual_distance_m ?? ride.estimated_distance_m ?? 0,
      durationS: ride.actual_duration_s ?? ride.estimated_duration_s ?? 0,
      paymentMethod: ride.payment_method,
      paid: chargedMixed(ride),
      exchangeRateUsdCup: ride.exchange_rate_usd_cup != null ? Number(ride.exchange_rate_usd_cup) : null,
    };

    if (variant === 'passenger') {
      const { data: driverProfile } = ride.driver_id
        ? await supabase
            .from('driver_profiles')
            .select('user_id, vehicles(plate_number)')
            .eq('id', ride.driver_id)
            .maybeSingle()
        : { data: null };
      const driverUserId = (driverProfile?.user_id as string | undefined) ?? null;
      const { data: driverUser } = driverUserId
        ? await supabase.from('users').select('full_name').eq('id', driverUserId).maybeSingle()
        : { data: null };
      // 00713: the plate of the vehicle that served this ride. Before 00713
      // rides has no vehicle_id (the select errors with 42703) and the
      // driver's vehicle from the embed is the only thing to show. Any other
      // error prints no plate: a wrong plate on a receipt is worse than none.
      const { data: rideVehicle, error: rideVehicleErr } = await supabase
        .from('rides')
        .select('vehicle_id')
        .eq('id', rideId)
        .maybeSingle();
      let vehiclePlate: string | null = null;
      if (!rideVehicleErr) {
        const vehicleId = (rideVehicle as { vehicle_id: string | null } | null)?.vehicle_id ?? null;
        const { data: vehicle } = vehicleId
          ? await supabase.from('vehicles').select('plate_number').eq('id', vehicleId).maybeSingle()
          : { data: null };
        vehiclePlate = (vehicle as { plate_number: string } | null)?.plate_number ?? null;
      } else if (isMissingVehicleIdColumn(rideVehicleErr)) {
        const vehicleArr = driverProfile?.vehicles as { plate_number: string }[] | { plate_number: string } | null | undefined;
        vehiclePlate = Array.isArray(vehicleArr) ? vehicleArr[0]?.plate_number ?? null : vehicleArr?.plate_number ?? null;
      } else {
        logger.warn('receipt_vehicle_read_failed', { code: rideVehicleErr.code });
      }

      const record = rideFareRecord({
        snapshots,
        raiseCup: ride.fare_raise_cup,
        hasStops: stopRows.length > 0,
        bookedAt: bookedAtInCuba(ride),
      });
      return {
        variant: 'passenger',
        ...base,
        driverName: (driverUser?.full_name as string | null) ?? null,
        vehiclePlate,
        fare: rideFareBreakdown(ride, record),
        companyChargeUnknown: isCompanyChargeUnknown(ride),
      };
    }

    // driver variant
    const [passenger, subsidyCup] = await Promise.all([
      supabase.from('users').select('full_name').eq('id', ride.customer_id).maybeSingle(),
      this.getDriverPromoSubsidy(rideId),
    ]);
    return {
      variant: 'driver',
      ...base,
      passengerName: (passenger.data?.full_name as string | null | undefined) ?? null,
      fare: driverFare(ride, { ...chargedCommission(snapshots), subsidyCup }),
    };
  },
};
