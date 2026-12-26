import { homeMapCovers } from '@tricigo/utils';
import { RideMapView, type RideMapViewRef } from '@/components/RideMapView';
import { useHomeSheetStore } from '@/stores/homeSheet.store';
import { OfflineVeil } from './OfflineVeil';

interface HomeMapProps extends Omit<React.ComponentProps<typeof RideMapView>, 'ref' | 'height' | 'ornamentCovers'> {
  mapRef: React.RefObject<RideMapViewRef | null>;
  /** The window's: the map goes under the tab bar. */
  height: number;
  /** Measured: the screen without the tab bar, and where what is over the map's top ends. */
  screenHeight: number;
  topCover: number;
  /** How tall the sheet rests, until it says where it is. */
  sheetHeight: number;
  /** The colour of the veil while the driver is offline. */
  veil: string | null;
}

/** The map of the home, with its Mapbox logo and "i" in what the header and the sheet leave free (TG-8). */
export function HomeMap({ mapRef, height, screenHeight, topCover, sheetHeight, veil, ...map }: HomeMapProps) {
  const sheet = useHomeSheetStore((s) => s.cover) ?? { px: sheetHeight };
  const covers = homeMapCovers({ windowHeight: height, screenHeight, sheet, top: topCover });
  return (
    <>
      <RideMapView ref={mapRef} {...map} height={height} ornamentCovers={covers} />
      {veil !== null && <OfflineVeil color={veil} covers={covers} />}
    </>
  );
}
