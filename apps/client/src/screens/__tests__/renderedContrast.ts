// Screen tests — TG-100 round 2: the contrast a text really has on screen.
//
// Reading only the text's own colour misses what its ancestors do to it: an
// `opacity` on a card, a translucent tint over a sheet. This composes the
// whole chain, root to text, the way the browser paints it: each element lays
// its background over what is below, and an element with opacity < 1 is
// painted as a group and mixed with what was below it. The text pixel and the
// background pixel next to it go through the same chain; their contrast is
// what the rider sees.

import { contrast, toHex } from '../../__tests__/contrast';

type Rgba = [number, number, number, number];

function parse(css: string): Rgba | null {
  const v = (css || '').trim();
  if (!v || v === 'transparent') return null;
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as Rgba;
  const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(v);
  if (!fn) return null;
  return [Number(fn[1]), Number(fn[2]), Number(fn[3]), fn[4] === undefined ? 1 : Number(fn[4])];
}

function mix(top: [number, number, number], alpha: number, below: [number, number, number]): [number, number, number] {
  return [0, 1, 2].map((i) => top[i]! * alpha + below[i]! * (1 - alpha)) as [number, number, number];
}

function hex(c: [number, number, number]): string {
  return `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

export interface Painted {
  /** The opaque colour of the text pixel. */
  text: string;
  /** The opaque colour of the background pixel beside it. */
  background: string;
  ratio: number;
}

/**
 * Paints `el` over `page` (the screen behind every element, opaque hex) and
 * returns the text and background pixels. `textColour` overrides the text
 * colour read from the element (a placeholder, for instance).
 */
export function painted(el: Element, page: string, textColour?: string): Painted {
  const chain: Element[] = [];
  for (let n: Element | null = el; n; n = n.parentElement) chain.unshift(n);
  const base = parse(page);
  if (!base || base[3] !== 1) throw new Error(`page must be an opaque colour: ${page}`);
  const fg = parse(textColour ?? getComputedStyle(el).color);
  if (!fg) throw new Error(`no text colour on ${el.outerHTML.slice(0, 80)}`);

  const paint = (i: number, below: [number, number, number], withText: boolean): [number, number, number] => {
    const node = chain[i]!;
    const style = getComputedStyle(node);
    const bg = parse(style.backgroundColor);
    const inner = bg ? mix([bg[0], bg[1], bg[2]], bg[3], below) : below;
    const content = i === chain.length - 1
      ? (withText ? mix([fg[0], fg[1], fg[2]], fg[3], inner) : inner)
      : paint(i + 1, inner, withText);
    const opacity = style.opacity === '' ? 1 : Number(style.opacity);
    return mix(content, Number.isFinite(opacity) ? opacity : 1, below);
  };
  const start: [number, number, number] = [base[0], base[1], base[2]];
  const text = hex(paint(0, start, true));
  const background = hex(paint(0, start, false));
  return { text, background, ratio: contrast(text, background) };
}

/** The innermost element whose whole text is `text`. */
export function textElement(text: string): HTMLElement {
  const el = Array.from(document.querySelectorAll<HTMLElement>('*')).find(
    (node) => node.textContent === text && !Array.from(node.children).some((c) => c.textContent === text),
  );
  if (!el) throw new Error(`no text "${text}" on the screen`);
  return el;
}

export { toHex };
