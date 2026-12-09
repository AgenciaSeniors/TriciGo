// ============================================================
// Sharing an active ride on the web's /track/[id] (TG-18, points 3 and 7),
// as the rider app's RideActiveView does.
//
// - Point 3, deliveries: "Compartir enlace y código" sends the tracking link
//   and the 4-digit code in one message, with the browser's share sheet, or
//   copies that message when there is no sheet. The web used to copy only the
//   code.
// - Point 7: "Viaje compartido · Dejar de compartir" clears the ride's link
//   with rideService.revokeShareToken. It shows only when the rider shared the
//   link or has trusted contacts who get it automatically (QA R2-06): the
//   server creates the link on every accepted ride.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const DRIVER_PROFILE_ID = '22222222-2222-4222-8222-222222222222';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const TRACK_URL = `https://tricigo.com/track/share/${TOKEN}`;
const OTP = '4821';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// The map is a canvas the test cannot see; every dynamic() import is a stub.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import TrackRidePage from '@/app/track/[id]/page';

// A check that never passes fails in waitFor (5 s) before the test does, so a
// failure names what was missing instead of leaving a timed-out wait running
// into the next test.
vi.setConfig({ testTimeout: 20_000 });

const SHARE_LINK_AND_CODE = tr('track.delivery_share_link_and_code', { ns: 'web' });
const STOP_SHARING = tr('track.stop_sharing', { ns: 'web' });
const TRIP_SHARED = tr('track.trip_shared', { ns: 'web' });
const SHARE_REVOKED = tr('track.share_revoked', { ns: 'web' });
const SHARED_KEY = `tricigo_ride_shared:${RIDE_ID}`;

function activeRide(extra: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    customer_id: RIDER_ID,
    driver_id: DRIVER_PROFILE_ID,
    status: 'in_progress',
    service_type: 'moto_standard',
    ride_mode: 'passenger',
    payment_method: 'cash',
    pickup_address: 'Capitolio, Centro Habana',
    dropoff_address: 'Hotel Nacional, Vedado',
    pickup_lat: 23.1352,
    pickup_lng: -82.3597,
    dropoff_lat: 23.1437,
    dropoff_lng: -82.3816,
    estimated_fare_cup: 1250,
    estimated_distance_m: 2600,
    estimated_duration_s: 600,
    created_at: '2026-12-08T15:00:00Z',
    accepted_at: '2026-12-08T15:01:00Z',
    pickup_at: '2026-12-08T15:05:00Z',
    share_token: TOKEN,
    is_scheduled: false,
    scheduled_at: null,
    ...extra,
  };
}

let backend: FakeSupabase;
let rideRow: Record<string, unknown>;
let contacts: Record<string, unknown>[];
/** What PATCH /rides answers: the rows RLS let through. */
let revokeRows: () => unknown[];

type ShareFn = (data: ShareData) => Promise<void>;
let shareSpy: ReturnType<typeof vi.fn<ShareFn>> | undefined;
let clipboardSpy: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

function setShare(fn: ShareFn | undefined): void {
  shareSpy = fn ? vi.fn<ShareFn>(fn) : undefined;
  Object.defineProperty(navigator, 'share', { value: shareSpy, configurable: true, writable: true });
}

function rideRequests(method: string): FakeRequest[] {
  return backend.requests.filter((r) => r.method === method && r.path.startsWith('/rest/v1/rides'));
}

beforeEach(async () => {
  localStorage.clear();
  rideRow = activeRide();
  contacts = [];
  revokeRows = () => [{ id: RIDE_ID }];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/trusted_contacts', (req) => restRowsResponse(req, contacts));
  backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () =>
    json([{ ride_id: RIDE_ID, delivery_otp: OTP, recipient_name: 'Ana Pérez', client_accompanies: false }]),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method === 'PATCH') {
      const rows = revokeRows();
      if (rows.length) rideRow = { ...rideRow, share_token: null, share_token_expires_at: null };
      return json(rows);
    }
    return restRowsResponse(req, [rideRow]);
  });
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });

  clipboardSpy = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: clipboardSpy }, configurable: true, writable: true });
  setShare(undefined);
});

afterEach(() => {
  setShare(undefined);
  localStorage.clear();
});

async function openTrack(): Promise<void> {
  await renderScreen(TrackRidePage);
  await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));
}

describe('web /track/[id]: a delivery shares the link and the code together (point 3)', () => {
  beforeEach(() => {
    rideRow = activeRide({ ride_mode: 'cargo' });
  });

  async function openDelivery(): Promise<HTMLElement> {
    await openTrack();
    return waitFor(() => getButton(SHARE_LINK_AND_CODE));
  }

  it('opens the share sheet with one message carrying the tracking link and the code', async () => {
    setShare(() => Promise.resolve());
    const button = await openDelivery();

    await press(button);

    await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
    const text = shareSpy!.mock.calls[0]![0].text ?? '';
    expect(text).toBe(tr('track.delivery_share_message', { ns: 'web', url: TRACK_URL, otp: OTP }));
    expect(text).toContain(TRACK_URL);
    expect(text).toContain(OTP);
    expect(clipboardSpy).not.toHaveBeenCalled();
  });

  it('copies that message when the browser has no share sheet', async () => {
    const button = await openDelivery();

    await press(button);

    await waitFor(() => expect(clipboardSpy).toHaveBeenCalledTimes(1));
    expect(clipboardSpy.mock.calls[0]![0]).toBe(tr('track.delivery_share_message', { ns: 'web', url: TRACK_URL, otp: OTP }));
    await waitFor(() => getButton(tr('track.delivery_share_copied', { ns: 'web' })));
  });

  it('copies when the browser refuses the sheet, and copies nothing when the rider closes it', async () => {
    setShare(() => Promise.reject(Object.assign(new Error('not allowed'), { name: 'NotAllowedError' })));
    await press(await openDelivery());
    await waitFor(() => expect(clipboardSpy).toHaveBeenCalledTimes(1));

    clipboardSpy.mockClear();
    setShare(() => Promise.reject(Object.assign(new Error('closed'), { name: 'AbortError' })));
    // The button says "copiados" for a moment after a copy.
    await press(getButton(tr('track.delivery_share_copied', { ns: 'web' })));
    await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
    expect(clipboardSpy).not.toHaveBeenCalled();
    getButton(SHARE_LINK_AND_CODE);
  });

  it('says so when it can neither share nor copy', async () => {
    clipboardSpy.mockImplementation(() => Promise.reject(new Error('denied')));
    await press(await openDelivery());

    await waitFor(() => expect(screenText()).toContain(tr('track.delivery_share_failed', { ns: 'web' })));
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
  });

  it('counts as sharing the ride: "Dejar de compartir" shows after it', async () => {
    setShare(() => Promise.resolve());
    const button = await openDelivery();
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);

    await press(button);

    await waitFor(() => getButton(STOP_SHARING));
    expect(localStorage.getItem(SHARED_KEY)).toBe('1');
  });

  it('keeps tapping the code to copy only the code', async () => {
    await openTrack();
    await waitFor(() => expect(screenText()).toContain(OTP));
    await press(getButton(/El conductor lo pedirá al entregar/));
    await waitFor(() => expect(clipboardSpy).toHaveBeenCalledWith(OTP));
  });

  it('has no link and code button once the link is gone', async () => {
    rideRow = activeRide({ ride_mode: 'cargo', share_token: null });
    await openTrack();
    await waitFor(() => expect(screenText()).toContain(OTP));
    expect(queryAllButtons(SHARE_LINK_AND_CODE)).toHaveLength(0);
  });
});

describe('web /track/[id]: stop sharing the ride (point 7)', () => {
  it('says nothing about sharing when the rider shared nothing (the server link alone)', async () => {
    await openTrack();
    await waitFor(() => getButton(/Compartir viaje/));
    expect(screenText()).not.toContain(TRIP_SHARED);
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
  });

  it('offers it once "Compartir viaje" copied the link', async () => {
    await openTrack();
    await press(await waitFor(() => getButton(/Compartir viaje/)));

    await waitFor(() => expect(clipboardSpy).toHaveBeenCalledWith(TRACK_URL));
    await waitFor(() => getButton(STOP_SHARING));
    expect(screenText()).toContain(TRIP_SHARED);
  });

  it('offers it when trusted contacts get the link automatically', async () => {
    contacts = [{ id: 'c1', user_id: RIDER_ID, name: 'Mamá', phone: '+5350000002', auto_share: true, is_emergency: true }];
    await openTrack();
    await waitFor(() => getButton(STOP_SHARING));
  });

  it('clears the link of this rider\'s ride and says the link no longer opens', async () => {
    localStorage.setItem(SHARED_KEY, '1');
    await openTrack();

    await press(await waitFor(() => getButton(STOP_SHARING)));

    await waitFor(() => expect(screenText()).toContain(SHARE_REVOKED));
    const [patch] = rideRequests('PATCH');
    expect(patch).toBeDefined();
    expect(patch!.body).toEqual({ share_token: null, share_token_expires_at: null });
    expect(patch!.path).toContain(`id=eq.${RIDE_ID}`);
    expect(patch!.path).toContain(`customer_id=eq.${RIDER_ID}`);
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
    expect(localStorage.getItem(SHARED_KEY)).toBeNull();
  });

  it('does not bring "Viaje compartido" back when a poll that started earlier still carries the old link', async () => {
    contacts = [{ id: 'c1', user_id: RIDER_ID, name: 'Mamá', phone: '+5350000002', auto_share: true, is_emergency: true }];
    await openTrack();
    await press(await waitFor(() => getButton(STOP_SHARING)));
    await waitFor(() => expect(screenText()).toContain(SHARE_REVOKED));

    // A stale read: the server answers the revoked link again.
    rideRow = activeRide();
    await new Promise((resolve) => setTimeout(resolve, 3500));
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
    expect(screenText()).not.toContain(TRIP_SHARED);
  });

  it('keeps the link and says so when the server did not clear it', async () => {
    localStorage.setItem(SHARED_KEY, '1');
    revokeRows = () => [];
    await openTrack();

    await press(await waitFor(() => getButton(STOP_SHARING)));

    await waitFor(() => expect(screenText()).toContain(tr('track.share_revoke_failed', { ns: 'web' })));
    expect(screenText()).not.toContain(SHARE_REVOKED);
    getButton(STOP_SHARING);
    expect(localStorage.getItem(SHARED_KEY)).toBe('1');
  });

  it('is not offered once the ride is over', async () => {
    localStorage.setItem(SHARED_KEY, '1');
    rideRow = activeRide({ status: 'completed', completed_at: '2026-12-08T15:20:00Z', final_fare_cup: 1250 });
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
  });
});
