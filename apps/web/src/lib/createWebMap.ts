import mapboxgl from 'mapbox-gl';
import { createMapboxWebMap } from '@tricigo/utils/mapOrnaments';

/**
 * TG-8: every web map shows the Mapbox logo and the credits, folded in the "i"
 * button, one in each bottom corner. lib/map/map.css keeps both corners over what
 * covers the map (the panel of a ride).
 */
const CORNERS = { logo: 'bottom-left', attribution: 'bottom-right' } as const;

export function createWebMap(
  options: mapboxgl.MapOptions,
  onUnavailable: () => void,
  reportError: (error: Error) => void = (error) => console.error(error),
) {
  let map: mapboxgl.Map | undefined;
  try {
    if (mapboxgl.supported()) map = createMapboxWebMap(mapboxgl, options, CORNERS);
  } catch {
    // Context creation can throw even when the support probe passed.
  }
  if (!map) {
    onUnavailable();
    return;
  }

  let loaded = false;
  const onLoad = () => { loaded = true; };
  const onError = ({ error }: { error: Error }) => {
    if (!loaded && /\bwebgl\d*\b/i.test(error.message)) {
      onUnavailable();
    } else {
      reportError(error);
    }
  };
  map.on('load', onLoad);
  map.on('error', onError);

  return {
    map,
    stopWatching: () => {
      map.off('load', onLoad);
      map.off('error', onError);
    },
  };
}
