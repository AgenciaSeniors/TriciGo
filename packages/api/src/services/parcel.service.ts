// ============================================================
// TriciGo — a parcel of a pilot business that could not be delivered (TG-447, S13b)
//
// Contract: docs/superpowers/specs/2026-12-25-tg5-undelivered-parcel-contract.md. The server decides
// everything: who is near the destination, when the wait is over and what comes next. Every action
// answers with the whole state, so reading again repairs an answer that was lost.
// ============================================================

import { getSupabaseClient } from '../client';
import { AppError, isPostgrestTransportError, NetworkError } from '../errors';

/** `to_pickup` is before the driver has the parcel: only `driver_share_cup` matters then. */
export type ParcelState = 'to_pickup' | 'on_board' | 'at_door' | 'waiting' | 'support' | 'held';
export type ParcelReason = 'nobody_there' | 'refused' | 'cannot_continue';

export interface DriverParcel {
  ride_id: string;
  /** A return is a second ride, with the shop as recipient. */
  kind: 'delivery' | 'return';
  state: ParcelState;
  /** Seconds left of the 5 minutes at the door or of the 30 of the shop. Null when nothing is counting. */
  wait_left_s: number | null;
  failed_contacts: number;
  contacts_needed: number;
  /** Written by support for the driver. */
  instructions: string | null;
  /** What the driver gets for this trip with the pilot's 15%, whatever the general commission is. */
  driver_share_cup: number | null;
}

export const PARCEL_NOTE_MIN = 3;
export const PARCEL_NOTE_MAX = 500;

/** The refusals of the server (DETAIL), as the code of the AppError. */
export const PARCEL_REFUSALS = [
  'parcel_too_far', 'parcel_no_position', 'parcel_wait_not_over', 'parcel_contacts_missing',
  'parcel_note_required', 'parcel_changed', 'parcel_not_yours',
] as const;
export type ParcelRefusal = (typeof PARCEL_REFUSALS)[number];

export const parcelRefusal = (err: unknown): ParcelRefusal | null => {
  const code = err instanceof AppError ? err.code : null;
  return PARCEL_REFUSALS.find((r) => r === code) ?? null;
};

const STATES: readonly ParcelState[] = ['to_pickup', 'on_board', 'at_door', 'waiting', 'support', 'held'];

/** A state this version of the app does not know is still a parcel: the driver keeps it and asks support. */
function readParcel(data: unknown): DriverParcel | null {
  const r = data as Partial<DriverParcel> | null;
  if (!r || typeof r.ride_id !== 'string') return null;
  const known = STATES.includes(r.state as ParcelState);
  return {
    ride_id: r.ride_id,
    kind: r.kind === 'return' ? 'return' : 'delivery',
    state: known ? (r.state as ParcelState) : 'support',
    wait_left_s: !known || r.wait_left_s == null ? null : Math.max(0, Number(r.wait_left_s) || 0),
    failed_contacts: Number(r.failed_contacts) || 0,
    contacts_needed: Number(r.contacts_needed) || 0,
    instructions: r.instructions?.trim() || null,
    driver_share_cup: r.driver_share_cup == null ? null : Number(r.driver_share_cup),
  };
}

async function call(rpc: string, args: Record<string, unknown>): Promise<DriverParcel | null> {
  const { data, error } = await getSupabaseClient().rpc(rpc, args);
  if (!error) return readParcel(data);
  if (isPostgrestTransportError(error)) throw new NetworkError();
  throw new AppError(error.message, PARCEL_REFUSALS.find((r) => r === error.details) ?? 'PARCEL_FAILED', 400);
}

type Position = { latitude: number; longitude: number } | null;
const at = (p: Position) => ({ p_lat: p?.latitude ?? null, p_lng: p?.longitude ?? null });

export const parcelService = {
  /** Null: not a shipment of the pilot, or the server does not have the pilot yet. Throws when it could not ask. */
  async get(rideId: string): Promise<DriverParcel | null> {
    const { data, error } = await getSupabaseClient().rpc('get_driver_parcel', { p_ride_id: rideId });
    if (!error) return readParcel(data);
    if (error.code === 'PGRST202' || error.code === '42883') return null;
    throw isPostgrestTransportError(error) ? new NetworkError() : new AppError(error.message, 'PARCEL_FAILED', 400);
  },

  /** Nobody receives it: starts the wait at the door. */
  startAbsence: (rideId: string, position: Position) =>
    call('driver_start_absence', { p_ride_id: rideId, ...at(position) }),

  /** A call nobody answered. The same `attemptId` counts once, so it can be sent again. */
  logFailedContact: (rideId: string, attemptId: string) =>
    call('driver_log_failed_contact', { p_ride_id: rideId, p_attempt_id: attemptId }),

  report: (rideId: string, reason: ParcelReason, note: string | null, position: Position) =>
    call('driver_report_parcel', { p_ride_id: rideId, p_reason: reason, p_note: note?.trim() || null, ...at(position) }),
};
