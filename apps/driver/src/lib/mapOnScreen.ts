import { createElement, forwardRef, useEffect, useState, type ComponentType } from 'react';

interface MapOnScreen {
  styleURL?: string;
}

/** In the order they were opened. The home's stays under whatever is opened on top of it. */
const maps: MapOnScreen[] = [];

/**
 * The style of the driver's map: the one its MapView has been given, whatever the reason.
 * The offline packs ask here (useDynamicOfflineMap). Null while no map is open.
 */
export function styleOnScreen(): string | null {
  return maps[0]?.styleURL ?? null;
}

/** The library's MapView, which also leaves its style where styleOnScreen can read it. */
export function withStyleOnScreen<P extends MapOnScreen>(MapView: ComponentType<P>) {
  return forwardRef<unknown, P>(function MapViewOnScreen(props, ref) {
    const { styleURL } = props as MapOnScreen;
    const [map] = useState<MapOnScreen>({});
    useEffect(() => {
      maps.push(map);
      return () => void maps.splice(maps.indexOf(map), 1);
    }, [map]);
    useEffect(() => {
      map.styleURL = styleURL;
    }, [map, styleURL]);
    return createElement(MapView, { ...(props as P), ref } as P);
  });
}
