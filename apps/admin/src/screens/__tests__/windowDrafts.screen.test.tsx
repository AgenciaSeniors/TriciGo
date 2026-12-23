// ============================================================
// Panel: leaving a window by accident (TG-15, cross-review of #2061: B2, B3 and R1).
//
// One rule for every window, also the ones a page draws by hand: with something typed, a click
// outside or one Escape only says so, and leaving needs a second press. Where the focus is does not
// count as the first one, and holding the key down is still one press. An action on its way runs
// once, and a refused one keeps the reason.
// ============================================================

import { act, useState, type ComponentType, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AdminDialog } from '@/components/ui/AdminDialog';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { ModalFocusGuard } from '@/components/ui/ModalFocusGuard';
import FraudPage from '@/app/fraud/page';
import GiftsPage from '@/app/wallet/gifts/page';
import TeamPage from '@/app/equipo/page';

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, replace() {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  await backend.signIn({ id: 'admin-1' });
});

const UNSAVED = 'Lo que escribiste no se ha guardado';
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const open = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><ModalFocusGuard /><Page /></AdminToastProvider>);
/** `repeat` is what the browser sends while the key is held down. */
const escape = (repeat = false) => act(async () => {
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat, bubbles: true, cancelable: true }));
  await new Promise((done) => setTimeout(done, 5));
});
const clickOutside = () => act(async () => { dialog()!.parentElement!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

/** The window as /users/[id] draws it. */
function ByHand() {
  const [shown, setShown] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <>
      <button onClick={() => setShown(true)}>Abrir</button>
      {shown && (
        <div>
          <div role="dialog" aria-modal="true" aria-label="Bloquear">
            <textarea aria-label="Motivo" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button onClick={() => { setShown(false); setReason(''); }}>Cancelar</button>
            <button>Confirmar</button>
          </div>
        </div>
      )}
    </>
  );
}

function Shared() {
  const [shown, setShown] = useState(false);
  return (
    <>
      <button onClick={() => setShown(true)}>Abrir</button>
      <AdminDialog open={shown} title="Bloquear" onClose={() => setShown(false)} actions={<button onClick={() => setShown(false)}>Cancelar</button>}>
        <textarea aria-label="Motivo" />
      </AdminDialog>
    </>
  );
}

describe.each([['drawn by hand', ByHand], ['AdminDialog', Shared]])('a window (%s)', (_name, Page) => {
  const start = async () => {
    await open(Page);
    await press(getButton('Abrir'));
    await waitFor(() => expect(dialog()!.contains(document.activeElement)).toBe(true));
  };

  it('with the focus already on «Cancelar», one Escape does not lose the reason', async () => {
    await start();
    await typeInto(getField('Motivo'), 'cobro repetido');
    getButton('Cancelar').focus();
    await escape();
    expect(getField('Motivo').value).toBe('cobro repetido');
    expect(screenText()).toContain(UNSAVED);
    await escape();
    expect(dialog()).toBeNull();
    // The notice is about a window that is gone.
    expect(screenText()).not.toContain(UNSAVED);
  });

  it('holding Escape down is one press', async () => {
    await start();
    await typeInto(getField('Motivo'), 'cobro repetido');
    await escape();
    for (let i = 0; i < 3; i++) await escape(true);
    expect(getField('Motivo').value).toBe('cobro repetido');
    await escape();
    expect(dialog()).toBeNull();
  });

  it('writing again starts the count over and takes the notice away', async () => {
    await start();
    await typeInto(getField('Motivo'), 'cobro');
    await escape();
    await typeInto(getField('Motivo'), 'cobro repetido');
    expect(screenText()).not.toContain(UNSAVED);
    await escape();
    expect(getField('Motivo').value).toBe('cobro repetido');
  });

  it('with nothing typed, one Escape leaves; opened again, nothing is left of the last time', async () => {
    await start();
    await typeInto(getField('Motivo'), 'cobro repetido');
    await escape();
    await press(getButton('Cancelar'));
    expect(dialog()).toBeNull();
    await press(getButton('Abrir'));
    await waitFor(() => expect(dialog()!.contains(document.activeElement)).toBe(true));
    await escape();
    expect(dialog()).toBeNull();
  });
});

const gift = {
  id: 'g-1', from_user_id: 'sender-1', to_user_id: 'r-1', amount: 100, transaction_id: 't', note: null, kind: 'gift',
  reversed_at: null, reversed_by: null, reversal_of: null, created_at: '2026-12-01T00:00:00Z',
  from_user: { id: 'sender-1', full_name: 'Yanelis Pérez', phone: null }, to_user: { id: 'r-1', full_name: 'Raúl', phone: null },
};
const member = { user_id: 'm-1', full_name: 'Marta', email: 'marta@example.com', role: 'operator', last_sign_in_at: null, gets_digest: true, is_me: false };
const alert = { id: 'a-1', user_id: 'u-1', alert_type: 'multiple_accounts', severity: 'high', details: {}, resolved: false, created_at: '2026-12-01T00:00:00Z' };

const PAGES = [
  {
    name: 'freezing a wallet', Page: GiftsPage, rpc: 'freeze_wallet', opener: 'Congelar emisor', confirm: /^Congelar$/, typed: 'cuenta robada',
    serve: () => backend.onPath('/rest/v1/wallet_transfers', (req) => restRowsResponse(req, [gift])),
    sent: { p_user_id: 'sender-1', p_reason: 'cuenta robada', p_admin_id: 'admin-1' },
  },
  {
    name: 'changing a role', Page: TeamPage, rpc: 'set_team_member_role', opener: 'Cambiar rol', confirm: /^Guardar$/, typed: 'pasa a administrar',
    serve: () => backend.onPath('/rest/v1/rpc/list_team', () => json({ members: [member], invitations: [] })),
    prepare: () => act(async () => {
      const select = dialog()!.querySelector('select')!;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'admin');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }),
    sent: { p_user: 'm-1', p_role: 'admin', p_reason: 'pasa a administrar' },
  },
  {
    name: 'resolving a fraud alert', Page: FraudPage, rpc: 'ops_resolve_fraud_alert', opener: 'Resolver', confirm: new RegExp(`^${"Marcar como resuelto"}$`), typed: 'es la misma familia',
    serve: () => backend.onPath('/rest/v1/fraud_alerts', (req) => restRowsResponse(req, [alert])),
    sent: { p_alert_id: 'a-1' },
  },
];

describe.each(PAGES)('$name', ({ Page, rpc, opener, confirm, typed, serve, prepare, sent }) => {
  let calls: FakeRequest[];
  let answers: ((answer: Response) => void)[];
  const field = () => dialog()!.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea, input')!;
  const button = () => [...dialog()!.querySelectorAll('button')].find((b) => confirm.test(b.textContent!.trim()));

  beforeEach(async () => {
    calls = [];
    answers = [];
    serve();
    backend.onPath(`/rest/v1/rpc/${rpc}`, (req) => { calls.push(req); return new Promise<Response>((resolve) => { answers.push(resolve); }); });
    await open(Page);
    await waitFor(() => expect(queryAllButtons(opener).length).toBeGreaterThan(0));
    await press(queryAllButtons(opener)[0]!);
    await prepare?.();
    await typeInto(field(), typed);
  });

  it('runs once, nothing closes it meanwhile, and a refused one keeps what was typed', async () => {
    const pressed = button()!;
    await press(pressed);
    await press(pressed);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject(sent);
    await escape();
    await escape();
    await clickOutside();
    expect(field().value).toBe(typed);
    await act(async () => { answers[0]!(json({ code: 'P0001', message: 'no se pudo' }, { status: 400 })); });
    await waitFor(() => expect(button()?.disabled).toBe(false));
    expect(field().value).toBe(typed);
    await press(button()!);
    await waitFor(() => expect(calls).toHaveLength(2));
    await act(async () => { answers[1]!(json(null)); });
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it('a click outside does not lose what was typed; «Cancelar» leaves', async () => {
    await clickOutside();
    expect(field().value).toBe(typed);
    expect(screenText()).toContain(UNSAVED);
    await press(getButton('Cancelar'));
    expect(dialog()).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
