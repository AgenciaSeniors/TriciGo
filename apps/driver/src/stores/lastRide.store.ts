import { create } from 'zustand';

/**
 * The ride the driver closed last, for the home's "+2.210 CUP" (TG-110 point 2). Set when he
 * closes the trip summary (clearCompletedTrip), with the figure of utils/lastRideEarning or null.
 * Memory only: after a restart the home shows the day's total without it.
 */
interface LastRideState {
  last: { driverId: string; rideId: string; netCup: number | null } | null;
  setLast: (last: LastRideState['last']) => void;
}

export const useLastRideStore = create<LastRideState>((set) => ({
  last: null,
  setLast: (last) => set({ last }),
}));
