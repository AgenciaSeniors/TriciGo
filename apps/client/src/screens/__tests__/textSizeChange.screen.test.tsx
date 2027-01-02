// iPhone, 2027-01-01: with the text size changed from the phone's settings and the app open, every text already on
// screen kept the box of the old size, with its letters cut in half. React Native measures it again in its own copy,
// and the next render of the screen brought the old box back: only a text drawn from scratch is measured for good.
import { act } from 'react';
import { Dimensions, PixelRatio, Platform } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { Text } from '@tricigo/ui/Text';

const initialOs = Platform.OS;
afterEach(() => {
  Platform.OS = initialOs;
  vi.restoreAllMocks();
});

async function drawnAgain(os: 'ios' | 'android', scales: [number, number]) {
  Platform.OS = os;
  let scale = scales[0];
  vi.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => scale);
  const listeners = new Set<() => void>();
  vi.spyOn(Dimensions, 'addEventListener').mockImplementation(((_: string, changed: () => void) => {
    listeners.add(changed);
    return { remove: () => listeners.delete(changed) };
  }) as never);
  const screen = await renderScreen(() => <Text>Mis viajes</Text>);
  const before = getByText('Mis viajes');
  scale = scales[1];
  await act(async () => { listeners.forEach((changed) => changed()); });
  return { again: getByText('Mis viajes') !== before, listeners, screen };
}

describe('the text size changes with the app open', () => {
  it('iPhone: the text is drawn from scratch', async () => {
    expect((await drawnAgain('ios', [1, 1.94])).again).toBe(true);
  });

  it('iPhone: turning the phone does not draw it again', async () => {
    expect((await drawnAgain('ios', [1, 1])).again).toBe(false);
  });

  it('Android measures it on its own: the same text stays', async () => {
    expect((await drawnAgain('android', [1, 2])).again).toBe(false);
  });
});
