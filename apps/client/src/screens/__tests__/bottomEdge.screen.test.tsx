// ============================================================
// The rider's screens reach the bottom edge (TG-99).
//
// Screen padded the iPhone's home indicator with a 34 pt band, so lists stopped
// above it and the last card lost its corners. Each kind of screen is checked:
//   - a list of its own (Notifications, Support): the Screen leaves the bottom
//     to the list, which ends with its margin plus the inset;
//   - a scroll screen (Settings): the Screen's own scroll runs to the edge and
//     ends with the inset;
//   - a tab (My rides): the tab bar covers the home indicator, nothing is added;
//   - a fixed button under a list (Saved places): keeps the bottom edge.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { tr } from '@tricigo/screen-test/i18n';
import { contentEndPadding, screenSafeAreaPadding, scrollViewHolding } from '@tricigo/screen-test/layout';
import { useAuthStore } from '@/stores/auth.store';
import NotificationsScreen from '../../../app/notifications/index';
import SupportScreen from '../../../app/support';
import SettingsScreen from '../../../app/profile/settings';
import RidesScreen from '../../../app/(tabs)/rides';
import SavedLocationsScreen from '../../../app/profile/saved-locations';

const HOME_INDICATOR = 34;

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const NOTIFICATION = {
  id: '33333333-3333-4333-8333-333333333333',
  user_id: RIDER.id,
  type: 'announcement',
  title: 'Aviso de prueba',
  body: 'Último aviso de la lista',
  data: {},
  read: true,
  created_at: '2026-12-01T10:00:00Z',
};

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: RIDER.id, phone: RIDER.phone });
  useAuthStore.getState().setUser(RIDER as never);
  setSafeAreaInsets({ top: 59, bottom: HOME_INDICATOR });
});

describe('rider screens at the bottom edge', () => {
  it('notifications: the list runs to the edge and ends with its margin plus the inset', async () => {
    backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, [NOTIFICATION]));
    await renderScreen(NotificationsScreen);
    await waitFor(() => {
      if (!screenText().includes('Último aviso de la lista')) throw new Error('list not shown yet');
    });

    expect(screenSafeAreaPadding().bottom).toBe(0);
    expect(contentEndPadding(scrollViewHolding('Último aviso de la lista'))).toBe(40 + HOME_INDICATOR);
  });

  it('support: its own scroll view runs to the edge and ends with the inset', async () => {
    await renderScreen(SupportScreen);

    expect(screenSafeAreaPadding().bottom).toBe(0);
    // The title has no translation key yet: the screen shows its Spanish default.
    expect(contentEndPadding(scrollViewHolding('Soporte'))).toBe(HOME_INDICATOR);
  });

  it('settings: the Screen scroll runs to the edge and ends with the inset', async () => {
    await renderScreen(SettingsScreen);

    expect(screenSafeAreaPadding().bottom).toBe(0);
    expect(contentEndPadding(scrollViewHolding(tr('profile.settings_title')))).toBe(HOME_INDICATOR);
  });

  it('my rides tab: runs down to the tab bar, which already covers the home indicator', async () => {
    await renderScreen(RidesScreen);

    expect(screenSafeAreaPadding().bottom).toBe(0);
  });

  it('saved places: the add button under the list stays above the home indicator', async () => {
    backend.onPath('/rest/v1/customer_profiles', (req) =>
      restRowsResponse(req, [{ id: 'cp-1', user_id: RIDER.id, default_payment_method: 'cash', saved_locations: [] }]),
    );
    await renderScreen(SavedLocationsScreen);
    await waitFor(() => {
      if (!screenText().includes(tr('profile.saved_locations_title'))) throw new Error('screen not shown yet');
    });

    expect(screenSafeAreaPadding().bottom).toBe(HOME_INDICATOR);
  });
});
