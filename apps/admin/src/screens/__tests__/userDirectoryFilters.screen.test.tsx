import { act, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, flush, getButton, getField, isDisabled, press, renderScreen, screenText, selectOption, typeInto } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import UsersPage from '@/app/users/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, deferred, id, params, serve } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator', router: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => panel.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/users',
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));

const user = (n: number, created_at = at, role = 'driver', is_active = false) => ({
  id: id(n), full_name: 'Registro ' + n, email: null, phone: null, role, is_active, created_at,
});
const open = () => renderScreen(() => <AdminToastProvider><UsersPage /></AdminToastProvider>);
const button = (key: string) => getButton(tr('admin:users.' + key));
const summary = () => document.querySelector('[aria-live="polite"][data-tabular]')?.textContent;

async function blockedDrivers() {
  await press(button('filter_driver'));
  await press(getButton(tr('admin:common.filters')));
  await selectOption(document.querySelector<HTMLSelectElement>('select:has(option[value="false"])')!, 'false');
}

describe.each(['super_admin', 'admin', 'operator', 'marketing'])('User directory as %s', role => {
  let backend: FakeSupabase;
  beforeEach(async () => {
    panel.role = role;
    backend = installFakeSupabase();
    backend.onPath('/rest/v1/', emptyRestResponse);
    await backend.signIn({ id: '00000000-0000-4000-8000-000000000001' });
  });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    // Repeated midnight, skipped midnight and the 2026 summer-time extension.
    ['2025-11-02', '2025-11-02T04:00:00.000Z', '2025-11-03T05:00:00.000Z'],
    ['2026-03-08', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
    ['2026-11-01', '2026-11-01T04:00:00.000Z', '2026-11-02T04:00:00.000Z'],
  ] as const)('combines role, state and the Havana day %s in both rows and count', async (day, start, end) => {
    const before = (iso: string) => new Date(Date.parse(iso) - 1).toISOString();
    const list = serve(backend, 'users', [
      user(1, before(start)), user(2, start), user(3, before(end)), user(4, end),
      user(5, start, 'customer'), user(6, start, 'driver', true),
    ]);
    await open();
    await blockedDrivers();
    const dates = document.querySelectorAll<HTMLInputElement>('input[type="date"]');
    await typeInto(dates[0]!, day);
    await typeInto(dates[1]!, day);
    for (const query of [list.lastPage(), params(list.heads().at(-1)!)]) {
      expect(query.get('role')).toBe('eq.driver');
      expect(query.get('is_active')).toBe('eq.false');
      expect(query.getAll('created_at')).toEqual(['gte.' + start, 'lt.' + end]);
    }
    expect(summary()).toBe('1 a 2 de 2');
    expect(document.querySelector('tbody')?.textContent?.match(/Registro \d/g)).toEqual(['Registro 3', 'Registro 2']);
  });

  it('retries the failed tab and ignores the previous tab finishing last', async () => {
    const old = deferred();
    let attempts = 0;
    let pending = false;
    serve(backend, 'users', [user(1), user(2, at, 'customer')], req => {
      if (req.method !== 'GET') return;
      const filter = params(req).get('role');
      if (filter === 'eq.customer') {
        pending = true;
        return old.promise;
      }
      if (filter === 'eq.driver' && ++attempts === 1) return json({ message: 'Unavailable' }, { status: 503 });
    });
    await open();
    await press(button('filter_customer'));
    expect(pending).toBe(true);
    expect(isDisabled(button('export_csv'))).toBe(true);
    await press(button('filter_driver'));
    expect(screenText()).toContain(tr('admin:common.load_error'));
    expect(screenText()).not.toContain(tr('admin:users.empty_filtered_title'));
    expect(isDisabled(button('export_csv'))).toBe(true);
    await press(getButton(tr('admin:common.retry')));
    expect(attempts).toBe(2);
    expect(screenText()).toContain('Registro 1');
    await act(async () => { old.release(json([user(2, at, 'customer')])); });
    await flush();
    expect(screenText()).toContain('Registro 1');
    expect(screenText()).not.toContain('Registro 2');
    expect(screenText()).not.toContain(tr('admin:common.load_error'));
    expect(isDisabled(button('export_csv'))).toBe(false);
  });

  it('clears a pending search together with the tab and blocked state', async () => {
    const list = serve(backend, 'users', [user(1), user(2, at, 'customer', true)]);
    await open();
    await blockedDrivers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const search = getField(tr('admin:users.search_placeholder'));
    await typeInto(search, 'Registro 1');
    await advance(299);
    await press(button('clear_all'));
    await advance(301);
    expect(search.value).toBe('');
    expect(list.calls.some(req => params(req).has('or'))).toBe(false);
    for (const query of [list.lastPage(), params(list.heads().at(-1)!)]) {
      expect(query.has('role')).toBe(false);
      expect(query.has('is_active')).toBe(false);
    }
    expect(summary()).toBe('1 a 2 de 2');
    expect(screenText()).toContain('Registro 2');
  });
});
