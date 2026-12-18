import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { colors, midnightEmberScreen } from '@tricigo/theme';
import { blend, contrast, toHex } from '../../../client/src/__tests__/contrast';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const chat = read('../../app/chat/[rideId].tsx');
const bubble = read('../components/chat/ChatBubble.tsx');
const composer = read('../components/chat/ChatInput.tsx');
const typing = read('../components/chat/TypingIndicator.tsx');
const serviceCard = read('../../../../packages/ui/src/ServiceTypeCard.tsx');

const tokens: Record<string, string> = {
  'colors.text.tertiary': colors.text.tertiary,
  'midnightEmberScreen.text.primary': midnightEmberScreen.text.primary,
  'midnightEmberScreen.text.secondary': midnightEmberScreen.text.secondary,
  'midnightEmberScreen.text.tertiary': midnightEmberScreen.text.tertiary,
};

function capture(source: string, pattern: RegExp): string {
  const value = pattern.exec(source)?.[1];
  if (value === undefined) throw new Error(`Could not read color from ${pattern}`);
  return value.trim();
}

function lightBranch(expression: string): string {
  return expression.split(/\s+:\s+/).at(-1)!.trim();
}

function styleValue(source: string, style: string, property: 'color' | 'backgroundColor'): string {
  return capture(source, new RegExp(`\\b${style}: \\{[^}]*?\\b${property}: ([^\\r\\n]+),`));
}

function color(expression: string, background: string): string {
  if (tokens[expression]) return tokens[expression];
  // A constant of ChatBubble (OWN_INK, TG-100): read its value from the source.
  if (/^[A-Z][A-Z_]*$/.test(expression)) {
    return color(capture(bubble, new RegExp(`\\bconst ${expression} = ([^;\\r\\n]+);`)), background);
  }
  const literal = capture(expression, /^["']([^"']+)["']$/);
  if (literal.startsWith('rgba(')) {
    const opacity = Number(capture(literal, /,\s*([\d.]+)\)$/));
    return blend(toHex(literal), opacity, background);
  }
  return literal;
}

function background(source: string, style: string): string {
  return color(styleValue(source, style, 'backgroundColor'), colors.brand.white);
}

function expectContrast(expression: string, bg: string, minimum: number): void {
  const fg = color(expression, bg);
  expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(minimum);
}

describe('TG-100 driver light surfaces', () => {
  it('makes the date separator readable on its chip', () => {
    const chip = capture(chat, /if \(item\.type === 'date'\) \{([\s\S]*?)<\/Text>/);
    const bg = color(capture(chip, /backgroundColor: ([^\r\n]+),/), colors.brand.white);
    expectContrast(capture(chip, /\bcolor: ([^\r\n]+),/), bg, 4.5);
  });

  it('makes the incoming timestamp readable on the rider bubble', () => {
    expectContrast(styleValue(bubble, 'otherTimestampLight', 'color'), background(bubble, 'otherBubbleLight'), 4.5);
  });

  it('makes the outgoing timestamp readable on the orange bubble', () => {
    const timestamp = bubble.includes('styles.ownTimestampLight') ? 'ownTimestampLight' : 'ownTimestamp';
    expectContrast(styleValue(bubble, timestamp, 'color'), background(bubble, 'ownBubble'), 4.5);
  });

  it('makes the clock, check and double check readable on the orange bubble', () => {
    const delivery = capture(bubble, /name=\{DELIVERY_ICON\[delivery\]\}[\s\S]*?\bcolor=\{([^}]+)\}/);
    const byStatus = /^delivery === 'read' \? (.+) : (.+)$/.exec(delivery);
    const marks = byStatus ? byStatus.slice(1) : [lightBranch(delivery)];
    for (const mark of marks) expectContrast(mark, background(bubble, 'ownBubble'), 4.5);
  });

  it('makes the microphone visible on the composer bar', () => {
    const mic = capture(composer, /name="mic-outline"[^>]*\bcolor=\{([^}]+)\}/);
    expectContrast(lightBranch(mic), background(composer, 'containerLight'), 3);
  });

  it('makes the placeholder readable inside the field', () => {
    const placeholder = capture(composer, /placeholderTextColor=\{([^}]+)\}/);
    expectContrast(lightBranch(placeholder), background(composer, 'textInputLight'), 4.5);
  });

  it('makes the animated dots visible on their typing bubble', () => {
    const dots = capture(typing, /backgroundColor: (isDark[^}]+)\}/);
    expectContrast(lightBranch(dots), background(typing, 'bubbleLight'), 3);
  });

  it.each([colors.brand.white, colors.primary[50]])('makes the passenger icon visible on %s', (bg) => {
    const icon = capture(serviceCard, /name="person-outline"[^>]*\bcolor=("[^"]+"|\{[^}]+\})/);
    // The outlined Card supplies white; also cover the selected card's tint.
    expectContrast(icon.startsWith('{') ? lightBranch(icon.slice(1, -1)) : icon, bg, 3);
  });
});
