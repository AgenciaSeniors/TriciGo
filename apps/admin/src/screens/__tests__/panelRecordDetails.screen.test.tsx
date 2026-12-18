import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { formatAdminDate } from '@/lib/formatDate';
import { getButton, getSelect, press, renderScreen, screenText, selectOption, waitFor } from '@tricigo/screen-test/dom';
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

it('keeps a slow read out of the empty state and formats the submission in Cuba time', async () => {
  const slow = deferred();
  const created = '2026-06-15T02:10:00Z';
  backend.onPath('/rest/v1/rpc/list_poi_submissions', () => slow.promise);
  await renderScreen(() => <AdminToastProvider><Submissions /></AdminToastProvider>);
  expect.soft(document.querySelector('[role="status"]')?.textContent).toContain('Cargando');
  expect(screenText()).not.toContain('No hay sugerencias');
  slow.release(json([{ id: 's', submitted_by: 'u', name: 'Test Park', tricigo_category: 'park',
    lat: 23, lng: -82, status: 'pending', submitter_role: 'driver', created_at: created }]));
  await waitFor(() => expect(screenText()).toContain('Test Park'));
  expect(screenText()).not.toContain('Cargando');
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
  await press(getButton('Volver a intentar'));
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
  const filter = getSelect('Estado de la sugerencia');
  await selectOption(filter, 'approved');
  await waitFor(() => expect(screenText()).toContain('No hay sugerencias aprobadas'));
  await selectOption(filter, 'rejected');
  await waitFor(() => expect(screenText()).toContain('No hay sugerencias rechazadas'));
  await press(getButton('Ver todas las sugerencias'));
  await waitFor(() => expect(screenText()).toContain('Todavía no hay sugerencias'));
  expect(filter.value).toBe('all');
  expect(screenText()).not.toContain('Ver todas las sugerencias');
  expect(reads).toEqual(['pending', 'approved', 'rejected', 'all'].map(p_status => expect.objectContaining({ p_status })));
  expect(backend.requests.some(req => /approve_poi_submission|reject_poi_submission/.test(req.path))).toBe(false);
});

it.each([
  ['en', 'Suggestion status', 'No pending suggestions', 'View all suggestions'],
  ['pt', 'Status da sugestão', 'Não há sugestões pendentes', 'Ver todas as sugestões'],
])('localizes the empty queue in %s', async (lang, label, title, action) => {
  await i18n.changeLanguage(lang);
  await renderScreen(() => <AdminToastProvider><Submissions /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain(title));
  expect(getSelect(label).value).toBe('pending');
  expect(getButton(action)).toBeTruthy();
});
it('offers no new POI navigation to an operator', async () => {
  panel.role = 'operator'; await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  expect(document.querySelector('a[href="/pois/submissions"]')).toBeNull();
});
