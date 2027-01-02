// ============================================================
// The money windows of the panel (TG-500): an answer that gets lost, and the button pressed again, move the
// money once. The server of these tests does what 00864 does with an id (supabase/tests/00864).
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupScreens, flush, getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '99999999-9999-4999-8999-999999999999';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ user: null, userId: '99999999-9999-4999-8999-999999999999', email: '', loading: false }),
}));

import DriverDetailPage from '@/app/drivers/[id]/page';
import UserDetailPage from '@/app/users/[id]/page';
import GiftsPage from '@/app/wallet/gifts/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const LOST = 'No llegó la respuesta y puede que ya esté hecho. Confirma otra vez: no se hace dos veces.';
const DONE = 'Este movimiento ya se hizo (500 TriciCoin a Rita P.). Cierra la ventana y revisa el saldo antes de hacer otro.';

let backend: FakeSupabase;
const ONCE = /Este ajuste ya había llegado y se hizo una sola vez\. Saldo después de ese ajuste: 1,500 TriciCoin\. Si querías otro igual, vuelve a enviarlo\./;
/** What moved, in order. */
let moved: Record<string, unknown>[];
/** The answers of the next sends do not come back: it was 'done', it 'never' arrived, or it was done and the page still 'waits'.
 *  Or they do later, when `release` says: the send 'arrives late' to the server, or is 'answered late'. */
let lose: ('done' | 'never' | 'waits' | 'arrives late' | 'answered late')[];
let late: (() => void)[];
const later = () => new Promise<void>((resolve) => { late.push(resolve); });
const release = async (nth: number) => { late[nth]!(); await flush(); };

const sent = (rpc: string) => backend.requests.filter((r) => r.path.endsWith(`/rpc/${rpc}`)).map((r) => r.body as Record<string, unknown>);
const ids = (rpc: string) => sent(rpc).map((body) => body.p_request_id);
const noAnswer = () => Promise.reject(new TypeError('Failed to fetch'));

function serveOnce(rpc: string, answer: () => object) {
  const receipts = new Map<unknown, { asked: string; answer: object }>();
  backend.onPath(`/rest/v1/rpc/${rpc}_keyed`, async (req) => {
    const { p_request_id: id, ...asked } = req.body as Record<string, unknown>;
    const lost = lose.shift();
    if (lost === 'never') return noAnswer();
    if (lost === 'arrives late') await later();
    const first = receipts.get(id);
    if (first && first.asked !== JSON.stringify(asked)) return json({ code: 'P0001', message: DONE, details: 'money_key_reused', hint: null }, { status: 400 });
    if (!first) {
      moved.push(asked);
      receipts.set(id, { asked: JSON.stringify(asked), answer: answer() });
    }
    if (lost === 'waits') return new Promise<Response>(() => {});
    if (lost === 'answered late') await later();
    return lost === 'done' ? noAnswer() : json({ ...receipts.get(id)!.answer, ...(first && { repeated: true }) });
  });
}

beforeEach(async () => {
  sessionStorage.clear();
  moved = [];
  lose = [];
  late = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onFunction('notify-business-movement', () => json({ ok: true }));
  backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{
    id: ID, full_name: 'Rita Pasajera', phone: '+5350000002', email: null, role: 'customer', level: 'bronce',
    is_active: true, preferred_language: 'es', created_at: '2026-07-01T12:00:00Z',
  }]));
  backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [{
    id: ID, user_id: USER_ID, status: 'approved', is_online: true, created_at: '2026-07-01T12:00:00Z', suspended_at: null, suspended_reason: null,
    users: { full_name: 'Pedro Chofer', phone: '+5350000001', email: null, is_active: true, wallet_accounts: [] },
  }]));
  serveOnce('admin_adjust_wallet', () => ({ transaction_id: `tx-${moved.length}`, account_id: 'w-1', amount_cup: 500, new_balance: 1000 + 500 * moved.length }));
  serveOnce('admin_send_gift', () => ({ transfer_id: `gift-${moved.length}` }));
  await backend.signIn({ id: ADMIN_ID, phone: '+5350000009' });
});

const show = (Page: () => ReactNode, ready: string) => async () => {
  await renderScreen(function Wrapped() { return <AdminToastProvider><Page /></AdminToastProvider>; });
  await waitFor(() => expect(screenText()).toContain(ready));
};
const dialog = () => document.querySelector('[role=dialog]');
const fill = async (amount: string, reason = 'cobro repetido') => {
  await typeInto(document.querySelector<HTMLInputElement>('[role=dialog] input[type=number]')!, amount);
  await typeInto(document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')!, reason);
};
const openAdjust = () => press(getButton(/Ajustar saldo TriciCoin$/));
const confirm = async () => { await press(getButton('Confirmar ajuste')); await waitFor(() => expect(screenText()).not.toContain('Aplicando…')); };

describe.each([
  { page: 'the record of a person', open: show(UserDetailPage, 'Rita Pasajera'), who: ID, record: '/rest/v1/users' },
  { page: 'the record of a driver', open: show(DriverDetailPage, 'Pedro Chofer'), who: USER_ID, record: '/rest/v1/driver_profiles' },
])('an adjustment from $page', ({ open, who, record }) => {
  it('done with its answer lost, and confirmed again: once, with the answer of the first one', async () => {
    await open();
    await openAdjust();
    await fill('500');
    lose = ['done'];
    await confirm();
    expect(screenText()).toContain(LOST);
    expect(backend.calls('notify-business-movement')).toHaveLength(0);
    await confirm();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(screenText()).toMatch(ONCE);
    expect(screenText()).not.toContain('Saldo ajustado.');
    expect(moved).toEqual([expect.objectContaining({ p_target_user_id: who, p_amount_cup: 500, p_reason: 'cobro repetido' })]);
    expect(new Set(ids('admin_adjust_wallet_keyed')).size).toBe(1);
    // The team hears of it once, with the movement that was made.
    await waitFor(() => expect(backend.calls('notify-business-movement').map((r) => r.body)).toEqual([{ transaction_id: 'tx-1', event_type: 'admin_adjustment' }]));
  });

  it('the same amount in a window opened later is another adjustment', async () => {
    await open();
    for (let times = 0; times < 2; times++) {
      await openAdjust();
      await fill('500');
      await confirm();
      await waitFor(() => expect(dialog()).toBeNull());
      expect(screenText()).toContain(`Saldo ajustado. Nuevo saldo: ${times ? '2,000' : '1,500'}`);
    }
    expect(moved).toHaveLength(2);
    expect(new Set(ids('admin_adjust_wallet_keyed')).size).toBe(2);
    expect(ids('admin_adjust_wallet_keyed')[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it.each(['done', 'waits'] as const)('left or reloaded without its answer (%s), the same amount again moves nothing', async (how) => {
    await open();
    await openAdjust();
    await fill('500');
    lose = [how];
    await press(getButton('Confirmar ajuste'));
    await waitFor(() => expect(moved).toHaveLength(1));
    await cleanupScreens();
    await open();
    await openAdjust();
    await fill('500');
    await confirm();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(moved).toHaveLength(1);
    expect(screenText()).toMatch(ONCE);
  });

  describe('left while it waits, and sent again from the page opened after', () => {
    const send = async (amount = '500') => {
      const before = ids('admin_adjust_wallet_keyed').length;
      await open();
      await openAdjust();
      await fill(amount);
      await press(getButton('Confirmar ajuste'));
      await waitFor(() => expect(ids('admin_adjust_wallet_keyed')).toHaveLength(before + 1));
    };

    it.each([
      { order: 'the first answer comes with the second page open', answers: async () => { await release(0); await cleanupScreens(); } },
      { order: 'the first answer comes with no page open', answers: async () => { await cleanupScreens(); await release(0); } },
      { order: 'both come with no page open, the last one first', answers: async () => { await cleanupScreens(); await release(1); await release(0); } },
    ])('$order: the third time moves nothing either', async ({ answers }) => {
      lose = ['answered late', 'answered late'];
      await send();
      await cleanupScreens();
      await send();
      await answers();
      await send();
      await waitFor(() => expect(dialog()).toBeNull());
      expect(screenText()).toMatch(ONCE);
      expect(moved).toHaveLength(1);
      expect(new Set(ids('admin_adjust_wallet_keyed')).size).toBe(1);
    });

    it.each([
      { what: 'an answer', first: 'answered late' as const, amount: '500' },
      // It gets to the server after the second one, which asked for something else with the same id.
      { what: 'a refusal', first: 'arrives late' as const, amount: '600' },
    ])('$what of the first page never frees the id of a later adjustment', async ({ first, amount }) => {
      lose = [first];
      await send('500');
      await cleanupScreens();
      await send(amount); // Answered, with its window open: the next one is another adjustment.
      await waitFor(() => expect(dialog()).toBeNull());
      expect(moved).toHaveLength(1);
      await cleanupScreens();
      lose = ['answered late'];
      await send('700');
      expect(moved).toHaveLength(2);
      await release(0);
      await cleanupScreens();
      await send('700');
      await waitFor(() => expect(dialog()).toBeNull());
      expect(moved).toHaveLength(2);
      expect(new Set(ids('admin_adjust_wallet_keyed')).size).toBe(2);
    });
  });

  it('with its answer lost, the balance behind the window is read again', async () => {
    await open();
    await openAdjust();
    await fill('500');
    const reads = () => backend.requests.filter((r) => r.method === 'GET' && r.path.startsWith(record)).length;
    const before = reads();
    lose = ['done'];
    await confirm();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(dialog()).not.toBeNull();
  });
});

describe('where the tab keeps nothing', () => {
  it('the id lasts what its window does', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    await show(UserDetailPage, 'Rita Pasajera')();
    await openAdjust();
    await fill('500');
    lose = ['done'];
    await confirm();
    await confirm();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(moved).toHaveLength(1);
    blocked.mockRestore();
  });
});

describe('an adjustment whose answer got lost', () => {
  const open = show(UserDetailPage, 'Rita Pasajera');
  const lostOnce = async (how: 'done' | 'never') => {
    await open();
    await openAdjust();
    await fill('500');
    lose = [how];
    await confirm();
  };

  it('and that never arrived is done by the second press', async () => {
    await lostOnce('never');
    expect(moved).toHaveLength(0);
    await confirm();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(moved).toHaveLength(1);
  });

  it('confirmed again with another amount: nothing moves, and it says what was done', async () => {
    await lostOnce('done');
    await fill('600');
    await confirm();
    expect(screenText()).toContain(DONE);
    // Nor in that same window, however many times.
    await confirm();
    expect(moved).toHaveLength(1);
    // Closed and opened again, having read it, it is another adjustment.
    await press(getButton('Cancelar'));
    if (dialog()) await press(getButton('Cancelar'));
    await openAdjust();
    await fill('600');
    await confirm();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(moved.map((m) => m.p_amount_cup)).toEqual([500, 600]);
  });

  it('closing the window and starting over does not pay twice either', async () => {
    await lostOnce('done');
    await press(getButton('Cancelar'));
    if (dialog()) await press(getButton('Cancelar'));
    expect(dialog()).toBeNull();
    await openAdjust();
    await fill('500');
    await confirm();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(moved).toHaveLength(1);
    // Answered at last: the next window is another one.
    await openAdjust();
    await fill('500');
    await confirm();
    await waitFor(() => expect(moved).toHaveLength(2));
  });

  it('offline for the second press too: the id waits', async () => {
    await lostOnce('done');
    backend.onPath('/auth/v1/user', noAnswer);
    await confirm();
    expect(screenText()).toContain('Sin conexión a internet');
    await press(getButton('Cancelar'));
    if (dialog()) await press(getButton('Cancelar'));
    await openAdjust();
    await fill('500');
    backend.onPath('/auth/v1/user', () => json({ id: ADMIN_ID, aud: 'authenticated', role: 'authenticated' }));
    await confirm();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(moved).toHaveLength(1);
  });
});

describe('a gift', () => {
  const open = async () => {
    backend.onPath('/rest/v1/rpc/find_user_by_gift_code', () => json([{ id: USER_ID, full_name: 'Osmany Ruiz' }]));
    await show(GiftsPage, 'Todavía nadie envió un regalo')();
    await press(getButton(/Enviar regalo/));
    await typeInto(getField('Código del usuario'), 'OSMANY22');
    await press(getButton('Buscar'));
    await flush();
    await fill('700', 'Compensación');
  };
  const give = async () => { await press([...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find((b) => b.textContent === 'Enviar regalo')!); await waitFor(() => expect(screenText()).not.toContain('Enviando…')); };

  it('done with its answer lost, and sent again: one gift', async () => {
    await open();
    lose = ['done'];
    await give();
    expect(screenText()).toContain(LOST);
    await give();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(screenText()).toContain('Este regalo ya había llegado y se envió una sola vez. Si querías otro igual, vuelve a enviarlo.');
    expect(moved).toEqual([{ p_to_user_id: USER_ID, p_amount: 700, p_note: 'Compensación' }]);
    expect(new Set(ids('admin_send_gift_keyed')).size).toBe(1);
  });

  it('that got its answer says so, and the next one is another gift', async () => {
    await open();
    await give();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(screenText()).toContain('Regalo enviado');
    await press(getButton(/Enviar regalo/));
    await typeInto(getField('Código del usuario'), 'OSMANY22');
    await press(getButton('Buscar'));
    await flush();
    await fill('700', 'Compensación');
    await give();
    await waitFor(() => expect(moved).toHaveLength(2));
  });

  it('with its answer lost, the list behind the window is read again', async () => {
    await open();
    const reads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/wallet_transfers')).length;
    const before = reads();
    lose = ['done'];
    await give();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });
});
