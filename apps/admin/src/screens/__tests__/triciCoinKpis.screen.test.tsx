// ============================================================
// Panel: the TriciCoin KPI tiles of Ganancias and Billetera (TG-81).
//
// The tiles print the amount and the unit apart. They used to strip " TC"
// from the wallet formatter's text; once the formatter spelled "TriciCoin"
// (TG-81) the strip matched nothing and a tile read "123,456 TriciCoin TC".
// The amount now comes from formatTriciCoinNumber, which has no unit.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

vi.mock('@/lib/panelRole', () => ({
  usePanelRole: () => ({ role: 'super_admin', loading: false }),
}));

vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ userId: 'a0000000-0000-4000-8000-000000000001', loading: false }),
}));

import EarningsPage from '@/app/earnings/page';
import WalletPage from '@/app/wallet/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
});

describe('panel TriciCoin KPI tiles (TG-81)', () => {
  it('Ganancias: each tile shows the amount once, without the name glued to it', async () => {
    backend.onPath('/rest/v1/rpc/get_platform_earnings', () =>
      json({
        platform_balance: 123456,
        earnings_today: 1500,
        earnings_this_week: 20000,
        earnings_this_month: 80000,
        total_commission_all_time: 900000,
        commission_rate: 0.15,
      }),
    );
    await renderScreen(() => (
      <AdminToastProvider>
        <EarningsPage />
      </AdminToastProvider>
    ));

    await waitFor(() => expect(screenText()).toContain('123,456'), 15000);
    expect(screenText()).toContain('80,000');
    expect(screenText()).not.toMatch(/TriciCoin\s*TC|TriciCoin\s*TRC/);
  }, 30000);

  it('Billetera: TriciCoin en circulación shows the amount once', async () => {
    backend.onPath('/rest/v1/rpc/get_admin_wallet_stats', () =>
      json({ total_in_circulation: 654321, pending_recharges: 0, pending_redemptions: 0 }),
    );
    await renderScreen(() => (
      <AdminToastProvider>
        <WalletPage />
      </AdminToastProvider>
    ));

    await waitFor(() => expect(screenText()).toContain('654,321'), 15000);
    expect(screenText()).not.toMatch(/654,321\s*TriciCoin/);
  }, 30000);
});
