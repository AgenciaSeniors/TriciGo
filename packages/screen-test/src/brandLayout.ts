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
  /** Color of the title, as the browser computes it (`rgb(r, g, b)`). */
  titleColor: string;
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
    titleColor: titleEl ? window.getComputedStyle(titleEl).color : '',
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

// NativeWind turns a rem into 14 pt (inlineRem; nativewind/dist/metro withNativeWind
// defaults it to 14, and both apps' metro.config.js keep the default), so `px-4` is
// 14 pt on the phone and `px-5` 17.5. Tailwind's spacing scale: step n is n/4 rem,
// `px` is 1 px, `[Npx]` is N. src/__tests__/brandLayout.test.tsx checks this against
// NativeWind's own compiler with the app's Tailwind config.
const INLINE_REM = 14;

function spacingValue(raw: string): number | null {
  if (raw === 'px') return 1;
  const arbitrary = raw.match(/^\[(\d+(?:\.\d+)?)px\]$/);
  if (arbitrary) return Number(arbitrary[1]);
  if (/^\d+(?:\.\d+)?$/.test(raw)) return (Number(raw) / 4) * INLINE_REM;
  return null;
}

// Within one property Tailwind writes p- before px- before pl- (and m- before mx-
// before ml-, py- before pt-), so the later one wins when a view has several.
type Edge = 'left' | 'top';
const ORDER: Record<Edge, { padding: readonly string[]; margin: readonly string[] }> = {
  left: { padding: ['p', 'px', 'pl'], margin: ['m', 'mx', 'ml'] },
  top: { padding: ['p', 'py', 'pt'], margin: ['m', 'my', 'mt'] },
};
const SPACING_CLASS = /^(px|py|pl|pt|p|mx|my|ml|mt|m)-(.+)$/;

/** The left padding and margin (pt) NativeWind gives a single class; 0 for any other class. */
export function classSpacingLeft(cls: string): { padding: number; margin: number } {
  const m = cls.match(SPACING_CLASS);
  const value = m ? spacingValue(m[2]!) : null;
  if (!m || value === null || !(ORDER.left.padding.includes(m[1]!) || ORDER.left.margin.includes(m[1]!))) {
    return { padding: 0, margin: 0 };
  }
  return m[1]!.startsWith('p') ? { padding: value, margin: 0 } : { padding: 0, margin: value };
}

/** The value the winning class of `order` gives, or null when the view has none. */
function winningClass(classes: string[], order: readonly string[]): number | null {
  let best: { rank: number; value: number } | null = null;
  for (const cls of classes) {
    const m = cls.match(SPACING_CLASS);
    const value = m ? spacingValue(m[2]!) : null;
    if (!m || value === null) continue;
    const rank = order.indexOf(m[1]!);
    if (rank < 0) continue;
    if (!best || rank >= best.rank) best = { rank, value };
  }
  return best ? best.value : null;
}

type SideProp = 'paddingLeft' | 'marginLeft' | 'paddingTop' | 'marginTop';

/**
 * One side property of a view: its style (inline, or StyleSheet.create, which
 * react-native-web draws as a class of its own) wins over a NativeWind class, as
 * on the phone, where the class's style comes first in the style array.
 */
function sideValue(node: HTMLElement, prop: SideProp, classValue: number | null): number {
  if (node.style[prop] !== '') return pt(node.style[prop]);
  const computed = pt(window.getComputedStyle(node)[prop]);
  if (computed !== 0) return computed;
  return classValue ?? 0;
}

function edgeOffset(el: Element, edge: Edge): number {
  const [padding, margin]: [SideProp, SideProp] = edge === 'left' ? ['paddingLeft', 'marginLeft'] : ['paddingTop', 'marginTop'];
  let total = 0;
  for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
    const html = node as HTMLElement;
    const classes = (node.getAttribute(CLASS_ATTR) ?? '').split(/\s+/).filter(Boolean);
    if (node !== el) total += sideValue(html, padding, winningClass(classes, ORDER[edge].padding));
    total += sideValue(html, margin, winningClass(classes, ORDER[edge].margin));
  }
  return total;
}

/** The distance (pt) from the page's left edge to `el`'s content. */
export function sideMargin(el: Element): number {
  return edgeOffset(el, 'left');
}

/**
 * The distance (pt) from the top of the page to the shared header's line (the
 * row with the back button), safe area included. Throws if anything is drawn
 * above the header: the reading only holds for a header at the top of the page.
 */
export function headerTop(backLabel = 'Volver'): number {
  const line = getButton(backLabel).parentElement as HTMLElement;
  for (let node: Element | null = line; node && node.parentElement && node !== document.body; node = node.parentElement) {
    for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) {
      const style = window.getComputedStyle(prev);
      if (style.position === 'absolute' || style.position === 'fixed' || style.display === 'none') continue;
      if (!(prev as HTMLElement).textContent && prev.children.length === 0) continue;
      throw new Error(`something is drawn above the header: ${prev.outerHTML.slice(0, 120)}`);
    }
  }
  return edgeOffset(line, 'top');
}

// ── A row of equal actions ───────────────────────────────────────
// jsdom lays nothing out, so the width each child of a row gets is worked out
// from its style, the way flexbox would: a fixed `width` takes that, and the
// rest of the row is shared by `flexGrow`. The row's width is the window less
// its side margin on both sides (the screens are symmetric).

export interface RowFit {
  /** Width (pt) the row has: the window less its side margins. */
  available: number;
  /** Width (pt) each child takes; NaN for a child with neither width nor flex. */
  widths: number[];
}

export function rowFit(row: HTMLElement, windowWidth: number): RowFit {
  const available = windowWidth - 2 * sideMargin(row) - pt(row.style.paddingLeft) - pt(row.style.paddingRight);
  const children = Array.from(row.children) as HTMLElement[];
  const fixed = children.map((c) => (c.style.width.endsWith('px') ? pt(c.style.width) : null));
  const grow = children.map((c, i) => (fixed[i] === null ? pt(c.style.flexGrow) : 0));
  const left = available - fixed.reduce<number>((s, w) => s + (w ?? 0), 0);
  const totalGrow = grow.reduce((s, g) => s + g, 0);
  return {
    available,
    widths: children.map((_, i) => fixed[i] ?? (grow[i]! > 0 ? (left * grow[i]!) / totalGrow : Number.NaN)),
  };
}

// ── Contrast ─────────────────────────────────────────────────────

function channels(color: string): [number, number, number] {
  const hex = color.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgb = color.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  throw new Error(`not a color: ${color}`);
}

function luminance(color: string): number {
  const [r, g, b] = channels(color).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two opaque colors (`#rrggbb` or `rgb(…)`). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
