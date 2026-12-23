import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { formatAdminDate } from '@/lib/formatDate';
import { flush, getButton, getSelect, press, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import Fraud from '@/app/fraud/page';
import Pois from '@/app/pois/page';
import Submissions from '@/app/pois/submissions/page';
import { FraudAlertDetails } from '@/components/panel/FraudAlertDetails';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { deferred } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'admin' }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
let backend: FakeSupabase;
beforeEach(async () => {
  panel.role = 'admin'; backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse); backend.onPath('/rest/v1/rpc/', () => json([]));
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
});
it.each([null, 3, 'broken'])('tolerates invalid detail %j', async details => {
  await renderScreen(() => <FraudAlertDetails details={details} />); expect(screenText()).toBe('No disponible');
});
it('shows known zero fields and unknown nested evidence through a bounded escaped disclosure', async () => {
  await renderScreen(() => <FraudAlertDetails details={{ total_rides: 0, opaque_flag: false, nested: { html: '<img src=x onerror=alert(1)>', value: 'x'.repeat(7000) } }} />);
  expect(screenText()).not.toContain('[object Object]');
  expect(document.querySelector('dl')?.textContent).toContain('0');
  const summary = document.querySelector('summary')!; expect(summary.textContent).toBe('Datos de la alerta');
  await press(summary); const evidence = document.querySelector('pre')!;
  expect(evidence.textContent).toContain('false'); expect(evidence.textContent).toContain('<img'); expect(evidence.textContent?.length).toBeLessThanOrEqual(6000);
  expect(document.querySelector('img')).toBeNull(); expect(screenText()).toContain('Se muestra solo una parte');
});
it('explains unknown detail without promoting raw keys to primary copy', async () => {
  await renderScreen(() => <FraudAlertDetails details={{ unknown_key: { count: 0 } }} />);
  expect(document.querySelector('p')?.textContent).toContain('sin una explicación disponible'); expect(document.querySelector('dl')).toBeNull();
});
it('keeps fraud details available below lg and retains the person link', async () => {
  backend.onPath('/rest/v1/fraud_alerts', req => restRowsResponse(req, [{ id: 'f', user_id: 'u', user: { full_name: 'Test Person' }, severity: 'high', alert_type: 'other', resolved: false, created_at: '2026-12-01', details: { unknown: 0 } }]));
  await renderScreen(() => <AdminToastProvider><Fraud /></AdminToastProvider>);
  await waitFor(() => expect(document.querySelector('summary')).not.toBeNull());
  expect(document.querySelector('summary')?.closest('td')?.className).not.toMatch(/hidden/);
  expect(document.querySelector('a[href="/users/u"]')?.textContent).toContain('Test Person');
});
it('offers submissions navigation to marketing without a moderation capability', async () => {
  panel.role = 'marketing'; backend.onPath('/rest/v1/rpc/admin_list_pois', () => json([]));
  await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  await waitFor(() => expect(document.querySelector('a[href="/pois/submissions"]')?.textContent).toBe('Lugares sugeridos'));
  expect(screenText()).not.toContain('Agregar POI');
});
it.each([false, true])('shows submission people to marketing with attribution failure %s', async failPeople => {
  panel.role = 'marketing';
  backend.onPath('/rest/v1/rpc/list_poi_submissions', () => json([{ id: 's', submitted_by: 'u', name: 'Test Place', tricigo_category: 'park', lat: 23, lng: -82, status: 'pending', submitter_role: 'driver', created_at: '2026-12-01' }]));
  backend.onPath('/rest/v1/users', () => failPeople ? json({ message: 'Denied', code: '42501' }, { status: 403 }) : json([{ id: 'u', full_name: 'Test Submitter', role: 'driver' }]));
  await renderScreen(() => <AdminToastProvider><Submissions /></AdminToastProvider>);
  await waitFor(() => expect(document.querySelector('a[href="/users/u"]')?.textContent).toContain(failPeople ? 'u…' : 'Test Submitter'));
  expect(screenText()).toContain('Test Place'); if (failPeople) expect(screenText()).toContain('No disponible');
  expect([...document.querySelectorAll('button')].some(button => /^(Aprobar|Rechazar)$/.test(button.textContent ?? ''))).toBe(false);
  expect(backend.requests.some(req => /approve_poi_submission|reject_poi_submission/.test(req.path))).toBe(false);
  expect(backend.requests.filter(req => req.path.includes('/users?'))).toHaveLength(1);
});
afterEach(async () => {
  if (i18n.language !== 'es') await act(async () => { await i18n.changeLanguage('es'); });
});

it('keeps navigation and a retry when the submissions RPC fails', async () => {
  backend.onPath('/rest/v1/rpc/list_poi_submissions', () => json({ message: 'Missing', code: 'PGRST202' }, { status: 404 }));
  await renderScreen(() => <AdminToastProvider><Submissions /></AdminToastProvider>);
  // TG-155: the list is a DataTable now, whose error state says «Reintentar» like every panel table.
  await waitFor(() => expect(screenText()).toContain('No disponible')); expect(screenText()).toContain('Reintentar');
});

// #1566, on the redesigned page: the status filter is the FilterBar's tabs and the loading state is
// the DataTable skeleton, labelled «Cargando datos».
const statusTab = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((b) => b.textContent?.trim() === label)!;

it('keeps a slow read out of the empty state and formats the submission in Cuba time', async () => {
  const slow = deferred();
  const created = '2026-06-15T02:10:00Z';
  backend.onPath('/rest/v1/rpc/list_poi_submissions', () => slow.promise);
  await renderScreen(() => <AdminToastProvider><Submissions /></AdminToastProvider>);
  expect.soft(document.querySelector('[role="status"]')?.getAttribute('aria-label')).toContain('Cargando');
  expect(screenText()).not.toContain('No hay sugerencias');
  slow.release(json([{ id: 's', submitted_by: 'u', name: 'Test Park', tricigo_category: 'park',
    lat: 23, lng: -82, status: 'pending', submitter_role: 'driver', created_at: created }]));
  await waitFor(() => expect(screenText()).toContain('Test Park'));
  expect(screenText()).not.toContain('Cargando');
  expect(document.querySelector('[role="status"][aria-label="Cargando datos"]')).toBeNull();
  expect(document.querySelector<HTMLTableRowElement>('tbody tr')?.cells[4]?.textContent).toBe(formatAdminDate(created));
});

it('reports a failed read without claiming an empty queue until retry succeeds', async () => {
  let calls = 0;
  backend.onPath('/rest/v1/rpc/list_poi_submissions', () => ++calls === 1
    ? json({ message: 'Missing', code: 'PGRST202' }, { status: 404 })
    : json([]));
  await renderScreen(() => <AdminToastProvider><Submissions /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('No disponible'));
  expect(screenText()).not.toContain('No hay sugerencias');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('No disponible');
  await press(getButton('Reintentar'));
  await waitFor(() => expect(screenText()).toContain('No hay sugerencias pendientes'));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(calls).toBe(2);
});

it('explains each empty filter and can show all suggestions without changing any of them', async () => {
  const reads: unknown[] = [];
  backend.onPath('/rest/v1/rpc/list_poi_submissions', req => {
    reads.push(req.body);
    return json([]);
  });
  await renderScreen(() => <AdminToastProvider><Submissions /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('No hay sugerencias pendientes'));
  await press(statusTab('Aprobadas'));
  await waitFor(() => expect(screenText()).toContain('No hay sugerencias aprobadas'));
  await press(statusTab('Rechazadas'));
  await waitFor(() => expect(screenText()).toContain('No hay sugerencias rechazadas'));
  await press(getButton('Ver todas las sugerencias'));
  await waitFor(() => expect(screenText()).toContain('Todavía no hay sugerencias'));
  expect(statusTab('Todas').getAttribute('aria-pressed')).toBe('true');
  expect(screenText()).not.toContain('Ver todas las sugerencias');
  expect(reads).toEqual(['pending', 'approved', 'rejected', 'all'].map(p_status => expect.objectContaining({ p_status })));
  expect(backend.requests.some(req => /approve_poi_submission|reject_poi_submission/.test(req.path))).toBe(false);
});

it.each([
  ['en', 'Pending', 'No pending suggestions', 'View all suggestions'],
  ['pt', 'Pendentes', 'Não há sugestões pendentes', 'Ver todas as sugestões'],
])('localizes the empty queue in %s', async (lang, tab, title, action) => {
  await i18n.changeLanguage(lang);
  await renderScreen(() => <AdminToastProvider><Submissions /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain(title));
  expect(statusTab(tab).getAttribute('aria-pressed')).toBe('true');
  expect(getButton(action)).toBeTruthy();
});
it('offers no new POI navigation to an operator', async () => {
  panel.role = 'operator'; await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  expect(document.querySelector('a[href="/pois/submissions"]')).toBeNull();
});

const park = (name: string, total = 1) => ({
  id: 1, name, tricigo_category: 'park', municipality: 'playa', province: 'la_habana',
  source: 'osm', latitude: 23, longitude: -82, is_admin: false, is_active: true,
  updated_at: '2026-12-01T12:00:00Z', total_count: total,
});
const searchInput = () => document.querySelector<HTMLInputElement>('input[type="search"]')!;

it.each(['success', 'error'])('ignores a late %s from the previous place query', async outcome => {
  const first = deferred();
  const reads: unknown[] = [];
  backend.onPath('/rest/v1/rpc/admin_list_pois', req => {
    reads.push(req.body);
    return reads.length === 1 ? first.promise : json([park('New Park')]);
  });
  await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  await waitFor(() => expect(reads).toHaveLength(1));
  await typeInto(searchInput(), 'New');
  await waitFor(() => expect(screenText()).toContain('New Park'));
  expect(reads[1]).toMatchObject({ p_search: 'New' });
  first.release(outcome === 'success' ? json([park('Old Park', 101)]) : json({ message: 'Failed' }, { status: 400 }));
  await flush();
  expect(screenText()).toContain('New Park');
  expect(screenText()).not.toContain('Old Park');
  expect(screenText()).not.toContain('Página 1 de 3');
  expect(screenText()).toContain('1 resultado.');
});

it('retries the same place filter and clears it only on request', async () => {
  const reads: unknown[] = [];
  backend.onPath('/rest/v1/rpc/admin_list_pois', req => {
    reads.push(req.body);
    if (reads.length === 2) return json({ message: 'Failed' }, { status: 400 });
    return json(reads.length === 3 ? [] : [park('Test Park')]);
  });
  await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('Test Park'));
  await typeInto(searchInput(), 'Missing');
  expect(screenText()).not.toContain('Test Park');
  await waitFor(() => expect(screenText()).toContain('Reintentar'));
  expect(screenText()).not.toContain('0 resultados');
  await press(getButton('Reintentar'));
  await waitFor(() => expect(screenText()).toContain('No hay lugares con estos filtros'));
  expect(reads[2]).toMatchObject({ p_search: 'Missing' });
  await press(getButton('Limpiar filtros'));
  await waitFor(() => expect(screenText()).toContain('Test Park'));
  expect(searchInput().value).toBe('');
  expect(reads[3]).toMatchObject({ p_search: null, p_category: null, p_source: null, p_only_active: true, p_only_admin: false, p_page: 0 });
});

it('returns to the first page if the last page disappears and keeps grouped counts', async () => {
  const reads: unknown[] = [];
  backend.onPath('/rest/v1/rpc/admin_list_pois', req => {
    reads.push(req.body);
    if (reads.length === 2) return json([]);
    return json([park('Test Park', reads.length === 1 ? 12345 : 1)]);
  });
  await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('Test Park'));
  expect.soft(screenText()).toContain((12345).toLocaleString() + ' resultados.');
  await press(getButton('Siguiente'));
  await waitFor(() => expect(reads).toHaveLength(3));
  expect(reads[1]).toMatchObject({ p_page: 1 });
  expect(reads[2]).toMatchObject({ p_page: 0 });
  await waitFor(() => expect(screenText()).toContain('1 resultado.'));
  expect(screenText()).not.toContain('No hay lugares activos');
});

it('distinguishes a successful empty active list from a filtered search', async () => {
  await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('No hay lugares activos'));
  expect(screenText()).toContain('0 resultados.');
  expect(screenText()).not.toContain('Limpiar filtros');
});

it('refreshes the current search when a simulated activation finishes after a filter change', async () => {
  const activation = deferred();
  const reads: unknown[] = [];
  backend.onPath('/rest/v1/rpc/admin_update_poi', () => activation.promise);
  backend.onPath('/rest/v1/rpc/admin_list_pois', req => {
    reads.push(req.body);
    if (reads.length === 1) return json([]);
    if (reads.length === 2) return json([{ ...park('Inactive Park'), is_active: false }]);
    return json([park('New Park')]);
  });
  await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  await waitFor(() => expect(reads).toHaveLength(1));
  const active = document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!;
  await press(active);
  await waitFor(() => expect(screenText()).toContain('Inactive Park'));
  await press(document.querySelector<HTMLButtonElement>('button[title="Reactivar"]')!);
  await typeInto(searchInput(), 'New');
  await waitFor(() => expect(screenText()).toContain('New Park'));
  activation.release(json(null));
  await waitFor(() => expect(reads).toHaveLength(4));
  expect(reads[3]).toMatchObject({ p_search: 'New', p_only_active: false });
});

// #1566 review: Spanish and Portuguese use the «many» plural for a million; without that form
// i18next shows the key instead of the count.
it.each([
  ['es', 'resultados.'],
  ['pt', 'resultados.'],
  ['en', 'results.'],
])('counts a million places in %s', async (lang, word) => {
  await i18n.changeLanguage(lang);
  backend.onPath('/rest/v1/rpc/admin_list_pois', () => json([park('Big Park', 1_000_000)]));
  await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('Big Park'));
  expect(screenText()).toContain((1_000_000).toLocaleString() + ' ' + word);
  expect(screenText()).not.toContain('pois.result');
});
