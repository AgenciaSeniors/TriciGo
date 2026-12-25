// ============================================================
// TG-329: a profile screen whose first read fails keeps its header.
//
// Each of these routes used to return a bare ErrorState when its first read
// failed: no title, no Back button, nothing but "Reintentar". The person had
// no way out but the system gesture. Now the error is the body of the normal
// screen, under its usual header, so the title shows once and Back works.
//
// The read fails until Retry, every time (a later change in request timing
// cannot hide the missing header). Retry then loads, and the header stays.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { ComponentType } from 'react';
import { router } from 'expo-router';
import { blockService, customerService, deviceService, recurringRideService, referralService, supportService, trustedContactService } from '@tricigo/api';
import { press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import BlockedUsersScreen from '../../../app/profile/blocked-users';
import DevicesScreen from '../../../app/profile/devices';
import HelpScreen from '../../../app/profile/help';
import RecurringRidesScreen from '../../../app/profile/recurring-rides';
import ReferralScreen from '../../../app/profile/referral';
import SavedLocationsScreen from '../../../app/profile/saved-locations';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';

vi.mock('@/components/CreateRecurringRideSheet', () => ({ CreateRecurringRideSheet: () => null }));
vi.mock('@/components/EditRecurringRideSheet', () => ({ EditRecurringRideSheet: () => null }));
vi.mock('@/components/AddContactSheet', () => ({ AddContactSheet: () => null }));

const USER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

interface Route {
  name: string;
  Screen: ComponentType;
  title: string;
  /** Spies on the first read; `fail()` decides whether it rejects. */
  spy: (fail: () => boolean) => MockInstance;
}

const READ_FAILED = new Error('screen test: read failed');

function reads<T extends object, K extends keyof T>(service: T, method: K, ok: () => unknown) {
  return (fail: () => boolean) =>
    vi.spyOn(service, method as never).mockImplementation((async () => {
      if (fail()) throw READ_FAILED;
      return ok();
    }) as never) as unknown as MockInstance;
}

const ROUTES: Route[] = [
  { name: 'blocked-users', Screen: BlockedUsersScreen, title: tr('block.blocked_users'), spy: reads(blockService, 'getBlockedUsers', () => []) },
  { name: 'devices', Screen: DevicesScreen, title: tr('devices.title'), spy: reads(deviceService, 'listMyDevices', () => []) },
  { name: 'help', Screen: HelpScreen, title: tr('profile.help_title'), spy: reads(supportService, 'getUserTickets', () => []) },
  { name: 'recurring-rides', Screen: RecurringRidesScreen, title: tr('recurring.title', { ns: 'rider' }), spy: reads(recurringRideService, 'getRecurringRides', () => []) },
  { name: 'referral', Screen: ReferralScreen, title: tr('profile.referral_title'), spy: reads(referralService, 'getOrCreateReferralCode', () => 'TRICI123') },
  { name: 'saved-locations', Screen: SavedLocationsScreen, title: tr('profile.saved_locations_title'), spy: reads(customerService, 'ensureProfile', () => ({ user_id: USER.id, saved_locations: [] })) },
  { name: 'trusted-contacts', Screen: TrustedContactsScreen, title: tr('trusted_contacts.title'), spy: reads(trustedContactService, 'getContacts', () => []) },
];

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  await backend.signIn({ id: USER.id, phone: USER.phone });
  useAuthStore.getState().setUser(USER as never);
  vi.mocked(router.back).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const back = () => queryAllButtons(tr('back'));
const retry = () => queryAllButtons(tr('retry'));
const titleCount = (title: string) => screenText().split(title).length - 1;

describe.each(ROUTES)('$name when its first read fails', ({ Screen, title, spy }) => {
  it('keeps the title and Back next to Retry, and Back leaves without another read', async () => {
    const read = spy(() => true);
    await renderScreen(Screen);
    await waitFor(() => {
      if (retry().length !== 1) throw new Error(`no retry yet; the screen says: ${screenText()}`);
    }, 3000);
    expect(titleCount(title)).toBe(1);
    expect(back()).toHaveLength(1);

    const callsBefore = read.mock.calls.length;
    await press(back()[0]!);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(read.mock.calls.length).toBe(callsBefore);
  });

  it('keeps the header after a successful retry', async () => {
    let failing = true;
    const read = spy(() => failing);
    await renderScreen(Screen);
    await waitFor(() => {
      if (retry().length !== 1) throw new Error(`no retry yet; the screen says: ${screenText()}`);
    }, 3000);
    const callsBefore = read.mock.calls.length;

    failing = false;
    await press(retry()[0]!);
    await waitFor(() => {
      if (read.mock.calls.length <= callsBefore) throw new Error('no new read');
      if (retry().length !== 0) throw new Error(`still failing; the screen says: ${screenText()}`);
    }, 3000);
    expect(titleCount(title)).toBe(1);
    expect(back()).toHaveLength(1);
  });
});
