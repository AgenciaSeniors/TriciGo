// ============================================================
// TG-120, round 1 (R1-02): the driver page previewed an adjustment in
// TriciCoin, then confirmed it as "Nuevo balance: 1,500 CUP" and drew the
// work balance in CUP. The whole flow, on the driver page and on the user
// page, names the work balance in TriciCoin, positive or negative.
// ============================================================
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatTRC } from '@tricigo/utils';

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
import { AdminToastProvider } from '@/components/ui/AdminToast';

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
let balance = 0;
const adjustCalls = () => backend.requests.filter((r) => r.path.endsWith('/rpc/admin_adjust_wallet_keyed')).map((r) => r.body);
const workWallet = () => ({
  account_type: 'tricicoin', balance, held_balance: 0, is_active: true, is_frozen: false, frozen_reason: null,
});

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/admin_adjust_wallet_keyed', (req) => {
    const body = req.body as { p_amount_cup: number };
    balance += body.p_amount_cup;
    return json({ transaction_id: 'tx-1', account_id: 'acc-1', amount_cup: body.p_amount_cup, new_balance: balance });
  });
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999', phone: '+5350000009' });
});
afterEach(() => vi.restoreAllMocks());

async function adjust(direction: 'credit' | 'debit', amount: number) {
  await press(getButton(/Ajustar saldo TriciCoin$/));
  await press(getButton('Conductor'));
  if (direction === 'debit') await press(getButton('− Quitar'));
  await typeInto(document.querySelector('[role="dialog"] input[type="number"], input[type="number"]') as HTMLInputElement, String(amount));
  await typeInto(document.querySelector('textarea') as HTMLTextAreaElement, 'Ajuste de prueba');
  const sign = direction === 'credit' ? '\\+' : '−';
  expect(screenText()).toMatch(new RegExp(`${sign}${amount.toLocaleString('es-CU')}\\s*TriciCoin\\s*→\\s*saldo de trabajo del conductor`));
  await press(getButton('Confirmar ajuste'));
}

const cases = [
  { name: 'positive', start: 0, direction: 'credit' as const, amount: 1500, end: 1500 },
  { name: 'negative', start: 200, direction: 'debit' as const, amount: 700, end: -500 },
];

describe('driver page: adjust the work balance', () => {
  const serve = () => {
    backend.onPath('/rest/v1/driver_documents', () => json([], { headers: { 'content-range': '*/0' } }));
    backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [{
      id: ID, user_id: USER_ID, status: 'approved', is_online: false, created_at: '2026-07-01T12:00:00Z',
      suspended_at: null, suspended_reason: null,
      users: { full_name: 'Pedro Chofer', phone: '+5350000001', email: null, is_active: true, wallet_accounts: [workWallet()] },
    }]));
  };

  it.each(cases)('$name: the card, the preview and the confirmation say TriciCoin', async ({ start, direction, amount, end }) => {
    balance = start;
    serve();
    await renderScreen(withToasts(DriverDetailPage));
    await waitFor(() => expect(screenText()).toContain('Pedro Chofer'));
    expect(screenText()).toContain(`Disponible${formatTRC(start)}`);
    await adjust(direction, amount);
    await waitFor(() => expect(screenText()).toContain(`Saldo ajustado. Nuevo saldo: ${formatTRC(end)}`));
    await waitFor(() => expect(screenText()).toContain(`Disponible${formatTRC(end)}`));
    expect(adjustCalls()[0]).toMatchObject({ p_account_type: 'tricicoin', p_amount_cup: direction === 'credit' ? amount : -amount });
    expect(screenText()).not.toMatch(/\bCUP\b|Nuevo balance/);
  });
});

describe('user page: adjust a driver work balance', () => {
  const AVAILABLE = tr('users.label_available_balance', { ns: 'admin' });
  /** The text of the "Saldo de trabajo (TriciCoin)" card alone. */
  const workCard = () => {
    const title = Array.from(document.querySelectorAll('p')).find((el) => el.textContent === tr('users.work_wallet', { ns: 'admin', defaultValue: 'Saldo de trabajo (TriciCoin)' }));
    return title?.parentElement?.textContent ?? '';
  };
  const serve = () => {
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{
      id: ID, full_name: 'Pedro Chofer', phone: '+5350000001', email: null, role: 'driver', level: 'bronce',
      is_active: true, preferred_language: 'es', created_at: '2026-07-01T12:00:00Z',
    }]));
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, req.path.includes('tricicoin') || decodeURIComponent(req.path).includes('tricicoin') ? [workWallet()] : []));
  };

  it.each(cases)('$name: the confirmation and the card say TriciCoin', async ({ start, direction, amount, end }) => {
    balance = start;
    serve();
    await renderScreen(withToasts(UserDetailPage));
    await waitFor(() => expect(screenText()).toContain('Pedro Chofer'));
    await waitFor(() => expect(workCard()).toContain(`${AVAILABLE}${formatTRC(start)}`));
    await adjust(direction, amount);
    await waitFor(() => expect(screenText()).toContain(`Saldo ajustado. Nuevo saldo: ${formatTRC(end)}`));
    // In the card itself: the toast above names the same amount.
    await waitFor(() => expect(workCard()).toContain(`${AVAILABLE}${formatTRC(end)}`));
    expect(adjustCalls()).toHaveLength(1);
    expect(adjustCalls()[0]).toMatchObject({ p_account_type: 'tricicoin', p_amount_cup: direction === 'credit' ? amount : -amount });
    expect(screenText()).not.toMatch(/Nuevo balance/);
  });
});
