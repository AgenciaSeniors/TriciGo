// ============================================================
// A business of the shipments pilot on /businesses/[id]: the places where a
// driver picks up and who may ask for its shipments (TG-444, 00843). The
// business says both; the panel reads them.
//
// The backend is the fake Supabase over HTTP: the services are the real ones.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Business from '@/app/businesses/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { countResponse, params } from './pagingFixture';

vi.mock('@/components/FleetReview', () => ({ FleetReview: () => null }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'company-a' }), useRouter: () => ({}) }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'qa-reviewer' }) }));

const say = (key: string) => tr(`businesses.pilot_${key}`, { ns: 'admin' });
const missing = (code: string) => json({ code, message: 'missing' }, { status: 404 });
const failed = () => json({ code: 'XX000', message: 'internal' }, { status: 500 });
const PLACE = { id: 'p1', name: 'Sucursal de 23', address: 'Calle 23 e/ L y M, Plaza de la Revolución', lat: 23.14, lng: -82.38, instructions: 'Entrada por el parqueo' };

let backend: FakeSupabase;
let pilot: boolean;
let places: () => Response;
let bookers: () => Response;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  pilot = true;
  places = () => json([PLACE]);
  bookers = () => json([{ user_id: 'u-1' }]);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [{
    id: 'company-a', name: 'Pizzería El Trigal', status: 'approved', is_fleet_owner: false, contact_phone: '+5355550122', created_at: '2026-11-01T12:00:00Z',
    allowed_service_types: [], monthly_budget_trc: 0, current_month_spent: 0, per_ride_cap_trc: 0, commission_percent: null,
  }]));
  backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json([{ available: 0, held: 0 }]));
  backend.onPath('/rest/v1/rpc/is_pilot_business', () => json(pilot));
  backend.onPath('/rest/v1/rpc/get_corporate_employees', () => json([1, 2].map((n) => ({
    id: `e-${n}`, user_id: `u-${n}`, role: 'employee', is_active: true, created_at: '2026-11-20T12:00:00Z', full_name: `Persona ${n}`, phone: null,
  }))));
  backend.onPath('/rest/v1/corporate_employees', (req) => (req.method === 'HEAD' ? countResponse(2) : params(req).has('can_book') ? bookers() : json([])));
  backend.onPath('/rest/v1/business_pickups', () => places());
});

async function open() {
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('Persona 2'));
  await flush();
}
const section = () => [...document.querySelectorAll('h3')].find((h) => h.textContent === say('places_title'))?.parentElement;
/** The last cell of each person. */
const last = () => [...document.querySelectorAll('tbody tr')].filter((tr) => tr.textContent?.includes('Persona')).map((tr) => [...tr.querySelectorAll('td')].at(-1)!.textContent);

describe('a business of the pilot on the panel', () => {
  it('shows its places and who may ask for shipments', async () => {
    await open();
    await waitFor(() => expect(section()?.textContent).toContain(PLACE.address));
    expect(section()!.textContent).toContain(PLACE.name);
    expect(section()!.textContent).toContain(PLACE.instructions);
    await waitFor(() => expect(last()).toEqual([say('yes'), say('no')]));
    expect(backend.requests.filter((req) => req.path.startsWith('/rest/v1/business_pickups')).map((req) => req.method)).toEqual(['GET']);
  });

  it('says that there is none yet', async () => {
    places = () => json([]);
    bookers = () => json([]);
    await open();
    await waitFor(() => expect(section()?.textContent).toContain(say('places_none')));
    expect(last()).toEqual([say('no'), say('no')]);
  });

  it('what could not be read is said and asked again, and is never a no', async () => {
    places = failed;
    bookers = failed;
    await open();
    await waitFor(() => expect(section()?.textContent).toContain(say('places_error')));
    expect(section()!.textContent).not.toContain(say('places_none'));
    expect(last()).toEqual(['-', '-']);
    places = () => json([PLACE]);
    await press(section()!.querySelector('button')!);
    await waitFor(() => expect(section()?.textContent).toContain(PLACE.name));
  });

  it.each([
    ['an ordinary company', () => { pilot = false; places = () => json([]); bookers = () => json([]); }],
    ['a server without them', () => { places = () => missing('PGRST205'); bookers = () => missing('42703'); }],
  ])('nothing of it for %s', async (_case, prepare) => {
    prepare();
    await open();
    expect(section()).toBeUndefined();
    expect(screenText()).not.toContain(say('can_book'));
  });
});
