// ============================================================
// Driver chat quick replies (TG-158, decision 4): the chip is in the driver's
// language, but the message it sends is the Spanish one, because the rider in
// Cuba reads Spanish. Before, the app sent the translated chip.
//
// The screen, useChat and chatService are the real ones, over the fake
// backend. Realtime and NetInfo are stubbed. The scroll marker records keyboard policy.
// ============================================================

import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { chatService } from '@tricigo/api';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import ChatScreen from '../../../app/chat/[rideId]';

// jsdom clicks skip native responder capture. Record the actual list policy
// around the chip while keeping the real react-native-web scroll view.
vi.mock('react-native', async (importOriginal) => {
  const RN = await importOriginal<typeof import('react-native')>();
  const ScrollView = React.forwardRef<React.ElementRef<typeof RN.ScrollView>, React.ComponentProps<typeof RN.ScrollView>>(
    (props, ref) => {
      const marker = { dataSet: { tapPolicy: props.keyboardShouldPersistTaps ?? 'never' } };
      return <RN.ScrollView {...props} {...marker} ref={ref} />;
    },
  );
  return { ...RN, ScrollView };
});

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
      listener({ isConnected: true });
      return () => undefined;
    },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111159',
  phone: '+5350000159',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333159';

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
      { id: '77777777-7777-4777-8777-000000000159', ride_id: RIDE_ID, sender_id: DRIVER.id, body, created_at: new Date().toISOString(), read_at: null },
      { status: 201 },
    );
  });
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'broadcastTyping').mockImplementation(() => undefined as never);
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
  setSearchParams({ rideId: RIDE_ID });
});

afterEach(async () => {
  await i18n.changeLanguage('es');
});

describe.each([
  { lng: 'es', chip: 'Estoy llegando' },
  { lng: 'en', chip: "I'm arriving" },
  { lng: 'pt', chip: i18n.t('chat.quick_arriving', { ns: 'driver', lng: 'pt' }) },
])('a quick reply on the driver chat in $lng', ({ lng, chip }) => {
  it('shows the chip in that language and sends the message in Spanish', async () => {
    await i18n.changeLanguage(lng);
    await renderScreen(ChatScreen);
    await waitFor(() => expect(screenText()).toContain(chip), 8000);
    await press(getButton(chip));
    await waitFor(() => expect(sentBodies).toEqual(['Estoy llegando']), 5000);
  });

  it('lets a quick reply through on the first tap and keeps the unsent draft (TG-374)', async () => {
    await i18n.changeLanguage(lng);
    await renderScreen(ChatScreen);
    await waitFor(() => getButton(chip), 8000);
    const field = getField(i18n.t('chat.input_placeholder', { ns: 'driver' }));
    await act(async () => field.focus());
    await typeInto(field, 'Draft');
    expect(document.activeElement).toBe(field);
    expect(sentBodies).toEqual([]);

    // "never" consumes this tap. "always" blocks keyboard dismissal on empty space.
    const reply = getButton(chip);
    expect(reply.closest('[data-tap-policy]')?.getAttribute('data-tap-policy')).toBe('handled');
    await press(reply);
    await waitFor(() => expect(sentBodies).toEqual(['Estoy llegando']), 5000);
    expect(getField(field.placeholder).value).toBe('Draft');
  });
});
