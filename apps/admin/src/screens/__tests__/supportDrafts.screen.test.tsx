// TG-15. Mount the real tray and reply composer with two fictional requesters.
import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import Support from '@/app/support/page';
import { at, deferred, params } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'staff', loading: false }) }));

const roles = ['operator', 'marketing', 'admin', 'super_admin'] as const;
const label = (key: string) => tr('support.' + key, { ns: 'admin' });
const field = () => getField(label('reply_aria'));
const send = () => getButton(label('send'));
const writes = () => backend.requests.filter(r => r.method !== 'GET' && r.method !== 'HEAD')
  .map(r => [r.method, r.path, r.body]);
const message = (id: string) => ({
  id: 'question-' + id, ticket_id: id, message: 'Pregunta ' + id, is_admin: false, created_at: at,
});
let backend: FakeSupabase;

beforeEach(() => {
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/support_tickets', () => json(['A', 'B'].map(id => ({
    id, user_id: 'rider-' + id, status: 'open', subject: 'Consulta ' + id,
    category: 'other', priority: 'normal', created_at: at,
  }))));
  backend.onPath('/rest/v1/ticket_messages', req => {
    const filter = params(req).get('ticket_id');
    if (filter !== 'eq.A' && filter !== 'eq.B') throw new Error('Expected one selected ticket');
    return json([message(filter.slice(3))]);
  });
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', req => json({
    status: 'in_progress',
    message: { id: 'reply', message: (req.body as { p_message: string }).p_message, is_admin: true, created_at: at },
  }));
  return () => { HTMLElement.prototype.scrollIntoView = original; };
});

async function select(id: 'A' | 'B') {
  await press(await waitFor(() => getButton(new RegExp('Consulta ' + id))));
  await waitFor(() => expect(screenText()).toContain('Pregunta ' + id));
  expect([...document.querySelectorAll('h2')].map(h => h.textContent)).toContain('Consulta ' + id);
}

async function openFirst(role: PanelRole) {
  panel.role = role;
  await renderScreen(() => <AdminToastProvider><Support /></AdminToastProvider>);
  await select('A');
}

it.each(roles)('%s starts a fresh reply after switching tickets', async role => {
  await openFirst(role);
  await select('B');
  expect(screenText()).not.toContain('Pregunta A');
  expect(field().value).toBe('');
  expect(isDisabled(send())).toBe(true);
  expect(writes()).toEqual([]);

  await typeInto(field(), '  Para B  ');
  await press(send());
  await waitFor(() => expect(screenText()).toContain('Para B'));
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'B', p_message: 'Para B' }],
  ]);
  expect(field().value).toBe('');
  await select('A');
  expect(screenText()).not.toContain('Pregunta B');
  expect(screenText()).not.toContain('Para B');
  expect(writes()).toHaveLength(1);
});

it.each(roles)('%s can answer B while A is sending, even when B finishes first', async role => {
  const pendingA = deferred();
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', req => {
    const { p_ticket_id } = req.body as { p_ticket_id: string };
    return p_ticket_id === 'A' ? pendingA.promise : json({
      status: 'in_progress',
      message: { ...message('B'), id: 'reply-B', message: 'Para B', is_admin: true },
    });
  });
  await openFirst(role);
  await typeInto(field(), 'Para A');
  await press(send());
  await waitFor(() => expect(writes()).toHaveLength(1));
  await select('B');
  await typeInto(field(), 'Para B');
  expect(isDisabled(send())).toBe(false);
  await press(send());
  await waitFor(() => expect(screenText()).toContain('Para B'));
  expect(field().value).toBe('');
  await typeInto(field(), 'Otro texto');
  await act(async () => pendingA.release(json({
    status: 'in_progress',
    message: { ...message('A'), id: 'reply-A', message: 'Para A', is_admin: true },
  })));
  await flush();
  expect(field().value).toBe('Otro texto');
  expect(screenText()).toContain('Para B');
  expect(screenText()).not.toContain('Para A');
  await select('A');
  expect(field().value).toBe('');
  expect(screenText()).toContain('Para A');
  expect(screenText()).not.toContain('Para B');
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'A', p_message: 'Para A' }],
    ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'B', p_message: 'Para B' }],
  ]);
});
