// TG-15 §7. Only the role provider and HTTP responses are fixtures.
import Incidents from '@/app/incidents/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flush, getButton, isDisabled, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import { deferred, params, serve } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));

const roles = ['operator', 'admin', 'super_admin', 'marketing'] as const;
const source = () => panel.role === 'marketing' ? 'panel_incident_reports' : 'incident_reports';
let backend: FakeSupabase;
beforeEach(() => {
  panel.role = 'operator';
  backend = installFakeSupabase();
});
afterEach(() => {
  for (const req of backend.requests) {
    expect(req.method).toBe('GET');
    expect(req.path.split('?')[0]).toBe('/rest/v1/' + source());
  }
});

function report(n: number, status = 'open') {
  return {
    id: 'report-' + n, description: 'Sample incident ' + String(n).padStart(2, '0'),
    type: 'safety_concern', status, severity: 'high', ride_id: null,
    reported_by: 'reporter', against_user_id: null,
    created_at: new Date(Date.UTC(2026, 11, 10, 12, -n)).toISOString(),
  };
}
const reports = (size: number) => Array.from({ length: size }, (_, i) => report(i + 1));
const open = () => renderScreen(() => <AdminToastProvider><Incidents /></AdminToastProvider>);
const tab = (name: string) => press(getButton(tr('admin:incidents.filter_label_' + name)));
const next = () => getButton(tr('admin:pagination.next_page'));
const previous = () => getButton(tr('admin:pagination.previous_page'));
const unavailable = () => json({ message: 'Unavailable' }, { status: 400 });

function expectPage(expected: ReturnType<typeof report>[]) {
  for (const selector of ['tbody tr', 'ul > li']) {
    const rows = document.querySelectorAll(selector);
    expect(rows).toHaveLength(expected.length);
    expected.forEach((item, index) => expect(rows[index]!.textContent).toContain(item.description));
  }
}

it.each(roles)('uses the right source and actions when filtering as %s', async role => {
  panel.role = role;
  const rows = [report(1), report(2, 'investigating'), report(3, 'resolved')];
  const api = serve(backend, source(), rows);
  await open();
  expectPage(rows);
  const actions = () => ['investigate', 'resolve'].map(name =>
    queryAllButtons(tr('admin:incidents.action_' + name)).length > 0);
  for (const row of rows) {
    await tab(row.status);
    expect(api.lastPage().get('status')).toBe('eq.' + row.status);
    expectPage([row]);
    expect(actions()).toEqual([
      role !== 'marketing' && row.status === 'open',
      role !== 'marketing' && row.status === 'investigating',
    ]);
  }
  await tab('all');
  expect(api.lastPage().has('status')).toBe(false);
  expectPage(rows);
});

it.each(['operator', 'marketing'] as const)('retries the filtered second page and resets on a tab change as %s', async role => {
  panel.role = role;
  const rows = reports(21);
  const resolved = report(22, 'resolved');
  let fail = true;
  const api = serve(backend, source(), [...rows, resolved], req => {
    if (fail && params(req).get('offset') === '20') return unavailable();
  });
  await open();
  await tab('open');
  expectPage(rows.slice(0, 20));
  expect(isDisabled(previous())).toBe(true);
  await press(next());
  expect(screenText()).toContain(tr('admin:common.load_error'));
  expect(screenText()).not.toContain(rows[0]!.description);
  fail = false;
  await press(getButton(tr('admin:common.retry')));
  expect(api.lastPage().get('status')).toBe('eq.open');
  expect(api.lastPage().get('offset')).toBe('20');
  expectPage(rows.slice(20));
  expect(isDisabled(next())).toBe(true);
  await tab('resolved');
  expect(Number(api.lastPage().get('offset'))).toBe(0);
  expect(isDisabled(previous())).toBe(true);
  expectPage([resolved]);
});

it.each(['success', 'failure'])('ignores a late %s from the previous status', async result => {
  const older = deferred();
  const current = report(2, 'investigating');
  const api = serve(backend, source(), [report(1), current], req => {
    if (params(req).get('status') === 'eq.open') return older.promise;
  });
  await open();
  await tab('open');
  expect(api.lastPage().get('status')).toBe('eq.open');
  await tab('investigating');
  expectPage([current]);
  older.release(result === 'success' ? json([report(1)]) : unavailable());
  await flush();
  expect(screenText()).not.toContain(tr('admin:common.load_error'));
  expectPage([current]);
});

for (const role of roles) {
  it.each([19, 20, 21, 40, 41])('stops after the last open report for ' + role + ' with %i matches', async count => {
    panel.role = role;
    const rows = reports(count);
    const api = serve(backend, source(), [...rows, report(42, 'resolved')]);
    await open();
    await tab('open');
    for (let offset = 0; offset < count; offset += 20) {
      if (offset > 0) await press(next());
      expectPage(rows.slice(offset, offset + 20));
      expect(Number(api.lastPage().get('offset'))).toBe(offset);
      expect(api.lastPage().get('status')).toBe('eq.open');
    }
    expect(isDisabled(next())).toBe(true);
    expect(api.lastPage().get('limit')).toBe('21');
    expect(api.lastPage().get('order')).toBe('created_at.desc.nullslast,id.asc');
  });
}

it('returns to the previous page if the final incident leaves the filter', async () => {
  const rows = reports(21);
  serve(backend, source(), rows);
  await open();
  await tab('open');
  rows.pop();
  await press(next());
  await flush();
  expectPage(rows);
  expect(isDisabled(next())).toBe(true);
  expect(screenText()).not.toContain(tr('admin:incidents.empty_calm_title'));
});
