// ============================================================
// Panel: leaving a window by accident, and what a window does while it saves (TG-15, cross-review
// of #2061).
//
// One rule for every window: with something typed, a click outside or one Escape only says so, and
// leaving needs a second press. Where the focus is does not count as the first one, and holding the
// key down is still one press. An action on its way runs once and nothing closes its window, a
// refused one keeps what was typed, and a late answer never touches the next window.
// ============================================================

import { act, useState, type ComponentType, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AudienceConfirmModal } from '@/components/ui/AudienceConfirmModal';
import { AdminDialog } from '@/components/ui/AdminDialog';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import BusinessPage from '@/app/businesses/[id]/page';
import FraudPage from '@/app/fraud/page';
import GiftsPage from '@/app/wallet/gifts/page';
import PartnersPage from '@/app/partners/page';
import PoisPage from '@/app/pois/page';
import TeamPage from '@/app/equipo/page';
import UserPage from '@/app/users/[id]/page';

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, replace() {} }), usePathname: () => '/', useParams: () => ({ id: 'x-1' }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ user: null, userId: 'admin-1', email: '', loading: false }) }));
vi.mock('@/components/PartnerPlacePicker', () => ({
  default: ({ onChange }: { onChange: (lat: number, lng: number) => void }) => <button type="button" onClick={() => onChange(23.0467, -81.5783)}>Toca el mapa</button>,
}));

let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  await backend.signIn({ id: 'admin-1' });
});

const UNSAVED = 'Lo que escribiste no se ha guardado';
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const open = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
/** `repeat` is what the browser sends while the key is held down. */
const escape = (repeat = false) => act(async () => {
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat, bubbles: true, cancelable: true }));
  await new Promise((done) => setTimeout(done, 5));
});
const clickOutside = () => act(async () => { dialog()!.parentElement!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

function Shared() {
  const [shown, setShown] = useState(false);
  return (
    <>
      <button onClick={() => setShown(true)}>Abrir</button>
      <AdminDialog open={shown} busy={false} title="Bloquear" onClose={() => setShown(false)} actions={<button onClick={() => setShown(false)}>Cancelar</button>}>
        <textarea aria-label="Motivo" />
      </AdminDialog>
    </>
  );
}

describe('a window', () => {
  const start = async () => {
    await open(Shared);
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
const person = { id: 'x-1', full_name: 'Yanelis Pérez', phone: '+5355550111', email: null, role: 'customer', level: 'bronce', is_active: true, created_at: '2026-12-01T00:00:00Z' };
const company = (status: string) => ({
  id: 'x-1', name: 'Hotel Sol', status, is_fleet_owner: false, created_at: '2026-12-01T00:00:00Z', contact_phone: '+5355550111',
  monthly_budget_trc: 0, current_month_spent: 0, per_ride_cap_trc: 0, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
});
/** Says where a new place is: Parque de la Libertad, Matanzas. */
const typePoint = async () => {
  const [latitude, longitude] = dialog()!.querySelectorAll<HTMLInputElement>('input[type="number"]');
  await typeInto(latitude!, '23.0467');
  await typeInto(longitude!, '-81.5783');
};
const tapMap = async () => { await press(await waitFor(() => getButton('Toca el mapa'))); };

const place = (id: number, name: string) => ({ id, name, tricigo_category: 'restaurant', latitude: 23.1, longitude: -82.3, source: 'osm', is_admin: false, is_active: true, updated_at: '2026-12-01T00:00:00Z' });
const servePlaces = () => backend.onPath('/rest/v1/rpc/admin_list_pois', () => json([place(1, 'Paladar A'), place(2, 'Paladar B')]));
const alert = { id: 'a-1', user_id: 'u-1', alert_type: 'multiple_accounts', severity: 'high', details: {}, resolved: false, created_at: '2026-12-01T00:00:00Z' };

const PAGES = [
  {
    name: 'freezing a wallet', Page: GiftsPage, path: 'rpc/freeze_wallet', opener: 'Congelar emisor', confirm: /^Congelar$/, typed: 'cuenta robada',
    serve: () => backend.onPath('/rest/v1/wallet_transfers', (req) => restRowsResponse(req, [gift])),
    sent: { p_user_id: 'sender-1', p_reason: 'cuenta robada', p_admin_id: 'admin-1' },
  },
  {
    name: 'changing a role', Page: TeamPage, path: 'rpc/set_team_member_role', opener: 'Cambiar rol', confirm: /^Guardar$/, typed: 'pasa a administrar',
    serve: () => backend.onPath('/rest/v1/rpc/list_team', () => json({ members: [member], invitations: [] })),
    prepare: () => act(async () => {
      const select = dialog()!.querySelector('select')!;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'admin');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }),
    sent: { p_user: 'm-1', p_role: 'admin', p_reason: 'pasa a administrar' },
  },
  {
    name: 'resolving a fraud alert', Page: FraudPage, path: 'rpc/ops_resolve_fraud_alert', opener: 'Resolver', confirm: new RegExp(`^${"Marcar como resuelto"}$`), typed: 'es la misma familia',
    serve: () => backend.onPath('/rest/v1/fraud_alerts', (req) => restRowsResponse(req, [alert])),
    sent: { p_alert_id: 'a-1' },
  },
  {
    name: 'editing a place', Page: PoisPage, path: 'rpc/admin_update_poi', opener: 'Editar', confirm: /^Guardar$/, typed: 'Paladar A, el nuevo',
    serve: servePlaces,
    sent: { p_id: 1, p_name: 'Paladar A, el nuevo' },
  },
  {
    name: 'blocking a person', Page: UserPage, path: 'rpc/admin_set_user_active', opener: 'Más acciones', then: 'Bloquear usuario', confirm: /^Confirmar$/, typed: 'cobro repetido',
    serve: () => backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [person])),
    sent: { p_user_id: 'x-1', p_active: false, p_reason: 'cobro repetido' },
  },
  {
    name: 'rejecting a company', Page: BusinessPage, path: 'rpc/admin_decide_corporate_request', opener: 'Rechazar', confirm: /^Rechazar$/, typed: 'faltan papeles',
    serve: () => backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [company('pending')])),
    sent: { p_account_id: 'x-1', p_decision: 'rejected', p_reason: 'faltan papeles' },
  },
  {
    name: 'suspending a company', Page: BusinessPage, path: 'corporate_accounts', method: 'PATCH', opener: 'Suspender', confirm: /^Suspender$/, typed: 'no pagó',
    row: company('approved'),
    sent: { status: 'suspended', suspended_reason: 'no pagó' },
    answer: [{ id: 'x-1' }],
  },
];

describe.each(PAGES)('$name', ({ Page, path, method = 'POST', opener, then, confirm, typed, serve, row, prepare, sent, answer = null }) => {
  let calls: FakeRequest[];
  let answers: ((answer: Response) => void)[];
  const field = () => dialog()!.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea, input')!;
  const button = () => [...dialog()!.querySelectorAll('button')].find((b) => confirm.test(b.textContent!.trim()));

  beforeEach(async () => {
    calls = [];
    answers = [];
    serve?.();
    backend.onPath(`/rest/v1/${path}`, (req) => {
      if (req.method !== method) return restRowsResponse(req, row ? [row] : []);
      calls.push(req);
      return new Promise<Response>((resolve) => { answers.push(resolve); });
    });
    await open(Page);
    await waitFor(() => expect(queryAllButtons(opener).length).toBeGreaterThan(0));
    await press(queryAllButtons(opener)[0]!);
    if (then) await press(getButton(then));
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
    await act(async () => { answers[1]!(json(answer)); });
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

// A rejected company reads its reason. The server refuses one of fewer than 3 characters to reject
// (ops_review_fleet_account and, from 00812 on, admin_decide_corporate_request), not to suspend.
describe.each([
  ['rejecting a company', 'Rechazar', company('pending'), false, 'faltan papeles', { p_decision: 'rejected', p_reason: 'faltan papeles' }],
  ['rejecting a fleet request', 'Rechazar', company('pending'), true, 'faltan papeles', { p_decision: 'rejected', p_reason: 'faltan papeles' }],
  ['suspending a company', 'Suspender', company('approved'), false, 'no pagó', { status: 'suspended', suspended_reason: 'no pagó' }],
] as const)('%s', (_name, action, row, fleet, reason, sent) => {
  it('needs a reason, and sends it without the spaces around it', async () => {
    const writes: FakeRequest[] = [];
    const write = (req: FakeRequest) => { writes.push(req); return json(req.method === 'PATCH' ? [{ id: 'x-1' }] : { success: true }); };
    backend.onPath('/rest/v1/corporate_accounts', (req) => (req.method === 'PATCH' ? write(req) : restRowsResponse(req, [row])));
    backend.onPath('/rest/v1/driver_fleets', (req) => restRowsResponse(req, fleet ? [{ id: 'f-1', corporate_account_id: 'x-1', vehicle_types: [], operating_zones: [] }] : []));
    backend.onPath(`/rest/v1/rpc/${fleet ? 'ops_review_fleet_account' : 'admin_decide_corporate_request'}`, write);
    await open(BusinessPage);
    await waitFor(() => expect(queryAllButtons(action).length).toBeGreaterThan(0));
    await press(queryAllButtons(action)[0]!);
    const confirm = () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent!.trim() === action)!;
    const field = () => dialog()!.querySelector('textarea')!;

    for (const blank of ['', '   ', '\n', ' a ']) {
      await typeInto(field(), blank);
      expect(confirm().disabled, JSON.stringify(blank)).toBe(true);
    }
    await press(confirm());
    expect(writes).toHaveLength(0);

    await typeInto(field(), `  ${reason} \n`);
    expect(confirm().disabled).toBe(false);
    await press(confirm());
    await waitFor(() => expect(dialog()).toBeNull());
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body).toMatchObject(sent);
  });
});

// A window closes when its answer arrives, and the page then reads its list again. Whatever comes
// after that belongs to the past: it neither closes, empties nor holds the window opened meanwhile.
describe('a late answer', () => {
  const nameField = () => dialog()!.querySelector<HTMLInputElement>('input[type="text"]')!;

  it('saving a place does not touch the next place, even one opened while it was still saving', async () => {
    let answer: (response: Response) => void = () => {};
    servePlaces();
    backend.onPath('/rest/v1/rpc/admin_update_poi', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await open(PoisPage);
    await waitFor(() => expect(queryAllButtons('Editar').length).toBeGreaterThan(1));
    await press(queryAllButtons('Editar')[0]!);
    await press(getButton('Guardar'));
    // Codex's sequence: nothing was typed in A, so one Escape used to close it while it saved.
    await escape();
    await escape();
    expect(nameField().value).toBe('Paladar A');
    expect(nameField().matches(':disabled')).toBe(true);
    // A mouse cannot reach the row behind the window; a script can, and B is still B.
    await press(queryAllButtons('Editar')[1]!);
    expect(nameField().value).toBe('Paladar B');
    await typeInto(nameField(), 'Paladar B, el nuevo');
    await act(async () => { answer(json(null)); });
    expect(screenText()).toContain('POI actualizado');
    expect(nameField().value).toBe('Paladar B, el nuevo');
    expect(isDisabled(getButton('Cancelar'))).toBe(false);
    expect(isDisabled(getButton('Guardar'))).toBe(false);
  });

  it.each([
    ['places', PoisPage, 'Agregar POI', 'admin_list_pois', 'admin_create_poi', 'Crear', () => nameField(), typePoint],
    ['partner places', PartnersPage, 'Nuevo lugar', 'admin_list_partner_places', 'admin_upsert_partner_place', 'Guardar', () => dialog()!.querySelector<HTMLInputElement>('.grid input')!, tapMap],
  ] as const)('%s: a list that is read again slowly does not hold the next form', async (_name, Page, opener, list, save, submit, field, place) => {
    let reads = 0;
    backend.onPath(`/rest/v1/rpc/${list}`, () => (++reads === 1 ? json([]) : new Promise<Response>(() => {})));
    backend.onPath(`/rest/v1/rpc/${save}`, () => json(7));
    await open(Page);
    await waitFor(() => expect(reads).toBe(1));
    await press(queryAllButtons(opener)[0]!);
    await typeInto(field(), 'Panadería');
    await place();
    await press(getButton(submit));
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(reads).toBe(2));
    await press(queryAllButtons(opener)[0]!);
    expect(field().value).toBe('');
    expect(isDisabled(getButton('Cancelar'))).toBe(false);
    await escape();
    expect(dialog()).toBeNull();
  });

  // TG-33: a new place started on central Havana, and one saved without choosing where stayed there.
  it.each([
    ['places', PoisPage, 'Agregar POI', 'admin_create_poi', 'Crear', () => nameField(), typePoint, 'Escribe la latitud y la longitud del lugar.'],
    ['partner places', PartnersPage, 'Nuevo lugar', 'admin_upsert_partner_place', 'Guardar', () => dialog()!.querySelector<HTMLInputElement>('.grid input')!, tapMap, 'Busca el negocio o toca el mapa para decir dónde está.'],
  ] as const)('%s: a new one is not saved until someone says where it is', async (_name, Page, opener, save, submit, field, place, notice) => {
    const sent: unknown[] = [];
    backend.onPath('/rest/v1/rpc/', () => json([]));
    backend.onPath(`/rest/v1/rpc/${save}`, (req) => { sent.push(req.body); return json(7); });
    await open(Page);
    await press(queryAllButtons(opener)[0]!);
    await typeInto(field(), 'Panadería');
    await press(getButton(submit));
    expect(screenText()).toContain(notice);
    expect(sent).toEqual([]);
    await place();
    await press(getButton(submit));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ p_lat: 23.0467, p_lng: -81.5783 });
  });

  it.each([['a question', AdminConfirmModal, 'Confirmar'], ['a send to many people', AudienceConfirmModal, 'Enviar a 7 personas']] as const)(
    '%s: a list still being read after it closed neither holds nor unlocks the next one', async (_name, Modal, confirm) => {
      const ends: (() => void)[] = [];
      const run = vi.fn();
      function Page() {
        const [asked, setAsked] = useState<string | null>(null);
        return (
          <>
            <button onClick={() => setAsked('A')}>Preguntar A</button>
            <button onClick={() => setAsked('B')}>Preguntar B</button>
            <Modal
              open={asked !== null} title={`Avisar de ${asked}`} message="¿Seguro?" count={async () => 7} describe={(n: string) => n} cancelLabel="Volver"
              onCancel={() => setAsked(null)}
              onConfirm={async () => {
                run(asked);
                if (asked === 'A') setAsked(null);
                // A: the list, after closing. B: its action.
                await new Promise<void>((resolve) => { ends.push(resolve); });
              }}
            />
          </>
        );
      }
      await open(Page);
      await press(getButton('Preguntar A'));
      await press(await waitFor(() => getButton(confirm)));
      await press(getButton('Preguntar B'));
      expect(isDisabled(getButton('Volver'))).toBe(false);
      const button = await waitFor(() => { const b = getButton(confirm); expect(isDisabled(b)).toBe(false); return b; });
      await press(button);
      expect(run.mock.calls).toEqual([['A'], ['B']]);
      await act(async () => { ends[0]!(); });
      // B is on its way: it does not run again and nothing closes it.
      await press(button);
      await escape();
      expect(run.mock.calls).toEqual([['A'], ['B']]);
      expect(dialog()!.textContent).toContain('Avisar de B');
    });
});
