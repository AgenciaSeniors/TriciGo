// ============================================================
// The tracking link of a business shipment (TG-446, 00844): the recipient reads
// which shop sends it, never who works there, and an open page stops showing the
// parcel when the shop revokes the link. Any other delivery stays as it was.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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
const polls = () => backend.requests.filter((r) => r.path.endsWith('/get_shared_trip_state')).length;
let backend: FakeSupabase;
/** While true the link opens; false is what the server answers once it is revoked. */
let open: boolean;

function serve(status: string, delivery: boolean, business: () => Response) {
  backend.onPath('/rest/v1/rpc/get_shared_ride_by_token', () => json(open ? [{
    id: '33333333-3333-4333-8333-333333333333', status, service_type: 'moto_standard',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    pickup_address: 'Obispo 55', dropoff_address: 'Línea 12', estimated_duration_s: 600, driver_first_name: 'Raúl',
  }] : []));
  backend.onPath('/rest/v1/rpc/get_shared_trip_state', () => json(open ? [{ status }] : []));
  backend.onPath('/rest/v1/rpc/get_public_delivery_by_token', () => json(open && delivery ? [{
    customer_first_name: null, recipient_first_name: 'Yanet', package_description: 'Una pizza', package_category: null,
    pickup_photo_url: null, delivery_photo_url: null,
  }] : []));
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
    await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')}: ${shown}`));
    expect(screenText()).toContain('Yanet');
  });

  it('says it too once the parcel is delivered', async () => {
    serve('completed', true, shop('La Casa'));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')}: La Casa`));
    expect(screenText()).toContain(web('track.trip_ended_delivery'));
  });

  it('an open page closes when the shop revokes the link', async () => {
    serve('in_progress', true, shop('La Casa'));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain('La Casa'));
    open = false;
    await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')), 8000);
    for (const gone of ['La Casa', 'Obispo 55', 'Línea 12', 'Raúl', 'Yanet']) expect(screenText()).not.toContain(gone);
    expect(map()).toBeNull();
  });
});

describe('/track/share/<token> of a business shipment, on a network that fails', () => {
  const fails = () => json({ code: '57014', message: 'timeout' }, { status: 500 });
  const closesWhenRevoked = async () => {
    await waitFor(() => expect(screenText()).toContain('Obispo 55'));
    await waitFor(() => expect(asked()).toBeGreaterThan(0));
    await waitFor(() => expect(answered).toBe(true), 8000);
    const before = polls();
    await waitFor(() => expect(polls()).toBeGreaterThan(before), 8000);
    expect(screenText()).toContain('Obispo 55');
    open = false;
    await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')), 8000);
    expect(screenText()).not.toContain('Obispo 55');
  };
  let answered: boolean;
  const answer = () => { answered = true; return shop('La Casa')(); };
  beforeEach(() => { answered = false; });

  it('asks again for the shop until it answers, and still closes when the link is revoked', async () => {
    serve('in_progress', true, () => (asked() < 2 ? fails() : answer()));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(`${web('track.sent_by')}: La Casa`), 8000);
    const total = asked();
    await closesWhenRevoked();
    expect(asked()).toBe(total);
  });

  it('closes too when it could not read that it is a delivery', async () => {
    serve('in_progress', true, answer);
    backend.onPath('/rest/v1/rpc/get_public_delivery_by_token', fails);
    await renderScreen(SharedTrackingPage);
    await closesWhenRevoked();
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

  it('an ordinary delivery keeps its page when its link changes at the end', async () => {
    serve('in_progress', true, () => json([]));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(asked()).toBe(1));
    open = false;
    const before = polls();
    await waitFor(() => expect(polls()).toBeGreaterThan(before + 1), 8000);
    expect(screenText()).toContain('Una pizza');
    expect(map()).not.toBeNull();
  });
});
