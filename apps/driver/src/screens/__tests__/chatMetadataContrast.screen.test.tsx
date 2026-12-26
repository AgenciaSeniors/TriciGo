import { expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { ChatBubble } from '@/components/chat/ChatBubble';
import { colors } from '@tricigo/theme';
import { contrast, hex, over, parseColor } from './support/nativewindColors';

// The regular icon stub keeps the name but drops the color prop.
vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  return {
    Ionicons: ({ name, color }: { name: string; color: string }) =>
      createElement('span', { 'data-icon': name, style: { color } }),
  };
});

function bubbleBackground(element: Element) {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const paint = parseColor(getComputedStyle(node).backgroundColor);
    if (paint && paint.a > 0) return paint;
  }
  throw new Error('Missing chat bubble background');
}

it.each([
  ['queued', 'time-outline'],
  ['sent', 'checkmark'],
  ['read', 'checkmark-done'],
] as const)('keeps the timestamp and %s mark readable on the outgoing light chat bubble', async (delivery, icon) => {
  const { container } = await renderScreen(() => (
    <ChatBubble message="Hola" timestamp="14:32" isOwn delivery={delivery} theme="light" />
  ));
  const mark = container.querySelector(`[data-icon="${icon}"]`);
  expect(mark).not.toBeNull();
  for (const element of [getByText('14:32'), mark!]) {
    const bg = bubbleBackground(element);
    expect(bg).toEqual(parseColor(colors.brand.orange));
    const fg = over(parseColor(getComputedStyle(element).color)!, bg);
    expect(contrast(fg, bg), `${hex(fg)} on ${hex(bg)}`).toBeGreaterThanOrEqual(4.5);
  }
});
