import { describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, typeInto } from '@tricigo/screen-test/dom';
import { ChatInput } from '@/components/chat/ChatInput';
import { painted, textElement } from './renderedContrast';

vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  return {
    Ionicons: ({ name, color }: { name: string; color: string }) =>
      createElement('span', { 'data-icon': name, style: { color } }, '•'),
  };
});

describe.each(['dark', 'light'] as const)('driver chat composer in %s', (theme) => {
  const page = theme === 'dark' ? '#0A0E1A' : '#F8FAFC';

  it('keeps the hint and suggested reply readable on their actual backgrounds', async () => {
    await renderScreen(ChatInput, {
      theme, onSend: vi.fn(), placeholder: 'Mensaje',
      quickReplies: [{ id: '1', text: 'Estoy llegando' }],
    });
    const field = getField('Mensaje');
    const hint = getComputedStyle(field).getPropertyValue('--placeholderTextColor');
    expect(hint).toBeTruthy();
    const result = painted(field, page, hint);
    expect(result.ratio, JSON.stringify(result)).toBeGreaterThanOrEqual(4.5);
    expect(painted(textElement('Estoy llegando'), page).ratio).toBeGreaterThanOrEqual(4.5);
  });

  it('gives Send a 44 point target and only sends the nonblank draft once', async () => {
    const onSend = vi.fn();
    await renderScreen(ChatInput, { theme, onSend, placeholder: 'Mensaje' });
    const field = getField('Mensaje');
    const send = getButton('Enviar mensaje');
    const css = getComputedStyle(send);
    expect(parseFloat(css.width)).toBeGreaterThanOrEqual(44);
    expect(parseFloat(css.height)).toBeGreaterThanOrEqual(44);
    const icon = () => send.querySelector('[data-icon="send"]')!;
    expect(painted(icon(), page).ratio).toBeGreaterThanOrEqual(3);
    await typeInto(field, '  ');
    await press(send);
    expect(onSend).not.toHaveBeenCalled();
    await typeInto(field, '  Llegué  ');
    expect(painted(field, page).ratio).toBeGreaterThanOrEqual(4.5);
    expect(painted(icon(), page).ratio).toBeGreaterThanOrEqual(3);
    await press(send);
    await press(send);
    expect(onSend.mock.calls).toEqual([['Llegué']]);
    expect(field.value).toBe('');
  });
});
