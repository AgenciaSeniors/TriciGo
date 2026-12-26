// ============================================================
// Test support: the ink of a text on the surface that is really painted behind
// it, in either theme, on a whole rendered screen (TG-100).
//
// `nativewindColors` answers what one element paints. A screen needs two more
// things: its page, which `Screen` paints on a SafeAreaView whose stub drops
// className, and one call that measures a text as the person sees it.
//
// Use from a test, together with the className recorder of `react-native`, which
// is what writes the page's classes down:
//   vi.mock('react-native-safe-area-context', async (orig) =>
//     (await import('./support/textOnSurface')).pageRecorder(await orig()));
// ============================================================

import { createElement, type ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor, type Scheme,
} from './nativewindColors';

/** react-native-safe-area-context with a SafeAreaView that keeps its className for the measurements. */
export function pageRecorder<T extends Record<string, unknown>>(safeArea: T): T {
  const Actual = safeArea.SafeAreaView as ComponentType<Record<string, unknown>>;
  const SafeAreaView = ({ className, ...props }: { className?: string } & Record<string, unknown>) =>
    createElement(
      View,
      { style: StyleSheet.absoluteFill, className } as never,
      createElement(Actual, props),
    );
  return { ...safeArea, SafeAreaView };
}

export interface Measured {
  /** WCAG contrast of the text on what is painted behind it. */
  ratio: number;
  /** Hex of the text and of its surface, as painted. */
  ink: string;
  surface: string;
  label: string;
}

/**
 * Measures `el`. Everything behind a text has to come from the screen itself, so
 * a text whose surface is not opaque by the root of the page is an error of the
 * test, unless `base` says what the component sits on.
 */
export async function measureText(el: Element, scheme: Scheme, base?: string): Promise<Measured> {
  const nw = await compileNativewind(allClasses(document.body));
  const text = textColor(el, nw, scheme);
  if (!text) throw new Error(`"${el.textContent}" has no text color`);
  // Two different bases give the same surface only when the screen paints an opaque one.
  const [onBlack, onWhite] = ['#000000', '#ffffff'].map((b) => backgroundBehind(el, nw, scheme, parseColor(b)!));
  if (!base && hex(onBlack!) !== hex(onWhite!)) {
    throw new Error(`"${el.textContent}" has nothing opaque behind it: pass the color it sits on`);
  }
  const surface = base ? backgroundBehind(el, nw, scheme, parseColor(base)!) : onWhite!;
  const ink = over(text.color, surface);
  const ratio = contrast(ink, surface);
  return {
    ratio,
    ink: hex(ink),
    surface: hex(surface),
    label: `"${el.textContent}" ${hex(ink)} on ${hex(surface)} in ${scheme}: ${ratio.toFixed(2)}:1 (${text.from})`,
  };
}

/** The contrast a text of normal size needs (WCAG 2 AA). */
export const NORMAL_TEXT = 4.5;
