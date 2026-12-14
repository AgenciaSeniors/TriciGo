// ============================================================
// TG-74 control: the marketing question still reaches someone who was never
// asked (no answer stored on this device, profile says null). Its own file:
// MarketingConsentSheet allows one attempt per account and process, so it cannot share a
// module with the "already answered" case in permissionsConsent.screen.test.tsx.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { MarketingConsentSheet } from '@/components/MarketingConsentSheet';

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

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('marketing question', () => {
  it('someone never asked still gets it', async () => {
    // The push sheet was answered an hour ago, so it does not own this session.
    await AsyncStorage.setItem('@tricigo/notification_prompt_last_shown', String(Date.now() - 60 * 60 * 1000));
    await renderScreen(MarketingConsentSheet);
    await waitFor(() => getByText(tr('profile.marketing_prompt_title')), 10000);
    expect(screenText()).toContain('Promociones, descuentos y novedades de TriciGo por SMS y correo.');
    expect(screenText()).not.toContain('WhatsApp');
  }, 15000);
});
