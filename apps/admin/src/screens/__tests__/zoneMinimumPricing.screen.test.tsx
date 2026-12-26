// TG-36. Older clients ignore zone_id when matching ordinary pricing rules.
// An airport minimum must never reach the citywide time-band table this way.
import type { ComponentProps } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { exchangeRateService } from '@tricigo/api';
import { getButton, press, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import PricingPage from '@/app/settings/pricing/page';

vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

const label = (key: string) => tr(key, { ns: 'admin' });
const airport = { id: 'zone-36', name: 'Test airport', is_active: true };
const prices = { base_fare_cup: 1960, per_km_rate_cup: 980, per_minute_rate_cup: 0, min_fare_cup: 2940 };

beforeEach(() => {
  exchangeRateService.invalidateCache();
});

it.each(['auto_standard', 'auto_confort'])('keeps the %s time band separate from the airport minimum', async service => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', req => emptyRestResponse(req));
  backend.onPath('/rest/v1/zones', req => restRowsResponse(req, [airport]));
  backend.onPath('/rest/v1/rpc/get_fresh_exchange_rate', () => json(980));
  // A legacy row is a positive control that the page has the zone name.
  // The test never submits this row or applies a database migration.
  const legacy = { id: 'old-rule', service_type: service, zone_id: airport.id, is_active: true, ...prices };
  backend.onPath('/rest/v1/pricing_rules', req => req.method === 'GET' ? restRowsResponse(req, [legacy]) : json(null));

  const { container } = await renderScreen(() => <AdminToastProvider><PricingPage /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain(airport.name));
  await press(getButton('+ ' + label('pricing.create_rule')));
  const serviceOption = container.querySelector<HTMLOptionElement>(`option[value="${service}"]`);
  const serviceSelect = serviceOption?.closest('select');
  if (!serviceSelect) throw new Error('Missing service selector');
  await selectOption(serviceSelect, service);
  expect(container.querySelector(`option[value="${airport.id}"]`)).toBeNull();

  const amounts = container.querySelectorAll<HTMLInputElement>('input[type="number"]');
  expect(amounts).toHaveLength(4);
  for (const [index, value] of Object.values(prices).entries()) await typeInto(amounts[index]!, String(value));
  const times = container.querySelectorAll<HTMLInputElement>('input[type="time"]');
  expect(times).toHaveLength(2);
  await typeInto(times[0]!, '00:00');
  await typeInto(times[1]!, '06:00');
  await press(getButton(label('common.create')));

  const writes = () => backend.requests.filter(req =>
    ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && /^\/rest\/v1\/(pricing_rules|zones|zone_fare_minimums)(\?|$)/.test(req.path));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]).toMatchObject({
    method: 'POST',
    path: expect.stringMatching(/^\/rest\/v1\/pricing_rules(\?|$)/),
    body: {
      ...prices, service_type: service, zone_id: null, time_window_start: '00:00', time_window_end: '06:00',
      min_fare_usd: 3,
    },
  });
});
