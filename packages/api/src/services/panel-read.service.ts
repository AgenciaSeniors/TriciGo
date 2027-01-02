// ============================================================
// TriciGo — what the admin panel reads through the panel views (00642, 00663)
// The views leave out GPS, the tracking link, wallets, documents and identity data, and
// answer admins and marketing only. Lists read them for every role; marketing's detail pages
// read only them and the tables 00663 opened to marketing.
// ============================================================

import type {
  DriverScoreEvent,
  DriverStatus,
  IncidentReport,
  LostItem,
  LostItemStatus,
  PaymentMethod,
  RideDispute,
  RidePricingSnapshot,
  RideStatus,
  RideTransition,
  ServiceTypeSlug,
  User,
  VehicleType,
} from '@tricigo/types';
import { exactHead, exactTotal, readPage, type PanelPageOptions, type PanelPageResult } from '../pagination';
import { getSupabaseClient } from '../client';
import { optionalRead } from './_optional-read';
import { DRIVER_SIGNAL_MAX_AGE_MS } from '@tricigo/utils';
import { applyRideListFilters, driverSearch, panelRideSearch, type RideListFilters } from './_search';
import { AppError } from '../errors';
import { missingTestAccountColumn, testAccountsExcluded } from './_test-accounts';

/** Who canceled a ride: unknown is a canceler who is none of the others (00663). */
export type CanceledByRole = 'customer' | 'driver' | 'staff' | 'system' | 'unknown';

/** Deliberately excludes money, GPS and privileged fields. */
export type RecordRide = Pick<PanelRide, 'id' | 'created_at' | 'status' | 'customer_id' | 'driver_id' | 'service_type' | 'ride_mode' | 'pickup_address' | 'dropoff_address'>;
const RECORD_RIDE_COLUMNS = 'id,created_at,status,customer_id,driver_id,service_type,ride_mode,pickup_address,dropoff_address';
async function recentRecordRides(field: 'customer_id' | 'driver_id', id: string, page: number): Promise<RecordRide[]> {
  const offset = Math.max(0, Math.floor(page)) * 20;
  const { data, error } = await getSupabaseClient().from('panel_rides').select(RECORD_RIDE_COLUMNS)
    .eq(field, id).order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 19);
  if (error) throw error;
  return (data ?? []) as RecordRide[];
}

/** One row of panel_rides. */
export interface PanelRide {
  id: string;
  created_at: string;
  status: RideStatus;
  customer_id: string;
  driver_id: string | null;
  service_type: ServiceTypeSlug;
  city_id: string | null;
  estimated_fare_cup: number;
  final_fare_cup: number | null;
  final_fare_trc: number | null;
  payment_method: PaymentMethod;
  pickup_address: string;
  dropoff_address: string;
  promo_code_id: string | null;
  discount_amount_cup: number;
  shared_ride_discount_cup: number;
  dispatch_round: number;
  ride_mode: 'passenger' | 'cargo';
  is_scheduled: boolean;
  scheduled_at: string | null;
  accepted_at: string | null;
  driver_arrived_at: string | null;
  pickup_at: string | null;
  arrived_at_destination_at: string | null;
  completed_at: string | null;
  canceled_at: string | null;
  canceled_by: string | null;
  canceled_by_role: CanceledByRole | null;
  cancellation_reason: string | null;
  cancellation_reason_code: string | null;
  estimated_distance_m: number | null;
  actual_distance_m: number | null;
  estimated_duration_s: number | null;
  actual_duration_s: number | null;
  wait_time_minutes: number | null;
  wait_time_charge_cup: number | null;
  passenger_count: number | null;
  shared_ride: boolean;
  is_split: boolean;
  corporate_account_id: string | null;
  partner_place_id: string | null;
  partner_discount_cup: number;
  tip_amount: number | null;
  surge_multiplier: number | null;
  driver_gps_status: string | null;
  searching_seen_at: string | null;
  last_dispatched_at: string | null;
  payment_status: string | null;
  /** 00777: the customer is a test account (the ride does not count). Absent before 00777. */
  customer_is_test?: boolean;
  /** 00777: the driver is a test account (marked, but the ride counts if the customer is real). */
  driver_is_test?: boolean;
  /**
   * 00880: the province of the pickup (ISO code, CU-04 is Matanzas), or PICKUP_PROVINCE_UNKNOWN
   * outside the 16. Absent before 00880.
   */
  pickup_province?: string;
}

/** One row of panel_driver_profiles. */
export interface PanelDriverRow {
  id: string;
  user_id: string;
  is_online: boolean;
  total_rides_completed: number;
  total_rides: number;
  status: DriverStatus;
  rating_avg: number;
  acceptance_rate: number | null;
  total_rides_offered: number | null;
  city_id: string | null;
  zone_id: string | null;
  municipality: string | null;
  province: string | null;
  created_at: string;
  approved_at: string | null;
  suspended_at: string | null;
  suspended_reason: string | null;
  is_on_break: boolean;
  auto_accept_enabled: boolean | null;
  last_heartbeat_at: string | null;
  auto_offline_at: string | null;
  terms_accepted_at: string | null;
  full_name: string;
  phone: string | null;
  email: string | null;
  vehicle_type: VehicleType | null;
  plate_number: string | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  vehicle_color: string | null;
  vehicle_year: number | null;
  /** 00777: the driver's user is a test account. Absent before 00777. */
  is_test?: boolean;
  /** "Solo mensajería". Absent before 00781. */
  cargo_only?: boolean;
}

/** A drivers-list row, shaped like the admin list it replaces. */
export interface PanelDriverListItem extends PanelDriverRow {
  users: { full_name: string; phone: string; email: string | null };
  vehicles: { type: VehicleType; plate_number: string }[];
}

/** The list filter of TG-143: 'hide' leaves out test accounts (needs 00777). */
export type TestAccountsFilter = 'hide';

/** The rides-list filters, the same as the admin list's, plus the two that only the panel views have. */
export type PanelRideFilters = RideListFilters & {
  tests?: TestAccountsFilter;
  /** Province of the pickup: an ISO code or PICKUP_PROVINCE_UNKNOWN (needs 00880). */
  province?: string;
};

/** Whether the driver has the app connected: now, in the last 7 days, or not for 7 days. */
export type DriverConnectionFilter = 'online' | 'active_7d' | 'inactive_7d';
/** Completed trips: none yet, or at least one. */
export type DriverTripsFilter = 'none' | 'some';
/** When the driver signed up. */
export type DriverRegisteredFilter = 'last_7d' | 'last_30d';

export interface PanelDriverFilters {
  status?: string;
  /** A phone number, a name or a plate (see driverSearch). */
  search?: string;
  ratingMin?: number;
  vehicleType?: string;
  cityId?: string;
  /** A CUBA_PROVINCES value ('la_habana'). Drivers have no city, but most have a province. */
  province?: string;
  connection?: DriverConnectionFilter;
  trips?: DriverTripsFilter;
  registered?: DriverRegisteredFilter;
  tests?: TestAccountsFilter;
  /** Only the drivers on "Solo mensajería" (00781). */
  cargoOnly?: boolean;
}

const DAY_MS = 86_400_000;

export interface PanelRideDetail {
  ride: PanelRide;
  transitions: RideTransition[];
  transitionsUnavailable: boolean;
  /** The latest snapshot (final when there is one, else the estimate); null when there is none. */
  pricing: RidePricingSnapshot | null;
  /** The snapshot read failed: pricing is null, and the page says "No disponible". */
  pricingUnavailable: boolean;
  /** null when the lookup found nobody or failed: the page shows '—'. */
  customerInfo: { name: string; phone: string | null } | null;
  /** null when the ride has no driver, or when the lookup found nobody or failed. */
  driverInfo: { id: string; name: string; phone: string | null } | null;
}

export interface PanelDriverDocument {
  id: string;
  driver_id: string;
  document_type: string;
  uploaded_at: string;
  is_verified: boolean;
  verified_at: string | null;
  rejection_reason: string | null;
}

/** A driver who never completed a ride has this many days_since_last_ride (COALESCE in the view). */
export const CHURN_NEVER_RODE_DAYS = 999;

export interface PanelChurnRisk {
  driver_profile_id: string;
  /** CHURN_NEVER_RODE_DAYS when the driver never completed a ride. */
  days_since_last_ride: number | null;
  churn_risk_score: number | null;
  risk_level: string | null;
}

export interface PanelDriverDetail {
  profile: PanelDriverRow;
  documents: PanelDriverDocument[];
  scoreEvents: DriverScoreEvent[];
  documentsUnavailable: boolean;
  documentsIncomplete: boolean;
  scoreEventsUnavailable: boolean;
  /** null when the driver has no churn row, or when the read failed (see churnUnavailable). */
  churn: PanelChurnRisk | null;
  /** The churn read failed: the page says "No disponible". */
  churnUnavailable: boolean;
}

export interface PanelUserDetail {
  user: User;
  ridesAsCustomer: number | null;
  completedAsCustomer: number | null;
  canceledAsCustomer: number | null;
  totalSpentCup: number | null;
}

/** A type with some fields that a panel view leaves out. */
type WithHidden<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;
export type PanelDispute = WithHidden<RideDispute,
  'evidence_urls' | 'respondent_evidence_urls' | 'refund_amount_trc' | 'refund_transaction_id'
  | 'admin_notes' | 'ride_estimated_fare_trc' | 'ride_final_fare_trc'>;
export type PanelIncident = WithHidden<IncidentReport, 'evidence_urls' | 'resolution_notes'>;
export type PanelLostItem = WithHidden<LostItem, 'admin_notes' | 'return_location' | 'return_notes'>;

/** panel_lost_items, column by column: every lost_items column but the notes and the return arrangements (00663). */
const PANEL_LOST_ITEM_COLUMNS = 'id, ride_id, reporter_id, driver_id, description, category, photo_urls, status, driver_response, driver_found, return_fee_cup, resolved_by, created_at, updated_at, resolved_at';

export interface PanelIncidentDetail {
  incident: PanelIncident;
  /** null when the lookup found nobody or failed: the page shows the id instead. */
  reporter: { name: string; phone: string } | null;
  against: { name: string; phone: string } | null;
  resolver: { name: string; phone: string } | null;
  /** null when the incident has no ride, or when the read found nothing or failed (see rideUnavailable). */
  ride: { id: string; status: string; pickup_address: string; dropoff_address: string } | null;
  /** The ride summary read failed: ride is null, and the page says "No disponible". */
  rideUnavailable: boolean;
  /** null unless the incident reports a review and the read found it (see reviewUnavailable). */
  review: { id: string; rating: number; comment: string | null; is_visible: boolean; created_at: string } | null;
  /** The reported review read failed: review is null, and the page says "No disponible". */
  reviewUnavailable: boolean;
}

/** PostgREST answers 22P02 (invalid_text_representation) for an id that is not a uuid. */
const INVALID_TEXT_REPRESENTATION = '22P02';

/**
 * The main row of a detail page, read with maybeSingle(): null when there is no row or the id is
 * not a uuid (the page then says it was not found); any other error is thrown.
 */
function mainRow<T>(res: { data: unknown; error: { code?: string } | null }): T | null {
  if (res.error) {
    if (res.error.code === INVALID_TEXT_REPRESENTATION) return null;
    throw res.error;
  }
  return (res.data as T | null) ?? null;
}

function toListItem(row: PanelDriverRow): PanelDriverListItem {
  return {
    ...row,
    users: { full_name: row.full_name, phone: row.phone ?? '', email: row.email },
    // A bicycle has no plate.
    vehicles: row.vehicle_type
      ? [{ type: row.vehicle_type, plate_number: row.plate_number ?? '' }]
      : [],
  };
}

export interface ProductFailures {
  days: number;
  /** rides: rides in the period whose pickup or dropoff named the place; riders: distinct customers among them. */
  placesNotFound: { name: string; rides: number; riders: number; lastSeen: string; imported: number }[];
  pushOutcomes: { app: string; outcome: string; users: number }[];
  pushReach: { ridersActive: number; ridersReachable: number; driversActive: number; driversReachable: number };
  appVersions: { app: string; version: string | null; platform: string | null; installs: number }[];
  failedPayments: { reason: string; payments: number; lastSeen: string }[];
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
/** A timestamp the page can format: '' when it is missing or not a date, so the UI shows its dash. */
const timestamp = (v: unknown): string => {
  const s = str(v);
  return s !== null && !Number.isNaN(Date.parse(s)) ? s : '';
};
const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];

/** What get_product_failures() returns, typed; malformed entries are dropped. */
export function parseProductFailures(raw: unknown): ProductFailures {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const reach = (typeof r.push_reach === 'object' && r.push_reach !== null ? r.push_reach : {}) as Record<string, unknown>;
  return {
    days: num(r.days),
    placesNotFound: list(r.places_not_found)
      .filter((p) => typeof p.name === 'string')
      .map((p) => ({ name: p.name as string, rides: num(p.rides), riders: num(p.riders), lastSeen: timestamp(p.last_seen), imported: num(p.imported) })),
    pushOutcomes: list(r.push_outcomes)
      .filter((p) => typeof p.app === 'string' && typeof p.outcome === 'string')
      .map((p) => ({ app: p.app as string, outcome: p.outcome as string, users: num(p.users) })),
    pushReach: {
      ridersActive: num(reach.riders_active),
      ridersReachable: num(reach.riders_reachable),
      driversActive: num(reach.drivers_active),
      driversReachable: num(reach.drivers_reachable),
    },
    appVersions: list(r.app_versions)
      .filter((p) => typeof p.app === 'string')
      .map((p) => ({ app: p.app as string, version: str(p.version), platform: str(p.platform), installs: num(p.installs) })),
    failedPayments: list(r.failed_payments)
      .filter((p) => typeof p.reason === 'string')
      .map((p) => ({ reason: p.reason as string, payments: num(p.payments), lastSeen: timestamp(p.last_seen) })),
  };
}

/**
 * Every PanelRide field, in panel_rides' order: what a panel_ride_search GET selects, so the four
 * search columns (passenger_name/phone, driver_name/phone) never reach the response. The test marks
 * (TG-143) exist on panel_ride_search from 00784 on, and pickup_province (TG-33) from 00880 on.
 */
const PANEL_RIDE_FIELDS = [
  'id', 'created_at', 'status', 'customer_id', 'driver_id', 'service_type', 'city_id',
  'estimated_fare_cup', 'final_fare_cup', 'final_fare_trc', 'payment_method', 'pickup_address',
  'dropoff_address', 'promo_code_id', 'discount_amount_cup', 'shared_ride_discount_cup', 'dispatch_round',
  'ride_mode', 'is_scheduled', 'scheduled_at', 'accepted_at', 'driver_arrived_at', 'pickup_at',
  'arrived_at_destination_at', 'completed_at', 'canceled_at', 'canceled_by', 'canceled_by_role',
  'cancellation_reason', 'cancellation_reason_code', 'estimated_distance_m', 'actual_distance_m',
  'estimated_duration_s', 'actual_duration_s', 'wait_time_minutes', 'wait_time_charge_cup',
  'passenger_count', 'shared_ride', 'is_split', 'corporate_account_id', 'partner_place_id',
  'partner_discount_cup', 'tip_amount', 'surge_multiplier', 'driver_gps_status', 'searching_seen_at',
  'last_dispatched_at', 'payment_status', 'customer_is_test', 'driver_is_test',
  'pickup_province',
] as const satisfies readonly (keyof PanelRide)[];
// tsc fails here when PanelRide gains a field the list above does not have.
type MissingRideField = Exclude<keyof PanelRide, (typeof PANEL_RIDE_FIELDS)[number]>;
const PANEL_RIDE_FIELDS_COMPLETE: [MissingRideField] extends [never] ? true : MissingRideField = true;
void PANEL_RIDE_FIELDS_COMPLETE;
const without = (...missing: string[]) => PANEL_RIDE_FIELDS.filter(f => !missing.includes(f)).join(',');
const PANEL_RIDE_COLUMNS = without();
/** panel_ride_search before 00880: everything but the province of the pickup. */
const PANEL_RIDE_COLUMNS_WITHOUT_PROVINCE = without('pickup_province');
/** panel_ride_search before 00784: nor the two test-account marks. */
const PANEL_RIDE_COLUMNS_WITHOUT_TEST_MARKS = without('pickup_province', 'customer_is_test', 'driver_is_test');

const RIDE_SORT_KEYS = ['created_at', 'status', 'estimated_fare_cup'] as const;

/** Whether this search reads panel_ride_search (00776): any text but a blank or a #code. */
function usesRideSearchView(filters: PanelRideFilters): boolean {
  return panelRideSearch(filters.search).kind === 'text';
}

/** True when the province of the pickup is not in the panel views yet (00880 not applied). */
function missingProvinceColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  return (error?.code === '42703' || error?.code === 'PGRST204') && (error.message ?? '').includes('pickup_province');
}

/** The filters on columns that only the panel views have: applyRideListFilters also serves the rides table. */
function panelFilters<Q extends { eq(column: string, value: boolean | string): Q }>(query: Q, filters: PanelRideFilters): Q {
  const shown = filters.tests === 'hide' ? query.eq('customer_is_test', false) : query;
  return filters.province ? shown.eq('pickup_province', filters.province) : shown;
}

/** panel_rides with a blank search or an explicit #code; 'legacy' is the address/code fallback. */
function ridesQuery(filters: PanelRideFilters, head = false, mode: 'legacy' | 'panel' = 'panel') {
  const table = getSupabaseClient().from('panel_rides');
  if (head) return panelFilters(applyRideListFilters(table.select<string, Pick<PanelRide, 'id'>>('id', exactHead), filters, mode), filters);
  return panelFilters(applyRideListFilters(table.select<string, PanelRide>('*'), filters, mode), filters);
}

/** panel_ride_search (00776): the same rows as panel_rides, searchable by either party. */
function rideSearchQuery(filters: PanelRideFilters, head = false, columns = PANEL_RIDE_COLUMNS) {
  const table = getSupabaseClient().from('panel_ride_search');
  if (head) return panelFilters(applyRideListFilters(table.select<string, Pick<PanelRide, 'id'>>('id', exactHead), filters, 'panel'), filters);
  return panelFilters(applyRideListFilters(table.select<string, PanelRide>(columns), filters, 'panel'), filters);
}

/** Only the new relation missing (00776 not applied yet, or the schema cache not reloaded). */
function isMissingRideSearchView(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  if (!e || (e.code !== 'PGRST205' && e.code !== '42P01')) return false;
  return typeof e.message !== 'string' || e.message.includes('panel_ride_search');
}

function testFilterUnavailable(): AppError {
  return new AppError('The filter without test accounts is not available yet', 'TEST_FILTER_UNAVAILABLE', 409);
}

/** A list read with the test-account filter on the schema before 00777: the page says it is not available. */
async function withTestFilter<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (missingTestAccountColumn(error as { code?: string; message?: string })) throw testFilterUnavailable();
    throw error;
  }
}

function driversQuery(filters: PanelDriverFilters, now: number, head = false, subset?: 'online' | 'pending') {
  const table = getSupabaseClient().from('panel_driver_profiles');
  let query = head ? table.select('id', exactHead) : table.select('*');
  if (filters.status && filters.status !== 'all') query = query.eq('status', filters.status);
  const search = filters.search ? driverSearch(filters.search) : null;
  if (search?.kind === 'phone') query = query.ilike('phone', search.pattern);
  if (search?.kind === 'text') query = query.or(search.or);
  if (filters.ratingMin !== undefined && filters.ratingMin > 0) query = query.gte('rating_avg', filters.ratingMin);
  if (filters.cityId) query = query.eq('city_id', filters.cityId);
  if (filters.province) query = query.eq('province', filters.province);
  if (filters.vehicleType) query = query.eq('vehicle_type', filters.vehicleType);
  if (filters.cargoOnly) query = query.eq('cargo_only', true);

  const sevenDaysAgo = new Date(now - 7 * DAY_MS).toISOString();
  // "Online now" needs a recent heartbeat too, as the home's count (get_admin_dashboard_metrics, 00737).
  if (filters.connection === 'online' || subset === 'online') {
    query = query
      .eq('is_online', true)
      .gte('last_heartbeat_at', new Date(now - DRIVER_SIGNAL_MAX_AGE_MS).toISOString());
  }
  // last_heartbeat_at is never null on driver_profiles (measured 2026-11-27), so lt() misses nobody.
  if (filters.connection === 'active_7d') query = query.gte('last_heartbeat_at', sevenDaysAgo);
  if (filters.connection === 'inactive_7d') query = query.lt('last_heartbeat_at', sevenDaysAgo);
  // total_rides_completed is the maintained counter (NOT NULL DEFAULT 0); total_rides is legacy.
  if (filters.trips === 'none') query = query.eq('total_rides_completed', 0);
  if (filters.trips === 'some') query = query.gt('total_rides_completed', 0);
  if (filters.registered === 'last_7d') query = query.gte('created_at', sevenDaysAgo);
  if (filters.registered === 'last_30d') {
    query = query.gte('created_at', new Date(now - 30 * DAY_MS).toISOString());
  }
  if (subset === 'pending') query = query.eq('status', 'under_review');
  if (filters.tests === 'hide') query = query.eq('is_test', false);
  return query;
}

export const panelReadService = {
  getDriversPage(options: PanelPageOptions<PanelDriverFilters>) {
    return withTestFilter(readPage(driversQuery(options.filters ?? {}, options.now ?? Date.now()), options,
      ['created_at', 'status', 'rating_avg'], row => toListItem(row as unknown as PanelDriverRow)));
  },

  getDriversTotal(filters: PanelDriverFilters = {}, signal?: AbortSignal, now = Date.now(), subset?: 'online' | 'pending') {
    return exactTotal(() => driversQuery(filters, now, true, subset), signal);
  },

  /**
   * A text search reads panel_ride_search. While 00776 is missing it reads panel_rides by address
   * or code once more and says so (limitedSearch): its count stays unknown. While 00784 is missing
   * the view has no test-account marks: results come without them, and tests=hide is unavailable.
   * While 00880 is missing results come without the province, and filtering by it is an error.
   */
  async getRidesPage(options: PanelPageOptions<PanelRideFilters>): Promise<PanelPageResult<PanelRide>> {
    const filters = options.filters ?? {};
    if (!usesRideSearchView(filters)) return withTestFilter(readPage<PanelRide>(ridesQuery(filters), options, RIDE_SORT_KEYS));
    try {
      return await readPage<PanelRide>(rideSearchQuery(filters), options, RIDE_SORT_KEYS);
    } catch (error) {
      if (missingTestAccountColumn(error as { code?: string; message?: string })) {
        if (filters.tests === 'hide') throw testFilterUnavailable();
        return readPage<PanelRide>(rideSearchQuery(filters, false, PANEL_RIDE_COLUMNS_WITHOUT_TEST_MARKS), options, RIDE_SORT_KEYS);
      }
      if (!filters.province && missingProvinceColumn(error as { code?: string; message?: string })) {
        return withTestFilter(readPage<PanelRide>(rideSearchQuery(filters, false, PANEL_RIDE_COLUMNS_WITHOUT_PROVINCE), options, RIDE_SORT_KEYS));
      }
      if (!isMissingRideSearchView(error)) throw error;
      const page = await withTestFilter(readPage<PanelRide>(ridesQuery(filters, false, 'legacy'), options, RIDE_SORT_KEYS));
      return { ...page, limitedSearch: true };
    }
  },

  getRidesTotal(filters: PanelRideFilters = {}, signal?: AbortSignal) {
    return exactTotal(() => (usesRideSearchView(filters) ? rideSearchQuery(filters, true) : ridesQuery(filters, true)), signal);
  },

  /** Whether the panel numbers already leave out test accounts (00777 applied); null when unknown. */
  testAccountsExcluded(signal?: AbortSignal) {
    return testAccountsExcluded(signal);
  },

  /**
   * The latest rides, for the home: panel_rides, with the admin list's filters. Without the province,
   * which the home does not show and the base would work out for every ride, every 30 seconds.
   */
  async getRides(filters: PanelRideFilters = {}, page = 0, pageSize = 20): Promise<PanelRide[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const query = applyRideListFilters(
      supabase
        .from('panel_rides')
        .select(PANEL_RIDE_COLUMNS_WITHOUT_PROVINCE)
        .order('created_at', { ascending: false })
        .range(from, from + pageSize - 1),
      filters,
    );

    const { data, error } = await query;
    if (error) throw error;
    return data as unknown as PanelRide[];
  },

  /** The drivers list: panel_driver_profiles, with the admin list's filters. */
  async getDrivers(page = 0, pageSize = 20, filters: PanelDriverFilters = {}): Promise<PanelDriverListItem[]> {
    const from = page * pageSize;
    const query = driversQuery(filters, Date.now())
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);
    const { data, error } = await query;
    if (error) throw error;
    return (data as PanelDriverRow[]).map(toListItem);
  },

  /** How many approved drivers are on "Solo mensajería", or null when it cannot be read (before 00781). */
  async countCargoOnlyDrivers(): Promise<number | null> {
    const { count, error } = await getSupabaseClient()
      .from('panel_driver_profiles')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved')
      .eq('cargo_only', true);
    return error ? null : count;
  },

  /**
   * A ride for marketing: no chat, no delivery code or photos, no coordinates. null when there is no
   * such ride. The timeline must load (an empty one would claim the ride never moved); the price
   * snapshot and the two people are extras the page can do without.
   */
  async getRideDetail(rideId: string): Promise<PanelRideDetail | null> {
    const supabase = getSupabaseClient();
    const [rideRes, transitionsRes, pricingRes] = await Promise.all([
      supabase.from('panel_rides').select('*').eq('id', rideId).maybeSingle(),
      optionalRead(supabase.from('ride_transitions').select('*').eq('ride_id', rideId).order('created_at', { ascending: true }).order('id', { ascending: true })),
      optionalRead(supabase.from('ride_pricing_snapshots').select('*').eq('ride_id', rideId)
        .order('created_at', { ascending: false }).limit(1).maybeSingle()),
    ]);
    const ride = mainRow<PanelRide>(rideRes);
    if (!ride) return null;

    const [custRes, driverRes] = await Promise.all([
      optionalRead(supabase.from('users').select('full_name, phone').eq('id', ride.customer_id).maybeSingle()),
      ride.driver_id
        ? optionalRead(supabase.from('panel_driver_profiles').select('id, full_name, phone').eq('id', ride.driver_id).maybeSingle())
        : Promise.resolve({ data: null, error: null }),
    ]);
    const cust = custRes.data as { full_name: string; phone: string | null } | null;
    const drv = driverRes.data as { id: string; full_name: string; phone: string | null } | null;
    return {
      ride,
      transitions: transitionsRes.error ? [] : (transitionsRes.data as RideTransition[]) ?? [],
      transitionsUnavailable: !!transitionsRes.error,
      pricing: pricingRes.error ? null : ((pricingRes.data as RidePricingSnapshot | null) ?? null),
      pricingUnavailable: pricingRes.error != null,
      customerInfo: cust ? { name: cust.full_name, phone: cust.phone } : null,
      driverInfo: drv ? { id: drv.id, name: drv.full_name, phone: drv.phone } : null,
    };
  },

  /**
   * A driver for marketing: no wallet, files, selfies, contract, identity or earnings. null when
   * there is no such driver. Auxiliary failures carry availability flags, so an unread section never
   * claims there are no documents, score events or churn data.
   */
  async getDriverDetail(driverId: string): Promise<PanelDriverDetail | null> {
    const supabase = getSupabaseClient();
    const profile = mainRow<PanelDriverRow>(
      await supabase.from('panel_driver_profiles').select('*').eq('id', driverId).maybeSingle(),
    );
    if (!profile) return null;

    const [docsRes, eventsRes, churnRes] = await Promise.all([
      optionalRead(supabase.from('panel_driver_documents').select('*', { count: 'exact' }).eq('driver_id', driverId)
        .order('uploaded_at', { ascending: false }).order('id', { ascending: false }).limit(100)),
      // driver_score_events.driver_id references users(id): it is the profile's user_id, not its id.
      optionalRead(supabase.from('driver_score_events').select('*').eq('driver_id', profile.user_id)
        .order('created_at', { ascending: false }).limit(20)),
      optionalRead(supabase.from('panel_driver_churn_risk').select('*').eq('driver_profile_id', driverId).maybeSingle()),
    ]);
    // The most recent document per type, as the admin page shows (re-uploads leave old rows).
    const latest = new Map<string, PanelDriverDocument>();
    for (const doc of (docsRes.data as PanelDriverDocument[]) ?? []) {
      if (!latest.has(doc.document_type)) latest.set(doc.document_type, doc);
    }
    return {
      profile,
      documents: Array.from(latest.values()),
      documentsUnavailable: !!docsRes.error,
      documentsIncomplete: !!docsRes.error || docsRes.count == null || docsRes.count > (docsRes.data?.length ?? 0),
      scoreEventsUnavailable: !!eventsRes.error,
      scoreEvents: (eventsRes.data as DriverScoreEvent[]) ?? [],
      churn: churnRes.error ? null : ((churnRes.data as PanelChurnRisk | null) ?? null),
      churnUnavailable: churnRes.error != null,
    };
  },

  /**
   * A user for marketing: no wallet, transfers or penalties. null when there is no such user. Exact counts fail independently without claiming zero rides.
   */
  async getUserDetail(userId: string): Promise<PanelUserDetail | null> {
    const supabase = getSupabaseClient();
    const user = mainRow<User>(await supabase.from('users').select('*').eq('id', userId).maybeSingle());
    if (!user) return null;
    const count = async (status?: string) => {
      let query = supabase.from('panel_rides').select('id', { count: 'exact', head: true }).eq('customer_id', userId);
      if (status) query = query.eq('status', status);
      const result = await optionalRead(query);
      return result.error ? null : result.count ?? null;
    };
    const [ridesAsCustomer, completedAsCustomer, canceledAsCustomer] = await Promise.all([count(), count('completed'), count('canceled')]);
    return { user, ridesAsCustomer, completedAsCustomer, canceledAsCustomer, totalSpentCup: null };
  },

  getRecentRidesForUser(userId: string, page = 0) { return recentRecordRides('customer_id', userId, page); },
  getRecentRidesForDriver(driverProfileId: string, page = 0) { return recentRecordRides('driver_id', driverProfileId, page); },

  /** Independent of churn's sentinel and of recent-history pagination. */
  async getLastCompletedRideForDriver(driverProfileId: string): Promise<{ id: string; completed_at: string | null } | null> {
    const { data, error } = await getSupabaseClient().from('panel_rides').select('id,completed_at')
      .eq('driver_id', driverProfileId).eq('status', 'completed')
      .order('completed_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false })
      .limit(1).maybeSingle();
    if (error) throw error;
    return data;
  },

  /** Disputes without evidence, refunds or admin notes. */
  async getDisputes(params?: { status?: string; limit?: number }): Promise<PanelDispute[]> {
    const supabase = getSupabaseClient();
    let query = supabase.from('panel_ride_disputes').select('*')
      .order('created_at', { ascending: false }).limit(params?.limit ?? 50);
    if (params?.status) query = query.eq('status', params.status);
    const { data, error } = await query;
    if (error) throw error;
    return data as PanelDispute[];
  },

  /** Incident reports without evidence or resolution notes. */
  async getIncidentPage(status: string | undefined, page: number, pageSize: number) {
    let query = getSupabaseClient().from('panel_incident_reports').select('*');
    if (status && status !== 'all') query = query.eq('status', status);
    return readPage<PanelIncident>(query, { page, pageSize }, ['created_at']);
  },

  /**
   * An incident for marketing: no evidence or resolution notes. null when there is no such incident.
   * The names, the ride summary and the reported review are extras the page can do without; a
   * failed ride or review read is flagged so the page says "No disponible" instead of "no ride".
   */
  async getIncidentDetail(id: string): Promise<PanelIncidentDetail | null> {
    const supabase = getSupabaseClient();
    const incident = mainRow<PanelIncident>(
      await supabase.from('panel_incident_reports').select('*').eq('id', id).maybeSingle(),
    );
    if (!incident) return null;

    const userIds = [incident.reported_by, incident.against_user_id, incident.resolved_by]
      .filter((v): v is string => Boolean(v));
    const userMap: Record<string, { name: string; phone: string }> = {};
    if (userIds.length > 0) {
      const { data: users } = await supabase.from('users').select('id, full_name, phone').in('id', userIds);
      for (const u of (users ?? []) as { id: string; full_name: string; phone: string }[]) {
        userMap[u.id] = { name: u.full_name, phone: u.phone };
      }
    }
    let ride: PanelIncidentDetail['ride'] = null;
    let rideUnavailable = false;
    if (incident.ride_id) {
      const { data: r, error: rideError } = await supabase.from('panel_rides')
        .select('id, status, pickup_address, dropoff_address').eq('id', incident.ride_id).maybeSingle();
      rideUnavailable = rideError != null;
      ride = rideError ? null : ((r as PanelIncidentDetail['ride']) ?? null);
    }
    let review: PanelIncidentDetail['review'] = null;
    let reviewUnavailable = false;
    if (incident.type === 'review_abuse' && incident.review_id) {
      const { data: rev, error: reviewError } = await supabase.from('reviews')
        .select('id, rating, comment, is_visible, created_at').eq('id', incident.review_id).maybeSingle();
      reviewUnavailable = reviewError != null;
      review = reviewError ? null : ((rev as PanelIncidentDetail['review']) ?? null);
    }
    return {
      incident,
      reporter: userMap[incident.reported_by] ?? null,
      against: incident.against_user_id ? (userMap[incident.against_user_id] ?? null) : null,
      resolver: incident.resolved_by ? (userMap[incident.resolved_by] ?? null) : null,
      ride,
      rideUnavailable,
      review,
      reviewUnavailable,
    };
  },

  /**
   * Lost items without the internal notes or the return arrangements (panel_lost_items, 00663).
   * Mirrors lostItemService.getAllLostItems: marketing has no policy on lost_items itself.
   */
  async getLostItems(options: { status?: LostItemStatus; limit?: number } = {}): Promise<PanelLostItem[]> {
    const { status, limit = 100 } = options;
    let query = getSupabaseClient().from('panel_lost_items').select(PANEL_LOST_ITEM_COLUMNS);
    if (status) query = query.eq('status', status);
    const { data, error } = await query.order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    return (data ?? []) as PanelLostItem[];
  },

  /** The "Fallas del producto" section of Reportes (00663). */
  async getProductFailures(days: number): Promise<ProductFailures> {
    const { data, error } = await getSupabaseClient().rpc('get_product_failures', { p_days: days });
    if (error) throw error;
    return parseProductFailures(data);
  },
};
