// The dates of a row read «1 dic 2026 → 31 ene 2027» in the four marketing tables. With both hours
// written out they took six lines in Promociones, and Misiones showed «2026-12-20 → 2026-12-31».
import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Announcements from '@/app/announcements/page';
import CodePerformance from '@/app/code-performance/page';
import Promotions from '@/app/promotions/page';
import Quests from '@/app/quests/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

vi.mock('@/lib/exportCsv', () => ({ exportToCsv: vi.fn() }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-23T15:00:00.000Z'));
});
afterEach(() => { vi.useRealTimers(); });

// 1 December 00:00 and 31 January 23:59 on Cuba's clock.
const FROM = '2026-12-01T04:00:00+00:00';
const UNTIL = '2027-02-01T03:59:00+00:00';
const promotion = {
  id: 'p', code: 'EJEMPLO', type: 'percentage_discount', discount_percent: 10, discount_fixed_cup: null, max_uses: 200,
  current_uses: 38, is_active: true, pending_approval: false, revision: 0, created_at: FROM, valid_from: FROM, valid_until: UNTIL,
  title_es: null, body_es: null, image_url: null, notify_on_publish: false, notified_at: null, is_public: true,
  first_ride_only: false, grant_only: false,
};
const announcement = {
  id: 'a', title_es: 'EJEMPLO', body_es: null, image_url: null, cta_label_es: null, cta_url: null, is_active: true,
  starts_at: FROM, ends_at: UNTIL, city_id: null, priority: 0, notify_on_publish: false, notified_at: null, created_at: FROM,
};
const quest = {
  id: 'q', title_es: 'EJEMPLO', title_en: 'x', description_es: '', description_en: '', quest_type: 'trip_count', target_value: 5,
  reward_cup: 500, is_active: true, start_date: '2026-12-01', end_date: '2027-01-31', created_at: FROM,
};

async function open(Page: ComponentType, table: string, row: Record<string, unknown>) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/rpc/admin_signup_code_stats', () => json([]));
  backend.onPath(`/rest/v1/${table}`, (req) => restRowsResponse(req, [row]));
  await renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('EJEMPLO'));
}
const row = () => Array.from(document.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes('EJEMPLO'))!;
const period = () => row().querySelector<HTMLElement>('span[title*="→"]')!;

describe('the dates of a row', () => {
  it.each([
    ['/promotions', Promotions, 'promotions', promotion],
    ['/code-performance', CodePerformance, 'promotions', promotion],
    ['/announcements', Announcements, 'home_announcements', announcement],
  ] as Array<[string, ComponentType, string, Record<string, unknown>]>)('%s: the days, and the hours in the title', async (_path, Page, table, data) => {
    await open(Page, table, data);
    expect(period().textContent).toBe('1 dic 2026 → 31 ene 2027');
    expect(period().title).toBe('01 dic 2026, 00:00 → 31 ene 2027, 23:59');
  });

  it('/quests: the same format, for days without an hour', async () => {
    await open(Quests, 'driver_quests', quest);
    expect(period().textContent).toBe('1 dic 2026 → 31 ene 2027');
    expect(screenText()).not.toContain('2026-12-01');
  });

  it('/promotions: the type with its value, the uses and the day it was created', async () => {
    await open(Promotions, 'promotions', promotion);
    const cells = Array.from(row().querySelectorAll('td')).map((td) => td.textContent);
    expect(cells).toContain('% Descuento10%');
    expect(cells).toContain('38 / 200');
    expect(cells).toContain('1 dic 2026');
    expect(row().querySelector('span[title="01 dic 2026, 00:00"]')!.textContent).toBe('1 dic 2026');
  });

  it('an hour that cuts the day stays in view', async () => {
    // BIENVENIDA really ends like this: 00:59 of the 1st, not the 31st.
    await open(Promotions, 'promotions', { ...promotion, valid_until: '2027-01-01T04:59:59+00:00' });
    expect(period().textContent).toBe('1 dic 2026 → 1 ene 2027, 00:59');
  });
});

describe('a quest counts its last day whole, on Cuba’s calendar', () => {
  const state = (key: string) => tr(`quests.state_${key}`, { ns: 'admin' });
  it.each([
    ['23:59 of the last day', '2026-12-24T03:59:00.000Z', 'active', 'expired'],
    ['00:00 of the next day', '2026-12-24T04:00:00.000Z', 'expired', 'active'],
  ])('%s', async (_when, now, shown, hidden) => {
    vi.setSystemTime(new Date(now));
    await open(Quests, 'driver_quests', { ...quest, end_date: '2026-12-23' });
    const cells = Array.from(row().querySelectorAll('span')).map((el) => el.textContent);
    expect(cells).toContain(state(shown));
    expect(cells).not.toContain(state(hidden));
  });
});
