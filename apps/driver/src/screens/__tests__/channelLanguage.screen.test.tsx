// ============================================================
// The Android channels follow the app's language (TG-40, cross-review R1).
//
// The saved language is applied after the app starts, and the driver can change it in Settings:
// the names the phone's settings show have to follow. Signed out, nothing listens.
// ============================================================

import { describe, expect, it, beforeEach, vi } from 'vitest';
import * as Notifications from 'expo-notifications';
import { i18n } from '@tricigo/i18n';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useNotificationSetup } from '@/hooks/useNotifications';

const DRIVER_ID = '11111111-1111-4111-8111-111111111140';
const channels = vi.mocked(Notifications.setNotificationChannelAsync);

function App({ userId }: { userId: string | null }) {
  useNotificationSetup(userId);
  return null;
}

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('the Android channels and the language', () => {
  it('are renamed when the language changes with the app open', async () => {
    await renderScreen(App, { userId: DRIVER_ID });
    await waitFor(() => expect(channels).toHaveBeenCalledWith('ride_offers', expect.objectContaining({ name: 'Ofertas de viaje' })));

    channels.mockClear();
    await i18n.changeLanguage('pt');

    await waitFor(() => expect(channels).toHaveBeenCalledWith('ride_offers', expect.objectContaining({ name: 'Ofertas de viagem' })));
    expect(channels).toHaveBeenCalledWith('rides', expect.objectContaining({ name: 'Viagens e avisos' }));
  });

  it('are left alone while nobody is signed in', async () => {
    await renderScreen(App, { userId: null });
    await i18n.changeLanguage('en');
    expect(channels).not.toHaveBeenCalled();
  });
});
