import { create } from 'zustand';

/** Presentation only: the map and sheet are siblings in the home screen. */
interface TripSheetState {
  rideId: string | null;
  height: number;
  setHeight: (rideId: string, height: number) => void;
}

export const useTripSheetStore = create<TripSheetState>((set) => ({
  rideId: null,
  height: 0,
  setHeight: (rideId, height) => set({ rideId, height }),
}));
