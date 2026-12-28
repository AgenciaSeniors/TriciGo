// ============================================================
// TG-104, point 2 of the Android run of 18/12 (360 x 800 dp): the driver's
// profile screens drew their cream page inside a padded white Screen, so 20 pt of
// white showed on each side (14 on master). «Mis reseñas», «Usuarios bloqueados»
// and the wallet already had the page to the edges with the gutter inside it; now
// every one of them does, also while it loads and when a read fails (TG-329), so
// the page does not jump between states. Point 4: «Mi desempeño» had no top space,
// so its header sat 14 pt higher than the others.
//
// The screens are rendered whole. `sideMargin` adds up the left padding of every
// ancestor, so the page is at the edge when its own margin is 0.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import { blockService, driverService, trustedContactService } from '@tricigo/api';
import { reviewService } from '@tricigo/api/services/review';
import { getButton, getByText, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { headerTop, sideMargin } from '@tricigo/screen-test/brand-layout';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import AboutScreen from '../../../app/profile/about';
import AddVehicleScreen from '../../../app/profile/add-vehicle';
import BlockedUsersScreen from '../../../app/profile/blocked-users';
import BlogScreen from '../../../app/profile/blog';
import CargoSettingsScreen from '../../../app/profile/cargo-settings';
import CorporateScreen from '../../../app/profile/corporate';
import DevicesScreen from '../../../app/profile/devices';
import DocumentsScreen from '../../../app/profile/documents';
import EditProfileScreen from '../../../app/profile/edit';
import EditVehicleScreen from '../../../app/profile/edit-vehicle';
import HelpScreen from '../../../app/profile/help';
import PenaltiesScreen from '../../../app/profile/penalties';
import PerformanceScreen from '../../../app/profile/performance';
import ReferralScreen from '../../../app/profile/referral';
import ReviewsScreen from '../../../app/profile/reviews';
import SafetyScreen from '../../../app/profile/safety';
import SettingsScreen from '../../../app/profile/settings';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';
import VehiclesScreen from '../../../app/profile/vehicles';
import GiftScreen from '../../../app/wallet/gift';

// Records className, which react-native-web drops, so the margins can be read.
vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));
vi.mock('@/components/AddContactSheet', () => ({ AddContactSheet: () => null }));
// Native modules with no screen-test stub; neither draws anything on these pages.
vi.mock('@/components/GiftQrScanner', () => ({ GiftQrScanner: () => null }));
vi.mock('../../../modules/driver-overlay', () => ({
  default: { canDrawOverlays: () => true, openOverlaySettings: () => undefined },
  isDriverOverlayAvailable: false,
}));

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor Prueba',
  role: 'driver', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const PROFILE_ID = '22222222-2222-4222-8222-222222222222';
const CREAM = 'rgb(255, 251, 245)';

let backend: FakeSupabase;

beforeEach(async () => {
  vi.restoreAllMocks();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn(DRIVER);
  useAuthStore.getState().setUser(DRIVER as never);
  useDriverStore.getState().setProfile({ id: PROFILE_ID, user_id: DRIVER.id, status: 'approved' } as never);
});

function expectPageToTheEdges(top: number) {
  const back = getButton('Volver');
  expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
  expect(sideMargin(back)).toBe(SCREEN_GUTTER);
  let page: HTMLElement | null = back;
  while (page && page.style.backgroundColor !== CREAM) page = page.parentElement;
  expect(page, 'the header sits on the cream page').not.toBeNull();
  expect(sideMargin(page!), 'white strip beside the page').toBe(0);
}

const SCREENS: [string, ComponentType][] = [
  ['about', AboutScreen],
  ['add-vehicle', AddVehicleScreen],
  ['blocked-users', BlockedUsersScreen],
  ['blog', BlogScreen],
  ['cargo-settings', CargoSettingsScreen],
  ['corporate', CorporateScreen],
  ['devices', DevicesScreen],
  ['documents', DocumentsScreen],
  ['edit', EditProfileScreen],
  ['edit-vehicle', EditVehicleScreen],
  ['help', HelpScreen],
  ['penalties', PenaltiesScreen],
  ['performance', PerformanceScreen],
  ['referral', ReferralScreen],
  ['reviews', ReviewsScreen],
  ['safety', SafetyScreen],
  ['settings', SettingsScreen],
  ['trusted-contacts', TrustedContactsScreen],
  ['vehicles', VehiclesScreen],
  ['wallet/gift', GiftScreen],
];

describe.each([0, 47])('cream pages with a %i pt top inset (TG-104)', (top) => {
  it.each(SCREENS)('%s runs its page to the edges, with the header on the 20 pt gutter', async (_name, Screen) => {
    setSafeAreaInsets({ top, bottom: 34 });
    await renderScreen(Screen);
    await waitFor(() => getButton('Volver'), 3000);
    expectPageToTheEdges(top);
  });
});

const READ_FAILED = new Error('screen test: read failed');
const FAILED: [string, ComponentType, () => unknown][] = [
  ['blocked-users', BlockedUsersScreen, () => vi.spyOn(blockService, 'getBlockedUsers').mockRejectedValue(READ_FAILED)],
  ['documents', DocumentsScreen, () => vi.spyOn(driverService, 'getDocumentVerificationStatus').mockRejectedValue(READ_FAILED)],
  ['penalties', PenaltiesScreen, () => vi.spyOn(driverService, 'getCancellationPenalties').mockRejectedValue(READ_FAILED)],
  ['reviews', ReviewsScreen, () => vi.spyOn(reviewService, 'getReviewsForUser').mockRejectedValue(READ_FAILED)],
  ['trusted-contacts', TrustedContactsScreen, () => vi.spyOn(trustedContactService, 'getContacts').mockRejectedValue(READ_FAILED)],
  ['vehicles', VehiclesScreen, () => vi.spyOn(driverService, 'getVehicles').mockRejectedValue(READ_FAILED)],
];

describe('a failed first read keeps the page where it was (TG-329, TG-104)', () => {
  it.each(FAILED)('%s', async (_name, Screen, fail) => {
    fail();
    setSafeAreaInsets({ top: 47, bottom: 34 });
    await renderScreen(Screen);
    await waitFor(() => expect(queryAllButtons('Reintentar').length).toBeGreaterThan(0), 3000);
    expectPageToTheEdges(47);
  });
});

const SNAPSHOT = {
  acceptanceRate: 0.9, cancellationRate: 0.05, completionRate: 0.95, ratingAvg: 4.8,
  avgResponseTimeS: 12, totalRidesCompleted: 20, totalRidesOffered: 25,
};

describe('«Mi desempeño» in each of its states (TG-104)', () => {
  const states: [string, () => void, () => void][] = [
    ['without a driver profile', () => useDriverStore.getState().setProfile(null as never),
      () => { getByText(tr('performance.no_profile', { ns: 'driver' })); }],
    ['while it loads', () => { vi.spyOn(driverService, 'getDriverStats').mockReturnValue(new Promise(() => undefined)); },
      () => { getButton('Volver'); }],
    ['when the read fails', () => { vi.spyOn(driverService, 'getDriverStats').mockRejectedValue(READ_FAILED); },
      () => { getButton(tr('performance.retry', { ns: 'driver' })); }],
    ['without data', () => { vi.spyOn(driverService, 'getDriverStats').mockResolvedValue(null as never); },
      () => { getByText(tr('performance.no_data', { ns: 'driver' })); }],
    ['with data', () => { vi.spyOn(driverService, 'getDriverStats').mockResolvedValue(SNAPSHOT as never); },
      () => { getByText(tr('performance.acceptance_label', { ns: 'driver' })); }],
  ];
  it.each(states)('%s', async (_name, arrange, shown) => {
    arrange();
    setSafeAreaInsets({ top: 47, bottom: 34 });
    await renderScreen(PerformanceScreen);
    await waitFor(shown, 3000);
    expectPageToTheEdges(47);
  });

  it('starts its cards on the same 20 pt gutter', async () => {
    vi.spyOn(driverService, 'getDriverStats').mockResolvedValue(SNAPSHOT as never);
    await renderScreen(PerformanceScreen);
    const label = await waitFor(() => getByText(tr('performance.acceptance_label', { ns: 'driver' })), 3000);
    expect(sideMargin(label.parentElement!)).toBe(SCREEN_GUTTER);
  });
});
