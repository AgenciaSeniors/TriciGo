// ============================================================
// TG-390: a profile screen whose read fails says so in the app language, never in the server's
// words. The failure goes through the real Supabase client and the real services: PostgREST sends
// technical English and a code, and the HTTP status is lost on the way.
// ============================================================

import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import DevicesScreen from '../../../app/profile/devices';
import HelpScreen from '../../../app/profile/help';
import RecurringRidesScreen from '../../../app/profile/recurring-rides';
import ReferralScreen from '../../../app/profile/referral';
import SavedLocationsScreen from '../../../app/profile/saved-locations';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';

vi.mock('@/components/CreateRecurringRideSheet', () => ({ CreateRecurringRideSheet: () => null }));
vi.mock('@/components/EditRecurringRideSheet', () => ({ EditRecurringRideSheet: () => null }));
vi.mock('@/components/AddContactSheet', () => ({ AddContactSheet: () => null }));

const RAW = 'Could not query the database for the schema cache';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const LOAD_FAILED = 'ui.error_state.description';
const NO_CONNECTION = 'ui.error_state.no_connection';
const text = (key: string) => String(i18n.t(`common:${key}`));

let backend: FakeSupabase;
let answer: 'broken' | 'offline' | 'ok';

beforeEach(async () => {
  await i18n.changeLanguage('es');
  answer = 'broken';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => {
    if (answer === 'offline') throw new TypeError('Network request failed');
    return answer === 'ok' ? emptyRestResponse(req) : json({ code: 'PGRST002', message: RAW, details: null, hint: null }, { status: 503 });
  });
  // Recurring rides are behind a flag.
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  await backend.signIn({ id: USER_ID, phone: '+5350000001' });
  useAuthStore.getState().setUser({ id: USER_ID, phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true } as never);
});

const retry = () => queryAllButtons(text('retry'));
const failed = () => waitFor(() => { if (retry().length !== 1) throw new Error(screenText()); }, 18000);

it.each([
  ['devices', DevicesScreen],
  ['help', HelpScreen],
  ['recurring-rides', RecurringRidesScreen],
  ['referral', ReferralScreen],
  ['saved-locations', SavedLocationsScreen],
  ['trusted-contacts', TrustedContactsScreen],
] as const)('%s: the app language, never the server text', async (_name, Screen) => {
  await renderScreen(Screen);
  await failed();
  for (const language of ['es', 'en', 'pt']) {
    await act(async () => { await i18n.changeLanguage(language); });
    expect(screenText()).toContain(text(LOAD_FAILED));
    expect(screenText()).not.toContain(RAW);
  }
}, 25000);

it('says there is no connection when the answer never came, and recovers with the retry', async () => {
  answer = 'offline';
  await renderScreen(TrustedContactsScreen);
  await failed();
  expect(screenText()).toContain(text(NO_CONNECTION));
  answer = 'ok';
  await press(retry()[0]!);
  await waitFor(() => { if (retry().length) throw new Error(screenText()); }, 18000);
  expect(screenText()).not.toContain(text(NO_CONNECTION));
}, 40000);
