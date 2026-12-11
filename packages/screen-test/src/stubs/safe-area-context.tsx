// Screen tests — stand-in for react-native-safe-area-context.
//
// No insets unless a test sets them with setSafeAreaInsets (import it from
// '@tricigo/screen-test/safe-area'). SafeAreaView pads the edges it is given
// with the insets, like the native view: all four by default, only the listed
// ones with `edges`.
import { createElement, type ReactNode } from 'react';
import { View } from 'react-native-web';
import { currentSafeAreaInsets, NO_INSETS, type EdgeInsets } from '../safeAreaInsets';

type Edge = 'top' | 'right' | 'bottom' | 'left';
type EdgeMode = 'off' | 'additive' | 'maximum';

export function useSafeAreaInsets(): EdgeInsets {
  return currentSafeAreaInsets();
}

export function useSafeAreaFrame() {
  return { x: 0, y: 0, width: 360, height: 800 };
}

const ALL_EDGES: Record<Edge, EdgeMode> = { top: 'additive', right: 'additive', bottom: 'additive', left: 'additive' };

function edgeModes(edges: unknown): Record<Edge, EdgeMode> {
  if (edges == null) return ALL_EDGES;
  if (Array.isArray(edges)) {
    const on = new Set(edges as Edge[]);
    return {
      top: on.has('top') ? 'additive' : 'off',
      right: on.has('right') ? 'additive' : 'off',
      bottom: on.has('bottom') ? 'additive' : 'off',
      left: on.has('left') ? 'additive' : 'off',
    };
  }
  const record = edges as Partial<Record<Edge, EdgeMode>>;
  return {
    top: record.top ?? 'off',
    right: record.right ?? 'off',
    bottom: record.bottom ?? 'off',
    left: record.left ?? 'off',
  };
}

export function SafeAreaView({
  children,
  style,
  edges,
  testID,
}: {
  children?: ReactNode;
  style?: unknown;
  edges?: unknown;
  testID?: string;
}) {
  const modes = edgeModes(edges);
  const insets = currentSafeAreaInsets();
  const pad = (edge: Edge) => (modes[edge] === 'off' ? 0 : insets[edge]);
  const padding = {
    paddingTop: pad('top'),
    paddingRight: pad('right'),
    paddingBottom: pad('bottom'),
    paddingLeft: pad('left'),
  };
  return createElement(
    View,
    { style: [style, padding] as never, testID: testID ?? 'safe-area-view' },
    children,
  );
}

export function SafeAreaProvider({ children }: { children?: ReactNode }) {
  return children ?? null;
}

export const initialWindowMetrics = { insets: NO_INSETS, frame: { x: 0, y: 0, width: 360, height: 800 } };
