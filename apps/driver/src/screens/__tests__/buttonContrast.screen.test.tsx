import { describe, expect, it, vi } from 'vitest';
import { getButton, getByText, renderScreen } from '@tricigo/screen-test/dom';
import { colors, midnightEmber, readableTextOn } from '@tricigo/theme';
import { Button } from '@tricigo/ui/Button';
import { ChatBubble } from '@/components/chat/ChatBubble';
import { stepButtonLook } from '@/utils/tripStep';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
} from './support/nativewindColors';
import { startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (orig) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await orig<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);

// Forward the icon color that the shared font-free stub omits.
vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  return {
    Ionicons: ({ name, color }: { name: string; color: string }) =>
      createElement('span', { 'data-icon': name, style: { color } }),
  };
});

it.each([
  ['#FF9E71', '#111111'],
  ['#FF4D00', '#111111'],
  ['#E64400', '#111111'],
  ['#BF3800', '#FFFFFF'],
  ['#22C55E', '#111111'],
  ['#15803D', '#FFFFFF'],
] as const)('selects the higher contrast on %s', (fill, expected) => {
  expect(readableTextOn(fill)).toBe(expected);
});

it.each(['#FFF', '#FF4D0', 'rgba(255, 77, 0, 1)', 'orange', ''])('refuses %j, which is not an opaque #RRGGBB', fill => {
  expect(() => readableTextOn(fill)).toThrow(TypeError);
});

it.each(['light', 'dark'] as const)('keeps button labels readable in %s mode', async scheme => {
  startPhone(scheme);
  const { container } = await renderScreen(() => (
    <>
      <Button title="Primary" />
      <Button title="Outline" variant="outline" />
    </>
  ));
  const page = parseColor(scheme === 'light' ? '#FFFFFF' : '#111111')!;
  for (const pressed of [false, true]) {
    const nw = await compileNativewind(allClasses(container), { pressed });
    const primary = getByText('Primary');
    const fill = backgroundBehind(primary, nw, scheme, page);
    expect(hex(fill)).toBe(colors.primary[pressed ? 600 : 500]);
    expect(contrast(textColor(primary, nw, scheme)!.color, fill)).toBeGreaterThanOrEqual(4.5);

    const outline = getByText('Outline');
    const ink = textColor(outline, nw, scheme)!.color;
    expect(hex(ink)).toBe(colors.primary[scheme === 'light' ? 700 : 500]);
    if (scheme === 'light') {
      expect(contrast(ink, backgroundBehind(outline, nw, scheme, page))).toBeGreaterThanOrEqual(4.5);
    }
  }
});

const { accent, state } = midnightEmber;
it.each([accent[300], accent[500], accent[600], accent[700], state.success])(
  'renders the trip action with AA contrast on %s', async fill => {
    await renderScreen(() => <Button title="Step" {...stepButtonLook('primary', fill)} forceDark />);
    const bg = parseColor(getComputedStyle(getButton('Step')).backgroundColor)!;
    const ink = parseColor(getComputedStyle(getByText('Step')).color)!;
    expect(hex(bg)).toBe(fill);
    expect(contrast(ink, bg)).toBeGreaterThanOrEqual(4.5);
  },
);

describe.each(['light', 'dark'] as const)('outgoing chat in %s mode', theme => {
  it.each([
    ['queued', 'time-outline'],
    ['sent', 'checkmark'],
    ['read', 'checkmark-done'],
  ] as const)('keeps the %s message, time and delivery mark readable', async (delivery, icon) => {
    await renderScreen(() => (
      <ChatBubble theme={theme} message="Message" timestamp="12:34" isOwn delivery={delivery} />
    ));
    const message = getByText('Message');
    const bubble = message.parentElement!;
    const bg = parseColor(getComputedStyle(bubble).backgroundColor)!;
    expect(bg.a).toBe(1);
    for (const text of [message, getByText('12:34')]) {
      const ink = parseColor(getComputedStyle(text).color)!;
      expect(contrast(over(ink, bg), bg), text.textContent!).toBeGreaterThanOrEqual(4.5);
    }
    const mark = bubble.querySelector<HTMLElement>('[data-icon]')!;
    expect(mark.dataset.icon).toBe(icon);
    expect(mark.style.color).not.toBe('');
    const ink = parseColor(getComputedStyle(mark).color)!;
    expect(contrast(over(ink, bg), bg), icon).toBeGreaterThanOrEqual(4.5);
  });
});

it.each([accent[500], state.danger, state.info, state.warning, state.success])(
  'keeps onAccent readable on %s', fill => {
    expect(contrast(parseColor(midnightEmber.map.text.onAccent)!, parseColor(fill)!)).toBeGreaterThanOrEqual(4.5);
  },
);
