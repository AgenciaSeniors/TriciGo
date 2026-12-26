import { create } from 'zustand';

/** Where the home's sheet is over the map: its real top on a phone, its height on the web. */
export type HomeSheetCover = { top: number } | { px: number };

/**
 * Presentation only. The sheet says where it is while it moves, up to twelve times a second, and only
 * the map reads it (HomeMap): kept in the home, each one drew the whole screen again.
 */
interface HomeSheetState {
  cover: HomeSheetCover | null;
  setCover: (cover: HomeSheetCover) => void;
}

export const useHomeSheetStore = create<HomeSheetState>((set) => ({
  cover: null,
  setCover: (cover) => set((s) => (JSON.stringify(s.cover) === JSON.stringify(cover) ? s : { cover })),
}));
