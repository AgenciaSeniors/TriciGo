import { expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import { getButton, getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { TripActionToolbar } from '@/components/trip/TripActionToolbar';
import { useUnreadChatCount } from '@/hooks/useUnreadChatCount';
import { contrast, parseColor } from './support/nativewindColors';

vi.mock('@/hooks/useUnreadChatCount', () => ({ useUnreadChatCount: vi.fn() }));

async function open(count: number) {
  const markRead = vi.fn();
  vi.mocked(useUnreadChatCount).mockReturnValue({ count, markRead });
  const onSOS = vi.fn();
  const onCallPassenger = vi.fn();
  await renderScreen(() => (
    <TripActionToolbar
      rideId="fixture-trip"
      navTarget={{ latitude: 0, longitude: 0 }}
      inAppNavActive={false}
      onStartInAppNav={vi.fn()}
      onSOS={onSOS}
      riderPhone="fixture-phone"
      onCallPassenger={onCallPassenger}
    />
  ));
  return { markRead, onCallPassenger, onSOS };
}

it.each([1, 9, 12])('keeps %i unread legible beside the icon and announces the full count', async count => {
  const { markRead, onCallPassenger, onSOS } = await open(count);
  const text = getByText(count > 9 ? '9+' : String(count));
  const badge = text.parentElement!;
  const box = getComputedStyle(badge);
  const glyph = getComputedStyle(text);
  expect.soft(contrast(parseColor(glyph.color)!, parseColor(box.backgroundColor)!)).toBeGreaterThanOrEqual(4.5);
  // jsdom cannot measure native text. Require room in the layout for its intrinsic size.
  expect.soft(box.position).not.toBe('absolute');
  expect.soft(box.height).not.toMatch(/px$/);
  expect.soft(parseFloat(box.minHeight)).toBeGreaterThanOrEqual(18);
  expect.soft(getComputedStyle(badge.parentElement!).flexDirection).toBe('row');
  expect.soft(glyph.whiteSpace).toBe('nowrap');

  const key = count === 1 ? 'chat.toolbar_chat_unread_one' : 'chat.toolbar_chat_unread_other';
  await press(getButton(tr(key, { ns: 'driver', count })));
  expect(markRead).toHaveBeenCalledTimes(1);
  expect(router.push).toHaveBeenCalledWith('/chat/fixture-trip');
  expect(onCallPassenger).not.toHaveBeenCalled();
  expect(onSOS).not.toHaveBeenCalled();
});

it('hides a zero count and keeps the call and emergency actions separate', async () => {
  const { markRead, onCallPassenger, onSOS } = await open(0);
  expect(screenText()).not.toMatch(/\d/);
  expect(getButton(tr('chat.title', { ns: 'driver' }))).toBeTruthy();
  await press(getButton(tr('trip.call_passenger', { ns: 'driver' })));
  expect(onCallPassenger).toHaveBeenCalledTimes(1);
  expect(onSOS).not.toHaveBeenCalled();
  await press(getButton('SOS'));
  expect(onSOS).toHaveBeenCalledTimes(1);
  expect(markRead).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
});
