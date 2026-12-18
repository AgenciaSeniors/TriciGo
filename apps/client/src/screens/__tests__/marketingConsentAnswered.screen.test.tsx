// ============================================================
// TG-74: someone who answered the marketing box in complete-profile is not asked
// again by the home screen's sheet, even if the profile in the store still says
// "never asked" (the save failed or a stale profile came back). The stored
// answer is sent again instead.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { MarketingConsentSheet } from '@/components/MarketingConsentSheet';
import CompleteProfileScreen from '../../../app/(auth)/complete-profile';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
  marketing_opt_in: null,
} as const;

let backend: FakeSupabase;

// isPushSheetDue reads the phone's calendar day: at 00:30 "an hour ago" is yesterday and the
// push sheet would be due again, hiding this one. A fixed midday keeps the stamp on the same
// day whatever time the suite runs (CI failed every night between 00:00 and 01:00 UTC).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

const MARKETING_TITLE = () => tr('profile.marketing_prompt_title');

describe('marketing question: asked once', { timeout: 30_000 }, () => {
  it('shows a fictional invite code and asks for news by email', async () => {
    useAuthStore.getState().setUser({ ...RIDER, full_name: null } as never);
    await renderScreen(CompleteProfileScreen);
    expect(getField('Ej.: TRICI123')).toBeTruthy();
    expect(screenText()).toContain('Quiero recibir novedades y promociones de TriciGo por correo.');
    expect(screenText()).not.toContain('WhatsApp');
  });

  it('who answered in complete-profile is not asked again on the home screen', async () => {
    // The profile save keeps failing, so the store still says "never asked".
    backend.onPath('/rest/v1/users', (req) => {
      if (req.method === 'PATCH') {
        const body = req.body as Record<string, unknown>;
        if ('marketing_opt_in' in body) return new Response('{"message":"boom"}', { status: 500 });
        return restRowsResponse(req, [{ ...RIDER, ...body }]);
      }
      return emptyRestResponse(req);
    });
    useAuthStore.getState().setUser({ ...RIDER, full_name: null } as never);
    await renderScreen(CompleteProfileScreen);
    await typeInto(getField(/nombre/i), 'Pasajera Prueba');
    await press(getButton(/Continuar/));
    await waitFor(() => expect(useAuthStore.getState().user?.full_name).toBe('Pasajera Prueba'));
    expect(useAuthStore.getState().user?.marketing_opt_in).toBeNull();

    // The push sheet was answered an hour ago: this session is free for the
    // marketing question, so only the stored answer can keep it away.
    await AsyncStorage.setItem('@tricigo/notification_prompt_last_shown', String(Date.now() - 60 * 60 * 1000));
    await renderScreen(MarketingConsentSheet);
    // The stored "no" is sent again instead of asking (the first PATCH was
    // complete-profile's own save).
    const answers = () => backend.requests.filter(
      (r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/users')
        && (r.body as Record<string, unknown>).marketing_opt_in === false,
    );
    await waitFor(() => expect(answers().length).toBeGreaterThanOrEqual(2), 10000);
    expect(screenText()).not.toContain(MARKETING_TITLE());
  }, 20000);

});
