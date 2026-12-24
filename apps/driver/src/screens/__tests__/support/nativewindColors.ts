// ============================================================
// Test support: the color NativeWind really paints, and its contrast.
//
// react-native-web, which renders the screen tests, ignores className, and
// NativeWind does not apply conflicting classes in the order they are written:
// react-native-css-interop ranks the rules that match by class count and then
// by their order in the compiled stylesheet, which Tailwind sorts by name within
// a utility (see apps/driver/src/__tests__/cardTints.test.ts). A <Text
// className="text-neutral-300"> from @tricigo/ui keeps its own color class next
// to the caller's, and the one that sorts last wins.
//
// So this compiles the classes with the app's Tailwind config through
// NativeWind's own compiler and answers the question the way the phone does:
// an inline style wins; otherwise the highest-ranked rule for the scheme.
//
// To read an element's classes in jsdom, a test wraps react-native's Text, View,
// Pressable and TextInput with `classNameRecorder`, which copies className into
// a data-nw attribute.
// ============================================================

import { createRequire } from 'node:module';
import { createElement, forwardRef, type ComponentType } from 'react';
import postcss from 'postcss';
import tailwindcss, { type Config } from 'tailwindcss';
import { cssToReactNativeRuntime } from 'react-native-css-interop/dist/css-to-rn';

// tailwind.config.js is CommonJS, as Metro and NativeWind load it.
const tailwindConfig = createRequire(import.meta.url)('../../../../tailwind.config.js') as Config;

export type Scheme = 'light' | 'dark';
export type ColorProp = 'color' | 'backgroundColor' | 'borderColor';

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface CompiledRule {
  /** What NativeWind compares, in this order: [important (`!`), class count, stylesheet order]. */
  rank: [number, number, number];
  values: Partial<Record<ColorProp, Rgba>>;
  opacity?: number;
}

/** The attribute `classNameRecorder` writes an element's className into. */
export const CLASS_ATTR = 'data-nw';

const NAMED: Record<string, Rgba> = {
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  transparent: { r: 0, g: 0, b: 0, a: 0 },
};

/** '#rgb', '#rrggbb', '#rrggbbaa', 'rgb(…)', 'rgba(…)' or a few names. */
export function parseColor(value: string): Rgba | null {
  const v = value.trim().toLowerCase();
  if (NAMED[v]) return NAMED[v]!;
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/)?.[1];
  if (hex) {
    const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
    const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? n(6) / 255 : 1 };
  }
  const fn = v.match(/^rgba?\(([^)]+)\)$/)?.[1];
  if (fn) {
    const [r, g, b, a] = fn.split(/[\s,/]+/).filter(Boolean).map(Number);
    if ([r, g, b].some((x) => x === undefined || Number.isNaN(x))) return null;
    return { r: r!, g: g!, b: b!, a: a === undefined || Number.isNaN(a) ? 1 : a };
  }
  return null;
}

/** `top` painted over an opaque `bottom`. */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const mix = (t: number, b: number) => t * top.a + b * (1 - top.a);
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 };
}

function luminance({ r, g, b }: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 2 contrast ratio of two opaque colors. */
export function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export function hex({ r, g, b }: Rgba): string {
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** The prop a compiled declaration sets, with the four border sides as one. */
function colorProp(prop: string): ColorProp | null {
  if (prop === 'color' || prop === 'backgroundColor') return prop;
  return /^border(Top|Right|Bottom|Left)?Color$/.test(prop) ? 'borderColor' : null;
}

// A compiled value: ['rgba', [r, g, b, <opacity var with fallback>]] or a plain string.
function valueOf(raw: unknown): Rgba | null {
  if (typeof raw === 'string') return parseColor(raw);
  if (Array.isArray(raw) && raw[1] === 'rgba' && Array.isArray(raw[2])) {
    const [r, g, b, alpha] = raw[2] as [number, number, number, unknown];
    // `alpha` is var(--tw-text-opacity, 1) or a number; nothing here sets the variable.
    const a = typeof alpha === 'number' ? alpha : 1;
    return { r, g, b, a };
  }
  return null;
}

/**
 * Compiles `classes` with the app's Tailwind config and returns a resolver
 * for the color a list of them paints in a scheme. By default, pressed and focused states
 * (`active:`, `focus:`) are left out: they describe another moment.
 */
export async function compileNativewind(
  classes: Iterable<string>,
  { pressed = false, appConfig = tailwindConfig }: { pressed?: boolean; appConfig?: typeof tailwindConfig } = {},
) {
  const list = [...new Set(classes)];
  const config = { ...appConfig, content: [{ raw: list.join(' '), extension: 'html' }] };
  // With no classes Tailwind only warns that the content is empty.
  const css = list.length
    ? (await postcss([tailwindcss(config)]).process('@tailwind utilities;', { from: undefined })).css
    : '';
  const rules = css ? (cssToReactNativeRuntime(css, {}).rules ?? {}) : {};

  const compiled = new Map<string, CompiledRule>();
  for (const name of list) {
    // `n` holds the normal rules, `i` the important ones (`!border-primary-500`).
    const set = (rules as Record<string, Partial<Record<'n' | 'i', { s: number[]; d?: unknown[] }[]>>>)[name];
    const rule = set?.n?.[0] ?? set?.i?.[0];
    if (!rule) continue;
    const values: CompiledRule['values'] = {};
    let opacity: number | undefined;
    for (const decl of rule.d ?? []) {
      if (Array.isArray(decl) && typeof decl[1] === 'string') {
        const prop = colorProp(decl[1]);
        const v = valueOf(decl[0]);
        if (v && prop) values[prop] = v;
      } else if (Array.isArray(decl) && decl[0] && typeof decl[0] === 'object') {
        for (const [name, raw] of Object.entries(decl[0] as Record<string, unknown>)) {
          if (name === 'opacity' && typeof raw === 'number') opacity = raw;
          const prop = colorProp(name);
          const v = valueOf(raw);
          if (v && prop) values[prop] = v;
        }
      }
    }
    compiled.set(name, { rank: [rule.s[2] ?? 0, rule.s[1] ?? 0, rule.s[0] ?? 0], values, opacity });
  }

  /** The highest-ranked rule of `classNames` for `scheme` among those that set something. */
  function winner(classNames: string[], scheme: Scheme, sets: (rule: CompiledRule) => boolean) {
    let best: { rule: CompiledRule; name: string } | null = null;
    for (const name of classNames) {
      const utility = name.replace(/^dark:/, '');
      if (/^(focus|hover|disabled):/.test(utility) || (!pressed && utility.startsWith('active:'))) continue;
      if (name.startsWith('dark:') && scheme === 'light') continue;
      const rule = compiled.get(name);
      if (!rule || !sets(rule)) continue;
      const differs = best ? rule.rank.findIndex((v, i) => v !== best!.rule.rank[i]) : 0;
      if (!best || (differs >= 0 && rule.rank[differs]! > best.rule.rank[differs]!)) best = { rule, name };
    }
    return best;
  }

  return {
    /** Whether Tailwind generated the class at all. */
    has: (name: string) => compiled.has(name),
    /** The color `classes` paint for `prop` in `scheme`, and the class that wins. */
    resolve(classNames: string[], prop: ColorProp, scheme: Scheme): { color: Rgba; from: string } | null {
      const best = winner(classNames, scheme, (rule) => rule.values[prop] !== undefined);
      return best ? { color: best.rule.values[prop]!, from: best.name } : null;
    },
    /** The opacity `classes` give in `scheme`; 1 when none sets it. */
    opacity(classNames: string[], scheme: Scheme): number {
      return winner(classNames, scheme, (rule) => rule.opacity !== undefined)?.rule.opacity ?? 1;
    },
  };
}

export type NativewindResolver = Awaited<ReturnType<typeof compileNativewind>>;

/**
 * react-native with Text, View, Pressable and TextInput copying className into data-nw.
 * Use from a test's mock factory:
 *   vi.mock('react-native', async (orig) =>
 *     (await import('./support/nativewindColors')).classNameRecorder(await orig()));
 */
export function classNameRecorder<T extends Record<string, unknown>>(RN: T): T {
  const wrap = (Component: unknown) => {
    const Wrapped = forwardRef<unknown, { className?: string; dataSet?: Record<string, unknown> }>(
      function Recorded(props, ref) {
        const dataSet = props.className ? { ...props.dataSet, nw: props.className } : props.dataSet;
        return createElement(Component as ComponentType<Record<string, unknown>>, { ...props, ref, dataSet });
      },
    );
    return Wrapped;
  };
  const recorded = { Text: wrap(RN.Text), View: wrap(RN.View), Pressable: wrap(RN.Pressable), TextInput: wrap(RN.TextInput) };
  const base = (RN.default ?? {}) as Record<string, unknown>;
  return { ...RN, ...recorded, default: { ...base, ...recorded } } as T;
}

/** The classes `classNameRecorder` saw on an element. */
export function classesOf(el: Element): string[] {
  return (el.getAttribute(CLASS_ATTR) ?? '').split(/\s+/).filter(Boolean);
}

/** Every class recorded in a rendered tree, to compile them in one pass. */
export function allClasses(root: Element): string[] {
  return [root, ...Array.from(root.querySelectorAll(`[${CLASS_ATTR}]`))].flatMap(classesOf);
}

function inline(el: Element, prop: ColorProp): Rgba | null {
  const style = (el as HTMLElement).style;
  const value = prop === 'color' ? style?.color : prop === 'backgroundColor' ? style?.backgroundColor : style?.borderTopColor;
  return value ? parseColor(value) : null;
}

/** A color an element paints for `prop`: its inline style, else what NativeWind picks. */
export function paints(el: Element, prop: ColorProp, nw: NativewindResolver, scheme: Scheme): { color: Rgba; from: string } | null {
  const own = inline(el, prop);
  if (own) return { color: own, from: 'inline style' };
  return nw.resolve(classesOf(el), prop, scheme);
}

/**
 * The text color an element paints: its inline style, else what NativeWind picks.
 * An opacity class on the text itself goes into the alpha: paint it with `over`.
 */
export function textColor(el: Element, nw: NativewindResolver, scheme: Scheme): { color: Rgba; from: string } | null {
  const text = paints(el, 'color', nw, scheme);
  if (!text) return null;
  return { ...text, color: { ...text.color, a: text.color.a * nw.opacity(classesOf(el), scheme) } };
}

/**
 * The opaque color behind `el`: every background from `el` up to the root,
 * inline or from classes, painted over `base` (what the component sits on).
 */
export function backgroundBehind(el: Element, nw: NativewindResolver, scheme: Scheme, base: Rgba): Rgba {
  const layers: Rgba[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    const bg = inline(node, 'backgroundColor') ?? nw.resolve(classesOf(node), 'backgroundColor', scheme)?.color;
    if (bg && bg.a > 0) layers.push(bg);
    if (bg && bg.a >= 1) break;
  }
  return layers.reverse().reduce((under, layer) => over(layer, under), base);
}
