import { create } from 'zustand';
import { homeMapCovers, type HomeSheetPlace } from '@tricigo/utils';

/**
 * Presentation only. The home's sheet says where it is over the map while it moves, up to twelve times a
 * second, and only what goes over the map reads it (useHomeMapCovers): kept in the home, each one drew the
 * whole screen again.
 */
interface HomeSheetState {
  cover: HomeSheetPlace | null;
  setCover: (cover: HomeSheetPlace) => void;
}

export const useHomeSheetStore = create<HomeSheetState>((set) => ({
  cover: null,
  setCover: (cover) => set((s) => (JSON.stringify(s.cover) === JSON.stringify(cover) ? s : { cover })),
}));

export interface HomeMapSizes {
  /** The window's: the map goes under the tab bar. */
  height: number;
  /** Measured: the screen without the tab bar, and where what is over the map's top ends. */
  screenHeight: number;
  topCover: number;
  /** How tall the sheet rests, until it says where it is. */
  sheetHeight: number;
}

/** What covers the map of the home now. Only what goes over the map reads it: the sheet says it while it moves. */
export function useHomeMapCovers({ height, screenHeight, topCover, sheetHeight }: HomeMapSizes) {
  const sheet = useHomeSheetStore((s) => s.cover) ?? { px: sheetHeight };
  return homeMapCovers({ windowHeight: height, screenHeight, sheet, top: topCover });
}
