// TG-204 and TG-205. Switching between two support tickets: a draft stays with its own ticket,
// the conversation shown is always the selected ticket's, and a late answer for one ticket never
// changes another. The real page, service and capability checks run; only HTTP is faked.
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  flush, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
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
const message = (id: string, text = 'Pregunta ' + id) => ({
  id: 'question-' + id, ticket_id: id, message: text, is_admin: false, created_at: at,
});
const ticket = (id: string) => ({
  id, user_id: 'rider-' + id, status: 'open', subject: 'Consulta ' + id,
  category: 'other', priority: 'normal', created_at: at,
});
const heading = () => [...document.querySelectorAll('h2')].map(h => h.textContent);
const count = (text: string) => screenText().split(text).length - 1;
let backend: FakeSupabase;

beforeEach(() => {
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/support_tickets', () => json(['A', 'B'].map(ticket)));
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

afterEach(() => { window.history.replaceState(null, '', '/'); });

async function render() {
  await renderScreen(() => <AdminToastProvider><Support /></AdminToastProvider>);
}

async function select(id: 'A' | 'B') {
  await press(await waitFor(() => getButton(new RegExp('Consulta ' + id))));
  await waitFor(() => expect(screenText()).toContain('Pregunta ' + id));
  expect(heading()).toContain('Consulta ' + id);
}

async function openFirst(role: PanelRole) {
  panel.role = role;
  await render();
  await select('A');
}

async function pressEnter(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await flush();
}

// ── TG-204: drafts ──────────────────────────────────────────

it.each(roles)('%s does not carry a draft to a different requester', async role => {
  await openFirst(role);
  await typeInto(field(), 'Solo para A');
  await select('B');
  const draft = field().value;
  const enabled = !isDisabled(send());
  expect(writes()).toEqual([]);
  if (enabled) await press(send());
  expect({ draft, enabled, writes: writes() }).toEqual({ draft: '', enabled: false, writes: [] });
});

it('keeps each ticket\'s unsent text in memory and sends it only to its own ticket', async () => {
  await openFirst('operator');
  await typeInto(field(), 'Solo para A');
  await select('B');
  await typeInto(field(), 'Solo para B');
  await select('A');
  expect(field().value).toBe('Solo para A');
  await pressEnter(field());
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'A', p_message: 'Solo para A' }],
  ]);
  await waitFor(() => expect(field().value).toBe(''));
  await select('B');
  expect(field().value).toBe('Solo para B');
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
});

it('sends once on a double submit, with Enter and the button sharing one guard', async () => {
  const late = deferred();
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => late.promise);
  await openFirst('operator');
  await typeInto(field(), 'Una vez');
  await press(send());
  await press(getButton(label('sending')));
  await pressEnter(field());
  expect(writes()).toHaveLength(1);
  await act(async () => late.release(json({
    status: 'in_progress', message: { id: 'reply', ticket_id: 'A', message: 'Una vez', is_admin: true, created_at: at },
  })));
  await waitFor(() => expect(screenText()).toContain(label('toast_sent')));
  expect(writes()).toHaveLength(1);
  expect(count('Una vez')).toBe(1);
});

it('keeps the draft when the send fails', async () => {
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => json({ message: 'Fallo local' }, { status: 500 }));
  await openFirst('operator');
  await typeInto(field(), 'No se perdió');
  await press(send());
  await waitFor(() => expect(isDisabled(send())).toBe(false));
  expect(field().value).toBe('No se perdió');
  expect(screenText()).not.toContain(label('toast_sent'));
});

it('keeps a newer edit when the earlier send succeeds late', async () => {
  const late = deferred();
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => late.promise);
  await openFirst('operator');
  await typeInto(field(), 'Primera');
  await press(send());
  await typeInto(field(), 'Primera y más');
  await act(async () => late.release(json({
    status: 'in_progress', message: { id: 'reply', ticket_id: 'A', message: 'Primera', is_admin: true, created_at: at },
  })));
  await waitFor(() => expect(screenText()).toContain(label('toast_sent')));
  expect(field().value).toBe('Primera y más');
});

// ── TG-205: history ─────────────────────────────────────────

it('keeps the current thread when the first history read finishes last', async () => {
  panel.role = 'operator';
  const late = deferred();
  let started = false;
  backend.onPath('/rest/v1/ticket_messages', req => {
    if (params(req).get('ticket_id') === 'eq.B') return json([message('B')]);
    started = true;
    return late.promise;
  });
  await render();
  await press(await waitFor(() => getButton(/Consulta A/)));
  await waitFor(() => expect(started).toBe(true));
  await select('B');
  await act(async () => late.release(json([message('A')])));
  expect(writes()).toEqual([]);
  expect(screenText()).toContain('Pregunta B');
  expect(screenText()).not.toContain('Pregunta A');
});

it('shows the newest read of A after A, B, A when the first read of A finishes last', async () => {
  panel.role = 'operator';
  const first = deferred();
  let reads = 0;
  backend.onPath('/rest/v1/ticket_messages', req => {
    if (params(req).get('ticket_id') === 'eq.B') return json([message('B')]);
    reads += 1;
    return reads === 1 ? first.promise : json([message('A', 'Pregunta A nueva')]);
  });
  await render();
  await press(await waitFor(() => getButton(/Consulta A/)));
  await waitFor(() => expect(reads).toBe(1));
  await select('B');
  await press(getButton(/Consulta A/));
  await waitFor(() => expect(screenText()).toContain('Pregunta A nueva'));
  await act(async () => first.release(json([message('A', 'Pregunta A vieja')])));
  await flush();
  expect(screenText()).toContain('Pregunta A nueva');
  expect(screenText()).not.toContain('Pregunta A vieja');
});

it('does not keep the old conversation after a failed history read, and can retry', async () => {
  await openFirst('operator');
  backend.onPath('/rest/v1/ticket_messages', () => json({ message: 'Fallo local' }, { status: 503 }));
  await press(getButton(/Consulta B/));
  await waitFor(() => expect(screenText()).toContain('Fallo local'));
  expect(writes()).toEqual([]);
  expect(screenText()).not.toContain('Pregunta A');
  expect(screenText()).toContain(label('messages_error'));
  expect(screenText()).not.toContain(label('no_messages'));
  expect(heading()).toContain('Consulta B');

  backend.onPath('/rest/v1/ticket_messages', () => json([message('B')]));
  await press(getButton(label('retry')));
  await waitFor(() => expect(screenText()).toContain('Pregunta B'));
  expect(screenText()).not.toContain(label('messages_error'));
});

it('shows a sent reply when the history failed to load, keeps the error, and touches no other ticket', async () => {
  await openFirst('operator');
  backend.onPath('/rest/v1/ticket_messages', () => json({ message: 'Fallo local' }, { status: 503 }));
  await press(getButton(/Consulta B/));
  await waitFor(() => expect(screenText()).toContain('Fallo local'));
  await typeInto(field(), 'Confirmacion enviada B');
  await press(send());
  await waitFor(() => expect(screenText()).toContain(label('toast_sent')));
  await waitFor(() => expect(screenText()).toContain('Confirmacion enviada B'));
  expect(count('Confirmacion enviada B')).toBe(1);
  expect(field().value).toBe('');
  expect(screenText()).toContain(label('messages_error'));
  expect(screenText()).not.toContain(label('no_messages'));
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'B', p_message: 'Confirmacion enviada B' }],
  ]);
  expect(heading()).toContain('Consulta B');

  // A never shows B's reply, and a successful retry of B shows it once.
  backend.onPath('/rest/v1/ticket_messages', req => json([message(params(req).get('ticket_id')!.slice(3))]));
  await select('A');
  expect(screenText()).not.toContain('Confirmacion enviada B');
  await select('B');
  await waitFor(() => expect(screenText()).toContain('Confirmacion enviada B'));
  expect(count('Confirmacion enviada B')).toBe(1);
  expect(screenText()).not.toContain(label('messages_error'));
});

it('shows a reply confirmed while the history was loading when that read then fails', async () => {
  await openFirst('operator');
  const late = deferred();
  backend.onPath('/rest/v1/ticket_messages', () => late.promise);
  await press(getButton(/Consulta B/));
  expect(screenText()).toContain(label('messages_loading'));
  await typeInto(field(), 'Enviada mientras carga');
  await press(send());
  await waitFor(() => expect(screenText()).toContain(label('toast_sent')));
  await act(async () => late.release(json({ message: 'Fallo local' }, { status: 503 })));
  await waitFor(() => expect(screenText()).toContain('Fallo local'));
  expect(count('Enviada mientras carga')).toBe(1);
  expect(screenText()).toContain(label('messages_error'));
});

it('shows the loading state, not an empty conversation, while the history loads', async () => {
  panel.role = 'operator';
  const late = deferred();
  backend.onPath('/rest/v1/ticket_messages', () => late.promise);
  await render();
  await press(await waitFor(() => getButton(/Consulta A/)));
  expect(screenText()).toContain(label('messages_loading'));
  expect(screenText()).not.toContain(label('no_messages'));
  await act(async () => late.release(json([])));
  await waitFor(() => expect(screenText()).toContain(label('no_messages')));
});

it('drops a pending history read when the filter changes', async () => {
  panel.role = 'operator';
  const late = deferred();
  let started = false;
  backend.onPath('/rest/v1/ticket_messages', () => { started = true; return late.promise; });
  await render();
  await press(await waitFor(() => getButton(/Consulta A/)));
  await waitFor(() => expect(started).toBe(true));
  await press(getButton(label('filter_all')));
  await waitFor(() => expect(screenText()).toContain(label('pick_title')));
  await act(async () => late.release(json([message('A')])));
  await flush();
  expect(screenText()).not.toContain('Pregunta A');
  expect(screenText()).toContain(label('pick_title'));
});

it('does not open a linked ticket when a manual selection won', async () => {
  const linked = '11111111-1111-4111-8111-111111111111';
  window.history.replaceState(null, '', '/support?ticket=' + linked);
  const late = deferred();
  backend.onPath('/rest/v1/support_tickets', req =>
    params(req).get('id') === 'eq.' + linked ? late.promise : json(['A', 'B'].map(ticket)));
  panel.role = 'operator';
  await render();
  await select('B');
  await act(async () => late.release(json({ ...ticket(linked), subject: 'Consulta enlazada' })));
  await flush();
  expect(heading()).toContain('Consulta B');
  expect(screenText()).not.toContain('Consulta enlazada');
});

// ── TG-205: late actions ────────────────────────────────────

it('does not append a late reply from A to B, and keeps B\'s draft', async () => {
  const late = deferred();
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => late.promise);
  await openFirst('operator');
  await typeInto(field(), 'Respuesta para A');
  await press(send());
  await select('B');
  await typeInto(field(), 'Borrador de B');
  await act(async () => late.release(json({
    status: 'in_progress',
    message: { id: 'reply', ticket_id: 'A', message: 'Respuesta para A', is_admin: true, created_at: at },
  })));
  await waitFor(() => expect(screenText()).toContain(label('toast_sent')));
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'A', p_message: 'Respuesta para A' }],
  ]);
  expect(screenText()).not.toContain('Respuesta para A');
  expect(field().value).toBe('Borrador de B');
  expect(isDisabled(getButton(label('btn_close')))).toBe(false);
  await select('A');
  expect(field().value).toBe('');
});

it('shows a late reply once when the same ticket was reopened meanwhile', async () => {
  const late = deferred();
  const historyA = [message('A')];
  backend.onPath('/rest/v1/ticket_messages', req =>
    params(req).get('ticket_id') === 'eq.B' ? json([message('B')]) : json(historyA.slice()));
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => late.promise);
  await openFirst('operator');
  await typeInto(field(), 'Respuesta para A');
  await press(send());
  await select('B');
  await select('A');
  const reply = { id: 'reply', ticket_id: 'A', message: 'Respuesta para A', is_admin: true, created_at: at };
  historyA.push(reply);
  await act(async () => late.release(json({ status: 'in_progress', message: reply })));
  await waitFor(() => expect(screenText()).toContain('Respuesta para A'));
  await flush();
  expect(count('Respuesta para A')).toBe(1);
  expect(heading()).toContain('Consulta A');
});

it('does not change the open ticket when closing the previous one finishes late', async () => {
  const late = deferred();
  backend.onPath('/rest/v1/rpc/ops_update_ticket', () => late.promise);
  await openFirst('operator');
  await press(getButton(label('btn_close')));
  await select('B');
  await act(async () => late.release(json({ success: true })));
  await waitFor(() => expect(screenText()).toContain(label('toast_status_updated')));
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_update_ticket', {
      p_ticket_id: 'A', p_status: 'closed', p_expected_status: 'open',
    }],
  ]);
  expect(screenText()).toContain('Pregunta B');
  expect(isDisabled(getButton(label('btn_close')))).toBe(false);
});

it('does not dismiss another ticket when a late stale close comes back', async () => {
  const late = deferred();
  backend.onPath('/rest/v1/rpc/ops_update_ticket', () => late.promise);
  await openFirst('operator');
  await press(getButton(label('btn_close')));
  await select('B');
  await act(async () => late.release(json({ error: 'ticket_changed' })));
  await waitFor(() => expect(screenText()).toContain(tr('ops_errors.ticket_changed', { ns: 'admin' })));
  expect(heading()).toContain('Consulta B');
  expect(queryAllButtons(label('btn_close'))).toHaveLength(1);
});

it.each([
  ['closed', 'btn_close'],
  ['resolved', 'btn_resolve'],
] as const)('keeps %s when the earlier reply returns last', async (status, action) => {
  const late = deferred();
  backend.onPath('/rest/v1/support_tickets', req => json(
    params(req).get('status') === 'eq.in_progress' ? [{ ...ticket('A'), status: 'in_progress' }] : [],
  ));
  backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => late.promise);
  backend.onPath('/rest/v1/rpc/ops_update_ticket', () => json({ success: true }));
  panel.role = 'operator';
  await render();
  await press(getButton(label('filter_in_progress')));
  await select('A');
  await typeInto(field(), 'Respuesta pendiente');
  await press(send());
  await waitFor(() => expect(writes()).toHaveLength(1));
  await press(getButton(label(action)));
  await waitFor(() => expect(screenText()).toContain(label('toast_status_updated')));
  expect(writes()).toEqual([
    ['POST', '/rest/v1/rpc/ops_reply_ticket', { p_ticket_id: 'A', p_message: 'Respuesta pendiente' }],
    ['POST', '/rest/v1/rpc/ops_update_ticket', {
      p_ticket_id: 'A', p_status: status, p_expected_status: 'in_progress',
    }],
  ]);
  const row = () => getButton(/Consulta A/).textContent;
  const confirmed = row();
  expect(queryAllButtons(label(action))).toHaveLength(0);
  await act(async () => late.release(json({
    status: 'in_progress',
    message: { ...message('A', 'Respuesta pendiente'), id: 'reply', is_admin: true },
  })));
  await waitFor(() => expect(count('Respuesta pendiente')).toBe(1));
  expect.soft(row()).toBe(confirmed);
  expect(queryAllButtons(label(action))).toHaveLength(0);
  expect(writes()).toHaveLength(2);
});

it.each(['closed', 'resolved', 'other-ticket', 'failed-close'] as const)(
  'status after switching: %s', async mode => {
    const same = mode === 'closed' || mode === 'resolved';
    const late = deferred();
    backend.onPath('/rest/v1/rpc/ops_reply_ticket', () => late.promise);
    backend.onPath('/rest/v1/rpc/ops_update_ticket', () => mode === 'failed-close'
      ? json({ message: 'Unavailable' }, { status: 400 }) : json({ success: true }));
    if (same) {
      backend.onPath('/rest/v1/support_tickets', req => json(
        params(req).get('status') === 'eq.in_progress'
          ? ['A', 'B'].map(id => ({ ...ticket(id), status: 'in_progress' })) : [],
      ));
      panel.role = 'operator';
      await render();
      await press(getButton(label('filter_in_progress')));
      await select('A');
    } else {
      await openFirst('operator');
    }
    const row = (id: string) => getButton(new RegExp('Consulta ' + id)).textContent;
    const original = row('A');
    await typeInto(field(), 'Respuesta tardía para A');
    await press(send());
    await waitFor(() => expect(writes()).toHaveLength(1));
    if (mode === 'other-ticket') await select('B');
    await press(getButton(label(mode === 'resolved' ? 'btn_resolve' : 'btn_close')));
    await waitFor(() => expect(writes()).toHaveLength(2));
    if (mode !== 'failed-close') {
      await waitFor(() => expect(screenText()).toContain(label('toast_status_updated')));
    }
    if (mode !== 'other-ticket') await select('B');
    const confirmed = row('A');
    const other = row('B');
    if (same) expect(confirmed).toContain(tr('status_registry.support.' + mode, { ns: 'admin' }));
    else expect(confirmed).toBe(original);
    await act(async () => late.release(json({
      status: 'in_progress',
      message: { ...message('A', 'Respuesta tardía para A'), id: 'reply', is_admin: true },
    })));
    await waitFor(() => expect(screenText()).toContain(label('toast_sent')));
    expect(heading()).toContain('Consulta B');
    expect(row('B')).toBe(other);
    expect(count('Respuesta tardía para A')).toBe(0);
    expect(writes()).toHaveLength(2);
    if (same) expect(row('A')).toBe(confirmed);
    else expect(row('A')).toContain(tr('status_registry.support.in_progress', { ns: 'admin' }));
  },
);
