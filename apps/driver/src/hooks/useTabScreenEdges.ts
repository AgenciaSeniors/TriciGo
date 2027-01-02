import type { Edge } from 'react-native-safe-area-context';
import { SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';

/** For the tabs other than home: their bar is always there (tabBar.ts), and it is over the home indicator. */
export function useTabScreenEdges(): ReadonlyArray<Edge> {
  return SCREEN_EDGES_NO_BOTTOM;
}
