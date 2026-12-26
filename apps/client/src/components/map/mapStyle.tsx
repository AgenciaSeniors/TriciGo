// ============================================================
// The style of the rider's maps: the brand's colours over Mapbox's own light-v11 and
// dark-v11, the floors every other layer stands on, and what the rider sees while the
// style is not on the phone yet (TG-8).
//
// The style stays Mapbox's, so an offline pack holds what the screen draws. What changes
// is the paint of the layers it already has (`existing`), see mapBrand.ts.
// ============================================================

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, View } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { Button } from '@tricigo/ui/Button';
import { Text } from '@tricigo/ui/Text';
import { Motion } from '@tricigo/ui/motion';
import {
  camelPaint, mapBasePaint, mapStyleFor, MAP_STYLE_FIRST_LABEL_LAYER_ID, MAP_THEME, type MapThemeName, type MapThemeTokens,
} from '@tricigo/utils';
import { useDrawableMapTheme } from '@/hooks/useDynamicOfflineMap';
import { useThemeStore } from '@/stores/theme.store';
import { getMapboxGL } from '@/lib/mapbox';

/** A style that has not come in this time is not coming on its own soon enough. */
const STYLE_TIMEOUT_MS = 10_000;

export interface MapStyle {
  theme: MapThemeName;
  tokens: MapThemeTokens;
  styleURL: string;
  /** The style is loaded: layers can join the map. */
  ready: boolean;
  /** It did not come. */
  failed: boolean;
  /** Changes when the map has to be built again. */
  attempt: number;
  /** One number per load of the map, never repeated: a theme that comes back is another load. */
  load: number;
  onLoaded: () => void;
  retry: () => void;
}

/**
 * The style of the app's theme, and whether the map can take layers.
 *
 * A layer that joins the map while its style is loading keeps its place and loses its
 * paint: a circle draws black, a symbol draws nothing. React Native only sends a style that
 * changed, so it stays like that. The vehicle of the ride did: opening the ride with the
 * driver's last position on the phone mounted it before the style. So nothing joins the map
 * until the style is loaded, and changing the theme closes the gate again in the same render.
 */
export function useMapStyle(): MapStyle {
  // The app's theme, not the phone's: who forces light or dark in Settings expects the map to follow.
  const wanted: MapThemeName = useThemeStore((s) => s.resolvedScheme) === 'dark' ? 'dark' : 'light';
  // Without signal, the theme of the pack that is on the phone: the other one would be a blank map.
  const { mapTheme: theme, onStyleLoaded } = useDrawableMapTheme(wanted);
  const styleURL = mapStyleFor(theme);
  const [gate, setGate] = useState({ styleURL, ready: false, failed: false, attempt: 0, load: 0 });
  if (gate.styleURL !== styleURL) setGate({ ...gate, styleURL, ready: false, failed: false, load: gate.load + 1 });

  const { ready, attempt, load } = gate;
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setGate((g) => (g.ready ? g : { ...g, failed: true })), STYLE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [ready, styleURL, attempt]);

  // Also after the timeout: Mapbox keeps asking, and the style can come late.
  // Not of a load that is gone: it says nothing of the map on screen (TG-355).
  const loadNow = useRef(load);
  loadNow.current = load;
  const onLoaded = useCallback(() => {
    if (loadNow.current !== load) return;
    setGate((g) => (g.ready ? g : { ...g, ready: true, failed: false }));
    onStyleLoaded();
  }, [onStyleLoaded, load]);
  const retry = useCallback(() => setGate((g) => ({ ...g, ready: false, failed: false, attempt: g.attempt + 1, load: g.load + 1 })), []);

  return { theme, tokens: MAP_THEME[theme], styleURL, ready, failed: gate.failed, attempt, load, onLoaded, retry };
}

const LAYER_OF = { background: 'BackgroundLayer', fill: 'FillLayer', line: 'LineLayer', symbol: 'SymbolLayer' } as const;

/** The names Mapbox gives to a handful of famous places. */
const FAMOUS_PLACES = 'poi-label';

/**
 * The brand's base: land, water, streets and names. Mount it once the style is ready.
 * `places`: PlacesLayer names them all, so the style's own handful goes.
 */
export const MapBase = React.memo(function MapBase({ theme, places = false }: { theme: MapThemeName; places?: boolean }) {
  const MapboxGL = getMapboxGL();
  if (!MapboxGL) return null;
  return (
    <>
      {mapBasePaint(theme).map(({ id, type, paint }) => {
        const Layer = MapboxGL[LAYER_OF[type]];
        const hidden = places && id === FAMOUS_PLACES;
        return <Layer key={id} id={id} existing style={{ ...camelPaint(paint), ...(hidden ? { visibility: 'none' } : null) }} />;
      })}
    </>
  );
});

/**
 * The floors of the map, from the ground up. A layer goes on its floor with
 * `belowLayerID={FLOOR.x}`: otherwise a new layer lands on top of everything, and the pickup
 * drawn after the vehicle hid it, or the 3D buildings turned on during a ride hid the route.
 * The first three are under the street names, so the names can always be read.
 */
export const FLOOR = {
  ground: 'tricigo-floor-ground',
  route: 'tricigo-floor-route',
  halo: 'tricigo-floor-halo',
  nearby: 'tricigo-floor-nearby',
  pins: 'tricigo-floor-pins',
  vehicle: 'tricigo-floor-vehicle',
} as const;

const NOTHING = { type: 'FeatureCollection' as const, features: [] };

/** Layers without a single feature: they mark the floors and draw nothing, whatever happens to their paint. */
export const MapFloors = React.memo(function MapFloors() {
  const MapboxGL = getMapboxGL();
  if (!MapboxGL) return null;
  return (
    <MapboxGL.ShapeSource id="tricigo-floors" shape={NOTHING}>
      <MapboxGL.SymbolLayer id={FLOOR.ground} belowLayerID={MAP_STYLE_FIRST_LABEL_LAYER_ID} />
      <MapboxGL.SymbolLayer id={FLOOR.route} belowLayerID={MAP_STYLE_FIRST_LABEL_LAYER_ID} />
      <MapboxGL.SymbolLayer id={FLOOR.halo} belowLayerID={MAP_STYLE_FIRST_LABEL_LAYER_ID} />
      <MapboxGL.SymbolLayer id={FLOOR.nearby} />
      <MapboxGL.SymbolLayer id={FLOOR.pins} />
      <MapboxGL.SymbolLayer id={FLOOR.vehicle} />
    </MapboxGL.ShapeSource>
  );
});

/** Long enough to see that something is loading, short enough not to look broken. */
const SPINNER_AFTER_MS = 1_200;

/**
 * Covers the map with the colour of its land until the style and the brand's paint are on it.
 * Give it a key with `map.load`: each load is a new veil. Not the bare number, which can be the key of the map beside it.
 * `onGone`: nothing covers the map any more.
 */
export function MapVeil({ map, onGone }: { map: MapStyle; onGone?: () => void }) {
  const { t } = useTranslation('rider');
  const opacity = useRef(new Animated.Value(1)).current;
  const [gone, setGone] = useState(false);
  const [slow, setSlow] = useState(false);
  const { ready, failed, tokens } = map;

  useEffect(() => {
    if (!ready) {
      const timer = setTimeout(() => setSlow(true), SPINNER_AFTER_MS);
      return () => clearTimeout(timer);
    }
    // One beat for Mapbox to paint the base, then the map appears as one thing.
    const fade = Motion.timing(opacity, { toValue: 0, duration: 240, useNativeDriver: true });
    const beat = setTimeout(() => fade.start(({ finished }) => {
      if (!finished) return;
      setGone(true);
      onGone?.();
    }), 120);
    return () => {
      clearTimeout(beat);
      fade.stop();
    };
    // Each veil answers to who mounted it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, opacity]);

  if (gone) return null;
  return (
    <Animated.View
      testID="map-veil"
      pointerEvents={failed ? 'auto' : 'none'}
      style={{
        position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity, backgroundColor: tokens.base.land,
        alignItems: 'center', justifyContent: 'center', padding: 16,
      }}
    >
      {!ready && failed && (
        <View style={{ alignItems: 'center', gap: 12 }}>
          <Text variant="bodySmall" accessibilityRole="alert" style={{ color: tokens.base.labelStrong, textAlign: 'center' }}>
            {t('map.load_failed')}
          </Text>
          <Button title={t('common:retry')} variant="secondary" size="sm" className="min-h-[44px]" onPress={map.retry} />
        </View>
      )}
      {!ready && !failed && slow && (
        <ActivityIndicator color={tokens.base.label} accessibilityLabel={t('ride.loading_map')} />
      )}
    </Animated.View>
  );
}
