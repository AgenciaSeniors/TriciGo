// TG-15, support desk. Only the signed-in identity and the HTTP responses are
// fixtures. The real pages, capability checks and services choose the requests.
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getField, getSelect, isDisabled, press, queryAllButtons,
  renderScreen, screenText, selectOption, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import { formatTRC } from '@tricigo/utils';
import Disputes from '@/app/disputes/page';
import Support from '@/app/support/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ userId: 'staff', loading: false }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const label = (key: string) => tr(key, { ns: 'admin' });
const at = '2026-12-02T12:00:00Z';
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

// Include every write so a second RPC or a direct table update also fails the test.
function writes() {
  return backend.requests.filter(req => req.method !== 'GET' && req.method !== 'HEAD')
    .map(req => [req.method, req.path, req.body]);
}

describe('/support', () => {
  beforeEach(() => {
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = vi.fn();
    backend.onPath('/rest/v1/support_tickets', () => json([{
      id: 'ticket', user_id: 'rider', status: 'open', subject: 'Consulta de prueba',
      category: 'other', priority: 'normal', created_at: at,
    }]));
    backend.onPath('/rest/v1/ticket_messages', () => json([{
      id: 'question', message: '¿Qué pasó con el viaje?', is_admin: false, created_at: at,
    }]));
    return () => { HTMLElement.prototype.scrollIntoView = original; };
  });

  async function openTicket(role: PanelRole) {
    panel.role = role;
    await renderScreen(() => <AdminToastProvider><Support /></AdminToastProvider>);
    await press(await waitFor(() => getButton(/Consulta de prueba/)));
    await waitFor(() => expect(screenText()).toContain('¿Qué pasó con el viaje?'));
  }

  it.each(['marketing', 'operator', 'admin', 'super_admin'] as const)(
    '%s replies once, then closes against the status returned with the reply', async role => {
      backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => json({
        status: 'in_progress',
        message: { id: 'reply', message: 'El viaje terminó.', is_admin: true, created_at: at },
      }));
      backend.onPath('/rest/v1/rpc/ops_update_ticket', () => json({ success: true }));
      await openTicket(role);
      const input = getField(label('support.reply_aria'));
      await typeInto(input, '   ');
      expect(isDisabled(getButton(label('support.send')))).toBe(true);
      await typeInto(input, '  El viaje terminó.  ');
      await press(getButton(label('support.send')));
      await waitFor(() => expect(screenText()).toContain('El viaje terminó.'));
      expect(input.value).toBe('');
      await press(getButton(label('support.btn_close')));
      await waitFor(() => expect(screenText()).toContain(label('support.toast_status_updated')));
      expect(queryAllButtons(label('support.btn_close'))).toHaveLength(0);
      expect(writes()).toEqual([
        ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'ticket', p_message: 'El viaje terminó.' }],
        ['POST', '/rest/v1/rpc/ops_update_ticket', {
          p_ticket_id: 'ticket', p_status: 'closed', p_expected_status: 'in_progress',
        }],
      ]);
    },
  );

  it('refreshes the open tray when someone else already handled the ticket', async () => {
    await openTicket('operator');
    backend.onPath('/rest/v1/support_tickets', () => json([]));
    backend.onPath('/rest/v1/rpc/ops_update_ticket', () => json({ error: 'ticket_changed' }));
    await press(getButton(label('support.btn_close')));
    await waitFor(() => expect(screenText()).toContain(label('support.empty_title')));
    expect(screenText()).toContain(label('ops_errors.ticket_changed'));
    expect(screenText()).not.toContain(label('support.toast_status_updated'));
    expect(queryAllButtons(label('support.btn_close'))).toHaveLength(0);
  });
});

describe('/disputes', () => {
  const dispute = {
    id: 'case', ride_id: 'test-ride', priority: 'normal', reason: 'wrong_fare',
    description: 'Revisar el recorrido', respondent_message: 'Hubo un desvío', created_at: at,
  };
  const proposal = {
    id: 'proposal', dispute_id: dispute.id, status: 'pending', resolution: 'partial_refund',
    suggested_trc: 125, reason: 'Ajuste por desvío', escalated_at: at,
  };

  async function openDispute(role: PanelRole, escalated = false) {
    panel.role = role;
    const status = escalated ? 'escalated' : 'open';
    const table = role === 'marketing' ? 'panel_ride_disputes' : 'ride_disputes';
    backend.onPath('/rest/v1/' + table, req =>
      json(req.path.includes('status=eq.' + status) ? [{ ...dispute, status }] : []));
    backend.onPath('/rest/v1/ride_dispute_escalations', req =>
      restRowsResponse(req, escalated ? [proposal] : []));
    await renderScreen(() => <AdminToastProvider><Disputes /></AdminToastProvider>);
    if (escalated) await press(getButton(label('disputes.filter_escalated')));
    await press(await waitFor(() => getButton(/Tarifa incorrecta/)));
    await waitFor(() => expect(screenText()).toContain(dispute.respondent_message));
    if (escalated) await waitFor(() => expect(screenText()).toContain(proposal.reason));
  }

  it('marketing sees both statements through the panel view, without case controls or escalation reads', async () => {
    await openDispute('marketing');
    expect(screenText()).toContain(dispute.description);
    expect(queryAllButtons(label('disputes.assign_to_me'))).toHaveLength(0);
    expect(document.querySelector('select, textarea, input')).toBeNull();
    expect(backend.requests.map(req => req.path.split('?')[0])).toEqual(['/rest/v1/panel_ride_disputes']);
    expect(writes()).toEqual([]);
  });

  it.each(['warning_issued', 'no_action'])('an operator takes the case and resolves with %s, dropping the previous amount', async resolution => {
    backend.onPath('/rest/v1/rpc/ops_update_dispute', () => json({ success: true }));
    backend.onPath('/rest/v1/rpc/ops_resolve_dispute_without_refund', () => json({ success: true }));
    await openDispute('operator');
    backend.onPath('/rest/v1/ride_disputes', () => json([]));
    await press(getButton(label('disputes.assign_to_me')));
    await waitFor(() => expect(screenText()).toContain(label('disputes.toast_assigned')));
    expect(queryAllButtons(label('disputes.assign_to_me'))).toHaveLength(0);
    await typeInto(getField('0'), '125');
    await selectOption(getSelect(''), resolution);
    expect(document.querySelector('input[type="number"]')).toBeNull();
    await typeInto(getField(label('disputes.resolve_notes_placeholder')), 'Sin cobro adicional');
    await press(getButton(label(resolution === 'no_action' ? 'disputes.deny_button' : 'disputes.resolve_button')));
    await waitFor(() => expect(screenText()).toContain(label('disputes.toast_resolved')));
    expect(writes()).toEqual([
      ['POST', '/rest/v1/rpc/ops_update_dispute', {
        p_dispute_id: dispute.id, p_action: 'take', p_expected_status: 'open', p_notes: null,
      }],
      ['POST', '/rest/v1/rpc/ops_resolve_dispute_without_refund', {
        p_dispute_id: dispute.id, p_resolution: resolution, p_expected_status: 'under_review', p_notes: 'Sin cobro adicional',
      }],
    ]);
  });

  it('an operator needs a positive amount and a reason, and sends only a proposal', async () => {
    backend.onPath('/rest/v1/rpc/ops_escalate_dispute', () => json({ escalation_id: proposal.id }));
    await openDispute('operator');
    await selectOption(getSelect(''), proposal.resolution);
    const submit = getButton(label('disputes.escalate_button'));
    expect(isDisabled(submit)).toBe(true);
    await typeInto(getField(label('disputes.resolve_notes_placeholder')), proposal.reason);
    await typeInto(getField('0'), '0');
    await press(submit);
    expect(screenText()).toContain(label('disputes.amount_invalid'));
    expect(writes()).toEqual([]);
    await typeInto(getField('0'), String(proposal.suggested_trc));
    backend.onPath('/rest/v1/ride_disputes', () => json([]));
    await press(submit);
    await waitFor(() => expect(screenText()).toContain(label('disputes.toast_escalated')));
    expect(screenText()).toContain(label('disputes.empty_title'));
    expect(writes()).toEqual([['POST', '/rest/v1/rpc/ops_escalate_dispute', {
      p_dispute_id: dispute.id, p_resolution: proposal.resolution, p_suggested_trc: proposal.suggested_trc,
      p_expected_status: 'open', p_reason: proposal.reason,
    }]]);
  });

  it('an operator sees a pending proposal but cannot pay it', async () => {
    await openDispute('operator', true);
    expect(screenText()).toContain(label('disputes.escalation_waiting'));
    expect(queryAllButtons(label('disputes.escalation_refund_button'))).toHaveLength(0);
    expect(writes()).toEqual([]);
  });

  it.each(['admin', 'super_admin'] as const)('%s confirms only the displayed proposal and amount', async role => {
    backend.onPath('/rest/v1/rpc/admin_refund_escalated_dispute', () => json({ refund_transaction_id: 'test-refund' }));
    await openDispute(role, true);
    expect(screenText()).toContain(formatTRC(proposal.suggested_trc));
    backend.onPath('/rest/v1/ride_disputes', () => json([]));
    await press(getButton(label('disputes.escalation_refund_button')));
    await waitFor(() => expect(screenText()).toContain(label('disputes.toast_resolved')));
    expect(screenText()).toContain(label('disputes.empty_title'));
    expect(writes()).toEqual([['POST', '/rest/v1/rpc/admin_refund_escalated_dispute', {
      p_escalation_id: proposal.id, p_expected_trc: proposal.suggested_trc,
    }]]);
  });

  it('drops the stale proposal on amount_changed without claiming a refund or retrying', async () => {
    backend.onPath('/rest/v1/rpc/admin_refund_escalated_dispute', () => json({ error: 'amount_changed' }));
    await openDispute('admin', true);
    backend.onPath('/rest/v1/ride_disputes', () => json([{ ...dispute, status: 'escalated', reason: 'wrong_route' }]));
    await press(getButton(label('disputes.escalation_refund_button')));
    await waitFor(() => getButton(/Ruta incorrecta/));
    expect(screenText()).toContain(label('ops_errors.amount_changed'));
    expect(screenText()).not.toContain(label('disputes.toast_resolved'));
    expect(queryAllButtons(label('disputes.escalation_refund_button'))).toHaveLength(0);
    expect(writes()).toHaveLength(1);
  });
});
