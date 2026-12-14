// The time and read marks under a chat bubble are small text (11.2 px), so
// they need 4.5:1 against the bubble, with their opacity applied (TG-57).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  messageMetaOpacity,
  OTHER_MESSAGE_META_OPACITY,
  OWN_MESSAGE_META_OPACITY,
} from '../app/chat/[rideId]/messageMeta';

const CSS = readFileSync(join(__dirname, '..', 'app', 'globals.css'), 'utf8');
const PAGE = readFileSync(join(__dirname, '..', 'app', 'chat', '[rideId]', 'page.tsx'), 'utf8');

function tokens(selector: string): Record<string, string> {
  const start = CSS.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no block ${selector}`);
  const body = CSS.slice(start, CSS.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim().toLowerCase();
  return out;
}

const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16));

function luminance([r, g, b]: number[]): number {
  const [lr, lg, lb] = [r!, g!, b!].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
}

/** Contrast of a text color drawn with `alpha` over `bg`. */
function contrastWithOpacity(fg: string, bg: string, alpha: number): number {
  const b = rgb(bg);
  const drawn = rgb(fg).map((v, i) => Math.round(alpha * v + (1 - alpha) * b[i]!));
  const [hi, lo] = [luminance(drawn), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const blend = (fg: number[], bg: number[], alpha: number) =>
  fg.map((v, i) => Math.round(alpha * v + (1 - alpha) * bg[i]!));
const hex = (color: number[]) => `#${color.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Read the actual bubble style in the own, pending branch, including group opacity. */
function pendingBubbleStyle(): Record<string, string> {
  const sf = ts.createSourceFile('chat.tsx', PAGE, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const value = (e: ts.Expression): string => {
    if (ts.isStringLiteral(e) || ts.isNumericLiteral(e)) return e.text;
    if (ts.isParenthesizedExpression(e)) return value(e.expression);
    if (ts.isConditionalExpression(e)) {
      if (!ts.isIdentifier(e.condition) || !['isMine', 'isPending'].includes(e.condition.text)) {
        throw new Error(`Unknown bubble condition: ${e.condition.getText(sf)}`);
      }
      return value(e.whenTrue);
    }
    throw new Error(`Unknown bubble value: ${e.getText(sf)}`);
  };
  const styles: Array<Record<string, ts.Expression>> = [];
  const visit = (n: ts.Node) => {
    if (ts.isObjectLiteralExpression(n)) {
      const props: Record<string, ts.Expression> = {};
      for (const p of n.properties) {
        if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) props[p.name.text] = p.initializer;
      }
      if (props.maxWidth && props.borderRadius && props.background && props.color) styles.push(props);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  expect(styles).toHaveLength(1);
  return Object.fromEntries(['background', 'color', 'opacity'].flatMap((key) =>
    styles[0]![key] ? [[key, value(styles[0]![key]!)]] : []));
}

function drawnColor(value: string, theme: Record<string, string>, bg: number[]): number[] {
  const token = value.match(/^var\((--[\w-]+)\)$/);
  if (token) return drawnColor(theme[token[1]!]!, theme, bg);
  if (value.startsWith('#')) return rgb(value);
  const rgba = value.match(/^rgba\(([^)]+)\)$/);
  if (!rgba) throw new Error(`Unknown bubble color: ${value}`);
  const parts = rgba[1]!.split(',').map(Number);
  return blend(parts.slice(0, 3), bg, parts[3]!);
}

// Values not redeclared in a dark block come from :root.
const LIGHT = tokens(':root');
const THEMES: Record<string, Record<string, string>> = {
  light: LIGHT,
  dark: { ...LIGHT, ...tokens('[data-theme="dark"]') },
  'system dark': { ...LIGHT, ...tokens(':root:not([data-theme="light"]):not([data-theme="dark"])') },
};

describe('chat bubble time and read marks (TG-57)', () => {
  for (const [theme, t] of Object.entries(THEMES)) {
    it(`${theme}: own messages reach 4.5:1 on the orange bubble`, () => {
      expect(contrastWithOpacity(t['--on-primary']!, t['--primary']!, messageMetaOpacity(true))).toBeGreaterThanOrEqual(4.5);
    });
    it(`${theme}: the other side's messages reach 4.5:1 on the card`, () => {
      expect(contrastWithOpacity(t['--text-primary']!, t['--bg-card']!, messageMetaOpacity(false))).toBeGreaterThanOrEqual(4.5);
    });
    it(`${theme}: pending own messages reach 4.5:1 after compositing the bubble and the legend`, () => {
      const style = pendingBubbleStyle();
      // The message list is transparent, so its surface is the body's --bg.
      const surface = rgb(t['--bg']!);
      const fill = drawnColor(style.background!, t, surface);
      const text = drawnColor(style.color!, t, fill);
      const opacity = Number(style.opacity ?? 1);
      const drawnFill = blend(fill, surface, opacity);
      const drawnText = blend(blend(text, fill, messageMetaOpacity(true)), surface, opacity);
      expect(contrastWithOpacity(hex(drawnText), hex(drawnFill), 1)).toBeGreaterThanOrEqual(4.5);
      expect(opacity, 'pending state must only fade the background, not the text').toBe(1);
      expect(fill, 'pending messages keep a distinct background').not.toEqual(rgb(t['--primary']!));
    });
  }

  it('the page draws the time line with that opacity and the read marks without one of their own', () => {
    expect(messageMetaOpacity(true)).toBe(OWN_MESSAGE_META_OPACITY);
    expect(messageMetaOpacity(false)).toBe(OTHER_MESSAGE_META_OPACITY);
    expect(PAGE).toContain('opacity: messageMetaOpacity(isMine)');
    expect(PAGE).not.toMatch(/opacity:\s*msg\.read_at/);
  });
});
