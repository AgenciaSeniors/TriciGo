import { useEffect } from 'react';
import { create } from 'zustand';

/**
 * The surfaces over the driver's home that keep "Quedarme aquí" from being pressed (TG-110 m3 B5).
 *
 * The one rule for the auto-navigation countdown: while any modal surface over the home is up,
 * nothing counts, and once the last one closes the driver gets the full ten seconds again
 * (utils/homeNotice, autoNavStep). The home's own modals (the suggest-a-place form, the
 * location-permission sheet) and the ones the tab layout mounts over every tab (the update,
 * notification-permission and marketing-consent sheets) all report here with useCoverHome, so a
 * new modal only has to call it to stop the countdown under it.
 */
interface HomeCoverState {
  covers: Record<string, true>;
  setCover: (id: string, on: boolean) => void;
}

export const useHomeCoverStore = create<HomeCoverState>((set) => ({
  covers: {},
  setCover: (id, on) => set((s) => {
    if (on === !!s.covers[id]) return s;
    const covers = { ...s.covers };
    if (on) covers[id] = true;
    else delete covers[id];
    return { covers };
  }),
}));

/** Reports `id` as covering the home while `on` (and never after the component unmounts). */
export function useCoverHome(id: string, on: boolean): void {
  useEffect(() => {
    useHomeCoverStore.getState().setCover(id, on);
    return () => useHomeCoverStore.getState().setCover(id, false);
  }, [id, on]);
}

/** Whether any modal surface is over the home now. */
export function useHomeCovered(): boolean {
  return useHomeCoverStore((s) => Object.keys(s.covers).length > 0);
}
