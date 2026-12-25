// ============================================================
// Profile → Seguridad → "Compartir ahora" on the web records that the rider
// shared the active ride, as the app's Profile → Safety does (TG-18, point 7).
// With that mark the ride screen (/track/[id]) offers "Dejar de compartir";
// without it a rider who shared from here saw no way to stop sharing.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const SHARED_KEY = `tricigo_ride_shared:${RIDE_ID}`;

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/profile/safety',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import SafetyPage from '@/app/profile/safety/page';

vi.setConfig({ testTimeout: 20_000 });

type ShareFn = (data: ShareData) => Promise<void>;

function setNavigator(share: ShareFn | undefined, writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true, writable: true });
}

let backend: FakeSupabase;
let row: Record<string, unknown>;

beforeEach(async () => {
  localStorage.clear();
  row = {};
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) =>
    restRowsResponse(req, [{
      id: RIDE_ID,
      customer_id: RIDER_ID,
      status: 'in_progress',
      share_token: TOKEN,
      pickup_lat: 23.1352,
      pickup_lng: -82.3597,
      dropoff_lat: 23.1437,
      dropoff_lng: -82.3816,
      created_at: '2026-12-08T15:00:00Z',
      ...row,
    }]),
  );
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

afterEach(() => {
  setNavigator(undefined, () => Promise.resolve());
  localStorage.clear();
});

describe('web Profile → Seguridad, "Compartir ahora"', () => {
  it('marks the ride as shared by the rider after the share sheet', async () => {
    const share = vi.fn<ShareFn>(() => Promise.resolve());
    setNavigator(share, () => Promise.resolve());
    await renderScreen(SafetyPage);

    await press(await waitFor(() => getButton('Compartir ahora')));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(localStorage.getItem(SHARED_KEY)).toBe('1'));
  });

  it('marks it after copying the link when there is no share sheet', async () => {
    const writeText = vi.fn((_text: string) => Promise.resolve());
    setNavigator(undefined, writeText);
    await renderScreen(SafetyPage);

    await press(await waitFor(() => getButton('Compartir ahora')));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`https://tricigo.com/track/share/${TOKEN}`));
    await waitFor(() => expect(localStorage.getItem(SHARED_KEY)).toBe('1'));
  });

  it('does not mark it when the rider closes the share sheet', async () => {
    const share = vi.fn<ShareFn>(() => Promise.reject(Object.assign(new Error('closed'), { name: 'AbortError' })));
    setNavigator(share, () => Promise.resolve());
    await renderScreen(SafetyPage);

    await press(await waitFor(() => getButton('Compartir ahora')));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(localStorage.getItem(SHARED_KEY)).toBeNull();
  });
});

describe('the browser refuses to share and to copy', () => {
  it('leaves the link on screen to copy by hand, and counts it as shared', async () => {
    setNavigator(() => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })), () => Promise.reject(new Error('no')));
    await renderScreen(SafetyPage);
    await press(await waitFor(() => getButton('Compartir ahora')));
    await waitFor(() => expect(screenText()).toContain(tr('track.share_link_manual', { ns: 'web', url: `https://tricigo.com/track/share/${TOKEN}` })));
  });
});

// TG-10: it said "Sigue mi viaje" about a ride of someone else.
describe('what the message says', () => {
  const url = `https://tricigo.com/track/share/${TOKEN}`;
  it.each([
    ['whoever travels', {}, null, () => tr('web.share_trip_message', { url })],
    ['a ride for someone else', { requester_rides_along: false }, 'Ana P.', () => tr('track.share_message_guest', { ns: 'web', name: 'Ana P.', url })],
    ['a ride for someone else, without the name yet', { requester_rides_along: false }, null, () => tr('track.share_message_ride', { ns: 'web', url })],
    ['a package', { ride_mode: 'cargo' }, null, () => tr('track.share_message_delivery', { ns: 'web', url })],
  ])('%s', async (_who, extra, name, text) => {
    row = extra;
    let asked = false;
    backend.onPath('/rest/v1/rpc/get_ride_guest_details', (req) => { asked = true; return restRowsResponse(req, name ? [{ passenger_display_name: name, requester_phone: null }] : []); });
    const share = vi.fn<ShareFn>(() => Promise.resolve());
    setNavigator(share, () => Promise.resolve());
    await renderScreen(SafetyPage);
    const button = await waitFor(() => getButton('Compartir ahora'));
    if ('requester_rides_along' in extra) await waitFor(() => expect(asked).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await press(button);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0]![0].text).toBe(text());
  });
});

describe('with a ride for oneself and one for somebody else', () => {
  const OWN = { id: '33333333-3333-4333-8333-333333333331', share_token: 'a'.repeat(24), requester_rides_along: true, dropoff_address: 'Calle Obispo #1' };
  const GUEST = { id: '33333333-3333-4333-8333-333333333332', share_token: 'b'.repeat(24), requester_rides_along: false, dropoff_address: 'Calle Reina #2' };
  const row = (ride: typeof OWN) => ({
    customer_id: RIDER_ID, status: 'in_progress', pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    pickup_address: 'Calle 23 #100', created_at: '2026-12-08T15:00:00Z', ...ride,
  });

  it('when the chosen one ends, the page names the one that is shared now and forgets the copy of before', async () => {
    let live = [GUEST, OWN];
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rides', (req) => {
      const one = [OWN, GUEST].filter(({ id }) => req.path.includes(`id=eq.${id}`));
      return restRowsResponse(req, (one.length ? one : live).map(row));
    });
    await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
    const writeText = vi.fn((_text: string) => Promise.resolve());
    setNavigator(undefined, writeText);
    await renderScreen(SafetyPage);

    const select = await waitFor(() => {
      const el = document.getElementById('share-ride');
      if (!(el instanceof HTMLSelectElement)) throw new Error('no choice yet');
      return el;
    });
    expect([...select.options].map((option) => option.textContent)).toEqual(['Viaje para mí · Calle Obispo #1', 'Viaje para otra persona · Calle Reina #2']);
    await act(async () => {
      select.value = GUEST.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await press(getButton('Compartir ahora'));
    await waitFor(() => expect(screenText()).toContain('Enlace copiado'));
    expect(writeText).toHaveBeenLastCalledWith(`https://tricigo.com/track/share/${GUEST.share_token}`);

    live = [OWN];
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(document.getElementById('share-ride')).toBeNull());
    expect(screenText()).toContain('Viaje para mí · Calle Obispo #1');
    expect(screenText()).not.toContain('Enlace copiado');
  });
});
