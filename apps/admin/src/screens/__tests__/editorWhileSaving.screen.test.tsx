// ============================================================
// Panel: the editors that open inside a page (a price, a city, a legal text) while they save (TG-15).
//
// They could be left, and another one opened, with the save on its way; the late answer then closed
// the second one and what was typed in it was gone. The windows of the panel got the same rule in
// #2061 (windowDrafts.screen.test.tsx).
// ============================================================

import { act, type ComponentType, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { isDisabled, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

let backend: FakeSupabase;
vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, replace() {} }), usePathname: () => '/settings', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ user: null, userId: 'admin-1', email: '', loading: false }) }));
vi.mock('@/lib/supabase-server', () => ({ createBrowserClient: () => backend.client }));

import ContentPage from '@/app/content/page';
import CitiesPage from '@/app/settings/cities/page';
import PricingPage from '@/app/settings/pricing/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const rule = (id: string, min: number) => ({
  id, service_type: 'moto_standard', zone_id: null, base_fare_cup: 100, per_km_rate_cup: 200, per_minute_rate_cup: 10, min_fare_cup: min,
  time_window_start: null, time_window_end: null, day_of_week: null, is_active: true, derived_from: null, created_at: '2026-12-01T00:00:00Z',
});
const city = (id: string, name: string) => ({ id, name, timezone: 'America/Havana', is_active: true, created_at: '2026-12-01T00:00:00Z' });
const text = (slug: string) => ({ id: slug, slug, title_es: slug, title_en: slug, body_es: '', body_en: '', updated_at: '2026-12-20T12:00:00Z', updated_by: null });

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  await backend.signIn({ id: 'admin-1' });
});

it.each<[string, ComponentType, string, unknown[], RegExp]>([
  ['a price', PricingPage, 'pricing_rules', [rule('r1', 580), rule('r2', 810)], /^Guardar$/],
  ['a city', CitiesPage, 'cities', [city('c1', 'La Habana'), city('c2', 'Santiago de Cuba')], /^Guardar$/],
  ['a legal text', ContentPage, 'cms_content', [text('privacy'), text('terms')], /^Guardar cambios$/],
])('%s: while it saves nothing closes it and no other one opens', async (_name, Page, table, rows, save) => {
  const writes: FakeRequest[] = [];
  let answer: (response: Response) => void = () => {};
  backend.onPath(`/rest/v1/${table}`, (req) => {
    if (req.method === 'GET' || req.method === 'HEAD') return restRowsResponse(req, rows);
    writes.push(req);
    return new Promise<Response>((resolve) => { answer = resolve; });
  });
  await renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
  await waitFor(() => expect(queryAllButtons('Editar').length).toBeGreaterThan(1));
  await press(queryAllButtons('Editar')[0]!);
  await press(queryAllButtons(save)[0]!);
  await waitFor(() => expect(writes).toHaveLength(1));

  const others = [...queryAllButtons('Editar'), ...queryAllButtons('Cancelar'), ...queryAllButtons(/Volver a la lista/)];
  expect(others.length).toBeGreaterThan(0);
  expect(others.filter((button) => !isDisabled(button)).map((button) => button.textContent)).toEqual([]);

  await act(async () => { answer(json(rows.slice(0, 1))); });
  await waitFor(() => expect(queryAllButtons('Cancelar')).toHaveLength(0));
  await waitFor(() => expect(queryAllButtons('Editar').some((button) => !isDisabled(button))).toBe(true));
});
