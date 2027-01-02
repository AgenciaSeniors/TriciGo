// TG-142: a promotion says «Programada» before it starts and «Vencida» once it ends, in Promociones
// and in Rendimiento de códigos. Both read only the switch, so RUSITA10 was «Activa» three days
// before its start. The dates count as validate_promo_code does: the start is in, the end is out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Promotions from '@/app/promotions/page';
import CodePerformance from '@/app/code-performance/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

vi.mock('@/lib/exportCsv', () => ({ exportToCsv: vi.fn() }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));

const START = '2026-12-18T15:00:00.000Z';
const END = '2026-12-18T16:00:00.000Z';
const DURING = '2026-12-18T15:30:00.000Z';
const status = (key: string) => tr(`status_registry.promotion.${key}`, { ns: 'admin' });

const promo = {
  id: 'promo', code: 'EJEMPLO10', type: 'percentage_discount', discount_percent: 10, discount_fixed_cup: null,
  max_uses: 10 as number | null, current_uses: 9, is_active: true, pending_approval: false, revision: 0,
  created_at: '2026-12-01T12:00:00Z', valid_from: START, valid_until: END as string | null,
  title_es: null, body_es: null, image_url: null, notify_on_publish: false, notified_at: null,
  is_public: true, first_ride_only: false, grant_only: false,
};

type Case = [what: string, now: string, change: Partial<typeof promo>, expected: string];
const CASES: Case[] = [
  ['a second before the start', '2026-12-18T14:59:59.000Z', {}, 'scheduled'],
  ['at the start', START, {}, 'active'],
  ['a millisecond before the end', '2026-12-18T15:59:59.999Z', {}, 'active'],
  ['at the end', END, {}, 'expired'],
  ['long after the end', '2027-02-01T00:00:00.000Z', {}, 'expired'],
  ['with no end', '2027-02-01T00:00:00.000Z', { valid_until: null }, 'active'],
  ['with every use taken', DURING, { current_uses: 10 }, 'exhausted'],
  ['with no limit of uses', DURING, { max_uses: null, current_uses: 5000 }, 'active'],
  ['switched off, whatever its dates', END, { is_active: false }, 'paused'],
  ['waiting for approval', DURING, { is_active: false, pending_approval: true }, 'pending'],
];
const ALL = ['active', 'scheduled', 'expired', 'exhausted', 'paused', 'pending'];

// Only the clock: the pages and the requests keep their timers.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); });

function serve(row: typeof promo) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/promotions', (req) =>
    // PostgREST returns only the columns a read asks for.
    restRowsResponse(req, [pick(row, new URL(req.path, 'https://screen-test.invalid').searchParams.get('select'))]));
  backend.onPath('/rest/v1/rpc/admin_signup_code_stats', () => json([]));
}

function pick(row: Record<string, unknown>, select: string | null): Record<string, unknown> {
  if (!select || select === '*') return row;
  return Object.fromEntries(select.split(',').map((column) => [column, row[column]]));
}

/** The statuses shown in the promotion's row of the table. */
function shown(): string[] {
  const row = Array.from(document.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes('EJEMPLO10'))!;
  const cells = Array.from(row.querySelectorAll('span')).map((el) => el.textContent);
  return ALL.map(status).filter((label) => cells.includes(label));
}

describe('/promotions', () => {
  it.each(CASES)('%s', async (_what, now, change, expected) => {
    vi.setSystemTime(new Date(now));
    serve({ ...promo, ...change });
    await renderScreen(() => <AdminToastProvider><Promotions /></AdminToastProvider>);
    await waitFor(() => expect(screenText()).toContain('EJEMPLO10'));
    expect(shown()).toEqual([status(expected)]);
  });
});

describe('/code-performance', () => {
  it.each(CASES)('%s', async (_what, now, change, expected) => {
    vi.setSystemTime(new Date(now));
    serve({ ...promo, ...change });
    await renderScreen(() => <AdminToastProvider><CodePerformance /></AdminToastProvider>);
    await waitFor(() => expect(screenText()).toContain('EJEMPLO10'));
    expect(shown()).toEqual([status(expected)]);
    // The total counts the ones that can be used now, not the switches that are on.
    const total = Array.from(document.querySelectorAll('*'))
      .filter((el) => el.children.length === 0 && el.textContent === 'Códigos activos')
      .map((el) => el.closest('.admin-card, [class*="card"]')?.textContent ?? '')[0]!;
    expect(total).toContain(expected === 'active' ? '1' : '0');
  });
});

it('says each status in its own words', () => {
  expect(ALL.map(status)).toEqual([
    'Activa', 'Programada', 'Vencida', 'Sin usos', 'Inactiva', 'Pendiente de aprobación',
  ]);
});
