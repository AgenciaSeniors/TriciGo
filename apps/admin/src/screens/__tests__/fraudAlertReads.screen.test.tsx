import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Fraud from '@/app/fraud/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, deferred, params, serve } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));

const label = (key: string) => tr('admin:fraud.' + key);
const tab = (which: 'all' | 'unresolved') => getButton(label('filter_label_' + which));
const open = () => renderScreen(() => <AdminToastProvider><Fraud /></AdminToastProvider>);
const alert = (name: string, resolved: boolean) => ({
  id: name, user_id: name, user: { full_name: name },
  alert_type: 'otro', severity: 'low', details: {}, resolved, created_at: at,
});
const pending = alert('Caso activo', false);
const closed = alert('Caso resuelto', true);
const unavailable = () => json({ message: 'Unavailable' }, { status: 503 });
const second = alert('Caso nuevo', false);
// Any of the heading texts: singular, plural or zero.
const summaryShown = () => [label('pending_one'), label('pending_many'), label('zero_pending')]
  .some(text => screenText().includes(text));
const retryButtons = () => queryAllButtons(tr('admin:common.retry'));

describe.each(['operator', 'admin', 'super_admin'])('Fraud alert reads as %s', role => {
  let backend: FakeSupabase;

  beforeEach(() => {
    panel.role = role;
    backend = installFakeSupabase();
  });

  afterEach(() => {
    expect(backend.requests.filter(req => req.method !== 'GET')).toEqual([]);
  });

  it('filters the rows on the server and counts only pending alerts on All', async () => {
    const reads = serve(backend, 'fraud_alerts', [pending, closed]);
    await open();
    await waitFor(() => expect(screenText()).toContain(pending.user.full_name));
    expect(screenText()).not.toContain(closed.user.full_name);
    expect(tab('unresolved').getAttribute('aria-pressed')).toBe('true');
    await press(tab('all'));
    await waitFor(() => expect(screenText()).toContain(closed.user.full_name));
    expect(screenText()).toContain(pending.user.full_name);
    expect(screenText()).toContain('1 ' + label('pending_one') + ' ' + label('pending_suffix'));
    expect(tab('all').getAttribute('aria-pressed')).toBe('true');
    expect(reads.calls.map(req => params(req).get('resolved'))).toEqual(['eq.false', null]);
  });

  it('distinguishes a failed All read from an empty list and retries the same tab', async () => {
    let fail = true;
    const reads = serve(backend, 'fraud_alerts', [closed], req => {
      if (!params(req).has('resolved') && fail) return unavailable();
    });
    await open();
    await waitFor(() => expect(screenText()).toContain(label('empty_unresolved_title')));
    await press(tab('all'));
    const retry = await waitFor(() => getButton(tr('admin:common.retry')));
    expect(screenText()).toContain(tr('admin:common.load_error'));
    expect(screenText()).not.toContain(label('empty_all_title'));
    fail = false;
    await press(retry);
    await waitFor(() => expect(screenText()).toContain(closed.user.full_name));
    expect(queryAllButtons(tr('admin:common.retry'))).toHaveLength(0);
    expect(tab('all').getAttribute('aria-pressed')).toBe('true');
    expect(reads.calls.map(req => params(req).get('resolved'))).toEqual(['eq.false', null, null]);
  });

  it('switches the empty message with the selected tab', async () => {
    serve(backend, 'fraud_alerts', []);
    await open();
    await waitFor(() => expect(screenText()).toContain(label('empty_unresolved_title')));
    await press(tab('all'));
    await waitFor(() => expect(screenText()).toContain(label('empty_all_title')));
    expect(screenText()).not.toContain(label('empty_unresolved_title'));
    expect(screenText()).toContain(label('zero_pending'));
  });

  // TG-262: only the latest read of the selected tab may change rows, loading or error.
  it.each(['rows', 'error'])('ignores a delayed All response with %s', async kind => {
    const late = deferred();
    const reads = serve(backend, 'fraud_alerts', [pending, closed], req => {
      if (!params(req).has('resolved')) return late.promise;
    });
    await open();
    await waitFor(() => expect(screenText()).toContain(pending.user.full_name));
    await press(tab('all'));
    await press(tab('unresolved'));
    await waitFor(() => expect(screenText()).toContain(pending.user.full_name));
    expect(reads.calls.map(req => params(req).get('resolved'))).toEqual(['eq.false', null, 'eq.false']);
    late.release(kind === 'rows' ? json([pending, closed]) : unavailable());
    await flush();
    expect(tab('unresolved').getAttribute('aria-pressed')).toBe('true');
    expect(screenText()).not.toContain(tr('admin:common.load_error'));
    expect(screenText()).not.toContain(closed.user.full_name);
    expect(screenText()).toContain(pending.user.full_name);
  });

  it('keeps loading when an older read finishes while the newest one is pending', async () => {
    const lateAll = deferred();
    const lateUnresolved = deferred();
    let unresolvedReads = 0;
    serve(backend, 'fraud_alerts', [pending, closed], req => {
      if (!params(req).has('resolved')) return lateAll.promise;
      if (++unresolvedReads === 2) return lateUnresolved.promise;
    });
    await open();
    await waitFor(() => expect(screenText()).toContain(pending.user.full_name));
    await press(tab('all'));
    await press(tab('unresolved'));
    lateAll.release(json([pending, closed]));
    await flush();
    expect(screenText()).not.toContain(pending.user.full_name);
    expect(screenText()).not.toContain(closed.user.full_name);
    expect(summaryShown()).toBe(false);
    expect(retryButtons()).toHaveLength(0);
    lateUnresolved.release(json([pending]));
    await waitFor(() => expect(screenText()).toContain(pending.user.full_name));
    expect(screenText()).toContain('1 ' + label('pending_one') + ' ' + label('pending_suffix'));
  });

  it('does not let an older read of the same tab replace the newest result', async () => {
    const first = deferred();
    let unresolvedReads = 0;
    serve(backend, 'fraud_alerts', [], req => {
      if (params(req).has('resolved') && ++unresolvedReads === 1) return first.promise;
    });
    await open();
    await press(tab('all'));
    await waitFor(() => expect(screenText()).toContain(label('empty_all_title')));
    await press(tab('unresolved'));
    await waitFor(() => expect(screenText()).toContain(label('empty_unresolved_title')));
    first.release(json([pending]));
    await flush();
    expect(screenText()).not.toContain(pending.user.full_name);
    expect(screenText()).toContain(label('empty_unresolved_title'));
    expect(screenText()).toContain(label('zero_pending'));
  });

  it('keeps the newest error when an older read succeeds later', async () => {
    const lateAll = deferred();
    let unresolvedReads = 0;
    serve(backend, 'fraud_alerts', [pending, closed], req => {
      if (!params(req).has('resolved')) return lateAll.promise;
      if (++unresolvedReads === 2) return unavailable();
    });
    await open();
    await waitFor(() => expect(screenText()).toContain(pending.user.full_name));
    await press(tab('all'));
    await press(tab('unresolved'));
    await waitFor(() => getButton(tr('admin:common.retry')));
    lateAll.release(json([]));
    await flush();
    expect(screenText()).toContain(tr('admin:common.load_error'));
    expect(retryButtons().length).toBeGreaterThan(0);
    expect(summaryShown()).toBe(false);
    expect(tab('unresolved').getAttribute('aria-pressed')).toBe('true');
  });

  // TG-263: the zero message needs a successful read that confirms it.
  it('does not report zero pending alerts on a failed initial read', async () => {
    serve(backend, 'fraud_alerts', [], unavailable);
    await open();
    await waitFor(() => getButton(tr('admin:common.retry')));
    expect(screenText()).not.toContain(label('zero_pending'));
  });

  it('shows no count while waiting or failing, and zero only after a successful retry', async () => {
    const firstRead = deferred();
    const retryRead = deferred();
    let reads = 0;
    const served = serve(backend, 'fraud_alerts', [], () => {
      reads++;
      return reads === 1 ? firstRead.promise : retryRead.promise;
    });
    await open();
    expect(summaryShown()).toBe(false);
    firstRead.release(unavailable());
    const retry = await waitFor(() => getButton(tr('admin:common.retry')));
    expect(summaryShown()).toBe(false);
    await press(retry);
    expect(summaryShown()).toBe(false);
    retryRead.release(json([]));
    await waitFor(() => expect(screenText()).toContain(label('zero_pending')));
    expect(served.calls.map(req => params(req).get('resolved'))).toEqual(['eq.false', 'eq.false']);
  });

  it('does not claim zero pending alerts when All returns a full page of resolved rows', async () => {
    const page = Array.from({ length: 100 }, (_, n) => ({ ...alert('Cerrado ' + n, true), id: 'c' + n }));
    serve(backend, 'fraud_alerts', page);
    await open();
    await waitFor(() => expect(screenText()).toContain(label('zero_pending')));
    await press(tab('all'));
    await waitFor(() => expect(screenText()).toContain('Cerrado 0'));
    expect(screenText()).not.toContain(label('zero_pending'));
  });

  it('uses the plural label and excludes resolved rows from the count', async () => {
    serve(backend, 'fraud_alerts', [pending, { ...second, id: 'second' }, closed]);
    await open();
    await press(tab('all'));
    await waitFor(() => expect(screenText()).toContain(closed.user.full_name));
    expect(screenText()).toContain('2 ' + label('pending_many') + ' ' + label('pending_suffix'));
  });

  it('ignores a read that finishes after unmount and reads again on a second mount', async () => {
    const late = deferred();
    const reads = serve(backend, 'fraud_alerts', [pending], () => (reads.calls.length === 1 ? late.promise : undefined));
    const first = await open();
    await first.unmount();
    late.release(unavailable());
    await flush();
    expect(reads.calls).toHaveLength(1);
    await open();
    await waitFor(() => expect(screenText()).toContain(pending.user.full_name));
    expect(reads.calls).toHaveLength(2);
  });
});
