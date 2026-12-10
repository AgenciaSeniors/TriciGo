import { create } from 'zustand';

interface LocationState {
  latitude: number | null;
  longitude: number | null;
  heading: number | null;
  /**
   * When this phone received the last fix (Date.now()). The trip screen does not say the driver
   * is near or has arrived on a fix older than two minutes (TG-108).
   */
  fixAt: number | null;
  setLocation: (lat: number, lng: number, heading: number | null) => void;
}

export const useLocationStore = create<LocationState>((set) => ({
  latitude: null,
  longitude: null,
  heading: null,
  fixAt: null,
  setLocation: (latitude, longitude, heading) => set({ latitude, longitude, heading, fixAt: Date.now() }),
}));
