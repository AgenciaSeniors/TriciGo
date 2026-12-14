// ============================================================
// Driver Credit tab (app/(tabs)/wallet.tsx), TG-97.
//
// QA Triciclo: 5,371 CUP, of which 1,446 came from a TriciCoin ride (anchor $1.48) and 3,925 from
// the approval bonus less commissions (unbacked_cup). The tab said "≈ $1.48 · valor protegido",
// as if the whole balance were worth $1.48. Approved on 6/12: the dollars of the whole balance at
// the day's rate and, apart, the protected part. The list also has to show the bonus, which only
// get_my_wallet_transactions (00729) returns.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { getByText, screenText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { i18n } from '@tricigo/i18n';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import WalletScreen from '../../../app/(tabs)/wallet';

const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const ACCOUNT = 'ac000000-0000-4000-8000-000000000001';

let backend: FakeSupabase;

function wallet(opts: { anchorUsdCents: string | null; unbackedCup: number | null }) {
  backend.onPath('/rest/v1/rpc/get_wallet_summary', () =>
    json([{ available_balance: 5371, held_balance: 0, total_earned: 6446, total_spent: 1075, currency: 'TRC', account_id: ACCOUNT }]),
  );
  backend.onPath('/rest/v1/exchange_rates', (req) =>
    restRowsResponse(req, [{ id: 'r1', usd_cup_rate: 980, is_current: true, source: 'eltoque_api', fetched_at: '2026-12-06T12:00:00Z' }]),
  );
  backend.onPath('/rest/v1/wallet_accounts', (req) =>
    restRowsResponse(req, [{
      balance: 5371, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null,
      migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: opts.anchorUsdCents, unbacked_cup: opts.unbackedCup,
    }]),
  );
  backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () =>
    json([{
      id: 'tx-bonus', type: 'promo_credit', status: 'posted', reference_type: 'driver_approval_bonus',
      reference_id: null, description: '', metadata: null, created_by: null, idempotency_key: null,
      created_at: '2026-12-06T18:00:00Z',
      ledger_entries: [{ account_id: ACCOUNT, amount: 5000, balance_after: 5000 }],
    }]),
  );
  backend.onPath('/rest/v1/wallet_receipts', (req) => emptyRestResponse(req));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
});

describe('driver Credit tab: the dollar line under the balance', () => {
  it.each([
    ['es', 'Entró', 'Salió'],
    ['en', 'In', 'Out'],
    ['pt', 'Entrou', 'Saiu'],
  ])('%s labels all credits and debits without calling them earnings', async (language, incoming, outgoing) => {
    await i18n.changeLanguage(language);
    wallet({ anchorUsdCents: null, unbackedCup: 5371 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(getByText(incoming).parentElement!.textContent).toContain('6,446 CUP'), 2000);
    expect(getByText(outgoing).parentElement!.textContent).toContain('1,075 CUP');
  });

  it('part of the balance anchored: the whole balance in dollars, and the protected part apart', async () => {
    wallet({ anchorUsdCents: '148.0000', unbackedCup: 3925 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('≈ $5.48 · $1.48 con valor protegido'));
    expect(screenText()).not.toContain('≈ $1.48 · valor protegido');
  });

  it('no anchor: only the equivalent', async () => {
    wallet({ anchorUsdCents: null, unbackedCup: 5371 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('≈ $5.48'));
    expect(screenText()).not.toContain('valor protegido');
  });

  it('the whole balance anchored: says so without a second amount', async () => {
    wallet({ anchorUsdCents: '548.0000', unbackedCup: 0 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('≈ $5.48 · con valor protegido'));
  });

  it('lists the approval bonus, which the old direct read never returned', async () => {
    wallet({ anchorUsdCents: '148.0000', unbackedCup: 3925 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('+5,000'));
    expect(screenText()).toContain('Bono');
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rpc/get_my_wallet_transactions'))).toBe(true);
  });
});
