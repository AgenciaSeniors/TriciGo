import { create } from 'zustand';

/** Which sheet covers the trip map: the trip's own, or the summary that replaces it (TG8-08). */
export type TripSheetKind = 'trip' | 'complete';

/** Presentation only: the map and sheet are siblings in the home screen. */
interface TripSheetState {
  rideId: string | null;
  sheet: TripSheetKind;
  height: number;
  setHeight: (rideId: string, height: number, sheet?: TripSheetKind) => void;
}

export const useTripSheetStore = create<TripSheetState>((set) => ({
  rideId: null,
  sheet: 'trip',
  height: 0,
  setHeight: (rideId, height, sheet = 'trip') => set({ rideId, height, sheet }),
}));

/**
 * The measured height of the sheet that covers this ride's map now, or null when the last
 * measure is of another ride or of a sheet that is gone (the trip sheet once the summary
 * replaced it, with the same ride id).
 */
export function measuredTripSheet(
  s: Pick<TripSheetState, 'rideId' | 'sheet' | 'height'>,
  rideId: string | null | undefined,
  sheet: TripSheetKind,
): number | null {
  return rideId != null && s.rideId === rideId && s.sheet === sheet ? s.height : null;
}
