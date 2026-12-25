// ============================================================
// Panel: the acceptance rate on a driver's page (TG-494, 00857). With fewer than 5 counted offers
// there is no rate, and the page shows a dash. It used to read as 100 %.
// ============================================================

import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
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

/** What the metric with that label shows. */
async function metric(acceptance_rate: number | null): Promise<string> {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [{
    id: 'dp-1', user_id: 'u-1', status: 'approved', created_at: '2026-06-01T10:00:00Z', rating_avg: 4.8,
    total_rides_completed: 3, acceptance_rate, match_score: 60, total_rides_offered: 13,
    is_financially_eligible: true, negative_balance_since: null,
    users: { full_name: 'Conductor de prueba', phone: '+5355550199', email: null, wallet_accounts: [] },
  }]));
  await renderScreen(() => <AdminToastProvider><DriverDetailPage /></AdminToastProvider>);
  const label = tr('drivers.acceptance_rate', { ns: 'admin' });
  return waitFor(() => {
    const el = [...document.body.querySelectorAll<HTMLElement>('*')].find((e) => e.children.length === 0 && e.textContent?.trim() === label);
    expect(el).toBeTruthy();
    return el!.parentElement!.textContent!.replace(label, '').trim();
  }, 3000);
}

describe('panel: the acceptance rate of a driver', () => {
  it('is a dash with fewer than 5 counted offers, not 100 %', async () => {
    expect(await metric(null)).toBe('—');
  });

  it('is the rate, also when it is 0 %', async () => {
    expect(await metric(0)).toBe('0%');
  });
});
