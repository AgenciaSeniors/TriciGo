import { useEffect } from 'react';
import { onDeviceReconnect } from '@tricigo/api';
import { useMapStyle, type MapStyle } from '@/components/map/mapStyle';

/**
 * The style of the maps of the app's build for the web, with the same veil, message and "Reintentar"
 * as on the phone. There Mapbox keeps asking for a style that did not come; mapbox-gl asks once, so
 * here the map is built again when the signal is back (TG-8).
 */
export function useWebMapStyle(): MapStyle {
  const map = useMapStyle();
  const { ready, retry } = map;
  useEffect(() => (ready ? undefined : onDeviceReconnect(retry)), [ready, retry]);
  return map;
}
