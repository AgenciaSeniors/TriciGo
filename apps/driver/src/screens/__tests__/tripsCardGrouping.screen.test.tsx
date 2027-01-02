// ============================================================
// Driver "Mis viajes" (app/(tabs)/trips.tsx): each amount belongs to its trip (TG-111).
//
// A trip card had no visible edge (white on cream, navy on navy; Android draws
// only a faint elevation shadow), and the strongest line on the list was the
// full-width one between a trip's route and its "Ganaste … · Efectivo" row. So
// that row read as the header of the next trip, whose date sat right under it.
// Now the card's own edge is the strongest line, light and dark, and the line
// inside the card is inset, so it reads as part of the card.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { flush, getButton, getByText, press, queryAllByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { exchangeRateService } from '@tricigo/api';
import { formatCUP } from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';
import TripsScreen from '../../../app/(tabs)/trips';

let scheme: 'light' | 'dark' = 'light';
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<Record<string, unknown>>();
  return { ...rn, useColorScheme: () => scheme };
});
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn(), isAvailableAsync: vi.fn(() => Promise.resolve(false)) }));

const DAY = 86_400_000;
const daysAgo = (d: number) => new Date(Date.now() - d * DAY).toISOString();

function trip(id: string, pickup: string, daysBack: number, payment_method: string) {
  return {
    id,
    status: 'completed',
    created_at: daysAgo(daysBack),
    completed_at: daysAgo(daysBack),
    final_fare_cup: 1544,
    estimated_fare_cup: 1544,
    payment_method,
    pickup_address: pickup,
    dropoff_address: 'Parque Central',
    exchange_rate_usd_cup: 695,
    ride_pricing_snapshots: [],
  };
}

const TRIPS = [trip('t1', 'Calle 23 y L', 0, 'cash'), trip('t2', 'Obispo y Bernaza', 1, 'tricicoin'), trip('t3', 'Malecón y Prado', 3, 'cash')];

// ── colour maths: how visible a line is against what is behind it ──────────
type RGBA = [number, number, number, number];

function parseColor(css: string): RGBA {
  // No colour set: nothing drawn.
  if (!css) return [0, 0, 0, 0];
  const m = css.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const [r, g, b, a = '1'] = m[1]!.split(',').map((p) => p.trim());
    return [Number(r), Number(g), Number(b), Number(a)];
  }
  const hex = css.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, hex[2] ? parseInt(hex[2], 16) / 255 : 1];
  }
  throw new Error(`unparsed colour ${css}`);
}

function over(top: RGBA, base: RGBA): RGBA {
  const a = top[3];
  return [top[0] * a + base[0] * (1 - a), top[1] * a + base[1] * (1 - a), top[2] * a + base[2] * (1 - a), 1];
}

function luminance([r, g, b]: RGBA): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: RGBA, b: RGBA): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

// ── the rendered cards ──────────────────────────────────────────────────────
function cardOf(pickup: string): HTMLElement {
  const card = getByText(pickup).closest('[role="button"]');
  if (!card) throw new Error(`no card for ${pickup}`);
  return card as HTMLElement;
}

/** Elements inside the card that draw a top border: the lines within a card. */
function linesInside(card: HTMLElement): HTMLElement[] {
  return Array.from(card.querySelectorAll<HTMLElement>('*')).filter((el) => parseFloat(el.style.borderTopWidth || '0') > 0);
}

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, TRIPS));
  useDriverStore.getState().setProfile({ id: 'd1' } as never);
});

async function showCanceled(canceled: Record<string, unknown> & { pickup_address: string }): Promise<HTMLElement> {
  // TG-102: the card converts at today's rate, read once for the whole list.
  exchangeRateService.invalidateCache();
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 695 }]));
  backend.onPath('/rest/v1/rides', (req) => {
    const status = new URL(`http://x${req.path}`).searchParams.get('status');
    return restRowsResponse(req, status === 'in.(canceled)' ? [canceled] : []);
  });
  await renderScreen(TripsScreen);
  await press(await waitFor(() => getButton('Filtros')));
  await press(getByText('Cancelado'));
  return waitFor(() => cardOf(canceled.pickup_address));
}

const NEVER_CHARGED = { ...TRIPS[0]!, status: 'canceled', completed_at: null, final_fare_cup: null };

it('labels the dollar equivalent of the amount of a canceled trip', async () => {
  const card = await showCanceled({ ...NEVER_CHARGED, cancellation_fee_cup: 1540 });
  expect(card.textContent).toContain(`${tr('ride_charge.cancellation_fee', { ns: 'common' })}: ${formatCUP(1540)}`);
  expect(card.textContent).toContain('≈ 2.22 USD');
  expect(card.textContent).not.toMatch(/[$↗]/);
});

it('a canceled trip says nothing was charged, not its estimate (TG-109, TG-123)', async () => {
  const card = await showCanceled(NEVER_CHARGED);
  const nothing = tr('ride_charge.not_charged', { ns: 'common' });
  expect(card.textContent).toContain(nothing);
  expect(card.getAttribute('aria-label')).toContain(nothing);
  expect(card.textContent).not.toContain(formatCUP(1544));
  expect(card.getAttribute('aria-label')).not.toContain(formatCUP(1544));
  expect(card.textContent).not.toContain('USD');
});

// TG-489: elTOQUE's terms ask to be named where its rate is shown: once, under the first dollars of the list.
describe('TG-489: the dollars of the list say whose rate they use', () => {
  const canceled = (i: number, fee: number | null) => ({ ...TRIPS[i]!, status: 'canceled', final_fare_cup: null, cancellation_fee_cup: fee });
  const SOURCE = 'Tasa informal de elTOQUE';

  it.each([
    ['of elTOQUE, with two trips in dollars', 'eltoque_api', [canceled(0, null), canceled(1, 1540), canceled(2, 1390)], 'Obispo y Bernaza'],
    ['typed by an admin', 'manual', [canceled(1, 1540)], null],
    ['of elTOQUE, and no trip in dollars', 'eltoque_api', [canceled(0, null)], null],
  ] as const)('a rate %s', async (_whose, source, rows, namedOn) => {
    exchangeRateService.invalidateCache();
    let asked = 0;
    backend.onPath('/rest/v1/exchange_rates', (req) => { asked += 1; return restRowsResponse(req, [{ usd_cup_rate: 695, source }]); });
    backend.onPath('/rest/v1/rides', (req) =>
      restRowsResponse(req, new URL(`http://x${req.path}`).searchParams.get('status') === 'in.(canceled)' ? [...rows] : []));
    await renderScreen(TripsScreen);
    await press(await waitFor(() => getButton('Filtros')));
    await press(getByText('Cancelado'));
    await waitFor(() => expect(cardOf(rows[0]!.pickup_address)).toBeTruthy());
    await waitFor(() => expect(asked).toBeGreaterThan(0));
    if (rows.some((row) => row.cancellation_fee_cup)) await waitFor(() => expect(queryAllByText(/≈ .*USD/).length).toBeGreaterThan(0));
    await flush();
    expect(queryAllByText(SOURCE)).toHaveLength(namedOn ? 1 : 0);
    if (namedOn) expect(cardOf(namedOn).textContent).toContain(SOURCE);
  });
});

describe.each([
  ['light', cubanLight],
  ['dark', cubanDark],
] as const)('driver trips, %s mode: each amount belongs to its trip', (mode, palette) => {
  beforeEach(() => {
    scheme = mode;
  });

  it('each card has an edge on every side', async () => {
    await renderScreen(TripsScreen);
    await waitFor(() => getByText('Malecón y Prado'));

    for (const t of TRIPS) {
      const card = cardOf(t.pickup_address);
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        expect(parseFloat(card.style[`border${side}Width`] || '0'), `${t.id} ${side}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("the card's edge is easier to see than any line inside it", async () => {
    await renderScreen(TripsScreen);
    await waitFor(() => getByText('Malecón y Prado'));

    const paper = parseColor(palette.bg.paper);
    for (const t of TRIPS) {
      const card = cardOf(t.pickup_address);
      const cardBg = over(parseColor(card.style.backgroundColor), paper);
      const edge = contrast(over(parseColor(card.style.borderTopColor), paper), paper);
      const inside = linesInside(card);
      expect(inside.length, `${t.id} keeps a line above its earnings`).toBeGreaterThan(0);
      for (const line of inside) {
        const strength = contrast(over(parseColor(line.style.borderTopColor), cardBg), cardBg);
        expect(edge, `${t.id}: edge ${edge.toFixed(2)} vs inner line ${strength.toFixed(2)}`).toBeGreaterThan(strength);
      }
    }
  });

  it('the line inside a card stops short of its edges', async () => {
    await renderScreen(TripsScreen);
    await waitFor(() => getByText('Malecón y Prado'));

    for (const t of TRIPS) {
      for (const line of linesInside(cardOf(t.pickup_address))) {
        expect(parseFloat(line.style.marginLeft || '0'), `${t.id} left`).toBeGreaterThan(0);
        expect(parseFloat(line.style.marginRight || '0'), `${t.id} right`).toBeGreaterThan(0);
      }
    }
  });

  it("each amount and payment method are inside their own trip's card, with its date", async () => {
    await renderScreen(TripsScreen);
    await waitFor(() => getByText('Malecón y Prado'));

    // What the driver reads (Spanish; these labels are defaultValues of the screen).
    const earned = queryAllByText('Ganaste');
    expect(earned).toHaveLength(TRIPS.length);
    const cards = TRIPS.map((t) => cardOf(t.pickup_address));
    earned.forEach((label, i) => expect(cards[i]!.contains(label)).toBe(true));
    expect(cards[0]!.textContent).toContain('Hoy');
    expect(cards[0]!.textContent).toContain('Efectivo');
    expect(cards[1]!.textContent).toContain('Ayer');
    expect(cards[1]!.textContent).not.toContain('Efectivo');
  });
});

it('shows the time the trip began in Cuba, using the official UTC−4 clock', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
  try {
    const ride = { ...TRIPS[0]!, created_at: '2026-12-10T12:11:00Z' };
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
    await renderScreen(TripsScreen);
    await waitFor(() => expect(cardOf(ride.pickup_address).textContent).toMatch(/10 dic\.? · 8:11/));
  } finally {
    vi.useRealTimers();
  }
});
