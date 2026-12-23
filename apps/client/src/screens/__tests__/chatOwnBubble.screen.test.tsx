// ============================================================
// Rider chat: the rider's own orange bubble (TG-100, Eduardo's answer of 23/12).
//
// Its text was white: 3.33:1 on the brand orange, below the 4.5:1 a 16 px text
// needs. Eduardo chose the navy of the driver's own bubble, in both themes: the
// bubble is the same orange in both. The bubble's orange is a class
// (`bg-primary-500`), which react-native-web does not paint, so the text is
// measured against that token.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatService } from '@tricigo/api';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { colors, midnightEmberScreen } from '@tricigo/theme';
import { contrast, toHex } from '../../__tests__/contrast';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import { textElement } from './renderedContrast';
import ChatScreen from '../../../app/chat/[rideId]';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer' };
const DRIVER_ID = '22222222-2222-4222-8222-222222222222';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const row = (n: number, sender: string, body: string) => ({
  id: `77777777-7777-4777-8777-00000000000${n}`, ride_id: RIDE_ID, sender_id: sender, body, created_at: new Date().toISOString(), read_at: null,
});

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(0));
  backend.onPath('/rest/v1/ride_messages', (req) =>
    restRowsResponse(req, [row(1, RIDER.id, 'Estoy en la esquina'), row(2, DRIVER_ID, 'Llego en dos minutos')]));
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  useAuthStore.getState().setUser(RIDER as never);
  useRideStore.setState({ activeRide: { id: RIDE_ID, status: 'accepted' } as never });
  await backend.signIn(RIDER);
  setSearchParams({ rideId: RIDE_ID });
});
afterEach(() => { themeStore.setState({ resolvedScheme: 'light' } as never); });

describe.each(['light', 'dark'] as const)('the rider own chat bubble in %s', (mode) => {
  it('draws the message in navy, 4.5:1 or more on the orange, and leaves the driver message alone', async () => {
    themeStore.setState({ resolvedScheme: mode } as never);
    await renderScreen(ChatScreen);
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    await waitFor(() => textElement('Estoy en la esquina'), 10000);

    const ink = toHex(getComputedStyle(textElement('Estoy en la esquina')).color).toLowerCase();
    expect(ink).toBe(midnightEmberScreen.text.primary.toLowerCase());
    expect(contrast(ink, colors.primary[500])).toBeGreaterThanOrEqual(4.5);
    // The driver's bubble is grey and keeps the colour of the theme's class.
    expect(textElement('Llego en dos minutos').style.color).toBe('');
  }, 30000);
});
