// ============================================================
// TriciGo — reviewing drivers' vehicles from the panel (00745)
//
// A driver keeps up to three vehicles, each reviewed on its own
// (supabase/migrations/00745_multi_vehicle_drivers.sql). The panel reads them with ops_vehicles: the
// review queue (vehicles in review, and approved ones whose plate is not confirmed, of approved or
// suspended drivers) or every vehicle of one driver. Each card carries a review_token, and
// ops_review_vehicle refuses a decision taken on another version of the card (vehicle_changed):
// anything it shows changed since it was loaded. It does not say who is online, which changes all the
// time: a plate online in another account is checked when the decision is taken
// (plate_in_use_elsewhere). Admins and operators only; the server checks the caller and logs each decision.
// ============================================================

import type { DocumentType, DriverStatus, VehicleReviewStatus, VehicleSportStatus, VehicleType } from '@tricigo/types';
import { callOpsRpc, trimmedText } from './_ops-rpc';

/** An ops function the database does not have yet (00745 not applied). */
export const VEHICLES_UNAVAILABLE = 'VEHICLES_UNAVAILABLE';

/** `approve` on an approved card whose plate is to confirm confirms the plate. `reject` applies to pending ones. */
export type VehicleReviewDecision = 'approve' | 'reject';

/** The driver a card belongs to. `id` is the driver profile. */
export interface VehicleReviewDriver {
  id: string;
  user_id: string;
  full_name: string | null;
  phone: string | null;
  status: DriverStatus;
}

/** A document attached to the vehicle: its photo, its circulación or its operating license. */
export interface VehicleReviewDocument {
  id: string;
  document_type: DocumentType;
  storage_path: string;
  mime_type: string | null;
  uploaded_at: string;
  is_verified: boolean;
  rejection_reason: string | null;
}

/** The driver's newest driving license. */
export interface VehicleReviewLicense {
  id: string;
  storage_path: string;
  mime_type: string | null;
  uploaded_at: string;
  is_verified: boolean;
}

/** A vehicle of another account with the same real plate. */
export interface VehicleSamePlate {
  /** The other driver's profile. */
  driver_id: string;
  vehicle_id: string;
  full_name: string | null;
  review_status: VehicleReviewStatus;
  /** It is the vehicle that account works with. */
  is_active: boolean;
  plate_confirmed: boolean;
}

/** A vehicle as ops_vehicles shows it, with everything the review is bound to. */
export interface VehicleReviewCard {
  id: string;
  /** The driver profile. */
  driver_id: string;
  type: VehicleType;
  make: string;
  model: string;
  year: number;
  color: string;
  /** 'Sin chapa' when has_plate is false. */
  plate_number: string;
  has_plate: boolean;
  capacity: number;
  photo_url: string | null;
  accepts_cargo: boolean;
  /** The vehicle the driver works with (his chosen vehicle). */
  is_active: boolean;
  review_status: VehicleReviewStatus;
  /** Why it was rejected, as the driver reads it. */
  review_reason: string | null;
  reviewed_at: string | null;
  /** Deleted by the driver or replaced by a redone registration. */
  removed_at: string | null;
  created_at: string;
  plate_confirmed: boolean;
  /** What a decision is bound to; ops_review_vehicle refuses another one with vehicle_changed. */
  review_token: string;
  /** Approved, with a real plate that is not confirmed yet: approving it again confirms the plate. */
  plate_to_confirm: boolean;
  /** 00855: the Moto Deportiva mark of a moto (absent before the migration). */
  sport_status?: VehicleSportStatus | null;
  /** Why the sport mark was rejected. */
  sport_reason?: string | null;
  driver: VehicleReviewDriver;
  /** Newest first. */
  documents: VehicleReviewDocument[];
  license: VehicleReviewLicense | null;
  /** Other accounts with a vehicle of the same plate, not removed. */
  same_plate: VehicleSamePlate[];
}

export interface VehicleReviewResult {
  reviewStatus: VehicleReviewStatus;
  /** The driver was offline with no vehicle to work with: the approved one became it. */
  chosen: boolean;
}

const call = (rpc: string, args: Record<string, unknown>) => callOpsRpc(rpc, args, VEHICLES_UNAVAILABLE);

function cardsOf(result: Record<string, unknown>): VehicleReviewCard[] {
  return Array.isArray(result.vehicles) ? (result.vehicles as VehicleReviewCard[]) : [];
}

export const vehicleReviewService = {
  /**
   * The review queue, oldest first: vehicles in review, and approved ones whose plate is not
   * confirmed, of approved or suspended drivers. A driver in review has his vehicle reviewed with
   * his profile, so his vehicles are not here.
   */
  async getQueue(): Promise<VehicleReviewCard[]> {
    return cardsOf(await call('ops_vehicles', { p_driver_id: null }));
  },

  /**
   * Every vehicle of one driver profile, removed ones included: the chosen one first, then the ones
   * not removed, then the removed ones (newest first within each).
   */
  async getDriverVehicles(driverId: string): Promise<VehicleReviewCard[]> {
    return cardsOf(await call('ops_vehicles', { p_driver_id: driverId }));
  },

  /**
   * Approve or reject a vehicle as the card showed it. A rejection needs a reason of 3 characters
   * or more, which the driver reads. Throws an AppError with the server's code when it refuses:
   * vehicle_changed means the card is stale and the list should be loaded again.
   */
  async review(
    card: Pick<VehicleReviewCard, 'id' | 'review_token'>,
    decision: VehicleReviewDecision,
    reason?: string | null,
  ): Promise<VehicleReviewResult> {
    const result = await call('ops_review_vehicle', {
      p_vehicle_id: card.id,
      p_decision: decision,
      p_expected_token: card.review_token,
      p_reason: trimmedText(reason),
    });
    return {
      reviewStatus: result.review_status as VehicleReviewStatus,
      chosen: result.chosen === true,
    };
  },

  /**
   * 00855: approve or reject a moto's Moto Deportiva mark, as the card showed it. Only for an
   * approved vehicle whose mark is pending. A rejection needs a reason the driver reads.
   */
  async reviewSport(
    card: Pick<VehicleReviewCard, 'id' | 'review_token'>,
    decision: VehicleReviewDecision,
    reason?: string | null,
  ): Promise<VehicleSportStatus> {
    const result = await call('ops_review_vehicle_sport', {
      p_vehicle_id: card.id,
      p_decision: decision,
      p_expected_token: card.review_token,
      p_reason: trimmedText(reason),
    });
    return result.sport_status as VehicleSportStatus;
  },
};
