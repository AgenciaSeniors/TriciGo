import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Fraud from '@/app/fraud/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, params, serve } from './pagingFixture';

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
});
