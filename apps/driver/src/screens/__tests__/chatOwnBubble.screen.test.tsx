// ============================================================
// Driver chat: the driver's own orange bubble (TG-100, Eduardo's answer 1).
//
// The message text was white in both themes: 3.33:1 on the brand orange
// (#FF4D00), below the 4.5:1 a 15 px text needs. #1516 had already moved the
// light time and ticks of that bubble to the navy of the screen palette;
// Eduardo chose that same navy for the text. The bubble is the same orange in
// both themes, so the text, the time and the ticks are navy in both.
//
// ChatBubble is rendered for real (react-native-web) and each pixel is
// measured over the bubble it sits on (renderedContrast.ts). The icons are
// replaced by a span that keeps the colour it received, so the ticks are
// measured like a text.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { midnightEmberScreen } from '@tricigo/theme';
import { ChatBubble } from '@/components/chat/ChatBubble';
import { painted, textElement } from './renderedContrast';

vi.mock('@expo/vector-icons', async () => {
  const { createElement: h } = await import('react');
  return {
    Ionicons: ({ name, color }: { name: string; color?: string }) =>
      h('span', { 'data-icon': name, style: { color } }, '•'),
  };
});

const BEHIND = { light: '#FFFFFF', dark: '#0A0A0F' } as const;
const DELIVERIES = ['queued', 'sent', 'read'] as const;

describe.each(['light', 'dark'] as const)('the driver own chat bubble in %s', (theme) => {
  it('draws the message in the navy of the time, 4.5:1 or more on the orange', async () => {
    await renderScreen(ChatBubble, { message: 'Ya llegué a la esquina', timestamp: '10:42', isOwn: true, theme });
    const text = painted(textElement('Ya llegué a la esquina'), BEHIND[theme]);
    expect(text.background, 'the bubble is the brand orange').toBe('#ff4d00');
    expect(text.text).toBe(midnightEmberScreen.text.primary.toLowerCase());
    expect(text.ratio, `${text.text} on ${text.background}`).toBeGreaterThanOrEqual(4.5);
  });

  it('draws the time 4.5:1 or more on the orange', async () => {
    await renderScreen(ChatBubble, { message: 'Hola', timestamp: '10:42', isOwn: true, theme });
    const time = painted(textElement('10:42'), BEHIND[theme]);
    expect(time.ratio, `${time.text} on ${time.background}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(DELIVERIES)('draws the %s mark 4.5:1 or more on the orange', async (delivery) => {
    const view = await renderScreen(ChatBubble, { message: 'Hola', timestamp: '10:42', isOwn: true, delivery, theme });
    const mark = view.container.querySelector('[data-icon]');
    expect(mark).not.toBeNull();
    const pixel = painted(mark!, BEHIND[theme]);
    expect(pixel.ratio, `${pixel.text} on ${pixel.background}`).toBeGreaterThanOrEqual(4.5);
  });
});
