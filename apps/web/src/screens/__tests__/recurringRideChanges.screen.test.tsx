// ============================================================
// /profile/recurring-rides: a change on its way and another one (TG-17).
//
// The page shows what each change answers instead of reading the list again.
// The review of dispatch found what that broke: a deleted ride came back as
// "Pausado", "Cancelar" left a save on its way that closed the next form, and
// acting on a second card freed the first, whose next change undid a delete.
// ============================================================

import { act, type AnchorHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/profile/recurring-rides',
}));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));

import RecurringRidesPage from '@/app/profile/recurring-rides/page';

const ANA = { id: '11111111-1111-4111-8111-111111111111', phone: '+5355550101' };
const HOME = {
  id: 'rr1', customer_id: ANA.id, status: 'active',
  pickup_address: 'Calle 23 #100, Vedado', pickup_latitude: 23.14, pickup_longitude: -82.38,
  dropoff_address: 'Obispo #305, La Habana Vieja', dropoff_latitude: 23.141, dropoff_longitude: -82.351,
  days_of_week: [1, 3], time_of_day: '08:30:00', service_type: 'moto_standard', payment_method: 'cash',
  next_occurrence_at: null, created_at: '2026-11-01T10:00:00Z',
};
const WORK = { ...HOME, id: 'rr2', dropoff_address: 'Línea #9, Vedado' };

let backend: FakeSupabase;
let rows: Record<string, unknown>[];
let writes: string[];
/** While set, a change is saved but its answer waits. */
let hold: Promise<void> | null;
let release: () => void;

beforeEach(async () => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  rows = [HOME, WORK];
  writes = [];
  hold = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  backend.onPath('/rest/v1/recurring_rides', async (req) => {
    const id = /[?&]id=eq\.(\w+)/.exec(req.path)?.[1];
    const matches = (row: Record<string, unknown>) =>
      (!id || row.id === id) && (!req.path.includes('status=neq.deleted') || row.status !== 'deleted');
    if (req.method !== 'PATCH') return restRowsResponse(req, rows.filter(matches));
    const body = req.body as Record<string, unknown>;
    writes.push(`${id}:${body.status ?? 'edited'}`);
    const ids = rows.filter(matches).map((row) => row.id);
    rows = rows.map((row) => (ids.includes(row.id) ? { ...row, ...body } : row));
    const saved = rows.filter((row) => ids.includes(row.id));
    if (hold) await hold;
    return restRowsResponse(req, saved);
  });
  await backend.signIn(ANA);
  await renderScreen(RecurringRidesPage);
  await waitFor(() => expect(screenText()).toContain('Línea #9'));
});
afterEach(() => { vi.restoreAllMocks(); });

const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
/** press() waits for every answer; here one is held. */
async function tap(name: string, card = 0) {
  const button = queryAllButtons(tr(name))[card];
  if (!button) throw new Error(`no ${name} number ${card}`);
  await act(async () => { button.click(); });
  await settle();
}
async function confirmDelete() {
  await act(async () => { document.querySelector<HTMLElement>('[role="alertdialog"] button:last-of-type')!.click(); });
  await settle();
}
function holdAnswers() {
  hold = new Promise((resolve) => { release = resolve; });
}
async function answer() {
  hold = null;
  release();
  await settle();
}
const statusOf = (id: string) => rows.find((row) => row.id === id)!.status;

describe('a deleted ride stays deleted', () => {
  it('its open form closes with it', async () => {
    await tap('web.recurring_edit');
    await tap('web.recurring_delete');
    await confirmDelete();
    expect(screenText()).not.toContain('Obispo #305');
    expect(screenText()).not.toContain(tr('web.recurring_edit_title'));
    expect(statusOf('rr1')).toBe('deleted');
  });

  it('also when it was deleted in the app: pausing it here does not bring it back', async () => {
    rows = rows.map((row) => (row.id === 'rr1' ? { ...row, status: 'deleted' } : row));
    await tap('web.recurring_pause');
    expect(statusOf('rr1')).toBe('deleted');
    expect(screenText()).toContain(tr('web.recurring_action_error'));
    expect(screenText()).not.toContain('Obispo #305');
    expect(screenText()).toContain('Línea #9');
  });

  it('and saving it says it could not, and the list is read again', async () => {
    await tap('web.recurring_edit');
    rows = rows.map((row) => (row.id === 'rr1' ? { ...row, status: 'deleted' } : row));
    await tap('web.recurring_save');
    expect(screenText()).toContain(tr('web.recurring_save_error'));
    expect(queryAllButtons(tr('web.recurring_delete'))).toHaveLength(1);
  });

  it('acting on another card does not free the one on its way', async () => {
    holdAnswers();
    await tap('web.recurring_delete', 0);
    await confirmDelete();
    await tap('web.recurring_pause', 1);
    await tap('web.recurring_pause', 0);
    expect(writes).toEqual(['rr1:deleted', 'rr2:paused']);
    await answer();
    expect(statusOf('rr1')).toBe('deleted');
    expect(screenText()).not.toContain('Obispo #305');
    expect(screenText()).toContain(tr('web.recurring_status_paused'));
  });
});

it('while the form saves, "Cancelar" and the cards wait for its answer', async () => {
  await tap('web.recurring_edit', 0);
  holdAnswers();
  await tap('web.recurring_save');
  await tap('cancel');
  await tap('web.recurring_edit', 1);
  await tap('web.recurring_delete', 0);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(screenText()).toContain(tr('web.recurring_edit_title'));
  await answer();
  expect(screenText()).not.toContain(tr('web.recurring_edit_title'));
  expect(writes).toEqual(['rr1:edited']);
});
