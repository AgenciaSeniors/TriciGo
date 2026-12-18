// ============================================================
// TG-104: read the shared header, the screen gutter and the section labels off
// a rendered screen. react-native-web ignores className, so everything here is
// read from the inline styles the shared pieces (@tricigo/ui ScreenHeader,
// Screen, ScreenTitle, SectionLabel) set.
// ============================================================

import { createElement, forwardRef, type ComponentType } from 'react';
import { getButton } from './dom';

const pt = (v: string) => parseFloat(v) || 0;

export interface SharedHeaderReading {
  /** Width and height of the back button's visible face. */
  circle: [number, number];
  /** Minimum height of the line the button and the title share. */
  lineMinHeight: number;
  /** The text on that line besides the button (the title). */
  title: string;
  /** Font family of the title. */
  titleFont: string;
}

/**
 * The shared header of the screen, found by its back button. Throws when the
 * screen has no back button with that label.
 */
export function readSharedHeader(backLabel = 'Volver'): SharedHeaderReading {
  const button = getButton(backLabel);
  const face = button.firstElementChild as HTMLElement | null;
  const line = button.parentElement as HTMLElement;
  const titleEl = Array.from(line.querySelectorAll<HTMLElement>('[role="heading"], div[dir], span'))
    .find((el) => el.textContent && !button.contains(el) && el.style.fontFamily) ?? null;
  return {
    circle: [pt(face?.style.width ?? ''), pt(face?.style.height ?? '')],
    lineMinHeight: pt(line.style.minHeight),
    title: titleEl?.textContent ?? '',
    titleFont: titleEl?.style.fontFamily ?? '',
  };
}

/** Every element drawn in the shared section label type (JetBrains Mono caps). */
export function sectionLabels(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('*'))
    .filter((el) => el.style.fontFamily.includes('JetBrainsMono_600SemiBold') && el.style.textTransform === 'uppercase')
    .map((el) => el.textContent ?? '');
}

// ── Side margin ──────────────────────────────────────────────────
// react-native-web drops className, so a screen's `px-4` never reaches the DOM.
// `recordClassNames` wraps View, Text, Pressable and ScrollView to copy it into
// a data attribute (use it from the test's react-native mock), and `sideMargin`
// adds up, from an element to the page, the left padding and margin of every
// ancestor: inline styles and the spacing classes recorded.


const CLASS_ATTR = 'data-tg-class';

/**
 * react-native with View, Text, Pressable and ScrollView copying className into
 * a data attribute. From a test:
 *   vi.mock('react-native', async (orig) =>
 *     (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await orig()));
 */
export function recordClassNames<T extends Record<string, unknown>>(RN: T): T {
  const wrap = (Component: unknown) =>
    forwardRef<unknown, { className?: string; dataSet?: Record<string, unknown> }>(function Recorded(props, ref) {
      const dataSet = props.className ? { ...props.dataSet, tgClass: props.className } : props.dataSet;
      return createElement(Component as ComponentType<Record<string, unknown>>, { ...props, ref, dataSet });
    });
  const recorded = {
    View: wrap(RN.View),
    Text: wrap(RN.Text),
    Pressable: wrap(RN.Pressable),
    ScrollView: wrap(RN.ScrollView),
  };
  const base = (RN.default ?? {}) as Record<string, unknown>;
  return { ...RN, ...recorded, default: { ...base, ...recorded } } as T;
}

/** Left spacing (pt) a Tailwind class adds: px-, pl-, p-, mx-, ml- (4 pt per step). */
function classLeft(cls: string): number {
  const m = cls.match(/^(px|pl|p|mx|ml)-(\[(\d+(?:\.\d+)?)px\]|(\d+(?:\.\d+)?))$/);
  if (!m) return 0;
  return m[3] !== undefined ? Number(m[3]) : Number(m[4]) * 4;
}

/** The distance (pt) from the page's left edge to `el`'s content. */
export function sideMargin(el: Element): number {
  let total = 0;
  for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
    const style = (node as HTMLElement).style;
    if (node !== el) total += pt(style?.paddingLeft ?? '');
    total += pt(style?.marginLeft ?? '');
    for (const cls of (node.getAttribute(CLASS_ATTR) ?? '').split(/\s+/)) {
      if (node === el && /^(px|pl|p)-/.test(cls)) continue;
      total += classLeft(cls);
    }
  }
  return total;
}
