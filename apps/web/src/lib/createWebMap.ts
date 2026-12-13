import mapboxgl from 'mapbox-gl';

export function createWebMap(
  options: mapboxgl.MapOptions,
  onUnavailable: () => void,
  reportError: (error: Error) => void = (error) => console.error(error),
) {
  let map: mapboxgl.Map | undefined;
  try {
    if (mapboxgl.supported()) map = new mapboxgl.Map(options);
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
