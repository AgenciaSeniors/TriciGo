// ============================================================
// Whoever shared /track/share/<token> stops sharing it with the page open (TG-10, TG-18).
// From the first answer that says so the link is dead for good: a read that started before (the
// ride, its stops, the package, the position, the photo of the delivery) may answer after it, or
// fail after it, and neither brings the route, the driver, the plate or the map back.
//
// The same page never goes back to an older answer of a live link either: the plate of the driver
// that left, or a step the ride already passed.
// ============================================================

import { act, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { advance, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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
// The map says where the driver's marker is, and which map it is: a new one does not glide from the last point.
const maps = vi.hoisted(() => ({ born: 0 }));
vi.mock('next/dynamic', () => ({
  default: () => ({ driverLat }: { driverLat?: number }) => {
    const [born] = useState(() => ++maps.born);
    return <div data-testid="map" data-driver={driverLat ?? 'none'} data-born={born} />;
  },
}));

import SharedTrackingPage from '@/app/track/share/[token]/page';

vi.setConfig({ testTimeout: 20_000 });

const web = (key: string) => tr(key, { ns: 'web' });
const RPC = '/rest/v1/rpc';
const FULL = `${RPC}/get_shared_ride_by_token`;
const STOPS = `${RPC}/get_ride_waypoints_by_share_token`;
const STATE = `${RPC}/get_shared_trip_state`;
const DELIVERY = `${RPC}/get_public_delivery_by_token`;

const CARLOS = { accepted_at: '2026-12-23T14:00:00+00:00', driver_first_name: 'Carlos', vehicle_plate: 'P111111' };
const BEATRIZ = { accepted_at: '2026-12-23T14:05:00+00:00', driver_first_name: 'Beatriz', vehicle_plate: 'P222222' };

let backend: FakeSupabase;

const ride = (status: string, driver: Record<string, unknown> = CARLOS) => json([{
  id: '44444444-4444-4444-8444-444444444444', status, service_type: 'moto_standard', estimated_duration_s: 1380,
  pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
  pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional', ...driver,
}]);
const state = (status: string, driver: Record<string, unknown> = CARLOS) =>
  json([{ status, accepted_at: driver.accepted_at, driver_lat: 23.14, driver_lng: -82.37 }]);
const down = () => json({ message: 'no' }, { status: 503 });
const never = () => new Promise<Response>(() => {});

function live(status = 'in_progress') {
  backend.onPath(FULL, () => ride(status));
  backend.onPath(STATE, () => state(status));
  backend.onPath(DELIVERY, () => json([{ status, recipient_first_name: 'Ana', package_description: 'Medicinas' }]));
}
function revoked() {
  for (const path of [FULL, STATE, STOPS, DELIVERY]) backend.onPath(path, () => json([]));
}

/** The next request to `path` gets `answer`, which arrives only when the returned function runs. */
function holdNext(path: string, answer: () => Response, then: () => Response | Promise<Response>) {
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => { arrive = resolve; });
  let taken = false;
  backend.onPath(path, async () => {
    if (taken) return then();
    taken = true;
    await arrived;
    return answer();
  });
  return {
    asked: () => waitFor(() => expect(taken).toBe(true)),
    arrive: () => act(async () => { arrive(); await new Promise((resolve) => setTimeout(resolve, 30)); }),
  };
}

/** The page reads the whole ride again when the language is applied. */
const readAgain = () => act(async () => { await i18n.changeLanguage('es'); });
const asked = () => backend.requests.length;

function expectNothingLeft() {
  expect(screenText()).toContain(web('track.invalid_link'));
  expect(screenText()).not.toMatch(/Capitolio|Hotel Nacional|Carlos|Beatriz|P111111|P222222|Ana|Medicinas/);
  expect(document.querySelector('[data-testid="map"]')).toBeNull();
  expect(document.querySelector('img')).toBeNull();
  expect(document.querySelector('a[href^="https://wa.me/"]')).toBeNull();
  expect(queryAllButtons(web('track.share_link'))).toHaveLength(0);
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
}

async function open(status?: string, delivery = true) {
  live(status);
  if (!delivery) backend.onPath(DELIVERY, () => json([]));
  await renderScreen(SharedTrackingPage);
  await waitFor(() => expect(screenText()).toContain('P111111'));
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath(`${RPC}/`, () => json([]));
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => { await i18n.changeLanguage('es'); });
});

describe('an answer from before the link was revoked', () => {
  const HELD: [string, string, () => Response][] = [
    ['the ride', FULL, () => ride('in_progress')],
    ['the ride, which then fails', FULL, down],
    ['its stops', STOPS, () => json([])],
    ['its package', DELIVERY, () => json([{ status: 'in_progress', recipient_first_name: 'Ana', package_description: 'Medicinas' }])],
  ];
  const NEXT: [string, () => Response | Promise<Response>][] = [
    ['still on its way', never],
    ['failing', down],
  ];

  describe.each(HELD)('%s', (_what, path, answer) => {
    it.each(NEXT)('changes nothing, with whatever is asked next %s', async (_how, next) => {
      await open();
      const held = holdNext(path, answer, () => json([]));
      await readAgain();
      await held.asked();

      // The rider touches "Dejar de compartir", and the next poll says so.
      for (const other of [FULL, STATE, STOPS, DELIVERY].filter((p) => p !== path)) backend.onPath(other, () => json([]));
      await advance(3_000);
      await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
      expectNothingLeft();

      for (const other of [FULL, STATE, STOPS, DELIVERY].filter((p) => p !== path)) backend.onPath(other, next);
      await held.arrive();
      expectNothingLeft();
      const before = asked();
      await advance(9_000);
      expectNothingLeft();
      expect(asked()).toBe(before);
    });
  });

  it('is dropped too when it is the first read of the page', async () => {
    live();
    const held = holdNext(FULL, () => ride('in_progress'), () => json([]));
    await renderScreen(SharedTrackingPage);
    await held.asked();
    await readAgain();
    await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
    await held.arrive();
    await advance(3_000);
    expectNothingLeft();
  });
});

describe('the read of the ride says that the link is dead', () => {
  it.each([['still on its way', never], ['failing', down]] as const)('and nothing waits for the package, %s', async (_how, optional) => {
    await open();
    backend.onPath(DELIVERY, optional);
    backend.onPath(STATE, never);
    backend.onPath(FULL, () => json([]));
    await readAgain();
    await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
    expectNothingLeft();
  });

  it('and with the link alive, the ride does not wait for the package either', async () => {
    live();
    const held = holdNext(DELIVERY, () => json([{ status: 'in_progress', recipient_first_name: 'Ana', package_description: 'Medicinas' }]), () => json([]));
    await renderScreen(SharedTrackingPage);
    await held.asked();
    await waitFor(() => expect(screenText()).toContain('P111111'));
    expect(screenText()).not.toContain('Medicinas');
    await held.arrive();
    expect(screenText()).toContain('Medicinas');
  });

  it('a package that could not be read again stays as it was', async () => {
    await open();
    await waitFor(() => expect(screenText()).toContain('Medicinas'));
    backend.onPath(DELIVERY, down);
    await readAgain();
    await advance(3_000);
    expect(screenText()).toContain('Medicinas');
  });
});

describe('the photo of a delivery that ended', () => {
  const PHOTO = 'https://example.com/entrega.jpg';
  const photo = () => document.querySelector('img')?.getAttribute('src');
  async function delivered(state0: () => Response | Promise<Response>) {
    backend.onPath(STATE, state0);
    backend.onPath(DELIVERY, () => json([{ status: 'completed', recipient_first_name: 'Ana', delivery_photo_url: PHOTO }]));
    await advance(3_000);
    await waitFor(() => expect(photo()).toBe(PHOTO));
  }

  it('goes away when a poll from before the end says that the link is dead', async () => {
    await open();
    const held = holdNext(STATE, () => json([]), () => state('completed'));
    await advance(3_000);
    await held.asked();
    backend.onPath(DELIVERY, () => json([{ status: 'completed', recipient_first_name: 'Ana', delivery_photo_url: PHOTO }]));
    await advance(3_000);
    await waitFor(() => expect(photo()).toBe(PHOTO));
    await held.arrive();
    expectNothingLeft();
  });

  it('goes away when the link is revoked, or expires, with the photo on screen', async () => {
    await open();
    await delivered(() => state('completed'));
    backend.onPath(STATE, () => json([]));
    await advance(15_000);
    await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
    expectNothingLeft();
    const before = asked();
    await advance(60_000);
    expect(asked()).toBe(before);
  });

  it('stays while the server does not answer', async () => {
    await open();
    await delivered(() => state('completed'));
    backend.onPath(STATE, down);
    await advance(30_000);
    expect(photo()).toBe(PHOTO);
  });

  it('a ride that ended without a photo is not asked for any more', async () => {
    await open('in_progress', false);
    backend.onPath(STATE, () => state('completed'));
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain(web('track.trip_ended')));
    await advance(3_000);
    const before = asked();
    await advance(60_000);
    expect(asked()).toBe(before);
  });
});

describe('the marker of the driver', () => {
  const marker = () => document.querySelector('[data-testid="map"]')?.getAttribute('data-driver');
  const without = (driver: Record<string, unknown>) => json([{ status: 'accepted', accepted_at: driver.accepted_at, driver_lat: null, driver_lng: null }]);

  it('leaves with the driver, when the one who takes the ride has no position yet', async () => {
    await open('accepted');
    await waitFor(() => expect(marker()).toBe('23.14'));
    backend.onPath(FULL, () => ride('accepted', BEATRIZ));
    backend.onPath(STATE, () => without(BEATRIZ));
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain('P222222'));
    expect(marker()).toBe('none');
    backend.onPath(STATE, () => state('accepted', BEATRIZ));
    await advance(3_000);
    await waitFor(() => expect(marker()).toBe('23.14'));
  });

  it('leaves too when it is the read of the ride that brings the new driver', async () => {
    await open('accepted');
    await waitFor(() => expect(marker()).toBe('23.14'));
    backend.onPath(STATE, down);
    backend.onPath(FULL, () => ride('accepted', BEATRIZ));
    await readAgain();
    await waitFor(() => expect(screenText()).toContain('P222222'));
    expect(marker()).toBe('none');
  });

  it('of another driver starts on a new map, not from the point of the one before', async () => {
    const born = () => document.querySelector('[data-testid="map"]')?.getAttribute('data-born');
    const at = (lat: number, driver: Record<string, unknown>) => json([{ status: 'accepted', accepted_at: driver.accepted_at, driver_lat: lat, driver_lng: -82.37 }]);
    await open('accepted');
    await waitFor(() => expect(marker()).toBe('23.14'));
    const first = born();
    backend.onPath(STATE, () => at(23.15, CARLOS));
    await advance(3_000);
    await waitFor(() => expect(marker()).toBe('23.15'));
    expect(born()).toBe(first);
    backend.onPath(FULL, () => ride('accepted', BEATRIZ));
    backend.onPath(STATE, () => at(23.2, BEATRIZ));
    await advance(3_000);
    await waitFor(() => expect(marker()).toBe('23.2'));
    expect(born()).not.toBe(first);
  });

  it('stays through a poll without a position of the same driver', async () => {
    await open('accepted');
    await waitFor(() => expect(marker()).toBe('23.14'));
    backend.onPath(STATE, () => without(CARLOS));
    await advance(3_000);
    expect(marker()).toBe('23.14');
  });
});

describe('the poll that says that the link is dead is enough', () => {
  it.each([['fails', down], ['does not arrive', never]] as const)('when the read of the ride %s', async (_how, full) => {
    await open();
    backend.onPath(STATE, () => json([]));
    backend.onPath(FULL, full);
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
    expectNothingLeft();
    const before = asked();
    await advance(9_000);
    expect(asked()).toBe(before);
  });
});

it('a failure of the server is not a revoked link: the ride stays, and the page says that it is old', async () => {
  await open();
  backend.onPath(STATE, () => json({ code: '42703', message: 'column rle.speed does not exist' }, { status: 400 }));
  await advance(3_000);
  await advance(3_000);
  await waitFor(() => expect(screenText()).toContain(web('track.live_stale')));
  expect(screenText()).toContain('P111111');
  live();
  await advance(3_000);
  await waitFor(() => expect(screenText()).toContain(web('track.live_updates')));
});

it('the photo of a delivery that keeps failing is not asked for any more once the link is dead', async () => {
  await open('in_progress');
  backend.onPath(STATE, () => state('completed'));
  backend.onPath(DELIVERY, down);
  await advance(3_000);
  await waitFor(() => expect(screenText()).toContain(web('track.trip_ended')));
  backend.onPath(FULL, () => json([]));
  await readAgain();
  await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
  const before = asked();
  await advance(9_000);
  expectNothingLeft();
  expect(asked()).toBe(before);
});

it('the photo of a delivery that was on its way does not show once the link is dead', async () => {
  await open('in_progress');
  let photo!: () => void;
  const taken = new Promise<void>((resolve) => { photo = resolve; });
  let photoAsked = false;
  backend.onPath(STATE, () => state('completed'));
  backend.onPath(DELIVERY, async () => {
    photoAsked = true;
    await taken;
    return json([{ status: 'completed', recipient_first_name: 'Ana', delivery_photo_url: 'https://example.com/foto.jpg' }]);
  });
  await advance(3_000);
  await waitFor(() => expect(screenText()).toContain(web('track.trip_ended')));
  await waitFor(() => expect(photoAsked).toBe(true));

  revoked();
  await readAgain();
  await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
  const before = asked();
  await act(async () => { photo(); await new Promise((resolve) => setTimeout(resolve, 30)); });
  await advance(9_000);
  expectNothingLeft();
  expect(asked()).toBe(before);
});

describe('an old answer of a link that still works', () => {
  it('does not bring back the plate of the driver that left', async () => {
    await open('accepted');
    const held = holdNext(FULL, () => ride('accepted', CARLOS), () => ride('accepted', BEATRIZ));
    await readAgain();
    await held.asked();
    backend.onPath(STATE, () => state('accepted', BEATRIZ));
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain('P222222'));

    backend.onPath(STATE, down);
    await held.arrive();
    expect(screenText()).toContain('P222222');
    expect(screenText()).not.toMatch(/P111111|Carlos/);
  });

  it('does not bring it back either while the new driver is being read', async () => {
    await open('accepted');
    const held = holdNext(FULL, () => ride('accepted', CARLOS), never);
    await readAgain();
    await held.asked();
    backend.onPath(STATE, () => state('accepted', BEATRIZ));
    await advance(3_000);
    await waitFor(() => expect(screenText()).not.toContain('P111111'));
    await held.arrive();
    expect(screenText()).not.toMatch(/P111111|Carlos/);
    expect(screenText()).toContain('Capitolio');
  });

  it('the older of two full reads does not take the photo of the pickup away', async () => {
    const photo = 'https://example.com/recogida.jpg';
    const pack = (url: string | null) => json([{ status: 'in_progress', recipient_first_name: 'Ana', pickup_photo_url: url }]);
    await open();
    const held = holdNext(DELIVERY, () => pack(null), () => pack(photo));
    await readAgain();
    await held.asked();
    await readAgain();
    await waitFor(() => expect(document.querySelector('img')?.getAttribute('src')).toBe(photo));
    await held.arrive();
    expect(document.querySelector('img')?.getAttribute('src')).toBe(photo);
  });

  const step = () => document.querySelector('.track-status-title')?.textContent;

  it('a full read does not take the ride a step back', async () => {
    await open('accepted', false);
    const held = holdNext(FULL, () => ride('accepted'), () => ride('in_progress'));
    await readAgain();
    await held.asked();
    backend.onPath(STATE, () => state('in_progress'));
    await advance(3_000);
    await waitFor(() => expect(step()).toBe(web('track.step_in_progress')));
    backend.onPath(STATE, down);
    await held.arrive();
    expect(step()).toBe(web('track.step_in_progress'));
    expect(screenText()).toContain('P111111');
  });

  it('a poll does not either', async () => {
    await open('accepted', false);
    const held = holdNext(STATE, () => state('accepted'), () => state('in_progress'));
    await advance(3_000);
    await held.asked();
    await advance(3_000);
    await waitFor(() => expect(step()).toBe(web('track.step_in_progress')));
    backend.onPath(STATE, down);
    await held.arrive();
    expect(step()).toBe(web('track.step_in_progress'));
  });

  it('a read that takes longer than the poll still says who is coming', async () => {
    await open('accepted', false);
    const held = holdNext(FULL, () => ride('accepted', BEATRIZ), () => ride('accepted', BEATRIZ));
    backend.onPath(STATE, () => state('driver_en_route', BEATRIZ));
    await advance(3_000);
    await held.asked();
    await advance(6_000); // two more polls answer before it
    await held.arrive();
    expect(screenText()).toContain('P222222');
    expect(step()).toBe(web('track.step_en_route_pickup'));
  });
});
