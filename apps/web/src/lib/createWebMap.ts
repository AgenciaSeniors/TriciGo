import mapboxgl from 'mapbox-gl';
import { createMapboxWebMap } from '@tricigo/utils/mapOrnaments';

/**
 * TG-8: every web map shows the Mapbox logo and a compact attribution, both
 * top-left. The bottom of our maps is covered (the confirm bar of /book, the
 * panel and the trip bar of /track) and the zoom buttons sit top-right.
 */
const CORNER = 'top-left' as const;

export function createWebMap(
  options: mapboxgl.MapOptions,
  onUnavailable: () => void,
  reportError: (error: Error) => void = (error) => console.error(error),
) {
  let map: mapboxgl.Map | undefined;
  try {
    if (mapboxgl.supported()) map = createMapboxWebMap(mapboxgl, options, CORNER);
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
