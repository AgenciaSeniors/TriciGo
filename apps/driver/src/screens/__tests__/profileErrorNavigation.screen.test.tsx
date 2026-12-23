// ============================================================
// TG-329: a profile screen whose first read fails keeps its header.
//
// Each of these routes used to return a bare ErrorState when its first read
// failed: no title, no Back button, nothing but "Reintentar". The driver had
// no way out but the system gesture. Now the error is the body of the normal
// screen, under its usual header, so the title shows once and Back works.
// "Mis reseñas" joined the scope from the ticket (12th screen).
//
// The read fails until Retry, every time (a later change in request timing
// cannot hide the missing header). Retry then loads, and the header stays.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { ComponentType } from 'react';
import { router } from 'expo-router';
import { blockService, driverService, trustedContactService } from '@tricigo/api';
import { reviewService } from '@tricigo/api/services/review';
import type { DriverProfile } from '@tricigo/types';
import { press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import BlockedUsersScreen from '../../../app/profile/blocked-users';
import DocumentsScreen from '../../../app/profile/documents';
import PenaltiesScreen from '../../../app/profile/penalties';
import ReviewsScreen from '../../../app/profile/reviews';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';
import VehiclesScreen from '../../../app/profile/vehicles';

vi.mock('@/components/AddContactSheet', () => ({ AddContactSheet: () => null }));

const USER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;
const DRIVER_ID = '22222222-2222-4222-8222-222222222222';

interface Route {
  name: string;
  Screen: ComponentType;
  title: string;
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
  { name: 'documents', Screen: DocumentsScreen, title: tr('profile.documents', { ns: 'driver' }), spy: reads(driverService, 'getDocumentVerificationStatus', () => []) },
  { name: 'penalties', Screen: PenaltiesScreen, title: tr('penalties.title', { ns: 'driver' }), spy: reads(driverService, 'getCancellationPenalties', () => []) },
  { name: 'trusted-contacts', Screen: TrustedContactsScreen, title: tr('trusted_contacts.title'), spy: reads(trustedContactService, 'getContacts', () => []) },
  { name: 'vehicles', Screen: VehiclesScreen, title: tr('vehicles.title', { ns: 'driver' }), spy: reads(driverService, 'getVehicles', () => []) },
  { name: 'reviews', Screen: ReviewsScreen, title: tr('reviews.title', { ns: 'driver' }), spy: reads(reviewService, 'getReviewsForUser', () => []) },
];

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: USER.id, phone: USER.phone });
  useAuthStore.getState().setUser(USER as never);
  useDriverStore.setState({ profile: { id: DRIVER_ID, user_id: USER.id, status: 'approved' } as DriverProfile, isOnline: false });
  vi.spyOn(driverService, 'getSelfieChecks').mockResolvedValue([] as never);
  vi.spyOn(reviewService, 'getReviewSummary').mockResolvedValue(null as never);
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
