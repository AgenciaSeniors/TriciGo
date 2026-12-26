// ============================================================
// Panel: the windows that move money, review a person or delete an account (TG-15).
//
// They were rewritten on one shared window. What must not change with it: what is sent is what the
// window shows, once, with its reason; nothing closes it while it is on its way; and what someone
// typed is not lost to a stray click or to one Escape.
// ============================================================

import { act, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { FleetReview } from '@/components/FleetReview';
import { AdjustWalletModal } from '@/components/ui/AdjustWalletModal';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { DeletePendingAccountModal } from '@/components/ui/DeletePendingAccountModal';
import { SendGiftModal } from '@/components/ui/SendGiftModal';
import PartnersPage from '@/app/partners/page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {} }), usePathname: () => '/partners', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/PlacePicker', () => ({ default: () => null }));

let backend: FakeSupabase;
beforeEach(() => { backend = installFakeSupabase(); });

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const amount = () => document.querySelector<HTMLInputElement>('[role="dialog"] input[type="number"]')!;
const reason = () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!;
const escape = () => act(async () => {
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
});
const clickOutside = () => act(async () => { dialog()!.parentElement!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const UNSAVED = 'Lo que escribiste no se ha guardado';

describe('adjusting a balance', () => {
  const props = { open: true, loading: false, userName: 'Yanelis Pérez', isDriver: true, onCancel: vi.fn(), onConfirm: vi.fn() };

  it('sends what the preview shows, once', async () => {
    await renderScreen(AdjustWalletModal, props);
    await press(getButton(/^Pasajero/));
    await press(getButton('− Quitar'));
    await typeInto(amount(), '1500');
    await typeInto(reason(), '  cobro repetido ');
    expect(screenText()).toMatch(/−\s*1[,.]500\s*TriciCoin\s*→\s*.*[Pp]asajero/);
    await press(getButton('Confirmar ajuste'));
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    expect(props.onConfirm).toHaveBeenCalledWith({ accountType: 'customer_cash', amountCup: -1500, reason: 'cobro repetido' });
  });

  it.each([['0', 'motivo'], ['-5', 'motivo'], ['10000001', 'motivo'], ['100', 'ab'], ['100', '   ']])('does not send %s with the reason «%s»', async (value, why) => {
    await renderScreen(AdjustWalletModal, props);
    await typeInto(amount(), value);
    await typeInto(reason(), why);
    expect(isDisabled(getButton('Confirmar ajuste'))).toBe(true);
  });

  it('while it is on its way nothing in it changes and nothing closes it; opened again, it is empty', async () => {
    let set: (patch: { open?: boolean; loading?: boolean }) => void = () => {};
    const Page = () => {
      const [state, setState] = useState({ open: true, loading: false });
      set = (patch) => setState((prev) => ({ ...prev, ...patch }));
      return <AdjustWalletModal {...props} {...state} />;
    };
    await renderScreen(Page);
    await typeInto(amount(), '1500');
    await typeInto(reason(), 'cobro repetido');
    await act(async () => set({ loading: true }));
    for (const control of dialog()!.querySelectorAll<HTMLButtonElement>('button, input, textarea')) expect(control.disabled, control.textContent ?? '').toBe(true);
    await escape();
    await escape();
    await clickOutside();
    expect(props.onCancel).not.toHaveBeenCalled();
    await act(async () => set({ open: false, loading: false }));
    await act(async () => set({ open: true }));
    expect([amount().value, reason().value]).toEqual(['', '']);
  });
});

describe('a manual gift', () => {
  it('shows the amount it sends, already rounded, and to whom', async () => {
    backend.onPath('/rest/v1/rpc/find_user_by_gift_code', () => json([{ id: 'u-osmany', full_name: 'Osmany Ruiz' }]));
    const onConfirm = vi.fn();
    await renderScreen(SendGiftModal, { open: true, loading: false, onConfirm, onCancel: () => {} });
    await typeInto(getField('Código del usuario'), 'OSMANY22');
    await press(getButton('Buscar'));
    await flush();
    await typeInto(amount(), '1500.9');
    await typeInto(reason(), 'Compensación');
    // It enters a wallet: the unit of the row it leaves in Regalos (TG-470).
    expect(screenText()).toContain('Monto (TriciCoin)');
    expect(screenText()).toContain('+1,501 TriciCoin → Osmany Ruiz');
    expect(screenText()).not.toMatch(/\bCUP\b/);
    await press(getButton('Enviar regalo'));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({ toUserId: 'u-osmany', amount: 1501, note: 'Compensación' });
  });
});

describe('a question', () => {
  it('waits for the action it started: it runs once, and only a failed one can be tried again', async () => {
    const ends: ((ok: boolean) => void)[] = [];
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => { ends.push(() => resolve()); }));
    const onCancel = vi.fn();
    await renderScreen(AdminConfirmModal, { open: true, title: '¿Revertir el regalo?', message: 'Vuelve a quien lo envió.', confirmLabel: 'Revertir', onConfirm, onCancel });
    await press(getButton('Revertir'));
    await press(getButton('Revertir'));
    await press(getButton('Cancelar'));
    await escape();
    await clickOutside();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    await act(async () => { ends[0]!(false); });
    await press(getButton('Revertir'));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});

describe('rejecting a driver of a fleet', () => {
  const beto = { id: 'm-beto', fleet_id: 'f1', driver_name: 'Beto Ruiz', driver_phone: '+5355550111', driver_email: null, driver_license_number: 'L-1', driver_id_number: null, license_doc_path: null, status: 'pending_review', rejected_reason: null, added_at: '2026-12-01T12:00:00Z' };

  it('needs a reason, sends the row that was shown and waits for the answer', async () => {
    let answer: (response: Response) => void = () => {};
    backend.onPath('/rest/v1/driver_fleets', (req) => restRowsResponse(req, [{ id: 'f1', corporate_account_id: 'c1', name: 'Flota', vehicle_types: ['auto'], operating_zones: ['Vedado'], status: 'pending' }]));
    backend.onPath('/rest/v1/fleet_members', (req) => restRowsResponse(req, [beto]));
    backend.onPath('/rest/v1/rpc/ops_review_fleet_member', () => new Promise<Response>((resolve) => { answer = resolve; }));
    const Page = () => <AdminToastProvider><FleetReview corporateAccountId="c1" /></AdminToastProvider>;
    await renderScreen(Page);
    await waitFor(() => getByText('Beto Ruiz'));
    await press(getButton('Rechazar'));
    expect(dialog()!.textContent).toContain('Beto Ruiz · +5355550111');
    const send = () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Rechazar')!;
    expect(send().disabled).toBe(true);
    await typeInto(reason(), 'Licencia vencida');
    await press(send());
    await press(send());
    await escape();
    await escape();
    await clickOutside();
    expect(dialog()).not.toBeNull();
    const sent = backend.requests.filter((r) => r.path.includes('ops_review_fleet_member'));
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]!.body)).toContain('Licencia vencida');
    expect(JSON.stringify(sent[0]!.body)).toContain(beto.driver_phone);
    answer(json({ ...beto, status: 'rejected' }));
    await waitFor(() => expect(dialog()).toBeNull());
  });
});

describe('deleting an unfinished account', () => {
  const summary = { rides_as_customer: 0, rides_as_driver: 0, wallet_balance_total: 0 };
  const props = { open: true, userId: 'u1', userName: 'Yanelis Pérez', onClose: vi.fn(), onDeleted: vi.fn() };
  const Page = () => <AdminToastProvider><DeletePendingAccountModal {...props} /></AdminToastProvider>;

  it('offers to delete only when the server says it can, and nothing closes it meanwhile', async () => {
    let answer: (response: Response) => void = () => {};
    let calls = 0;
    backend.onFunction('admin-delete-pending-account', () => (++calls === 1
      ? json({ deletable: true, blockers: [], summary })
      : new Promise<Response>((resolve) => { answer = resolve; })));
    await renderScreen(Page);
    expect(document.activeElement!.textContent).toBe('Cancelar');
    await waitFor(() => expect(queryAllButtons(/^Eliminar/)).toHaveLength(1));
    await press(getButton(/^Eliminar/));
    await escape();
    await escape();
    await clickOutside();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(calls).toBe(2);
    answer(json({ success: true }));
    await waitFor(() => expect(props.onDeleted).toHaveBeenCalledTimes(1));
  });

  it('with a blocker it says why and has no way to delete', async () => {
    backend.onFunction('admin-delete-pending-account', () => json({ deletable: false, blockers: ['active_ride'], summary }));
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).not.toContain('Verificando'));
    await flush();
    expect(queryAllButtons(/^Eliminar/)).toHaveLength(0);
  });
});

describe('what someone typed', () => {
  const open = async () => {
    backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
    const Page = () => <AdminToastProvider><PartnersPage /></AdminToastProvider>;
    await renderScreen(Page);
    await flush();
    await press(getButton('Nuevo lugar'));
  };
  const name = () => [...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith('Nombre'))!.querySelector('input')!;

  it('is not lost to a click outside or to one Escape; the second one leaves', async () => {
    await open();
    await typeInto(name(), 'Panadería Sylvain');
    await clickOutside();
    expect(name().value).toBe('Panadería Sylvain');
    expect(document.querySelector('[role="dialog"] [role="alert"]')!.textContent).toContain(UNSAVED);
    await clickOutside();
    expect(dialog()).not.toBeNull();
    // Going on writing takes the notice away, and the count starts over.
    await typeInto(name(), 'Panadería Sylvain 2');
    expect(screenText()).not.toContain(UNSAVED);
    await escape();
    expect(dialog()).not.toBeNull();
    await escape();
    expect(dialog()).toBeNull();
  });

  it('with nothing typed, one Escape is enough, and «Cancelar» always is', async () => {
    await open();
    await escape();
    expect(dialog()).toBeNull();
    await press(getButton('Nuevo lugar'));
    await typeInto(name(), 'Panadería');
    await press(getButton('Cancelar'));
    expect(dialog()).toBeNull();
  });
});
