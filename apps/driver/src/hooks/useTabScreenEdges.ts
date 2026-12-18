import type { Edge } from 'react-native-safe-area-context';
import { SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { tabBarHidden } from '@/lib/tabBar';
import { useDriverRideStore } from '@/stores/ride.store';

const ALL_EDGES: ReadonlyArray<Edge> = ['top', 'right', 'bottom', 'left'];

/** The Screen owns the home indicator only while its tab bar is hidden. */
export function useTabScreenEdges(): ReadonlyArray<Edge> {
  const hidden = useDriverRideStore((s) => tabBarHidden(s.activeTrip));
  return hidden ? ALL_EDGES : SCREEN_EDGES_NO_BOTTOM;
}
