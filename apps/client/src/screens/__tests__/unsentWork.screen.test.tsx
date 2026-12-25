// ============================================================
// A support ticket or a rating written without internet (TG-334).
//
// Both used to be lost: the screen said it failed, and the queue that exists to
// keep them had no caller. They are now kept on the phone and sent once, and the
// person is told when the server rejects one for good, also with nothing pending.
//
// The real providers, screens, queue and services, over a fake backend whose
// requests fail like a dead network.
// ============================================================

import { act } from 'react';
import { AppState, Dimensions, Text } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import Toast from 'react-native-toast-message';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { getOnlineStatus, getPendingCount, initOfflineQueue, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';

vi.mock('posthog-react-native', () => ({ PostHogProvider: () => null, usePostHog: () => null }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'es' }] }));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuthInit: vi.fn() }));
vi.mock('@/hooks/useNotifications', () => ({ useNotificationSetup: vi.fn() }));
vi.mock('@/hooks/useDeepLinkHandler', () => ({ useDeepLinkHandler: vi.fn() }));

import { AppProviders } from '@/providers/app-providers';
import { RateDriverCard } from '@/components/RateDriverCard';
import { RideCompleteView } from '@/components/RideCompleteView';
import { useRideStore } from '@/stores/ride.store';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import HelpScreen from '../../../app/profile/help';
import RideDetailScreen from '../../../app/ride/[id]';
import { contrast, over, sameColour } from './colour';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const OTHER_RIDER = { ...RIDER, id: '22222222-2222-4222-8222-222222222222' } as const;
const RIDE_ID = '44444444-4444-4444-8444-444444444444';
const DRIVER_ID = '66666666-6666-4666-8666-666666666666';
const QUEUE = '@tricigo/offline-queue';

let backend: FakeSupabase;

/** Everything this phone has written, in any key. */
const written = async () => (await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())).flat().join('\n');

const posts = (table: string) => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith(`/rest/v1/${table}`));

const SAVED_TICKET = {
  id: '77777777-7777-4777-8777-777777777777', user_id: RIDER.id, ride_id: null, category: 'other',
  subject: 'Mochila', status: 'open', priority: 'normal', created_at: '2026-12-20T15:00:00Z', updated_at: '2026-12-20T15:00:00Z',
};

/** The server is back, and NetInfo says so. The last handler registered is checked first. */
async function reconnect() {
  backend.onPath('/rest/v1/', (req) => {
    if (req.method === 'POST') return json({ ...(req.body as object) }, { status: 201 });
    const opened = posts('support_tickets').map((r) => ({ ...SAVED_TICKET, ...(r.body as object) }));
    return req.path.startsWith('/rest/v1/support_tickets') && opened.length ? json(opened) : emptyRestResponse(req);
  });
  backend.requests.length = 0;
  await act(async () => { setOnlineStatus(true); });
}

function goOffline() {
  backend.onPath('/', () => { throw new TypeError('Network request failed'); });
}

/** Start the app over what a previous run left on the phone. */
async function restartWith(entries: unknown[]) {
  await AsyncStorage.setItem(QUEUE, JSON.stringify(entries));
  await act(async () => { await initOfflineQueue(AsyncStorage); });
}

const failedTicket = {
  id: 'kept-1', action: 'support.createTicket', timestamp: Date.now(), retries: 3, failedAt: Date.now(),
  params: [{ id: 'c7320000-0000-4000-8000-000000000001', user_id: RIDER.id, category: 'other', subject: 'Olvidé un paraguas' }],
};

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  setOnlineStatus(true);
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  await restartWith([]);
});

describe('a rider without internet', () => {
  it('keeps the ticket, says so, and opens it once when the connection is back', async () => {
    await renderScreen(() => <AppProviders><HelpScreen /></AppProviders>);
    await press(getButton(tr('profile.help_create_ticket')));
    await typeInto(getField(tr('profile.help_subject_placeholder')), 'Olvidé un paraguas');
    goOffline();
    await press(getButton(tr('profile.help_submit_ticket')));

    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith({
      type: 'info', text1: 'Ticket guardado', text2: 'Se enviará cuando vuelva la conexión',
    }));
    expect(getPendingCount()).toBe(1);
    // Help stays as it was: a list that cannot be read now does not cover it (seen in the emulator).
    expect(screenText()).toContain(tr('profile.help_faq_title'));
    expect(screenText()).not.toContain('Olvidé un paraguas');

    await reconnect();
    await waitFor(() => expect(getPendingCount()).toBe(0));
    expect(posts('support_tickets')).toHaveLength(1);
    expect(posts('support_tickets')[0]!.body).toMatchObject({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/), user_id: RIDER.id, subject: 'Olvidé un paraguas',
    });
    // Once it goes out, it is in the list without leaving the screen.
    await waitFor(() => expect(screenText()).toContain('Olvidé un paraguas'));
  });

  // Codex, offline-one-queue-v6, B4: Help opened with no connection was only the error, without the form.
  it('can write a ticket when Help was opened without a connection', async () => {
    goOffline();
    await renderScreen(() => <AppProviders><HelpScreen /></AppProviders>);
    await waitFor(() => expect(screenText()).toContain(tr('ui.error_state.no_connection')));
    expect(getButton(tr('retry'))).toBeTruthy();
    expect(screenText()).toContain(tr('profile.help_faq_title'));

    await press(getButton(tr('profile.help_create_ticket')));
    await typeInto(getField(tr('profile.help_subject_placeholder')), 'Olvidé un paraguas');
    await press(getButton(tr('profile.help_submit_ticket')));
    await waitFor(() => expect(getPendingCount()).toBe(1));

    await reconnect();
    await waitFor(() => expect(getPendingCount()).toBe(0));
    expect(posts('support_tickets')).toHaveLength(1);
    await waitFor(() => expect(screenText()).toContain('Olvidé un paraguas'));
    expect(screenText()).not.toContain(tr('ui.error_state.no_connection'));
  });

  it('keeps the tickets it already read when the app comes back without a connection', async () => {
    backend.onPath('/rest/v1/support_tickets', () => json([SAVED_TICKET]));
    const listeners = vi.spyOn(AppState, 'addEventListener');
    await renderScreen(() => <AppProviders><HelpScreen /></AppProviders>);
    await waitFor(() => expect(screenText()).toContain('Mochila'));
    goOffline();
    backend.requests.length = 0;
    await act(async () => { listeners.mock.calls.forEach(([, listener]) => listener('active')); });
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/support_tickets'))).toBe(true));
    expect(screenText()).toContain('Mochila');
    expect(screenText()).toContain(tr('profile.help_faq_title'));
  });

  it('is not connected again only because NetInfo started to check', async () => {
    await renderScreen(() => <AppProviders><></></AppProviders>);
    const report = async (isInternetReachable: boolean | null) => {
      await act(async () => {
        vi.mocked(NetInfo.addEventListener).mock.calls.forEach(([listener]) =>
          listener({ type: 'wifi', isConnected: true, isInternetReachable, details: null } as never));
      });
    };
    await report(false);
    expect(getOnlineStatus()).toBe(false);
    // Each check starts with "not known yet" (NetInfo's internetReachability.ts).
    await report(null);
    expect(getOnlineStatus()).toBe(false);
    await report(true);
    expect(getOnlineStatus()).toBe(true);
  });

  it('keeps the rating given from the ride detail', async () => {
    const onRated = vi.fn();
    await renderScreen(() => (
      <AppProviders>
        <RateDriverCard rideId={RIDE_ID} reviewerId={RIDER.id} driverUserId={DRIVER_ID} onRated={onRated} />
      </AppProviders>
    ));
    await press(document.querySelectorAll<HTMLElement>('[role="radio"]')[4]!);
    goOffline();
    await press(getButton(tr('ride.submit_review', { ns: 'rider' })));

    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith({
      type: 'info', text1: 'Calificación guardada', text2: 'Se enviará cuando vuelva la conexión',
    }));
    expect(onRated).toHaveBeenCalledTimes(1);

    await reconnect();
    await waitFor(() => expect(posts('reviews')).toHaveLength(1));
    expect(posts('reviews')[0]!.body).toMatchObject({ ride_id: RIDE_ID, reviewer_id: RIDER.id, rating: 5 });
  });
});

// With a connection a rating is not changed. Kept on the phone it is not either (Codex, v6: B1, B2, R2, R3).
describe('a rating that waits on the phone', () => {
  const RATE = tr('ride.rate_driver_cta', { ns: 'rider' });
  const ALREADY = 'Ya calificaste este viaje';
  const stars = () => document.querySelectorAll<HTMLElement>('[role="radio"]');
  const ride = {
    id: RIDE_ID, customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555', driver_user_id: DRIVER_ID,
    status: 'completed', ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'cash',
    pickup_address: 'Origen', dropoff_address: 'Destino', estimated_fare_cup: 2240, final_fare_cup: 2240,
    estimated_distance_m: 3200, estimated_duration_s: 900, created_at: '2026-01-06T14:30:00Z', completed_at: '2026-01-06T14:55:00Z',
  };
  const kept = (extra = {}) => ({
    id: 'kept-3', action: 'review.submit', timestamp: Date.now(), retries: 0,
    params: [{ ride_id: RIDE_ID, reviewer_id: RIDER.id, reviewee_id: DRIVER_ID, rating: 5 }], ...extra,
  });
  /** The ride of the detail, and what the server has of its rating. */
  function server(rated = false) {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
    backend.onPath('/rest/v1/rpc/get_finished_ride_driver', () => json([{ driver_user_id: DRIVER_ID, driver_display_name: 'Driver T.' }]));
    backend.onPath('/rest/v1/reviews', (req) => (req.method === 'POST'
      ? json({ ...(req.body as object) }, { status: 201 })
      : restRowsResponse(req, rated || posts('reviews').length ? [{ id: 'r', rating: 5 }] : [])));
  }
  const openDetail = async () => {
    setSearchParams({ id: RIDE_ID });
    await renderScreen(() => <AppProviders><RideDetailScreen /></AppProviders>);
  };

  it('says so in the ride detail, offers no other, and stays rated once it goes out', async () => {
    server();
    setOnlineStatus(false);
    await restartWith([kept()]);
    await openDetail();
    await waitFor(() => expect(screenText()).toContain(ALREADY));
    expect(screenText()).not.toContain(RATE);

    await act(async () => { setOnlineStatus(true); });
    await waitFor(() => expect(posts('reviews')).toHaveLength(1));
    await waitFor(() => expect(screenText()).not.toContain(ALREADY));
    expect(screenText()).not.toContain(RATE);
  });

  it('can be corrected only once it failed for good, and that one takes the place of the notice', async () => {
    server();
    await restartWith([kept({ retries: 3, failedAt: Date.now() })]);
    await openDetail();
    expect(screenText()).toContain('No pudimos enviar tu calificación del viaje');
    await waitFor(() => expect(screenText()).toContain(RATE));
    await press(stars()[1]!);
    await press(getButton(tr('ride.submit_review', { ns: 'rider' })));
    await waitFor(() => expect(posts('reviews')).toHaveLength(1));
    expect(posts('reviews')[0]!.body).toMatchObject({ rating: 2 });
    await waitFor(() => expect(screenText()).not.toContain('No pudimos enviar'));
    expect(screenText()).not.toContain(RATE);
  });

  it('nor there once it goes out with that screen open', async () => {
    server();
    setOnlineStatus(false);
    await restartWith([kept()]);
    useRideStore.getState().setActiveRide(ride as never);
    useRideStore.getState().setRideWithDriver(ride as never);
    await renderScreen(() => <AppProviders><RideCompleteView /></AppProviders>);
    await act(async () => { setOnlineStatus(true); });
    await waitFor(() => expect(posts('reviews')).toHaveLength(1));
    await waitFor(() => expect(getPendingCount()).toBe(0));
    expect(stars()).toHaveLength(0);
    expect(screenText()).toContain(ALREADY);
  });

  it('is not offered again on the end-of-ride screen either', async () => {
    setOnlineStatus(false);
    await restartWith([kept()]);
    useRideStore.getState().setActiveRide(ride as never);
    useRideStore.getState().setRideWithDriver(ride as never);
    await renderScreen(() => <AppProviders><RideCompleteView /></AppProviders>);
    expect(screenText()).toContain(ALREADY);
    expect(stars()).toHaveLength(0);
    expect(getButton(tr('ride.done', { ns: 'rider' }))).toBeTruthy();
  });
});

describe('a ticket the server rejected for good', () => {
  const NOTICE = 'No pudimos enviar tu ticket de soporte';

  it('is told with a connection and nothing pending, and can be sent again', async () => {
    await restartWith([failedTicket]);
    await renderScreen(() => <AppProviders><></></AppProviders>);
    expect(screenText()).toContain(NOTICE);
    // What the person wrote is not repeated on every screen.
    expect(screenText()).not.toContain('Olvidé un paraguas');
    expect(posts('support_tickets')).toHaveLength(0);

    await reconnect();
    await press(getButton(tr('retry')));
    await waitFor(() => expect(screenText()).not.toContain(NOTICE));
    expect(posts('support_tickets')).toHaveLength(1);
  });

  // Codex, offline-one-queue-v6, R4: two of the same kind looked the same.
  it('says when each one was written, so they can be told apart', async () => {
    const at = (iso: string) => Date.parse(iso);
    await restartWith([
      { ...failedTicket, id: 'one', timestamp: at('2026-12-20T15:05:00Z') },
      { ...failedTicket, id: 'two', timestamp: at('2026-12-21T01:30:00Z') },
    ]);
    await renderScreen(() => <AppProviders><></></AppProviders>);
    expect(getByText('Escrito el 20 dic 2026, 11:05')).toBeTruthy();
    expect(getByText('Escrito el 20 dic 2026, 21:30')).toBeTruthy();
  });

  it('leaves the pages their own measure, so no strip the height of the clock opens under it', async () => {
    await restartWith([failedTicket]);
    await renderScreen(() => <AppProviders><Text>Una página</Text></AppProviders>);
    const measured = getByText('Una página').closest('[data-testid="safe-area-provider"]')!;
    expect(measured.contains(getByText(NOTICE))).toBe(false);
  });

  it('is not shown to another account of the same phone', async () => {
    await restartWith([failedTicket]);
    useAuthStore.getState().setUser(OTHER_RIDER as never);
    await renderScreen(() => <AppProviders><></></AppProviders>);
    expect(screenText()).not.toContain(NOTICE);

    await act(async () => { useAuthStore.getState().setUser(RIDER as never); });
    expect(screenText()).toContain(NOTICE);
  });

  it('leaves the phone when the person discards it', async () => {
    await restartWith([failedTicket]);
    await renderScreen(() => <AppProviders><></></AppProviders>);
    await press(getButton(tr('offline_banner.discard')));
    expect(screenText()).not.toContain(NOTICE);
    expect((await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(QUEUE))).toEqual([]);
    expect(posts('support_tickets')).toHaveLength(0);
  });

  it('stays, and says why, when the phone could not discard it', async () => {
    await restartWith([failedTicket]);
    await renderScreen(() => <AppProviders><></></AppProviders>);
    vi.spyOn(AsyncStorage, 'removeItem').mockRejectedValueOnce(new Error('database is locked'));
    await press(getButton(tr('offline_banner.discard')));
    expect(screenText()).toContain(NOTICE);
    expect(screenText()).toContain('No se pudo descartar. Inténtalo de nuevo.');

    await press(getButton(tr('offline_banner.discard')));
    expect(screenText()).not.toContain(NOTICE);
  });
});

// Codex, offline-one-queue-v5, R1: twelve took the whole screen of a phone.
describe('many failures at once', () => {
  const twelve = Array.from({ length: 12 }, (_, i) => ({ ...failedTicket, id: `kept-${i}`, timestamp: i }));
  const box = () => document.querySelector<HTMLElement>('[data-testid="unsent-work"]')!;
  const drawAt = async (height: number) => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height, scale: 2, fontScale: 2 });
    await restartWith(twelve);
    await renderScreen(() => <AppProviders><Text>Una página</Text></AppProviders>);
  };

  it('take at most 40 % of the screen, and the rest scrolls', async () => {
    await drawAt(600);
    const style = getComputedStyle(box());
    expect(style.maxHeight).toBe('240px');
    expect(style.overflowY).toBe('auto');
    expect(style.flexGrow).toBe('0');
    expect(getByText('Una página')).toBeTruthy();
  });

  it('leave every button there, and each one acts on its own ticket', async () => {
    await drawAt(600);
    const discards = () => Array.from(box().querySelectorAll<HTMLElement>('[role="button"]')).filter((b) => b.textContent === tr('offline_banner.discard'));
    expect(discards()).toHaveLength(12);
    await press(discards()[11]!);
    expect(discards()).toHaveLength(11);
    expect((await written()).includes('"kept-11"')).toBe(false);
    expect((await written()).includes('"kept-10"')).toBe(true);
  });

  it('leave room for a whole notice on a phone held sideways', async () => {
    await drawAt(320);
    expect(getComputedStyle(box()).maxHeight).toBe('198px');
  });
});

// The surface of the brand toasts and the arrival banner (TG-103), below the phone's clock.
describe.each(['light', 'dark'] as const)('the look of the notice in %s', (mode) => {
  const initial = themeStore.getState().mode;
  afterEach(() => { setThemeMode(initial); });

  it('is the brand black with the orange bar, and leaves the clock on the paper of the theme', async () => {
    setSafeAreaInsets({ top: 36 });
    setThemeMode(mode);
    const failedReview = {
      ...failedTicket, id: 'kept-2', action: 'review.submit',
      params: [{ ride_id: RIDE_ID, reviewer_id: RIDER.id, reviewee_id: DRIVER_ID, rating: 5 }],
    };
    await restartWith([failedTicket, failedReview]);
    await renderScreen(() => <AppProviders><></></AppProviders>);

    const band = document.querySelector('[aria-live="polite"]')!;
    expect(getComputedStyle(band).paddingTop).toBe('36px');
    expect(sameColour(getComputedStyle(band).backgroundColor, (mode === 'dark' ? cubanDark : cubanLight).bg.paper)).toBe(true);
    const notices = Array.from(band.querySelectorAll('*')).filter((el) => getComputedStyle(el).borderLeftWidth === '4px');
    expect(notices).toHaveLength(2);
    for (const entry of notices) {
      const style = getComputedStyle(entry);
      expect(sameColour(style.backgroundColor, colors.brand.black)).toBe(true);
      expect(sameColour(style.borderLeftColor, colors.brand.orange)).toBe(true);
      expect(style.borderLeftWidth).toBe('4px');
      for (const text of Array.from(entry.querySelectorAll('[dir="auto"]'))) {
        expect(contrast(over(getComputedStyle(text).color, colors.brand.black), colors.brand.black), text.textContent!).toBeGreaterThanOrEqual(4.5);
      }
      for (const button of Array.from(entry.querySelectorAll('[role="button"]'))) {
        expect(parseFloat(getComputedStyle(button).minHeight)).toBeGreaterThanOrEqual(44);
      }
    }
    expect(getByText('No pudimos enviar tu calificación del viaje')).toBeTruthy();
  });
});
