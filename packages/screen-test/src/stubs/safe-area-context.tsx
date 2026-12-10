// Screen tests — stand-in for react-native-safe-area-context: no insets.
import { createElement, type ReactNode } from 'react';
import { View } from 'react-native-web';

const insets = { top: 0, right: 0, bottom: 0, left: 0 };

export function useSafeAreaInsets() {
  return insets;
}

export function useSafeAreaFrame() {
  return { x: 0, y: 0, width: 360, height: 800 };
}

export function SafeAreaView({ children, style }: { children?: ReactNode; style?: unknown }) {
  return createElement(View, { style: style as never }, children);
}

export function SafeAreaProvider({ children }: { children?: ReactNode }) {
  return children ?? null;
}

export const initialWindowMetrics = { insets, frame: { x: 0, y: 0, width: 360, height: 800 } };
