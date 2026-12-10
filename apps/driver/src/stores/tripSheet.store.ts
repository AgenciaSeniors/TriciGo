import { create } from 'zustand';

/**
 * Height in px of the trip sheet, as the driver left it (TG-108). The trip view writes it and the
 * map reads it, so the camera keeps the driver above the sheet. 0 while there is no sheet.
 */
interface TripSheetState {
  height: number;
  setHeight: (height: number) => void;
}

export const useTripSheetStore = create<TripSheetState>((set) => ({
  height: 0,
  setHeight: (height) => set((s) => (s.height === height ? s : { height })),
}));
