// ============================================================
// Panel: rain declared by hand (TG-168, 00775).
//
// The automatic weather surcharge missed the rain of 16/12, and nobody could turn it on. The
// weather page now has an "Está lloviendo" button: it asks first, then calls
// set_manual_rain_surge for 2 hours (0 turns it off). The operator gets the page and the button,
// without the settings it cannot open. The real page runs against the fake backend over HTTP.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { backgroundsOf, blend, colorOf, contrast, over, themedClass } from '@/lib/__tests__/themeColors';

const panel = vi.hoisted(() => ({ role: 'super_admin' as string }));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/settings/weather',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ user: null, userId: 'admin-1', email: 'a@example.com', loading: false }),
}));

import WeatherPage from '@/app/settings/weather/page';
import PlatformConfigPage from '@/app/settings/platform-config/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const at = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const open = () =>
  renderScreen(() => (
    <AdminToastProvider>
      <WeatherPage />
    </AdminToastProvider>
  ));

// 2099-01-01 18:30 UTC is 1:30 p.m. in Havana (standard time). Postgres writes microseconds.
const UNTIL = '2099-01-01T18:30:00.123456+00:00';
const UNTIL_CUBA = '1:30 p.m.';

let backend: FakeSupabase;
let rain: FakeRequest[];
let rainAnswer: () => Response;
// migrated: false is the database before 00775, without its two keys.
const config = ({ enabled = 'true', auto = '1', until = null as string | null, migrated = true } = {}) =>
  backend.onPath('/rest/v1/platform_config', (req) =>
    restRowsResponse(req, [
      { key: 'weather_surge_enabled', value: enabled },
      { key: 'weather_surge_multiplier', value: auto },
      ...(migrated
        ? [
            { key: 'weather_manual_surge_until', value: until },
            { key: 'weather_manual_surge_multiplier', value: 1.7 },
          ]
        : []),
      { key: 'weather_last_check', value: JSON.stringify({ condition: 'clear', description: 'clear sky', temp: 27, checked_at: '2026-12-17T14:00:00Z' }) },
    ]));
const rainButtonShown = () =>
  Array.from(document.querySelectorAll('button')).some(
    (b) => b.textContent === at('weather.manual_turn_on') || b.textContent === at('weather.manual_turn_off'),
  );

beforeEach(async () => {
  panel.role = 'super_admin';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => (req.method === 'GET' ? restRowsResponse(req, []) : new Response(null, { status: 204 })));
  rain = [];
  rainAnswer = () => json({ until: null, multiplier: 1.7 });
  backend.onPath('/rest/v1/rpc/set_manual_rain_surge', (req) => {
    rain.push(req);
    return rainAnswer();
  });
  await backend.signIn({ id: 'admin-1' });
});

describe('weather: rain declared by hand (TG-168)', () => {
  it('"Está lloviendo" says what it does and declares 2 hours only after confirming', async () => {
    config();
    await open();
    expect(screenText()).toContain(at('weather.manual_off', { mult: 1.7, hours: 2 }));
    expect(screenText()).toContain('1.00x');

    await press(getButton(at('weather.manual_turn_on')));
    expect(rain).toHaveLength(0);
    expect(dialog()!.textContent).toContain(at('weather.manual_on_title'));
    expect(dialog()!.textContent).toContain('×1.7');

    await press(dialog()!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(rain).toHaveLength(1));
    expect(rain[0]!.body).toEqual({ p_hours: 2 });
  });

  it('while it lasts, shows until when in Cuba time, charges x1.7 and "Apagar" sends 0', async () => {
    config({ until: UNTIL });
    await open();
    expect(screenText()).toContain(at('weather.manual_on', { time: UNTIL_CUBA, mult: 1.7 }));
    expect(screenText()).toContain(at('weather.manual_status', { time: UNTIL_CUBA }));
    expect(screenText()).toContain('1.70x');

    await press(getButton(at('weather.manual_turn_off')));
    expect(rain).toHaveLength(0);
    expect(dialog()!.textContent).toContain(at('weather.manual_off_confirm'));
    await press(dialog()!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(rain).toHaveLength(1));
    expect(rain[0]!.body).toEqual({ p_hours: 0 });
  });

  it('a higher automatic surcharge wins over the manual one, and the text says what is charged', async () => {
    config({ auto: '2.2', until: UNTIL });
    await open();
    expect(screenText()).toContain('2.20x');
    expect(screenText()).toContain(at('weather.manual_on', { time: UNTIL_CUBA, mult: 2.2 }));
    expect(screenText()).not.toContain(at('weather.manual_on', { time: UNTIL_CUBA, mult: 1.7 }));
  });

  it('with the automatic one higher, turning it on promises at least x1.7, not exactly', async () => {
    config({ auto: '2.2' });
    await open();
    expect(screenText()).toContain(at('weather.manual_off', { mult: 1.7, hours: 2 }));
    expect(at('weather.manual_off', { mult: 1.7, hours: 2 })).toContain('al menos ×1.7');
  });

  it('an end already past counts as off', async () => {
    config({ until: '2020-01-01T00:00:00+00:00' });
    await open();
    expect(screenText()).toContain(at('weather.manual_off', { mult: 1.7, hours: 2 }));
    expect(screenText()).toContain('1.00x');
  });

  it('with the surcharge turned off, the button does nothing and says why', async () => {
    config({ enabled: 'false', until: UNTIL });
    await open();
    expect(screenText()).toContain(at('weather.manual_blocked'));
    expect(screenText()).toContain('1.00x');
    expect(isDisabled(getButton(at('weather.manual_turn_off')))).toBe(true);
  });

  it('the operator presses it, and sees no link to the settings it cannot open', async () => {
    panel.role = 'operator';
    config();
    await open();
    expect(isDisabled(getButton(at('weather.manual_turn_on')))).toBe(false);
    // Turning the whole surcharge off stays with super admins.
    expect(isDisabled(getButton('Desactivar'))).toBe(true);
    expect(document.querySelector('a[href="/settings"]')).toBeNull();
    expect(document.querySelector('a[href="/settings/platform-config"]')).toBeNull();

    await press(getButton(at('weather.manual_turn_on')));
    await press(dialog()!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(rain).toHaveLength(1));
  });

  it('a super admin keeps the way back to the settings', async () => {
    config();
    await open();
    expect(document.querySelector('a[href="/settings"]')).not.toBeNull();
    expect(document.querySelector('a[href="/settings/platform-config"]')).not.toBeNull();
  });

  it('before 00775 is applied the button is not offered, and the rest of the page works', async () => {
    config({ migrated: false, auto: '1.3' });
    await open();
    expect(screenText()).toContain('1.30x');
    expect(screenText()).not.toContain(at('weather.manual_title'));
    expect(rainButtonShown()).toBe(false);
  });

  it('a server without set_manual_rain_surge hides the button instead of showing an error', async () => {
    rainAnswer = () =>
      json(
        { code: 'PGRST202', message: 'Could not find the function public.set_manual_rain_surge(p_hours) in the schema cache', details: null, hint: null },
        { status: 404 },
      );
    config();
    await open();
    await press(getButton(at('weather.manual_turn_on')));
    await press(dialog()!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(rainButtonShown()).toBe(false));
    expect(rain).toHaveLength(1);
    expect(screenText()).not.toContain(at('platform_config.error_saving'));
  });

  it('says so when the server refuses', async () => {
    rainAnswer = () => json({ code: '42501', message: 'set_manual_rain_surge: only admins and operators may declare rain' }, { status: 403 });
    config();
    await open();
    await press(getButton(at('weather.manual_turn_on')));
    await press(dialog()!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(screenText()).toContain(at('platform_config.error_saving')));
  });
});

describe('weather: look (TG-155 review R5, B-02)', () => {
  it('shows a skeleton on the first load, then the data, and keeps the data during a refresh', async () => {
    // The page reads platform_config twice (status and config); hold every read until released.
    const waiting: (() => void)[] = [];
    let held = true;
    const rows = [{ key: 'weather_surge_enabled', value: 'true' }, { key: 'weather_surge_multiplier', value: '1' }];
    backend.onPath('/rest/v1/platform_config', (req) => {
      if (!held) return restRowsResponse(req, rows);
      return new Promise<Response>((resolve) => { waiting.push(() => resolve(restRowsResponse(req, rows))); });
    });
    await open();
    const skeleton = () => document.querySelector('[role="status"][aria-label="Cargando datos"]');
    expect(skeleton()).not.toBeNull();
    expect(skeleton()!.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screenText()).not.toContain('Desactivar');
    expect(screenText()).not.toMatch(/\d\.\d\dx/);
    held = false;
    waiting.splice(0).forEach((release) => release());
    await waitFor(() => expect(screenText()).toContain('Desactivar'));
    expect(skeleton()).toBeNull();
    expect(screenText()).toContain('1.00x');

    held = true;
    await press(getButton(at('panel_settings.refresh')));
    expect(skeleton()).toBeNull();
    expect(screenText()).toContain('1.00x');
    expect(screenText()).toContain('Desactivar');
  });

  it.each(['light', 'dark'] as const)('the card with a surcharge is readable in the %s theme', async (theme) => {
    config({ until: UNTIL });
    await open();
    await waitFor(() => expect(screenText()).toContain('1.70x'));
    const card = document.querySelector('[data-testid="weather-card"]')!;
    const parts: [string, Element][] = [
      ['title', card.querySelector('h3')!],
      ...[...card.querySelectorAll('p, span')].filter((el) => el.children.length === 0 && el.textContent?.trim() && !el.closest('[aria-hidden="true"]'))
        .map((el) => [el.textContent!.slice(0, 30), el] as [string, Element]),
    ];
    for (const [label, el] of parts) {
      let fg: string | null = null;
      for (let n: Element | null = el; n && !fg; n = n.parentElement) fg = themedClass(n.getAttribute('class') ?? '', 'text-', theme);
      expect(fg, label).not.toBeNull();
      const bg = blend(theme, backgroundsOf(el, theme));
      const { rgb, alpha } = colorOf(theme, fg!);
      expect(contrast(over(rgb, alpha, bg), bg), `${label} (${fg})`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('weather and driver bands by area (TG-33)', () => {
  it('shows both areas and declares rain only in the selected one', async () => {
    config();
    backend.onPath('/rest/v1/rpc/get_area_weather_status', () => json([
      { area: 'habana', name: 'La Habana', multiplier: 1, condition: 'clear', manualUntil: null },
      { area: 'matanzas', name: 'Matanzas', multiplier: 2, condition: 'heavy_rain', manualUntil: null },
    ]));
    await open();
    await waitFor(() => getButton(/Matanzas/));
    expect(getButton(/La Habana/).getAttribute('aria-pressed')).toBe('true');
    await press(getButton(/Matanzas/));
    expect(document.querySelector('[data-testid="weather-card"]')?.textContent).toContain('2.00x');
    await press(getButton(at('weather.manual_turn_on')));
    expect(dialog()?.textContent).toContain('Matanzas');
    expect(dialog()?.textContent).not.toContain('todo el país');
    await press(dialog()!.querySelectorAll('button')[1]!);
    await waitFor(() => expect(rain).toHaveLength(1));
    expect(rain[0]!.body).toEqual({ p_hours: 2, p_area: 'matanzas' });
  });
  it('edits driver thresholds as a numeric array, with a translated name and help', async () => {
    backend.onPath('/rest/v1/platform_config', req => restRowsResponse(req, [{ key: 'area_driver_bands', value: [5,10,25] }]));
    await renderScreen(() => <AdminToastProvider><PlatformConfigPage /></AdminToastProvider>);
    await waitFor(() => expect(screenText()).toContain(at('platform_config.area_driver_bands')));
    expect(screenText()).toContain(at('platform_config.area_driver_bands_help'));
    const input = Array.from(document.querySelectorAll<HTMLInputElement>('input')).find(el => el.value === '5, 10, 25')!;
    expect(input).toBeDefined();
    await typeInto(input, '5, 8, 20');
    await press(getButton(at('platform_config.save')));
    await waitFor(() => expect(backend.requests.some(req => req.method === 'POST' && req.path.includes('/platform_config')
      && JSON.stringify(req.body).includes('[5,8,20]'))).toBe(true));
  });
});
