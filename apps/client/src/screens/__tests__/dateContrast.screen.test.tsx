// ============================================================
// Two dates that sat below 4.5:1 (TG-399), measured in the emulator:
//   - Help, each ticket card: ink.subtle on elev1 in dark, #6B7F8F on #11172A = 4.29:1.
//   - Rides, the scheduled ride card: accent.orange on white in light, #FF4D00 = 3.33:1.
// Both are small text (caption / bodySmall), so they need 4.5:1 on the card in
// light and in dark. The screens are the real ones; the colour is read from the
// date that each screen draws.
// ============================================================

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { formatTimestamp } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode } from '@/stores/theme.store';
import { contrast, toHex } from '../../__tests__/contrast';
import HelpScreen from '../../../app/profile/help';
import RidesScreen from '../../../app/(tabs)/rides';

const AA = 4.5;
const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera Prueba',
  phone: '+5350000001', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;

const TICKET = {
  id: 'c7320000-0000-4000-8000-000000000001', user_id: RIDER.id, ride_id: null, category: 'other',
  subject: 'Fecha legible', description: null, status: 'open', priority: 'normal',
  created_at: '2026-12-06T22:00:00Z', updated_at: null, resolved_at: null,
};
const SCHEDULED_AT = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
const SCHEDULED = {
  id: 'e3990000-0000-4000-8000-000000000001', customer_id: RIDER.id, driver_id: null, status: 'searching',
  is_scheduled: true, scheduled_notified: false, scheduled_at: SCHEDULED_AT, ride_mode: 'passenger',
  service_type: 'triciclo_basico', payment_method: 'cash', pickup_address: 'Capitolio, Centro Habana',
  dropoff_address: 'Hotel Nacional, Vedado', estimated_fare_cup: 1500, created_at: '2026-12-19T15:00:00Z',
};

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/support_tickets', (req) => restRowsResponse(req, [TICKET]));
  backend.onPath('/rest/v1/rides', (req) =>
    restRowsResponse(req, req.path.includes('is_scheduled=eq.true') ? [SCHEDULED] : []));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => setThemeMode('light'));

const themes = [['light', cubanLight], ['dark', cubanDark]] as const;

describe('dates on cards are readable (TG-399)', () => {
  it.each(themes)('Help: the ticket date reaches 4.5:1 on its card in %s', async (scheme, palette) => {
    setThemeMode(scheme);
    await renderScreen(HelpScreen);
    const date = await waitFor(() => getByText(formatTimestamp(TICKET.created_at, 'short')));
    const ratio = contrast(toHex(getComputedStyle(date).color), palette.bg.elev1);
    expect(ratio).toBeGreaterThanOrEqual(AA);
  });

  it.each(themes)('Rides: the scheduled ride date reaches 4.5:1 on its card in %s', async (scheme, palette) => {
    setThemeMode(scheme);
    await renderScreen(RidesScreen);
    const date = await waitFor(() => getByText(formatTimestamp(SCHEDULED_AT, 'absolute')));
    const ratio = contrast(toHex(getComputedStyle(date).color), palette.bg.elev1);
    expect(ratio).toBeGreaterThanOrEqual(AA);
  });
});
