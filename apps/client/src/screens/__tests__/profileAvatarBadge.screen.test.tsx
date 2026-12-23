// What is over the card of the profile. Seen on the emulator (P15): the camera over the avatar of the profile was cut. A round box around
// the avatar, which is round by itself, cut whatever was at its corner.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { Platform } from 'react-native';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';

vi.mock('@expo/vector-icons', () => ({
  Ionicons: ({ name }: { name: string }) => createElement('span', { 'data-icon': name }),
}));

import ProfileScreen from '../../../app/(tabs)/profile';

const realOS = Platform.OS;
beforeEach(() => { installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req)); });
afterEach(() => { (Platform as { OS: string }).OS = realOS; });

/** The profile of a rider, on this phone. */
async function openProfile(os: string) {
  (Platform as { OS: string }).OS = os;
  useAuthStore.getState().setUser({
    id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
    role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
  } as never);
  await renderScreen(ProfileScreen);
}

it.each(['android', 'web'])('shows the whole camera over the avatar on %s', async (os) => {
  await openProfile(os);
  const camera = await waitFor(() => {
    const icon = document.querySelector('[data-icon="camera"]');
    if (!icon) throw new Error('no camera');
    return icon;
  });
  const badge = camera.parentElement!;
  expect(getComputedStyle(badge).position).toBe('absolute');
  // What cuts it is a box with hidden overflow whose corner is as round as half of the avatar.
  const cuts: string[] = [];
  for (let box = badge.parentElement; box && box !== document.body; box = box.parentElement) {
    const { overflowX, borderTopLeftRadius } = getComputedStyle(box);
    if (overflowX === 'hidden' && parseFloat(borderTopLeftRadius) >= 28) cuts.push(borderTopLeftRadius);
  }
  expect(cuts).toEqual([]);
});

// Seen on the emulator (P21): the pencil was 16 by 17 to the touch and its background was not drawn.
it('the pencil of the card is as big as a finger, on its own background', async () => {
  await openProfile('android');
  const pencil = await waitFor(() => document.querySelector('[data-icon="pencil"]')!);
  const button = pencil.closest<HTMLElement>('[role="button"]')!;
  const size = getComputedStyle(button);
  expect([parseFloat(size.width), parseFloat(size.height)]).toEqual([44, 44]);
  expect(getComputedStyle(pencil.parentElement!).backgroundColor).not.toBe(getComputedStyle(button).backgroundColor);
});
