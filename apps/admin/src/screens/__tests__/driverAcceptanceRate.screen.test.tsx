// Panel: the acceptance rate on a driver's page. It is NULL while he has too few offers to tell
// (00853); the page used to show that as 100 %.
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'dp-1' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));

import DriverDetailPage from '@/app/drivers/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

it.each([[null, '—'], [0, '0%'], [72.4, '72%']])('a rate of %s shows as %s', async (acceptance_rate, shown) => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [{
    id: 'dp-1', user_id: 'u-1', status: 'approved', created_at: '2026-06-01T10:00:00Z', rating_avg: 4.8, total_rides_completed: 3,
    acceptance_rate, match_score: 50, total_rides_offered: 12, is_financially_eligible: true, negative_balance_since: null,
    users: { full_name: 'Ana Pérez', phone: '+5355550199', email: null, wallet_accounts: [] },
  }]));
  await renderScreen(() => <AdminToastProvider><DriverDetailPage /></AdminToastProvider>);
  const label = tr('drivers.acceptance_rate', { ns: 'admin' });
  await waitFor(() => {
    const el = Array.from(document.querySelectorAll<HTMLElement>('*')).find((n) => !n.children.length && n.textContent === label);
    expect(el?.parentElement?.textContent?.replace(label, '').trim()).toBe(shown);
  }, 3000);
});
