// ============================================================
// Web, company account: the kinds of ride a company pays (TG-9 point 11).
// The form offered "Triciclo Cargo", a service nobody can ask for: a company
// that ticked only that had every ride refused, its deliveries too.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => navigation.params,
  usePathname: () => '/profile/corporate',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import CorporatePage from '@/app/profile/corporate/page';

const USER = '00000000-0000-4000-8000-00000000c001';
const COMPANY = {
  id: '00000000-0000-4000-8000-00000000c0a1', name: 'Empresa de prueba', status: 'approved', created_by: USER,
  monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0,
  allowed_service_types: ['triciclo_cargo'], allowed_hours_start: null, allowed_hours_end: null,
};
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/corporate_employees', (req) =>
    restRowsResponse(req, [{ role: 'admin', corporate_account_id: COMPANY.id, corporate_accounts: COMPANY }]));
  backend.onPath('/rest/v1/corporate_accounts', (req) =>
    req.method === 'PATCH' ? json([{ monthly_budget_trc: 0, per_ride_cap_trc: 0 }]) : restRowsResponse(req, [COMPANY]));
});

describe('web company account, kinds of ride', { timeout: 30_000 }, () => {
  it('does not offer "Triciclo Cargo", and a company that had it saves "mensajeria"', async () => {
    await renderScreen(CorporatePage);
    await waitFor(() => expect(screenText()).toContain(COMPANY.name));
    expect(screenText()).toContain('Mensajería');
    expect(screenText()).not.toContain('Triciclo Cargo');

    await press(await waitFor(() => getButton(/Editar pol/)));
    await waitFor(() => expect(queryAllButtons('Mensajería')).toHaveLength(1));
    expect(queryAllButtons('Triciclo Cargo')).toHaveLength(0);

    await press(getButton(/Guardar/));
    const saved = await waitFor(() => {
      const patch = backend.requests.find((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/corporate_accounts'));
      expect(patch).toBeDefined();
      return patch!;
    });
    expect(saved.body).toMatchObject({ allowed_service_types: ['mensajeria'] });
  });
});
