import type { ReactNode } from 'react';
import { StyleSheet, type Animated } from 'react-native';

/** The background of the native splash (app.json), so there is no jump when it hides. */
export const OPENING_BACKGROUND = '#0F0F23';

/** What OpeningSplash gives to each of its drawings. */
export interface OpeningDrawingProps {
  /** The movement, from 0 to 1. */
  clock: Animated.Value;
  /** The drawing giving way to the app, from 0 to 1. */
  opens: Animated.Value;
  /** The picture of the native splash, at its size. */
  pin: ReactNode;
  /** "TriciGo", this wide. */
  name: (width: number) => ReactNode;
  tagline: ReactNode;
}

export const openingStyles = StyleSheet.create({
  /** Its children are placed from the centre of the screen. */
  stage: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
});
