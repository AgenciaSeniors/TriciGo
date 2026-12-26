// TG-155 review cycle 2 (B1, R1, R2): on /support a result that started before a newer change to
// the same ticket never undoes that change, and an old tray answer never replaces a newer one.
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AppError, caseOpsService, supportService } from '@tricigo/api';
import type { SupportTicket, TicketMessage, TicketStatus } from '@tricigo/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/support',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: unknown }) => <a href={href}>{children as never}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

import SupportPage from '@/app/support/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const mk = (id: string, subject: string, status: TicketStatus): SupportTicket => ({
  id, user_id: '11111111-1111-4111-8111-111111111111', subject, description: `Detalle ${subject}`, category: 'ride_issue',
  priority: 'normal', status, ride_id: null, created_at: '2026-12-10T15:00:00Z',
  updated_at: '2026-12-10T15:00:00Z', assigned_to: null, requester: null,
} as unknown as SupportTicket);
const A_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const C_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const msg = (ticket: string, text: string, isAdmin = false): TicketMessage => ({
  id: `${ticket}-${text}`, ticket_id: ticket, sender_id: 'x', message: text, is_admin: isAdmin, created_at: '2026-12-10T15:05:00Z',
} as unknown as TicketMessage);

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((r, j) => { resolve = r; reject = j; });
  return { promise, resolve, reject };
}

beforeEach(async () => {
  vi.restoreAllMocks();
  Element.prototype.scrollIntoView = () => {};
  const backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
});

const Support = () => <AdminToastProvider><SupportPage /></AdminToastProvider>;
const replyField = () => getField('Respuesta') as HTMLInputElement;
const open = async (subject: string) => { await press(getButton(new RegExp(subject))); };
const back = async () => { await press(getButton('Volver a la bandeja')); };
const detail = () => document.querySelector('[data-testid="support-detail"]')!;
const trayRow = (subject: string) =>
  [...document.querySelectorAll('[data-testid="support-tray"] li')].find((li) => li.textContent?.includes(subject));
const buttonsNamed = (name: string) =>
  [...detail().querySelectorAll('button')].filter((b) => b.textContent?.trim() === name);
const countIn = (text: string, needle: string) => text.split(needle).length - 1;

describe('support: a late reply never undoes a later status change (B1)', () => {
  for (const [button, status, label] of [['Resolver', 'resolved', 'Resuelto'], ['Cerrar', 'closed', 'Cerrado']] as const) {
    it(`keeps «${label}» when the reply ends after ${button} was confirmed`, async () => {
      const A = mk(A_ID, 'Ticket uno', 'in_progress');
      vi.spyOn(supportService, 'getAllTickets').mockResolvedValue([A]);
      vi.spyOn(supportService, 'getMessages').mockResolvedValue([]);
      vi.spyOn(supportService, 'getTicket').mockResolvedValue({ ...A, status });
      const send = deferred<{ message: TicketMessage; status: TicketStatus }>();
      vi.spyOn(caseOpsService, 'replyTicket').mockImplementation(() => send.promise);
      const update = vi.spyOn(caseOpsService, 'updateTicket').mockResolvedValue(undefined);
      await renderScreen(Support);
      await waitFor(() => expect(screenText()).toContain('Ticket uno'));
      await open('Ticket uno');
      await typeInto(replyField(), 'late reply');
      await press(getButton('Enviar'));
      await press(getButton(button));
      expect(update).toHaveBeenCalledWith(A_ID, status, 'in_progress');
      await waitFor(() => expect(detail().textContent).toContain(label));
      await act(async () => {
        send.resolve({ message: msg(A_ID, 'late reply', true), status: 'in_progress' });
        await send.promise;
      });
      await act(async () => { await Promise.resolve(); });
      expect(trayRow('Ticket uno')?.textContent).toContain(label);
      expect(trayRow('Ticket uno')?.textContent).not.toContain('En progreso');
      expect(detail().textContent).toContain(label);
      expect(detail().textContent).not.toContain('En progreso');
      expect(buttonsNamed(button)).toHaveLength(0);
      expect(countIn(detail().textContent ?? '', 'late reply')).toBe(1);
      expect(replyField().value).toBe('');
    });
  }

  it('still moves an open ticket to in progress when nothing newer happened', async () => {
    const A = mk(A_ID, 'Ticket uno', 'open');
    vi.spyOn(supportService, 'getAllTickets').mockResolvedValue([A]);
    vi.spyOn(supportService, 'getMessages').mockResolvedValue([]);
    vi.spyOn(caseOpsService, 'replyTicket').mockResolvedValue({ message: msg(A_ID, 'hola', true), status: 'in_progress' });
    await renderScreen(Support);
    await waitFor(() => expect(screenText()).toContain('Ticket uno'));
    await open('Ticket uno');
    await typeInto(replyField(), 'hola');
    await press(getButton('Enviar'));
    await waitFor(() => expect(trayRow('Ticket uno')?.textContent).toContain('En progreso'));
    expect(detail().textContent).toContain('En progreso');
  });
});

describe('support: a late read never drops a confirmed reply (R1)', () => {
  for (const order of ['reply first', 'read first'] as const) {
    it(`shows the reply exactly once when the ${order === 'reply first' ? 'reply' : 'read'} ends first`, async () => {
      const A = mk(A_ID, 'Ticket uno', 'in_progress');
      vi.spyOn(supportService, 'getAllTickets').mockResolvedValue([A]);
      const second = deferred<TicketMessage[]>();
      let calls = 0;
      vi.spyOn(supportService, 'getMessages').mockImplementation(async () => (++calls === 1 ? [] : second.promise));
      const send = deferred<{ message: TicketMessage; status: TicketStatus }>();
      vi.spyOn(caseOpsService, 'replyTicket').mockImplementation(() => send.promise);
      await renderScreen(Support);
      await waitFor(() => expect(screenText()).toContain('Ticket uno'));
      await open('Ticket uno');
      await typeInto(replyField(), 'confirmed reply');
      await press(getButton('Enviar'));
      await back();
      await open('Ticket uno');
      const endSend = async () => act(async () => {
        send.resolve({ message: msg(A_ID, 'confirmed reply', true), status: 'in_progress' });
        await send.promise;
      });
      const endRead = async () => act(async () => { second.resolve([msg(A_ID, 'older user message')]); await second.promise; });
      if (order === 'reply first') { await endSend(); await endRead(); } else { await endRead(); await endSend(); }
      const text = detail().textContent ?? '';
      expect(countIn(text, 'confirmed reply')).toBe(1);
      expect(text).toContain('older user message');
    });
  }

  it('does not repeat a reply that the late read already includes', async () => {
    const A = mk(A_ID, 'Ticket uno', 'in_progress');
    vi.spyOn(supportService, 'getAllTickets').mockResolvedValue([A]);
    const second = deferred<TicketMessage[]>();
    let calls = 0;
    vi.spyOn(supportService, 'getMessages').mockImplementation(async () => (++calls === 1 ? [] : second.promise));
    vi.spyOn(caseOpsService, 'replyTicket').mockResolvedValue({ message: msg(A_ID, 'confirmed reply', true), status: 'in_progress' });
    await renderScreen(Support);
    await waitFor(() => expect(screenText()).toContain('Ticket uno'));
    await open('Ticket uno');
    await typeInto(replyField(), 'confirmed reply');
    await press(getButton('Enviar'));
    await back();
    await open('Ticket uno');
    await act(async () => { second.resolve([msg(A_ID, 'confirmed reply', true)]); await second.promise; });
    expect(countIn(detail().textContent ?? '', 'confirmed reply')).toBe(1);
  });
});

describe('support: tray answers follow the current tab (R2)', () => {
  it('a late ticket_changed after a tab change keeps the new tab and the open ticket', async () => {
    const A = mk(A_ID, 'Ticket uno', 'open');
    const C = mk(C_ID, 'Ticket tres', 'resolved');
    const list = vi.spyOn(supportService, 'getAllTickets').mockImplementation(async (p) =>
      (p?.status === 'resolved' ? [C] : [A]));
    vi.spyOn(supportService, 'getMessages').mockImplementation(async (id: string) => [msg(id, `mensaje ${id.slice(0, 4)}`)]);
    const update = deferred<void>();
    vi.spyOn(caseOpsService, 'updateTicket').mockImplementation(() => update.promise);
    await renderScreen(Support);
    await waitFor(() => expect(screenText()).toContain('Ticket uno'));
    await open('Ticket uno');
    await press(getButton('Resolver'));
    await press(getButton(/^Resueltos/));
    await waitFor(() => expect(trayRow('Ticket tres')).toBeTruthy());
    await open('Ticket tres');
    await waitFor(() => expect(detail().textContent).toContain('mensaje cccc'));
    await act(async () => {
      update.reject(new AppError('changed', 'ticket_changed', 409));
      await update.promise.catch(() => {});
    });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const statuses = list.mock.calls.map((c) => c[0]?.status);
    expect(statuses.filter((s) => s === 'open')).toHaveLength(1);
    expect(trayRow('Ticket uno')).toBeUndefined();
    expect(trayRow('Ticket tres')).toBeTruthy();
    expect(detail().querySelector('h2')?.textContent).toBe('Ticket tres');
  });

  it('a recovery on the same tab reloads it with that tab', async () => {
    const A = mk(A_ID, 'Ticket uno', 'open');
    const list = vi.spyOn(supportService, 'getAllTickets').mockResolvedValue([A]);
    vi.spyOn(supportService, 'getMessages').mockResolvedValue([]);
    vi.spyOn(caseOpsService, 'updateTicket').mockRejectedValue(new AppError('changed', 'ticket_changed', 409));
    await renderScreen(Support);
    await waitFor(() => expect(screenText()).toContain('Ticket uno'));
    await open('Ticket uno');
    await press(getButton('Resolver'));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(list.mock.calls.map((c) => c[0]?.status)).toEqual(['open', 'open']);
  });

  it('an older list answer never replaces a newer one', async () => {
    const A = mk(A_ID, 'Ticket uno', 'open');
    const C = mk(C_ID, 'Ticket tres', 'resolved');
    const firstOpen = deferred<SupportTicket[]>();
    vi.spyOn(supportService, 'getAllTickets').mockImplementation(async (p) =>
      (p?.status === 'resolved' ? [C] : firstOpen.promise));
    vi.spyOn(supportService, 'getMessages').mockResolvedValue([]);
    await renderScreen(Support);
    await press(getButton(/^Resueltos/));
    await waitFor(() => expect(trayRow('Ticket tres')).toBeTruthy());
    await act(async () => { firstOpen.resolve([A]); await firstOpen.promise; });
    expect(trayRow('Ticket uno')).toBeUndefined();
    expect(trayRow('Ticket tres')).toBeTruthy();
  });
});
