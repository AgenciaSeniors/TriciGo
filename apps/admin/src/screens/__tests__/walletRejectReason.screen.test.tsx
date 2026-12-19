// TG-297: a rejection reason belongs to the request it was typed for. The page used to store
// an async action that closed over the previous render's reason, so the first rejection sent an
// empty reason and the next one sent the cancelled text of another request.
import WalletPage from '@/app/wallet/page';
import { adminService } from '@tricigo/api/services/admin';
import type { ComponentProps } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, serve } from './pagingFixture';

const ADMIN = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

const nav = vi.hoisted(() => ({ role: 'super_admin', router: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => window.location.pathname,
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: nav.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: ADMIN }) }));

let backend: FakeSupabase;
let spy: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  nav.role = 'super_admin';
  window.history.replaceState(null, '', '/');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: ADMIN });
  // Both synthetic rows stay pending across every refresh.
  serve(backend, 'wallet_recharge_requests', [
    { id: A, status: 'pending', amount: 100, created_at: at, users: { full_name: 'Ana Alfa' } },
    { id: B, status: 'pending', amount: 90, created_at: at, users: { full_name: 'Beto Beta' } },
  ]);
  // Never reach the real service: the spy is the page-to-service boundary.
  spy = vi.spyOn(adminService, 'processRecharge').mockResolvedValue(undefined);
});
afterEach(() => {
  spy.mockRestore();
});

const render = () => renderScreen(() => <AdminToastProvider><WalletPage /></AdminToastProvider>);
function rowButton(name: string, label: 'Aprobar' | 'Rechazar'): HTMLButtonElement {
  const row = Array.from(document.querySelectorAll('tbody tr')).find(tr => tr.textContent?.includes(name));
  const button = Array.from(row?.querySelectorAll('button') ?? []).find(b => b.textContent?.trim() === label);
  if (!button) throw new Error(`No ${label} button for ${name}. Screen text: «${screenText()}»`);
  return button;
}
const reason = () => getField('Motivo del rechazo');
const dialogOpen = () => document.querySelector('[role="dialog"]') !== null;

async function reject(name: string, text: string) {
  await press(rowButton(name, 'Rechazar'));
  expect(reason().value).toBe('');
  await typeInto(reason(), text);
  await press(getButton('Confirmar'));
}

describe.each(['super_admin', 'admin'])('as %s', role => {
  beforeEach(() => {
    nav.role = role;
  });

  it('sends the typed reason, ignores a cancelled draft and starts B empty', async () => {
    await render();
    await reject('Ana Alfa', 'Alpha');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenLastCalledWith(A, ADMIN, false, 'Alpha');

    await press(rowButton('Ana Alfa', 'Rechazar'));
    expect(reason().value).toBe('');
    await typeInto(reason(), 'Cancelled');
    await press(getButton('Cancelar'));
    expect(dialogOpen()).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);

    await reject('Beto Beta', 'Beta');
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith(B, ADMIN, false, 'Beta');
  });

  it('keeps each reason with its request when one rejection follows another', async () => {
    await render();
    await reject('Ana Alfa', 'Alpha');
    await reject('Beto Beta', 'Beta');
    expect(spy.mock.calls).toEqual([[A, ADMIN, false, 'Alpha'], [B, ADMIN, false, 'Beta']]);
  });

  it('sends the last edit of the reason', async () => {
    await render();
    await press(rowButton('Beto Beta', 'Rechazar'));
    await typeInto(reason(), 'First');
    await typeInto(reason(), 'Second');
    await press(getButton('Confirmar'));
    expect(spy.mock.calls).toEqual([[B, ADMIN, false, 'Second']]);
  });

  it('starts a fresh dialog after a failed rejection', async () => {
    spy.mockRejectedValueOnce(new Error('Falló'));
    await render();
    await reject('Ana Alfa', 'Alpha');
    expect(spy.mock.calls).toEqual([[A, ADMIN, false, 'Alpha']]);
    await press(rowButton('Ana Alfa', 'Rechazar'));
    expect(reason().value).toBe('');
    await press(getButton('Cancelar'));
    await reject('Beto Beta', 'Gamma');
    expect(spy.mock.calls).toEqual([[A, ADMIN, false, 'Alpha'], [B, ADMIN, false, 'Gamma']]);
  });

  it('sends one call for a double click on confirm', async () => {
    let release!: () => void;
    spy.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    await render();
    await press(rowButton('Ana Alfa', 'Rechazar'));
    await typeInto(reason(), 'Alpha');
    const confirm = getButton('Confirmar');
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    expect(spy.mock.calls).toEqual([[A, ADMIN, false, 'Alpha']]);
    await act(async () => release());
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('approves with the existing arguments and never with a reason', async () => {
    await render();
    await press(rowButton('Ana Alfa', 'Rechazar'));
    await typeInto(reason(), 'Leftover');
    await press(getButton('Cancelar'));
    await press(rowButton('Ana Alfa', 'Aprobar'));
    expect(screenText()).toContain('Aprobar recarga');
    expect(document.querySelector('[role="dialog"] input')).toBeNull();
    await press(getButton('Confirmar'));
    expect(spy.mock.calls).toEqual([[A, ADMIN, true]]);
  });
});

it('gives the operator no reject action', async () => {
  nav.role = 'operator';
  await render();
  expect(screenText()).toContain('Ana Alfa');
  expect(screenText()).not.toContain('Rechazar');
  expect(spy).not.toHaveBeenCalled();
});
