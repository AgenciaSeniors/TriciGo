// ============================================================
// What the ride's screen puts over its map (TG-8).
//
// The SOS button floated over the whole screen, 16 points from its corner, and the map did not
// know: it was drawn on top of the pickup, and on top of the text of the cards above the map.
// While the driver's position was missing, a grey panel covered 80 % of the map. The nearby banner
// was sky blue and violet, colours the brand does not have, with white letters at 2.8:1.
//
// The screen runs for real; the map is a box that keeps its props. How the map keeps the ride
// clear of what covers it is in rideMapTrip.screen.test.tsx.
// ============================================================

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { rideService } from '@tricigo/api';
import { MAP_THEME, type GeoPoint, type MapThemeName } from '@tricigo/utils';
import { contrast, over, parseColour } from './colour';
import { layOut } from './mapStandIn';

const driver = vi.hoisted(() => ({ current: null as unknown }));
const map = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));
const pill = vi.hoisted(() => ({ variant: undefined as string | undefined }));

vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: Record<string, unknown>) => {
    map.props = props;
    return createElement('div', { 'data-testid': 'ride-map' });
  },
}));
// The colours of the arrival time are classes, which are not painted here: its variant decides them.
vi.mock('@tricigo/ui/ETABadge', () => ({
  ETABadge: ({ label, variant }: { label: string; variant?: string }) => { pill.variant = variant; return createElement('span', { 'data-testid': 'eta' }, label); },
}));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: driver.current, isCached: false, cachedAt: null, isStale: false }),
  useDriverPosition: () => driver.current,
}));
vi.mock('@/hooks/useRoutePolyline', () => ({ useRoutePolyline: () => ({ coordinates: null, distanceM: null, durationS: null, stops: [] }) }));
vi.mock('@/hooks/useDriverToPickupRoute', () => ({ useLiveDriverRoute: () => null, useDriverToPickupRoute: () => null }));
vi.mock('@/services/mapbox.service', () => ({ getRouteETA: async () => ({ durationMinutes: 2, distanceKm: 0.4 }) }));

import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import { RideActiveView } from '@/components/RideActiveView';

const PICKUP: GeoPoint = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF: GeoPoint = { latitude: 23.1428, longitude: -82.3829 };
const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null };
const RIDE = {
  id: '44444444-4444-4444-8444-444444444444', customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555',
  service_type: 'moto_standard', status: 'driver_en_route', payment_method: 'cash', ride_mode: 'passenger',
  pickup_location: PICKUP, pickup_address: 'El Capitolio', dropoff_location: DROPOFF, dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 1544, estimated_distance_m: 3000, estimated_duration_s: 600, final_fare_cup: null, scheduled_at: null, is_scheduled: false,
  accepted_at: new Date().toISOString(), canceled_at: null, share_token: null, created_at: new Date().toISOString(),
};

async function open(over: Record<string, unknown> = {}, position: GeoPoint | null = { latitude: 23.1335, longitude: -82.36 }) {
  driver.current = position;
  const ride = { ...RIDE, ...over };
  useRideStore.getState().setActiveRide(ride as never);
  useRideStore.getState().setRideWithDriver({ ...ride, driver_name: 'QA Moto', vehicle_type: 'moto' } as never);
  useRideStore.getState().setFlowStep('active');
  await renderScreen(RideActiveView);
}

const theMap = () => document.querySelector<HTMLElement>('[data-testid="ride-map"]')!;
const sos = () => document.querySelector<HTMLElement>(`[aria-label="${tr('ride.sos_activate', { ns: 'rider' })}"]`)!;
const css = (el: Element) => getComputedStyle(el);

beforeEach(async () => {
  map.props = {};
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  vi.spyOn(rideService, 'subscribeToWaypoints').mockImplementation((() => ({ unsubscribe: () => undefined })) as never);
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  themeStore.setState({ resolvedScheme: 'light' });
});

describe('the SOS button', () => {
  it('stands in the corner of the map, and the map knows exactly where', async () => {
    await open();
    const box = theMap().parentElement!;
    expect(sos().parentElement).toBe(box);
    const { position, top, right, width, height } = css(sos());
    expect(position).toBe('absolute');
    expect({ top, right, width, height }).toEqual({ top: '12px', right: '12px', width: '56px', height: '56px' });
    expect(map.props.cornerOverlay).toEqual({ top: 12, right: 12, width: 56, height: 56 });
  });

  it('is not on top of the card that asks about a driver without GPS', async () => {
    await open({ driver_gps_status: 'unavailable' });
    expect(screenText()).toContain(tr('ride.driver_no_gps_title', { ns: 'rider' }));
    // In the map's own box, which comes after the card.
    expect(sos().closest('[data-testid="ride-map"]') ?? sos().parentElement).toBe(theMap().parentElement);
  });

  // On a phone of 640 points with letters at 200 % that card alone is taller than what the map leaves:
  // it pushed the map, SOS with it, under the edge of a screen that does not scroll.
  it('cannot be pushed off the screen by the cards over the map: they scroll in what is left', async () => {
    await open({ driver_gps_status: 'unavailable' });
    const title = Array.from(document.querySelectorAll<HTMLElement>('*'))
      .find((el) => el.children.length === 0 && el.textContent === tr('ride.driver_no_gps_title', { ns: 'rider' }))!;
    let cards = title.parentElement!;
    while (!/auto|scroll/.test(css(cards).overflowY)) cards = cards.parentElement!;
    const box = theMap().parentElement!;
    // Side by side in the column of the screen: the cards give way, the map never does.
    expect(cards.parentElement).toBe(box.parentElement);
    expect(css(cards)).toMatchObject({ flexShrink: '1', flexGrow: '0' });
    expect(css(box).flexShrink).toBe('0');
  });

  it('is over the banners', async () => {
    await open();
    await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull(), 3000);
    const banner = document.querySelector<HTMLElement>('[role="alert"]')!;
    expect(Number(css(sos()).zIndex)).toBeGreaterThan(Number(css(banner).zIndex));
  });
});

describe('the arrival time under the map', () => {
  it.each(['light', 'dark'] as const)('has the colours of the app\'s theme (%s), whatever the phone\'s is', async (theme) => {
    // It asked the phone: with the dark theme chosen in Ajustes on a light phone it was white on white.
    themeStore.setState({ resolvedScheme: theme });
    await open();
    await waitFor(() => expect(pill.variant).toBe(theme), 3000);
  });

  // With letters at 200 % it is as wide as the screen, and under three minutes it beats 5 % wider:
  // twice, once here and once in the badge. Both of its ends were cut.
  it('has a margin for its beat, and beats once', async () => {
    await open();
    await waitFor(() => expect(document.querySelector('[data-testid="eta"]')).not.toBeNull(), 3000);
    const row = document.querySelector<HTMLElement>('[data-testid="eta"]')!.parentElement!;
    expect(css(row).transform).toMatch(/^(none)?$/);
    const [left, right] = [css(row).paddingLeft, css(row).paddingRight].map(Number.parseFloat);
    // 360 points, the narrowest phone of our riders.
    expect((360 - left! - right!) * 1.05).toBeLessThanOrEqual(360);
  });
});

describe('"¡Tu conductor ha llegado!"', () => {
  const title = () => Array.from(document.querySelectorAll<HTMLElement>('*'))
    .find((el) => el.children.length === 0 && el.textContent === tr('ride.driver_here_title', { ns: 'rider' }))!;
  const box = () => title().closest<HTMLElement>('[data-testid="arrival-card"]')!;

  it('is whole: it was drawn inside the panel, which cut all of it but its last line', async () => {
    await open({ status: 'arrived_at_pickup' });
    const card = box().parentElement!;
    expect(css(card)).toMatchObject({ position: 'absolute', bottom: '0px' });
    for (let el = card.parentElement; el; el = el.parentElement) expect(css(el).overflowY).not.toMatch(/auto|scroll|hidden/);
  });

  // The panel under "Mensaje, Llamar, Seguridad" is 236 points on a phone of 640, and the card was 349.
  it('leaves "Mensaje", "Llamar" and "Seguridad" free on a small phone', async () => {
    await open({ status: 'arrived_at_pickup' });
    const panel = document.querySelector('[data-testid="ride-panel"]');
    await layOut(panel, { width: 360, height: 376, x: 0, y: 396 });
    expect(css(box()).paddingTop).toBe('24px');
    await layOut(panel, { width: 360, height: 236, x: 0, y: 332 });
    expect(css(box()).paddingTop).toBe('16px');
    // Everything it said is still there.
    for (const text of [tr('ride.driver_here_title', { ns: 'rider' }), tr('ride.driver_here_subtitle', { ns: 'rider' }), 'QA Moto', tr('ride.tap_to_dismiss', { ns: 'rider' })]) {
      expect(box().textContent).toContain(text);
    }
  });

  // Without the driver's position the panel is short, and with letters at 200 % the SOS over it as well.
  it('is not drawn where even the small one would cover the SOS and "Llamar": the panel says it', async () => {
    await open({ status: 'arrived_at_pickup' });
    await layOut(document.querySelector('[data-testid="ride-panel"]'), { width: 320, height: 170, x: 0, y: 332 });
    expect(document.querySelector('[data-testid="arrival-card"]')).toBeNull();
    expect(document.body.textContent).toContain(tr('ride.driver_arrived', { ns: 'rider' }));
    await layOut(document.querySelector('[data-testid="ride-panel"]'), { width: 320, height: 236, x: 0, y: 332 });
    expect(document.querySelector('[data-testid="arrival-card"]')).not.toBeNull();
  });

  it('every letter of it can be read', async () => {
    await open({ status: 'arrived_at_pickup' });
    const paper = css(box()).backgroundColor;
    const letters = Array.from(box().querySelectorAll<HTMLElement>('*'))
      // The avatar brings its own colours.
      .filter((el) => el.children.length === 0 && el.textContent && el.textContent !== 'QM');
    expect(letters.length).toBeGreaterThanOrEqual(4);
    for (const el of letters) {
      expect({ text: el.textContent, readable: contrast(over(css(el).color, paper), paper) >= 4.5 }).toEqual({ text: el.textContent, readable: true });
    }
  });
});

describe('the rider\'s own dot', () => {
  it.each([
    ['a ride of their own', {}, true],
    ['a ride asked for somebody else', { requester_rides_along: false }, false],
    ['a package they sent', { ride_mode: 'cargo' }, false],
  ])('%s', async (_, over, aboard) => {
    await open({ status: 'in_progress', ...over });
    expect(map.props.riderAboard).toBe(aboard);
  });
});

describe('while the driver\'s position is missing', () => {
  const waiting = () => tr('errors.waiting_driver_location', { ns: 'common' });

  it('says so in a small notice, and the map with the pickup can be seen and touched', async () => {
    await open({ status: 'accepted' }, null);
    const notice = Array.from(theMap().parentElement!.children).find((el) => el.textContent?.includes(waiting())) as HTMLElement;
    expect(notice).toBeTruthy();
    // It does not stretch over the map: its box ends before the SOS button and takes no touch.
    expect(['', 'auto']).toContain(css(notice).bottom);
    expect(css(notice).pointerEvents).toBe('none');
    expect(parseFloat(css(notice).right)).toBeGreaterThanOrEqual(12 + 56 + 8);
  });

  it('does not say it once the ride is at its destination: there is nobody to wait for', async () => {
    await open({ status: 'arrived_at_destination' }, null);
    expect(screenText()).not.toContain(waiting());
    expect(screenText()).not.toContain(tr('ride.loading_map', { ns: 'rider' }));
  });
});

describe.each<MapThemeName>(['light', 'dark'])('the nearby banner in %s', (scheme) => {
  it('is the inverse of the map, and every letter can be read', async () => {
    await act(async () => { themeStore.setState({ resolvedScheme: scheme }); });
    await open();
    await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull(), 3000);
    const banner = document.querySelector<HTMLElement>('[role="alert"]')!.firstElementChild as HTMLElement;
    const paper = css(banner).backgroundColor;
    expect(parseColour(paper)).toEqual(parseColour(MAP_THEME[scheme].pickup.disc));
    const letters = Array.from(banner.querySelectorAll<HTMLElement>('*')).filter((el) => el.children.length === 0 && el.textContent);
    expect(letters.length).toBeGreaterThanOrEqual(3);
    for (const el of letters) {
      expect({ text: el.textContent, readable: contrast(css(el).color, paper) >= 4.5 }).toEqual({ text: el.textContent, readable: true });
    }
    // The map keeps the ride clear of it.
    expect(map.props.bottomOverlay).toBeGreaterThanOrEqual(80);
  });
});
