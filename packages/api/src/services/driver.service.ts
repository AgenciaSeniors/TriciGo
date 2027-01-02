// ============================================================
// TriciGo — Driver Service
// Driver-specific operations: onboarding, status, trips.
// ============================================================

import { RIDE_COLUMNS, readRideWithGuest, type ProjectedRide } from './_ride-projection';
import type {
  DriverProfile,
  DriverMatchPreferences,
  DriverDocument,
  DriverPeakHourCell,
  DriverAcceptanceTrendDay,
  DriverPerformanceTrendDay,
  DriverActiveWorkSession,
  DriverWorkAdherenceDay,
  CancellationPenalty,
  Vehicle,
  VehicleType,
  PackageCategory,
  Ride,
  CompleteRideResult,
  ServiceTypeSlug,
  PaymentMethod,
  SelfieCheck,
} from '@tricigo/types';
import type { DriverOfferPause, DriverStatus, RideStatus } from '@tricigo/types';
import { isVehicleDocument, logger } from '@tricigo/utils';
import { AppError, isServerUnavailable } from '../errors';
import { getSupabaseClient } from '../client';
import { storageSafeFileName, uploadFileFromUri } from './_storage-upload';
import { isMissingRpc } from './_ops-rpc';
import { averageOfferResponseSeconds, DEFAULT_OFFER_TTL_S, exemptCancellationOrFilter, tripRates, type AcceptedOfferTimes } from './_driver-stats';
import { callOpsRpc } from './_ops-rpc';
import { withPromoSubsidy } from './_promo-subsidy';
import { notificationService } from './notification.service';

/** 00697: driver_finish_ride closed and charged the ride. */
export interface FinishRideCompleted {
  status: 'completed';
  finished_via: NonNullable<Ride['finished_via']>;
  final_fare_cup: number;
  payment_method: PaymentMethod;
  cash_amount_cup: number;
  wallet_amount_cup: number;
}

/** 00697: the trail did not prove the trip; the passenger has to confirm it. */
export interface FinishRideAwaitingRider {
  status: 'awaiting_rider';
  requested_at: string;
}

/**
 * 00731: what the versioned trip actions add to the answer, read in the same transaction as the
 * action. The driver app applies a ride snapshot only when its version is newer than the last one
 * it applied (TG-96). Absent when the server does not have 00731 yet, and null when the caller
 * cannot read the ride.
 */
export interface RideVersionFields {
  ride_version?: number | null;
  ride_status?: RideStatus | null;
}

export type FinishRideResult = (FinishRideCompleted | FinishRideAwaitingRider) & RideVersionFields;

/** TG-160 (00783): what a gated arrival answers about the current request. Absent without 00783. */
export interface ArrivalGateFields {
  request_id?: string | null;
  requested_at?: string | null;
  answer?: 'pending' | 'rejected' | null;
  rejection_id?: string | null;
  /** Destination only. */
  deadline?: string | null;
  remaining_s?: number | null;
}

/** TG-160 (00783): get_destination_arrival_eligibility, read by the driver sheet. */
export interface DestinationArrivalEligibility {
  manualEnabled: boolean;
  eligible: boolean;
  reason: string;
  requestId: string | null;
  target: 'pickup' | 'destination' | null;
  answer: 'pending' | 'rejected' | 'confirmed' | null;
  rejectionId: string | null;
  remainingS: number | null;
  rideVersion: number | null;
  rideStatus: string | null;
}

/** Versioned trip actions the server answered PGRST202 for (00731 not applied): not asked again. */
const missingVersionedRpcs = new Set<string>();

/**
 * Calls the versioned trip action of 00731, or the plain one while the server does not have it.
 * The plain one answers the same, without ride_version and ride_status.
 */
async function rpcWithVersion(
  supabase: ReturnType<typeof getSupabaseClient>,
  versioned: string,
  plain: string,
  args: Record<string, unknown>,
): Promise<{ data: unknown; error: { message?: string; code?: string; details?: string } | null; status?: number }> {
  if (!missingVersionedRpcs.has(versioned)) {
    const res = await supabase.rpc(versioned, args);
    if ((res.error as { code?: string } | null)?.code !== 'PGRST202') return res;
    missingVersionedRpcs.add(versioned);
  }
  return supabase.rpc(plain, args);
}

/** Test seam: forget which versioned actions the server lacked. */
export function __resetVersionedRpcs(): void {
  missingVersionedRpcs.clear();
}

/**
 * Whether GoTrue currently holds a session. Session-only calls check this FIRST:
 * without one, supabase-js sends the publishable key as the bearer (role `anon`)
 * and RLS rejects the write with a message that means nothing to a driver —
 * "permission denied for function current_user_role" in the "Conectarme" toast
 * on 2026-09-21, while the server-side session was intact all along. When the
 * SDK cannot even answer, let the request go and surface the real error.
 */
async function hasSession(supabase: ReturnType<typeof getSupabaseClient>): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession();
    return Boolean(data?.session);
  } catch {
    return true;
  }
}

/** PostgREST surfaces an RLS/GRANT failure as SQLSTATE 42501. With a session, a
 *  driver writing his own row never hits it; without one it is the symptom. */
function isPermissionDenied(error: { code?: string; message?: string } | null | undefined): boolean {
  return error?.code === '42501' || /permission denied/i.test(error?.message ?? '');
}

/**
 * What a periodic push reports (TG-77): 'sent' once the RPC went through, 'no_session' when it was
 * skipped for lack of a session. A skip is not a success: the driver app keeps retrying the
 * position until the server took one.
 */
export type DriverPushResult = 'sent' | 'no_session';

let warnedNoSession = false;
/** Periodic pushes (heartbeat, position) simply skip without a session: the
 *  background task fires every ~55 s and each anonymous attempt is a wasted
 *  401 (25 of them in 23 minutes on 2026-09-21). Logged once per process. */
async function skipWithoutSession(supabase: ReturnType<typeof getSupabaseClient>, what: string): Promise<boolean> {
  if (await hasSession(supabase)) return false;
  if (!warnedNoSession) {
    warnedNoSession = true;
    logger.warn(`[driver.service] ${what} skipped: no auth session in memory`);
  }
  return true;
}

import { transformRideCoordinates } from './_ride-coordinates';

/**
 * 00745: why a reviewer rejected a vehicle is in vehicle_review_notes, which
 * only its driver reads (a passenger reads the vehicle row of his rides, so the
 * note is not on it). Fills `review_reason` of the rejected ones. Without the
 * note (an error, the table not there yet) the card says "Rechazado" alone.
 */
async function withReviewNotes(vehicles: Vehicle[]): Promise<Vehicle[]> {
  const rejected = vehicles
    .filter((v) => v.review_status === 'rejected' || v.sport_status === 'rejected')
    .map((v) => v.id);
  if (rejected.length === 0) return vehicles;
  const sportToo = vehicles.some((v) => v.sport_status === 'rejected');
  // 00856: the sport reason is a column of its own; before the migration only the review reason.
  const { data, error } = await getSupabaseClient()
    .from('vehicle_review_notes')
    .select(sportToo ? 'vehicle_id, review_reason, sport_review_reason' : 'vehicle_id, review_reason')
    .in('vehicle_id', rejected);
  if (error || !data) {
    if (error) logger.warn('[driverService] vehicle review notes not read', { code: error.code });
    return vehicles;
  }
  type Note = { vehicle_id: string; review_reason: string | null; sport_review_reason?: string | null };
  const notes = new Map((data as unknown as Note[]).map((n) => [n.vehicle_id, n]));
  return vehicles.map((v) => {
    const n = notes.get(v.id);
    if (!n) return v;
    return {
      ...v,
      ...(v.review_status === 'rejected' ? { review_reason: n.review_reason ?? null } : {}),
      ...(v.sport_status === 'rejected' ? { sport_reason: n.sport_review_reason ?? null } : {}),
    };
  });
}

/** 00856 not applied yet: the columns the server does not have are left out and the rest saved. */
function withoutMissing<T extends object>(row: T, error: { code?: string; message?: string } | null | undefined): T | null {
  for (const column of ['has_plate', 'sport_status'] as const) {
    if (column in row && isMissingColumn(error, column)) {
      const { [column]: _dropped, ...rest } = row as Record<string, unknown>;
      return rest as T;
    }
  }
  return null;
}

// 00650 and 00745: the vehicle and document guards, and the vehicle choice,
// refuse with a Spanish MESSAGE and a code in DETAIL. Surface that reason
// instead of the generic error toast.
const DRIVER_GUARD_CODES = new Set([
  'vehicle_add_after_approval',
  'vehicle_active_locked',
  'vehicle_owner_locked',
  'vehicle_change_during_ride',
  'vehicle_change_while_suspended',
  'document_path_not_own',
  // 00745
  'vehicle_limit',
  'vehicle_removed',
  'vehicle_plate_placeholder',
  'vehicle_plate_required',
  'vehicle_add_while_suspended',
  'vehicle_change_while_online',
  'vehicle_not_approved',
  'vehicle_in_use_elsewhere',
  'document_vehicle_not_own',
  'vehicle_not_found',
  'driver_online',
  'driver_on_ride',
  'pilot_needs_moto',
  // 00781: a bicycle only does deliveries and carries up to 15 kg.
  'bicycle_cargo_required',
  'bicycle_weight_limit',
]);

/** PostgREST does not know this column yet (its migration is not applied). */
function isMissingColumn(error: { code?: string; message?: string } | null | undefined, column: string): boolean {
  return !!error && error.code === 'PGRST204' && (error.message ?? '').includes(`'${column}'`);
}

/**
 * The row an insert left, when the app chose its id. An insert can land and its answer get lost
 * (Cuban connections): the retry, with the same id, then fails on the taken id or on a limit the
 * first one filled. Whatever the error was, a row with that id means it is saved. RLS shows a
 * driver only his own rows, so an id taken by someone else finds nothing.
 */
async function savedRow<T>(table: 'vehicles' | 'driver_documents', id: string | undefined): Promise<T | null> {
  if (!id) return null;
  const { data } = await getSupabaseClient().from(table).select('*').eq('id', id).maybeSingle();
  return (data as T | null) ?? null;
}

/** uploadDocument's one attempt: the file, then its row. */
async function saveDocument(
  driverId: string,
  documentType: string,
  filePath: string,
  fileName: string,
  mimeType: string,
  vehicleId: string | undefined,
  documentId: string | undefined,
): Promise<DriverDocument> {
  const supabase = getSupabaseClient();

  // Upload file to Supabase Storage (RN-safe via FormData — see _storage-upload.ts).
  // Every upload gets its own object: keyed by the bare file name, a re-upload
  // of the same photo replaced the object behind a row the admin had already
  // approved. storage-upload ignores upsert under driver-docs/ (create-only,
  // TG-25) and answers a retry of this same call that finds its own object
  // with success; older functions still need the flag for that retry.
  // The key's file part is cleaned (storageSafeFileName); the row keeps the original name.
  const storagePath = `driver-docs/${driverId}/${documentType}/${documentId ?? Date.now()}-${storageSafeFileName(fileName)}`;
  await uploadFileFromUri('driver-documents', storagePath, filePath, {
    fileName,
    mimeType,
    upsert: true,
  });

  // Create document record
  const row = {
    ...(documentId ? { id: documentId } : {}),
    driver_id: driverId,
    document_type: documentType,
    storage_path: storagePath,
    file_name: fileName,
    mime_type: mimeType,
  };
  let { data, error } = await supabase
    .from('driver_documents')
    .insert(vehicleId ? { ...row, vehicle_id: vehicleId } : row)
    .select()
    .single();
  if (error && vehicleId && isMissingColumn(error, 'vehicle_id')) {
    // 00745 not applied yet: the server ties the document to the vehicle once it is.
    ({ data, error } = await supabase.from('driver_documents').insert(row).select().single());
  }
  if (error) throw driverGuardError(error) ?? error;
  return data as DriverDocument;
}

/** The vehicle choice and removal (00745): the server's reason, or "not deployed yet". */
function vehicleRpcError(error: { code?: string; message?: string; details?: string | null }): Error {
  if (isMissingRpc(error)) {
    return new AppError('Choosing and removing vehicles is not deployed yet', 'VEHICLES_UNAVAILABLE', 503);
  }
  return driverGuardError(error) ?? (error as Error);
}

/** What set_current_vehicle answers. */
export interface CurrentVehicleChange {
  vehicle_id: string;
  changed: boolean;
  expired_offers: number;
}

/** What remove_my_vehicle answers. */
export interface VehicleRemoval {
  vehicle_id: string;
  removed: boolean;
  was_chosen?: boolean;
}

function driverGuardError(error: { message?: string; details?: string | null }): AppError | null {
  if (error.details && DRIVER_GUARD_CODES.has(error.details) && error.message) {
    return new AppError(error.message, error.details.toUpperCase(), 400);
  }
  return null;
}

/**
 * Ceiling for the courtesy round-trips that run BEFORE accept_ride_v2.
 *
 * Nothing that is merely nice-to-have may outlive the offer window. Offers
 * live `offer_ttl_seconds` (60s in prod); a preflight that hangs longer than
 * this is strictly worse than skipping it, because accept_ride_v2 — the call
 * that actually takes the ride — never gets to run.
 */
export const ACCEPT_PREFLIGHT_TIMEOUT_MS = 3000;

export const driverService = {
  /**
   * Get the driver profile for the current user.
   */
  async getProfile(userId: string): Promise<DriverProfile | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_profiles')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    return data as DriverProfile | null;
  },

  /**
   * Why the caller's own driver application was rejected, as the operator wrote it in the panel, or
   * null when it is not rejected or has no reason (00822). admin_actions, where the reason lives, is
   * only for admins. Throws when it could not be read, so a screen keeps what it already shows.
   */
  async getMyRejectionReason(): Promise<string | null> {
    const { data, error } = await getSupabaseClient().rpc('get_my_driver_rejection_reason');
    if (error) throw error;
    return typeof data === 'string' && data.trim() ? data.trim() : null;
  },

  /**
   * Resilient profile fetch used by the app's boot/routing logic.
   *
   * `getProfile` collapses two very different outcomes into `null`/throw:
   *   - the row is genuinely absent (a brand-new applicant), and
   *   - the fetch FAILED (network timeout, transient DB error, token race).
   * Routing that treats both as "no profile → onboarding" wrongly bounces an
   * already-approved driver back into the registration form when their fetch
   * merely fails — very common on flaky Cuban connectivity.
   *
   * This returns a discriminated result so the caller can tell them apart, and
   * retries transient failures before giving up. A genuine `null` (row absent,
   * no error) is returned immediately as `{ ok: true, profile: null }` and is
   * NOT retried.
   */
  async getProfileResilient(
    userId: string,
    opts?: { retries?: number; delayMs?: number; timeoutMs?: number },
  ): Promise<{ ok: true; profile: DriverProfile | null } | { ok: false; error: unknown }> {
    const retries = opts?.retries ?? 3;
    const delayMs = opts?.delayMs ?? 600;
    const timeoutMs = opts?.timeoutMs ?? 8000;
    let lastError: unknown = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // Time-box each attempt so a hung getProfile (flaky network / stalled
        // socket) fails fast into the retry/spinner path instead of stalling the
        // whole boot. The auth hook used to withTimeout(getProfile); that
        // fail-fast lives here now that the profile layer is getProfileResilient.
        const profile = await Promise.race([
          this.getProfile(userId),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`getProfile timed out after ${timeoutMs}ms`)),
              timeoutMs,
            );
          }),
        ]);
        // Success — includes a genuine `null` (row absent). Do not retry.
        return { ok: true, profile };
      } catch (error) {
        lastError = error;
        if (attempt < retries && delayMs > 0) {
          // Linear-ish backoff; keeps the app on a spinner, not the reg form.
          await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
        }
      } finally {
        // Always clear the timeout timer so a fast success/failure never leaks a
        // pending timer (which would keep the process — and vitest — alive).
        if (timer) clearTimeout(timer);
      }
    }

    logger.warn('[driverService] getProfileResilient exhausted retries', { userId });
    return { ok: false, error: lastError };
  },

  /**
   * Create initial driver profile (start onboarding).
   */
  async createProfile(userId: string): Promise<DriverProfile> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_profiles')
      .insert({
        user_id: userId,
        status: 'pending_verification' as DriverStatus,
        is_online: false,
        rating_avg: 5.0,
        total_rides: 0,
        total_rides_completed: 0,
      })
      .select()
      .single();
    if (error) throw error;
    return data as DriverProfile;
  },

  /**
   * Upload a verification document.
   */
  async uploadDocument(
    driverId: string,
    documentType: string,
    filePath: string,
    fileName: string,
    mimeType: string = 'image/jpeg',
    /** 00745: the vehicle of a registration, a vehicle photo or an operating license. */
    vehicleId?: string,
    /**
     * The id of the new document, chosen by the caller: the same in every retry of one photo, which
     * then has one object and one row even if an answer got lost. Without it, every call is new.
     */
    documentId?: string,
  ): Promise<DriverDocument> {
    try {
      return await saveDocument(driverId, documentType, filePath, fileName, mimeType, vehicleId, documentId);
    } catch (err) {
      const saved = await savedRow<DriverDocument>('driver_documents', documentId);
      if (saved) return saved;
      throw err;
    }
  },

  /**
   * Get all documents for a driver.
   */
  async getDocuments(driverId: string): Promise<DriverDocument[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_documents')
      .select('*')
      .eq('driver_id', driverId)
      .order('uploaded_at', { ascending: false });
    if (error) throw error;
    return data as DriverDocument[];
  },

  /**
   * The vehicle the driver works with (his chosen vehicle, `is_active`), with the reason of a mark or
   * a review that was refused: "Editar vehículo" opens it from here and from the list.
   */
  async getVehicle(driverId: string): Promise<Vehicle | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('vehicles')
      .select('*')
      .eq('driver_id', driverId)
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? (await withReviewNotes([data as Vehicle]))[0]! : null;
  },

  /**
   * 00745: the driver's vehicles that are not deleted, the chosen one first,
   * then the oldest first. Before 00745 is applied (no `removed_at`), the
   * chosen vehicle alone.
   */
  async getVehicles(driverId: string): Promise<Vehicle[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('vehicles')
      .select('*')
      .eq('driver_id', driverId)
      .is('removed_at', null)
      .order('is_active', { ascending: false })
      .order('created_at', { ascending: true });
    if (error) {
      if (error.code === '42703') {
        const chosen = await driverService.getVehicle(driverId);
        return chosen ? [chosen] : [];
      }
      throw error;
    }
    return withReviewNotes((data ?? []) as Vehicle[]);
  },

  /**
   * 00745: work with this vehicle (his, approved, not deleted), only offline
   * and without a ride in progress. The pending offers expire.
   */
  async setCurrentVehicle(vehicleId: string): Promise<CurrentVehicleChange> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('set_current_vehicle', { p_vehicle_id: vehicleId });
    if (error) throw vehicleRpcError(error);
    return data as CurrentVehicleChange;
  },

  /**
   * 00745: delete a vehicle. The row stays for the rides that used it. The
   * chosen one only offline and without a ride in progress.
   */
  async removeVehicle(vehicleId: string): Promise<VehicleRemoval> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('remove_my_vehicle', { p_vehicle_id: vehicleId });
    if (error) throw vehicleRpcError(error);
    return data as VehicleRemoval;
  },

  /**
   * Register a vehicle for the driver. After approval it waits for its own
   * review and is not chosen (00745). With an `id` chosen by the caller, a retry
   * after an answer that got lost returns the vehicle already registered, with
   * the fields it was registered with.
   */
  async registerVehicle(
    vehicle: Omit<Vehicle, 'id' | 'created_at' | 'updated_at'> & { id?: string },
  ): Promise<Vehicle> {
    const supabase = getSupabaseClient();
    let { data, error } = await supabase
      .from('vehicles')
      .insert(vehicle)
      .select()
      .single();
    // 00745 / 00856 not applied yet: no "Sin chapa" or sport mark without their columns.
    for (let row = withoutMissing(vehicle, error); error && row; row = withoutMissing(row, error)) {
      ({ data, error } = await supabase.from('vehicles').insert(row).select().single());
    }
    if (error) {
      const saved = await savedRow<Vehicle>('vehicles', vehicle.id);
      if (saved) return saved;
      throw driverGuardError(error) ?? error;
    }
    return data as Vehicle;
  },

  /**
   * "Solo mensajería" (00781): only deliveries, or rides and deliveries. Throws an AppError whose
   * code is the server's reason: cargo_only_requires_cargo, bicycle_cargo_only, busy, not_a_driver.
   */
  async setCargoOnly(on: boolean): Promise<void> {
    await callOpsRpc('set_my_cargo_only', { p_on: on }, 'CARGO_ONLY_UNAVAILABLE');
  },

  /**
   * Whether the server takes bicycles: 00782, the last of the TG-4 migrations (it lets a bicycle go
   * without a plate in the multi-vehicle model), adds bicycles_supported(). Before it, a bicycle
   * chosen in the app fails when the vehicle is saved, after the driver uploaded his documents. Any
   * error answers false: the option stays off.
   */
  async isBicycleSupported(): Promise<boolean> {
    try {
      const { error } = await getSupabaseClient().rpc('bicycles_supported');
      if (error) logger.info(`[driver.service] bicycles not available yet: ${error.code ?? ''} ${error.message}`);
      return !error;
    } catch (err) {
      logger.info(`[driver.service] bicycle support check failed: ${String(err)}`);
      return false;
    }
  },

  /**
   * The vehicle chosen during sign-up, before the vehicle row exists: the follow-up of an unfinished
   * sign-up must not ask a cyclist for a license (00781). Best effort, it never blocks the form.
   */
  async saveSignupVehicleType(driverId: string, type: VehicleType): Promise<void> {
    const { error } = await getSupabaseClient()
      .from('driver_profiles')
      .update({ signup_vehicle_type: type })
      .eq('id', driverId);
    if (error) logger.warn(`[driver.service] signup vehicle type not saved: ${error.message}`);
  },

  /**
   * Update vehicle cargo/delivery settings.
   */
  async updateVehicleCargo(vehicleId: string, updates: {
    accepts_cargo: boolean;
    max_cargo_weight_kg?: number | null;
    max_cargo_length_cm?: number | null;
    max_cargo_width_cm?: number | null;
    max_cargo_height_cm?: number | null;
    accepted_cargo_categories?: PackageCategory[];
  }): Promise<Vehicle> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('vehicles')
      .update(updates)
      .eq('id', vehicleId)
      .select()
      .single();
    // 00745: a vehicle deleted meanwhile answers vehicle_removed.
    if (error) throw driverGuardError(error) ?? error;
    return data as Vehicle;
  },

  /**
   * Update vehicle details (type, make, model, year, color, plate, capacity, photo).
   */
  async updateVehicle(vehicleId: string, updates: {
    type?: VehicleType;
    make?: string;
    model?: string;
    year?: number;
    color?: string;
    plate_number?: string;
    capacity?: number;
    photo_url?: string | null;
    /** 00745: false for a moto or triciclo without a plate. */
    has_plate?: boolean;
    /** 00856: 'pending' asks for the Moto Deportiva mark (an approved one stays), null takes it off. */
    sport_status?: 'pending' | null;
  }): Promise<Vehicle> {
    const supabase = getSupabaseClient();
    let { data, error } = await supabase
      .from('vehicles')
      .update(updates)
      .eq('id', vehicleId)
      .select()
      .single();
    // 00745 / 00856 not applied yet: save the rest.
    for (let row = withoutMissing(updates, error); error && row; row = withoutMissing(row, error)) {
      ({ data, error } = await supabase.from('vehicles').update(row).eq('id', vehicleId).select().single());
    }
    if (error) throw driverGuardError(error) ?? error;
    return data as Vehicle;
  },

  /**
   * Submit driver profile for verification.
   *
   * `termsAccepted` stamps driver_profiles.terms_accepted_at (00405) in
   * the SAME update as the status change, so the contract trigger sees
   * it already set. The column may not exist yet (migration pending) —
   * acceptance tracking must never block onboarding, so on a
   * column-missing error we retry with the status change alone.
   */
  async submitForVerification(driverId: string, opts?: { termsAccepted?: boolean }): Promise<DriverProfile> {
    const supabase = getSupabaseClient();
    const update: Record<string, unknown> = { status: 'under_review' as DriverStatus };
    if (opts?.termsAccepted) update.terms_accepted_at = new Date().toISOString();
    // The row comes back with the write: it is the proof that the application
    // was sent, without a second read that can fail (TG-72). A write that
    // reached no row is an error here, not a sent application.
    const { data, error } = await supabase
      .from('driver_profiles')
      .update(update)
      .eq('id', driverId)
      .select()
      .single();
    if (error && opts?.termsAccepted && /column|schema cache/i.test(error.message)) {
      const { data: retried, error: retryErr } = await supabase
        .from('driver_profiles')
        .update({ status: 'under_review' as DriverStatus })
        .eq('id', driverId)
        .select()
        .single();
      if (retryErr) throw retryErr;
      return retried as DriverProfile;
    }
    if (error) throw error;
    return data as DriverProfile;
  },

  /**
   * Update driver personal information (identity, address, province, municipality, criminal record).
   * Called during onboarding to save extended personal data.
   */
  async updatePersonalInfo(
    driverId: string,
    info: {
      identity_number?: string;
      address?: string;
      province?: string;
      municipality?: string;
      has_criminal_record?: boolean;
      criminal_record_details?: string;
    },
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('driver_profiles')
      .update(info)
      .eq('id', driverId);
    if (error) throw error;
  },

  /**
   * Toggle online/offline status.
   */
  async setOnlineStatus(
    driverId: string,
    isOnline: boolean,
    location?: { latitude: number; longitude: number },
  ): Promise<void> {
    const supabase = getSupabaseClient();

    // No session → nothing below can succeed, and the RLS error it would
    // produce is unreadable. Same code the zero-rows branch below throws, so
    // the UI has ONE case to translate.
    if (!(await hasSession(supabase))) {
      logger.warn('[setOnlineStatus] no auth session; refusing to write as anon', { driverId, isOnline });
      throw new Error('session_expired');
    }

    // 00495: going online requires a registered active vehicle. The DB trigger
    // enforces this authoritatively; this pre-check surfaces a clean error
    // instead of the raw trigger exception (and avoids a wasted round-trip).
    //
    // Only throw when the query SUCCEEDED and returned no row. Previously we
    // ignored `error` and treated any null `data` as "no vehicle", so a
    // transient failure of this SELECT (flaky network, a one-off
    // RLS/PostgREST error, a 401 on an expired access token) misfired as
    // "register your vehicle" even for drivers who have one. On failure, fall
    // through and let the authoritative DB trigger decide — it raises the same
    // error code (`driver_has_no_active_vehicle_for_online`) for a genuinely
    // vehicle-less driver, so the friendly message is preserved either way.
    //
    // Caveat: the trigger's online guard sits BELOW its `is_admin()` early
    // return (00495:47 vs :65), so for a user who is BOTH admin and driver
    // this pre-check is the only online-vehicle gate. No such user exists in
    // prod today; if that changes, move the guard above the bypass to match
    // how the approval guard is already placed.
    if (isOnline) {
      const { data: activeVehicle, error: vehicleErr } = await supabase
        .from('vehicles')
        .select('id')
        .eq('driver_id', driverId)
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();
      if (vehicleErr) {
        // Deliberately non-fatal — but log it, otherwise the next recurrence
        // of this bug is undiagnosable from the app.
        logger.warn('[setOnlineStatus] vehicle pre-check failed; deferring to DB trigger', {
          driverId,
          code: vehicleErr.code,
          message: vehicleErr.message,
        });
      } else if (!activeVehicle) {
        // Zero rows is ambiguous. The `vehicles` RLS policy (v_select) matches
        // on auth.uid(); when the session is gone entirely, supabase-js falls
        // back to the publishable key (role `anon`), the policy filters the row
        // out, and PostgREST answers 200 with an EMPTY result and NO error. That
        // is an auth problem, not a missing vehicle — reporting it as "register
        // your vehicle" is exactly the false positive this fix exists to remove.
        // Re-checked here, not only at the top: the early check lets the
        // request go when the SDK could not answer, and this is the point
        // where a missing session becomes indistinguishable from a missing
        // vehicle. Same helper: an unanswerable lookup reports the vehicle.
        if (!(await hasSession(supabase))) {
          logger.warn('[setOnlineStatus] vehicle pre-check returned no rows with no session', {
            driverId,
          });
          throw new Error('session_expired');
        }
        throw new Error('driver_has_no_active_vehicle_for_online');
      }
    }

    const updates: Record<string, unknown> = { is_online: isOnline };
    if (!isOnline) {
      // A person ending the shift. tg_driver_profiles_shift_intent clears the
      // cron's mark (00540) only when is_online changes; a driver the system
      // already took offline goes false -> false and kept it, so a heartbeat
      // still in flight put him back online against his choice.
      updates.auto_offline_at = null;
    }
    if (location) {
      updates.current_location = `POINT(${location.longitude} ${location.latitude})`;
    }
    // `.select('id')` so we can tell "wrote the row" from "matched nothing".
    // The dp_update_own RLS policy is `user_id = auth.uid() OR is_admin()`; if
    // the session degrades to role `anon`, this UPDATE matches ZERO rows and
    // PostgREST answers 204 with NO error. Without this check the call resolves,
    // the app paints "Estás en línea", and the driver sits there offline in the
    // DB receiving no offers at all — a silent failure that costs them money.
    const { data: updated, error } = await supabase
      .from('driver_profiles')
      .update(updates)
      .eq('id', driverId)
      .select('id');
    if (error) {
      // Belt and braces for a stale in-memory session that still left as anon.
      if (isPermissionDenied(error)) {
        logger.warn('[setOnlineStatus] write rejected as anon', { driverId, isOnline, code: error.code });
        throw new Error('session_expired');
      }
      // 00745: the chosen vehicle is not approved, or its plate is online in
      // another account: the server's Spanish reason.
      throw driverGuardError(error) ?? error;
    }
    if (!updated || updated.length === 0) {
      logger.warn('[setOnlineStatus] update affected zero rows', { driverId, isOnline });
      throw new Error('session_expired');
    }
  },

  /**
   * Update driver location.
   */
  async updateLocation(
    driverId: string,
    latitude: number,
    longitude: number,
    heading?: number,
    _activeRideId?: string,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('driver_profiles')
      .update({
        current_location: `POINT(${longitude} ${latitude})`,
        current_heading: heading ?? null,
      })
      .eq('id', driverId);
    if (error) throw error;
    // AUD2-003 (privacy, audit 2026-06-20 pass 2): removed the public GPS broadcasts to
    // `driver-location-{driverId}` and `ride-driver-location-{rideId}`. Those broadcast channels were
    // UNAUTHENTICATED (any client could subscribe to a predictable id and track a driver's live GPS)
    // AND already dead: every consumer (web + mobile) polls the RLS-gated `get_driver_position` RPC
    // (BUG-277 polling architecture). The driver_profiles update above is the source of truth.
  },

  /**
   * BUG-275: atomic driver position update — one RPC call instead of two
   * separate POSTs (driver_profiles UPDATE + ride_location_events INSERT).
   * Cuts the per-second request rate in half, which on Cloudflare-fronted
   * Supabase eliminates the random POST failures observed during active
   * trips at high GPS sample rates.
   */
  async updateDriverPosition(params: {
    driverId: string;
    latitude: number;
    longitude: number;
    heading?: number;
    speed?: number;
    rideId?: string;
  }): Promise<DriverPushResult> {
    const supabase = getSupabaseClient();
    if (await skipWithoutSession(supabase, 'update_driver_position')) return 'no_session';
    const { error } = await supabase.rpc('update_driver_position', {
      p_driver_id: params.driverId,
      p_latitude: params.latitude,
      p_longitude: params.longitude,
      p_heading: params.heading ?? null,
      p_speed: params.speed ?? null,
      p_ride_id: params.rideId ?? null,
    });
    if (error) throw new Error(error.message || JSON.stringify(error));
    return 'sent';
  },

  /**
   * The driver's active pause of offers after cancelling a ride (00726, TG-64): null when there is
   * none, undefined when it could not be read (keep what the app knows). The banner is a hint: the
   * server enforces the pause.
   */
  async getMyOfferPause(): Promise<DriverOfferPause | null | undefined> {
    try {
      const { data, error } = await getSupabaseClient().rpc('get_my_offer_pause');
      if (error) return undefined;
      const r = data as Record<string, unknown> | null;
      if (!r || typeof r.paused_until !== 'string') return null;
      return { paused_until: r.paused_until, strike: r.strike == null ? null : Number(r.strike) };
    } catch {
      return undefined;
    }
  },

  /**
   * Send heartbeat to keep driver marked as online.
   * Called every 60s by the driver app. Stale drivers (no heartbeat for 3min)
   * are marked offline by the mark_stale_drivers_offline() pg_cron function.
   *
   * It does not throw when the server fails: the next beat covers it. Whoever
   * depends on this one (the heartbeat also gives a released ride back, 00686)
   * reads what it returns.
   */
  async sendHeartbeat(driverId: string): Promise<DriverPushResult | 'failed'> {
    const supabase = getSupabaseClient();
    if (await skipWithoutSession(supabase, 'driver_heartbeat')) return 'no_session';
    const { error } = await supabase.rpc('driver_heartbeat', { p_driver_id: driverId });
    return error ? 'failed' : 'sent';
  },

  /**
   * The answer to the silent keepalive nudge (00694). The server sends it after 5 minutes without
   * a heartbeat, when the phone has probably stopped the app; the woken app answers with the
   * heartbeat and, when it could read one, the position. Falls back to a plain heartbeat while the
   * server does not have driver_keepalive (PGRST202).
   */
  async answerKeepalive(
    driverId: string,
    position: { latitude: number; longitude: number } | null,
  ): Promise<DriverPushResult> {
    const supabase = getSupabaseClient();
    if (await skipWithoutSession(supabase, 'driver_keepalive')) return 'no_session';
    const { error } = await supabase.rpc('driver_keepalive', {
      p_driver_id: driverId,
      p_latitude: position?.latitude ?? null,
      p_longitude: position?.longitude ?? null,
    });
    if (!error) return 'sent';
    if (error.code === 'PGRST202') {
      await supabase.rpc('driver_heartbeat', { p_driver_id: driverId });
      return 'sent';
    }
    throw new Error(error.message || JSON.stringify(error));
  },

  /**
   * Accept a ride request.
   * Snapshots the driver's custom per-km rate and recalculates the fare
   * using the driver's rate (or platform default if not set).
   */
  async acceptRide(rideId: string, driverId: string): Promise<Ride> {
    const supabase = getSupabaseClient();

    // Single atomic RPC: authorization + offer validation + heartbeat check
    // + active-ride check + fare calculation + ride/offer mutations.
    // See migration 00142_accept_ride_v2.sql. Prior versions did 3 RLS-gated
    // SELECTs BEFORE the RPC, which could fail (offer expired, network) and
    // leave the driver with a misleading error while the RPC never fired.
    const { data: result, error: rpcError } = await supabase.rpc('accept_ride_v2', {
      p_ride_id: rideId,
      p_driver_id: driverId,
    });

    if (rpcError) throw rpcError;

    logger.info('[Accept] RPC v2 result', {
      ride_id: rideId,
      result: result?.success ? 'ok' : result?.error,
      idempotent: result?.idempotent || false,
    });

    if (result?.error) {
      // Idempotent path is reported as success: true with idempotent: true.
      // Surface the raw RPC payload on the Error object so callers can
      // distinguish 'insufficient_balance' (and pull balance_trc /
      // required_trc) from generic failures without re-parsing strings.
      const err = new Error(String(result.error)) as Error & {
        rpcError?: string;
        rpcPayload?: Record<string, unknown>;
      };
      err.rpcError = String(result.error);
      err.rpcPayload = result as Record<string, unknown>;
      throw err;
    }

    // Fetch the updated ride to return (RLS now passes because driver_id = self)
    const { data: updatedRide, error: fetchErr } = await readRideWithGuest((columns) => supabase
      .from('rides')
      .select<string, ProjectedRide>(columns)
      .eq('id', rideId)
      .single());
    if (fetchErr) throw fetchErr;

    // Convert PostGIS geography (WKB hex) to { latitude, longitude } GeoPoint
    // objects so RideMapView can render pickup/dropoff markers + auto-fit
    // camera to the route. Without this, `activeTrip.pickup_location` would
    // be a raw WKB string and the map renders empty (no pins, no bounds).
    // Other driver.service.ts methods already do this — accept path was
    // missed in the v2 refactor.
    const acceptedRide = transformRideCoordinates(updatedRide as Record<string, unknown>);

    // Notify customer — delivery-specific message (non-blocking)
    if (acceptedRide.ride_mode === 'cargo') {
      notificationService.notifyUser(
        acceptedRide.customer_id,
        'Conductor asignado a tu envío',
        'Un conductor va en camino a recoger tu paquete',
        { ride_id: rideId, type: 'delivery_accepted' },
      ).catch(() => { /* non-blocking */ });
    }

    return acceptedRide;
  },

  /**
   * Update ride status (driver-side transitions).
   * For completion, use completeRide() instead.
   */
  async updateRideStatus(
    rideId: string,
    status: RideStatus,
    opts?: { driverLat?: number; driverLng?: number; confirmFar?: boolean },
  ): Promise<{
    success: boolean;
    gated?: boolean;
    reason?: string;
    distance_m?: number;
    target?: string;
    threshold_m?: number;
    rider_bypass_used?: boolean;
    offline_trail_used?: boolean;
    trail_arrived_at?: string;
    far_from_pin_override?: boolean;
  } & ArrivalGateFields & RideVersionFields> {
    if (status === 'completed') {
      throw new Error('Use completeRide() for ride completion');
    }

    const supabase = getSupabaseClient();

    // BUG-244: route through update_ride_status_v2 RPC for proximity gate
    // on arrived_at_pickup / arrived_at_destination. Other transitions
    // pass through unchanged.
    // p_no_gps_mode is deliberately NOT sent. The RPC still declares it (with a
    // default) so installed builds that pass it keep resolving, but the body has
    // never read it — see migration 00522. The broken-GPS path is the separate
    // rider-consent flow: reportGpsUnavailable -> rider_respond_to_gps_unavailable
    // -> driver_gps_status='rider_consented', which update_ride_status_v2 honours.
    // p_confirm_far (00537) is only included when true so builds talking to a
    // backend without the param keep resolving the 5-arg signature.
    const { data, error, status: httpStatus } = await rpcWithVersion(supabase, 'update_ride_status_versioned', 'update_ride_status_v2', {
      p_ride_id: rideId,
      p_new_status: status,
      p_driver_lat: opts?.driverLat ?? null,
      p_driver_lng: opts?.driverLng ?? null,
      ...(opts?.confirmFar ? { p_confirm_far: true } : {}),
    });
    if (error && isServerUnavailable(error, httpStatus)) {
      throw new AppError(error.message || 'server unavailable', 'SERVER_UNAVAILABLE', 503);
    }
    if (error) {
      // 00537: the RPC signals machine-readable outcomes in DETAIL (PostgREST
      // exposes it as error.details): 'too_far_for_bypass' | 'gps_required'.
      // Throw a typed AppError so the caller can branch on the code (far-pin
      // override modal) instead of string-matching the Spanish message.
      const detail = (error as { details?: string }).details;
      const code =
        detail === 'too_far_for_bypass' ? 'TOO_FAR_FOR_BYPASS'
        : detail === 'gps_required' ? 'GPS_REQUIRED'
        : 'RIDE_STATUS_UPDATE_FAILED';
      throw new AppError(
        error.message || JSON.stringify(error),
        code,
        400,
        { detail: detail ?? null },
      );
    }
    const result = data as {
      success: boolean;
      gated?: boolean;
      reason?: string;
      distance_m?: number;
      target?: string;
      threshold_m?: number;
      rider_bypass_used?: boolean;
      offline_trail_used?: boolean;
      trail_arrived_at?: string;
      far_from_pin_override?: boolean;
      new_status?: string;
    } & ArrivalGateFields & RideVersionFields;
    // If gated, the caller decides what to do (show "rider confirm?" prompt)
    if (result?.gated) {
      return result;
    }

    // Delivery-specific notifications. Not awaited: the step is done once the RPC answered, and
    // on a slow line a second request here doubled the driver's wait (TG-76: "Llegué" spun for a
    // minute with the arrival already saved).
    const msgs: Record<string, { title: string; body: string }> = {
      arrived_at_pickup: { title: 'Conductor en punto de recogida', body: 'El conductor llegó al punto de recogida de tu paquete' },
      in_progress: { title: 'Tu paquete está en camino', body: 'El conductor recogió tu paquete y va en camino al destino' },
    };
    const msg = msgs[status];
    if (msg) {
      void Promise.resolve(
        supabase
          .from('rides')
          .select('customer_id, ride_mode')
          .eq('id', rideId)
          .single(),
      ).then(({ data: rideData }) => {
        if (rideData?.ride_mode !== 'cargo') return;
        return notificationService.notifyUser(
          rideData.customer_id,
          msg.title,
          msg.body,
          { ride_id: rideId, type: `delivery_${status}` },
        );
      }).catch(() => { /* non-blocking */ });
    }
    return result;
  },

  /**
   * 00697 "Ya terminé el viaje". The server proves the trip from the GPS trail and charges it, or
   * answers 'awaiting_rider' when the passenger has to confirm. Business refusals come back as
   * AppError codes FINISH_<ERROR> (FINISH_NO_TRAIL_PROOF, FINISH_RIDER_REJECTED, FINISH_TOO_SOON,
   * FINISH_NEEDS_RIDER, FINISH_RIDE_CHANGED, ...) with the rest of the answer in `details`
   * (reason, status, retry_after_s, sqlstate). A deadlock with another call on the same ride
   * (40P01) is FINISH_RETRY: nothing was charged and the same tap can be sent again. Any other
   * network or PostgREST failure is thrown as is.
   */
  async finishRide(
    rideId: string,
    expectedStatus: RideStatus,
    opts?: { cashFallback?: boolean },
  ): Promise<FinishRideResult> {
    const supabase = getSupabaseClient();
    const { data, error } = await rpcWithVersion(supabase, 'driver_finish_ride_versioned', 'driver_finish_ride', {
      p_ride_id: rideId,
      p_expected_status: expectedStatus,
      p_cash_fallback: opts?.cashFallback ?? false,
    });
    if (error) {
      if ((error as { code?: string }).code === '40P01') {
        throw new AppError(error.message || 'deadlock detected', 'FINISH_RETRY', 409);
      }
      throw new Error(error.message || JSON.stringify(error));
    }
    const result = (data ?? {}) as Record<string, unknown>;
    if (typeof result.error === 'string') {
      const { error: code, ...details } = result as { error: string } & Record<string, unknown>;
      throw new AppError(code, `FINISH_${code.toUpperCase()}`, 400, details);
    }
    return result as unknown as FinishRideResult;
  },

  /**
   * TG-160 (00783): whether the audited destination arrival can be offered now. Read-only. Any
   * failure, a missing RPC or a malformed answer is null: the app then hides the manual action.
   * The action is shown only when the server says manual_enabled is true (the switch) and eligible.
   */
  async getDestinationArrivalEligibility(rideId: string): Promise<DestinationArrivalEligibility | null> {
    try {
      const { data, error } = await getSupabaseClient().rpc('get_destination_arrival_eligibility', { p_ride_id: rideId });
      if (error || !data || typeof data !== 'object') return null;
      const r = data as Record<string, unknown>;
      if (typeof r.error === 'string') return null;
      const text = (v: unknown) => (typeof v === 'string' ? v : null);
      return {
        manualEnabled: r.manual_enabled === true,
        eligible: r.eligible === true,
        reason: text(r.reason) ?? 'unknown',
        requestId: text(r.request_id),
        target: r.target === 'pickup' || r.target === 'destination' ? r.target : null,
        answer: r.answer === 'pending' || r.answer === 'rejected' || r.answer === 'confirmed' ? r.answer : null,
        rejectionId: text(r.rejection_id),
        remainingS: typeof r.remaining_s === 'number' ? r.remaining_s : null,
        rideVersion: typeof r.ride_version === 'number' ? r.ride_version : null,
        rideStatus: text(r.ride_status),
      };
    } catch {
      return null;
    }
  },

  /**
   * TG-160 (00783): the driver attests, after 60 s of rider silence, that the passenger reached
   * the destination. It records the arrival only; it never completes the ride or charges anyone.
   * Refusals are AppError codes ARRIVAL_MANUAL_<ERROR> (..._TOO_SOON, ..._RIDER_REJECTED,
   * ..._MANUAL_ARRIVAL_DISABLED, ..._REQUEST_CHANGED, ..._GPS_REQUIRED, ...). A missing RPC is
   * ARRIVAL_MANUAL_UNAVAILABLE.
   */
  async manualDestinationArrival(
    rideId: string,
    requestId: string,
    position: { latitude: number; longitude: number },
  ): Promise<{ success: true; ride_status: string; ride_version: number | null; replayed: boolean }> {
    const { data, error } = await getSupabaseClient().rpc('driver_manual_destination_arrival', {
      p_ride_id: rideId,
      p_request_id: requestId,
      p_driver_lat: position.latitude,
      p_driver_lng: position.longitude,
    });
    if (error) {
      if (error.code === 'PGRST202') throw new AppError('manual arrival unavailable', 'ARRIVAL_MANUAL_UNAVAILABLE', 503);
      throw new Error(error.message || JSON.stringify(error));
    }
    const r = (data ?? {}) as Record<string, unknown>;
    if (typeof r.error === 'string') {
      const { error: code, ...details } = r as { error: string } & Record<string, unknown>;
      throw new AppError(code, `ARRIVAL_MANUAL_${code.toUpperCase()}`, 409, details);
    }
    if (r.success !== true || typeof r.ride_status !== 'string') {
      throw new AppError('unexpected manual arrival answer', 'ARRIVAL_MANUAL_FAILED', 502);
    }
    return {
      success: true,
      ride_status: r.ride_status,
      ride_version: typeof r.ride_version === 'number' ? r.ride_version : null,
      replayed: r.replayed === true,
    };
  },

  /**
   * BUG-246: driver reports their GPS as unavailable for this ride.
   * Backend flips ride.driver_gps_status to 'unavailable' which triggers
   * a rider-side modal asking for consent to continue.
   */
  async reportGpsUnavailable(rideId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase.rpc('report_driver_gps_unavailable', {
      p_ride_id: rideId,
    });
    if (error) throw new Error(error.message || JSON.stringify(error));
  },

  /**
   * BUG-246: driver reports GPS recovered. Best-effort: only flips back
   * to 'healthy' if rider hasn't already consented (preserves audit trail).
   */
  async reportGpsRecovered(rideId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase.rpc('report_driver_gps_recovered', {
      p_ride_id: rideId,
    });
    if (error) throw new Error(error.message || JSON.stringify(error));
  },

  /**
   * Complete a ride with final fare calculation and payment processing.
   * Calls complete_ride_and_pay PL/pgSQL function atomically.
   */
  async completeRide(params: {
    rideId: string;
    driverId: string;
    actualDistanceM: number;
    actualDurationS: number;
  }): Promise<CompleteRideResult & RideVersionFields> {
    const supabase = getSupabaseClient();
    const { data, error } = await rpcWithVersion(supabase, 'complete_ride_and_pay_versioned', 'complete_ride_and_pay', {
      p_ride_id: params.rideId,
      p_driver_id: params.driverId,
      p_actual_distance_m: params.actualDistanceM,
      p_actual_duration_s: params.actualDurationS,
    });
    if (error) throw new Error(error.message || JSON.stringify(error));
    return data as CompleteRideResult & RideVersionFields;
  },

  /**
   * BUG-222: driver justifies why their route exceeded 1.3× the estimate.
   * Called from the post-completion modal when excess_distance_uncharged_m > 0.
   */
  async setExcessDistanceReason(rideId: string, reason: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase.rpc('set_excess_distance_reason', {
      p_ride_id: rideId,
      p_reason: reason,
    });
    if (error) throw new Error(error.message || JSON.stringify(error));
  },

  /**
   * Get the active trip for the driver.
   */
  async getActiveTrip(driverId: string): Promise<Ride | null> {
    const supabase = getSupabaseClient();
    const activeStatuses: RideStatus[] = [
      'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination',
    ];

    const { data, error } = await readRideWithGuest((columns) => supabase
      .from('rides')
      .select<string, ProjectedRide>(columns)
      .eq('driver_id', driverId)
      .in('status', activeStatuses)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle());
    if (error) throw error;
    if (!data) return null;
    return transformRideCoordinates(data as Record<string, unknown>);
  },

  /**
   * One ride, in any status, in a single request (rideService.getRideWithDriver makes up to four,
   * one after the other: too many for a read-back with a time limit on a slow line). Null when the
   * driver cannot read it; a failed read throws.
   */
  async getTripById(rideId: string): Promise<Ride | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await readRideWithGuest((columns) => supabase
      .from('rides')
      .select<string, ProjectedRide>(columns)
      .eq('id', rideId)
      .maybeSingle());
    if (error) throw error;
    if (!data) return null;
    return transformRideCoordinates(data as Record<string, unknown>);
  },

  /**
   * Get trip history for the driver.
   */
  async getTripHistory(
    driverId: string,
    page = 0,
    pageSize = 20,
  ): Promise<Ride[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('rides')
      .select<string, ProjectedRide>(RIDE_COLUMNS)
      .eq('driver_id', driverId)
      // Disputed: a completed trip under review (createDispute sets it,
      // resolving the dispute sets it back to completed).
      .in('status', ['completed', 'canceled', 'disputed'])
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return (data ?? []).map((r) => transformRideCoordinates(r as Record<string, unknown>));
  },

  /**
   * Get completed trip history for a driver within a date range.
   */
  async getTripHistoryByDateRange(
    driverId: string,
    startDate: string,
    endDate: string,
  ): Promise<Ride[]> {
    const supabase = getSupabaseClient();
    // Join the final pricing snapshot so the earnings screen can show
    // the *actual* server-recorded commission (from migration 00112)
    // instead of recomputing `fare * current_rate` client-side. The
    // recomputation was wrong whenever the commission rate had been
    // changed between the ride's completion and the query — old rides
    // showed rates they weren't actually billed at. Reading the
    // snapshot is the source of truth.
    // tip_amount: add_tip credits the whole tip to the driver's tricicoin and
    // never rewrites final_fare_cup, so tripNetEarnings adds it on top.
    const { data, error } = await supabase
      .from('rides')
      .select('id, status, created_at, completed_at, final_fare_cup, estimated_fare_cup, final_fare_trc, tip_amount, discount_amount_cup, shared_ride_discount_cup, actual_distance_m, actual_duration_s, service_type, payment_method, pickup_address, dropoff_address, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, ride_pricing_snapshots(snapshot_type, commission_amount)')
      .eq('driver_id', driverId)
      // A disputed trip was paid when it completed, and a dispute refund comes
      // out of platform_revenue (process_dispute_refund), never out of the
      // driver's wallet: its earnings stay in the period while the dispute is
      // open. completed_at and the final snapshot do not change.
      .in('status', ['completed', 'disputed'])
      .gte('completed_at', startDate)
      .lte('completed_at', endDate)
      .order('completed_at', { ascending: false })
      .limit(200);
    if (error) throw error;
    // Flatten the nested final-snapshot into a top-level
    // `commission_amount` field so callers don't need to deal with the
    // array. `ride_pricing_snapshots` is 1:N (estimate + final), so
    // pick the `final` row.
    return withPromoSubsidy((data ?? []).map((r) => {
      const snaps = (r as Record<string, unknown>).ride_pricing_snapshots as
        | Array<{ snapshot_type?: string; commission_amount?: number }>
        | null
        | undefined;
      const finalSnap = snaps?.find((s) => s.snapshot_type === 'final');
      return transformRideCoordinates({
        ...(r as Record<string, unknown>),
        ride_pricing_snapshots: undefined,
        commission_amount: finalSnap?.commission_amount ?? null,
      });
    }));
  },

  /** TG-36: what TriciGo paid the driver for the discounts of these trips (the home screen's Hoy and Ayer). */
  withPromoSubsidy,

  /**
   * Get filtered trip history for the driver.
   */
  async getTripHistoryFiltered(params: {
    driverId: string;
    page?: number;
    pageSize?: number;
    status?: ('completed' | 'canceled' | 'disputed')[];
    serviceType?: ServiceTypeSlug;
    paymentMethod?: PaymentMethod;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<Ride[]> {
    const supabase = getSupabaseClient();
    const page = params.page ?? 0;
    const pageSize = params.pageSize ?? 20;
    const from = page * pageSize;
    const to = from + pageSize - 1;

    // BUG-fare-display-parity: join `ride_pricing_snapshots` to flatten
    // the snapshotted `commission_amount` onto each ride row. Without
    // it the trips list falls back to `fare × live_commission_rate`,
    // which drifts whenever platform_config.commission_rate changes
    // after a ride completes. Mirrors the join in `getRideHistoryFiltered`
    // (line 640) which already does this for the home earnings counter.
    let query = supabase
      .from('rides')
      .select<string, ProjectedRide>(RIDE_COLUMNS + ', ride_pricing_snapshots(snapshot_type, commission_amount)')
      .eq('driver_id', params.driverId);

    // Status filter. A disputed trip is a completed one under review: without
    // it a trip left the driver's history as soon as the rider opened a dispute.
    const statuses = params.status ?? ['completed', 'canceled', 'disputed'];
    query = query.in('status', statuses);

    // Service type filter
    if (params.serviceType) {
      query = query.eq('service_type', params.serviceType);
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

    const { data, error } = await query
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    // Flatten the nested final-snapshot into a top-level `commission_amount`
    // field so `tripNetEarnings()` can prefer the snapshot over a recalc.
    return withPromoSubsidy((data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      const snaps = row.ride_pricing_snapshots as
        | Array<{ snapshot_type?: string; commission_amount?: number }>
        | null
        | undefined;
      const finalSnap = snaps?.find((s) => s.snapshot_type === 'final');
      return transformRideCoordinates({
        ...row,
        ride_pricing_snapshots: undefined,
        commission_amount: finalSnap?.commission_amount ?? null,
      });
    }));
  },

  // ==================== AUTO-ACCEPT ====================

  /**
   * Enable or disable auto-accept for incoming rides.
   *
   * INERT — has no callers, and enabling it would change nothing. No
   * database function reads `driver_profiles.auto_accept_enabled`
   * (verified against production 2026-07): dispatch creates a
   * `ride_offers` row and waits for the driver either way. Nothing
   * auto-accepts on their behalf.
   *
   * Kept because the column and this setter are the natural place to
   * build on if auto-accept is ever implemented, but do NOT wire a
   * settings toggle to it as-is — that would give drivers a switch that
   * silently does nothing, which is exactly the problem the 2026-07
   * settings audit was cleaning up.
   */
  async setAutoAccept(driverId: string, enabled: boolean): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('driver_profiles')
      .update({ auto_accept_enabled: enabled })
      .eq('id', driverId);
    if (error) throw error;
  },

  /**
   * Check if a driver is eligible for auto-accept (>=50 rides, >=4.5 rating).
   */
  async isEligibleForAutoAccept(driverId: string): Promise<boolean> {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from('driver_profiles')
      // total_rides_completed is the MAINTAINED counter (incremented by
      // complete_ride_and_pay). total_rides is a legacy cache that nothing
      // keeps in sync — reading it lets a drifted driver bypass the 50-ride
      // gate (e.g. legacy=120 while real completed=7).
      .select('total_rides_completed, rating_avg')
      .eq('id', driverId)
      .single();
    if (!data) return false;
    return (data.total_rides_completed ?? 0) >= 50 && (data.rating_avg ?? 0) >= 4.5;
  },

  // ==================== BREAK MODE ====================

  /**
   * Set break status for a driver.
   * A driver on break stays "online" but won't receive ride requests.
   */
  async setBreakStatus(driverId: string, isOnBreak: boolean): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('driver_profiles')
      .update({ is_on_break: isOnBreak })
      .eq('id', driverId);
    if (error) throw error;
  },

  // ==================== ELIGIBILITY ====================

  /**
   * Whether an admin left this driver without offers for money owed. The server no longer
   * decides it on its own (00833): accept_ride_v2 asks for the commission of each ride.
   */
  async getEligibilityStatus(driverId: string): Promise<{
    is_eligible: boolean;
    negative_since: string | null;
  }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_profiles')
      .select('is_financially_eligible, negative_balance_since')
      .eq('id', driverId)
      .single();
    if (error) throw error;
    return {
      is_eligible: data?.is_financially_eligible ?? true,
      negative_since: data?.negative_balance_since ?? null,
    };
  },

  /**
   * Accept a ride with eligibility check.
   *
   * Historically this made a pre-RPC `check_accept_ride_eligibility` call
   * based on the is_financially_eligible flag.
   * Migration 00153 moves the authoritative balance gate inside
   * `accept_ride_v2` itself — the RPC now rejects with error
   * 'insufficient_balance' when driver_cash < estimated commission.
   *
   * We keep the flag check as a coarse pre-filter (cheaper round-trip for
   * drivers already flagged ineligible for other admin reasons) and let
   * the RPC's per-ride gate be the source of truth.
   */
  async acceptRideWithEligibility(rideId: string, driverId: string): Promise<Ride> {
    const supabase = getSupabaseClient();

    // Fast coarse pre-filter — only catches drivers admins have flagged
    // as financially ineligible. Missing or
    // transient failures fall through to the RPC (which has the real gate).
    //
    // Time-boxed for the same reason getProfileResilient is: on the networks
    // these drivers ride, a POST can stall for tens of seconds. This call is
    // only a courtesy pre-filter, but being un-bounded made it able to hold
    // the accept past the end of the offer window — the driver's tap died
    // with the card and no request ever reached the server. A timeout here
    // falls through to accept_ride_v2, which owns the authoritative gate.
    let eligible: unknown = null;
    let eligErr: unknown = null;
    let eligTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        supabase.rpc('check_accept_ride_eligibility', { p_driver_id: driverId }),
        new Promise<never>((_, reject) => {
          eligTimer = setTimeout(
            () => reject(new Error('check_accept_ride_eligibility timed out')),
            ACCEPT_PREFLIGHT_TIMEOUT_MS,
          );
        }),
      ]);
      eligible = res.data;
      eligErr = res.error;
    } catch (err) {
      // Timed out or threw — treat exactly like a transient failure.
      eligErr = err;
    } finally {
      clearTimeout(eligTimer);
    }

    if (!eligErr && eligible === false) {
      throw new Error('No puedes aceptar viajes: tu cuenta tiene un saldo negativo pendiente.');
    }

    // Real per-ride balance gate happens inside accept_ride_v2 (00153).
    return this.acceptRide(rideId, driverId);
  },

  /**
   * Update the driver's matching preferences in
   * `driver_profiles.preferences`.
   *
   * These are honored by `find_best_drivers` today — no migration is
   * needed. See `DriverMatchPreferences` for the exact filters.
   *
   * Pass `null` for a field to CLEAR it, which is what "no limit" means:
   * the engine's checks are `IS NULL`-guarded, so an absent key is the
   * only way to express "no restriction". Storing 0 for
   * `max_distance_km` would filter the driver out of every ride.
   *
   * Read-modify-write rather than a blind update: migration 00257
   * backfilled the column with keys the matching engine does not read
   * (`music_preference`, `accepts_minors_alone`), and overwriting the
   * whole object would silently discard them.
   */
  async updateMatchPreferences(
    driverId: string,
    updates: {
      max_distance_km?: number | null;
      accepts_long_trips?: boolean | null;
    },
  ): Promise<DriverMatchPreferences> {
    const supabase = getSupabaseClient();

    const { data: current, error: readError } = await supabase
      .from('driver_profiles')
      .select('preferences')
      .eq('id', driverId)
      .single();
    if (readError) throw readError;

    const next: Record<string, unknown> = { ...(current?.preferences ?? {}) };
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === undefined) delete next[key];
      else next[key] = value;
    }

    const { error } = await supabase
      .from('driver_profiles')
      .update({ preferences: next })
      .eq('id', driverId);
    if (error) throw error;

    return next as DriverMatchPreferences;
  },

  /**
   * Get cancellation penalties for a user.
   */
  async getCancellationPenalties(
    userId: string,
    limit = 10,
  ): Promise<CancellationPenalty[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('cancellation_penalties')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return data as CancellationPenalty[];
  },

  /**
   * Get driver performance stats: acceptance, completion, cancellation rates,
   * weekly/monthly ride counts, avg response time, rating, and match score.
   */
  async getDriverStats(driverId: string): Promise<{
    acceptanceRate: number | null;
    cancellationRate: number;
    completionRate: number;
    totalRidesOffered: number;
    totalRidesCompleted: number;
    totalRidesCanceled: number;
    ridesThisWeek: number;
    ridesThisMonth: number;
    avgResponseTimeS: number | null;
    ratingAvg: number;
    matchScore: number;
  }> {
    const supabase = getSupabaseClient();

    // 1. Driver profile basic stats
    const { data: profile, error: profileErr } = await supabase
      .from('driver_profiles')
      .select('user_id, acceptance_rate, total_rides_offered, total_rides, total_rides_completed, rating_avg, match_score')
      .eq('id', driverId)
      .single();
    if (profileErr) throw profileErr;

    // 2. The trips that ended with him at the wheel and were his to finish (TG-97): the ones he
    // completed (a disputed one too) and the ones he canceled himself. rides.canceled_by is the
    // users.id of whoever canceled (cancel_ride 00373, admin_cancel_ride 00485; NULL for the
    // system): a trip the rider or an admin canceled is not his. A cancellation cancel_ride exempts
    // (no-show, breakdown, safety, emergency: 00486) is not held against him either. Both counts
    // are needed for a true rate, so a failed read throws instead of showing a made-up one.
    const { count: completedCount, error: completedErr } = await supabase
      .from('rides')
      .select('id', { count: 'exact', head: true })
      .eq('driver_id', driverId)
      .in('status', ['completed', 'disputed'])
      .not('completed_at', 'is', null);
    if (completedErr) throw completedErr;
    // Counted by the server: a select returns at most max_rows rows (1000), so counting the rows
    // it returned undercounted a driver with more cancellations (cross-review R1). His
    // cancellations minus the exempt ones.
    const canceledByHim = () => supabase
      .from('rides')
      .select('id', { count: 'exact', head: true })
      .eq('driver_id', driverId)
      .eq('status', 'canceled')
      .eq('canceled_by', profile.user_id);
    const { count: canceledAll, error: canceledErr } = await canceledByHim();
    if (canceledErr) throw canceledErr;
    const { count: canceledExempt, error: exemptErr } = await canceledByHim().or(exemptCancellationOrFilter());
    if (exemptErr) throw exemptErr;
    const canceledCount = Math.max(0, (canceledAll ?? 0) - (canceledExempt ?? 0));

    // 3. Rides completed this week (Monday-based)
    const now = new Date();
    const dayOfWeek = now.getDay();
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((dayOfWeek + 6) % 7));
    monday.setHours(0, 0, 0, 0);

    // A disputed trip is a completed one under review: it counts in the
    // completed trips of its week and month. completed_at keeps out one that
    // never completed.
    const { count: weekCount } = await supabase
      .from('rides')
      .select('id', { count: 'exact', head: true })
      .eq('driver_id', driverId)
      .in('status', ['completed', 'disputed'])
      .gte('completed_at', monday.toISOString());

    // 4. Rides completed this month
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const { count: monthCount } = await supabase
      .from('rides')
      .select('id', { count: 'exact', head: true })
      .eq('driver_id', driverId)
      .in('status', ['completed', 'disputed'])
      .gte('completed_at', monthStart.toISOString());

    // 5. Average response time: from the moment an offer reached him to his acceptance (TG-97).
    // It used to count from the ride's creation, so it included the time the ride spent looking
    // for other drivers. Re-armed offers cannot be measured and are skipped (see the helper).
    let avgResponseTimeS: number | null = null;
    try {
      const { data: ttlRow } = await supabase
        .from('platform_config')
        .select('value')
        .eq('key', 'offer_ttl_seconds')
        .maybeSingle();
      const ttl = Number(String((ttlRow as { value?: unknown } | null)?.value ?? '').replace(/"/g, ''));
      const { data: offers } = await supabase
        .from('ride_offers')
        .select('offered_at, expires_at, responded_at')
        .eq('driver_profile_id', driverId)
        .eq('status', 'accepted')
        .not('responded_at', 'is', null)
        .order('responded_at', { ascending: false })
        .limit(50);
      avgResponseTimeS = averageOfferResponseSeconds(
        (offers as AcceptedOfferTimes[] | null) ?? [],
        Number.isFinite(ttl) && ttl > 0 ? ttl : DEFAULT_OFFER_TTL_S,
      );
    } catch { /* non-critical */ }

    const totalCanceled = canceledCount;
    const { completionRate, cancellationRate } = tripRates({
      completed: completedCount ?? 0,
      canceledByDriver: totalCanceled,
    });

    return {
      // BUG-084 fix: driver_profiles.acceptance_rate is stored as a
      // percentage (0-100). Other rate fields below are computed as
      // decimals (0-1). Normalize everything to decimal here so the UI can
      // uniformly multiply by 100 once for display. NULL is "too few offers
      // to tell" (00853), not 0 %.
      acceptanceRate: profile.acceptance_rate == null ? null : profile.acceptance_rate / 100,
      cancellationRate,
      completionRate,
      totalRidesOffered: profile.total_rides_offered ?? 0,
      totalRidesCompleted: profile.total_rides_completed ?? 0,
      totalRidesCanceled: totalCanceled,
      ridesThisWeek: weekCount ?? 0,
      ridesThisMonth: monthCount ?? 0,
      avgResponseTimeS,
      ratingAvg: profile.rating_avg ?? 5.0,
      matchScore: profile.match_score ?? 50,
    };
  },

  /**
   * Phase 2 N2 — fetch per-driver earnings + trip count grouped by
   * day-of-week × hour-of-day for the last `days` days. Powers the
   * "Tus mejores horas" 7×24 heatmap on the earnings tab.
   *
   * Empty array when the driver has no completed rides in the window
   * (server returns 0 rows; we tolerate `data === null` for safety).
   */
  async getPersonalPeakHours(
    driverId: string,
    days = 30,
  ): Promise<DriverPeakHourCell[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_driver_peak_hours_personal', {
      p_driver_id: driverId,
      p_days: days,
    });
    if (error) throw error;
    return (data as DriverPeakHourCell[] | null) ?? [];
  },

  /**
   * Fetch a per-day rollup of completed/canceled/accepted rides + avg
   * response time for the last N days. Powers the 30-day sparklines on
   * `/profile/performance` (Phase 2 N3 deep slice). Backed by the RPC
   * `get_driver_performance_trend` (migration 00260).
   *
   * Returns one row per day in the window — including zero-rows for
   * days with no activity, so sparklines render contiguously.
   * Tolerates the RPC being missing (empty array) so the UI shows
   * "no data yet" instead of crashing when 00260 hasn't been applied
   * to prod.
   */
  async getPerformanceTrend(
    driverId: string,
    days = 30,
  ): Promise<DriverPerformanceTrendDay[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_driver_performance_trend', {
      p_driver_id: driverId,
      p_days: days,
    });
    if (error) {
      // Function missing in prod (00260 not applied yet) — silent
      // fallback. Other errors propagate so the caller can show a
      // proper error state.
      if (
        error.code === '42883' || // undefined_function
        error.message?.toLowerCase().includes('does not exist')
      ) {
        return [];
      }
      throw error;
    }
    return (data as DriverPerformanceTrendDay[] | null) ?? [];
  },

  /**
   * The offers a driver answered or let expire, day by day (00853): "Aceptación · 30 días" of his
   * performance page. One row per day. Empty while the function is not in the database.
   */
  async getAcceptanceTrend(driverId: string, days = 30): Promise<DriverAcceptanceTrendDay[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_driver_acceptance_trend', {
      p_driver_id: driverId,
      p_days: days,
    });
    if (error) {
      if (error.code === 'PGRST202') return [];
      throw error;
    }
    return (data as DriverAcceptanceTrendDay[] | null) ?? [];
  },

  /**
   * Phase 2 N6 DB-backed (00261) — returns the driver's open work
   * session (`ended_at IS NULL`) or `null` if they're offline /
   * the trigger hasn't opened one yet / 00261 isn't applied to prod.
   *
   * The home bottom-sheet uses this when available to drive the
   * fatigue banner with a cross-device timestamp; it falls back to
   * AsyncStorage `driver_online_since` when the RPC is missing or
   * returns null (e.g. legacy session opened before 00261 deployed).
   */
  async getActiveWorkSession(driverId: string): Promise<DriverActiveWorkSession | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_active_work_session', {
      p_driver_id: driverId,
    });
    if (error) {
      if (
        error.code === '42883' ||
        error.message?.toLowerCase().includes('does not exist')
      ) {
        return null;
      }
      throw error;
    }
    const row = Array.isArray(data) ? data[0] : null;
    return (row as DriverActiveWorkSession | null) ?? null;
  },

  /**
   * Phase 2 N6 DB-backed (00261) — daily adherence: actual minutes
   * online vs planned shift minutes (from D5 `driver_recurring_shifts`)
   * for the last N days. Returns one row per day in the window. Used
   * by the performance dashboard to surface "you worked 80% of your
   * planned hours this week" insights.
   */
  async getWorkAdherence(
    driverId: string,
    days = 14,
  ): Promise<DriverWorkAdherenceDay[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_driver_work_adherence', {
      p_driver_id: driverId,
      p_days: days,
    });
    if (error) {
      if (
        error.code === '42883' ||
        error.message?.toLowerCase().includes('does not exist')
      ) {
        return [];
      }
      throw error;
    }
    return (data as DriverWorkAdherenceDay[] | null) ?? [];
  },

  // ==================== IDENTITY VERIFICATION ====================

  /**
   * Get verification status for all documents of a driver.
   *
   * Drivers may re-upload a document after rejection (or after an
   * earlier failed upload), which leaves stale rows in
   * `driver_documents`. `uploadDocument` always INSERTs a new row
   * (path is `upsert:true` in Storage but the DB row is new). Without
   * dedup, "Mis documentos" in the driver app would render the old
   * rejected tile *and* the new pending tile side by side — confusing.
   *
   * Vehicle history is independent per vehicle. Legacy unassigned rows
   * have their own group. Identity documents still belong to the driver.
   */
  async getDocumentVerificationStatus(
    driverId: string,
  ): Promise<DriverDocument[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('driver_documents')
      .select('*')
      .eq('driver_id', driverId)
      .order('uploaded_at', { ascending: false });
    if (error) throw error;

    // Rows come back ordered by uploaded_at DESC, so the first
    // occurrence in each group is the latest.
    const latestByType = new Map<string, DriverDocument>();
    for (const doc of ((data ?? []) as DriverDocument[])) {
      const key = isVehicleDocument(doc.document_type)
        ? doc.document_type + ':' + (doc.vehicle_id ?? '')
        : doc.document_type;
      if (!latestByType.has(key)) latestByType.set(key, doc);
    }
    return Array.from(latestByType.values());
  },

  /**
   * Request a periodic selfie check for a driver.
   */
  async requestSelfieCheck(driverId: string): Promise<SelfieCheck> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('selfie_checks')
      .insert({
        driver_id: driverId,
        storage_path: '',
        status: 'pending',
      })
      .select()
      .single();
    if (error) throw error;
    return data as SelfieCheck;
  },

  /**
   * Upload a selfie for an active check and mark as processing.
   */
  async uploadSelfieCheck(
    checkId: string,
    driverId: string,
    filePath: string,
    fileName: string,
  ): Promise<SelfieCheck> {
    const supabase = getSupabaseClient();

    // Upload to storage (RN-safe via FormData — see _storage-upload.ts).
    // fetch(uri).blob() throws "Network request failed" on native.
    const storagePath = `selfie-checks/${driverId}/${checkId}/${storageSafeFileName(fileName)}`;
    await uploadFileFromUri('driver-documents', storagePath, filePath, {
      fileName,
      upsert: true,
    });

    // Update check record
    const { data, error } = await supabase
      .from('selfie_checks')
      .update({
        storage_path: storagePath,
        status: 'processing',
      })
      .eq('id', checkId)
      .select()
      .single();
    if (error) throw error;

    // Invoke Edge Function for face matching with retry (max 3 attempts)
    const invokeSelfieVerification = async (attempt = 1) => {
      try {
        await supabase.functions.invoke('verify-selfie', {
          body: { check_id: checkId, driver_id: driverId },
        });
      } catch (err) {
        if (attempt < 3) {
          // Exponential backoff: 2s, 4s
          await new Promise<void>((r) => setTimeout(r, attempt * 2000));
          return invokeSelfieVerification(attempt + 1);
        }
        // After 3 failures, mark the check as failed so it doesn't stay in 'processing' forever
        console.error('verify-selfie invoke failed after 3 attempts:', err);
        try {
          await supabase
            .from('selfie_checks')
            .update({ status: 'failed' })
            .eq('id', checkId);
        } catch { /* best effort */ }
      }
    };
    invokeSelfieVerification();

    return data as SelfieCheck;
  },

  /**
   * Complete a selfie check (called by Edge Function or admin).
   */
  async completeSelfieCheck(
    checkId: string,
    passed: boolean,
    faceMatchScore?: number,
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('selfie_checks')
      .update({
        status: passed ? 'passed' : 'failed',
        face_match_score: faceMatchScore ?? null,
        liveness_passed: passed,
        completed_at: new Date().toISOString(),
      })
      .eq('id', checkId);
    if (error) throw error;
  },

  /**
   * Get the latest selfie check for a driver.
   */
  async getLatestSelfieCheck(
    driverId: string,
  ): Promise<SelfieCheck | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('selfie_checks')
      .select('*')
      .eq('driver_id', driverId)
      .order('requested_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data as SelfieCheck | null;
  },

  /**
   * Get selfie check history for a driver.
   */
  async getSelfieChecks(
    driverId: string,
    limit = 10,
  ): Promise<SelfieCheck[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('selfie_checks')
      .select('*')
      .eq('driver_id', driverId)
      .order('requested_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return data as SelfieCheck[];
  },
};
