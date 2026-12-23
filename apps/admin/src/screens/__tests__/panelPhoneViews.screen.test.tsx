// TG-155: the phone view of /support and /live-map. jsdom has no layout, so
// these read the breakpoint classes that decide what a phone shows.
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { supportService } from '@tricigo/api';
import type { SupportTicket } from '@tricigo/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/support',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));
vi.mock('next/dynamic', () => ({ default: (load: () => Promise<unknown>) => {
  const source = load.toString();
  if (source.includes('MapContainer')) return ({ children }: { children: ReactNode }) => <div data-testid="map">{children}</div>;
  if (source.includes('CircleMarker')) return ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return () => null;
} }));
vi.mock('@/app/live-map/MapZoomWatcher', () => ({ default: () => null }));
vi.mock('@/app/live-map/DriverVehicleMarker', () => ({ default: () => null }));

import SupportPage from '@/app/support/page';
import LiveMap from '@/app/live-map/page';
import Drivers from '@/app/drivers/page';
import Earnings from '@/app/earnings/page';
import { typeInto, getField } from '@tricigo/screen-test/dom';
import { AdminToastProvider } from '@/components/ui/AdminToast';

let backend: FakeSupabase;
const ticket = {
  id: '44444444-4444-4444-8444-444444444444', user_id: '11111111-1111-4111-8111-111111111111', subject: 'No llegó el conductor',
  description: 'Esperé 20 minutos', category: 'ride_issue', priority: 'normal', status: 'open', ride_id: null,
  created_at: '2026-12-10T15:00:00Z', updated_at: '2026-12-10T15:00:00Z', assigned_to: null, requester: null,
} as unknown as SupportTicket;

beforeEach(async () => {
  vi.restoreAllMocks();
  // jsdom draws nothing, so it has no scrollIntoView; the chat calls it on each message.
  Element.prototype.scrollIntoView = () => {};
  backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
});

const Support = () => <AdminToastProvider><SupportPage /></AdminToastProvider>;
const hiddenOnPhone = (el: Element | null) => !!el && el.className.split(/\s+/).includes('hidden');

describe('support on a phone', () => {
  it('shows the tray, then the open ticket alone with a way back', async () => {
    vi.spyOn(supportService, 'getAllTickets').mockResolvedValue([ticket]);
    vi.spyOn(supportService, 'getMessages').mockResolvedValue([]);
    await renderScreen(Support);
    await waitFor(() => expect(screenText()).toContain('No llegó el conductor'));
    const tray = document.querySelector('[data-testid="support-tray"]');
    const detail = document.querySelector('[data-testid="support-detail"]');
    expect(hiddenOnPhone(tray)).toBe(false);
    expect(hiddenOnPhone(detail)).toBe(true);

    await press(getButton(/No llegó el conductor/));
    await waitFor(() => expect(screenText()).toContain('Esperé 20 minutos'));
    expect(hiddenOnPhone(document.querySelector('[data-testid="support-tray"]'))).toBe(true);
    expect(hiddenOnPhone(document.querySelector('[data-testid="support-detail"]'))).toBe(false);

    await press(getButton('Volver a la bandeja'));
    expect(hiddenOnPhone(document.querySelector('[data-testid="support-tray"]'))).toBe(false);
    expect(screenText()).not.toContain('Esperé 20 minutos');
  });
});

describe('live map on a phone', () => {
  it('lists the active rides as cards, not as the wide table', async () => {
    const ride = { id: 'r1', customer_id: 'u', driver_id: null, status: 'searching', pickup_address: 'Calle 23 y L', dropoff_address: 'Hotel Nacional', service_type: 'triciclo_basico', pickup_location: 'POINT(-82 23)', estimated_fare_cup: 1500 };
    backend.onPath('/rest/v1/rides', req => restRowsResponse(req, req.path.includes('status=eq.searching') ? [ride] : []));
    backend.onPath('/rest/v1/rpc/admin_get_online_fleet', () => json([]));
    await renderScreen(LiveMap);
    const cards = await waitFor(() => {
      const el = document.querySelector('[data-testid="live-rides-cards"]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(cards.className).toMatch(/\bmd:hidden\b/);
    expect(cards.textContent).toContain('Calle 23 y L');
    const table = document.querySelector('[data-testid="live-rides-table"]');
    expect(table?.className).toMatch(/\bhidden\b/);
    expect(table?.className).toMatch(/\bmd:table\b/);
  });
});

describe('drivers on a phone', () => {
  const phoneList = () => document.querySelector('[data-testid="drivers-mobile-list"]');

  it('shows the on-break badge on the card', async () => {
    backend.onPath('/rest/v1/panel_driver_profiles', req => restRowsResponse(req, [{
      id: 'd1', user_id: 'u1', full_name: 'Ana Pérez', status: 'approved', is_on_break: true, created_at: '2026-12-01T10:00:00Z',
    }]));
    await renderScreen(() => <AdminToastProvider><Drivers /></AdminToastProvider>);
    await waitFor(() => expect(phoneList()?.textContent).toContain('Ana'));
    expect(phoneList()!.className).toMatch(/\bmd:hidden\b/);
    expect(phoneList()!.textContent).toContain('En descanso');
  });

  it('offers to clear the filters when a filter empties the list', async () => {
    await renderScreen(() => <AdminToastProvider><Drivers /></AdminToastProvider>);
    await waitFor(() => expect(phoneList()?.textContent).toContain('No hay conductores'));
    expect(phoneList()!.querySelector('button')).toBeNull();
    await typeInto(getField(/Buscar/i), 'zzz');
    await waitFor(() => expect(phoneList()?.querySelector('button')?.textContent).toMatch(/Limpiar/));
  });
});

describe('earnings on a phone', () => {
  it('lists the top drivers as cards', async () => {
    backend.onPath('/rest/v1/rpc/', () => json(null));
    vi.spyOn((await import('@tricigo/api')).adminService, 'getTopDrivers').mockResolvedValue([
      { driver_id: 'd1', driver_name: 'Ana Pérez', rides_count: 4, rating: 4.8, revenue: 1200 },
    ] as never);
    await renderScreen(() => <AdminToastProvider><Earnings /></AdminToastProvider>);
    await waitFor(() => expect(document.querySelector('ul.md\\:hidden')?.textContent).toContain('Ana'));
  });
});
