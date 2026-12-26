// ============================================================
// The tracking link of a business shipment (TG-446, 00844): the recipient reads
// which shop sends it, never who works there. Any other delivery stays as it was.
// That an open page closes when a link dies: trackShareRevoked.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ token: 'ab'.repeat(12) }),
  usePathname: () => '/track/share/x',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="map" /> }));

import SharedTrackingPage from '@/app/track/share/[token]/page';

const web = (key: string) => tr(key, { ns: 'web' });
const map = () => document.querySelector('[data-testid="map"]');
const asked = () => backend.requests.filter((r) => r.path.endsWith('/get_delivery_business_by_token')).length;
const packages = () => backend.requests.filter((r) => r.path.endsWith('/get_public_delivery_by_token')).length;
const polls = () => backend.requests.filter((r) => r.path.endsWith('/get_shared_trip_state')).length;
let backend: FakeSupabase;
/** While true the link opens; false is what the server answers once it is revoked. */
let open: boolean;
/** What the server says of the ride. */
let status: string;

const PARCEL = {
  customer_first_name: null, recipient_first_name: 'Yanet', package_description: 'Una pizza', package_category: null,
  pickup_photo_url: null, delivery_photo_url: null,
};
const timeout = () => json({ code: '57014', message: 'timeout' }, { status: 500 });

function serve(first: string, delivery: boolean, business: () => Response) {
  status = first;
  backend.onPath('/rest/v1/rpc/get_shared_ride_by_token', () => json(open ? [{
    id: '33333333-3333-4333-8333-333333333333', status, service_type: 'moto_standard',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    pickup_address: 'Obispo 55', dropoff_address: 'Línea 12', estimated_duration_s: 600, driver_first_name: 'Raúl',
  }] : []));
  backend.onPath('/rest/v1/rpc/get_shared_trip_state', () => json(open ? [{ status }] : []));
  backend.onPath('/rest/v1/rpc/get_public_delivery_by_token', () => json(open && delivery ? [PARCEL] : []));
  backend.onPath('/rest/v1/rpc/get_delivery_business_by_token', business);
}
const shop = (name: string | null) => () => json(open ? [{ business_name: name }] : []);

beforeEach(() => {
  open = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
});

describe('/track/share/<token> of a business shipment', () => {
  it.each([
    ['the name of the shop', "Pizzería O'Reilly", "Pizzería O'Reilly"],
    ['that a business sends it, when it has no name yet', null, web('track.sent_by_business')],
  ])('says %s', async (_what, name, shown) => {
    serve('in_progress', true, shop(name));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')}${shown}`));
    expect(screenText()).toContain('Yanet');
  });

  it('says it too once the parcel is delivered', async () => {
    serve('completed', true, shop('La Casa'));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')} La Casa`));
    expect(screenText()).toContain(web('track.trip_ended_delivery'));
  });

  it('asks again until the server answers, and then no more', async () => {
    serve('in_progress', true, () => (asked() < 2 ? timeout() : shop('La Casa')()));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')}La Casa`), 8000);
    const before = polls();
    await waitFor(() => expect(polls()).toBeGreaterThan(before), 8000);
    expect(asked()).toBe(2);
  });

  it('asks again for the package while it fails, and then names the shop', async () => {
    serve('in_progress', true, shop('La Casa'));
    let reads = 0;
    backend.onPath('/rest/v1/rpc/get_public_delivery_by_token', () => (++reads < 3 ? timeout() : json([PARCEL])));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')}La Casa`), 9000);
    const before = polls();
    await waitFor(() => expect(polls()).toBeGreaterThan(before), 8000);
    expect(reads).toBe(3);
  });

  it('reads the name again when the person comes back to the page: corrected, and taken out', async () => {
    let name: string | null = 'La Caza';
    serve('in_progress', true, () => shop(name)());
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('La Caza'));
    name = 'La Casa';
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')}La Casa`));
    name = null;
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')}${web('track.sent_by_business')}`));
    expect(screenText()).not.toContain('La Casa');
  });

  it('and when the delivery moves on, also after a read that fails, which leaves the name there', async () => {
    let name = 'La Caza';
    let down = false;
    serve('in_progress', true, () => (down ? timeout() : shop(name)()));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('La Caza'));
    name = 'La Casa';
    down = true;
    const before = asked();
    status = 'arrived_at_destination';
    await waitFor(() => expect(asked()).toBeGreaterThan(before), 8000);
    expect(screenText()).toContain('La Caza');
    down = false;
    await waitFor(() => expect(screenText()).toContain('La Casa'), 8000);
  });

  it('asks no more for the package once it was read at the end, whatever failed before', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      serve('in_progress', true, shop('La Casa'));
      // Only one read ever answers: the first with the end on screen, which is the one of the end.
      let answers = 1;
      backend.onPath('/rest/v1/rpc/get_public_delivery_by_token', () => (
        screenText().includes(web('track.trip_ended')) && answers-- > 0 ? json([PARCEL]) : timeout()));
      await renderScreen(SharedTrackingPage);
      await waitFor(() => expect(screenText()).toContain('Raúl'));
      await advance(3_000);
      status = 'completed';
      await advance(3_000);
      await waitFor(() => expect(screenText()).toContain('La Casa'));
      const total = packages();
      for (let i = 0; i < 10; i += 1) await advance(3_000);
      expect(packages()).toBe(total);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets the shop of a finished delivery without a photo when the link is revoked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      serve('completed', true, shop('La Casa'));
      await renderScreen(SharedTrackingPage);
      await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')} La Casa`));
      open = false;
      await advance(15_000);
      await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
      expect(screenText()).not.toContain('La Casa');
    } finally {
      vi.useRealTimers();
    }
  });

  it('an open page forgets the shop too when the link is revoked', async () => {
    serve('in_progress', true, shop('La Casa'));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('La Casa'));
    open = false;
    await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')), 8000);
    for (const gone of ['La Casa', 'Obispo 55', 'Línea 12', 'Raúl', 'Yanet']) expect(screenText()).not.toContain(gone);
    expect(map()).toBeNull();
  });
});

describe('/track/share/<token> of anything else', () => {
  it.each([
    ['an ordinary delivery', () => json([])],
    ['a server without 00844', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 })],
  ])('%s says nothing about a business', async (_what, answer) => {
    serve('in_progress', true, answer);
    await renderScreen(SharedTrackingPage);
    await waitFor(() => { expect(asked()).toBe(1); expect(screenText()).toContain('Una pizza'); });
    expect(screenText()).not.toContain(web('track.sent_by'));
  });

  it('a passenger ride does not even ask', async () => {
    serve('in_progress', false, shop('La Casa'));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => { expect(screenText()).toContain('Raúl'); expect(polls()).toBeGreaterThan(0); });
    expect(asked()).toBe(0);
  });
});
