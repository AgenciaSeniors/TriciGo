// ============================================================
// The brand's map colours as CSS variables (TG-8).
//
// What Mapbox draws takes its colours from packages/utils/src/mapBrand.ts by
// JavaScript. What is HTML over the map (the pins, the vehicle's halo, the
// state of a map that has not loaded) and the dots of the page that stand for
// the pins read the same values from here: one <style> with both themes, so a
// change of theme repaints them without a line of JavaScript.
// ============================================================

import { MAP_PICKUP_SIZE, MAP_THEME, VEHICLE_MARKER_LENGTH, type MapThemeName } from '@tricigo/utils/mapBrand';
import { DROPOFF_PIN_HEIGHT, DROPOFF_PIN_WIDTH } from './dropoffPin';
import { STOP_MARKER_SIZE } from './markers';

function variables(theme: MapThemeName): string {
  const { base, route, pickup, dropoff, self, halo } = MAP_THEME[theme];
  const values: Record<string, string | number> = {
    land: base.land,
    building: base.building,
    street: base.street,
    arterial: base.arterial,
    park: base.park,
    water: base.water,
    secondary: base.label,
    label: base.labelStrong,
    'route-center': route.center,
    'route-casing': route.casing,
    'pickup-disc': pickup.disc,
    'pickup-dot': pickup.dot,
    'pickup-rim': pickup.rim,
    'dropoff-fill': dropoff.fill,
    'dropoff-glyph': dropoff.glyph,
    'self-fill': self.fill,
    'self-ring': self.ring,
    'halo-color': halo.color,
    'halo-opacity': halo.opacity,
  };
  return Object.entries(values).map(([name, value]) => `--map-${name}:${value}`).join(';');
}

const SIZES = [
  `--map-pickup-size:${MAP_PICKUP_SIZE.disc}px`,
  `--map-pickup-rim-size:${MAP_PICKUP_SIZE.rim}px`,
  `--map-pickup-dot-size:${MAP_PICKUP_SIZE.dot}px`,
  `--map-dropoff-width:${DROPOFF_PIN_WIDTH}px`,
  `--map-dropoff-height:${DROPOFF_PIN_HEIGHT.toFixed(2)}px`,
  `--map-stop-size:${STOP_MARKER_SIZE}px`,
  `--map-vehicle-size:${VEHICLE_MARKER_LENGTH.trip}px`,
].join(';');

/** <html data-theme> always carries the theme on screen (lib/webTheme.ts). */
export const MAP_THEME_CSS =
  `:root{${SIZES};${variables('light')}}[data-theme="dark"]{${variables('dark')}}`;
