import { create } from 'zustand';

/**
 * The driver's pause of offers after cancelling a ride (00726, TG-64). Set from the answer of the
 * cancellation, and refreshed from the server (get_my_offer_pause) when the home screen gains
 * focus. Only the banner reads it: the server enforces the pause.
 */
interface OfferPauseState {
  /** ISO time the pause ends, or null. */
  pausedUntil: string | null;
  setPausedUntil: (iso: string | null) => void;
}

export const useOfferPauseStore = create<OfferPauseState>((set) => ({
  pausedUntil: null,
  setPausedUntil: (pausedUntil) => set({ pausedUntil }),
}));
