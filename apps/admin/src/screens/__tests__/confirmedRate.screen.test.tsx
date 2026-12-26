import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { exchangeRateService } from '@tricigo/api';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import PricingPage from '@/app/settings/pricing/page';
import ServiceTypesPage from '@/app/settings/service-types/page';
import es from '../../../../../packages/i18n/src/locales/es/admin.json';
import en from '../../../../../packages/i18n/src/locales/en/admin.json';
import pt from '../../../../../packages/i18n/src/locales/pt/admin.json';

vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

const a = (key: string) => tr(key, { ns: 'admin' });
const UNAVAILABLE = 'No pudimos confirmar la tasa de cambio. No se guardaron los cambios. Inténtalo de nuevo.';
const prices = { base_fare_cup: 1940, per_km_rate_cup: 970, per_minute_rate_cup: 0, min_fare_cup: 2910 };
let backend: FakeSupabase;
let rate: number | null;

beforeEach(() => {
  rate = null;
  exchangeRateService.invalidateCache();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 520 }]));
  backend.onPath('/rest/v1/rpc/get_fresh_exchange_rate', () => json(rate));
  for (const table of ['service_type_configs', 'pricing_rules']) {
    backend.onPath(`/rest/v1/${table}`, (req) => req.method === 'GET'
      ? restRowsResponse(req, [{ id: 'row-1', slug: 'moto_standard', service_type: 'moto_standard',
        name_es: 'Moto de prueba', name_en: 'Test motorcycle', max_passengers: 1, is_active: true, ...prices }])
      : json([{ id: 'row-1' }]));
  }
});

/** The list draws each row twice, as a table and as a phone card: the first button is enough. */
async function openEdit() {
  await waitFor(() => expect(queryAllButtons(a('common.edit')).length).toBeGreaterThan(0));
  await press(queryAllButtons(a('common.edit'))[0]!);
}

const mutations = () => backend.requests.filter((r) => ['PATCH', 'POST'].includes(r.method)
  && /^\/rest\/v1\/(pricing_rules|service_type_configs)(\?|$)/.test(r.path));

describe('TG-167 price drafts require confirmed FX', () => {
  it.each([
    ['service types', ServiceTypesPage, 'service_types.col_base'], ['pricing rules', PricingPage, 'pricing.col_base'],
  ] as const)('retains the edited draft and retries only on an explicit save (%s)', async (_name, Page, label) => {
    await renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
    await openEdit();
    await typeInto(getField(a(label)), '3880');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(screenText()).toContain(UNAVAILABLE));
    expect(mutations()).toHaveLength(0);
    expect((getField(a(label)) as HTMLInputElement).value).toBe('3880');
    expect(isDisabled(getButton(a('common.save')))).toBe(false);
    rate = 970;
    await press(getButton(a('common.save')));
    await waitFor(() => expect(mutations()).toHaveLength(1));
    expect(mutations()[0]?.body).toMatchObject({ base_fare_cup: 3880, base_fare_usd: 4 });
    expect(mutations()[0]?.body).not.toHaveProperty('per_km_rate_cup');
  });

  it('a name-only edit with FX down sends no price fields or FX request', async () => {
    await renderScreen(() => <AdminToastProvider><ServiceTypesPage /></AdminToastProvider>);
    await openEdit();
    await typeInto(getField(a('service_types.col_name')), 'Nombre nuevo');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(mutations()).toHaveLength(1));
    expect(mutations()[0]?.body).toMatchObject({ name_es: 'Nombre nuevo' });
    expect(mutations()[0]?.body).not.toHaveProperty('base_fare_cup');
    expect(backend.requests.some((r) => r.path.includes('exchange_rate'))).toBe(false);
  });

  it('creates a rule only after fresh FX recovers and keeps the form while unavailable', async () => {
    await renderScreen(() => <AdminToastProvider><PricingPage /></AdminToastProvider>);
    await waitFor(() => getButton('+ ' + a('pricing.create_rule')));
    await press(getButton('+ ' + a('pricing.create_rule')));
    const fields = [...document.querySelectorAll<HTMLInputElement>('input[type="number"]')];
    expect(fields).toHaveLength(4);
    for (const [i, value] of ['1940', '970', '0', '2910'].entries()) await typeInto(fields[i]!, value);
    const submit = () => [...document.querySelectorAll('button')].find((b) => b.textContent === a('common.create'))!;
    await press(submit());
    await waitFor(() => expect(screenText()).toContain(UNAVAILABLE));
    expect(mutations()).toHaveLength(0);
    expect(fields[0]!.value).toBe('1940');
    rate = 970;
    await press(submit());
    await waitFor(() => expect(mutations()).toHaveLength(1));
    expect(mutations()[0]?.body).toMatchObject({ ...prices, base_fare_usd: 2, per_km_rate_usd: 1, per_minute_rate_usd: 0, min_fare_usd: 3 });
  });

  it('has all three locale messages without fallback translation', () => {
    expect(es.pricing.rate_unavailable).toBe(UNAVAILABLE);
    expect(en.pricing.rate_unavailable).toBe("We couldn't confirm the exchange rate. Your changes weren't saved. Try again.");
    expect(pt.pricing.rate_unavailable).toBe('Não foi possível confirmar a taxa de câmbio. As alterações não foram salvas. Tente novamente.');
  });
});
