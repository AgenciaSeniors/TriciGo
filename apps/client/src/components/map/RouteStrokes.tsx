// ============================================================
// The lines of the rider's maps on the phone (TG-8). How they look is in lib/routeLines.
//
// `behind` is the share of the line that is not drawn: what the driver already drove. Every
// stroke takes the same one, so nothing is left under the orange that went away.
// `lineMetrics` on the source is what makes it work: without it Mapbox ignores the trim.
// ============================================================

import React, { useMemo } from 'react';
import type { MapThemeTokens, RouteStroke } from '@tricigo/utils';
import type { RoutePath } from '@/lib/vehicleTrack';
import { approachLines, tripLines, type RouteLine } from '@/lib/routeLines';
import { getMapboxGL } from '@/lib/mapbox';
import { FLOOR } from './mapStyle';

interface StrokesProps {
  path: RoutePath;
  stroke: RouteStroke;
  tokens: MapThemeTokens;
  behind: number;
}

const strokes = (source: string, lines: (stroke: RouteStroke, tokens: MapThemeTokens) => RouteLine[]) =>
  function Strokes({ path, stroke, tokens, behind }: StrokesProps) {
    const MapboxGL = getMapboxGL();
    const shape = useMemo(() => ({
      type: 'Feature' as const,
      geometry: { type: 'LineString' as const, coordinates: path.points.map((p) => [p.longitude, p.latitude]) },
      properties: {},
    }), [path]);
    return (
      <MapboxGL.ShapeSource id={source} lineMetrics shape={shape}>
        {lines(stroke, tokens).map(({ id, style }) => (
          <MapboxGL.LineLayer key={id} id={id} belowLayerID={FLOOR.route} style={{ ...style, lineTrimOffset: [0, behind] }} />
        ))}
      </MapboxGL.ShapeSource>
    );
  };

export const TripStrokes = React.memo(strokes('route', tripLines));
export const ApproachStrokes = React.memo(strokes('driver-to-pickup-route', approachLines));
