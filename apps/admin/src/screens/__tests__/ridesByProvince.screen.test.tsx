// TG-33 (00880): the team sees rides and reports by province, through the real pages, services and table.
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getField, getSelect, inAct, press, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { i18n } from '@tricigo/i18n';
import { tr } from '@tricigo/screen-test/i18n';
import ReportsPage from '@/app/reports/page';
import RidesPage from '@/app/rides/page';
import { at, deferred, params, serve } from './pagingFixture';

vi.setConfig({ testTimeout: 60_000 });
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/' }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
const panel = vi.hoisted(() => ({ role: 'operator', loading: false }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => panel }));
const csv = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], columns: [] as { key: string; label: string }[] }));
vi.mock('@/lib/exportCsv', () => ({ exportToCsv: (rows: Record<string, unknown>[], columns: { key: string; label: string }[]) => {
  csv.rows = rows; csv.columns = columns;
} }));

let backend: FakeSupabase;
beforeEach(() => {
  panel.role = 'operator';
  csv.rows = []; csv.columns = [];
  window.history.replaceState(null, '', '/');
  backend = installFakeSupabase();
  backend.onPath('/functions/v1/health-check', () => json({ ok: true }));
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
});
afterEach(async () => { await i18n.changeLanguage('es'); });

const tableRows = (root: ParentNode = document) => [...root.querySelectorAll('tbody tr')]
  .map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent!.trim()));

describe('the rides list', () => {
  const ride = (id: string, pickup_province: string | undefined) => ({
    id: id + '-0000-4000-8000-000000000000', pickup_address: 'Calle ' + id, dropoff_address: 'Destino', status: 'completed',
    service_type: 'moto_standard', ride_mode: 'passenger', payment_method: 'cash', estimated_fare_cup: 1000, final_fare_cup: 1000,
    created_at: at, customer_id: 'c', driver_id: null, customer_is_test: false, driver_is_test: false, pickup_province,
  });
  const rides = [ride('0000000a', 'CU-03'), ride('0000000b', 'CU-04'), ride('0000000c', 'unknown')];
  const provinces = () => tableRows().map(cells => cells[1]);

  it.each(['admin', 'marketing', 'operator'])('says the province of each pickup, also when it has none (%s)', async (role) => {
    panel.role = role;
    serve(backend, 'panel_rides', rides);
    await renderScreen(RidesPage);
    await waitFor(() => expect(provinces()).toEqual(['La Habana', 'Matanzas', 'Sin provincia']));
    expect(document.querySelectorAll('thead th')[1]!.textContent).toBe('Provincia');
  });

  it('filters rows and count by one province, puts it in the CSV, and clears it', async () => {
    const api = serve(backend, 'panel_rides', rides);
    await renderScreen(RidesPage);
    await waitFor(() => expect(provinces()).toHaveLength(3));
    const select = () => getSelect('Filtrar por provincia de recogida');
    expect([...select().options].map(o => o.textContent)).toEqual(expect.arrayContaining(['Todas las provincias', 'Matanzas', 'Isla de la Juventud', 'Sin provincia']));
    expect(select().options).toHaveLength(18);
    await selectOption(select(), 'CU-04');
    await waitFor(() => expect(provinces()).toEqual(['Matanzas']));
    expect(api.lastPage().get('pickup_province')).toBe('eq.CU-04');
    expect(params(api.heads().at(-1)!).get('pickup_province')).toBe('eq.CU-04');
    await press(getButton(tr('admin:rides.export_csv')));
    expect(csv.columns.find(c => c.key === 'province')!.label).toBe('Provincia de recogida');
    expect(csv.rows.map(r => r.province)).toEqual(['Matanzas']);
    await selectOption(select(), 'unknown');
    await waitFor(() => expect(provinces()).toEqual(['Sin provincia']));
    // A province with no rides says so, and the same button as the other filters clears it.
    await selectOption(select(), 'CU-99');
    await waitFor(() => expect(screenText()).toContain('Sin viajes que coincidan'));
    await press(getButton('Limpiar filtros'));
    await waitFor(() => expect(provinces()).toHaveLength(3));
    expect(select().value).toBe('');
  });

  it('keeps the province in a text search', async () => {
    serve(backend, 'panel_rides', rides);
    const search = serve(backend, 'panel_ride_search', rides);
    await renderScreen(RidesPage);
    await selectOption(getSelect('Filtrar por provincia de recogida'), 'CU-04');
    await typeInto(getField(tr('admin:rides.search_address_placeholder')), 'Calle');
    await waitFor(() => expect(search.heads().length).toBeGreaterThan(0));
    expect(search.lastPage().get('pickup_province')).toBe('eq.CU-04');
    expect(params(search.heads().at(-1)!).get('pickup_province')).toBe('eq.CU-04');
    await waitFor(() => expect(provinces()).toEqual(['Matanzas']));
  });

  it('a filter that fails is an error to retry, never an empty province', async () => {
    let broken = true;
    serve(backend, 'panel_rides', rides, req => broken && params(req).has('pickup_province')
      ? json({ code: '42703', message: 'column panel_rides.pickup_province does not exist' }, { status: 400 }) : undefined);
    await renderScreen(RidesPage);
    await selectOption(getSelect('Filtrar por provincia de recogida'), 'CU-04');
    await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    expect(screenText()).not.toContain('Sin viajes que coincidan');
    broken = false;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(provinces()).toEqual(['Matanzas']));
  });

  it('before 00880 the list is the same, with a dash in the province', async () => {
    serve(backend, 'panel_rides', [ride('0000000a', undefined)]);
    await renderScreen(RidesPage);
    await waitFor(() => expect(provinces()).toEqual(['—']));
  });
});

describe('the report by province', () => {
  const RPC = '/rest/v1/rpc/admin_rides_by_province';
  const answer = {
    rides: [
      { province: 'CU-03', requested: 1240, completed: 600, without_driver: 300 },
      { province: 'CU-04', requested: 12, completed: 5, without_driver: 6 },
      { province: 'unknown', requested: 2, completed: 0, without_driver: 1 },
    ],
    drivers: [{ province: 'la_habana', active: 427 }, { province: 'matanzas', active: 4 }, { province: 'holguin', active: 2 }],
  };
  const section = () => document.querySelector<HTMLElement>('[data-testid="rides-by-province"]')!;
  const report = () => tableRows(section());
  const retry = () => [...section().querySelectorAll('button')].find(b => b.textContent!.includes('Reintentar'))!;

  it.each(['admin', 'marketing', 'operator'])('shows requests, completed, without a driver and active drivers of each province (%s)', async (role) => {
    panel.role = role;
    backend.onPath(RPC, () => json(answer));
    await renderScreen(ReportsPage);
    await waitFor(() => expect(report()).toEqual([
      ['La Habana', expect.stringMatching(/^1.?240$/), '600', '300', '427'],
      ['Matanzas', '12', '5', '6', '4'],
      ['Holguín', '0', '0', '0', '2'],
      ['Sin provincia', '2', '0', '1', '0'],
    ]));
    expect([...section().querySelectorAll('thead th')].map(th => th.textContent))
      .toEqual(['Provincia', 'Pedidos', 'Completados', 'Cancelados sin conductor', 'Conductores activos']);
  });

  it('follows the period of the page and ignores the late answer of the one before', async () => {
    const slow = deferred();
    backend.onPath(RPC, req => (Date.parse((req.body as { p_to: string }).p_to) - Date.parse((req.body as { p_from: string }).p_from) > 20 * 86_400_000
      ? slow.promise : json({ rides: [{ province: 'CU-04', requested: 3, completed: 1, without_driver: 2 }], drivers: [] })));
    await renderScreen(ReportsPage);
    // While it waits there is no number on the table, and no «nobody asked».
    expect(report().flat().join('')).not.toMatch(/\d/);
    expect(section().textContent).not.toContain('Sin pedidos ni conductores');
    await selectOption(getSelect('Elige el período'), '7');
    await waitFor(() => expect(report()[0]).toEqual(['Matanzas', '3', '1', '2', '0']));
    slow.release(json(answer));
    await flush();
    expect(report()[0]).toEqual(['Matanzas', '3', '1', '2', '0']);
  });

  it('shows a dash, and not a zero, when the drivers of the period are not known', async () => {
    backend.onPath(RPC, () => json({ ...answer, drivers: null }));
    await renderScreen(ReportsPage);
    await waitFor(() => expect(report().map(cells => cells[4])).toEqual(['—', '—', '—']));
    expect(report()[1]).toEqual(['Matanzas', '12', '5', '6', '—']);
  });

  it('says that nobody asked for a ride nor connected', async () => {
    backend.onPath(RPC, () => json({ rides: [], drivers: [] }));
    await renderScreen(ReportsPage);
    await waitFor(() => expect(section().textContent).toContain('Sin pedidos ni conductores'));
    expect(report()).toEqual([]);
  });

  it.each([
    ['the base fails', () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 })],
    ['the answer is not the expected one', () => json({ rides: [{ province: 'CU-04' }], drivers: [] })],
  ])('says it could not be read when %s, without numbers, and reads it again', async (_what, fail) => {
    let broken = true;
    backend.onPath(RPC, () => (broken ? fail() : json(answer)));
    await renderScreen(ReportsPage);
    await waitFor(() => expect(retry()).toBeDefined());
    expect(report()).toEqual([]);
    expect(section().textContent).not.toContain('Sin pedidos ni conductores');
    expect(section().textContent).not.toContain('canceling statement');
    broken = false;
    await press(retry());
    await waitFor(() => expect(report()).toHaveLength(4));
  });

  describe('coming back to the tab', () => {
    const one = { rides: [{ province: 'CU-04', requested: 1, completed: 0, without_driver: 0 }], drivers: [] };
    const two = { rides: [{ province: 'CU-04', requested: 2, completed: 1, without_driver: 0 }], drivers: [] };
    const reads = () => backend.requests.filter(r => r.path.startsWith(RPC)).length;
    const visibility = (state: DocumentVisibilityState) => vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    const requested = () => report()[0]?.[1];
    afterEach(() => { vi.restoreAllMocks(); });

    it.each(['focus', 'visibilitychange'])('reads the same period again on %s, with the numbers on screen meanwhile', async (event) => {
      let next: Response | Promise<Response> = json(one);
      backend.onPath(RPC, () => next);
      await renderScreen(ReportsPage);
      await waitFor(() => expect(requested()).toBe('1'));
      const slow = deferred();
      next = slow.promise;
      await inAct(() => { (event === 'focus' ? window : document).dispatchEvent(new Event(event)); });
      await waitFor(() => expect(reads()).toBe(2));
      expect(report()).toEqual([['Matanzas', '1', '0', '0', '0'], ['Sin provincia', '0', '0', '0', '0']]);
      slow.release(json(two));
      await waitFor(() => expect(requested()).toBe('2'));
    });

    it('reads once when both events come together, and not at all when the tab is hidden', async () => {
      backend.onPath(RPC, () => json(one));
      await renderScreen(ReportsPage);
      await waitFor(() => expect(requested()).toBe('1'));
      const state = visibility('hidden');
      await inAct(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await flush();
      expect(reads()).toBe(1);
      state.mockReturnValue('visible');
      await inAct(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
      await flush();
      expect(reads()).toBe(2);
      // The next return reads again.
      await inAct(() => { window.dispatchEvent(new Event('focus')); });
      await waitFor(() => expect(reads()).toBe(3));
    });

    it('keeps the table when that read fails, and the next return brings the new numbers', async () => {
      let answers = () => json(one);
      backend.onPath(RPC, () => answers());
      await renderScreen(ReportsPage);
      await waitFor(() => expect(requested()).toBe('1'));
      answers = () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
      await inAct(() => { window.dispatchEvent(new Event('focus')); });
      await waitFor(() => expect(reads()).toBe(2));
      await flush();
      expect(requested()).toBe('1');
      expect(retry()).toBeUndefined();
      answers = () => json(two);
      await inAct(() => { window.dispatchEvent(new Event('focus')); });
      await waitFor(() => expect(requested()).toBe('2'));
    });

    it('ignores the answer of that read when the period changed meanwhile', async () => {
      const slow = deferred();
      let next: Response | Promise<Response> = json(one);
      backend.onPath(RPC, () => next);
      await renderScreen(ReportsPage);
      await waitFor(() => expect(requested()).toBe('1'));
      next = slow.promise;
      await inAct(() => { window.dispatchEvent(new Event('focus')); });
      await waitFor(() => expect(reads()).toBe(2));
      next = json(two);
      await selectOption(getSelect('Elige el período'), '7');
      await waitFor(() => expect(requested()).toBe('2'));
      slow.release(json(answer));
      await flush();
      expect(requested()).toBe('2');
    });
  });

  it('before 00880 says that it is not available, without an error', async () => {
    backend.onPath(RPC, () => json({ code: 'PGRST202', message: 'Could not find the function public.admin_rides_by_province' }, { status: 404 }));
    await renderScreen(ReportsPage);
    await waitFor(() => expect(section().querySelector('[role="status"]')!.textContent).toBe('No disponible'));
    expect(section().querySelector('table')).toBeNull();
  });

  it.each([['en', 'Rides by province', 'No province'], ['pt', 'Viagens por província', 'Sem província']])('is in %s too', async (language, title, none) => {
    await i18n.changeLanguage(language);
    backend.onPath(RPC, () => json(answer));
    await renderScreen(ReportsPage);
    await waitFor(() => expect(report().at(-1)![0]).toBe(none));
    expect(section().querySelector('h2')!.textContent).toBe(title);
    expect(section().textContent).not.toMatch(/reports\./);
  });
});
