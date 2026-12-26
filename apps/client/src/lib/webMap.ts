// ============================================================
// The maps of the app's build for the web (TG-8): mapbox-gl with the same base, lines and pins
// as the phone. The values come from packages/utils/src/mapBrand.ts and lib/routeLines.
// ============================================================

import { Platform } from 'react-native';
import {
  logger, mapBasePaint, MAP_PICKUP_SIZE, MAP_STYLE_FIRST_LABEL_LAYER_ID, type GeoPoint, type MapThemeName, type MapThemeTokens,
} from '@tricigo/utils';
import { colors } from '@tricigo/theme';
import { MAP_MARKER_IMAGES, MOTO_DEPORTIVA_GLOW_IMAGE } from '@/components/mapMarkerImages';
import type { VehicleMarker } from '@/components/map/vehicleMarker';
import { dropSvg } from './dropShape';
import type { RouteLine } from './routeLines';

type Gl = typeof import('mapbox-gl');
type GlMap = import('mapbox-gl').Map;

let gl: Gl | null = null;
if (Platform.OS === 'web') {
  try {
    gl = require('mapbox-gl');
  } catch {
    logger.warn('[webMap] mapbox-gl not available');
  }
}

/** mapbox-gl with the token, or null on the phone and in a build without one. */
export function getWebMapbox(): Gl | null {
  const token = process.env.EXPO_PUBLIC_MAPBOX_TOKEN;
  if (!gl || !token) return null;
  // Its types leave the token out of the module; it is there.
  (gl as unknown as { accessToken: string }).accessToken = token;
  return gl;
}

/** mapbox-gl's own CSS, by a link: more reliable than require() with Metro. */
export function ensureMapboxCSS() {
  if (typeof document === 'undefined' || document.getElementById('mapbox-gl-css')) return;
  const link = document.createElement('link');
  link.id = 'mapbox-gl-css';
  link.rel = 'stylesheet';
  link.href = 'https://api.mapbox.com/mapbox-gl-js/v3.20.0/mapbox-gl.css';
  document.head.appendChild(link);
}

/** The brand's colours on the style's own layers. Again after each `setStyle`, which brings Mapbox's. */
export function paintBase(map: GlMap, theme: MapThemeName) {
  for (const { id, paint } of mapBasePaint(theme)) {
    if (!map.getLayer(id)) continue;
    for (const [name, value] of Object.entries(paint)) map.setPaintProperty(id, name as never, value as never);
  }
}

const LAYOUT = new Set(['line-cap', 'line-join']);

/** Draws a line under the street names, or brings the one that is there up to date; without points it takes it out. */
export function drawLine(map: GlMap, source: string, points: readonly GeoPoint[] | null, lines: RouteLine[]) {
  if (!points || points.length < 2) {
    for (const { id } of lines) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(source)) map.removeSource(source);
    return;
  }
  const data = {
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'LineString' as const, coordinates: points.map((p) => [p.longitude, p.latitude]) },
  };
  const existing = map.getSource(source);
  if (existing) (existing as import('mapbox-gl').GeoJSONSource).setData(data);
  else map.addSource(source, { type: 'geojson', data });
  const names = map.getLayer(MAP_STYLE_FIRST_LABEL_LAYER_ID) ? MAP_STYLE_FIRST_LABEL_LAYER_ID : undefined;
  for (const { id, style } of lines) {
    const spec: { layout: Record<string, unknown>; paint: Record<string, unknown> } = { layout: {}, paint: {} };
    for (const [key, value] of Object.entries(style)) {
      const name = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      if (value !== undefined) spec[LAYOUT.has(name) ? 'layout' : 'paint'][name] = value;
    }
    if (map.getLayer(id)) {
      for (const [name, value] of Object.entries(spec.paint)) map.setPaintProperty(id, name as never, value as never);
    } else {
      map.addLayer({ id, type: 'line', source, ...spec } as never, names);
    }
  }
}

/** Metro gives an image of the app as an object with its address. */
const assetUrl = (asset: unknown): string => String((asset as { uri?: string } | null)?.uri ?? asset);

function element(css: Partial<CSSStyleDeclaration>, text = ''): HTMLDivElement {
  const el = document.createElement('div');
  Object.assign(el.style, css);
  el.textContent = text;
  return el;
}

const disc = (size: number, fill: string, rim: string, rimWidth: number, ink: string, text = '') => element({
  boxSizing: 'border-box', width: `${size}px`, height: `${size}px`, borderRadius: '50%', background: fill, border: `${rimWidth}px solid ${rim}`,
  display: 'flex', alignItems: 'center', justifyContent: 'center', color: ink, fontWeight: '700', fontSize: '15px', lineHeight: '1',
}, text);

/** The pins of the phone's maps, as elements. Their point is the middle, and the tip for the drop. */
export const webPins = {
  pickup({ pickup }: MapThemeTokens): HTMLElement {
    const { disc: size, rim, dot } = MAP_PICKUP_SIZE;
    const el = disc(size, pickup.disc, pickup.rim, rim, pickup.dot);
    el.append(element({ width: `${dot}px`, height: `${dot}px`, borderRadius: '50%', background: pickup.dot }));
    return el;
  },
  dropoff({ dropoff }: MapThemeTokens): HTMLElement {
    const el = element({ lineHeight: '0' });
    el.innerHTML = dropSvg(dropoff);
    return el;
  },
  stop({ route, pickup, self }: MapThemeTokens, { number, done }: { number: number; done: boolean }): HTMLElement {
    // Black on the orange (6.3:1): white is 3.3:1.
    return done
      ? disc(31, self.fill, pickup.rim, 2.5, self.ring, String(number))
      : disc(31, route.center, pickup.rim, 2.5, colors.brand.black, String(number));
  },
  /** The same drawing as on the phone, as long as there. The marker turns it. */
  vehicle({ image, iconSize, glow }: VehicleMarker, opacity: number): HTMLElement {
    const el = element({ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: String(opacity), pointerEvents: 'none' });
    const draw = (name: string, css: Partial<CSSStyleDeclaration>) => {
      const img = document.createElement('img');
      img.src = assetUrl(MAP_MARKER_IMAGES[name as keyof typeof MAP_MARKER_IMAGES]);
      img.alt = '';
      Object.assign(img.style, { transform: `scale(${iconSize})`, maxWidth: 'none', ...css });
      el.append(img);
    };
    if (glow) draw(MOTO_DEPORTIVA_GLOW_IMAGE, { position: 'absolute' });
    draw(image, { position: 'relative' });
    return el;
  },
  /** A saved place, with its initial. The chosen one is the orange one. */
  place({ route, pickup }: MapThemeTokens, initial: string, chosen: boolean): HTMLElement {
    return chosen
      ? disc(36, route.center, pickup.rim, 3, colors.brand.black, initial)
      : disc(32, pickup.disc, pickup.rim, 3, pickup.dot, initial);
  },
};
