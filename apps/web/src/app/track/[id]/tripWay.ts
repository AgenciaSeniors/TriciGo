import { fetchMultiStopRoute } from '@tricigo/utils';
import { fetchRoute, type RouteResult } from '../../../services/geoService';

/** A point as the router takes it. */
export interface WayPoint { lat: number; lng: number }

/** The points as a text: the same way is the same text, whatever read brought it. */
export const pointsKey = (points: readonly WayPoint[]): string => points.map((p) => `${p.lat},${p.lng}`).join('|');

export const pointsOf = (key: string): WayPoint[] => key.split('|').filter(Boolean).map((point) => {
  const [lat, lng] = point.split(',').map(Number);
  return { lat: lat!, lng: lng! };
});

/** The route from the first point to the last one, by all the others. */
export const routeThrough = (points: readonly WayPoint[]): Promise<RouteResult | null> =>
  (points.length > 2 ? fetchMultiStopRoute([...points]) : fetchRoute(points[0]!, points[1]!));
