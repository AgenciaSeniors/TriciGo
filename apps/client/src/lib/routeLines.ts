import { routeDashArray, type MapThemeTokens, type RouteStroke } from '@tricigo/utils';

/** Lifts the line off the map without another edge on it. */
const SHADOW = { color: '#000000', extra: 5, blur: 4, opacity: 0.16 } as const;
const ROUND = { lineCap: 'round', lineJoin: 'round' } as const;

export interface RouteLine {
  id: string;
  style: Record<string, unknown>;
}

/** The trip, bottom to top: a soft shadow and two opaque strokes. */
export function tripLines(stroke: RouteStroke, tokens: MapThemeTokens): RouteLine[] {
  return [
    { id: 'routeShadow', style: { ...ROUND, lineColor: SHADOW.color, lineWidth: stroke.casing + SHADOW.extra, lineBlur: SHADOW.blur, lineOpacity: SHADOW.opacity } },
    { id: 'routeCasing', style: { ...ROUND, lineColor: tokens.route.casing, lineWidth: stroke.casing } },
    { id: 'routeLine', style: { ...ROUND, lineColor: tokens.route.center, lineWidth: stroke.width } },
  ];
}

/** The driver's way to the pickup: dashes over a casing without gaps. */
export function approachLines(stroke: RouteStroke, tokens: MapThemeTokens): RouteLine[] {
  return [
    { id: 'driverRouteCasing', style: { ...ROUND, lineColor: tokens.route.casing, lineWidth: stroke.casing } },
    {
      id: 'driverRouteLine',
      style: {
        lineColor: tokens.route.center,
        lineWidth: stroke.width,
        lineDasharray: routeDashArray(stroke),
        // A round cap grows each dash by its width, and the gaps close.
        lineCap: 'butt',
        lineJoin: 'round',
      },
    },
  ];
}
