// ============================================================
// Web gift page (/wallet/gift) and the balance it gives from (TG-111).
//
// A failed balance request ended as 0: the page showed "0 TRC", and an amount
// typed after looking up a friend read "Saldo insuficiente". It also hid the
// code to receive gifts, because the code loaded in the same request. Now the
// page says the balance could not be loaded, with a retry, keeps the code on
// screen, and offers the send flow only once the balance is known. A real 0
// is still shown as 0.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/wallet/gift',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import GiftPage from '@/app/wallet/gift/page';

const MY_CODE = 'TRIC1234';

let backend: FakeSupabase;

function walletRow(balance: number) {
  return {
    balance,
    held_balance: 0,
    balance_usd_cents: null,
    held_balance_usd_cents: null,
    migration_rate: null,
    migration_bonus_pct: null,
    anchor_usd_cents: null,
  };
}

function serverError(): Response {
  return json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
}

function balanceReads(): FakeRequest[] {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/wallet_accounts'));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json(MY_CODE));
  await backend.signIn(RIDER);
});

const FIND = () => tr('gift.find_recipient');
const LOAD_ERROR = () => tr('gift.balance_load_error');
const RETRY = () => tr('retry');

describe('web gift page: the balance', () => {
  it('shows the balance and the send flow when it loads', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(1500)]));
    await renderScreen(GiftPage);

    await waitFor(() => getByText('1,500 TRC'));
    expect(screenText()).toContain(FIND());
    expect(screenText()).toContain(MY_CODE);
    expect(screenText()).not.toContain(LOAD_ERROR());
  });

  it('a real balance of 0 is still shown as 0', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(0)]));
    await renderScreen(GiftPage);

    await waitFor(() => getByText('0 TRC'));
    expect(screenText()).not.toContain(LOAD_ERROR());
    expect(screenText()).toContain(MY_CODE);
  });

  it('a failed balance request is not 0: it says so, keeps the code, and a retry loads it', async () => {
    let fail = true;
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      fail ? serverError() : restRowsResponse(req, [walletRow(800)]),
    );
    await renderScreen(GiftPage);

    await waitFor(() => getByText(LOAD_ERROR()));
    expect(screenText()).not.toContain('0 TRC');
    expect(screenText()).not.toContain(FIND());
    expect(screenText()).toContain(MY_CODE);

    fail = false;
    await press(getButton(RETRY()));

    await waitFor(() => getByText('800 TRC'));
    expect(screenText()).not.toContain(LOAD_ERROR());
    expect(screenText()).toContain(FIND());
    expect(queryAllButtons(RETRY())).toHaveLength(0);
    expect(balanceReads()).toHaveLength(2);
  });

  it('a retry that fails again keeps the error', async () => {
    backend.onPath('/rest/v1/wallet_accounts', () => serverError());
    await renderScreen(GiftPage);

    await waitFor(() => getByText(LOAD_ERROR()));
    await press(getButton(RETRY()));

    await waitFor(() => expect(balanceReads()).toHaveLength(2));
    await waitFor(() => getByText(LOAD_ERROR()));
    expect(screenText()).not.toContain('0 TRC');
    expect(screenText()).not.toContain(FIND());
  });
});
