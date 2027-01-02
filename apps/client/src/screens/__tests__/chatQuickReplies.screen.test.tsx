// ============================================================
// Rider chat quick replies (TG-158, decision 4): the chip is in the rider's
// language, but the message it sends is the Spanish one, because the driver
// in Cuba reads Spanish. The web already did this (its own
// chatQuickReplies.screen.test.tsx); the app sent the translated chip.
//
// The screen, useChat and chatService are the real ones, over the fake
// backend. Only the realtime channels and NetInfo are replaced.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { chatService } from '@tricigo/api';
import { getButton, getField, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { contrast } from './colour';
import ChatScreen from '../../../app/chat/[rideId]';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
      listener({ isConnected: true });
      return () => undefined;
    },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111158',
  phone: '+5350000158',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333158';

let backend: FakeSupabase;
let sentBodies: string[];

beforeEach(async () => {
  sentBodies = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(0));
  backend.onPath('/rest/v1/ride_messages', (req) => {
    if (req.method !== 'POST') return restRowsResponse(req, []);
    const body = (req.body as { body: string }).body;
    sentBodies.push(body);
    return json(
      { id: '77777777-7777-4777-8777-000000000158', ride_id: RIDE_ID, sender_id: RIDER.id, body, created_at: new Date().toISOString(), read_at: null },
      { status: 201 },
    );
  });
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'broadcastTyping').mockImplementation(() => undefined as never);
  useAuthStore.getState().setUser(RIDER as never);
  useRideStore.setState({ activeRide: { id: RIDE_ID, status: 'accepted' } as never });
  await backend.signIn(RIDER);
  setSearchParams({ rideId: RIDE_ID });
});

afterEach(async () => {
  await i18n.changeLanguage('es');
});

describe.each([
  { lng: 'es', chip: 'Ya salgo' },
  { lng: 'en', chip: 'On my way' },
  { lng: 'pt', chip: i18n.t('chat.quick_on_my_way', { ns: 'rider', lng: 'pt' }) },
])('a quick reply on the rider chat in $lng', ({ lng, chip }) => {
  it('shows the chip in that language and sends the message in Spanish', async () => {
    await i18n.changeLanguage(lng);
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain(chip), 8000);
    await press(getButton(chip));
    await waitFor(() => expect(sentBodies).toEqual(['Ya salgo']), 5000);
  });
});

// Seen on the emulator (P10): "Escribe un mensaje…" was 2.2:1 on its field.
describe.each(['light', 'dark'] as const)('the field to write in, in the %s theme', (mode) => {
  const initial = themeStore.getState().mode;
  afterEach(() => setThemeMode(initial));

  it('has a readable hint and readable words', async () => {
    setThemeMode(mode);
    await renderScreen(ChatScreen);
    const field = await waitFor(() => getField(i18n.t('chat.placeholder', { ns: 'rider' })), 8000);
    const style = getComputedStyle(field);
    // react-native-web passes this CSS variable to ::placeholder.
    expect(contrast(style.getPropertyValue('--placeholderTextColor'), style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(style.color, style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });
});
