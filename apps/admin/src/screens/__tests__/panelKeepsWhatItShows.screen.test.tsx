// TG-155: a list that is read again keeps what is on screen. The page buttons stay where they are,
// and an edit or a switch does not blank the table. And the two actions of a suggestion fit a phone.
import type { ComponentProps, ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/pois',
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));
vi.mock('@/hooks/useIsSuperAdmin', () => ({ useIsSuperAdmin: () => ({ isSuperAdmin: true, loading: false }) }));

let backend: FakeSupabase;
vi.mock('@/lib/supabase-server', () => ({ createBrowserClient: () => backend.client }));

import PoisPage from '@/app/pois/page';
import SubmissionsPage from '@/app/pois/submissions/page';
import CitiesPage from '@/app/settings/cities/page';
import ServiceTypesPage from '@/app/settings/service-types/page';
import ZonesPage from '@/app/settings/zones/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const at = (key: string, opts: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...opts });
const open = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
/** An answer the test gives when it wants. */
function held() {
  let answer!: (r: Response) => void;
  const response = new Promise<Response>((resolve) => { answer = resolve; });
  return { response, answer };
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '00000000-0000-4000-8000-000000000001' });
});
afterEach(() => vi.restoreAllMocks());

const poi = (id: number) => ({
  id, name: `Lugar ${id}`, tricigo_category: 'restaurant', latitude: 23.1, longitude: -82.3, address: null, municipality: null,
  province: null, phone: null, website: null, hours: null, source: 'osm', is_active: true, admin_locked: false, total_count: 120,
});

describe('a list read again keeps what is on screen (TG-155)', () => {
  it('/pois: the page buttons stay, off, while the next page loads', async () => {
    const next = held();
    let reads = 0;
    backend.onPath('/rest/v1/rpc/', (req: FakeRequest) => {
      if (!/poi/i.test(req.path)) return json(null);
      reads += 1;
      return reads === 1 ? json([poi(1)]) : next.response;
    });
    await open(PoisPage);
    await waitFor(() => expect(button('Siguiente')?.disabled).toBe(false));
    await press(button('Siguiente')!);
    await waitFor(() => expect(reads).toBe(2));
    expect(button('Siguiente')?.disabled).toBe(true);
    expect(button('Anterior')?.disabled).toBe(true);
    next.answer(json([poi(51)]));
    await waitFor(() => expect(button('Siguiente')?.disabled).toBe(false));
    expect(button('Anterior')?.disabled).toBe(false);
  });

  it('/settings/cities: saving an edit reads the list again without blanking the table', async () => {
    const row = {
      id: 'c1', name: 'La Habana', slug: 'la-habana', timezone: 'America/Havana', is_active: true, created_at: '2026-01-01',
      bounds_ne_lat: null, bounds_ne_lng: null, bounds_sw_lat: null, bounds_sw_lng: null,
    };
    const again = held();
    let reads = 0;
    backend.onPath('/rest/v1/cities', (req) => {
      if (req.method !== 'GET') return json([row]);
      reads += 1;
      return reads === 1 ? restRowsResponse(req, [row]) : again.response;
    });
    await open(CitiesPage);
    await waitFor(() => expect(screenText()).toContain('La Habana'));
    await press(getButton(at('common.edit')));
    await press(getButton(at('common.save')));
    await waitFor(() => expect(reads).toBe(2));
    const typed = [...document.querySelectorAll('input')].map((i) => i.value);
    expect([screenText(), ...typed].join(' ')).toContain('La Habana');
    again.answer(json([row]));
    await waitFor(() => expect(getButton(at('common.edit'))).toBeTruthy());
  });

  // These two edit in a window: once it closes, the table says what was saved while it is read again.
  it.each<[string, ComponentType, string, Record<string, unknown>, string]>([
    ['/settings/service-types', ServiceTypesPage, 'service_type_configs', {
      id: 's1', slug: 'triciclo_basico', name_es: 'Triciclo de prueba', name_en: 'Tricycle', base_fare_cup: 100, per_km_rate_cup: 50,
      per_minute_rate_cup: 10, min_fare_cup: 200, max_passengers: 2, is_active: true,
    }, 'name_es'],
    ['/settings/zones', ZonesPage, 'zones', {
      id: 'z1', name: 'Centro de prueba', type: 'operational', is_active: true, created_at: '2026-01-01', updated_at: '2026-01-01',
    }, 'name'],
  ])('%s: saving an edit keeps the table, with the new name, while it is read again', async (_path, Page, table, row, field) => {
    const again = held();
    let reads = 0;
    backend.onPath(`/rest/v1/${table}`, (req) => {
      if (req.method !== 'GET') return json([{ ...row, [field]: 'Nombre nuevo' }]);
      reads += 1;
      return reads === 1 ? restRowsResponse(req, [row]) : again.response;
    });
    await open(Page);
    await waitFor(() => expect(screenText()).toContain(row[field] as string));
    // The table and the phone card both have the button.
    await press(queryAllButtons(`${at('common.edit')} ${row[field] as string}`)[0]!);
    await typeInto(document.querySelector<HTMLInputElement>('[role="dialog"] input')!, 'Nombre nuevo');
    await press(getButton(at('common.save')));
    await waitFor(() => expect(reads).toBe(2));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('tbody')?.textContent).toContain('Nombre nuevo');
    expect(document.querySelector('main [role="status"], .admin-card [role="status"]')).toBeNull();
    again.answer(json([{ ...row, [field]: 'Nombre nuevo' }]));
  });
});

it('/pois/submissions: "Rechazar" and "Aprobar" may wrap, so both fit a phone (TG-155)', async () => {
  backend.onPath('/rest/v1/rpc/list_poi_submissions', () => json([{
    id: 'p1', name: 'Café Ejemplo', notes: null, rejection_reason: null, tricigo_category: 'restaurant',
    lat: 23.13, lng: -82.36, address: 'Calle 23', submitted_by: '11111111-1111-4111-8111-111111111111',
    submitter_role: 'customer', created_at: '2026-12-10T15:00:00Z', status: 'pending', promoted_poi_id: null,
  }]));
  await open(SubmissionsPage);
  // The table and, on a phone, the card: both draw the actions.
  const rejects = await waitFor(() => {
    const found = queryAllButtons(at('poi_submissions.reject'));
    expect(found.length).toBeGreaterThan(0);
    return found;
  });
  for (const reject of rejects) expect(reject.parentElement!.className.split(' ')).toContain('flex-wrap');
});
