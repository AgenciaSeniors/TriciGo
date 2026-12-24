// ============================================================
// Driver app: a support ticket or a rating written without internet (TG-334).
//
// The rating of the rider failed in silence, with only a line in the log. Both
// are now kept on the phone and sent once, and the driver is told when the
// server rejects one for good. The trip steps keep their own storage (TG-96):
// nothing here touches them.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { colors } from '@tricigo/theme';
import { getPendingCount, initOfflineQueue, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';

vi.mock('@react-native-community/netinfo', () => ({
  default: { configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn(() => vi.fn()) },
}));
vi.mock('posthog-react-native', () => ({ PostHogProvider: () => null, usePostHog: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuthInit: vi.fn() }));
vi.mock('@/hooks/useNotifications', () => ({ useNotificationSetup: vi.fn() }));

import { AppProviders } from '@/providers/app-providers';
import { RiderRatingSheet } from '@/components/RiderRatingSheet';
import HelpScreen from '../../../app/profile/help';
import { contrast, over, parseColor } from './support/nativewindColors';

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor Prueba',
  role: 'driver', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE_ID = '44444444-4444-4444-8444-444444444444';
const RIDER_ID = '66666666-6666-4666-8666-666666666666';
const QUEUE = '@tricigo/offline-queue';

let backend: FakeSupabase;

const posts = (table: string) => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith(`/rest/v1/${table}`));

async function reconnect() {
  backend.onPath('/rest/v1/', (req) => {
    if (req.method === 'POST') return json({ ...(req.body as object) }, { status: 201 });
    const opened = posts('support_tickets').map((r) => ({ status: 'open', created_at: '2026-12-20T15:00:00Z', ...(r.body as object) }));
    return req.path.startsWith('/rest/v1/support_tickets') && opened.length ? json(opened) : emptyRestResponse(req);
  });
  backend.requests.length = 0;
  await act(async () => { setOnlineStatus(true); });
}

function goOffline() {
  backend.onPath('/', () => { throw new TypeError('Network request failed'); });
}

async function restartWith(entries: unknown[]) {
  await AsyncStorage.setItem(QUEUE, JSON.stringify(entries));
  await act(async () => { await initOfflineQueue(AsyncStorage); });
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  setOnlineStatus(true);
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
  await restartWith([]);
});

async function rateTheRider() {
  await renderScreen(() => (
    <AppProviders>
      <RiderRatingSheet
        rideId={RIDE_ID} reviewerId={DRIVER.id} riderId={RIDER_ID} riderName="Carlos Díaz" riderAvatarUrl={null}
        onComplete={vi.fn()} onSkip={vi.fn()}
      />
    </AppProviders>
  ));
  await press(document.querySelectorAll<HTMLElement>('[role="radio"]')[3]!);
}
const submitRating = () => press(getButton(tr('ride.submit_review', { ns: 'driver' })));

describe('a driver without internet', () => {
  it('keeps the ticket, says so, and opens it once when the connection is back', async () => {
    await renderScreen(() => <AppProviders><HelpScreen /></AppProviders>);
    await press(getButton(tr('profile.help_create_ticket')));
    await typeInto(getField(tr('profile.help_subject_placeholder')), 'El pasajero olvidó un bolso');
    goOffline();
    await press(getButton(tr('profile.help_submit_ticket')));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Ticket guardado', 'Se enviará cuando vuelva la conexión'));
    expect(backend.requests.filter((r) => r.method === 'GET' && r.path.startsWith('/rest/v1/support_tickets'))).toHaveLength(1);
    await reconnect();
    await waitFor(() => expect(getPendingCount()).toBe(0));
    expect(posts('support_tickets')).toHaveLength(1);
    expect(posts('support_tickets')[0]!.body).toMatchObject({ user_id: DRIVER.id, subject: 'El pasajero olvidó un bolso' });
    // Once it goes out, it is in the list without leaving the screen.
    await waitFor(() => expect(screenText()).toContain('El pasajero olvidó un bolso'));
  });

  it('keeps the rating of the rider', async () => {
    await rateTheRider();
    goOffline();
    await submitRating();
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith({
      type: 'info', text1: 'Calificación guardada', text2: 'Se enviará cuando vuelva la conexión',
    }));

    await reconnect();
    await waitFor(() => expect(posts('reviews')).toHaveLength(1));
    expect(posts('reviews')[0]!.body).toMatchObject({ ride_id: RIDE_ID, reviewer_id: DRIVER.id, rating: 4 });
  });
});

// With a connection a rating is not changed. Kept on the phone it is not either.
it('does not offer the stars again while the rating waits on the phone, nor once it goes out', async () => {
  setOnlineStatus(false);
  await restartWith([{
    id: 'kept-1', action: 'review.submit', timestamp: Date.now(), retries: 0,
    params: [{ ride_id: RIDE_ID, reviewer_id: DRIVER.id, reviewee_id: RIDER_ID, rating: 4 }],
  }]);
  await renderScreen(() => (
    <AppProviders>
      <RiderRatingSheet
        rideId={RIDE_ID} reviewerId={DRIVER.id} riderId={RIDER_ID} riderName="Carlos Díaz" riderAvatarUrl={null}
        onComplete={vi.fn()} onSkip={vi.fn()}
      />
    </AppProviders>
  ));
  expect(screenText()).toContain('Ya calificaste este viaje');
  expect(document.querySelectorAll('[role="radio"]')).toHaveLength(0);

  await reconnect();
  await waitFor(() => expect(posts('reviews')).toHaveLength(1));
  await waitFor(() => expect(getPendingCount()).toBe(0));
  expect(document.querySelectorAll('[role="radio"]')).toHaveLength(0);
});

// Codex, offline-one-queue-v6, R3: a longer comment was kept and could never be sent.
it('does not take a comment longer than the server does', async () => {
  await rateTheRider();
  const field = getField(tr('ride.your_comment', { ns: 'driver' })) as HTMLInputElement;
  expect(field.maxLength).toBe(1000);
});

// Codex, offline-one-queue-v6, B4.
it('can write a ticket when Help was opened without a connection', async () => {
  goOffline();
  await renderScreen(() => <AppProviders><HelpScreen /></AppProviders>);
  await waitFor(() => expect(screenText()).toContain(tr('ui.error_state.no_connection')));
  expect(screenText()).not.toContain(tr('profile.help_no_tickets'));
  await press(getButton(tr('profile.help_create_ticket')));
  await typeInto(getField(tr('profile.help_subject_placeholder')), 'Olvidó un bolso');
  await press(getButton(tr('profile.help_submit_ticket')));
  await waitFor(() => expect(getPendingCount()).toBe(1));
  await reconnect();
  await waitFor(() => expect(posts('support_tickets')).toHaveLength(1));
  await waitFor(() => expect(screenText()).toContain('Olvidó un bolso'));
});

it('says the rating was not sent when the server rejects it', async () => {
  backend.onPath('/rest/v1/reviews', (req) =>
    (req.method === 'POST' ? json({ code: '42501', message: 'new row violates row-level security policy' }, { status: 403 }) : emptyRestResponse(req)));
  await rateTheRider();
  await submitRating();
  await waitFor(() => expect(Toast.show).toHaveBeenCalledWith({ type: 'error', text1: 'Error al enviar la reseña' }));
  expect(getPendingCount()).toBe(0);
});

it('tells the driver about a rating rejected for good, until it is discarded', async () => {
  await restartWith([{
    id: 'kept-1', action: 'review.submit', timestamp: Date.now(), retries: 3, failedAt: Date.now(),
    params: [{ ride_id: RIDE_ID, reviewer_id: DRIVER.id, reviewee_id: RIDER_ID, rating: 4 }],
  }]);
  await renderScreen(() => <AppProviders><></></AppProviders>);
  expect(screenText()).toContain('No pudimos enviar tu calificación del viaje');
  await press(getButton(tr('offline_banner.discard')));
  expect(screenText()).not.toContain('No pudimos enviar');
});

it('leaves the pages their own measure, so no strip the height of the clock opens under the notice', async () => {
  await restartWith([{
    id: 'kept-1', action: 'review.submit', timestamp: Date.now(), retries: 3, failedAt: Date.now(),
    params: [{ ride_id: RIDE_ID, reviewer_id: DRIVER.id, reviewee_id: RIDER_ID, rating: 4 }],
  }]);
  await renderScreen(() => <AppProviders><Text>Una página</Text></AppProviders>);
  const measured = getByText('Una página').closest('[data-testid="safe-area-provider"]')!;
  expect(measured.contains(getByText('No pudimos enviar tu calificación del viaje'))).toBe(false);
});

// The surface of the brand toasts (TG-103). Each driver screen picks the ink of the clock, so the
// space behind it reads with both.
it('shows that notice on the brand black, with a clock that reads in black and in white', async () => {
  setSafeAreaInsets({ top: 36 });
  await restartWith([{
    id: 'kept-1', action: 'review.submit', timestamp: Date.now(), retries: 3, failedAt: Date.now(),
    params: [{ ride_id: RIDE_ID, reviewer_id: DRIVER.id, reviewee_id: RIDER_ID, rating: 4 }],
  }]);
  await renderScreen(() => <AppProviders><></></AppProviders>);
  const notice = Array.from(document.querySelectorAll<HTMLElement>('div'))
    .find((el) => getComputedStyle(el).borderLeftWidth === '4px')!;
  expect(parseColor(getComputedStyle(notice).backgroundColor)).toEqual(parseColor(colors.brand.black));
  expect(parseColor(getComputedStyle(notice).borderLeftColor)).toEqual(parseColor(colors.brand.orange));
  const band = getComputedStyle(notice.closest('[aria-live="polite"]')!);
  expect(band.paddingTop).toBe('36px');
  // The two inks of the phone, as they are painted: Android draws the dark one at 60 % black. One
  // gray cannot give 4.5:1 to both, so this asks for the 3:1 of an icon.
  const gray = parseColor(band.backgroundColor)!;
  for (const ink of ['rgba(0, 0, 0, 0.6)', '#FFFFFF']) {
    expect(contrast(over(parseColor(ink)!, gray), gray), ink).toBeGreaterThanOrEqual(3.4);
  }
});
