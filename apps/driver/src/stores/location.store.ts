import { create } from 'zustand';

interface LocationState {
  latitude: number | null;
  longitude: number | null;
  heading: number | null;
  /**
   * When this phone received the last fix (Date.now()), or 0 for a position from the OS cache,
   * which can be an hour old. The trip screen does not say the driver is near or has arrived on
   * a fix older than two minutes (TG-108).
   */
  fixAt: number | null;
  /** `cached`: a position from the OS's last known fix, not a new one. */
  setLocation: (lat: number, lng: number, heading: number | null, cached?: boolean) => void;
}

export const useLocationStore = create<LocationState>((set) => ({
  latitude: null,
  longitude: null,
  heading: null,
  fixAt: null,
  setLocation: (latitude, longitude, heading, cached = false) =>
    set({ latitude, longitude, heading, fixAt: cached ? 0 : Date.now() }),
}));
