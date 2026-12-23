// TG-138 part B: the panel stops offering settings that change nothing, and says what the
// ones that stay do. Each test fails on the code before the change.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentProps, ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const nav = vi.hoisted(() => ({ pathname: '/', role: 'super_admin' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => nav.pathname,
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: nav.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ user: null, userId: '00000000-0000-4000-8000-000000000001', email: 'ops@tricigo.com', loading: false }),
}));
vi.mock('@/components/layout/NotificationBell', () => ({ NotificationBell: () => null }));

let backend: FakeSupabase;
vi.mock('@/lib/supabase-server', () => ({ createBrowserClient: () => backend.client }));

import FeatureFlagsPage from '@/app/settings/feature-flags/page';
import PlatformConfigPage from '@/app/settings/platform-config/page';
import AutomationPage from '@/app/settings/automation/page';
import SettingsPage from '@/app/settings/page';
import ZonesPage from '@/app/settings/zones/page';
import ContentPage from '@/app/content/page';
import WalletPage from '@/app/wallet/page';
import ExchangeRatePage from '@/app/settings/exchange-rate/page';
import CitiesPage from '@/app/settings/cities/page';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const at = (key: string, opts: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...opts });
const open = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
const query = (req: FakeRequest) => new URL(req.path, 'https://screen-test.invalid').searchParams;

let writes: FakeRequest[];
function rows(table: string, data: unknown[]) {
  backend.onPath(`/rest/v1/${table}`, (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writes.push(req);
      return json(data.slice(0, 1));
    }
    return restRowsResponse(req, data);
  });
}

beforeEach(async () => {
  nav.pathname = '/';
  nav.role = 'super_admin';
  writes = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: '00000000-0000-4000-8000-000000000001' });
});
afterEach(() => vi.restoreAllMocks());

describe('settings without effect are gone', () => {
  it('feature flags: no "no effect" badge, and the switch says what it does', async () => {
    // A row that production keeps until 00790 runs.
    rows('feature_flags', [{ id: 'f1', key: 'sos_enabled', value: true, description: 'SOS' }]);
    await open(FeatureFlagsPage);
    await waitFor(() => expect(screenText()).toContain('sos_enabled'));
    expect(screenText()).not.toContain('Sin efecto en las apps');
    expect(screenText()).not.toContain('Ninguna app lo lee todavía');
    await press(document.querySelector<HTMLElement>('[aria-label="Toggle sos_enabled"]')!);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(at('feature_flags.turn_off_confirm'));
  });

  it('platform config: the dead keys carry no name or help that suggests they work', async () => {
    rows('platform_config', [
      { key: 'cash_enabled', value: 'true' },
      { key: 'netopia_min_recharge_cup', value: 1000 },
      { key: 'max_driver_rate_multiplier', value: 1.5 },
      { key: 'commission_rate', value: 0.15 },
    ]);
    await open(PlatformConfigPage);
    await waitFor(() => expect(screenText()).toContain(at('platform_config.commission_rate')));
    for (const text of ['Pagos en efectivo', 'Recarga mínima con NETOPIA', 'Multiplicador máximo tarifa conductor']) {
      expect(screenText()).not.toContain(text);
    }
  });

  it.each(['super_admin', 'admin'])('D06 hides both retired keys but keeps unknown rows for %s', async role => {
    nav.role = role;
    rows('platform_config', [
      { key: 'auto_close_incidents_enabled', value: 'true' },
      { key: 'auto_close_incidents_hours', value: '72' },
      { key: 'other_setting', value: 'keep' },
    ]);
    await open(PlatformConfigPage);
    await waitFor(() => expect(screenText()).toContain('other_setting'));
    expect(screenText()).not.toContain('auto_close_incidents');
    expect(writes).toHaveLength(0);
  });

  it('D06 shows an empty list when only retired settings exist', async () => {
    rows('platform_config', [{ key: 'auto_close_incidents_enabled', value: true }]);
    await open(PlatformConfigPage);
    await waitFor(() => expect(screenText()).toContain(at('platform_config.empty', { defaultValue: 'No hay ajustes para mostrar.' })));
  });

  it('D06 saves only the fraud threshold when old incident settings still exist', async () => {
    rows('platform_config', [
      { key: 'auto_resolve_fraud_hours', value: '24' },
      { key: 'auto_close_incidents_hours', value: '72' },
    ]);
    await open(AutomationPage);
    await waitFor(() => expect(document.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('24'));
    await typeInto(document.querySelector<HTMLInputElement>('input[type="number"]')!, '48');
    await press(getButton(at('common.save')));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.body).toEqual({ key: 'auto_resolve_fraud_hours', value: '48' });
  });

  it('D06 keeps the fraud threshold read-only for admins', async () => {
    nav.role = 'admin';
    rows('platform_config', [{ key: 'auto_resolve_fraud_hours', value: '24' }]);
    await open(AutomationPage);
    await waitFor(() => expect(document.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('24'));
    expect(document.querySelectorAll('input[type="number"]')).toHaveLength(1);
    expect(document.querySelector<HTMLInputElement>('input[type="number"]')?.disabled).toBe(true);
  });

  it('automation: no face score input; the rule says it does not compare faces', async () => {
    rows('platform_config', [
      { key: 'auto_approve_drivers_enabled', value: 'false' },
      { key: 'auto_approve_drivers_face_threshold', value: '0.85' },
      { key: 'auto_resolve_fraud_hours', value: '24' },
      { key: 'auto_close_incidents_hours', value: '72' },
    ]);
    await open(AutomationPage);
    await waitFor(() => expect(screenText()).toContain(at('automation.driver_approval')));
    expect(document.querySelector('[aria-label="Score facial mínimo (%)"]')).toBeNull();
    expect(document.querySelectorAll('input[type="number"]')).toHaveLength(1);
    expect(document.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('24');
    expect(screenText()).not.toContain('Auto-cierre de incidentes');
    expect(screenText()).toContain('No compara la cara de la selfie con el documento.');
  });

  it('settings hub: the automation card names what the page does', async () => {
    await open(SettingsPage);
    expect(screenText()).not.toContain('auto-accept');
    expect(screenText()).toContain('Aprobación de conductores y alertas de fraude');
  });

  it('zones: no "Surge" type label', async () => {
    rows('zones', [{ id: 'z1', name: 'Centro', type: 'surge', is_active: true, created_at: '2026-01-01', updated_at: '2026-01-01' }]);
    await open(ZonesPage);
    await waitFor(() => expect(screenText()).toContain('Centro'));
    expect(screenText()).not.toContain('Surge');
  });

  it('content: the unread FAQ page is not offered for editing', async () => {
    const page = (slug: string) => ({ slug, title_es: slug, title_en: slug, body_es: 'x', body_en: 'x', updated_at: '2026-01-01' });
    rows('cms_content', [page('faq'), page('privacy'), page('terms')]);
    await open(ContentPage);
    await waitFor(() => expect(screenText()).toContain(at('content.slug_terms_title')));
    expect(screenText()).not.toContain('Preguntas Frecuentes');
  });

  it('wallet: opens on the ledger and never asks for recharge requests', async () => {
    rows('ledger_transactions', [{
      id: 'l1', type: 'commission', status: 'posted', description: 'Movimiento visible', created_at: '2026-01-01', ledger_entries: [],
    }]);
    await open(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Movimiento visible'));
    expect(screenText()).not.toContain('Recargas pendientes');
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/wallet_recharge_requests'))).toBe(false);
  });

  it('the data preview page is gone', () => {
    expect(existsSync(join(__dirname, '..', '..', 'app', 'preview', 'data', 'page.tsx'))).toBe(false);
  });
});

describe('settings that stay say what they do', () => {
  it('exchange rate: the manual rate says it re-prices now and the sync replaces it', async () => {
    await open(ExchangeRatePage);
    await waitFor(() => expect(screenText()).toContain(at('exchange_rate.manual_override')));
    expect(screenText()).toContain('La próxima sincronización automática con elTOQUE, cada 15 minutos, la reemplaza.');
    expect(screenText()).not.toContain('sobreescribe la tasa automática');
  });

  it('cities: turning a city off asks first and says no rides can be requested there', async () => {
    rows('cities', [{
      id: 'c1', name: 'La Habana', slug: 'la-habana', is_active: true, timezone: 'America/Havana',
      bounds_ne_lat: 1, bounds_ne_lng: 1, bounds_sw_lat: 0, bounds_sw_lng: 0, created_at: '2026-01-01',
    }]);
    await open(CitiesPage);
    await waitFor(() => expect(screenText()).toContain('La Habana'));
    const toggle = () => document.querySelector<HTMLElement>(`[aria-label="${at('cities.deactivate')} La Habana"]`)!;
    await press(toggle());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('No se podrán pedir viajes con recogida en La Habana');
    expect(writes).toEqual([]);
    await press(getButton(at('common.cancel')));
    expect(writes).toEqual([]);
    await press(toggle());
    await press(getButton(at('cities.deactivate')));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toEqual({ is_active: false });
  });
});

describe('menu', () => {
  const menuHrefs = () => Array.from(document.querySelectorAll('aside nav a[href]')).map((a) => a.getAttribute('href'));
  function flags(on: boolean) {
    backend.onPath('/rest/v1/feature_flags', (req) => {
      const key = (query(req).get('key') ?? '').replace(/^eq\./, '');
      return restRowsResponse(req, [{ key, value: on }]);
    });
  }
  const Shell = () => <AdminToastProvider><Sidebar /><Header /></AdminToastProvider>;

  it('hides disputes and lost items while their features are off, and the competitors entry always', async () => {
    flags(false);
    await renderScreen(Shell);
    await waitFor(() => expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/feature_flags'))).toHaveLength(2));
    expect(menuHrefs()).toContain('/rides');
    expect(menuHrefs()).not.toContain('/disputes');
    expect(menuHrefs()).not.toContain('/lost-found');
    expect(menuHrefs()).not.toContain('/competitors');
  });

  it('shows disputes and lost items once their features are on; the routes keep their names', async () => {
    // The flag hook caches answers for 5 minutes: start this test after that.
    const now = Date.now() + 10 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    flags(true);
    nav.pathname = '/competitors';
    await renderScreen(Shell);
    await waitFor(() => expect(menuHrefs()).toContain('/disputes'));
    expect(menuHrefs()).toContain('/lost-found');
    expect(menuHrefs()).not.toContain('/competitors');
    expect(Array.from(document.querySelectorAll('header h1')).map((h) => h.textContent)).toContain(at('sidebar.competitors'));
  });
});

it('D07 keeps feature flags and drops the experiments card', async () => {
  await open(SettingsPage);
  expect(document.querySelector('a[href="/settings/feature-flags"]')).not.toBeNull();
  expect(document.querySelector('a[href="/settings/experiments"]')).toBeNull();
});
