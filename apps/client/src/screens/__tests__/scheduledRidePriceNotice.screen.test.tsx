// TG-90, seen on Android in dark: «Precio actualizado» came out black on almost black (1.09:1). The
// notice passed `{ color: undefined }`, which replaces the ink of the theme. jsdom does not apply the
// classes of NativeWind, so this looks at what the notice gives to Text: a colour, or nothing.
import type { ReactNode } from 'react';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import type { Ride } from '@tricigo/types';
import { ScheduledRidePriceNotice } from '@/components/ScheduledRidePriceNotice';

const given = vi.hoisted(() => [] as Array<{ words: string; style: unknown }>);
vi.mock('@tricigo/ui/Text', () => ({
  Text: ({ children, style }: { children?: ReactNode; style?: StyleProp<TextStyle> }) => {
    given.push({ words: String(children), style });
    return <span>{children}</span>;
  },
}));

const ride = {
  id: 'r1', status: 'searching', is_scheduled: true, payment_method: 'cash', estimated_fare_cup: 3400,
  scheduled_at: '2027-01-10T15:00:00Z', scheduled_notified: true, scheduled_quoted_fare_cup: 2000,
  scheduled_repriced_fare_cup: 3400, scheduled_price_rose: true,
} as unknown as Ride;

beforeEach(() => { given.length = 0; });

it('keeps the ink of the theme in the app', async () => {
  await renderScreen(() => <ScheduledRidePriceNotice ride={ride} />);
  expect(given.map((line) => line.words.slice(0, 18))).toEqual(['Precio actualizado', 'El precio subió. P']);
  for (const line of given) expect(Object.keys(StyleSheet.flatten(line.style as StyleProp<TextStyle>) ?? {})).not.toContain('color');
});

it('takes the colour of the Expo web search', async () => {
  await renderScreen(() => <ScheduledRidePriceNotice ride={ride} textColor="#f5f0e6" />);
  for (const line of given) expect(line.style).toEqual({ color: '#f5f0e6' });
});
