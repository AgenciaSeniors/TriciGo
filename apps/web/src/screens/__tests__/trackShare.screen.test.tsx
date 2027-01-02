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

import { act, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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
  rideId: '33333333-3333-4333-8333-333333333333',
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => ({ id: navigation.rideId }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// The map is a canvas the test cannot see; every dynamic() import is a stub.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import TrackRidePage from '@/app/track/[id]/page';
import { SHARE_REPEAT_MS } from '@/lib/useShareAction';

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
/**
 * When set, the next read of the ride (getRideWithDriver's `select=*`) is
 * answered with the row as it was at that moment, but only once the test
 * calls the release function: a poll that a slow network holds for seconds.
 */
let holdNextRideRead = false;
let releaseHeldRead: (() => void) | undefined;
/** When set, every read of the ride waits until the test calls its release in `heldReads`. */
let holdAllRideReads = false;
let heldReads: (() => void)[] = [];
/** When set, reads of the ride answer this row while the server already has another (a lagging read). */
let laggingRead: Record<string, unknown> | undefined;
/** When set, the next PATCH of the ride waits for the test (the revoke still on its way). */
let holdNextPatch = false;
let releaseHeldPatch: (() => void) | undefined;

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
  navigation.rideId = RIDE_ID;
  rideRow = activeRide();
  contacts = [];
  revokeRows = () => [{ id: RIDE_ID }];
  holdNextRideRead = false;
  releaseHeldRead = undefined;
  holdNextPatch = false;
  releaseHeldPatch = undefined;
  laggingRead = undefined;
  holdAllRideReads = false;
  heldReads = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/trusted_contacts', (req) => restRowsResponse(req, contacts));
  backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () =>
    json([{ ride_id: RIDE_ID, delivery_otp: OTP, recipient_name: 'Ana Pérez', client_accompanies: false }]),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method === 'PATCH') {
      const body = req.body as Record<string, unknown>;
      // generateShareToken writes only where there is no link (`share_token=is.null`).
      if (req.path.includes('share_token=is.null') && rideRow.share_token != null) return json([]);
      const rows = typeof body.share_token === 'string' ? [{ share_token: body.share_token }] : revokeRows();
      if (rows.length) rideRow = { ...rideRow, ...body };
      if (holdNextPatch) {
        holdNextPatch = false;
        // Written on the server; the answer is still on its way.
        return new Promise<Response>((resolve) => {
          releaseHeldPatch = () => resolve(json(rows));
        });
      }
      return json(rows);
    }
    if (holdNextRideRead && req.path.includes('requester_rides_along')) {
      holdNextRideRead = false;
      const asRead = rideRow;
      return new Promise<Response>((resolve) => {
        releaseHeldRead = () => resolve(restRowsResponse(req, [asRead]));
      });
    }
    if (holdAllRideReads && req.path.includes('requester_rides_along')) {
      const asRead = rideRow;
      return new Promise<Response>((resolve) => {
        heldReads.push(() => resolve(restRowsResponse(req, [asRead])));
      });
    }
    if (laggingRead && req.path.includes('requester_rides_along')) return restRowsResponse(req, [laggingRead]);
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
    await new Promise((resolve) => setTimeout(resolve, SHARE_REPEAT_MS)); // not a double tap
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

  // Browsers send storage events to the other tabs, never to the tab that wrote.
  async function notifyStorage(key: string | null, newValue: string | null) {
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage, key, newValue }));
    });
  }

  it('offers stop sharing for a share in another tab and never treats local removal as a revoke', async () => {
    await openTrack();
    const otherKey = 'tricigo_ride_shared:another-ride';
    localStorage.setItem(otherKey, '1');
    await notifyStorage(otherKey, '1');
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);

    localStorage.setItem(SHARED_KEY, '1');
    await notifyStorage(SHARED_KEY, '1');
    getButton(STOP_SHARING);
    expect(screenText()).toContain(TRIP_SHARED);

    localStorage.removeItem(SHARED_KEY);
    await notifyStorage(SHARED_KEY, null);
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
    expect(screenText()).not.toContain(TRIP_SHARED);
    expect(screenText()).not.toContain(SHARE_REVOKED);
    expect(localStorage.getItem(otherKey)).toBe('1');
    expect(rideRequests('PATCH')).toHaveLength(0);
  });

  it('uses the latest mark across tabs even when a queued event carries an older value', async () => {
    localStorage.setItem(SHARED_KEY, '1');
    await openTrack();
    await waitFor(() => getButton(STOP_SHARING));

    localStorage.clear();
    await notifyStorage(null, null);
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);

    // The other tab shared again and then cleared the mark before either event arrived.
    localStorage.setItem(SHARED_KEY, '1');
    localStorage.removeItem(SHARED_KEY);
    await notifyStorage(SHARED_KEY, '1');
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
    expect(screenText()).not.toContain(SHARE_REVOKED);
    expect(rideRequests('PATCH')).toHaveLength(0);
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

  /** Start a ride read and keep its answer until the test releases it. */
  async function holdARideRead(): Promise<() => void> {
    holdNextRideRead = true;
    // The next 3 s poll, or the read the page makes when the tab comes back.
    document.dispatchEvent(new Event('visibilitychange'));
    return waitFor(() => {
      if (!releaseHeldRead) throw new Error('no ride read in flight yet');
      return releaseHeldRead;
    });
  }

  /** "Compartir viaje", and the link it copied. */
  async function shareTrip(): Promise<string> {
    clipboardSpy.mockClear();
    // The button says "Enlace copiado" for 2 s after a copy.
    await press(await waitFor(() => getButton(/Compartir viaje/)));
    await waitFor(() => expect(clipboardSpy).toHaveBeenCalledTimes(1));
    return clipboardSpy.mock.calls[0]![0];
  }

  /** "Dejar de compartir", and wait until the page read the ride again after it. */
  async function stopSharing(): Promise<void> {
    const before = backend.requests.length;
    await press(await waitFor(() => getButton(STOP_SHARING)));
    await waitFor(() => expect(queryAllButtons(STOP_SHARING)).toHaveLength(0));
    await waitFor(() => {
      const after = backend.requests.slice(before);
      const patch = after.findIndex((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/rides'));
      expect(patch).toBeGreaterThanOrEqual(0);
      expect(after.slice(patch + 1).some((r) => r.method === 'GET' && r.path.startsWith('/rest/v1/rides') && r.path.includes('requester_rides_along'))).toBe(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  it('keeps a revoked link revoked when a read held through two share-and-revoke cycles answers last (R1-01)', async () => {
    contacts = [{ id: 'c1', user_id: RIDER_ID, name: 'Mamá', phone: '+5350000002', auto_share: true, is_emergency: true }];
    await openTrack();
    await waitFor(() => getButton(STOP_SHARING));

    // A poll reads the ride with the first link, and the network holds the answer.
    const release = await holdARideRead();

    // First cycle: stop sharing, share again (a new link), stop sharing again.
    await stopSharing();
    const second = await shareTrip();
    expect(second).not.toBe(TRACK_URL);
    await waitFor(() => getButton(STOP_SHARING));
    await stopSharing();
    expect(rideRow.share_token).toBeNull();

    // The held read finally answers, with the first link.
    release();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
    expect(screenText()).not.toContain(TRIP_SHARED);

    // Sharing again copies a link the server has, not one of the revoked ones.
    const third = await shareTrip();
    expect(third).not.toBe(TRACK_URL);
    expect(third).not.toBe(second);
    expect(third).toBe(`https://tricigo.com/track/share/${rideRow.share_token as string}`);
  });

  it('never shows a link that a read from before "Dejar de compartir" carries, even one this tab never saw (R1-01)', async () => {
    contacts = [{ id: 'c1', user_id: RIDER_ID, name: 'Mamá', phone: '+5350000002', auto_share: true, is_emergency: true }];
    await openTrack();
    await waitFor(() => getButton(STOP_SHARING));

    // Another device replaced the link, and the read that carries it is held.
    const otherDeviceToken = 'dddddddddddddddddddddddd';
    rideRow = activeRide({ share_token: otherDeviceToken });
    const release = await holdARideRead();

    // The rider stops sharing from this tab; the server clears whatever link it had.
    await stopSharing();
    expect(rideRow.share_token).toBeNull();

    release();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
    expect(screenText()).not.toContain(TRIP_SHARED);
    const copied = await shareTrip();
    expect(copied).not.toBe(`https://tricigo.com/track/share/${otherDeviceToken}`);
    expect(copied).toBe(`https://tricigo.com/track/share/${rideRow.share_token as string}`);
  });

  it('keeps every revoked link hidden, not only the last one, when a later read answers with one again (R1-01)', async () => {
    contacts = [{ id: 'c1', user_id: RIDER_ID, name: 'Mamá', phone: '+5350000002', auto_share: true, is_emergency: true }];
    await openTrack();
    await stopSharing();
    const second = await shareTrip();
    await waitFor(() => getButton(STOP_SHARING));
    await stopSharing();

    // A lagging read answers with the first link again (the reviewer's probe);
    // the server has no link.
    laggingRead = activeRide({ share_token: TOKEN });
    expect(rideRow.share_token).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 3500));
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
    expect(screenText()).not.toContain(TRIP_SHARED);
    const third = await shareTrip();
    expect(third).not.toBe(TRACK_URL);
    expect(third).not.toBe(second);
  });

  it('drops a link that a read brought while "Dejar de compartir" was on its way (R1-01)', async () => {
    contacts = [{ id: 'c1', user_id: RIDER_ID, name: 'Mamá', phone: '+5350000002', auto_share: true, is_emergency: true }];
    await openTrack();
    await waitFor(() => getButton(STOP_SHARING));

    // Another device replaced the link; a read carrying it is held.
    const otherDeviceToken = 'dddddddddddddddddddddddd';
    rideRow = activeRide({ share_token: otherDeviceToken });
    const releaseRead = await holdARideRead();

    // The rider stops sharing; the server clears the link, its answer is held.
    holdNextPatch = true;
    await press(getButton(STOP_SHARING));
    const releasePatch = await waitFor(() => {
      if (!releaseHeldPatch) throw new Error('no PATCH in flight yet');
      return releaseHeldPatch;
    });

    // The read answers first, with the other device's link, and the screen takes it.
    releaseRead();
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Then the revoke finishes. Every read from now on is slow, so only the
    // revoke itself can take that link off the screen.
    holdAllRideReads = true;
    releasePatch();
    await waitFor(() => expect(screenText()).toContain(SHARE_REVOKED), 1_500);
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);

    const copied = await shareTrip();
    expect(copied).not.toBe(`https://tricigo.com/track/share/${otherDeviceToken}`);
    expect(copied).toBe(`https://tricigo.com/track/share/${rideRow.share_token as string}`);
    holdAllRideReads = false;
    for (const release of heldReads) release();
  });

  it('asks for the trusted contacts again when the first request fails (R1-02)', async () => {
    let contactRequests = 0;
    backend.onPath('/rest/v1/trusted_contacts', (req) => {
      contactRequests += 1;
      if (contactRequests === 1) return json({ message: 'Service Unavailable' }, { status: 503 });
      return restRowsResponse(req, [
        { id: 'c1', user_id: RIDER_ID, name: 'Mamá', phone: '+5350000002', auto_share: true, is_emergency: true },
      ]);
    });
    await openTrack();

    await waitFor(() => getButton(STOP_SHARING), 10_000);
    expect(contactRequests).toBe(2);
  });

  it('asks again at once when the connection comes back (R1-02)', async () => {
    let contactRequests = 0;
    let offline = true;
    backend.onPath('/rest/v1/trusted_contacts', (req) => {
      contactRequests += 1;
      if (offline) return json({ message: 'Service Unavailable' }, { status: 503 });
      return restRowsResponse(req, [
        { id: 'c1', user_id: RIDER_ID, name: 'Mamá', phone: '+5350000002', auto_share: true, is_emergency: true },
      ]);
    });
    await openTrack();
    await waitFor(() => expect(contactRequests).toBe(1));

    offline = false;
    window.dispatchEvent(new Event('online'));

    await waitFor(() => getButton(STOP_SHARING), 1_500);
    expect(contactRequests).toBe(2);
  });

  it('keeps the link on failure and sends only one revoke when retrying', async () => {
    localStorage.setItem(SHARED_KEY, '1');
    revokeRows = () => [];
    await openTrack();

    await press(await waitFor(() => getButton(STOP_SHARING)));

    await waitFor(() => expect(screenText()).toContain(tr('track.share_revoke_failed', { ns: 'web' })));
    expect(screenText()).not.toContain(SHARE_REVOKED);
    getButton(STOP_SHARING);
    expect(localStorage.getItem(SHARED_KEY)).toBe('1');

    revokeRows = () => [{ id: RIDE_ID }];
    holdNextPatch = true;
    await press(getButton(STOP_SHARING));
    const finishRetry = await waitFor(() => {
      if (!releaseHeldPatch) throw new Error('retry has not reached the server');
      return releaseHeldPatch;
    });
    try {
      const pending = getButton(tr('track.stopping_sharing', { ns: 'web' }));
      await press(pending);
      expect(isDisabled(pending)).toBe(true);
      expect(rideRequests('PATCH')).toHaveLength(2);
      expect(localStorage.getItem(SHARED_KEY)).toBe('1');
      expect(screenText()).not.toContain(SHARE_REVOKED);
    } finally {
      finishRetry();
    }
    await waitFor(() => expect(screenText()).toContain(SHARE_REVOKED));
    expect(screenText()).not.toContain(tr('track.share_revoke_failed', { ns: 'web' }));
    expect(localStorage.getItem(SHARED_KEY)).toBeNull();

    // A tab that still had the old link open writes its mark after this tab revoked.
    localStorage.setItem(SHARED_KEY, '1');
    await notifyStorage(SHARED_KEY, '1');
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
    expect(screenText()).not.toContain(TRIP_SHARED);
  });

  it('revokes an existing guest link without a manual share or trusted contacts', async () => {
    rideRow = activeRide({ requester_rides_along: false });
    await openTrack();
    const button = await waitFor(() => getButton(STOP_SHARING));
    expect(screenText()).not.toContain(tr('track.trip_shared', { ns: 'web' }));
    await press(button);
    const patch = backend.requests.find((req) => req.method === 'PATCH' && req.path.includes('id=eq.' + RIDE_ID));
    expect(patch?.body).toEqual({ share_token: null, share_token_expires_at: null });
    await waitFor(() => expect(screenText()).toContain(SHARE_REVOKED));
    expect(screenText()).not.toContain(tr('track.trip_shared', { ns: 'web' }));
  });

  it('is not offered once the ride is over', async () => {
    localStorage.setItem(SHARED_KEY, '1');
    rideRow = activeRide({ status: 'completed', completed_at: '2026-12-08T15:20:00Z', final_fare_cup: 1250 });
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
  });
});

describe('a share that the browser answers after "Dejar de compartir"', () => {
  let refuse!: () => void;
  let accept!: () => void;
  const COPY_BY_HAND = tr('track.share_link_manual', { ns: 'web' });
  const COPIED = tr('track.share_link_copied', { ns: 'web' });
  const settle = (answer: () => void) => act(async () => { answer(); await new Promise((resolve) => setTimeout(resolve, 50)); });

  beforeEach(() => {
    localStorage.setItem(SHARED_KEY, '1');
    setShare(() => new Promise<void>((resolve, reject) => {
      accept = resolve;
      refuse = () => reject(Object.assign(new Error('not allowed'), { name: 'NotAllowedError' }));
    }));
  });

  /** Shares, stops sharing while the sheet is open, and leaves the sheet's answer to the test. */
  async function shareAndRevoke(button: () => HTMLElement) {
    await openTrack();
    await press(await waitFor(button));
    await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
    await press(await waitFor(() => getButton(STOP_SHARING)));
    await waitFor(() => expect(screenText()).toContain(SHARE_REVOKED));
  }
  function expectNotShared() {
    expect(screenText()).not.toContain(TOKEN);
    expect(screenText()).not.toContain(COPY_BY_HAND);
    expect(screenText()).not.toContain(COPIED);
    expect(queryAllButtons(STOP_SHARING)).toHaveLength(0);
    expect(localStorage.getItem(SHARED_KEY)).toBeNull();
  }

  it('refused: the address of the revoked link does not come back', async () => {
    clipboardSpy.mockImplementation(() => Promise.reject(new Error('denied')));
    await shareAndRevoke(() => getButton(/Compartir viaje/));
    await settle(refuse);
    expectNotShared();
  });

  it('refused by the sheet and then copied: the ride does not count as shared', async () => {
    await shareAndRevoke(() => getButton(/Compartir viaje/));
    await settle(refuse); // goes on to the clipboard, which takes it
    expect(clipboardSpy).toHaveBeenCalledTimes(1);
    expectNotShared();

    await waitFor(() => expect(isDisabled(getButton(/Compartir viaje/))).toBe(false));
  });

  it('the link and the code of a delivery, sent late: the ride does not count as shared', async () => {
    rideRow = activeRide({ ride_mode: 'cargo' });
    await shareAndRevoke(() => getButton(SHARE_LINK_AND_CODE));
    await settle(accept);
    expectNotShared();
  });

  it('the link changed in another tab meanwhile: the old address does not show', async () => {
    clipboardSpy.mockImplementation(() => Promise.reject(new Error('denied')));
    await openTrack();
    await press(await waitFor(() => getButton(/Compartir viaje/)));
    await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
    rideRow = { ...rideRow, share_token: 'ffffffffffffffffffffffff' };
    const reads = rideRequests('GET').length;
    await waitFor(() => expect(rideRequests('GET').length).toBeGreaterThan(reads), 6_000);
    await settle(refuse);
    expect(screenText()).not.toContain(TOKEN);
    expect(screenText()).not.toContain(COPY_BY_HAND);
  });

  /** Another device stops sharing, and a poll of this page brings the ride without its link. */
  async function revokedElsewhere() {
    rideRow = { ...rideRow, share_token: null };
    const reads = rideRequests('GET').length;
    await waitFor(() => expect(rideRequests('GET').length).toBeGreaterThan(reads), 6_000);
    await settle(() => undefined);
  }

  it('revoked from another device meanwhile: the old address does not show', async () => {
    clipboardSpy.mockImplementation(() => Promise.reject(new Error('denied')));
    await openTrack();
    await press(await waitFor(() => getButton(/Compartir viaje/)));
    await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
    await revokedElsewhere();
    await settle(refuse);
    expect(screenText()).not.toContain(TOKEN);
    expect(screenText()).not.toContain(COPY_BY_HAND);
  });

  // What /rides/[id] did not do (cross-review P2): this page reads the ride again on its own and on coming back.
  it('the link and the code of a delivery, revoked from another device: its button leaves', async () => {
    rideRow = activeRide({ ride_mode: 'cargo' });
    await openTrack();
    await waitFor(() => getButton(SHARE_LINK_AND_CODE));
    rideRow = { ...rideRow, share_token: null };
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(queryAllButtons(SHARE_LINK_AND_CODE)).toHaveLength(0));
    expect(shareSpy).not.toHaveBeenCalled();
  });

  it('revoked from another device later: the address on screen leaves', async () => {
    clipboardSpy.mockImplementation(() => Promise.reject(new Error('denied')));
    await openTrack();
    await press(await waitFor(() => getButton(/Compartir viaje/)));
    await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
    await settle(refuse);
    await waitFor(() => expect(screenText()).toContain(TRACK_URL));
    await revokedElsewhere();
    expect(screenText()).not.toContain(TOKEN);
    expect(screenText()).not.toContain(COPY_BY_HAND);
  });

  it('refused with the link still alive: it stays on screen to copy by hand', async () => {
    localStorage.clear();
    clipboardSpy.mockImplementation(() => Promise.reject(new Error('denied')));
    await openTrack();
    await press(await waitFor(() => getButton(/Compartir viaje/)));
    await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
    await settle(refuse);
    await waitFor(() => expect(screenText()).toContain(TRACK_URL));
    getButton(STOP_SHARING);
  });
});

describe('tracked rides from the same account', () => {
  it('uses the new route for cancellation and does not apply the previous route response', async () => {
    const guestId = '44444444-4444-4444-8444-444444444444';
    let releaseOld: (() => void) | undefined;
    const guest = activeRide({
      id: guestId, requester_rides_along: false, status: 'searching', driver_id: null,
      pickup_address: 'Recogida invitada', dropoff_address: 'Destino invitado',
    });
    backend.onPath('/rest/v1/platform_config', (req) =>
      restRowsResponse(req, req.path.includes('key=eq.guest_rides_enabled') ? [{ value: true }] : []),
    );
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('id=eq.' + guestId)) return restRowsResponse(req, [guest]);
      return new Promise<Response>((resolve) => { releaseOld = () => resolve(restRowsResponse(req, [rideRow])); });
    });
    backend.onPath('/rest/v1/rpc/cancel_ride', () => {
      guest.status = 'canceled';
      return json({ success: true, status: 'canceled' });
    });
    function Routes() {
      const [, setPath] = useState(RIDE_ID);
      return <>
        <button onClick={() => { navigation.rideId = guestId; setPath(guestId); }}>Open guest fixture</button>
        <TrackRidePage />
      </>;
    }

    await renderScreen(Routes);
    await waitFor(() => expect(releaseOld).toBeTypeOf('function'));
    await press(getButton('Open guest fixture'));
    await waitFor(() => expect(screenText()).toContain('Destino invitado'));
    releaseOld?.();
    await press(getButton(tr('ride.cancel_ride', { ns: 'rider' })));
    await press(getButton(tr('ride.cancel_search_confirm', { ns: 'rider' })));
    await waitFor(() => expect(backend.requests.find((req) => req.path.startsWith('/rest/v1/rpc/cancel_ride'))?.body)
      .toMatchObject({ p_ride_id: guestId }));
    expect(screenText()).not.toContain('Capitolio, Centro Habana');
  });
});
