import { SheetTopReporter } from '@/components/SheetTopReporter';
import { useTripSheetStore, type TripSheetKind } from '@/stores/tripSheet.store';

interface TripSheetViewportProps {
  rideId: string;
  topInset: number;
  /** Which sheet it measures (TG8-08): the summary replaces the trip sheet with the same ride. */
  sheet?: TripSheetKind;
}

/** Says where the sheet of a ride really is, for its map. Keyed by ride: what the last one still had to say is dropped. */
export function TripSheetViewport({ rideId, topInset, sheet = 'trip' }: TripSheetViewportProps) {
  return <SheetTopReporter topInset={topInset} onTop={(top) => useTripSheetStore.getState().setPlace(rideId, { top }, sheet)} />;
}
