// ============================================================
// /drivers (TG-4): the drivers on "Solo mensajería" are marked, counted over
// all the approved drivers, and can be filtered. Before migration 00744 the
// count cannot be read, and the page looks as it did.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSelect, renderScreen, screenText, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/drivers' }));

import DriversPage from '@/app/drivers/page';

const driver = (id: string, full_name: string, extra: Record<string, unknown>) => ({
  id, user_id: id, full_name, phone: '+5350000001', email: null, status: 'approved', is_online: true,
  rating_avg: 5, created_at: '2026-12-01T12:00:00Z', vehicle_type: 'moto', plate_number: 'M1', cargo_only: false, ...extra,
});
const ROWS = [
  driver('d-1', 'Ana Moto', {}),
  driver('d-2', 'Beto Bici', { vehicle_type: 'bicicleta', plate_number: '', cargo_only: true }),
];

let backend: FakeSupabase;
let countable: boolean;

beforeEach(() => {
  countable = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/panel_driver_profiles', (req) => {
    if (req.method === 'HEAD') {
      return countable
        ? new Response(null, { status: 200, headers: { 'content-range': '*/7' } })
        : new Response(null, { status: 400 });
    }
    return json(req.path.includes('cargo_only=eq.true') ? ROWS.filter((r) => r.cargo_only) : ROWS);
  });
});

describe('the drivers list', () => {
  it('marks the bicycle without a plate, counts them all and filters', async () => {
    await renderScreen(DriversPage);
    await waitFor(() => expect(screenText()).toContain('Beto Bici'));
    expect(screenText()).toContain('Bicicleta');
    await waitFor(() => expect(screenText()).toContain('7 en solo mensajería'));

    await selectOption(getSelect('Tipo de trabajo'), 'cargo_only');
    await waitFor(() => expect(screenText()).not.toContain('Ana Moto'));
    expect(screenText()).toContain('Beto Bici');
  });

  it('shows neither the count nor the filter before the migration', async () => {
    countable = false;
    await renderScreen(DriversPage);
    await waitFor(() => expect(screenText()).toContain('Ana Moto'));
    expect(screenText()).not.toContain('en solo mensajería');
    expect(document.querySelector('select[aria-label="Tipo de trabajo"]')).toBeNull();
  });
});
