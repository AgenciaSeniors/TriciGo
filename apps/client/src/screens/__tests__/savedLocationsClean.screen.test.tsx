// ============================================================
// TG-105: Perfil → Lugares guardados. A place saved as "Home" without a
// resolved address (the emulator's California fix, capture 35) reads "Casa"
// and "Punto en el mapa", never "Home" and "37.42200, -122.08406".
//
// The real screen, customerService and @tricigo/utils run against a fake
// backend over HTTP; only the profile row is served.
// ============================================================

import { createElement } from 'react';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { colors } from '@tricigo/theme';
import { getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import SavedLocationsScreen from '../../../app/profile/saved-locations';

vi.mock('@expo/vector-icons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@expo/vector-icons')>()),
  Ionicons: ({ name, color }: { name: string; color: string }) =>
    createElement('span', { 'data-icon': name, 'data-color': color }),
}));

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

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{
    id: '44444444-4444-4444-8444-444444444444',
    user_id: RIDER.id,
    saved_locations: [
      { label: 'Home', kind: 'home', address: '37.42200, -122.08406', latitude: 37.422, longitude: -122.08406 },
      { label: 'Gimnasio', kind: 'other', address: '4JG2+X45, La Habana, Cuba', latitude: 23.1386, longitude: -82.3982 },
    ],
  }]));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('saved places list (TG-105)', () => {
  it('uses gray trash icons after Edit and asks before deleting', async () => {
    await renderScreen(SavedLocationsScreen);
    await waitFor(() => getByText('Gimnasio'), 8000);
    const edits = queryAllButtons(tr('profile.edit_location'));
    const deletes = queryAllButtons(tr('delete'));
    expect(edits).toHaveLength(2);
    expect(deletes).toHaveLength(2);
    for (const [index, button] of deletes.entries()) {
      expect(edits[index]!.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(button.querySelector('[data-icon="trash-outline"]')?.getAttribute('data-color')).toBe(colors.neutral[500]);
    }
    await press(deletes[0]!);
    expect(Alert.alert).toHaveBeenCalledWith('', tr('profile.delete_location_confirm'), expect.any(Array));
    expect(backend.requests.some((request) => request.method === 'PATCH')).toBe(false);
  }, 20000);

  it('shows Casa and no coordinates or Plus codes', async () => {
    await renderScreen(SavedLocationsScreen);
    await waitFor(() => getByText('Gimnasio'), 8000);
    const text = screenText();
    expect(text).toContain('Casa');
    expect(text).toContain('Punto en el mapa');
    expect(text).toContain('La Habana');
    expect(text).not.toMatch(/\bHome\b/);
    expect(text).not.toContain('37.42200');
    expect(text).not.toContain('4JG2+X45');
  }, 20000);
});
