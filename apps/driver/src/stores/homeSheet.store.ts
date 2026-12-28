import { create } from 'zustand';
import type { HomeSheetPlace } from '@tricigo/utils';

/**
 * Presentation only. The home's sheet says where it is over the map while it moves, up to twelve times a
 * second, and only the map reads it (HomeMap): kept in the home, each one drew the whole screen again.
 */
interface HomeSheetState {
  cover: HomeSheetPlace | null;
  setCover: (cover: HomeSheetPlace) => void;
}

export const useHomeSheetStore = create<HomeSheetState>((set) => ({
  cover: null,
  setCover: (cover) => set((s) => (JSON.stringify(s.cover) === JSON.stringify(cover) ? s : { cover })),
}));
