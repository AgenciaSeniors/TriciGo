// ============================================================
// TriciGo — Vehicle Types
// ============================================================

import type { VehicleType, PackageCategory } from './enums';

/** 00745: each vehicle is reviewed on its own. */
/** 00856. */
export type VehicleSportStatus = 'pending' | 'approved' | 'rejected';

export type VehicleReviewStatus = 'pending' | 'approved' | 'rejected';

export interface Vehicle {
  id: string;
  driver_id: string;
  type: VehicleType;
  make: string;
  model: string;
  year: number;
  color: string;
  plate_number: string;
  capacity: number;
  accepts_cargo: boolean;
  max_cargo_weight_kg: number | null;
  max_cargo_length_cm: number | null;
  max_cargo_width_cm: number | null;
  max_cargo_height_cm: number | null;
  accepted_cargo_categories: PackageCategory[];
  /** The vehicle the driver works with (his chosen vehicle): at most one, and approved. */
  is_active: boolean;
  photo_url: string | null;
  /**
   * When this vehicle changed to or from bicycle (00781): its photo has to be
   * newer. Optional: absent until the migration runs.
   */
  photo_required_since?: string | null;
  created_at: string;
  updated_at: string;
  // 00745. Optional: inserts do not send them, and rows read before the migration do not have them.
  review_status?: VehicleReviewStatus;
  /**
   * Why a reviewer rejected it, shown to the driver. Not a column of vehicles:
   * driverService.getVehicles reads it from vehicle_review_notes.
   */
  review_reason?: string | null;
  reviewed_at?: string | null;
  /**
   * 00856: the Moto Deportiva mark of a moto. null = not sport; pending = the driver asked;
   * approved = gets Moto Deportiva requests besides the moto ones; rejected = see sport_reason.
   * Optional: absent until the migration runs.
   */
  sport_status?: VehicleSportStatus | null;
  /** Why the sport mark was rejected (vehicle_review_notes.sport_review_reason), read with the notes. */
  sport_reason?: string | null;
  /** Deleted by the driver, or replaced by a redone registration. The row stays for old rides. */
  removed_at?: string | null;
  /** false for a moto or triciclo without a plate; plate_number is then "Sin chapa". */
  has_plate?: boolean;
  /** The confirmed real plate: set only by a review. */
  plate_key?: string | null;
}
