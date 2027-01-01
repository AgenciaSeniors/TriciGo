// ============================================================
// TriciGo — Ride Types
// Full ride lifecycle: searching → completed/canceled/disputed
// ============================================================

import type {
  PaymentMethod,
  PaymentStatus,
  PricingSnapshotType,
  RideMode,
  RideStatus,
  ServiceTypeSlug,
  UserRole,
} from './enums';
import type { GeoPoint } from './driver';

export type AccessibilityNeed =
  | 'wheelchair'
  | 'hearing_impaired'
  | 'visual_impaired'
  | 'service_animal'
  | 'extra_space';

export interface RidePreferences {
  quiet_mode?: boolean;
  temperature?: 'cool' | 'warm' | 'no_preference';
  conversation_ok?: boolean;
  luggage_trunk?: boolean;
  /** Accessibility needs for this ride */
  accessibility_needs?: AccessibilityNeed[];
}

export interface Waypoint {
  id: string;
  ride_id: string;
  sort_order: number;
  location: GeoPoint;
  address: string;
  arrived_at?: string;
  departed_at?: string;
  created_at: string;
}

export type SplitPaymentStatus = 'pending' | 'paid' | 'failed';

export interface RideSplit {
  id: string;
  ride_id: string;
  user_id: string;
  /** Joined from users table */
  user_name?: string;
  user_avatar_url?: string;
  user_phone?: string;
  share_pct: number;
  amount_trc: number | null;
  payment_status: SplitPaymentStatus;
  invited_by: string;
  accepted_at: string | null;
  paid_at: string | null;
  created_at: string;
}

/**
 * A split invite as the invitee's card shows it: the caller's own unanswered
 * invite of a ride still in progress (get_my_split_invites, migration 00616).
 */
export interface SplitInvite extends RideSplit {
  /** Name of who sent the invite; absent if that account is inactive */
  inviter_name?: string;
  rides: {
    status: RideStatus;
    pickup_address: string;
    dropoff_address: string;
    estimated_fare_trc: number | null;
    /**
     * The net estimate, if the server sends it: what complete_ride_and_pay
     * splits is the fare minus the discount (00537). get_my_split_invites
     * (00616) returns neither field today, so both are absent and the card
     * shows only the share.
     */
    estimated_fare_cup?: number | null;
    discount_amount_cup?: number | null;
  };
}

export interface Ride {
  id: string;
  customer_id: string;
  driver_id: string | null;
  /** 00713: the vehicle that serves the ride (null without a driver). Absent before 00713. */
  vehicle_id?: string | null;
  /**
   * 00856: that vehicle was an approved sport moto when this driver got the ride (the rider of a
   * regular moto ride is told). It stays when the mark goes away. Absent before 00856.
   */
  vehicle_is_sport?: boolean | null;
  service_type: ServiceTypeSlug;
  status: RideStatus;
  payment_method: PaymentMethod;

  // Locations
  pickup_location: GeoPoint;
  pickup_address: string;
  dropoff_location: GeoPoint;
  dropoff_address: string;
  /** 00578: rider's note for the driver at the pickup ("#302 apto 4,
   *  edificio azul, tocar el timbre"). Absent until the migration is
   *  applied; null when the rider wrote nothing. Never in push payloads
   *  nor in the public share view. */
  pickup_notes?: string | null;
  /** 00578: same for the dropoff. */
  dropoff_notes?: string | null;

  // Estimates (set at request time)
  estimated_fare_cup: number;
  /** 00708 (TG-34): total raise the rider made, in % of the fare before it (0-50). */
  fare_raise_pct?: number;
  /** 00708: the raise in CUP, already inside estimated_fare_cup. */
  fare_raise_cup?: number;
  /** 00708: when the rider last raised. */
  fare_raised_at?: string | null;
  estimated_distance_m: number;
  estimated_duration_s: number;

  // Actuals (set at completion)
  final_fare_cup: number | null;
  actual_distance_m: number | null;
  /** 00744 (TG-82): measured on the server, from pickup_at to the first arrival at the destination
   *  after it (or the completion). null when the server cannot know it: never the estimate. */
  actual_duration_s: number | null;

  // Scheduling
  scheduled_at: string | null;
  /** Server-owned payable prices before/after the scheduled re-quote (00868). */
  scheduled_quoted_fare_cup?: number | null;
  scheduled_repriced_fare_cup?: number | null;
  scheduled_price_rose?: boolean | null;
  is_scheduled: boolean;
  /** The search of a scheduled ride is open: the server looks for a driver. */
  scheduled_notified?: boolean | null;
  /** 00739: when that search opened. Null for a ride asked for now, and before its time. */
  search_started_at?: string | null;
  /** Absent on a server from before 00769. Only explicit false identifies a guest ride. */
  requester_rides_along?: boolean;

  // Timestamps
  accepted_at: string | null;
  driver_arrived_at: string | null;
  pickup_at: string | null;
  arrived_at_destination_at: string | null;
  completed_at: string | null;
  canceled_at: string | null;
  canceled_by: string | null;
  cancellation_reason: string | null;
  /** Structured cancellation reason code (migration 00486); null for legacy rides. */
  cancellation_reason_code: CancellationReasonCode | null;
  /** Fee charged for cancellation based on ride state (CUP/TRC whole units) */
  cancellation_fee_cup: number;
  /** Fee charged for cancellation in TRC whole units (= CUP) */
  cancellation_fee_trc: number;

  // Safety
  share_token: string | null;

  // Promo
  promo_code_id: string | null;
  discount_amount_cup: number;
  /** The part of the discount that comes from a partner place (00559). TriciGo pays it to the driver, like a promo code's. */
  partner_discount_cup?: number;

  // Compartir viaje (shared ride) — 00347
  shared_ride?: boolean;
  shared_ride_seats_occupied?: number | null;
  shared_ride_discount_cup?: number;

  // Surge & Tips
  surge_multiplier: number;
  tip_amount: number;

  // Exchange rate snapshot (1 USD = X CUP/TRC at ride creation, from eltoque)
  exchange_rate_usd_cup: number | null;
  // Fare in TRC whole units (= CUP since 1:1 peg)
  estimated_fare_trc: number | null;
  final_fare_trc: number | null;
  // Fare in USD (derived from exchange rate)
  estimated_fare_usd: number | null;
  final_fare_usd: number | null;
  // Driver custom rate at time of assignment (CUP/TRC whole units)
  driver_custom_rate_cup: number | null;
  // Quota deduction for this ride (TRC whole units, driver-side)
  quota_deduction_amount: number | null;

  // Payment tracking
  payment_status: PaymentStatus;
  payment_intent_id: string | null;

  created_at: string;
  updated_at: string;
  /**
   * Grows on every change of the ride (00731, global sequence). The driver app applies a snapshot
   * only when its version is greater than the last one it applied (TG-96). Absent before 00731.
   */
  version?: number;

  // Corporate
  corporate_account_id: string | null;

  waypoints?: Waypoint[];
  next_ride_id?: string;
  is_chained?: boolean;

  // Fare splitting
  is_split?: boolean;
  splits?: RideSplit[];

  // Trip insurance
  insurance_selected?: boolean;
  insurance_premium_cup?: number;

  // Ride preferences
  rider_preferences?: RidePreferences | null;

  // Passenger count
  passenger_count: number;

  // Wait time penalty
  wait_time_minutes: number;
  wait_time_charge_cup: number;

  // Ride mode
  ride_mode: RideMode;

  // Mixed payment
  wallet_ratio: number | null;
  wallet_amount_cup: number | null;
  cash_amount_cup: number | null;

  // Ride-offer window (only set when fetched via getSearchingRides
  // for the authenticated driver). Present as timestamp ISO string.
  offer_expires_at?: string;

  // BUG-246: GPS unavailable flow — set by the driver-side reportGpsUnavailable
  // RPC when the driver's GPS is broken mid-ride. The rider sees a consent modal.
  driver_gps_status?: 'unavailable' | 'rider_consented' | 'resolved' | null;

  // GPS override / confirm-arrival flow — set when the driver reports arrival
  // but their GPS puts them too far from the pickup. The rider gets a modal
  // ("¿Tu conductor está acá?") and confirms via rider_confirm_driver_arrival.
  gps_override_requested_at?: string | null;
  /** 00537: the driver marked the arrival more than 500 m from the destination pin. */
  completed_far_from_pin?: boolean | null;
  gps_override_confirmed_at?: string | null;
  /**
   * TG-160 (00783): the current request's opaque UUID, its leg, and the saved refusal with
   * its own UUID. Undefined while 00783 is not applied; never parse these as dates or numbers.
   */
  gps_override_request_id?: string | null;
  gps_override_target?: 'pickup' | 'destination' | null;
  gps_override_rejection_id?: string | null;
  gps_override_rejected_at?: string | null;
  /** Distance (m) between the driver's reported GPS and the pickup point. */
  gps_check_distance_m?: number | null;
  // 00697: "Ya terminé el viaje". driver_finish_ride sets finish_requested_at on a ride that
  // needs the passenger's OK; rider_respond_ride_finish sets one of the two answers.
  finish_requested_at?: string | null;
  finish_confirmed_at?: string | null;
  finish_rejected_at?: string | null;
  /** How driver_finish_ride closed the ride; null for every other ride. */
  finished_via?: 'driver_trail' | 'driver_trail_rider_confirmed' | 'driver_trail_cash_fallback' | null;

  // BUG-222: excess distance fields — set by complete_ride_and_pay when the
  // driver traveled more than 1.3× the estimated distance.
  excess_distance_uncharged_m?: number | null;
  excess_distance_reason?: string | null;
}

/**
 * Aggregate stats of the offers a ride has generated, scoped to the
 * ride's customer via `get_ride_offer_stats` RPC (migration 00127).
 * Used by the rider SearchingView to surface progress.
 */
export interface RideOfferStats {
  pending_count: number;
  accepted_count: number;
  expired_count: number;
  /** ISO timestamp — when the next pending offer expires (null if none). */
  earliest_expires_at: string | null;
  /** ISO timestamp — when the last dispatch round started (null if pre-00126). */
  last_dispatched_at: string | null;
  /** 0 = not yet dispatched, 1..3 = active round. */
  dispatch_round: number;
}

/**
 * Demand hotspot for the driver map. Produced by the
 * `get_demand_hotspots` RPC (migration 00125).
 */
export interface DemandHotspot {
  id: string;
  lat: number;
  lng: number;
  /** 0..1 — combined historical + live score. Drives pulse color. */
  intensity: number;
  live_rides_count: number;
  historical_rides_count: number;
}

/**
 * Popular pickup/dropoff cluster from the `popular_locations`
 * materialized view (migration 00083). 90-day historical aggregate
 * of completed rides clustered by ST_ClusterDBSCAN. Refreshed daily.
 *
 * Different from `DemandHotspot`: that one folds a live boost into a
 * matching hour-of-week pattern; this one is the pure historical
 * "where trips usually start/end" view used for stable map markers
 * the driver can keep on screen.
 */
export interface PopularLocation {
  id: number;
  latitude: number;
  longitude: number;
  address: string;
  /** 'pickup' | 'dropoff' — clusters are split by direction. */
  type: 'pickup' | 'dropoff';
  ride_count: number;
  /** Distance from the query point in metres. */
  distance_m: number;
}

export interface Tip {
  id: string;
  ride_id: string;
  from_user_id: string;
  to_driver_id: string;
  amount: number;
  created_at: string;
}

export interface RideTransition {
  id: string;
  ride_id: string;
  from_status: RideStatus | null;
  to_status: RideStatus;
  actor_id: string;
  actor_role: UserRole;
  reason: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface RideLocationEvent {
  id: string;
  ride_id: string;
  driver_id: string;
  latitude: number;
  longitude: number;
  heading: number | null;
  speed: number | null;
  accuracy: number | null;
  recorded_at: string;
}

export interface RidePricingSnapshot {
  id: string;
  ride_id: string;
  snapshot_type: PricingSnapshotType;
  base_fare: number;
  per_km_rate: number;
  per_minute_rate: number;
  distance_m: number;
  duration_s: number;
  surge_multiplier: number;
  subtotal: number;
  commission_rate: number;
  commission_amount: number;
  total: number;
  pricing_rule_id: string | null;
  exchange_rate_usd_cup: number | null;
  total_trc: number | null;
  created_at: string;
}

/** Valid FSM transition definition */
export interface RideValidTransition {
  from_status: RideStatus;
  to_status: RideStatus;
  allowed_roles: UserRole[];
}

/** Result from complete_ride_and_pay RPC */
export interface CompleteRideResult {
  final_fare_cup: number;
  final_fare_trc: number;
  final_fare_usd: number;
  exchange_rate_usd_cup: number;
  /** @deprecated Use quota_deduction_amount instead */
  commission_amount: number;
  driver_earnings: number;
  /** 00636: 'mixed' when the rider's wallet could not cover a TriciCoin fare
   *  and the rest is cash (see cash_amount_cup). */
  payment_method: PaymentMethod;
  /** The link the ride already had; null when the rider closed it (00831). */
  share_token: string | null;
  surge_multiplier: number;
  driver_custom_rate_cup: number | null;
  payment_status: PaymentStatus;
  insurance_selected?: boolean;
  insurance_premium_cup?: number;
  insurance_premium_trc?: number;
  /** Amount deducted from driver's quota for this ride */
  quota_deduction_amount: number;
  /** Driver's remaining quota balance after deduction */
  quota_balance_after: number;
  /** BUG-222: meters driven beyond 1.3× the estimated distance, uncharged */
  excess_distance_uncharged_m?: number | null;
  /** Mixed payment split the RPC computes and returns (00340): the wallet
   *  (TriciCoin) and cash portions of the final fare, in CUP. 0 for
   *  non-mixed rides. Used by the driver completed screen to show how much
   *  to collect in cash vs. what came from the rider's wallet. */
  wallet_amount_cup?: number | null;
  cash_amount_cup?: number | null;
  /** 00537: distance the server settled on (trail-derived when available,
   *  else the client-reported value). Show THIS on the trip summary. */
  actual_distance_m?: number | null;
  /** 00537: distance computed server-side from the ride GPS trail
   *  (compute_ride_trail_distance_m). NULL when no usable trail. */
  server_distance_m?: number | null;
  /** 00537: distance exactly as the app reported it (audit). */
  reported_distance_m?: number | null;
  /** 00744 (TG-82): seconds from the pickup to the arrival at the destination, measured on the
   *  server (rides.actual_duration_s). null when the server cannot know it. Missing before 00744. */
  actual_duration_s?: number | null;
  /** The waiting at the pickup that the fare includes (calculate_wait_charge), in CUP. */
  wait_time_charge_cup?: number | null;
  /** Minutes of that waiting. complete_ride_and_pay does not return them: they are on the ride
   *  row (rides.wait_time_minutes), and the app fills them from it. */
  wait_time_minutes?: number | null;
  /** 00299: true when the fare is the estimate snapshot's (the agreed price, plus the wait); false
   *  when the ride had no snapshot and the server charged it from the distance (legacy path). */
  strict_parity_applied?: boolean | null;
}

/** Ride with joined rider info for driver display */
/** Cancellation fee configuration per service type */
export interface CancellationFeeConfig {
  id: string;
  service_type: ServiceTypeSlug;
  free_cancel_window_s: number;
  en_route_fee_cup: number;
  arrived_fee_cup: number;
  in_progress_fee_pct: number;
  in_progress_min_fee_cup: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Impact of a cancellation on the canceller's VISIBLE star rating.
 * Replaces the old money-based CancellationFeePreview: cancelling no
 * longer charges CUP — a late cancellation lowers `rating_avg` instead
 * (migrations 00370/00371). Symmetric for riders and drivers.
 */
export interface CancellationRatingImpact {
  /** Whether cancelling now actually lowers the rating. */
  rating_penalized: boolean;
  /** True when this cancellation has no rating impact (no driver yet, within the grace window, or 1st of the day). */
  is_grace: boolean;
  /** This user's late cancellations in the last 24h (before this one). */
  cancel_count_24h: number;
  /** Pseudo-rating this cancellation contributes (e.g. 3.0 stars), or null in grace. */
  rating_value: number | null;
  /** Visible stars before the cancellation. */
  stars_before: number | null;
  /** Visible (or estimated, for previews) stars after the cancellation. */
  stars_after: number | null;
}

/**
 * Structured cancellation reason codes (migration 00486). Replace the old
 * free-text reason so the reputation penalty can be exempted per-reason and
 * the Phase-2 collusion detection has a queryable signal.
 */
export type CancellationReasonCode =
  // No exentos — entran a la progresión reputacional fuera de la ventana de gracia.
  | 'changed_plans'
  | 'driver_delay'
  | 'wrong_price'
  | 'other'
  // Driver reasons added by 00726 (TG-64). They count like the others.
  | 'too_far'
  | 'accepted_by_mistake'
  | 'rider_asked'
  | 'cant_find_rider'
  // Exentos — no penalizan la reputación.
  | 'no_show'
  | 'passenger_gone'
  | 'breakdown'
  | 'safety'
  | 'emergency';

/** Reason codes exempt from the reputation penalty (must match migration 00486). */
export const EXEMPT_CANCELLATION_REASONS: readonly CancellationReasonCode[] = [
  'no_show', 'passenger_gone', 'breakdown', 'safety', 'emergency',
];

/** Reasons a PASSENGER can pick when cancelling. */
export const PASSENGER_CANCELLATION_REASONS: readonly CancellationReasonCode[] = [
  'changed_plans', 'driver_delay', 'wrong_price', 'safety', 'other',
];

/**
 * Reasons a DRIVER can pick in the cancel sheet (00726). `no_show` is not in the list: only the
 * "passenger did not show up" button sends it, and the server counts it as exempt only when the
 * driver arrived, waited and was near the pickup.
 */
export const DRIVER_CANCELLATION_REASONS: readonly CancellationReasonCode[] = [
  'too_far', 'accepted_by_mistake', 'rider_asked', 'cant_find_rider',
  'breakdown', 'safety', 'emergency', 'changed_plans', 'other',
];

/** Longest text a driver can add to a cancellation (00726). */
export const DRIVER_CANCEL_NOTE_MAX = 300;

/** Driver reasons that need the text (00726: "other" says nothing without it). */
export const DRIVER_CANCEL_NOTE_REQUIRED: readonly CancellationReasonCode[] = ['other'];

/**
 * How the server judged a driver's cancellation (00726):
 * counted / quick_repeat start or lengthen a pause of offers; grace (the first minutes after
 * accepting), exempt_reason (breakdown, safety, emergency), no_show_verified and trip_done (the GPS
 * trail reached the destination: sent to review) do not; history is a cancellation from before 00726.
 */
export type DriverCancellationKind =
  | 'counted' | 'quick_repeat' | 'grace' | 'exempt_reason' | 'no_show_verified' | 'trip_done' | 'history';

/** What the cancel sheet shows before the driver confirms (preview_driver_cancellation). */
export interface DriverCancellationPreview {
  kind: DriverCancellationKind;
  counted: boolean;
  /** Which counted cancellation in the window this would be (1, 2, 3...), or null. */
  strike: number | null;
  /** Minutes without offers this cancellation starts; 0 when it does not pause. */
  pause_minutes: number;
  /** When the pause would end (the longest active one wins), or null. */
  pause_until: string | null;
  /** Seconds after accepting that still count as the grace window. */
  grace_seconds: number | null;
  window_days: number | null;
  /**
   * When this verdict changes by itself (the grace window ends, the no-show wait is over), or null.
   */
  changes_at: string | null;
  /**
   * How long the verdict still held when the server answered, by the server's clock, or null. The
   * sheet asks again that long after the answer arrives, so the phone's clock does not move it. It
   * only keeps the line fresh: the server checks the confirmed consequence itself (verdict_changed).
   */
  changes_in_ms: number | null;
}

/**
 * The consequence the cancel sheet showed, sent with the confirmation (00726): the server compares
 * it with the verdict it would apply now, by its own clock, and cancels nothing when they differ.
 */
export interface DriverCancellationExpectation {
  kind: DriverCancellationKind;
  pause_minutes: number;
}

/** What the server did with a driver's cancellation (cancel_ride's driver_cancellation). */
export interface DriverCancellationResult {
  kind: DriverCancellationKind;
  counted: boolean;
  strike: number | null;
  pause_minutes: number;
  pause_until: string | null;
  needs_review: boolean;
}

/** The driver's active pause of offers (get_my_offer_pause). */
export interface DriverOfferPause {
  paused_until: string;
  strike: number | null;
}

/** True when a reason code is exempt from the reputation penalty. */
export function isExemptCancellationReason(code?: string | null): boolean {
  return !!code && (EXEMPT_CANCELLATION_REASONS as readonly string[]).includes(code);
}

export interface RideWithRider extends Ride {
  rider_name: string;
  rider_avatar_url: string | null;
  rider_rating: number | null;
  /** Full E.164 phone for the in-ride "Llamar al pasajero" button. Null unless
   *  the ride is active and the membership-gated RPC surfaced it. */
  rider_phone: string | null;
  rider_masked_phone: string | null;
}

// ── Realtime Searching Types ──────────────────────────────

/** Driver presence state during ride search (Supabase Presence) */
export interface SearchingDriverPresence {
  driverId: string;
  name: string;
  avatarUrl: string | null;
  vehicleType: string;
  // Nullable: a brand-new driver/rider with no reviews has rating_avg = null.
  rating: number | null;
  location: GeoPoint; // jittered ~200m for privacy
  joinedAt: number; // Date.now() timestamp
}

/** Broadcast payload when a driver accepts (fast path before DB RPC) */
export interface DriverAcceptedBroadcast {
  type: 'driver_accepted';
  driverId: string;
  name: string;
  avatarUrl: string | null;
  vehicleType: string;
  // Nullable: a brand-new driver with no reviews has rating_avg = null.
  rating: number | null;
  location: GeoPoint; // real location (no jitter)
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleColor: string | null;
  vehiclePlate: string | null;
}

/** Ride with joined driver info for client display */
export interface RideWithDriver extends Ride {
  driver_user_id: string | null;
  driver_name: string | null;
  driver_avatar_url: string | null;
  driver_rating: number | null;
  driver_phone: string | null;
  driver_masked_phone: string | null;
  /** Total completed rides by this driver */
  driver_total_rides: number | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  vehicle_color: string | null;
  vehicle_plate: string | null;
  /** Vehicle photo from Supabase Storage */
  vehicle_photo_url: string | null;
  /** Vehicle manufacturing year */
  vehicle_year: number | null;
  /** Vehicle type slug (triciclo, moto, auto, confort) */
  vehicle_type: string | null;
}

/**
 * Privacy-safe subset of ride data exposed via public share token.
 * Does NOT include: driver phone, fare amounts, payment details,
 * promo codes, or customer identifiers.
 *
 * Pickup/dropoff addresses ARE included: the share token is the
 * authorization (the rider hands it out) and expires 24h after the
 * ride completes — showing trusted contacts the real addresses is the
 * expected behaviour of a "share my trip" feature (same as Uber).
 */
export interface SharedRideView {
  id: string;
  status: RideStatus;
  service_type: ServiceTypeSlug;

  // Coordinates + human-readable addresses
  pickup_location: GeoPoint;
  dropoff_location: GeoPoint;
  pickup_address: string | null;
  dropoff_address: string | null;

  // Timing
  estimated_duration_s: number;
  accepted_at: string | null;
  pickup_at: string | null;
  arrived_at_destination_at: string | null;
  completed_at: string | null;
  canceled_at: string | null;

  // Driver (safe fields only)
  driver_first_name: string | null;
  driver_avatar_url: string | null;
  driver_rating: number | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  vehicle_color: string | null;
  vehicle_plate: string | null;
  vehicle_photo_url: string | null;
  vehicle_type: string | null;

  // Waypoints (intermediate stops, in visit order). Address is kept
  // out on purpose — coords are enough to draw the route + markers.
  waypoints: Array<{
    id: string;
    sort_order: number;
    latitude: number;
    longitude: number;
    arrived_at: string | null;
    departed_at: string | null;
  }>;
}

/**
 * Live/dynamic slice of a shared ride — what the public tracking page
 * polls every few seconds (get_shared_trip_state RPC). Status + the
 * latest driver GPS sample. No driver_id exposed.
 */
export interface SharedTripState {
  status: RideStatus;
  accepted_at: string | null;
  pickup_at: string | null;
  arrived_at_destination_at: string | null;
  completed_at: string | null;
  canceled_at: string | null;
  /** Latest driver GPS fix — null until the driver uploads one. */
  driver_location: GeoPoint | null;
  /** Heading in degrees (0=N, 90=E). null when unknown. */
  driver_heading: number | null;
  /** Server timestamp of the latest GPS fix (ISO). */
  driver_recorded_at: string | null;
}

/** Trip progress state for Uber-style progress bar */
export interface TripProgress {
  /** Percentage of trip completed (0-100) */
  progressPercent: number;
  /** Distance remaining in meters */
  distanceRemainingM: number;
  /** Total trip distance in meters */
  totalDistanceM: number;
  /** ETA in minutes */
  etaMinutes: number | null;
  /** Formatted arrival time (e.g., "3:45pm") */
  arrivalTime: string | null;
}
