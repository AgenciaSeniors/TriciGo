// ============================================================
// TriciGo — Vehicle Types
// ============================================================

import type { VehicleType, PackageCategory } from './enums';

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
  is_active: boolean;
  photo_url: string | null;
  /**
   * When this vehicle changed to or from bicycle (00748): its photo has to be
   * newer. Optional: absent until the migration runs.
   */
  photo_required_since?: string | null;
  created_at: string;
  updated_at: string;
}
