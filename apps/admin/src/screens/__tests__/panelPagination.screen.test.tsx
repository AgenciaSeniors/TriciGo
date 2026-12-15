import type { ComponentProps, ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getSelect, isDisabled, press, renderScreen, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import RidesPage from '@/app/rides/page';
import PricingPage from '@/app/settings/pricing/page';
import UsersPage from '@/app/users/page';
import GiftsPage from '@/app/wallet/gifts/page';
import ReceiptsPage from '@/app/wallet/receipts/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
  search: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => navigation.search,
  usePathname: () => '/rides',
}));
vi.mock('next/link', () => ({
  default: (props: ComponentProps<'a'>) => <a {...props} />,
}));
vi.mock('@/lib/panelRole', () => ({
  usePanelRole: () => ({ role: 'super_admin', loading: false }),
}));

const AT = '2026-12-08T15:00:00Z';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const previous = () => getButton(/^(Página )?anterior$/i);
const next = () => getButton(/^(Página )?siguiente$/i);

let backend: FakeSupabase;

function serveRows(
  table: string,
  rows: Record<string, unknown>[],
  filterRows?: (rows: Record<string, unknown>[], params: URLSearchParams) => Record<string, unknown>[],
) {
  backend.onPath(`/rest/v1/${table}`, (req) => {
    const params = new URL(req.path, 'https://screen-test.invalid').searchParams;
    const offset = Number(params.get('offset') ?? '0');
    const limit = Number(params.get('limit') ?? rows.length);
    const serviceType = params.get('service_type')?.replace(/^eq\./, '');
    const matches = serviceType ? rows.filter((row) => row.service_type === serviceType) : rows;
    return restRowsResponse(req, (filterRows?.(matches, params) ?? matches).slice(offset, offset + limit));
  });
}

function requestedPage(table: string, offset: number, limit: number) {
  return backend.requests.some((request) => {
    const url = new URL(request.path, 'https://screen-test.invalid');
    return url.pathname === `/rest/v1/${table}`
      && url.searchParams.get('offset') === String(offset)
      && url.searchParams.get('limit') === String(limit);
  });
}

function renderPanel(Page: ComponentType) {
  return renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
}

function pricingRows(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLTableRowElement>('table tbody tr')]
    .filter((row) => row.cells.length === 9);
}

const rides = Array.from({ length: 21 }, (_, index) => ({
  id: `ride-${index + 1}`, pickup_address: `Origen ${index + 1}`, dropoff_address: 'Destino',
  status: 'searching', service_type: 'triciclo_basico', ride_mode: 'passenger',
  payment_method: 'cash', estimated_fare_cup: 100, created_at: AT,
}));
const users = Array.from({ length: 21 }, (_, index) => ({
  id: `user-${index + 1}`, full_name: `Usuario de prueba ${index + 1}`, role: 'customer',
  is_active: true, created_at: AT,
}));
const rules = Array.from({ length: 21 }, (_, index) => ({
  id: `rule-${index + 1}`, service_type: 'triciclo_basico', zone_id: `zone-${index + 1}`,
  base_fare_cup: 100, per_km_rate_cup: 10, per_minute_rate_cup: 1, min_fare_cup: 20, is_active: true,
}));

function giftRow(id: number) {
  return {
    id: `gift-${id}`, from_user_id: null, to_user_id: USER_ID,
    to_user: { full_name: `Destinatario ${id}` }, amount: 100, kind: 'gift', created_at: AT,
  };
}

describe('panel list pagination', { timeout: 30_000 }, () => {
  beforeEach(async () => {
    backend = installFakeSupabase();
    backend.onPath('/rest/v1/', emptyRestResponse);
    backend.onPath('/rest/v1/rpc/', () => json(null));
    await backend.signIn({ id: USER_ID });
    serveRows('zones', rules.map((rule, index) => ({ id: rule.zone_id, name: `Zona de prueba ${index + 1}` })));
  });

  it.each([
    { Page: RidesPage, table: 'panel_rides', rows: rides },
    { Page: UsersPage, table: 'users', rows: users },
  ])('requests and shows 10 rows after resizing $table', async ({ Page, table, rows }) => {
    serveRows(table, rows);
    const { container } = await renderPanel(Page);
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(20));

    const size = getSelect('Por página');
    expect(size.value).toBe('20');
    await selectOption(size, '10');

    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(10));
    expect(requestedPage(table, 0, 10)).toBe(true);
    expect(isDisabled(next())).toBe(false);
    await press(next());
    await waitFor(() => expect(requestedPage(table, 10, 10)).toBe(true));
    expect(container.querySelectorAll('tbody tr')).toHaveLength(10);
    await press(next());
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(1));
    expect(isDisabled(next())).toBe(true);
  });

  it.each([20, 21])('uses a lookahead and lists every rule once with %i pricing rules', async (count) => {
    serveRows('pricing_rules', rules.slice(0, count));
    const { container } = await renderPanel(PricingPage);
    const rows = () => pricingRows(container);
    await waitFor(() => expect(rows()).toHaveLength(20));
    expect(requestedPage('pricing_rules', 0, 20)).toBe(true);
    expect(requestedPage('pricing_rules', 20, 1)).toBe(true);
    expect(isDisabled(next())).toBe(count === 20);
    expect(rows().some((row) => row.textContent?.includes('Zona de prueba 21'))).toBe(false);

    if (count === 21) {
      await press(next());
      await waitFor(() => expect(rows()).toHaveLength(1));
      expect(rows()[0]?.textContent).toContain('Zona de prueba 21');
      expect(requestedPage('pricing_rules', 20, 20)).toBe(true);
      expect(isDisabled(next())).toBe(true);
      expect(isDisabled(previous())).toBe(false);
    }
  });

  it('checks for another pricing rule within the selected service', async () => {
    serveRows('pricing_rules', [...rules.slice(0, 20), { ...rules[20], service_type: 'moto_standard' }]);
    const { container } = await renderPanel(PricingPage);
    await waitFor(() => expect(isDisabled(next())).toBe(false));

    await press(getButton(tr('pricing.filter_triciclo', { ns: 'admin' })));

    await waitFor(() => expect(isDisabled(next())).toBe(true));
    expect(pricingRows(container)).toHaveLength(20);
  });

  it.each([
    {
      Page: GiftsPage, table: 'wallet_transfers', size: 20,
      makeRow: giftRow,
      lastLabel: 'Destinatario 21',
    },
    {
      Page: ReceiptsPage, table: 'wallet_receipts', size: 50,
      makeRow: (id: number) => ({
        id: `receipt-${id}`, receipt_no: `Comprobante ${id}`, user_id: USER_ID,
        usd_charged: '10', fee_usd: '1', tc_credited: '9', cup_equivalent: '900', created_at: AT,
      }),
      lastLabel: 'Comprobante 51',
    },
  ])('can return from the last page of $table', async ({ Page, table, size, makeRow, lastLabel }) => {
    serveRows(table, Array.from({ length: size + 1 }, (_, index) => makeRow(index + 1)));
    const { container } = await renderPanel(Page);
    const rows = () => container.querySelectorAll('tbody tr');
    await waitFor(() => expect(rows()).toHaveLength(size));
    expect(isDisabled(previous())).toBe(true);
    expect(container.querySelector('select')).toBeNull();
    await press(next());
    await waitFor(() => expect(rows()[0]?.textContent).toContain(lastLabel));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.lastElementChild?.classList.contains('right-0')).toBe(true);
    expect(isDisabled(next())).toBe(true);
    expect(isDisabled(previous())).toBe(false);
    await press(previous());
    await waitFor(() => expect(rows()).toHaveLength(size));
    expect(isDisabled(previous())).toBe(true);
  });

  it('finds reversed gifts before taking the first page', async () => {
    const active = Array.from({ length: 20 }, (_, index) => giftRow(index + 1));
    const reversed = { ...giftRow(21), reversed_at: AT };
    serveRows('wallet_transfers', [...active, reversed], (rows, params) =>
      params.get('or') === '(reversed_at.not.is.null,kind.eq.gift_reversal)' ? [reversed] : rows,
    );
    const { container } = await renderPanel(GiftsPage);
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(20));

    await press(getButton('Revertidos'));

    await waitFor(() => expect(container.querySelector('tbody tr')?.textContent).toContain('Destinatario 21'));
    expect(isDisabled(next())).toBe(true);
  });
});
