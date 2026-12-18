import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import Fraud from '@/app/fraud/page';
import Pois from '@/app/pois/page';
import Submissions from '@/app/pois/submissions/page';
import { FraudAlertDetails } from '@/components/panel/FraudAlertDetails';
import { AdminToastProvider } from '@/components/ui/AdminToast';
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
it('keeps navigation and a retry when the submissions RPC fails', async () => {
  backend.onPath('/rest/v1/rpc/list_poi_submissions', () => json({ message: 'Missing', code: 'PGRST202' }, { status: 404 }));
  await renderScreen(() => <AdminToastProvider><Submissions /></AdminToastProvider>);
  // TG-155: the list is a DataTable now, whose error state says «Reintentar» like every panel table.
  await waitFor(() => expect(screenText()).toContain('No disponible')); expect(screenText()).toContain('Reintentar');
});
it('offers no new POI navigation to an operator', async () => {
  panel.role = 'operator'; await renderScreen(() => <AdminToastProvider><Pois /></AdminToastProvider>);
  expect(document.querySelector('a[href="/pois/submissions"]')).toBeNull();
});
