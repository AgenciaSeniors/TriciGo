// ============================================================
// TG-496: the push about a new dispute opens /disputes?dispute=<id> (_ride_dispute_opened, 00856).
//
// The page shows that dispute whatever its tab, says so when it is gone, and never replaces what
// the person already chose by hand while the link was loading.
// ============================================================

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Disputes from '@/app/disputes/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import { deferred, params, serve } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'staff', loading: false }) }));

const LINKED = 'd8560000-0000-4000-8000-000000000001';
const row = (id: string, status: string, description: string) => ({
  id, status, ride_id: `ride-${id}`, description, reason: 'wrong_fare', priority: 'normal', assigned_to: null, created_at: '2026-12-25T12:00:00Z',
});
const LISTED = row('AAA', 'open', 'El de la lista');
/** Resolved in the meantime, so the tab "Abiertas" does not list it. */
const ONE = row(LINKED, 'resolved_rider', 'El del aviso');

let backend: FakeSupabase;
beforeEach(() => {
  panel.role = 'operator';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
});
afterEach(() => window.history.replaceState(null, '', '/'));

const open = async (query: string) => {
  window.history.replaceState(null, '', `/disputes${query}`);
  await renderScreen(() => <AdminToastProvider><Disputes /></AdminToastProvider>);
};
const linkedReads = () => backend.requests.filter((r) => params(r).get('id') === `eq.${LINKED}`);

it.each(['operator', 'admin', 'super_admin'] as const)('opens the dispute of the link for %s, also when the tab does not list it', async (role) => {
  panel.role = role;
  serve(backend, 'ride_disputes', [LISTED, ONE]);
  await open(`?dispute=${LINKED}`);
  await waitFor(() => expect(screenText()).toContain('El del aviso'));
});

it('says it when that dispute is gone', async () => {
  serve(backend, 'ride_disputes', [LISTED]);
  await open(`?dispute=${LINKED}`);
  await waitFor(() => expect(screenText()).toContain(tr('admin:disputes.dispute_not_found')));
  expect(screenText()).toContain(tr('admin:disputes.pick_title'));
});

it('says it when that dispute could not be read, and not that it is gone', async () => {
  serve(backend, 'ride_disputes', [LISTED], (req) => (params(req).get('id') ? json({ message: 'x' }, { status: 500 }) : undefined));
  await open(`?dispute=${LINKED}`);
  await waitFor(() => expect(linkedReads()).toHaveLength(1));
  await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
  expect(screenText()).not.toContain(tr('admin:disputes.dispute_not_found'));
});

it.each([
  ['a dispute', () => press(getButton(/ride-AAA/))],
  ['a tab', () => press(getButton(tr('admin:disputes.filter_open')))],
] as const)('%s chosen by hand wins over the link', async (_what, choose) => {
  const late = deferred();
  serve(backend, 'ride_disputes', [LISTED], (req) => (params(req).get('id') ? late.promise : undefined));
  await open(`?dispute=${LINKED}`);
  await waitFor(() => getButton(/ride-AAA/));
  expect(linkedReads()).toHaveLength(1);
  await choose();
  late.release(json([ONE]));
  await flush();
  expect(screenText()).not.toContain('El del aviso');
});

it.each(['?dispute=x', '?dispute=', ''])('asks for nothing with "%s"', async (query) => {
  serve(backend, 'ride_disputes', [LISTED]);
  await open(query);
  await waitFor(() => getButton(/ride-AAA/));
  expect(backend.requests.some((r) => params(r).has('id'))).toBe(false);
});

it('marketing gets the list, not the row (it cannot read the table)', async () => {
  panel.role = 'marketing';
  serve(backend, 'panel_ride_disputes', [LISTED]);
  await open(`?dispute=${LINKED}`);
  await waitFor(() => getButton(/ride-AAA/));
  expect(linkedReads()).toHaveLength(0);
});
