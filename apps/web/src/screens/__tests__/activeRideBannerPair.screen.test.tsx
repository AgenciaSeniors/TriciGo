// TG-10: the account holder may be tracking someone else while riding too.
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { ActiveRideBanner } from '@/components/ActiveRideBanner';
import { activeRideChanged } from '@/lib/activeRideSignal';

const rider = { id: '11111111-1111-4111-8111-111111111111' };
const own = {
  id: '22222222-2222-4222-8222-222222222222', customer_id: rider.id,
  requester_rides_along: true, status: 'in_progress', dropoff_address: 'Parque Central',
};
const guest = {
  id: '33333333-3333-4333-8333-333333333333', customer_id: rider.id,
  requester_rides_along: false, status: 'arrived_at_pickup', dropoff_address: 'Teatro Nacional',
};
let pathname: string;
let backend: FakeSupabase;

vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: rider }) }));
vi.mock('@/hooks/useRiderLocationSharing', () => ({ useRiderLocationSharing: () => undefined }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('next/link', () => ({
  default: ({ href, className, children }: { href: string; className: string; children: ReactNode }) =>
    <a href={href} className={className}>{children}</a>,
}));

beforeEach(async () => {
  pathname = '/book';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [guest, own]));
  await backend.signIn(rider);
});

afterEach(() => { vi.restoreAllMocks(); });

function checkBanner(ride: typeof guest, status: string) {
  const title = ride.requester_rides_along ? 'own_ride' : 'guest_ride';
  const banner = document.querySelector('a[href="/track/' + ride.id + '"]')?.closest('[role="status"]');
  expect(banner?.querySelector('.active-ride-banner__title')?.textContent).toBe(i18n.t('web:guest_ride.' + title));
  const detail = banner?.querySelector('.active-ride-banner__detail')?.textContent;
  expect(detail).toContain(ride.dropoff_address);
  expect(detail).toContain(status);
}

it.each([
  ['es', 'El conductor llegó al punto de recogida', 'En camino al destino'],
  ['en', 'The driver is at the pickup point', 'On the way to the destination'],
  ['pt', 'O motorista chegou ao ponto de embarque', 'A caminho do destino'],
])('pairs each link with its passenger, destination and neutral status in %s', async (language, pickup, underway) => {
  await i18n.changeLanguage(language);
  await renderScreen(ActiveRideBanner);
  await waitFor(() => expect(document.querySelectorAll('a')).toHaveLength(2));
  checkBanner(own, underway);
  checkBanner(guest, pickup);
  const titles = [...document.querySelectorAll('.active-ride-banner__title')].map((title) => title.textContent);
  expect(new Set(titles).size).toBe(2);
});

it.each([
  ['es', 'El conductor va en camino', 'Llegando al destino'],
  ['en', 'The driver is on the way', 'Arriving at the destination'],
  ['pt', 'O motorista está a caminho', 'Chegando ao destino'],
])('distinguishes the driver heading to pickup from arrival at the destination in %s', async (language, pickup, arrival) => {
  await i18n.changeLanguage(language);
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
    { ...own, status: 'arrived_at_destination' }, { ...guest, status: 'driver_en_route' },
  ]));
  await renderScreen(ActiveRideBanner);
  await waitFor(() => expect(document.querySelectorAll('a')).toHaveLength(2));
  checkBanner(guest, pickup);
  checkBanner(own, arrival);
});

it.each(['/chat/', '/track/'])('keeps only the personal link on the guest %s page', async (path) => {
  pathname = path + guest.id;
  await renderScreen(ActiveRideBanner);
  await waitFor(() => expect(document.querySelectorAll('a')).toHaveLength(1));
  checkBanner(own, 'En camino al destino');
});

it('refreshes the guest status on return and drops the finished ride on reconnect', async () => {
  await renderScreen(ActiveRideBanner);
  await waitFor(() => expect(document.querySelectorAll('a')).toHaveLength(2));
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const reads = backend.requests.length;
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(backend.requests).toHaveLength(reads);

  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [own, { ...guest, status: 'in_progress' }]));
  visibility.mockReturnValue('visible');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(() => checkBanner(guest, 'En camino al destino'));
  checkBanner(own, 'En camino al destino');

  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...guest, status: 'arrived_at_destination' }]));
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(document.querySelectorAll('a')).toHaveLength(1));
  checkBanner(guest, 'Llegando al destino');
});

it('goes as soon as the page says that the ride is over, and not at the next look', async () => {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [own]));
  await renderScreen(ActiveRideBanner);
  await waitFor(() => expect(document.querySelectorAll('a')).toHaveLength(1));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
  await act(async () => { activeRideChanged(); });
  await waitFor(() => expect(document.querySelectorAll('a')).toHaveLength(0), 3_000);
});
