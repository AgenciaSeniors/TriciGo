import { create } from 'zustand';

/**
 * The ride the driver closed last, for the home's "+2.210 CUP" (TG-110 point 2). Set when he
 * closes the trip summary (clearCompletedTrip), with the figure of utils/lastRideEarning or null.
 * Memory only: after a restart the home shows the day's total without it.
 *
 * `seq` grows with every close (setLast); filling a closed ride's late figure (fillNet) keeps it. TG-110 m3 B3: the home's earnings read notes the `seq` it started
 * at; a read started after the close carries the ride's row as the server has it now (a tip left
 * later included) and wins over the figure stored at close (utils/lastRideEarning, homeLastRideNet).
 */
interface LastRide { driverId: string; rideId: string; netCup: number | null; seq: number }

interface LastRideState {
  last: LastRide | null;
  setLast: (last: Omit<LastRide, 'seq'> | null) => void;
  /**
   * TG-110 m3 round 2 B3: completes the figure of the ride already closed (the late commission)
   * without a new `seq`. It is still the same close: a day's read started after it keeps deciding,
   * with the tip left later. No-op unless that ride, of that owner, is still the last one.
   */
  fillNet: (driverId: string, rideId: string, netCup: number | null) => void;
}

let seq = 0;

/** The `seq` of the last write so far (0 before any). */
export function lastRideSeq(): number {
  return seq;
}

export const useLastRideStore = create<LastRideState>((set) => ({
  last: null,
  setLast: (last) => set({ last: last ? { ...last, seq: ++seq } : null }),
  fillNet: (driverId, rideId, netCup) => set((s) => (
    s.last && s.last.driverId === driverId && s.last.rideId === rideId ? { last: { ...s.last, netCup } } : s
  )),
}));
