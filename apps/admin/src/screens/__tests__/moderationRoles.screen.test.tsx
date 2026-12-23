// TG-15 section 8. Real pages, capability checks and API services with synthetic HTTP.
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import Cancellation from '@/app/cancellations/[id]/page';
import Fraud from '@/app/fraud/page';
import Reviews from '@/app/reviews/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'staff', loading: false }) }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'case' }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const moderators = ['operator', 'admin', 'super_admin'] as const;
const label = (key: string) => tr(key, { ns: 'admin' });
const at = '2026-12-02T12:00:00Z';
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

async function open(Page: ComponentType, role: PanelRole) {
  panel.role = role;
  await renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
}

// The table and the mobile card repeat each action. Click the first matching control.
async function actOnRow(key: string) {
  const action = label(key);
  await waitFor(() => expect(queryAllButtons(action).length).toBeGreaterThan(0));
  await press(queryAllButtons(action)[0]!);
}

function writes() {
  return backend.requests.filter(req => req.method !== 'GET' && req.method !== 'HEAD')
    .map(req => [req.method, req.path, req.body]);
}

describe('/reviews', () => {
  const review = {
    id: 'review', ride_id: 'ride', reviewer_id: 'rider', reviewee_id: 'driver', rating: 5,
    comment: 'Buen viaje', created_at: at, is_visible: true, is_featured: false,
  };
  const visibility = '/rest/v1/rpc/ops_set_review_visibility';

  beforeEach(() => {
    backend.onPath('/rest/v1/review_tags', () => json([]));
    backend.onPath('/rest/v1/reviews', req =>
      req.method === 'PATCH' ? new Response(null, { status: 204 }) : restRowsResponse(req, [review]));
  });

  it('marketing reads both review states without visibility or website controls', async () => {
    backend.onPath('/rest/v1/reviews', req => restRowsResponse(req, [
      review, { ...review, id: 'other', comment: 'Muy puntual', is_visible: false, is_featured: true },
    ]));
    await open(Reviews, 'marketing');
    await waitFor(() => expect(screenText()).toContain('Muy puntual'));
    expect(screenText()).toContain(review.comment);
    for (const verb of ['hide', 'show', 'feature', 'unfeature']) {
      expect(queryAllButtons(label(`reviews.action_${verb}`))).toHaveLength(0);
    }
    expect(writes()).toEqual([]);
  });

  it('operator hides and restores against the displayed state without featuring', async () => {
    backend.onPath(visibility, () => json({ success: true }));
    await open(Reviews, 'operator');
    await actOnRow('reviews.action_hide');
    await waitFor(() => expect(screenText()).toContain(label('reviews.toast_hidden')));
    expect(queryAllButtons(label('reviews.action_feature'))).toHaveLength(0);
    await actOnRow('reviews.action_show');
    await waitFor(() => expect(screenText()).toContain(label('reviews.toast_visible')));
    expect(queryAllButtons(label('reviews.action_feature'))).toHaveLength(0);
    expect(writes()).toEqual([
      ['POST', visibility, { p_review_id: 'review', p_visible: false, p_expected_visible: true }],
      ['POST', visibility, { p_review_id: 'review', p_visible: true, p_expected_visible: false }],
    ]);
  });

  it('operator sees the latest review after a concurrent change without retrying', async () => {
    backend.onPath(visibility, () => {
      backend.onPath('/rest/v1/reviews', req => restRowsResponse(req, [{ ...review, is_visible: false }]));
      return json({ error: 'review_changed' });
    });
    await open(Reviews, 'operator');
    await actOnRow('reviews.action_hide');
    await waitFor(() => expect(queryAllButtons(label('reviews.action_show')).length).toBeGreaterThan(0));
    expect(screenText()).toContain(label('ops_errors.review_changed'));
    expect(screenText()).not.toContain(label('reviews.toast_hidden'));
    expect(writes()).toEqual([
      ['POST', visibility, { p_review_id: 'review', p_visible: false, p_expected_visible: true }],
    ]);
  });

  it.each(['admin', 'super_admin'] as const)('%s changes only the selected review’s website flag', async role => {
    await open(Reviews, role);
    await actOnRow('reviews.action_feature');
    await waitFor(() => expect(screenText()).toContain(label('reviews.toast_featured')));
    await actOnRow('reviews.action_unfeature');
    await waitFor(() => expect(screenText()).toContain(label('reviews.toast_unfeatured')));
    expect(writes()).toEqual([
      ['PATCH', '/rest/v1/reviews?id=eq.review', { is_featured: true }],
      ['PATCH', '/rest/v1/reviews?id=eq.review', { is_featured: false }],
    ]);
  });
});

describe('/fraud', () => {
  const resolve = '/rest/v1/rpc/ops_resolve_fraud_alert';

  beforeEach(() => {
    backend.onPath('/rest/v1/fraud_alerts', () => json([{
      id: 'alert', user_id: 'rider', alert_type: 'otro', severity: 'low',
      details: {}, resolved: false, created_at: at,
    }]));
  });

  function resolvedOnServer(result: { success: true } | { error: string }) {
    backend.onPath(resolve, () => {
      backend.onPath('/rest/v1/fraud_alerts', () => json([]));
      return json(result);
    });
  }

  it.each(moderators)('%s discards a draft and resolves once with the final note', async role => {
    resolvedOnServer({ success: true });
    await open(Fraud, role);
    await actOnRow('fraud.resolve');
    const placeholder = label('fraud.resolve_note_placeholder');
    await typeInto(getField(placeholder), 'Borrador');
    await press(getButton(label('fraud.cancel')));
    expect(writes()).toEqual([]);
    await actOnRow('fraud.resolve');
    expect(getField(placeholder).value).toBe('');
    await typeInto(getField(placeholder), '  Caso comprobado  ');
    await press(getButton(label('fraud.mark_resolved')));
    await waitFor(() => expect(screenText()).toContain(label('fraud.empty_unresolved_title')));
    expect(screenText()).toContain(label('fraud.toast_resolved'));
    const reads = backend.requests.filter(req => req.path.startsWith('/rest/v1/fraud_alerts'));
    expect(reads.map(req => new URLSearchParams(req.path.split('?')[1]).get('resolved')))
      .toEqual(['eq.false', 'eq.false']);
    expect(writes()).toEqual([['POST', resolve, { p_alert_id: 'alert', p_note: 'Caso comprobado' }]]);
  });

  it('operator sees a concurrent resolution, closes the dialog and refreshes without retrying', async () => {
    resolvedOnServer({ error: 'already_resolved' });
    await open(Fraud, 'operator');
    await actOnRow('fraud.resolve');
    await press(getButton(label('fraud.mark_resolved')));
    await waitFor(() => expect(screenText()).toContain(label('fraud.empty_unresolved_title')));
    expect(screenText()).toContain(label('ops_errors.already_resolved'));
    expect(screenText()).not.toContain(label('fraud.toast_resolved'));
    expect(queryAllButtons(label('fraud.mark_resolved'))).toHaveLength(0);
    expect(writes()).toEqual([['POST', resolve, { p_alert_id: 'alert', p_note: null }]]);
  });

  // TG-262: a resolution that finishes after the tab changed refreshes the tab on screen.
  it.each([
    ['success', { success: true }],
    ['stale', { error: 'already_resolved' }],
  ] as const)('%s refresh after a delayed resolution reads the tab now selected', async (_kind, result) => {
    let finish!: () => void;
    const answered = new Promise<void>(done => { finish = done; });
    backend.onPath(resolve, async () => {
      await answered;
      return json(result);
    });
    await open(Fraud, 'operator');
    await actOnRow('fraud.resolve');
    await press(getButton(label('fraud.mark_resolved')));
    await press(getButton(label('fraud.filter_label_all')));
    finish();
    await waitFor(() => expect(queryAllButtons(label('fraud.mark_resolved'))).toHaveLength(0));
    await waitFor(() => {
      const reads = backend.requests.filter(req => req.path.startsWith('/rest/v1/fraud_alerts'));
      expect(reads.map(req => new URLSearchParams(req.path.split('?')[1]).get('resolved')))
        .toEqual(['eq.false', null, null]);
    });
    expect(getButton(label('fraud.filter_label_all')).getAttribute('aria-pressed')).toBe('true');
    expect(writes()).toEqual([['POST', resolve, { p_alert_id: 'alert', p_note: null }]]);
  });

  it('a resolution that finishes after unmount starts no follow-up read', async () => {
    let finish!: () => void;
    const answered = new Promise<void>(done => { finish = done; });
    backend.onPath(resolve, async () => {
      await answered;
      return json({ success: true });
    });
    panel.role = 'operator';
    const screen = await renderScreen(() => <AdminToastProvider><Fraud /></AdminToastProvider>);
    await actOnRow('fraud.resolve');
    await press(getButton(label('fraud.mark_resolved')));
    await screen.unmount();
    finish();
    await new Promise(done => setTimeout(done, 20));
    const reads = backend.requests.filter(req => req.path.startsWith('/rest/v1/fraud_alerts'));
    expect(reads).toHaveLength(1);
    expect(writes()).toEqual([['POST', resolve, { p_alert_id: 'alert', p_note: null }]]);
  });
});

describe('/cancellations/[id]', () => {
  it.each(moderators)('%s confirms a warning and reverses the refreshed sanction', async role => {
    let status = 'pending';
    backend.onPath('/rest/v1/cancellation_reviews', req => restRowsResponse(req, [{
      id: 'case', driver_id: 'driver', customer_id: 'rider', risk_score: 70, ride_ids: [], signals: {},
      status, sanction_type: status === 'sanctioned' ? 'warning' : null,
    }]));
    backend.onPath('/rest/v1/driver_profiles', () => json([]));
    backend.onPath('/rest/v1/users', () => json([]));
    backend.onPath('/rest/v1/rpc/apply_collusion_sanction', () => {
      status = 'sanctioned';
      return json({ success: true });
    });
    backend.onPath('/rest/v1/rpc/reverse_collusion_sanction', () => {
      status = 'reviewed';
      return json({ success: true });
    });
    await open(Cancellation, role);
    const warning = label('cancellations.action_warning');
    const reverse = label('cancellations.action_reverse');
    await press(await waitFor(() => getButton(warning)));
    await typeInto(getField(label('cancellations.notes_placeholder')), '  Primer aviso  ');
    expect(writes()).toEqual([]);
    await press(getButton(label('common.confirm')));
    await press(await waitFor(() => getButton(reverse)));
    expect(queryAllButtons(warning)).toHaveLength(0);
    expect(writes()).toHaveLength(1);
    await press(getButton(label('common.confirm')));
    await waitFor(() => getButton(warning));
    expect(queryAllButtons(reverse)).toHaveLength(0);
    expect(screenText()).toContain(label('cancellations.reversed'));
    expect(writes()).toEqual([
      ['POST', '/rest/v1/rpc/apply_collusion_sanction', {
        p_review_id: 'case', p_level: 'warning', p_notes: 'Primer aviso', p_admin_id: 'staff',
      }],
      ['POST', '/rest/v1/rpc/reverse_collusion_sanction', { p_review_id: 'case', p_admin_id: 'staff' }],
    ]);
  });
});
