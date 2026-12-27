import { act, useImperativeHandle } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getByText, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { sideMargin } from '@tricigo/screen-test/brand-layout';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { SCREEN_GUTTER } from '@tricigo/theme';
import { tr } from '@tricigo/screen-test/i18n';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { writeAsStringAsync } from 'expo-file-system/legacy';
import { useDriverStore } from '@/stores/driver.store';
import TripsScreen from '../../../app/(tabs)/trips';

const list = vi.hoisted(() => ({ toEnd: vi.fn() }));
// jsdom has no scroll geometry. Let the real list mount both pages.
vi.mock('react-native', async importOriginal => {
  const native = await importOriginal<typeof import('react-native')>();
  const { FlatList } = native;
  // react-native-web drops onRefresh: a button stands in for the pull gesture.
  const RefreshControl = ({ onRefresh, children }: { onRefresh?: () => void; children?: React.ReactNode }) => (
    <native.View>
      <native.Pressable accessibilityRole="button" accessibilityLabel="Pull to refresh" onPress={onRefresh} />
      {children}
    </native.View>
  );
  return { ...native, RefreshControl, FlatList: ({ ref, ...props }: React.ComponentProps<typeof FlatList> & { ref?: React.Ref<unknown> }) => {
    useImperativeHandle(ref, () => ({ scrollToEnd: list.toEnd }) as never);
    return (
      <native.View>
        <native.Pressable accessibilityRole="button" accessibilityLabel="Drag the list" onPress={() => props.onScrollBeginDrag?.({} as never)} />
        <FlatList {...props} initialNumToRender={100} />
      </native.View>
    );
  } };
});
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => false, shareAsync: async () => undefined }));
// The API cuts an answer at 1,000 rows. Here the screen and the fake API cut at 100, so a test that reads past
// the cut loads 6 pages and not 51: the 51 took more than two minutes on CI (TG-390 R1).
vi.mock('@/utils/apiMaxRows', () => ({ API_MAX_ROWS: 100 }));

const driverId = '00000000-0000-4000-8000-000000000067';
const paid = 'in.(completed,disputed)';
const canceled = 'in.(canceled)';
const all = 'in.(completed,canceled,disputed)';
const label = (key: string) => tr('trips_history.' + key, { ns: 'driver' });
const path = '/rest/v1/rides';
let backend: FakeSupabase;

function trip(n: number, status = 'completed') {
  const time = new Date(Date.UTC(2026, 11, 8, 12, -n)).toISOString();
  return {
    id: 'trip-' + n, driver_id: driverId, status, payment_method: 'cash',
    pickup_address: 'Origen ' + n, dropoff_address: 'Destino ' + n, created_at: time,
    completed_at: status === 'canceled' ? null : time, final_fare_cup: 500,
    exchange_rate_usd_cup: 700, ride_pricing_snapshots: [],
  };
}

const page = () => Array.from({ length: 20 }, (_, i) => trip(i + 1));
const history = () => backend.requests.filter(req => req.path.startsWith(path + '?'))
  .map(req => new URLSearchParams(req.path.split('?')[1]));

beforeEach(() => {
  useDriverStore.getState().setProfile({ id: driverId } as never);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/platform_config', emptyRestResponse);
});

function checkRead(status: string, offset = 0, limit = 20) {
  expect(backend.requests.every(req => req.method === 'GET')).toBe(true);
  const query = history().at(-1)!;
  expect(query.get('driver_id')).toBe('eq.' + driverId);
  expect(query.get('status')).toBe(status);
  expect(query.get('order')?.split(',')[0]).toBe('created_at.desc');
  expect(query.get('limit')).toBe(String(limit));
  expect(Number(query.get('offset'))).toBe(offset);
}

it('includes disputes by default and clears an empty canceled filter back to all trips', async () => {
  backend.onPath(path, req => json(new URLSearchParams(req.path.split('?')[1]).get('status') === canceled ? [] : [trip(1, 'disputed')]));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(/Origen 1\b/));
  expect(screenText()).toContain(label('disputed'));
  checkRead(paid);
  await press(getButton(label('filters')));
  await press(getByText(label('canceled')));
  checkRead(canceled);
  expect(screenText()).toContain(label('no_results_title'));
  await press(getButton(label('filters')));
  backend.onPath(path, () => json([trip(2, 'canceled'), trip(1, 'disputed')]));
  await press(getButton(label('clear_filters')));
  checkRead(all);
  expect(getButton(/Origen 1\b/)).toBeTruthy();
  expect(getButton(/Origen 2\b/)).toBeTruthy();
});

it('offers Home only after clearing the default filter on a truly empty history', async () => {
  backend.onPath(path, () => json([]));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('clear_filters')));
  checkRead(paid);
  expect(queryAllButtons(label('go_online_cta'))).toHaveLength(0);
  await press(getButton(label('clear_filters')));
  checkRead(all);
  expect(screenText()).toContain(label('no_trips_title'));
  expect(getButton(label('go_online_cta'))).toBeTruthy();
  expect(queryAllButtons(label('load_more'))).toHaveLength(0);
});

it.each(['overlap', 'empty'])('retains each trip once on a short final page (%s)', async kind => {
  backend.onPath(path, () => json(page()));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('load_more')));
  checkRead(paid);
  backend.onPath(path, () => json(kind === 'overlap' ? [trip(20), trip(21)] : []));
  await press(getButton(label('load_more')));
  checkRead(paid, 20);
  expect(queryAllButtons(/Origen 1\b/)).toHaveLength(1);
  expect(queryAllButtons(/Origen 20\b/)).toHaveLength(1);
  expect(queryAllButtons(/Origen 21\b/)).toHaveLength(kind === 'overlap' ? 1 : 0);
  expect(queryAllButtons(label('load_more'))).toHaveLength(0);
});

it('retries a failed first read without blaming the filter', async () => {
  backend.onPath(path, () => json({ message: 'Unavailable' }, { status: 503 }));
  await renderScreen(TripsScreen);
  await waitFor(() => expect(screenText()).toContain(label('error_title')));
  expect(screenText()).not.toContain(label('no_results_title'));
  backend.onPath(path, () => json([trip(14)]));
  await press(getButton(tr('common.retry', { ns: 'driver' })));
  expect(getButton(/Origen 14\b/)).toBeTruthy();
  expect(screenText()).not.toContain(label('error_title'));
  checkRead(paid);
});

it('discards a delayed second page when the driver chooses canceled trips', async () => {
  backend.onPath(path, () => json(page()));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('load_more')));
  await press(getButton(label('filters')));
  let finish!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { finish = resolve; });
  backend.onPath(path, () => delayed);
  await press(getButton(label('load_more')));
  checkRead(paid, 20);
  backend.onPath(path, () => json([trip(42, 'canceled')]));
  await press(getByText(label('canceled')));
  checkRead(canceled);
  await act(async () => finish(json([trip(21)])));
  await flush();
  expect(queryAllButtons(/Origen 21\b/)).toHaveLength(0);
  expect(getButton(/Origen 42\b/)).toBeTruthy();
});

// ── TG-208: only the newest read decides the list, the error and loading ──

const statusOf = (req: { path: string }) => new URLSearchParams(req.path.split('?')[1]).get('status');
const unavailable = () => json({ message: 'Unavailable' }, { status: 503 });

/** Holds the next history read until the test releases it. */
function holdNextRead() {
  let finish!: (response: Response) => void;
  const held = new Promise<Response>(resolve => { finish = resolve; });
  backend.onPath(path, () => held);
  return async (response: Response) => {
    await act(async () => { finish(response); });
    // The response goes through several promises in supabase-js: let them settle.
    for (let i = 0; i < 10; i++) await flush();
  };
}

async function openFilters() {
  await press(getButton(label('filters')));
}

it.each([
  ['a trip', () => json([trip(2)])],
  ['a 503', unavailable],
])('TG-208: a late focus refresh (%s) does not replace the canceled filter', async (_kind, late) => {
  backend.onPath(path, () => json([trip(1)]));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(/Origen 1\b/));
  await openFilters();
  const release = holdNextRead();
  await act(async () => { refocusScreens(); });
  checkRead(paid);
  backend.onPath(path, () => json([trip(41, 'canceled')]));
  await press(getByText(label('canceled')));
  checkRead(canceled);
  expect(getButton(/Origen 41\b/)).toBeTruthy();
  await release(late());
  expect(queryAllButtons(/Origen 2\b/)).toHaveLength(0);
  expect(screenText()).not.toContain(label('error_title'));
  expect(getButton(/Origen 41\b/)).toBeTruthy();
});

it('TG-208: coming back to the same filter keeps the newest read', async () => {
  backend.onPath(path, () => json([trip(1)]));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(/Origen 1\b/));
  await openFilters();
  const release = holdNextRead();
  await act(async () => { refocusScreens(); });
  backend.onPath(path, () => json([trip(41, 'canceled')]));
  await press(getByText(label('canceled')));
  backend.onPath(path, () => json([trip(43)]));
  await press(getByText(label('completed')));
  checkRead(paid);
  expect(getButton(/Origen 43\b/)).toBeTruthy();
  await release(json([trip(2)]));
  expect(queryAllButtons(/Origen 2\b/)).toHaveLength(0);
  expect(getButton(/Origen 43\b/)).toBeTruthy();
});

it('TG-208: a filter that loads clears an earlier error', async () => {
  backend.onPath(path, unavailable);
  await renderScreen(TripsScreen);
  await waitFor(() => expect(screenText()).toContain(label('error_title')));
  backend.onPath(path, req => (statusOf(req) === canceled ? json([trip(41, 'canceled')]) : unavailable()));
  await openFilters();
  await press(getByText(label('canceled')));
  checkRead(canceled);
  expect(screenText()).not.toContain(label('error_title'));
  expect(getButton(/Origen 41\b/)).toBeTruthy();
});

// ── TG-209: more trips after pages that overlap ──

// The API answers with max_rows rows at most, whatever the limit asked for (100 here, see the mock above).
const MAX_ROWS = 100;

it('the screen cuts its reads where the API does: 1,000 rows', async () => {
  const real = await vi.importActual<typeof import('@/utils/apiMaxRows')>('@/utils/apiMaxRows');
  expect(real.API_MAX_ROWS).toBe(1000);
});
const answerLimit = (query: URLSearchParams) => Math.min(Number(query.get('limit')), MAX_ROWS);

function servePages(rows: ReturnType<typeof trip>[]) {
  backend.onPath(path, req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    const offset = Number(query.get('offset'));
    return json(rows.slice(offset, offset + answerLimit(query)));
  });
}

it('TG-209: a full page that overlaps the previous one still offers the trips after it', async () => {
  const rows = Array.from({ length: 41 }, (_, i) => trip(i + 1));
  servePages(rows);
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('load_more')));
  // A newer trip arrives between pages: the second page repeats trip 20.
  rows.unshift(trip(0));
  await press(getButton(label('load_more')));
  checkRead(paid, 20);
  expect(queryAllButtons(/Origen 20\b/)).toHaveLength(1);
  expect(queryAllButtons(/Origen 39\b/)).toHaveLength(1);
  await press(getButton(label('load_more')));
  checkRead(paid, 40);
  expect(getButton(/Origen 40\b/)).toBeTruthy();
  expect(getButton(/Origen 41\b/)).toBeTruthy();
  expect(queryAllButtons(/Origen 20\b/)).toHaveLength(1);
  expect(queryAllButtons(label('load_more'))).toHaveLength(0);
});

it('TG-209: a short second page ends the list', async () => {
  servePages(Array.from({ length: 39 }, (_, i) => trip(i + 1)));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('load_more')));
  await press(getButton(label('load_more')));
  checkRead(paid, 20);
  expect(getButton(/Origen 39\b/)).toBeTruthy();
  expect(queryAllButtons(label('load_more'))).toHaveLength(0);
});

// ── TG-208 R1: "Cargar más" during a pull to refresh ──

/** Serves pages of `rows`; a read at an offset in `held` waits for the test. */
function servePagesHolding(rows: ReturnType<typeof trip>[], held: number[]) {
  const pending = new Map<number, (response: Response) => void>();
  backend.onPath(path, req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    const offset = Number(query.get('offset'));
    const answer = () => json(rows.slice(offset, offset + answerLimit(query)));
    if (!held.includes(offset)) return answer();
    return new Promise<Response>(resolve => { pending.set(offset, () => resolve(answer())); });
  });
  return async (offset: number) => {
    const finish = pending.get(offset);
    if (!finish) return;
    pending.delete(offset);
    await act(async () => { finish(json([])); });
    for (let i = 0; i < 10; i++) await flush();
  };
}

const offsets = () => history().map(query => query.get('offset'));

it.each([
  ['during', 'refresh first'],
  ['during', 'append first'],
  ['before', 'refresh first'],
  ['before', 'append first'],
])('TG-208: a page asked %s a pull to refresh never skips trips (%s)', async (when, order) => {
  const rows = Array.from({ length: 80 }, (_, i) => trip(i + 1));
  servePages(rows);
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('load_more')));
  await press(getButton(label('load_more')));
  expect(getButton(/Origen 40\b/)).toBeTruthy();
  const release = servePagesHolding(rows, [0, 40]);
  if (when === 'before') await press(getButton(label('load_more')));
  await press(getButton('Pull to refresh'));
  if (when === 'during') await press(getButton(label('load_more')));
  if (order === 'refresh first') { await release(0); await release(40); } else { await release(40); await release(0); }
  // The refresh shows the first page; nothing of the older pages survives it.
  expect(getButton(/Origen 20\b/)).toBeTruthy();
  expect(queryAllButtons(/Origen 21\b/)).toHaveLength(0);
  expect(queryAllButtons(/Origen 41\b/)).toHaveLength(0);
  servePages(rows);
  const before = offsets().length;
  await press(getButton(label('load_more')));
  expect(offsets().slice(before)).toEqual(['20']);
  expect(getButton(/Origen 21\b/)).toBeTruthy();
  expect(getButton(/Origen 40\b/)).toBeTruthy();
  expect(queryAllButtons(/Origen 41\b/)).toHaveLength(0);
});

// TG-390: a failed "Cargar más" replaced the trips on screen with the error, in the server's words.
const schemaCache = () => json({ code: 'PGRST002', message: 'Could not query the database for the schema cache' }, { status: 503 });

it('keeps the trips after a failed append, and retries that same page', async () => {
  backend.onPath(path, () => json(page()));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('load_more')));
  backend.onPath(path, schemaCache);
  await press(getButton(label('load_more')));
  checkRead(paid, 20);
  const retry = await waitFor(() => getButton(tr('common.retry', { ns: 'driver' })));
  expect(getButton(/Origen 1\b/)).toBeTruthy();
  expect(getButton(/Origen 20\b/)).toBeTruthy();
  expect(getButton(label('export_csv'))).toBeTruthy();
  expect(screenText()).toContain(tr('ui.error_state.description'));
  expect(screenText()).not.toContain('schema cache');
  // One button for the next page, not two.
  expect(queryAllButtons(label('load_more'))).toHaveLength(0);

  servePages(Array.from({ length: 21 }, (_, i) => trip(i + 1)));
  const before = offsets().length;
  await press(retry);
  expect(offsets().slice(before)).toEqual(['20']);
  expect(getButton(/Origen 20\b/)).toBeTruthy();
  expect(getButton(/Origen 21\b/)).toBeTruthy();
  expect(queryAllButtons(tr('common.retry', { ns: 'driver' }))).toHaveLength(0);
  expect(queryAllButtons(label('load_more'))).toHaveLength(0);
});

it('draws the same notice for the first page and for the next one', async () => {
  const box = () => getByText(label('error_title')).parentElement!;
  const notice = () => [box().outerHTML, sideMargin(box())];
  backend.onPath(path, schemaCache);
  await renderScreen(TripsScreen);
  await waitFor(() => getByText(label('error_title')));
  const first = notice();
  expect(first[1]).toBe(SCREEN_GUTTER);
  backend.onPath(path, () => json(page()));
  await press(getButton(tr('common.retry', { ns: 'driver' })));
  await waitFor(() => getButton(label('load_more')));
  backend.onPath(path, schemaCache);
  await press(getButton(label('load_more')));
  await waitFor(() => getByText(label('error_title')));
  expect(notice()).toEqual(first);
});

// Seen on the emulator: the notice is taller than the button it replaces, and the tab bar covered "Reintentar".
it.each([
  ['brings the notice into view', false],
  ['stays where the driver moved the list meanwhile', true],
])('a failed append %s', async (_name, drags) => {
  backend.onPath(path, () => json(page()));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('load_more')));
  // A drag from before the tap does not count.
  await press(getButton('Drag the list'));
  let fail = () => {};
  backend.onPath(path, () => new Promise<Response>((resolve) => { fail = () => resolve(schemaCache() as never); }) as never);
  await press(getButton(label('load_more')));
  if (drags) await press(getButton('Drag the list'));
  expect(list.toEnd).not.toHaveBeenCalled();
  await act(async () => { fail(); });
  await waitFor(() => getButton(tr('common.retry', { ns: 'driver' })));
  if (!drags) await waitFor(() => expect(list.toEnd).toHaveBeenCalledTimes(1));
  else {
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 200); }); });
    expect(list.toEnd).not.toHaveBeenCalled();
  }
});

it('a reload after a failed append offers the next page again', async () => {
  backend.onPath(path, () => json(page()));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('load_more')));
  backend.onPath(path, schemaCache);
  await press(getButton(label('load_more')));
  await waitFor(() => getButton(tr('common.retry', { ns: 'driver' })));
  backend.onPath(path, () => json(page()));
  await press(getButton('Pull to refresh'));
  checkRead(paid);
  await waitFor(() => getButton(label('load_more')));
  expect(queryAllButtons(tr('common.retry', { ns: 'driver' }))).toHaveLength(0);
});

it('a failed first page says it in the app language, never in the words of the server', async () => {
  backend.onPath(path, schemaCache);
  await renderScreen(TripsScreen);
  await waitFor(() => expect(screenText()).toContain(label('error_title')));
  expect(screenText()).not.toContain('schema cache');
  try {
    for (const language of ['es', 'en', 'pt']) {
      await act(async () => { await i18n.changeLanguage(language); });
      expect(screenText()).toContain(String(i18n.t('common:ui.error_state.description')));
    }
  } finally {
    await act(async () => { await i18n.changeLanguage('es'); });
  }
});

it('starts one append for two immediate taps and continues on the next page', async () => {
  backend.onPath(path, () => json(page()));
  await renderScreen(TripsScreen);
  const more = await waitFor(() => getButton(label('load_more')));
  const rows = Array.from({ length: 41 }, (_, i) => trip(i + 1));
  const release = servePagesHolding(rows, [20]);
  const before = offsets().length;
  // Both taps precede the render that disables the button.
  await act(async () => {
    more.click();
    more.click();
  });
  await flush();
  expect(offsets().slice(before)).toEqual(['20']);
  await release(20);
  expect(getButton(/Origen 21\b/)).toBeTruthy();
  expect(getButton(/Origen 40\b/)).toBeTruthy();
  await press(getButton(label('load_more')));
  checkRead(paid, 40);
  expect(getButton(/Origen 41\b/)).toBeTruthy();
  expect(queryAllButtons(label('load_more'))).toHaveLength(0);
});

it.each(['success', 'failure'])('drops a late append %s after the driver profile disappears', async outcome => {
  backend.onPath(path, () => json(page()));
  await renderScreen(TripsScreen);
  await waitFor(() => getButton(label('load_more')));
  const profile = useDriverStore.getState().profile;
  const finish = holdNextRead();
  await press(getButton(label('load_more')));
  checkRead(paid, 20);
  const before = history().length;
  await act(async () => { useDriverStore.getState().setProfile(null); });
  expect(queryAllButtons(/Origen 1\b/)).toHaveLength(0);
  await finish(outcome === 'success' ? json([trip(21)]) : unavailable());
  expect(history()).toHaveLength(before);
  expect(queryAllButtons(/Origen 21\b/)).toHaveLength(0);
  expect(queryAllButtons(label('export_csv'))).toHaveLength(0);
  expect(screenText()).not.toContain(label('error_title'));

  backend.onPath(path, () => json([trip(42)]));
  await act(async () => { useDriverStore.getState().setProfile(profile); });
  await waitFor(() => getButton(/Origen 42\b/));
  checkRead(paid);
  expect(queryAllButtons(/Origen 21\b/)).toHaveLength(0);
});

// Seen on the emulator: coming back from a trip drew the loading rows again and went to the top of the list.
describe('coming back to the tab', () => {
  /** Two pages on screen, and the driver comes back from one of the trips. */
  async function back(rows: ReturnType<typeof trip>[]) {
    servePages(rows);
    await renderScreen(TripsScreen);
    await waitFor(() => getButton(label('load_more')));
    await press(getButton(label('load_more')));
    expect(getButton(/Origen 40\b/)).toBeTruthy();
    return async () => { await act(async () => { refocusScreens(); }); };
  }
  const rows = () => Array.from({ length: 80 }, (_, i) => trip(i + 1));

  /** The numbers of the trips on screen, in order. */
  const shown = () => queryAllButtons(/Origen -?\d+\b/).map((card) => Number(/Origen (-?\d+)/.exec(card.getAttribute('aria-label')!)![1]));
  const upTo = (last: number, first = 1) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
  /** Asked for between trips 21 and 22, and it ended while the driver was away. */
  const lateTrip = () => ({ ...trip(500), created_at: new Date(Date.UTC(2026, 11, 8, 12, -21, -30)).toISOString() });
  const withLate = [...upTo(21), 500, ...upTo(60, 22)];

  it('brings a trip that enters in the middle of the pages on screen, in the list and in the CSV', async () => {
    const all = rows();
    const refocus = await back(all);
    all.splice(21, 0, lateTrip());
    const release = servePagesHolding(all, [0]);
    await refocus();
    // Nothing moves until the whole answer is here.
    expect(shown()).toEqual(upTo(40));
    await release(0);
    // Trip 40 is now the first of the next page: it was on screen, so that page comes too.
    checkRead(paid, 0, 60);
    expect(shown()).toEqual(upTo(40));
    await release(0);
    expect(shown()).toEqual(withLate.slice(0, 60));
    servePages(all);
    await press(getButton(label('load_more')));
    checkRead(paid, 60);
    expect(shown()).toEqual([...withLate, ...upTo(79, 61)]);

    vi.mocked(writeAsStringAsync).mockClear();
    await press(getButton(label('export_csv')));
    await waitFor(() => expect(writeAsStringAsync).toHaveBeenCalledTimes(1));
    const csv = vi.mocked(writeAsStringAsync).mock.calls[0]!.at(1) as unknown as string;
    expect([...csv.matchAll(/Origen (\d+)/g)].map((match) => Number(match[1]))).toEqual([...withLate, ...upTo(79, 61)]);
  });

  it('asks once for the pages on screen when nothing changed', async () => {
    const refocus = await back(rows());
    const before = history().length;
    await refocus();
    checkRead(paid, 0, 40);
    expect(history()).toHaveLength(before + 1);
    expect(shown()).toEqual(upTo(40));
    await press(getButton(label('load_more')));
    checkRead(paid, 40);
    expect(shown()).toEqual(upTo(60));
  });

  it('offers the next page when a list that was complete got longer', async () => {
    const all = Array.from({ length: 19 }, (_, i) => trip(i + 1));
    servePages(all);
    await renderScreen(TripsScreen);
    await waitFor(() => getButton(/Origen 19\b/));
    expect(queryAllButtons(label('load_more'))).toHaveLength(0);
    all.push(...Array.from({ length: 5 }, (_, i) => trip(i + 20)));
    await act(async () => { refocusScreens(); });
    await waitFor(() => getButton(label('load_more')));
    await press(getButton(label('load_more')));
    expect(shown()).toEqual(upTo(24));
  });

  it('keeps the trips on screen, puts the new one on top and goes on from the page after them', async () => {
    const all = rows();
    const refocus = await back(all);
    all.unshift(trip(0));
    const release = servePagesHolding(all, [0]);
    await refocus();
    expect(shown()).toEqual(upTo(40));
    await release(0);
    // Trip 40 left the pages that were asked for, so one more is on its way.
    expect(shown()).toEqual(upTo(40));
    checkRead(paid, 0, 60);
    await release(0);
    expect(shown()).toEqual(upTo(59, 0));
    servePages(all);
    await press(getButton(label('load_more')));
    checkRead(paid, 60);
    expect(shown()).toEqual(upTo(79, 0));
  });

  it('keeps them when that read fails, and "Cargar más" reads them again with the next page', async () => {
    const all = rows();
    const refocus = await back(all);
    backend.onPath(path, schemaCache);
    await refocus();
    await flush();
    expect(shown()).toEqual(upTo(40));
    expect(screenText()).not.toContain(label('error_title'));
    expect(queryAllButtons(tr('common.retry', { ns: 'driver' }))).toHaveLength(0);
    all.splice(21, 0, lateTrip());
    servePages(all);
    await press(getButton(label('load_more')));
    checkRead(paid, 0, 60);
    expect(shown()).toEqual(withLate.slice(0, 60));
    await press(getButton(label('load_more')));
    checkRead(paid, 60);
  });

  it('"Cargar más" answers while that read is on its way, also with a trip that entered in the middle', async () => {
    const all = rows();
    const refocus = await back(all);
    all.splice(21, 0, lateTrip());
    const release = holdNextRead();
    await refocus();
    servePages(all);
    await press(getButton(label('load_more')));
    checkRead(paid, 0, 60);
    expect(shown()).toEqual(withLate.slice(0, 60));
    await release(json(all.slice(0, 40)));
    expect(shown()).toEqual(withLate.slice(0, 60));
  });

  it('has no gap when more trips are new than one page holds', async () => {
    const all = rows();
    const refocus = await back(all);
    all.unshift(...Array.from({ length: 25 }, (_, i) => trip(i - 25)));
    await refocus();
    await waitFor(() => getButton(/Origen -25\b/));
    expect(shown()).toEqual([...upTo(-1, -25), ...upTo(35)]);
    await press(getButton(label('load_more')));
    checkRead(paid, 60);
    expect(shown()).toEqual([...upTo(-1, -25), ...upTo(55)]);
  });

  /** The driver read `count` pages, one "Cargar más" at a time. */
  async function readPages(all: ReturnType<typeof trip>[], count: number) {
    servePages(all);
    await renderScreen(TripsScreen);
    await waitFor(() => getButton(label('load_more')));
    for (let i = 1; i < count; i++) await press(getButton(label('load_more')));
    checkRead(paid, (count - 1) * 20);
  }
  /** The trips the CSV exports, in order: the whole list, also the cards the list did not draw yet. */
  async function csvTrips() {
    vi.mocked(writeAsStringAsync).mockClear();
    await press(getButton(label('export_csv')));
    await waitFor(() => expect(writeAsStringAsync).toHaveBeenCalledTimes(1));
    const csv = vi.mocked(writeAsStringAsync).mock.calls[0]!.at(1) as unknown as string;
    return [...csv.matchAll(/Origen (\d+)/g)].map((match) => Number(match[1]));
  }
  const reads = (from: number) => history().slice(from).map((query) => [Number(query.get('offset')), Number(query.get('limit'))]);

  // TG-390 R1: the API cuts an answer at max_rows (1,000; 100 here). One read of 1,020 trips kept 1,000 of them.
  it('reads more trips on screen again than one answer holds, in parts, and keeps all of them', async () => {
    const all = Array.from({ length: 250 }, (_, i) => trip(i + 1));
    await readPages(all, 6);
    const before = history().length;
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(reads(before)).toEqual([[0, MAX_ROWS], [MAX_ROWS, MAX_ROWS]]));
    for (let i = 0; i < 10; i++) await flush();
    expect(await csvTrips()).toEqual(upTo(120));
    servePages(all);
    await press(getButton(label('load_more')));
    checkRead(paid, 120);
    expect(await csvTrips()).toEqual(upTo(140));
  });

  it('past one answer of trips, "Cargar más" after a failed read on return brings a trip that entered in the middle', async () => {
    const all = Array.from({ length: 250 }, (_, i) => trip(i + 1));
    await readPages(all, 5);
    backend.onPath(path, schemaCache);
    await act(async () => { refocusScreens(); });
    await flush();
    expect(screenText()).not.toContain(label('error_title'));
    all.splice(21, 0, lateTrip());
    servePages(all);
    const before = history().length;
    await press(getButton(label('load_more')));
    await waitFor(() => expect(reads(before)).toEqual([[0, MAX_ROWS], [MAX_ROWS, MAX_ROWS]]));
    for (let i = 0; i < 10; i++) await flush();
    expect(await csvTrips()).toEqual([...upTo(21), 500, ...upTo(119, 22)]);
    await press(getButton(label('load_more')));
    checkRead(paid, 120);
  });

  it('keeps the subsidy it already read when the new read cannot get it', async () => {
    const discounted = { ...trip(1), discount_amount_cup: 120, shared_ride_discount_cup: 0 };
    backend.onPath(path, () => json([discounted, trip(2)]));
    backend.onPath('/rest/v1/ledger_transactions', () => json([
      { idempotency_key: `promo_subsidy:${discounted.id}`, ledger_entries: [{ amount: 120 }] },
    ]));
    await renderScreen(TripsScreen);
    const subsidy = tr('trip.promo_subsidy', { ns: 'driver' });
    await waitFor(() => expect(screenText()).toMatch(new RegExp(`${subsidy}: \\+.*120`)));
    backend.onPath('/rest/v1/ledger_transactions', unavailable);
    await act(async () => { refocusScreens(); });
    await flush();
    expect(screenText()).toMatch(new RegExp(`${subsidy}: \\+.*120`));
    expect(screenText()).not.toContain(tr('earnings.amount_unread', { ns: 'driver' }));
  });
});
