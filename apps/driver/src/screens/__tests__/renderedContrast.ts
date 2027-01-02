// Screen tests — TG-100 round 2: the contrast a text really has on screen.
//
// Reading only the text's own colour misses what its ancestors do to it: an
// `opacity` on a card, a translucent tint over a sheet. This composes the
// whole chain, root to text, the way the browser paints it: each element lays
// its background over what is below, and an element with opacity < 1 is
// painted as a group and mixed with what was below it. The text pixel and the
// background pixel next to it go through the same chain; their contrast is
// what the rider sees.

// Copy of apps/client/src/screens/__tests__/renderedContrast.ts (the apps do not share test helpers).

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`Not an opaque hex colour: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map(channel) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}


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


/**
 * For a text drawn over sibling gradients (a hero card: an opaque gradient and
 * a translucent glow on top, both absolute-fill), the lowest contrast the text
 * has over any stop of the opaque gradient, alone and under the glow at its
 * strongest. Needs the gradients rendered as `div[data-gradient]` (a local
 * mock of expo-linear-gradient that writes the `colors` it received).
 */
export function overGradients(el: Element): { ratio: number; detail: string; gradients: string[][] } {
  let card: Element | null = el.parentElement;
  while (card && !card.querySelector(':scope > [data-gradient]')) card = card.parentElement;
  if (!card) throw new Error('no gradient behind the text');
  const gradients = Array.from(card.querySelectorAll(':scope > [data-gradient]')).map(
    (g) => JSON.parse(g.getAttribute('data-gradient')!) as string[],
  );
  const opaque = gradients.filter((g) => g.every((c) => parse(c)?.[3] === 1));
  const glows = gradients.filter((g) => !g.every((c) => parse(c)?.[3] === 1));
  if (!opaque.length) throw new Error(`no opaque gradient behind the text: ${JSON.stringify(gradients)}`);
  const fg = parse(getComputedStyle(el).color)!;
  const fgHex = hex([fg[0], fg[1], fg[2]]);
  let worst = { ratio: Infinity, detail: '' };
  for (const stop of opaque.flat()) {
    const base = parse(stop)!;
    const backs = [hex([base[0], base[1], base[2]])];
    for (const glow of glows.flat()) {
      const g = parse(glow);
      if (g && g[3] > 0) backs.push(hex(mix([g[0], g[1], g[2]], g[3], [base[0], base[1], base[2]])));
    }
    for (const back of backs) {
      const ratio = contrast(fgHex, back);
      if (ratio < worst.ratio) worst = { ratio, detail: `${fgHex} on ${back}` };
    }
  }
  return { ...worst, gradients };
}
