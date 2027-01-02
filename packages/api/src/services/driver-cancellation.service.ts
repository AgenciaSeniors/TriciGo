// ============================================================
// TriciGo — drivers who cancel rides (00726, TG-64)
//
// The panel's /driver-cancellations page: the list (admin_driver_cancellations), the totals of the
// period (admin_driver_cancellation_summary) and the review, which can lift a pause of offers
// (ops_review_driver_cancellation). Admins, operators and marketing read; admins and operators
// review. The server checks. supabase/migrations/00726_driver_cancellation_pause.sql
// ============================================================

import type { DriverCancellationKind } from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { AppError } from '../errors';
import { callOpsRpc, isMissingRpc, trimmedText } from './_ops-rpc';

/** A function the database does not have yet (00726 not applied). */
export const DRIVER_CANCELLATIONS_UNAVAILABLE = 'DRIVER_CANCELLATIONS_UNAVAILABLE';

export type DriverCancellationReviewReason = 'trip_done' | 'exempt_repeat' | 'repeat';

export interface DriverCancellationRow {
  id: string;
  created_at: string;
  ride_id: string;
  driver_profile_id: string;
  driver_name: string | null;
  service_type: string | null;
  reason_code: string | null;
  note: string | null;
  /** The ride status when the driver cancelled. */
  from_status: string | null;
  seconds_since_accept: number | null;
  distance_to_pickup_m: number | null;
  kind: DriverCancellationKind;
  counted: boolean;
  strike: number | null;
  pause_minutes: number | null;
  pause_until: string | null;
  needs_review: boolean;
  review_reason: DriverCancellationReviewReason | null;
  reviewed_at: string | null;
  review_note: string | null;
}

export interface DriverCancellationFilters {
  days: number;
  /** A reason code, 'none' for cancellations without one, or null for all. */
  reason?: string | null;
  driverProfileId?: string | null;
  /** true: only the ones waiting for review. */
  needsReview?: boolean | null;
  limit?: number;
  offset?: number;
}

export interface DriverCancellationSummary {
  days: number;
  rides: {
    requested: number;
    accepted: number;
    completed: number;
    canceled_by_driver: number;
    canceled_by_rider_after_accept: number;
    canceled_by_rider_searching: number;
  };
  cancellations: {
    total: number;
    counted: number;
    paused: number;
    pending_review: number;
    with_note: number;
    drivers: number;
  };
  by_reason: { reason_code: string | null; count: number }[];
  by_status: { from_status: string | null; count: number }[];
  by_kind: { kind: DriverCancellationKind; count: number }[];
  top_drivers: {
    driver_profile_id: string;
    driver_name: string | null;
    cancellations: number;
    accepted: number;
    completed: number;
  }[];
}

const n = (v: unknown): number => Number(v ?? 0);
const nn = (v: unknown): number | null => (v == null ? null : Number(v));

async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await getSupabaseClient().rpc(name, args);
  if (error) {
    if (isMissingRpc(error)) throw new AppError(`${name} is not deployed yet`, DRIVER_CANCELLATIONS_UNAVAILABLE, 503);
    throw error;
  }
  return data;
}

export const driverCancellationService = {
  async list(filters: DriverCancellationFilters): Promise<{ rows: DriverCancellationRow[]; total: number }> {
    const data = (await rpc('admin_driver_cancellations', {
      p_days: filters.days,
      p_reason: filters.reason ?? null,
      p_driver_profile_id: filters.driverProfileId ?? null,
      p_needs_review: filters.needsReview ?? null,
      p_limit: filters.limit ?? 50,
      p_offset: filters.offset ?? 0,
    })) as Record<string, unknown>[] | null;
    const raw = data ?? [];
    const rows = raw.map((r) => ({
      ...(r as unknown as DriverCancellationRow),
      seconds_since_accept: nn(r.seconds_since_accept),
      distance_to_pickup_m: nn(r.distance_to_pickup_m),
      strike: nn(r.strike),
      pause_minutes: nn(r.pause_minutes),
      counted: r.counted === true,
      needs_review: r.needs_review === true,
    }));
    return { rows, total: raw.length ? n(raw[0]!.total_count) : 0 };
  },

  async summary(days: number): Promise<DriverCancellationSummary> {
    const r = ((await rpc('admin_driver_cancellation_summary', { p_days: days })) ?? {}) as Record<string, unknown>;
    const rides = (r.rides ?? {}) as Record<string, unknown>;
    const c = (r.cancellations ?? {}) as Record<string, unknown>;
    const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
    return {
      days: n(r.days),
      rides: {
        requested: n(rides.requested),
        accepted: n(rides.accepted),
        completed: n(rides.completed),
        canceled_by_driver: n(rides.canceled_by_driver),
        canceled_by_rider_after_accept: n(rides.canceled_by_rider_after_accept),
        canceled_by_rider_searching: n(rides.canceled_by_rider_searching),
      },
      cancellations: {
        total: n(c.total),
        counted: n(c.counted),
        paused: n(c.paused),
        pending_review: n(c.pending_review),
        with_note: n(c.with_note),
        drivers: n(c.drivers),
      },
      by_reason: list<{ reason_code: string | null; count: unknown }>(r.by_reason)
        .map((x) => ({ reason_code: x.reason_code, count: n(x.count) })),
      by_status: list<{ from_status: string | null; count: unknown }>(r.by_status)
        .map((x) => ({ from_status: x.from_status, count: n(x.count) })),
      by_kind: list<{ kind: DriverCancellationKind; count: unknown }>(r.by_kind)
        .map((x) => ({ kind: x.kind, count: n(x.count) })),
      top_drivers: list<Record<string, unknown>>(r.top_drivers).map((x) => ({
        driver_profile_id: String(x.driver_profile_id),
        driver_name: (x.driver_name as string | null) ?? null,
        cancellations: n(x.cancellations),
        accepted: n(x.accepted),
        completed: n(x.completed),
      })),
    };
  },

  /** Marks it reviewed; `liftPause` ends its pause of offers now. Admins and operators. */
  async review(id: string, liftPause: boolean, note?: string | null): Promise<{ pauseLifted: boolean }> {
    const r = await callOpsRpc('ops_review_driver_cancellation',
      { p_id: id, p_lift_pause: liftPause, p_note: trimmedText(note) }, DRIVER_CANCELLATIONS_UNAVAILABLE);
    return { pauseLifted: r.pause_lifted === true };
  },
};
