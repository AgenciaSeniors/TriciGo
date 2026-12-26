// ============================================================
// Panel (TG-140): "Aprobar" is a button you can see, with the reason it is disabled next to it;
// what rejects, suspends, blocks, deletes or deactivates lives in its own menu, apart from the
// everyday buttons; and suggested places are approved and rejected without the browser's
// confirm() and prompt() dialogs. The menu is drawn outside the table that would cut it
// (PR #1465), opens above its button when it does not fit below, and closes like a menu.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '11111111-1111-4111-8111-111111111111';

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
import PoisPage from '@/app/pois/page';
import SubmissionsPage from '@/app/pois/submissions/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { ActionsMenu } from '@/components/ui/ActionsMenu';

const at = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });
const MORE = () => at('common.more_actions');
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
/** Buttons outside the "Más acciones" menu, by text. */
const visibleOutsideMenu = (name: string | RegExp) => queryAllButtons(name).filter((b) => !b.closest('[role="menu"]'));

function withToasts(Page: () => ReactNode) {
  return function Wrapped() {
    return (
      <AdminToastProvider>
        <Page />
      </AdminToastProvider>
    );
  };
}

let backend: FakeSupabase;
const sent = (rpc: string) => backend.requests.filter((r) => r.path.endsWith(`/rpc/${rpc}`)).map((r) => r.body);
const rpc = (name: string, answer: () => unknown) => backend.onPath(`/rest/v1/rpc/${name}`, () => json(answer()));

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999', phone: '+5350000009' });
  // None of these pages may fall back to the browser's own dialogs.
  vi.spyOn(window, 'confirm').mockImplementation(() => {
    throw new Error('window.confirm was called');
  });
  vi.spyOn(window, 'prompt').mockImplementation(() => {
    throw new Error('window.prompt was called');
  });
});
afterEach(() => {
  expect(window.confirm).not.toHaveBeenCalled();
  expect(window.prompt).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

// ── /drivers/[id] ─────────────────────────────────────────────
describe('driver page header', () => {
  const serve = (status: string) => {
    backend.onPath('/rest/v1/driver_documents', () => json([], {
      headers: { 'content-range': '*/0' },
    }));
    backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [{
      id: ID, user_id: USER_ID, status, is_online: false, created_at: '2026-07-01T12:00:00Z',
      suspended_at: null, suspended_reason: null,
      users: { full_name: 'Pedro Chofer', phone: '+5350000001', email: null, is_active: true, wallet_accounts: [] },
    }]));
    backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [
      { id: 'v-1', driver_id: ID, type: 'triciclo', make: 'X', model: 'Y', color: 'rojo', plate_number: 'T1', is_active: true },
    ]));
  };
  const open = async () => {
    await renderScreen(withToasts(DriverDetailPage));
    await waitFor(() => expect(screenText()).toContain('Pedro Chofer'));
  };

  it('shows "Aprobar" without opening a menu, and says next to it why it is disabled', async () => {
    serve('under_review');
    await open();
    expect(menu()).toBeNull();
    const approve = getButton(at('drivers.action_approve'));
    expect(isDisabled(approve)).toBe(true);
    expect(approve.parentElement?.textContent).toContain(at('drivers.approve_missing_docs', { done: 0, total: 5 }));
    // Reject and delete are not next to it: they wait in the menu.
    expect(queryAllButtons(/^Rechazar/)).toHaveLength(0);
    expect(queryAllButtons('Eliminar cuenta')).toHaveLength(0);
  });

  it.each(['missing_count', 'truncated', 'denied'])(
    'keeps an incomplete document count unavailable next to approval: %s',
    async (response) => {
      serve('under_review');
      backend.onPath('/rest/v1/driver_documents', () => {
        if (response === 'denied') return json({ code: '42501', message: 'Denied' }, { status: 403 });
        return response === 'truncated'
          ? json([], { headers: { 'content-range': '*/101' } })
          : json([]);
      });
      await open();
      const approve = getButton(at('drivers.action_approve'));
      expect(isDisabled(approve)).toBe(true);
      expect(approve.parentElement?.textContent).toContain(at('panel_view.not_available'));
      expect(approve.parentElement?.textContent).not.toContain(at('drivers.approve_missing_docs', { done: 0, total: 5 }));
    },
  );

  it('keeps reject and delete in their own menu, and the wallet button out of it', async () => {
    serve('under_review');
    await open();
    expect(visibleOutsideMenu(/Ajustar saldo TriciCoin$/)).toHaveLength(1);
    await press(getButton(MORE()));
    const items = Array.from(menu()!.querySelectorAll('button')).map((b) => b.textContent);
    expect(items).toEqual([at('drivers.action_reject'), at('users.delete_account_btn')]);
    expect(menu()!.textContent).not.toContain('Ajustar saldo');
    expect(menu()!.textContent).not.toContain(at('drivers.action_approve'));
  });

  it('an approved driver: no approve button, suspend is in the menu and still asks for a reason', async () => {
    serve('approved');
    await open();
    expect(queryAllButtons(at('drivers.action_approve'))).toHaveLength(0);
    expect(queryAllButtons(/^Suspender/)).toHaveLength(0);
    await press(getButton(MORE()));
    await press(getButton(/^Suspender/));
    expect(menu()).toBeNull();
    expect(getField(/motivo/i)).toBeTruthy();
    expect(sent('ops_set_driver_status')).toHaveLength(0);
  });

  // TG-3: the driver reads what is written here, in the app and by e-mail. The operator has to know.
  it.each([
    ['reject', 'under_review', 'drivers.action_reject'],
    ['suspend', 'approved', 'drivers.action_suspend'],
  ] as const)('to %s, says that the driver reads the reason, and ties it to the field', async (_, status, action) => {
    serve(status);
    await open();
    await press(getButton(MORE()));
    await press(getButton(at(action)));
    const field = getField(/motivo/i);
    const hint = document.getElementById(field.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(at('drivers.reason_read_by_driver'));
  });

  it('a suspended driver: "Volver a aprobar" is visible and still asks before approving', async () => {
    serve('suspended');
    rpc('ops_set_driver_status', () => ({ success: true, status: 'approved', bonus: null }));
    await open();
    const reapprove = getButton(at('drivers.action_reapprove'));
    expect(reapprove.closest('[role="menu"]')).toBeNull();
    expect(isDisabled(reapprove)).toBe(false);
    await press(reapprove);
    expect(sent('ops_set_driver_status')).toHaveLength(0);
    await press(queryAllButtons(at('drivers.action_reapprove')).at(-1)!);
    await waitFor(() => expect(sent('ops_set_driver_status')).toHaveLength(1));
  });
});

// ── /users/[id] ───────────────────────────────────────────────
describe('user page header', () => {
  const serve = (isActive: boolean) =>
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{
      id: ID, full_name: 'Rita Pasajera', phone: '+5350000002', email: null, role: 'customer', level: 'bronce',
      is_active: isActive, preferred_language: 'es', created_at: '2026-07-01T12:00:00Z',
    }]));
  const open = async () => {
    await renderScreen(withToasts(UserDetailPage));
    await waitFor(() => expect(screenText()).toContain('Rita Pasajera'));
  };

  it('the wallet button is visible; blocking and deleting wait in the menu', async () => {
    serve(true);
    await open();
    expect(visibleOutsideMenu(/Ajustar saldo TriciCoin$/)).toHaveLength(1);
    expect(queryAllButtons(at('users.block_user'))).toHaveLength(0);
    expect(queryAllButtons(at('users.delete_account_btn'))).toHaveLength(0);
    await press(getButton(MORE()));
    const items = Array.from(menu()!.querySelectorAll('button')).map((b) => b.textContent);
    expect(items).toEqual([at('users.block_user'), at('users.delete_account_btn')]);
    await press(getButton(at('users.block_user')));
    expect(dialog()!.textContent).toContain(at('users.block_confirm'));
  });

  it('unblocking destroys nothing, so it stays visible', async () => {
    serve(false);
    await open();
    expect(visibleOutsideMenu(at('users.unblock_user'))).toHaveLength(1);
    await press(getButton(MORE()));
    expect(menu()!.textContent).not.toContain(at('users.block_user'));
  });
});

// ── /pois ─────────────────────────────────────────────────────
describe('places', () => {
  const place = (isActive: boolean) => ({
    id: 1, name: 'Servicentro', tricigo_category: 'gas_station', municipality: 'arroyo_naranjo', province: 'la_habana',
    source: 'overture', latitude: 23, longitude: -82, is_admin: false, is_active: isActive,
    updated_at: '2026-12-01T12:00:00Z', total_count: 1,
  });

  it('"Desactivar" is named and apart from "Editar", and still asks first', async () => {
    rpc('admin_list_pois', () => [place(true)]);
    await renderScreen(withToasts(PoisPage));
    await waitFor(() => expect(screenText()).toContain('Servicentro'));
    expect(queryAllButtons('Editar').length).toBeGreaterThan(0);
    expect(queryAllButtons(at('pois.deactivate'))).toHaveLength(0);
    await press(queryAllButtons(MORE())[0]!);
    await press(getButton(at('pois.deactivate')));
    expect(dialog()!.textContent).toContain('Servicentro');
    expect(sent('admin_update_poi')).toHaveLength(0);
  });

  it('draws the menu outside the table that cut it, and "Desactivar" there opens the confirmation (PR #1465)', async () => {
    rpc('admin_list_pois', () => [place(true)]);
    await renderScreen(withToasts(PoisPage));
    await waitFor(() => expect(screenText()).toContain('Servicentro'));
    const trigger = queryAllButtons(MORE())[0]!;
    await press(trigger);
    const m = menu()!;
    // DataTable's card is overflow-hidden and its table overflow-x-auto: in there, Chrome showed
    // 5 of the item's 36 px and a click in its middle fell on the page behind.
    expect(m.parentElement).toBe(document.body);
    expect(m.style.position).toBe('fixed');
    expect(m.closest('.admin-card')).toBeNull();
    expect(m.parentElement!.closest('[class*="overflow-"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(m.id);
    await press(getButton(at('pois.deactivate')));
    expect(menu()).toBeNull();
    expect(dialog()!.textContent).toContain('Servicentro');
    expect(sent('admin_update_poi')).toHaveLength(0);
  });

  it('an inactive place has nothing to deactivate', async () => {
    rpc('admin_list_pois', () => [place(false)]);
    await renderScreen(withToasts(PoisPage));
    await waitFor(() => expect(screenText()).toContain('Servicentro'));
    expect(queryAllButtons(MORE())).toHaveLength(0);
  });
});

// ── /pois/submissions ─────────────────────────────────────────
describe('suggested places', () => {
  // DataTable draws each row twice: the table (md and up) and the phone card. Press the table's.
  const rowButton = (name: string) => {
    const hits = queryAllButtons(name).filter((b) => b.closest('table'));
    expect(hits).toHaveLength(1);
    return hits[0]!;
  };
  const serve = () => {
    rpc('list_poi_submissions', () => [{
      id: ID, submitted_by: USER_ID, name: 'Paladar Nuevo', tricigo_category: 'restaurant', lat: 23.1, lng: -82.3,
      address: null, notes: null, status: 'pending', submitter_role: 'client', created_at: '2026-12-01T12:00:00Z',
      moderator_id: null, moderated_at: null, rejection_reason: null, promoted_poi_id: null,
    }]);
  };
  const open = async () => {
    await renderScreen(withToasts(SubmissionsPage));
    await waitFor(() => expect(screenText()).toContain('Paladar Nuevo'));
  };

  it('approving asks in the panel dialog and approves only after confirming', async () => {
    serve();
    rpc('approve_poi_submission', () => ({ success: true, promoted_poi_id: 42 }));
    await open();
    await press(rowButton(at('poi_submissions.approve')));
    expect(sent('approve_poi_submission')).toHaveLength(0);
    expect(dialog()!.textContent).toContain(at('poi_submissions.approve_message', { name: 'Paladar Nuevo' }));
    await press(dialog()!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(sent('approve_poi_submission')).toEqual([{ p_submission_id: ID }]));
  });

  it('canceling the approval sends nothing', async () => {
    serve();
    await open();
    await press(rowButton(at('poi_submissions.approve')));
    await press(getButton('Cancelar'));
    expect(dialog()).toBeNull();
    expect(sent('approve_poi_submission')).toHaveLength(0);
  });

  it('rejecting needs a reason, written in the panel dialog', async () => {
    serve();
    rpc('reject_poi_submission', () => ({ success: true }));
    await open();
    await press(rowButton(at('poi_submissions.reject')));
    const confirm = dialog()!.querySelectorAll('button')[1] as HTMLElement;
    expect(isDisabled(confirm)).toBe(true);
    await typeInto(getField(at('poi_submissions.reject_reason')), '   ');
    expect(isDisabled(confirm)).toBe(true);
    await typeInto(getField(at('poi_submissions.reject_reason')), ' No existe ');
    expect(isDisabled(confirm)).toBe(false);
    await press(confirm);
    await waitFor(() => expect(sent('reject_poi_submission')).toEqual([{ p_submission_id: ID, p_reason: 'No existe' }]));
  });

  it('approve is the main button and reject is not its twin', async () => {
    serve();
    await open();
    const approve = rowButton(at('poi_submissions.approve'));
    const reject = rowButton(at('poi_submissions.reject'));
    expect(approve.className).toContain('bg-green-700');
    expect(approve.className).not.toContain('bg-green-500');
    // No solid red fill (the hover: tint does not count).
    expect(reject.className).not.toMatch(/(^|\s)bg-red-\d/);
  });
});

// ── ActionsMenu, in every page that uses it ───────────────────
// /pois puts it in a table row; /drivers/[id] and /users/[id] in the page header, inside the
// panel's scroll container. None of those containers may cut it or move it away from its button.
describe('the "Más acciones" menu', () => {
  const calls: string[] = [];
  function Host() {
    return (
      // A clickable row around it, as in a table with onRowClick.
      <div onClick={() => calls.push('row')}>
        <div id="scroller" className="overflow-hidden">
          <button type="button">Otro botón</button>
          <ActionsMenu
            label="Más acciones"
            items={[
              { key: 'block', label: 'Bloquear', onSelect: () => calls.push('block') },
              { key: 'off', label: 'No disponible', disabled: true, onSelect: () => calls.push('off') },
              { key: 'delete', label: 'Eliminar', tone: 'danger', onSelect: () => calls.push('delete') },
            ]}
          />
        </div>
      </div>
    );
  }
  const trigger = () => getButton('Más acciones');
  const keyDown = async (target: EventTarget, key: string) => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
  };
  /** The button sits at `box` and the open menu measures 224 × 120 px. */
  const layout = (box: { top: number; left: number }) => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = this.getAttribute('aria-haspopup') === 'menu'
        ? { top: box.top, left: box.left, bottom: box.top + 28, right: box.left + 28, width: 28, height: 28 }
        : { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 };
      return { ...r, x: r.left, y: r.top, toJSON: () => r } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'menu' ? 120 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'menu' ? 224 : 0;
    });
  };
  beforeEach(() => {
    calls.length = 0;
  });

  it('opens under its button, aligned to its right edge, when it fits', async () => {
    layout({ top: 100, left: 500 });
    await renderScreen(Host);
    await press(trigger());
    expect(menu()!.dataset.placement).toBe('down');
    expect(menu()!.style.top).toBe(`${100 + 28 + 4}px`);
    expect(menu()!.style.left).toBe(`${500 + 28 - 224}px`);
  });

  it('opens above its button near the bottom of the window (the last row of a long list)', async () => {
    const top = window.innerHeight - 40;
    layout({ top, left: 500 });
    await renderScreen(Host);
    await press(trigger());
    expect(menu()!.dataset.placement).toBe('up');
    expect(menu()!.style.top).toBe(`${top - 4 - 120}px`);
  });

  it('never leaves the window on the side: a button at the left edge of a phone', async () => {
    layout({ top: 100, left: 4 });
    await renderScreen(Host);
    await press(trigger());
    expect(menu()!.style.left).toBe('8px');
  });

  it('puts the focus on the first item, moves with the arrows and skips what is disabled', async () => {
    await renderScreen(Host);
    await press(trigger());
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Bloquear'), 1000);
    await keyDown(document.activeElement!, 'ArrowDown');
    expect(document.activeElement?.textContent).toBe('Eliminar');
    await keyDown(document.activeElement!, 'ArrowDown');
    expect(document.activeElement?.textContent).toBe('Bloquear');
    await keyDown(document.activeElement!, 'End');
    expect(document.activeElement?.textContent).toBe('Eliminar');
  });

  it('Escape closes it and gives the focus back to its button', async () => {
    await renderScreen(Host);
    await press(trigger());
    await keyDown(document.activeElement ?? document.body, 'Escape');
    expect(menu()).toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger());
  });

  it('Tab closes it on its button instead of leaving the page', async () => {
    await renderScreen(Host);
    await press(trigger());
    await keyDown(document.activeElement!, 'Tab');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('a press outside closes it', async () => {
    await renderScreen(Host);
    await press(trigger());
    const outside = getButton('Otro botón');
    await act(async () => {
      outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(menu()).toBeNull();
  });

  it('scrolling what is behind it closes it, instead of leaving it away from its button', async () => {
    await renderScreen(Host);
    await press(trigger());
    await act(async () => {
      document.getElementById('scroller')!.dispatchEvent(new Event('scroll'));
    });
    expect(menu()).toBeNull();
  });

  it('choosing an item runs it once, closes the menu and gives the focus back, without opening the row', async () => {
    await renderScreen(Host);
    await press(trigger());
    await press(getButton('Eliminar'));
    expect(calls).toEqual(['delete']);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });
});
