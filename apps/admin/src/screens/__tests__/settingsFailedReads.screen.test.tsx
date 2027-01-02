// TG-155: a /settings page that could not read its data says so and offers to try again. It never
// says there is nothing there, never shows a default as if it had been read, and never offers a
// switch whose state it does not know. What an earlier read brought stays on screen.
import { act, type ComponentProps, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import { formatCUP } from '@tricigo/utils';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/settings',
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));
vi.mock('@/hooks/useIsSuperAdmin', () => ({ useIsSuperAdmin: () => ({ isSuperAdmin: true, loading: false }) }));

let backend: FakeSupabase;
vi.mock('@/lib/supabase-server', () => ({ createBrowserClient: () => backend.client }));

import AutomationPage from '@/app/settings/automation/page';
import CitiesPage from '@/app/settings/cities/page';
import ExchangeRatePage from '@/app/settings/exchange-rate/page';
import ExperimentsPage from '@/app/settings/experiments/page';
import FeatureFlagsPage from '@/app/settings/feature-flags/page';
import PlatformConfigPage from '@/app/settings/platform-config/page';
import PricingPage from '@/app/settings/pricing/page';
import WeatherPage from '@/app/settings/weather/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const at = (key: string, opts: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...opts });
const open = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);

const sleep = (ms: number) => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });
const BROKEN = 'La lectura falló en la prueba';
/** The read-failed notice, not a toast: the one with «Reintentar» in it. */
const notice = () => [...document.querySelectorAll('[role="alert"]')]
  .find((el) => el.textContent?.includes(BROKEN) && el.textContent.includes(at('common.retry')));

const RATE = { id: 'r1', source: 'manual', usd_cup_rate: 712, fetched_at: '2026-12-20T12:00:00Z', is_current: true, created_at: '2026-12-20T12:00:00Z' };
const CITY = {
  id: 'c1', name: 'Ciudad de prueba', slug: 'prueba', timezone: 'America/Havana', is_active: true, created_at: '2026-01-01',
  bounds_ne_lat: null, bounds_ne_lng: null, bounds_sw_lat: null, bounds_sw_lng: null,
};
const FLAG = { id: 'f1', key: 'bandera_de_prueba', value: true, description: 'Una bandera' };
const RULE = {
  id: 'p1', service_type: 'moto_standard', zone_id: null, is_active: true, day_of_week: null, derived_from: null,
  time_window_start: '06:00:00', time_window_end: '12:00:00',
  base_fare_cup: 1111, per_km_rate_cup: 222, per_minute_rate_cup: 0, min_fare_cup: 3333,
};
const EXPERIMENT = {
  id: 'e1', name: 'Experimento de prueba', description: '', status: 'active', service_type: null, started_at: null, created_at: '2026-01-01',
  variant_a_name: 'A', variant_a_multiplier: 1, variant_a_rides: 0, variant_a_conversions: 0,
  variant_b_name: 'B', variant_b_multiplier: 1.1, variant_b_rides: 0, variant_b_conversions: 0,
};
const GROUP_URL = 'https://chat.whatsapp.com/prueba';

let broken: boolean;
let rows: Record<string, unknown>[];
/** The table answers `rows`, or an error while `broken`. Writes always work. */
const serve = (table: string) => backend.onPath(`/rest/v1/${table}`, (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(rows);
  return broken ? json({ message: BROKEN }, { status: 400 }) : restRowsResponse(req, rows);
});

beforeEach(async () => {
  broken = true;
  rows = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '00000000-0000-4000-8000-000000000001' });
});
afterEach(() => vi.restoreAllMocks());

interface FailedRead {
  Page: ComponentType;
  table: string;
  rows: Record<string, unknown>[];
  /** What the page must not say or draw while nothing was read. */
  never: () => string[];
  /** What the retry brings. */
  after: () => string;
}

const PAGES: Record<string, FailedRead> = {
  'exchange-rate': {
    Page: ExchangeRatePage, table: 'exchange_rates', rows: [RATE],
    never: () => [at('exchange_rate.no_rate'), at('exchange_rate.no_history')], after: () => '1 USD = 712 CUP',
  },
  'platform-config': {
    Page: PlatformConfigPage, table: 'platform_config', rows: [{ key: 'driver_whatsapp_group_url', value: GROUP_URL }],
    never: () => [at('platform_config.empty'), at('platform_config.whatsapp_invite_no_url')], after: () => GROUP_URL,
  },
  experiments: {
    Page: ExperimentsPage, table: 'pricing_experiments', rows: [EXPERIMENT],
    never: () => ['Sin experimentos activos'], after: () => EXPERIMENT.name,
  },
  weather: {
    Page: WeatherPage, table: 'platform_config', rows: [{ key: 'weather_surge_enabled', value: 'false' }, { key: 'weather_surge_multiplier', value: '1.7' }],
    never: () => ['1.00x', 'Sin recargo (tiempo normal)', 'Activado: la tarifa sube', 'Desactivar', 'Última actualización'],
    after: () => 'Desactivado: la tarifa nunca sube',
  },
  cities: {
    Page: CitiesPage, table: 'cities', rows: [CITY],
    never: () => [at('cities.no_cities')], after: () => CITY.name,
  },
  'feature-flags': {
    Page: FeatureFlagsPage, table: 'feature_flags', rows: [FLAG],
    never: () => [at('feature_flags.no_flags')], after: () => FLAG.key,
  },
  pricing: {
    Page: PricingPage, table: 'pricing_rules', rows: [RULE],
    // The matrix draws a dash for "no price in this band".
    never: () => [at('pricing.no_rules'), at('pricing.pricing_matrix'), '—', at('pagination.empty')], after: () => '1,111',
  },
  automation: {
    Page: AutomationPage, table: 'platform_config', rows: [{ key: 'auto_approve_drivers_enabled', value: 'true' }],
    never: () => [at('automation.disabled'), at('automation.enabled')], after: () => at('automation.enabled'),
  },
};

describe('a /settings page whose read fails (TG-155)', () => {
  it('/settings/platform-config exposes the scheduled price notice percentage as a number with help', async () => {
    broken = false;
    rows = [{ key: 'scheduled_reprice_notice_pct', value: 10 }];
    serve('platform_config');
    await open(PlatformConfigPage);
    const label = at('platform_config.scheduled_reprice_notice_pct');
    await waitFor(() => expect(screenText()).toContain(label));
    expect(screenText()).toContain(at('platform_config.scheduled_reprice_notice_pct_help'));
    const field = getField(label) as HTMLInputElement;
    expect(field.type).toBe('number');
    expect(field.value).toBe('10');
  });

  it.each(Object.keys(PAGES))('/settings/%s says so, invents nothing, and «Reintentar» reads again', async (name) => {
    const page = PAGES[name]!;
    rows = page.rows;
    serve(page.table);
    await open(page.Page);
    await waitFor(() => expect(notice()).toBeTruthy());
    for (const text of page.never()) expect(screenText()).not.toContain(text);
    expect(document.querySelector('[role="switch"]')).toBeNull();
    // Nothing else on the page offers a way out, so the notice cannot be closed.
    expect(queryAllButtons(at('common.dismiss_error'))).toHaveLength(0);

    // The second try fails too: still the notice, still no invented state.
    await press(getButton(at('common.retry')));
    await waitFor(() => expect(notice()).toBeTruthy());
    for (const text of page.never()) expect(screenText()).not.toContain(text);

    broken = false;
    await press(getButton(at('common.retry')));
    await waitFor(() => expect(screenText()).toContain(page.after()));
    expect(notice()).toBeUndefined();
  });

  it('/settings/automation draws a rule that is on as on once it is read', async () => {
    rows = PAGES.automation!.rows;
    broken = false;
    serve('platform_config');
    await open(AutomationPage);
    await waitFor(() => expect(document.querySelector('[role="switch"]')).not.toBeNull());
    expect([...document.querySelectorAll('[role="switch"]')].map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'false']);
  });
});

const EMPTY: [string, () => string][] = [
  ['exchange-rate', () => at('exchange_rate.no_rate')],
  ['experiments', () => 'Sin experimentos activos'],
  ['cities', () => at('cities.no_cities')],
  ['feature-flags', () => at('feature_flags.no_flags')],
  ['pricing', () => at('pricing.no_rules')],
  ['platform-config', () => at('platform_config.empty')],
];

describe('a read that worked and found nothing still says so (TG-155)', () => {
  it.each(EMPTY)('/settings/%s', async (name, empty) => {
    broken = false;
    serve(PAGES[name]!.table);
    await open(PAGES[name]!.Page);
    await waitFor(() => expect(screenText()).toContain(empty()));
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('a later read that fails keeps what the earlier one brought (TG-155)', () => {
  it('/settings/cities: after an edit', async () => {
    broken = false;
    rows = [CITY];
    serve('cities');
    await open(CitiesPage);
    await waitFor(() => expect(screenText()).toContain(CITY.name));
    await press(getButton(at('common.edit')));
    await typeInto(getField(at('cities.col_name')), 'Nombre nuevo');
    broken = true;
    await press(getButton(at('common.save')));
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).toContain('Nombre nuevo'); // it was saved
    expect(screenText()).toContain(CITY.slug);
    expect(screenText()).not.toContain(at('cities.no_cities'));
    // With the list on screen the notice can be closed.
    await press(getButton(at('common.dismiss_error')));
    expect(notice()).toBeUndefined();
    expect(screenText()).toContain('Nombre nuevo');
  });

  it('/settings/cities: rides that could not be counted are not 0 rides', async () => {
    broken = false;
    rows = [CITY];
    serve('cities');
    backend.onPath('/rest/v1/rides', () => json({ message: BROKEN }, { status: 400 }));
    await open(CitiesPage);
    await waitFor(() => expect(screenText()).toContain(CITY.name));
    const cells = [...document.querySelectorAll('tbody tr td')].map((td) => td.textContent);
    expect(cells).toContain(at('panel_view.not_available'));
    expect(cells).not.toContain('0');
  });

  it('/settings/feature-flags: a flag that was created is not reported as an error', async () => {
    broken = false;
    rows = [FLAG];
    serve('feature_flags');
    await open(FeatureFlagsPage);
    await waitFor(() => expect(screenText()).toContain(FLAG.key));
    await press(getButton(at('feature_flags.add_flag')));
    await typeInto(getField(at('feature_flags.key_placeholder')), 'otra');
    broken = true;
    await press(getButton(at('common.create')));
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).toContain(FLAG.key);
    expect(screenText()).not.toContain('Error al crear flag');
    expect(screenText()).not.toContain(at('feature_flags.no_flags'));
  });

  it('/settings/pricing: the rules and the matrix stay after a switch', async () => {
    broken = false;
    rows = [RULE, { ...RULE, id: 'p2', service_type: 'auto_standard', per_km_rate_cup: 555 }];
    serve('pricing_rules');
    await open(PricingPage);
    await waitFor(() => expect(document.querySelector('tbody')).not.toBeNull());
    await waitFor(() => expect(screenText()).toContain('3,333'));
    broken = true;
    await press(queryAllButtons(at('common.active'))[0]!);
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).toContain('3,333'); // the minimum, only in the table
    expect(getButton(at('common.inactive'))).toBeTruthy(); // the switch was saved
    expect(screenText()).toContain(`${formatCUP(555)}/km`); // only in the matrix
    expect(screenText()).not.toContain(`${formatCUP(222)}/km`); // the apps do not charge a rule that is off
    for (const text of [at('pricing.no_rules'), at('pagination.empty')]) expect(screenText()).not.toContain(text);
  });

  it('/settings/pricing: a price that was saved is the one that stays, and the one the next edit starts from', async () => {
    broken = false;
    rows = [RULE];
    serve('pricing_rules');
    backend.onPath('/rest/v1/rpc/get_fresh_exchange_rate', () => json(500));
    await open(PricingPage);
    await waitFor(() => expect(screenText()).toContain('3,333'));
    await press(getButton(at('common.edit')));
    await typeInto(getField(at('pricing.col_base')), '4444');
    broken = true;
    await press(getButton(at('common.save')));
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).toContain('4,444');
    expect(screenText()).not.toContain('1,111');

    // Back to the first price: it is sent, because the row knows it is no longer that one.
    await press(getButton(at('common.edit')));
    await typeInto(getField(at('pricing.col_base')), '1111');
    await press(getButton(at('common.save')));
    const sent = () => backend.requests.filter((r) => r.method === 'PATCH' && r.path.includes('pricing_rules'));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]!.body).toMatchObject({ base_fare_cup: 1111 });
  });

  it('/settings/weather: the values and their time are still those of the last read', async () => {
    broken = false;
    rows = [{ key: 'weather_surge_enabled', value: 'true' }, { key: 'weather_surge_multiplier', value: '1.7' }];
    serve('platform_config');
    await open(WeatherPage);
    await waitFor(() => expect(screenText()).toContain('1.70x'));
    broken = true;
    await press(getButton(at('panel_settings.refresh')));
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).toContain('1.70x');
    expect(screenText()).toContain('Recargo por mal tiempo activo');
    expect(screenText()).toContain('Última actualización');
  });

  it('/settings/weather: the state of the weather alone could not be read', async () => {
    // The page reads the same table twice: the four weather keys, and all of it.
    backend.onPath('/rest/v1/platform_config', (req) => decodeURIComponent(req.path).includes('key=in.')
      ? json({ message: BROKEN }, { status: 400 })
      : restRowsResponse(req, [{ key: 'weather_surge_enabled', value: 'true' }]));
    await open(WeatherPage);
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).not.toMatch(/\d\.\d\dx/);
    expect(screenText()).not.toContain('Desactivar');
  });

  it('/settings/weather: rain that was declared shows as declared', async () => {
    broken = false;
    rows = [
      { key: 'weather_surge_enabled', value: 'true' }, { key: 'weather_surge_multiplier', value: '1' },
      { key: 'weather_manual_surge_until', value: null }, { key: 'weather_manual_surge_multiplier', value: 1.7 },
    ];
    serve('platform_config');
    backend.onPath('/rest/v1/rpc/set_manual_rain_surge', () => json({ until: '2099-01-01T18:30:00+00:00', multiplier: 1.7 }));
    await open(WeatherPage);
    await waitFor(() => expect(screenText()).toContain('1.00x'));
    await press(getButton(at('weather.manual_turn_on')));
    broken = true;
    await press(document.querySelector('[role="dialog"]')!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).toContain('1.70x');
    expect(screenText()).toContain(at('weather.manual_turn_off'));
  });

  // Codex on #2123: these five said something of before as if it were now.
  it('/settings/weather: rain declared by hand ends on time, also while nothing can be read', async () => {
    broken = false;
    const until = new Date(Date.now() + 1_500).toISOString();
    rows = [
      { key: 'weather_surge_enabled', value: 'true' }, { key: 'weather_surge_multiplier', value: '1' },
      { key: 'weather_manual_surge_until', value: until }, { key: 'weather_manual_surge_multiplier', value: 1.7 },
    ];
    serve('platform_config');
    await open(WeatherPage);
    await waitFor(() => expect(screenText()).toContain('1.70x'));
    broken = true;
    await press(getButton(at('panel_settings.refresh')));
    await waitFor(() => expect(notice()).toBeTruthy());
    await waitFor(() => expect(screenText()).toContain('1.00x'), 5_000);
    expect(screenText()).not.toContain('Recargo por mal tiempo activo');
    expect(queryAllButtons(at('weather.manual_turn_off'))).toHaveLength(0);
    expect(queryAllButtons(at('weather.manual_turn_on'))).toHaveLength(1);
  });

  // Codex on #2123, third round: read apart, the matrix and the list could be of different moments.
  describe('/settings/pricing: the matrix, the list and the editor are one read', () => {
    const CAR = { ...RULE, id: 'p2', service_type: 'auto_standard', base_fare_cup: 2222 };
    const reads = () => backend.requests.filter((r) => r.method !== 'PATCH' && r.path.includes('pricing_rules'));
    const matrix = () => document.querySelector('table')!.textContent!;
    const list = () => document.querySelectorAll('table')[1]!.textContent!;

    it('a tab, and another one, ask for nothing', async () => {
      broken = false;
      rows = [RULE, CAR];
      serve('pricing_rules');
      await open(PricingPage);
      await waitFor(() => expect(list()).toContain('2,222'));
      broken = true;
      for (const tab of ['Moto', 'Auto', 'Moto']) await press(getButton(tab));
      expect(reads()).toHaveLength(1);
      expect(notice()).toBeFalsy();
      expect(list()).toContain('1,111');
      expect(list()).not.toContain('2,222');
      expect(matrix()).toContain('2,222');
    });

    it('a price that changed outside is the new one in the three, or the last one known in the three', async () => {
      broken = false;
      rows = [RULE, CAR];
      serve('pricing_rules');
      await open(PricingPage);
      await press(getButton('Moto'));
      const field = async () => {
        await press(getButton(at('common.edit')));
        const { value } = getField(at('pricing.col_base'));
        await press(getButton(at('common.cancel')));
        return value;
      };
      rows = [{ ...RULE, base_fare_cup: 4444, is_active: false }, CAR];
      broken = true;
      await press(queryAllButtons(at('common.active'))[0]!);
      await waitFor(() => expect(notice()).toBeTruthy());
      expect(list()).toContain('1,111');
      expect(await field()).toBe('1111');

      broken = false;
      await press(getButton(at('common.retry')));
      await waitFor(() => expect(list()).toContain('4,444'));
      expect(screenText()).not.toContain('1,111');
      expect(await field()).toBe('4444');
    });

    it('a rule replaced by another one, or turned off, leaves nothing in the matrix', async () => {
      broken = false;
      rows = [RULE, CAR];
      serve('pricing_rules');
      backend.onPath('/rest/v1/rpc/get_fresh_exchange_rate', () => json(500));
      await open(PricingPage);
      await waitFor(() => expect(matrix()).toContain('1,111'));
      // Between the read and this one: the motorbike's rule was turned off, and there is another one for its band.
      rows = [{ ...RULE, is_active: false }, { ...RULE, id: 'p3', base_fare_cup: 4444 }, { ...CAR, is_active: false }];
      await press(getButton('Auto'));
      await press(queryAllButtons(at('common.active'))[0]!);
      await waitFor(() => expect(matrix()).toContain('4,444'));
      for (const old of ['1,111', '2,222']) expect(matrix()).not.toContain(old);
    });
  });

  it.each(['deactivated', 'edited', 'deleted'])('/settings/pricing: the bicycle that follows a motorbike rule is not drawn as before when that one is %s', async (how) => {
    broken = false;
    rows = [RULE, { ...RULE, id: 'b1', service_type: 'bicicleta_envio', derived_from: RULE.id, base_fare_cup: 888, min_fare_cup: 2666 }];
    serve('pricing_rules');
    backend.onPath('/rest/v1/rpc/get_fresh_exchange_rate', () => json(500));
    await open(PricingPage);
    await waitFor(() => expect(screenText()).toContain('2,666'));
    if (how === 'edited') {
      await press(getButton(at('common.edit')));
      await typeInto(getField(at('pricing.col_base')), '4444');
    }
    const act = how === 'deactivated' ? at('common.active') : how === 'edited' ? at('common.save') : at('pricing.delete_rule');
    if (how !== 'deleted') broken = true;
    await press(queryAllButtons(act)[0]!);
    if (how === 'deleted') {
      broken = true;
      await press(document.querySelector('[role="dialog"]')!.querySelectorAll('button')[1]!);
    }
    await waitFor(() => expect(notice()).toBeTruthy());
    const bicycle = [...document.querySelectorAll('tr')].find((row) => row.textContent?.includes(at('pricing.follows_moto')))!;
    expect(bicycle.textContent).toContain(at('common.load_error'));
    for (const old of ['888', '2,666', at('common.active')]) expect(bicycle.textContent).not.toContain(old);

    broken = false;
    rows = [{ ...RULE, id: 'b1', service_type: 'bicicleta_envio', derived_from: RULE.id, base_fare_cup: 777, min_fare_cup: 2555 }];
    await press(getButton(at('common.retry')));
    await waitFor(() => expect(screenText()).toContain('2,555'));
  });

  it('/settings/weather: rain declared by hand lasts what the server says, on a computer an hour ahead', async () => {
    const real = Date.now();
    broken = false;
    rows = [
      { key: 'weather_surge_enabled', value: 'true' }, { key: 'weather_surge_multiplier', value: '1' },
      { key: 'weather_manual_surge_until', value: new Date(real + 1_800_000).toISOString() }, { key: 'weather_manual_surge_multiplier', value: 1.7 },
    ];
    serve('platform_config');
    vi.spyOn(Date, 'now').mockImplementation(() => real + 3_600_000);
    noteServerDate(new Date(real).toUTCString());
    try {
      await open(WeatherPage);
      await waitFor(() => expect(screenText()).toContain('1.70x'));
    } finally { resetServerClock(); }
  });

  it.each(['rain', 'the whole surcharge'])('/settings/weather: a read from before %s was changed does not take it back', async (what) => {
    broken = false;
    rows = [
      { key: 'weather_surge_enabled', value: 'true' }, { key: 'weather_surge_multiplier', value: '1' },
      { key: 'weather_manual_surge_until', value: null }, { key: 'weather_manual_surge_multiplier', value: 1.7 },
    ];
    let hold: Promise<void> | null = null;
    backend.onPath('/rest/v1/platform_config', async (req) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(rows);
      const mine = hold;
      const answer = broken && !mine ? json({ message: BROKEN }, { status: 400 }) : restRowsResponse(req, rows);
      if (mine) await mine;
      return answer;
    });
    backend.onPath('/rest/v1/rpc/set_manual_rain_surge', () => json({ until: '2099-01-01T18:30:00+00:00', multiplier: 1.7 }));
    await open(WeatherPage);
    await waitFor(() => expect(screenText()).toContain('1.00x'));
    let answerNow!: () => void;
    hold = new Promise<void>((resolve) => { answerNow = resolve; });
    await press(getButton(at('panel_settings.refresh')));
    hold = null;
    broken = true;
    const [button, after] = what === 'rain'
      ? [at('weather.manual_turn_on'), at('weather.manual_turn_off')] : ['Desactivar', 'Desactivado: la tarifa nunca sube'];
    await press(getButton(button));
    await press(document.querySelector('[role="dialog"]')!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).toContain(after);
    answerNow();
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    expect(notice()).toBeTruthy();
    expect(screenText()).toContain(after);
  });

  it('/settings/pricing: after the first rule, a read that fails does not say there are none', async () => {
    broken = false;
    serve('pricing_rules');
    backend.onPath('/rest/v1/rpc/get_fresh_exchange_rate', () => json(500));
    await open(PricingPage);
    await waitFor(() => expect(screenText()).toContain(at('pricing.no_rules')));
    await press(getButton(`+ ${at('pricing.create_rule')}`));
    broken = true;
    await press(getButton(at('common.create')));
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).not.toContain(at('pricing.no_rules'));
    broken = false;
    rows = [RULE];
    await press(getButton(at('common.retry')));
    await waitFor(() => expect(screenText()).toContain('3,333'));
  });

  it('/settings/feature-flags: after the first flag, a read that fails does not say there are none', async () => {
    broken = false;
    serve('feature_flags');
    await open(FeatureFlagsPage);
    await waitFor(() => expect(screenText()).toContain(at('feature_flags.no_flags')));
    await press(getButton(at('feature_flags.add_flag')));
    await typeInto(getField(at('feature_flags.key_placeholder')), FLAG.key);
    broken = true;
    await press(getButton(at('common.create')));
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).not.toContain(at('feature_flags.no_flags'));
    broken = false;
    rows = [FLAG];
    await press(getButton(at('common.retry')));
    await waitFor(() => expect(screenText()).toContain(FLAG.key));
  });

  it('/settings/feature-flags: a read from before a change does not take the switch back', async () => {
    rows = [{ ...FLAG, value: false }];
    let hold: Promise<void> | null = null;
    let release!: () => void;
    backend.onPath('/rest/v1/feature_flags', async (req) => {
      if (req.method === 'PATCH') { rows = [{ ...FLAG, value: true }]; return json(rows); }
      if (req.method !== 'GET') return json(rows);
      const answer = restRowsResponse(req, rows); // as it was when it was asked
      await hold;
      return broken ? json({ message: BROKEN }, { status: 400 }) : answer;
    });
    broken = false;
    await open(FeatureFlagsPage);
    await waitFor(() => expect(document.querySelector('[role="switch"]')).not.toBeNull());
    // A flag is created and the read that follows fails; the next try takes its time.
    await press(getButton(at('feature_flags.add_flag')));
    await typeInto(getField(at('feature_flags.key_placeholder')), 'otra');
    broken = true;
    await press(getButton(at('common.create')));
    await waitFor(() => expect(notice()).toBeTruthy());
    broken = false;
    hold = new Promise((resolve) => { release = resolve; });
    await press(getButton(at('common.retry')));
    const lamp = () => document.querySelector('[role="switch"]')!.getAttribute('aria-checked');
    hold = null; // only that one waits
    await press(document.querySelector('[role="switch"]') as HTMLElement);
    await press(document.querySelector('[role="dialog"]')!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(lamp()).toBe('true'));
    await act(async () => { release(); });
    await sleep(50);
    expect(lamp()).toBe('true');
  });

  it('/settings/exchange-rate: a rate that was saved is not reported as not saved, and the old one goes', async () => {
    broken = false;
    rows = [RATE];
    serve('exchange_rates');
    backend.onPath('/rest/v1/rpc/upsert_exchange_rate', () => json(null));
    await open(ExchangeRatePage);
    await waitFor(() => expect(screenText()).toContain('1 USD = 712 CUP'));
    await typeInto(getField('520'), '800');
    await press(getButton(at('exchange_rate.set_rate')));
    broken = true;
    await press(getButton(at('exchange_rate.confirm_button')));
    await waitFor(() => expect(notice()).toBeTruthy());
    expect(screenText()).toContain(at('exchange_rate.rate_saved'));
    expect(screenText()).not.toContain(at('exchange_rate.error_saving'));
    expect(screenText()).not.toContain('712');
    expect(screenText()).not.toContain(at('exchange_rate.no_rate'));
  });
});
