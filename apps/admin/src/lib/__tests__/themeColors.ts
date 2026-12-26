// Theme colors for the panel's contrast tests (TG-155 review): the tokens of globals.css in each
// theme, Tailwind's palette, translucent layers blended as the browser does, and the WCAG ratio.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import tailwindColors from 'tailwindcss/colors';

export type RGB = [number, number, number];
export type Theme = 'light' | 'dark';

const css = readFileSync(join(__dirname, '..', '..', 'app', 'globals.css'), 'utf8');

function tokens(selector: ':root' | '.dark'): Record<string, RGB> {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('}', start));
  const out: Record<string, RGB> = {};
  for (const m of block.matchAll(/--([a-z-]+):\s*(\d+)\s+(\d+)\s+(\d+);/g)) {
    out[m[1]!] = [Number(m[2]), Number(m[3]), Number(m[4])];
  }
  return out;
}
const THEMES: Record<Theme, Record<string, RGB>> = { light: tokens(':root'), dark: tokens('.dark') };

function hex(h: string): RGB {
  const n = h.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16)) as RGB;
}

/**
 * The color of a Tailwind color name as the panel writes it: a token (`surface-sunken`, `ink-subtle`,
 * `line-strong`) or a palette shade (`sky-700`), with an optional alpha (`/10` or `/[0.08]`).
 */
export function colorOf(theme: Theme, name: string): { rgb: RGB; alpha: number } {
  const [base, alphaRaw] = name.split('/') as [string, string | undefined];
  const alpha = alphaRaw ? Number(alphaRaw.replace(/^\[|\]$/g, '')) / (alphaRaw.startsWith('[') ? 1 : 100) : 1;
  const token = THEMES[theme][base];
  if (token) return { rgb: token, alpha };
  if (base === 'white') return { rgb: [255, 255, 255], alpha };
  const m = /^([a-z]+)-(\d+)$/.exec(base);
  const palette = m && (tailwindColors as unknown as Record<string, Record<string, string>>)[m[1]!];
  if (!palette?.[m![2]!]) throw new Error(`unknown color ${name}`);
  return { rgb: hex(palette[m![2]!]!), alpha };
}

export function over(fg: RGB, alpha: number, bg: RGB): RGB {
  return fg.map((c, i) => c * alpha + bg[i]! * (1 - alpha)) as RGB;
}

/** Layers drawn bottom to top over the page (`surface-sunken`). */
export function blend(theme: Theme, layers: string[]): RGB {
  let out = colorOf(theme, 'surface-sunken').rgb;
  for (const layer of layers) {
    const { rgb, alpha } = colorOf(theme, layer);
    out = over(rgb, alpha, out);
  }
  return out;
}

function luminance([r, g, b]: RGB): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The class a theme uses for one property, read from a class list: `dark:` wins in the dark theme.
 * `prefix` is `bg-` or `text-`; returns the color name, or null when there is none.
 */
export function themedClass(classes: string, prefix: 'bg-' | 'text-', theme: Theme): string | null {
  const list = classes.split(/\s+/);
  const pick = (cands: string[]) => cands.map((c) => c.slice(prefix.length)).find((c) => {
    try { colorOf(theme, c); return true; } catch { return false; }
  }) ?? null;
  const plain = pick(list.filter((c) => c.startsWith(prefix)));
  if (theme === 'dark') return pick(list.filter((c) => c.startsWith(`dark:${prefix}`)).map((c) => c.slice(5))) ?? plain;
  return plain;
}

/** The background layers under an element (its own first is last), up to the page. */
export function backgroundsOf(el: Element, theme: Theme): string[] {
  const layers: string[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    const bg = themedClass(node.getAttribute('class') ?? '', 'bg-', theme)
      ?? ((node.getAttribute('class') ?? '').split(/\s+/).includes('admin-card') ? 'surface-elevated' : null);
    if (bg) {
      layers.unshift(bg);
      if (colorOf(theme, bg).alpha === 1) break;
    }
  }
  return layers;
}
