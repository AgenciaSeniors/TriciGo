import { expect, it, onTestFinished, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { TripActionBar } from '@/components/TripActionBar';
import { themeStore } from '@/stores/theme.store';
import { contrast } from './colour';

async function open(unreadCount: number) {
  const actions = { onChat: vi.fn(), onCall: vi.fn(), onSafety: vi.fn() };
  await renderScreen(() => <TripActionBar unreadCount={unreadCount} callEnabled {...actions} />);
  return actions;
}

for (const mode of ['light', 'dark'] as const) {
  it.each([1, 12])(`${mode}: the badge can grow and has readable contrast at %i unread`, async count => {
    const previous = themeStore.getState().mode;
    themeStore.getState().setMode(mode);
    onTestFinished(() => themeStore.getState().setMode(previous));
    const { onChat } = await open(count);
    const text = getByText(count > 9 ? '9+' : String(count));
    const badge = getComputedStyle(text.parentElement!);
    const glyph = getComputedStyle(text);
    expect.soft(contrast(glyph.color, badge.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    // jsdom has no layout. A minimum lets the count grow with the font.
    expect.soft(badge.height).not.toMatch(/px$/);
    expect.soft(parseFloat(badge.minHeight)).toBeGreaterThanOrEqual(18);
    const key = count === 1 ? 'ride.toolbar_chat_unread_one' : 'ride.toolbar_chat_unread_other';
    await press(getButton(tr(key, { ns: 'rider', count })));
    expect(onChat).toHaveBeenCalledTimes(1);
  });
}

it('leaves no count after reading and keeps the call and safety actions separate', async () => {
  const { onChat, onCall, onSafety } = await open(0);
  expect(screenText()).not.toMatch(/\d/);
  await press(getButton(tr('ride.call_driver', { ns: 'rider' })));
  await press(getButton(tr('ride.safety_button', { ns: 'rider' })));
  expect(onCall).toHaveBeenCalledTimes(1);
  expect(onSafety).toHaveBeenCalledTimes(1);
  expect(onChat).not.toHaveBeenCalled();
});
