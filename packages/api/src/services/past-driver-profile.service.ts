import { z } from 'zod';
import { getSupabaseClient } from '../client';

// Keep the projection explicit: a future server field must never become profile data by accident.
const pastDriverProfileSchema = z.object({
  driver_display_name: z.string().nullable(),
  total_rides_completed: z.number().int().nonnegative(),
  vehicle_make: z.string().nullable(),
  vehicle_model: z.string().nullable(),
  vehicle_color: z.string().nullable(),
});

export type PastDriverProfile = z.infer<typeof pastDriverProfileSchema>;

export const pastDriverProfileService = {
  /** Optional enrichment (00759): an unavailable or unauthorized read preserves the existing UI. */
  async getProfile(driverId: string): Promise<PastDriverProfile | null> {
    try {
      const { data, error } = await getSupabaseClient()
        .rpc('get_past_driver_profile', { p_driver_id: driverId });
      if (error || !Array.isArray(data) || data.length !== 1) return null;
      const parsed = pastDriverProfileSchema.safeParse(data[0]);
      return parsed.success ? parsed.data : null;
    } catch {
      // Missing migration, connectivity or a client error: no new error surface for this read.
      return null;
    }
  },
};
