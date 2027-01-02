// ============================================================
// Cuenta Corporativa: the kinds of ride a company pays (TG-9 point 11).
// The form offered "Triciclo Cargo", a service nobody can ask for: a company
// that ticked only that had every ride refused, its deliveries too.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
// The payment WebView is a native module.
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
}));

import CorporateProfileScreen from '../../../app/profile/corporate';
import { useAuthStore } from '@/stores/auth.store';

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
  useAuthStore.setState({ user: { id: USER } as never });
});

describe('client Cuenta Corporativa, kinds of ride', { timeout: 30_000 }, () => {
  it('does not offer "Triciclo Cargo", and a company that had it saves "mensajeria"', async () => {
    await renderScreen(CorporateProfileScreen);
    const edit = await waitFor(() => getButton(tr('corporate.policies_section', { ns: 'rider' })));
    // The account's own list says the name people know, not the stored value.
    expect(screenText()).toContain('Mensajería');
    expect(screenText()).not.toContain('mensajeria');

    await press(edit);
    const save = await waitFor(() => getButton(tr('corporate.save_policies', { ns: 'rider' })));
    expect(screenText()).toContain('Moto'); // the kinds to choose from
    expect(screenText()).not.toContain('Triciclo Cargo');

    await press(save);
    const saved = await waitFor(() => {
      const patch = backend.requests.find((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/corporate_accounts'));
      expect(patch).toBeDefined();
      return patch!;
    });
    expect(saved.body).toMatchObject({ allowed_service_types: ['mensajeria'] });
  });
});
