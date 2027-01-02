import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { Dimensions } from 'react-native';
import { setThemeMode } from '@/stores/theme.store';
import RidesScreen from '../../../app/(tabs)/rides';

// jsdom has no scroll geometry. Keep both pages mounted in the real list.
vi.mock('react-native', async importOriginal => {
  const native = await importOriginal<typeof import('react-native')>();
  const { FlatList } = native;
  return {
    ...native,
    FlatList: (props: React.ComponentProps<typeof FlatList>) => (
      <FlatList {...props} initialNumToRender={40} />
    ),
  };
});

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera Prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};

const label = (key: string) => tr(`rides_history.${key}`, { ns: 'rider' });
const more = label('load_more');
const all = 'in.(completed,canceled,disputed)';
const canceled = 'in.(canceled)';
const completed = 'in.(completed)';
const historyPath = '/rest/v1/rides';
let backend: FakeSupabase;
let replies: Array<Response | Promise<Response>>;
let scheduled: unknown[] = [];
let queries: URLSearchParams[];

function ride(n: number, status: 'completed' | 'canceled' | 'disputed' = 'canceled') {
  return {
    id: `ride-${n}`, customer_id: rider.id, status, ride_mode: 'passenger',
    service_type: 'triciclo_basico', payment_method: 'cash',
    pickup_address: `Origen de prueba ${n}`, dropoff_address: `Destino de prueba ${n}`,
    created_at: new Date(Date.UTC(2026, 11, 10, 14, -n)).toISOString(),
    final_fare_cup: status === 'canceled' ? null : 1000,
  };
}

const fullPage = () => Array.from({ length: 20 }, (_, i) => ride(i + 1));

// «27 / dic / 20 / 26, / 23: / 49», seen on a 320 phone with the largest text: the scheduled ride's date.
it.each([[360, 1, false], [320, 2, true]] as const)('the date of a scheduled ride at width %s and scale %s', async (width, fontScale, wraps) => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 640, fontScale, scale: 2 });
  try {
    scheduled = [{ ...ride(41), status: 'searching', is_scheduled: true, scheduled_notified: false, scheduled_at: '2027-12-27T23:49:00Z' }];
    const { container } = await renderScreen(RidesScreen);
    const row = await waitFor(() => { const found = container.querySelector<HTMLElement>('[data-testid="scheduled-ride-when"]'); if (!found) throw new Error('not yet'); return found; });
    expect(row.textContent).toMatch(/27 dic/);
    const date = row.children[1] as HTMLElement;
    expect(row.style.flexWrap === 'wrap').toBe(wraps);
    expect(parseFloat(date.style.minWidth || '0')).toBe(wraps ? 160 : 0);
  } finally {
    dimensions.mockRestore();
    scheduled = [];
  }
});

for (const theme of ['light', 'dark'] as const) {
  it.each([1, 2])(`${theme}: the history date keeps room beside its status at scale %s`, async scale => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2027-01-15T12:00:00Z'));
    const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: scale === 1 ? 360 : 320, height: 640, fontScale: scale, scale: 2 });
    setThemeMode(theme);
    try {
      replies.push(json([ride(31, 'completed')]));
      await renderScreen(RidesScreen);
      const card = await waitFor(() => getButton(/Origen de prueba 31/));
      const header = card.firstElementChild as HTMLElement;
      const date = header.firstElementChild as HTMLElement;
      expect(date.textContent).toMatch(/\d+ dic/);
      if (scale === 2) {
        expect(header.style.flexWrap).toBe('wrap');
        expect(parseFloat(date.style.minWidth)).toBeGreaterThanOrEqual(200);
        expect((header.lastElementChild as HTMLElement).style.flexShrink).toBe('0');
      } else {
        expect(header.style.flexWrap).not.toBe('wrap');
        expect(date.style.minWidth).toBe('');
      }
    } finally {
      dimensions.mockRestore();
      vi.useRealTimers();
      setThemeMode('light');
    }
  });
}

// The cards kept the layout of the text size the list was opened with: changed from the phone's
// settings with the app open, the date went in five lines beside its status.
it('a card follows a text size that changes with the list on the screen', async () => {
  const window = { width: 360, height: 800, fontScale: 1, scale: 2 };
  const listeners = new Set<(sizes: { window: typeof window }) => void>();
  const get = vi.spyOn(Dimensions, 'get').mockImplementation(() => window);
  const listen = vi.spyOn(Dimensions, 'addEventListener').mockImplementation(((_name: string, listener: never) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  try {
    replies.push(json([ride(31, 'completed')]));
    await renderScreen(RidesScreen);
    const header = () => getButton(/Origen de prueba 31/).firstElementChild as HTMLElement;
    await waitFor(() => expect(header().style.flexWrap).not.toBe('wrap'));
    const large = { ...window, fontScale: 2 };
    get.mockImplementation(() => large);
    await act(async () => { listeners.forEach((listener) => listener({ window: large })); });
    expect(header().style.flexWrap).toBe('wrap');
    expect(parseFloat((header().firstElementChild as HTMLElement).style.minWidth)).toBeGreaterThanOrEqual(200);
  } finally {
    get.mockRestore();
    listen.mockRestore();
  }
});

beforeEach(() => {
  useAuthStore.getState().setUser(rider);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/platform_config', () => json([]));
  replies = [];
  queries = [];
  backend.onPath(historyPath, req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    if (query.has('is_scheduled')) return json(scheduled);
    queries.push(query);
    return replies.shift() ?? json({ message: 'Unexpected history read' }, { status: 400 });
  });
});

function expectPages(expected: Array<[string, number]>) {
  expect(replies).toHaveLength(0);
  expect(backend.requests.every(req => req.method === 'GET')).toBe(true);
  for (const query of queries) {
    expect(query.get('customer_id')).toBe(`eq.${rider.id}`);
    expect(query.get('order')).toBe('created_at.desc,id.desc');
    expect(query.get('limit')).toBe('20');
  }
  expect(queries.map(query => [query.get('status'), Number(query.get('offset'))])).toEqual(expected);
}

async function chooseStatus(status: 'canceled' | 'completed') {
  const chip = document.querySelector<HTMLElement>(`[role="radio"][aria-label="${label(status)}"]`);
  if (!chip) throw new Error(`Missing status chip: ${status}`);
  await press(chip);
}

async function openCanceledPage() {
  replies.push(json([ride(30, 'completed')]), json(fullPage()));
  await renderScreen(RidesScreen);
  await waitFor(() => getButton(/Origen de prueba 30/));
  await press(getButton(label('filters')));
  await chooseStatus('canceled');
  await waitFor(() => getButton(more));
}

it('offers the first ride only for an unfiltered empty history', async () => {
  replies.push(json([]));
  await renderScreen(RidesScreen);
  await waitFor(() => getButton(label('request_cta')));
  expect(screenText()).toContain(label('no_rides_title'));
  expect(screenText()).not.toContain(label('no_results_title'));
  expect(queryAllButtons(more)).toHaveLength(0);
  expectPages([[all, 0]]);
});

it('clears an empty status filter from the list and restores disputed rides', async () => {
  const original = [ride(31, 'disputed')];
  replies.push(json(original), json([]), json(original));
  await renderScreen(RidesScreen);
  await waitFor(() => getButton(/Origen de prueba 31/));
  await press(getButton(label('filters')));
  await chooseStatus('canceled');
  expect(screenText()).toContain(label('no_results_title'));
  expect(queryAllButtons(label('request_cta'))).toHaveLength(0);

  // Collapse the filter panel to exercise the empty list's own action.
  await press(getButton(label('filters')));
  await press(getButton(label('clear_filters')));
  expect(getButton(/Origen de prueba 31/).textContent).toContain(label('disputed'));
  expect(queryAllButtons(label('clear_filters'))).toHaveLength(0);
  expectPages([[all, 0], [canceled, 0], [all, 0]]);
});

it.each(['overlap', 'empty'])('keeps the first page after a short final page (%s)', async kind => {
  await openCanceledPage();
  replies.push(json(kind === 'overlap' ? [ride(20), ride(21)] : []));
  await press(getButton(more));
  expectPages([[all, 0], [canceled, 0], [canceled, 20]]);
  expect(queryAllButtons(more)).toHaveLength(0);
  expect(queryAllButtons(/Origen de prueba 1\b/)).toHaveLength(1);
  expect(queryAllButtons(/Origen de prueba 20\b/)).toHaveLength(1);
  expect(queryAllButtons(/Origen de prueba 21\b/)).toHaveLength(kind === 'overlap' ? 1 : 0);
});

// TG-390: a failed "Cargar más" replaced the rides on screen with the error, in the server's words.
const schemaCache = () => json({ code: 'PGRST002', message: 'Could not query the database for the schema cache' }, { status: 503 });

it('keeps the rides after a failed next page, and retries that same page', async () => {
  await openCanceledPage();
  replies.push(schemaCache(), json([ride(20), ride(21)]));
  await press(getButton(more));
  const retry = await waitFor(() => getButton(tr('retry')));
  expect(queryAllButtons(/Origen de prueba 1\b/)).toHaveLength(1);
  expect(queryAllButtons(/Origen de prueba 20\b/)).toHaveLength(1);
  expect(screenText()).toContain(tr('ui.error_state.description'));
  expect(screenText()).not.toContain('schema cache');
  // One button for the next page, not two.
  expect(queryAllButtons(more)).toHaveLength(0);

  await press(retry);
  await waitFor(() => getButton(/Origen de prueba 21\b/));
  expect(queryAllButtons(/Origen de prueba 1\b/)).toHaveLength(1);
  expect(queryAllButtons(/Origen de prueba 20\b/)).toHaveLength(1);
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  expectPages([[all, 0], [canceled, 0], [canceled, 20], [canceled, 20]]);
});

it('draws the same notice for the first page and for the next one', async () => {
  const notice = () => getByText(label('error_title')).parentElement!.outerHTML;
  replies.push(schemaCache(), json(Array.from({ length: 20 }, (_, i) => ride(i + 1))), schemaCache());
  await renderScreen(RidesScreen);
  await waitFor(() => getByText(label('error_title')));
  const first = notice();
  await press(getButton(tr('retry')));
  await waitFor(() => getButton(more));
  await press(getButton(more));
  await waitFor(() => getByText(label('error_title')));
  expect(notice()).toBe(first);
});

it('another filter after a failed next page starts without its notice', async () => {
  await openCanceledPage();
  replies.push(schemaCache(), json([ride(41, 'completed')]));
  await press(getButton(more));
  await waitFor(() => getButton(tr('retry')));
  await chooseStatus('completed');
  await waitFor(() => getButton(/Origen de prueba 41/));
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  expectPages([[all, 0], [canceled, 0], [canceled, 20], [completed, 0]]);
});

it('a failed first page says it in the app language, and its retry reads it again', async () => {
  replies.push(schemaCache(), json([ride(40)]));
  await renderScreen(RidesScreen);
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
  await press(getButton(tr('retry')));
  await waitFor(() => getButton(/Origen de prueba 40/));
  expectPages([[all, 0], [all, 0]]);
});

it('drops the old second page when the rider switches status before it arrives', async () => {
  await openCanceledPage();
  let finish!: (value: Response) => void;
  replies.push(new Promise(resolve => { finish = resolve; }), json([ride(41, 'completed')]));
  await press(getButton(more));
  await chooseStatus('completed');
  expect(getButton(/Origen de prueba 41/)).toBeTruthy();

  await act(async () => finish(json([ride(42)])));
  await flush();
  expect(queryAllButtons(/Origen de prueba 42/)).toHaveLength(0);
  expect(getButton(/Origen de prueba 41/)).toBeTruthy();
  expectPages([[all, 0], [canceled, 0], [canceled, 20], [completed, 0]]);
});
