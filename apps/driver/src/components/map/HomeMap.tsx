import { RideMapView, type RideMapViewRef } from '@/components/RideMapView';
import { useHomeMapCovers, type HomeMapSizes } from '@/stores/homeSheet.store';
import { OfflineVeil } from './OfflineVeil';

interface HomeMapProps extends HomeMapSizes, Omit<React.ComponentProps<typeof RideMapView>, 'ref' | 'ornamentCovers' | keyof HomeMapSizes> {
  mapRef: React.RefObject<RideMapViewRef | null>;
  /** The colour of the veil while the driver is offline. */
  veil: string | null;
}

/** The map of the home, with its Mapbox logo and "i" in what the header and the sheet leave free (TG-8). */
export function HomeMap({ mapRef, height, screenHeight, topCover, sheetHeight, veil, ...map }: HomeMapProps) {
  const covers = useHomeMapCovers({ height, screenHeight, topCover, sheetHeight });
  return (
    <>
      <RideMapView ref={mapRef} {...map} height={height} ornamentCovers={covers} />
      {veil !== null && <OfflineVeil color={veil} covers={covers} />}
    </>
  );
}
