// TG-155 review (B1, B2): on /support the reply draft belongs to one ticket, and a late answer
// for ticket A (its messages, its sent reply, its status change) never changes ticket B.
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { caseOpsService, supportService } from '@tricigo/api';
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

const mk = (id: string, subject: string, description: string): SupportTicket => ({
  id, user_id: '11111111-1111-4111-8111-111111111111', subject, description, category: 'ride_issue',
  priority: 'normal', status: 'open', ride_id: null, created_at: '2026-12-10T15:00:00Z',
  updated_at: '2026-12-10T15:00:00Z', assigned_to: null, requester: null,
} as unknown as SupportTicket);
const A = mk('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Ticket uno', 'Detalle del uno');
const B = mk('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Ticket dos', 'Detalle del dos');
const msg = (ticket: string, text: string, isAdmin = false): TicketMessage => ({
  id: `${ticket}-${text}`, ticket_id: ticket, sender_id: 'x', message: text, is_admin: isAdmin, created_at: '2026-12-10T15:05:00Z',
} as unknown as TicketMessage);

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(async () => {
  vi.restoreAllMocks();
  Element.prototype.scrollIntoView = () => {};
  const backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
  vi.spyOn(supportService, 'getAllTickets').mockResolvedValue([A, B]);
});

const Support = () => <AdminToastProvider><SupportPage /></AdminToastProvider>;
const replyField = () => getField('Respuesta') as HTMLInputElement;
const open = async (subject: string) => { await press(getButton(new RegExp(subject))); };
const back = async () => { await press(getButton('Volver a la bandeja')); };

describe('support: one ticket at a time', () => {
  it('keeps a draft with its ticket, never in another one', async () => {
    vi.spyOn(supportService, 'getMessages').mockResolvedValue([]);
    await renderScreen(Support);
    await waitFor(() => expect(screenText()).toContain('Ticket dos'));
    await open('Ticket uno');
    await typeInto(replyField(), 'Draft A only');
    await back();
    await open('Ticket dos');
    await waitFor(() => expect(screenText()).toContain('Detalle del dos'));
    expect(replyField().value).toBe('');
    await back();
    await open('Ticket uno');
    await waitFor(() => expect(screenText()).toContain('Detalle del uno'));
    expect(replyField().value).toBe('Draft A only');
  });

  it("drops A's late messages when B is open", async () => {
    const readA = deferred<TicketMessage[]>();
    vi.spyOn(supportService, 'getMessages').mockImplementation(async (id: string) =>
      id === A.id ? readA.promise : [msg(B.id, 'Hola desde dos')]);
    await renderScreen(Support);
    await waitFor(() => expect(screenText()).toContain('Ticket dos'));
    await open('Ticket uno');
    await back();
    await open('Ticket dos');
    await waitFor(() => expect(screenText()).toContain('Hola desde dos'));
    await act(async () => { readA.resolve([msg(A.id, 'Mensaje del uno')]); await readA.promise; });
    expect(screenText()).toContain('Hola desde dos');
    expect(screenText()).not.toContain('Mensaje del uno');
  });

  it("A's late reply and status change leave B's messages, status and draft alone", async () => {
    vi.spyOn(supportService, 'getMessages').mockImplementation(async (id: string) =>
      id === A.id ? [] : [msg(B.id, 'Hola desde dos')]);
    const sendA = deferred<{ message: TicketMessage; status: TicketStatus }>();
    vi.spyOn(caseOpsService, 'replyTicket').mockImplementation(() => sendA.promise);
    const statusA = deferred<void>();
    vi.spyOn(caseOpsService, 'updateTicket').mockImplementation(() => statusA.promise);
    await renderScreen(Support);
    await waitFor(() => expect(screenText()).toContain('Ticket dos'));
    await open('Ticket uno');
    await typeInto(replyField(), 'Reply A only');
    await press(getButton('Enviar'));
    await press(getButton('Resolver'));
    await back();
    await open('Ticket dos');
    await waitFor(() => expect(screenText()).toContain('Hola desde dos'));
    await typeInto(replyField(), 'Draft B');
    await act(async () => {
      sendA.resolve({ message: msg(A.id, 'Reply A only', true), status: 'in_progress' });
      statusA.resolve();
      await sendA.promise; await statusA.promise;
    });
    const detail = document.querySelector('[data-testid="support-detail"]')!;
    expect(detail.textContent).not.toContain('Reply A only');
    expect(detail.textContent).toContain('Hola desde dos');
    expect(detail.textContent).not.toMatch(/En progreso|Resuelto/);
    expect(replyField().value).toBe('Draft B');
    expect(getButton(/Resolver/)).toBeTruthy();
  });
});

describe('support: empty tray (R4)', () => {
  const at = (key: string) => tr(key, { ns: 'admin' });
  const TABS = ['all', 'open', 'in_progress', 'waiting_user', 'resolved', 'closed'] as const;

  it('names the status of each empty tab', async () => {
    vi.mocked(supportService.getAllTickets).mockResolvedValue([]);
    await renderScreen(Support);
    const tray = () => document.querySelector('[data-testid="support-tray"]')!.textContent ?? '';
    const seen = new Set<string>();
    for (const tab of TABS) {
      await press(getButton(new RegExp(`^${at(`support.filter_${tab}`)}`)));
      const body = at(`support.empty_${tab}`);
      await waitFor(() => expect(tray()).toContain(body));
      seen.add(body);
    }
    expect(seen.size).toBe(TABS.length);
  });
});
