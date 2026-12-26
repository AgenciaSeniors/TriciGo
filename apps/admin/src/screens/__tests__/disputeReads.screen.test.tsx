// TG-15 §7. Use the real tray, capabilities and services with synthetic GETs only.
import Disputes from '@/app/disputes/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import { deferred, params, serve } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'staff', loading: false }) }));

const staff = ['operator', 'admin', 'super_admin'] as const;
const roles = [...staff, 'marketing'] as const;
const source = () => panel.role === 'marketing' ? 'panel_ride_disputes' : 'ride_disputes';
const proposals = '/rest/v1/ride_dispute_escalations';
const label = (key: string) => tr('admin:disputes.' + key);
const openTray = () => renderScreen(() => <AdminToastProvider><Disputes /></AdminToastProvider>);
const switchTab = (status: string) => press(getButton(label('filter_' + status)));
const unavailable = () => json({ message: 'Tray unavailable' }, { status: 400 });

let backend: FakeSupabase;
beforeEach(() => {
  panel.role = 'operator';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/ride_dispute_notes', req => restRowsResponse(req, []));
});
afterEach(() => {
  const allowed = ['/rest/v1/' + source()];
  if (panel.role !== 'marketing') allowed.push(proposals, '/rest/v1/ride_dispute_notes');
  for (const req of backend.requests) {
    expect(req.method).toBe('GET');
    expect(allowed).toContain(req.path.split('?')[0]);
  }
});

function dispute(id: string, status: string, n = 1) {
  return {
    id, status, ride_id: 'ride-' + id, description: 'Case ' + id,
    reason: 'wrong_route', priority: 'high', assigned_to: 'staff',
    created_at: new Date(Date.UTC(2026, 10, n, 12)).toISOString(),
  };
}
const first = dispute('AAA', 'escalated');
const second = dispute('BBB', 'escalated', 2);
const proposal = (id: string) => ({
  id: 'proposal-' + id, dispute_id: id, status: 'pending', resolution: 'partial_refund',
  reason: 'Proposal ' + id, suggested_trc: id === first.id ? 100 : 200,
  escalated_at: '2026-11-05T14:00:00.000Z',
});
const select = (id: string) => press(getButton(new RegExp('ride-' + id)));

function expectTray(status: string, rows: ReturnType<typeof dispute>[]) {
  expect(getButton(label('filter_' + status)).getAttribute('aria-pressed')).toBe('true');
  expect(screenText()).toContain(label('tray_title') + ' (' + rows.length + ')');
  const buttons = document.querySelectorAll('li button');
  expect(buttons).toHaveLength(rows.length);
  rows.forEach((row, i) => expect(buttons[i]!.textContent).toContain(row.ride_id));
}

it.each(roles)('keeps the filter, rows and count together for %s', async role => {
  panel.role = role;
  const rows = ['open', 'under_review', 'escalated', 'resolved_rider', 'resolved_driver', 'closed']
    .map((status, i) => dispute('ID' + i, status, i + 1));
  const api = serve(backend, source(), rows);
  await openTray();
  for (const row of rows) {
    if (row.status !== 'open') await switchTab(row.status);
    expect(api.lastPage().get('status')).toBe('eq.' + row.status);
    expectTray(row.status, [row]);
  }
  await switchTab('all');
  expect(api.lastPage().has('status')).toBe(false);
  expectTray('all', [...rows].reverse());
});

it.each(['operator', 'marketing'] as const)('retries a failed tab and distinguishes empty success for %s', async role => {
  panel.role = role;
  let fail = true;
  const api = serve(backend, source(), [dispute('ABC', 'open'), first], req => {
    if (fail && params(req).get('status') === 'eq.escalated') return unavailable();
  });
  await openTray();
  await switchTab('escalated');
  expect(screenText()).toContain(label('load_error_title'));
  expect(screenText()).not.toContain(label('empty_title'));
  fail = false;
  await press(getButton(label('retry')));
  expect(api.lastPage().get('status')).toBe('eq.escalated');
  expectTray('escalated', [first]);
  await switchTab('closed');
  expectTray('closed', []);
  expect(screenText()).toContain(label('empty_title'));
  expect(queryAllButtons(label('retry'))).toHaveLength(0);
});

it.each(roles)('keeps each case paired with its own proposal during sequential reads for %s', async role => {
  panel.role = role;
  serve(backend, source(), [first, second]);
  backend.onPath(proposals, req => {
    const id = params(req).get('dispute_id')?.slice(3);
    return restRowsResponse(req, id ? [proposal(id)] : []);
  });
  await openTray();
  await switchTab('escalated');
  for (const row of [first, second]) {
    await select(row.id);
    expect(screenText()).toContain(row.description);
    if (role !== 'marketing') expect(screenText()).toContain(proposal(row.id).reason);
    expect(screenText()).not.toContain(proposal(row === first ? second.id : first.id).reason);
  }
  const reads = backend.requests.filter(req => req.path.startsWith(proposals)).map(params);
  expect(reads.map(q => [q.get('dispute_id'), q.get('status')])).toEqual(
    role === 'marketing' ? [] : [['eq.AAA', 'eq.pending'], ['eq.BBB', 'eq.pending']],
  );
  await switchTab('open');
  expect(screenText()).toContain(label('pick_title'));
  expect(screenText()).not.toContain(second.description);
  expect(screenText()).not.toContain(proposal(second.id).reason);
});

// TG-233: a late read of an older filter must not replace the current tray or its error.
for (const role of roles) {
  it.each(['rows', 'error'])('ignores a late open tray response as ' + role + ' with %s', async kind => {
    panel.role = role;
    const late = deferred();
    const older = dispute('OLD', 'open');
    const current = dispute('NEW', 'closed');
    const api = serve(backend, source(), [older, current], req => {
      if (params(req).get('status') === 'eq.open') return late.promise;
    });
    await openTray();
    expect(api.lastPage().get('status')).toBe('eq.open');
    await switchTab('closed');
    expectTray('closed', [current]);
    late.release(kind === 'rows' ? json([older]) : unavailable());
    await flush();
    expect(screenText()).not.toContain(label('load_error_title'));
    expectTray('closed', [current]);
  });
}

// TG-235: a late proposal read of the previous selection must never show under the new one.
for (const role of staff) {
  it.each(['pending', 'none'])('keeps the second proposal as ' + role + ' after the first returns %s', async kind => {
    panel.role = role;
    const late = deferred();
    serve(backend, source(), [first, second]);
    backend.onPath(proposals, req => params(req).get('dispute_id') === 'eq.AAA'
      ? late.promise : restRowsResponse(req, [proposal(second.id)]));
    await openTray();
    await switchTab('escalated');
    await select(first.id);
    await select(second.id);
    const reads = backend.requests.filter(req => req.path.startsWith(proposals));
    expect(reads.map(req => params(req).get('dispute_id'))).toEqual(['eq.AAA', 'eq.BBB']);
    expect(screenText()).toContain(second.description);
    expect(screenText()).toContain(proposal(second.id).reason);
    late.release(restRowsResponse(reads[0]!, kind === 'pending' ? [proposal(first.id)] : []));
    await flush();
    expect(screenText()).toContain(second.description);
    expect(screenText()).not.toContain(proposal(first.id).reason);
    expect(screenText()).toContain(proposal(second.id).reason);
  });
}

// TG-235, the other ways a proposal read can arrive late or wrong. Admin is the role that sees the pay button.
const refundButton = () => queryAllButtons(label('escalation_refund_button'));

it('keeps the newest read after switching A, B and back to A', async () => {
  panel.role = 'admin';
  const reads: ReturnType<typeof deferred>[] = [];
  serve(backend, source(), [first, second]);
  backend.onPath(proposals, () => { const d = deferred(); reads.push(d); return d.promise; });
  await openTray();
  await switchTab('escalated');
  await select(first.id);
  await select(second.id);
  await select(first.id);
  const sent = backend.requests.filter(req => req.path.startsWith(proposals));
  expect(sent.map(req => params(req).get('dispute_id'))).toEqual(['eq.AAA', 'eq.BBB', 'eq.AAA']);
  reads[2]!.release(restRowsResponse(sent[2]!, [proposal(first.id)]));
  await flush();
  // The older reads end later: the first AAA read with nothing, the BBB read with its proposal.
  reads[0]!.release(restRowsResponse(sent[0]!, []));
  reads[1]!.release(restRowsResponse(sent[1]!, [proposal(second.id)]));
  await flush();
  expect(screenText()).toContain(first.description);
  expect(screenText()).toContain(proposal(first.id).reason);
  expect(screenText()).not.toContain(proposal(second.id).reason);
  expect(refundButton()).toHaveLength(1);
});

it('shows no proposal or pay button while the new read is pending, and none after deselecting', async () => {
  panel.role = 'admin';
  const late = deferred();
  serve(backend, source(), [first, second]);
  backend.onPath(proposals, req => params(req).get('dispute_id') === 'eq.BBB'
    ? late.promise : restRowsResponse(req, [proposal(first.id)]));
  await openTray();
  await switchTab('escalated');
  await select(first.id);
  expect(screenText()).toContain(proposal(first.id).reason);
  await select(second.id);
  expect(screenText()).toContain(second.description);
  expect(screenText()).not.toContain(proposal(first.id).reason);
  expect(refundButton()).toHaveLength(0);
  await switchTab('open');
  const read = backend.requests.filter(req => req.path.startsWith(proposals)).at(-1)!;
  late.release(restRowsResponse(read, [proposal(second.id)]));
  await flush();
  expect(screenText()).toContain(label('pick_title'));
  expect(screenText()).not.toContain(proposal(second.id).reason);
  expect(refundButton()).toHaveLength(0);
});

it('ignores a proposal row that belongs to another dispute', async () => {
  panel.role = 'super_admin';
  serve(backend, source(), [first, second]);
  backend.onPath(proposals, req => restRowsResponse(req, [proposal(first.id)]));
  await openTray();
  await switchTab('escalated');
  await select(second.id);
  expect(screenText()).toContain(second.description);
  expect(screenText()).not.toContain(proposal(first.id).reason);
  expect(refundButton()).toHaveLength(0);
});

it('drops a late proposal error of the previous selection', async () => {
  panel.role = 'operator';
  const late = deferred();
  serve(backend, source(), [first, second]);
  backend.onPath(proposals, req => params(req).get('dispute_id') === 'eq.AAA'
    ? late.promise : restRowsResponse(req, [proposal(second.id)]));
  await openTray();
  await switchTab('escalated');
  await select(first.id);
  await select(second.id);
  late.release(json({ message: 'Proposal read failed' }, { status: 400 }));
  await flush();
  expect(screenText()).not.toContain('Proposal read failed');
  expect(screenText()).toContain(proposal(second.id).reason);
});
