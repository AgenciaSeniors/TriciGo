import { create } from 'zustand';
import { homeMapCovers, type HomeSheetPlace } from '@tricigo/utils';

/** Which sheet covers the trip map: the trip's own, or the summary that replaces it (TG8-08). */
export type TripSheetKind = 'trip' | 'complete';

/**
 * Presentation only: the map and sheet are siblings in the home screen. The place is where the sheet
 * was measured: its top on the screen (a phone), its height (the web). How much of the map that covers
 * is worked out by the map with its height now: a window that changes and leaves the sheet as it was
 * says nothing here.
 */
interface TripSheetState {
  rideId: string | null;
  sheet: TripSheetKind;
  place: HomeSheetPlace | null;
  setPlace: (rideId: string, place: HomeSheetPlace, sheet?: TripSheetKind) => void;
}

export const useTripSheetStore = create<TripSheetState>((set) => ({
  rideId: null,
  sheet: 'trip',
  place: null,
  setPlace: (rideId, place, sheet = 'trip') => set({ rideId, place, sheet }),
}));

/**
 * How much of the bottom of this ride's map its sheet covers now, or null when the last measure is
 * of another ride or of a sheet that is gone (the trip sheet once the summary replaced it, with the
 * same ride id). `screenHeight`: the screen the sheet is in, without the tab bar.
 */
export function measuredTripSheet(
  s: Pick<TripSheetState, 'rideId' | 'sheet' | 'place'>,
  rideId: string | null | undefined,
  sheet: TripSheetKind,
  map: { height: number; screenHeight?: number | null },
): number | null {
  if (rideId == null || s.rideId !== rideId || s.sheet !== sheet || !s.place) return null;
  return homeMapCovers({ windowHeight: map.height, screenHeight: map.screenHeight, sheet: s.place, top: 0 }).bottom;
}
