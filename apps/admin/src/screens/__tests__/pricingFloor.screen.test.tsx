// The server refuses a ride under the minimum of its service (tg_rides_validate_estimated_fare). A price band in use
// with a lower one would quote rides that nobody can request, so the panel does not save it: creating it, changing it or
// turning it on (Codex on 00856, third round, B01: Moto Deportiva, floor 569, band 500).
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exchangeRateService } from '@tricigo/api';
import { formatCUP } from '@tricigo/utils';
import { getButton, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import PricingPage from '@/app/settings/pricing/page';

vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

const a = (key: string, options: Record<string, unknown> = {}) => tr(key, { ...options, ns: 'admin' });
const FLOOR = 569;
const SAID = a('pricing.min_below_service', { min: formatCUP(FLOOR) });
const RULE = {
  id: 'sport', service_type: 'moto_deportiva', zone_id: null, is_active: true, day_of_week: null, time_window_start: '06:00:00', time_window_end: '12:00:00',
  base_fare_cup: 0, per_km_rate_cup: 275, per_minute_rate_cup: 20, min_fare_cup: 781,
};
let backend: FakeSupabase;
let rule: Record<string, unknown>;
let floorRead: () => Response;
/** What is in the database when the panel writes: `rule`, unless somebody else changed it after it was read. */
let stored: Record<string, unknown> | null;
const writes = () => backend.requests.filter((r) => r.method !== 'GET' && r.path.startsWith('/rest/v1/pricing_rules'));

beforeEach(() => {
  exchangeRateService.invalidateCache();
  rule = { ...RULE };
  stored = null;
  floorRead = () => json([{ id: 'c1', slug: 'moto_standard', min_fare_cup: 781 }, { id: 'c2', slug: 'moto_deportiva', min_fare_cup: FLOOR }]);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_fresh_exchange_rate', () => json(980));
  backend.onPath('/rest/v1/service_type_configs', () => floorRead());
  backend.onPath('/rest/v1/pricing_rules', (req) => {
    if (req.method === 'GET') return restRowsResponse(req, [rule]);
    if (req.method !== 'PATCH') return json(null);
    // An UPDATE writes the rows that its filters find, and says which ones.
    const now = stored ?? rule;
    const filters = [...new URLSearchParams(req.path.split('?')[1])].filter(([, value]) => value.startsWith('eq.'));
    return json(filters.every(([column, value]) => `eq.${String(now[column])}` === value) ? [{ id: now.id }] : []);
  });
});

const open = async () => {
  const { container } = await renderScreen(() => <AdminToastProvider><PricingPage /></AdminToastProvider>);
  await waitFor(() => expect(queryAllButtons(a('common.edit')).length).toBeGreaterThan(0));
  return container;
};

describe('the minimum of a price band', { timeout: 20_000 }, () => {
  async function edit(minimum: number) {
    const container = await open();
    await press(queryAllButtons(a('common.edit'))[0]!);
    const amounts = container.querySelectorAll<HTMLInputElement>('input[type="number"]');
    await typeInto(amounts[amounts.length - 1]!, String(minimum));
    await press(getButton(a('common.save')));
  }

  it.each([500, FLOOR - 1])('is not saved at %s, under the one of the service', async (minimum) => {
    await edit(minimum);
    await waitFor(() => expect(screenText()).toContain(SAID));
    expect(writes()).toHaveLength(0);
  });

  it.each([FLOOR, 780])('is saved at %s', async (minimum) => {
    await edit(minimum);
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.body).toMatchObject({ min_fare_cup: minimum });
    expect(screenText()).not.toContain(SAID);
  });

  it('can be changed in a band that is off, and then it is not turned on', async () => {
    rule = { ...RULE, is_active: false, min_fare_cup: 500 };
    await open();
    await press(getButton(a('common.inactive')));
    await waitFor(() => expect(screenText()).toContain(SAID));
    expect(writes()).toHaveLength(0);
  });

  // Codex, fourth round: the band on screen has 781, and another administrator left it at 500 meanwhile.
  it('of a band that somebody else changed is not taken for the one on screen: nothing is written, and it says so', async () => {
    rule = { ...RULE, is_active: false };
    await open();
    stored = { ...rule, min_fare_cup: 500 };
    await press(getButton(a('common.inactive')));
    await waitFor(() => expect(screenText()).toContain(a('pricing.rule_changed')));
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.path).toContain('min_fare_cup=eq.781');
  });

  it('is read again after that, and the new one is the one checked', async () => {
    rule = { ...RULE, is_active: false };
    await open();
    rule = { ...rule, min_fare_cup: 500 };
    await press(getButton(a('common.inactive')));
    await waitFor(() => expect(screenText()).toContain(a('pricing.rule_changed')));
    await waitFor(() => expect(screenText()).toContain('500'));
    await press(getButton(a('common.inactive')));
    await waitFor(() => expect(screenText()).toContain(SAID));
    expect(writes()).toHaveLength(1);
  });

  it('of a band that is off can be low, but not if somebody turned it on meanwhile', async () => {
    rule = { ...RULE, is_active: false };
    const container = await open();
    stored = { ...rule, is_active: true };
    await press(queryAllButtons(a('common.edit'))[0]!);
    const amounts = container.querySelectorAll<HTMLInputElement>('input[type="number"]');
    await typeInto(amounts[amounts.length - 1]!, '500');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(screenText()).toContain(a('pricing.rule_changed')));
    expect(writes()[0]!.path).toContain('is_active=eq.false');
  });

  it('is not saved without knowing the one of the service', async () => {
    floorRead = () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
    await edit(500);
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/service_type_configs'))).toBe(true));
    expect(writes()).toHaveLength(0);
  });

  it('is not created under it either, and says so at the field', async () => {
    const container = await open();
    await press(getButton('+ ' + a('pricing.create_rule')));
    await selectOption(container.querySelector<HTMLOptionElement>('option[value="moto_deportiva"]')!.closest('select')!, 'moto_deportiva');
    const amounts = container.querySelectorAll<HTMLInputElement>('input[type="number"]');
    await typeInto(amounts[3]!, '500');
    await press(getButton(a('common.create')));
    await waitFor(() => expect(screenText()).toContain(SAID));
    expect(writes()).toHaveLength(0);
    await typeInto(amounts[3]!, String(FLOOR));
    await press(getButton(a('common.create')));
    await waitFor(() => expect(writes()).toHaveLength(1));
  });
});
