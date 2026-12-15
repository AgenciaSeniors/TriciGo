import { act, useState, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { flush, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import Ride from '@/app/rides/[id]/page';
import { RideRecordMap } from '@/components/panel/RideRecordMap';
import { AdminToastProvider } from '@/components/ui/AdminToast';
const panel = vi.hoisted(() => ({ role: 'admin', id: 'ride-1' }));
const canvas = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: panel.id }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/components/panel/RideRecordMapCanvas', () => ({ default: (props: unknown) => { canvas.props = props; return <div data-testid="ride-map" />; } }));
const ride = { id: 'ride-1', customer_id: 'u', driver_id: 'd', status: 'completed', service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
  pickup_address: 'Test Start', dropoff_address: 'Test End', created_at: '2026-12-01T10:00:00Z', estimated_fare_cup: 100, final_fare_cup: 100,
  pickup_location: 'POINT(-82 23)', dropoff_location: { type: 'Point', coordinates: [-81, 22] }, arrived_at_destination_at: '2026-12-01T10:30:00Z', completed_at: '2026-12-01T10:35:00Z' };
const offer = { driver_profile_id: 'offered-driver', driver_name: 'Test Offered Driver', status: 'pending', offered_at: '2026-12-01T10:02:00Z', expires_at: '2026-12-01T10:03:00Z', responded_at: null };
let backend: FakeSupabase;
function rows(table: string, ...items: object[]) { backend.onPath('/rest/v1/' + table, req => restRowsResponse(req, items)); }
const requests = (part: string) => backend.requests.filter(req => req.path.includes(part));
const fail = () => json({ message: 'Denied', code: '42501' }, { status: 403 });
async function show() { return renderScreen(() => <AdminToastProvider><Ride /></AdminToastProvider>); }
beforeEach(async () => {
  panel.role = 'admin'; panel.id = 'ride-1'; canvas.props = null;
  backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse); backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
  rows('rides', ride); rows('panel_rides', ride); rows('users', { full_name: 'Test Rider' }); rows('driver_profiles', { user_id: 'du' }); rows('panel_driver_profiles', { id: 'd', full_name: 'Test Driver' });
  rows('ride_location_events', { id: 'gps', driver_id: 'd', location: 'POINT(-81.5 22.5)', recorded_at: '2026-12-01T10:15:00Z' });
  backend.onPath('/rest/v1/rpc/admin_ride_assist_context', () => json({ offers: [offer] }));
});
it.each(['admin', 'super_admin', 'operator', 'marketing'])('opens a closed %s ride without any mutation and honors evidence permissions', async role => {
  panel.role = role; await show();
  await waitFor(() => expect(screenText()).toContain('Test Start'));
  await waitFor(() => expect(screenText()).toContain('Ofertas enviadas'));
  expect([...document.querySelectorAll('h2')].filter(h => h.textContent === 'Cronología')).toHaveLength(1);
  expect(screenText()).toContain('Horas guardadas del viaje'); expect(screenText()).toContain('En destino');
  if (role === 'marketing') {
    expect(requests('/rides?')).toHaveLength(0); expect(requests('/driver_profiles?')).toHaveLength(0); expect(requests('/ride_location_events?')).toHaveLength(0); expect(requests('/admin_ride_assist_context')).toHaveLength(0);
    expect(document.querySelector('[data-testid="ride-map"]')).toBeNull();
  } else {
    await waitFor(() => expect(document.querySelector('a[href="/drivers/offered-driver"]')?.textContent).toContain('Test Offered Driver'));
    expect(screenText()).toContain('Pendiente'); // Stored state stays pending even after its stored expiry.
    if (role === 'operator') expect(requests('/ride_location_events?')).toHaveLength(0);
    else {
      await waitFor(() => expect(canvas.props).toMatchObject({ endpoints: { pickup: { latitude: 23, longitude: -82 }, dropoff: { latitude: 22, longitude: -81 } }, segments: [[{ latitude: 22.5, longitude: -81.5 }]] }));
      const req = requests('/ride_location_events?')[0]!;
      const query = new URL(req.path, 'https://test.invalid').searchParams;
      expect(query.get('ride_id')).toBe('eq.ride-1'); expect(query.get('driver_id')).toBe('eq.d');
    }
  }
  expect(backend.requests.filter(req => req.method !== 'GET' && req.method !== 'HEAD').map(req => req.path.split('?')[0])).toEqual(role === 'marketing' ? [] : ['/rest/v1/rpc/admin_ride_assist_context']);
});
it('keeps repeated transitions and deduplicates the created item', async () => {
  rows('ride_transitions', { id: 't1', to_status: 'searching', created_at: ride.created_at }, { id: 't2', to_status: 'accepted', created_at: '2026-12-01T10:01:00Z' }, { id: 't3', to_status: 'searching', created_at: '2026-12-01T10:02:00Z' });
  await show(); await waitFor(() => expect(document.querySelectorAll('ol li')).toHaveLength(3));
  expect(screenText().match(/Solicitud creada/g)).toHaveLength(1); expect(screenText()).not.toContain('Horas guardadas');
});
it.each(['admin', 'marketing'])('isolates failed transitions in a %s ride and does not claim stored-times fallback', async role => {
  panel.role = role; backend.onPath('/rest/v1/ride_transitions', fail); await show();
  await waitFor(() => expect(screenText()).toContain('Cronología')); expect(screenText()).toContain('No disponible'); expect(screenText()).toContain('Test Start'); expect(screenText()).not.toContain('Horas guardadas');
});
it.each([null, {}, { offers: null }, { offers: [{}] }])('handles malformed assist context %j locally', async response => {
  backend.onPath('/rest/v1/rpc/admin_ride_assist_context', () => json(response)); await show();
  await waitFor(() => expect(screenText()).toContain('No disponible')); expect(screenText()).toContain('Test Start');
  expect(document.querySelector('a[href="/drivers/offered-driver"]')).toBeNull();
});
it.each(['ride_location_events', 'rpc/admin_ride_assist_context'])('isolates failed %s with available endpoints', async table => {
  backend.onPath('/rest/v1/' + table, fail); await show();
  await waitFor(() => expect(screenText()).toContain('No disponible')); await waitFor(() => expect(document.querySelector('[data-testid="ride-map"]')).not.toBeNull());
  expect(screenText()).toContain('Test Start');
});
it('shows successful empty GPS and offers distinctly', async () => {
  rows('ride_location_events'); backend.onPath('/rest/v1/rpc/admin_ride_assist_context', () => json({ offers: [] })); await show();
  await waitFor(() => expect(screenText()).toContain('Sin rastro GPS')); expect(screenText()).toContain('Sin ofertas enviadas');
});
it('ignores the previous driver track after reassignment', async () => {
  let resolve!: (value: Response) => void;
  backend.onPath('/rest/v1/ride_location_events', req => req.path.includes('driver_id=eq.old') ? new Promise<Response>(r => { resolve = r; }) : json([]));
  let change!: (value: string) => void;
  function Harness() { const [driverId, set] = useState('old'); change = set; return <RideRecordMap rideId="r" driverId={driverId} endpoints={{ pickup: { latitude: 23, longitude: -82 }, dropoff: null }} />; }
  await renderScreen(Harness); await waitFor(() => expect(resolve).toBeTypeOf('function'));
  await act(async () => change('new')); await flush();
  await waitFor(() => expect(screenText()).toContain('Sin rastro GPS'));
  await act(async () => resolve(json([{ location: 'POINT(-80 20)' }]))); await flush();
  expect(canvas.props).toMatchObject({ segments: [] });
});
it('uses offered_at as last sent on older servers without last_sent_at', async () => {
  await show(); await waitFor(() => expect(document.querySelector('a[href="/drivers/offered-driver"]')).not.toBeNull());
  const section = [...document.querySelectorAll('section')].find(s => s.querySelector('h2')?.textContent === 'Ofertas enviadas')!;
  const sent = [...section.querySelectorAll('dl div')].slice(0, 2).map(div => div.querySelector('dd')?.textContent);
  expect(sent[0]).toBeTruthy(); expect(sent[1]).toBe(sent[0]);
});
it('adds the request-created event when transitions begin later', async () => {
  rows('ride_transitions', { id: 't', to_status: 'accepted', created_at: '2026-12-01T10:01:00Z' });
  await show(); await waitFor(() => expect(document.querySelectorAll('ol li')).toHaveLength(2));
  expect(document.querySelector('ol li')?.textContent).toContain('Solicitud creada');
});
it.each(['admin', 'marketing'])('isolates a failed pricing read for %s', async role => {
  panel.role = role; backend.onPath('/rest/v1/ride_pricing_snapshots', fail); await show();
  await waitFor(() => expect(screenText()).toContain('Desglose de tarifa')); expect(screenText()).toContain('Test Start'); expect(screenText()).toContain('No disponible');
});
