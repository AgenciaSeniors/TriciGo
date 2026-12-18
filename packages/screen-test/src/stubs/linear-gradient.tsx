// Screen tests — stand-in for expo-linear-gradient: a plain View.
import { createElement, type ReactNode } from 'react';
import { View } from 'react-native-web';

export function LinearGradient({ children, style }: { children?: ReactNode; style?: unknown }) {
  return createElement(View, { style: style as never }, children);
}
