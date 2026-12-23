// TG-252. An action on a dispute that finishes after the operator picked another dispute must only
// change the dispute it was started for: the new selection and its form stay as they are.
import Disputes from '@/app/disputes/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { beforeEach, expect, it, vi } from 'vitest';
import { flush, getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import { deferred, serve } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'staff', loading: false }) }));

const label = (key: string) => tr('admin:disputes.' + key);
const openTray = () => renderScreen(() => <AdminToastProvider><Disputes /></AdminToastProvider>);

function dispute(id: string, n: number) {
  return {
    id, status: 'open', ride_id: 'ride-' + id, description: 'Case ' + id,
    reason: 'wrong_route', priority: 'high', assigned_to: null, admin_notes: null,
    created_at: new Date(Date.UTC(2026, 10, n, 12)).toISOString(),
  };
}
const AAA = dispute('AAA', 1);
const BBB = dispute('BBB', 2);

const select = (id: string) => press(getButton(new RegExp('ride-' + id)));
const amountField = () => getField('0');
const resolveNotesField = () => getField(label('resolve_notes_placeholder'));
const adminNotesField = () => getField(label('admin_notes_placeholder'));

let backend: FakeSupabase;
let rpcCalls: { rpc: string; body: Record<string, unknown> }[];

/** Hold the next call of `rpc` until the test releases it; any later call answers at once. */
function holdRpc(rpc: string) {
  const held = deferred();
  let first = true;
  backend.onPath('/rest/v1/rpc/' + rpc, async (req: FakeRequest) => {
    rpcCalls.push({ rpc, body: (req.body ?? {}) as Record<string, unknown> });
    if (first) { first = false; return held.promise; }
    return json({});
  });
  return held;
}

beforeEach(async () => {
  panel.role = 'operator';
  backend = installFakeSupabase();
  rpcCalls = [];
  serve(backend, 'ride_disputes', [AAA, BBB]);
  backend.onPath('/rest/v1/ride_dispute_escalations', req => restRowsResponse(req, []));
  await openTray();
});

/** Select BBB and type a refund draft for it, as in the Jira steps. */
async function draftForBBB() {
  await select(BBB.id);
  expect(screenText()).toContain(BBB.description);
  await typeInto(amountField(), '237');
  await typeInto(resolveNotesField(), 'For BBB');
}

function expectBBBDraftKept() {
  expect(screenText()).toContain(BBB.description);
  expect(screenText()).not.toContain(AAA.description);
  expect(amountField().value).toBe('237');
  expect(resolveNotesField().value).toBe('For BBB');
}

it('Jira steps: a late assignment of AAA leaves BBB and its refund draft on screen', async () => {
  const take = holdRpc('ops_update_dispute');
  await select(AAA.id);
  await press(getButton(label('assign_to_me')));
  expect(rpcCalls.map(c => c.body.p_dispute_id)).toEqual(['AAA']);
  await draftForBBB();
  take.release(json({}));
  await flush();
  expectBBBDraftKept();
  expect(screenText()).toContain(label('toast_assigned'));
  // Going back to AAA shows its own, empty form: nothing of BBB's draft.
  await select(AAA.id);
  expect(screenText()).toContain(AAA.description);
  expect(amountField().value).toBe('');
  expect(resolveNotesField().value).toBe('');
});

it('a late note save of AAA keeps BBB and its notes draft, and AAA keeps the saved notes', async () => {
  const save = holdRpc('ops_update_dispute');
  await select(AAA.id);
  await typeInto(adminNotesField(), 'Note AAA');
  await press(getButton(label('save_notes')));
  expect(rpcCalls.map(c => [c.body.p_dispute_id, c.body.p_notes])).toEqual([['AAA', 'Note AAA']]);
  await draftForBBB();
  await typeInto(adminNotesField(), 'Draft BBB');
  save.release(json({}));
  await flush();
  expectBBBDraftKept();
  expect(adminNotesField().value).toBe('Draft BBB');
  expect(screenText()).toContain(label('toast_notes_saved'));
  await select(AAA.id);
  expect(adminNotesField().value).toBe('Note AAA');
});

it('a late refund proposal for AAA keeps BBB selected with its draft', async () => {
  const escalate = holdRpc('ops_escalate_dispute');
  await select(AAA.id);
  await typeInto(amountField(), '100');
  await typeInto(resolveNotesField(), 'For AAA');
  await press(getButton(label('escalate_button')));
  expect(rpcCalls.map(c => [c.body.p_dispute_id, c.body.p_suggested_trc])).toEqual([['AAA', 100]]);
  await draftForBBB();
  escalate.release(json({ escalation_id: 'esc-AAA' }));
  await flush();
  expectBBBDraftKept();
  expect(screenText()).toContain(label('toast_escalated'));
});

it('a late refused assignment of AAA leaves BBB untouched', async () => {
  const take = holdRpc('ops_update_dispute');
  await select(AAA.id);
  await press(getButton(label('assign_to_me')));
  await draftForBBB();
  take.release(json({ error: 'dispute_changed' }));
  await flush();
  expectBBBDraftKept();
});

it('a late failed note save of AAA leaves BBB untouched', async () => {
  const save = holdRpc('ops_update_dispute');
  await select(AAA.id);
  await typeInto(adminNotesField(), 'Note AAA');
  await press(getButton(label('save_notes')));
  await draftForBBB();
  save.release(json({ message: 'Notes failed' }, { status: 400 }));
  await flush();
  expectBBBDraftKept();
  expect(adminNotesField().value).toBe('');
});

it('without a selection change the assignment still updates the selected dispute', async () => {
  const take = holdRpc('ops_update_dispute');
  await select(AAA.id);
  await press(getButton(label('assign_to_me')));
  take.release(json({}));
  await flush();
  expect(screenText()).toContain(AAA.description);
  expect(queryAllButtons(label('assign_to_me'))).toHaveLength(0);
  expect(screenText()).toContain(label('toast_assigned'));
});

it('without a selection change a refund proposal closes the dispute it was sent for', async () => {
  const escalate = holdRpc('ops_escalate_dispute');
  await select(AAA.id);
  await typeInto(amountField(), '100');
  await typeInto(resolveNotesField(), 'For AAA');
  await press(getButton(label('escalate_button')));
  escalate.release(json({ escalation_id: 'esc-AAA' }));
  await flush();
  expect(screenText()).toContain(label('pick_title'));
  expect(screenText()).toContain(label('toast_escalated'));
});
