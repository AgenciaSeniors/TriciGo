// ============================================================
// TG-438: one way to say that there is no connection. The notice at the top of
// the app and the one inside a screen share the surface, the edge, the icon and
// the text size, the text is never cut, and what it says is what is happening:
// no connection, sending, or waiting to try again.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { ConnectionNotice } from '@/components/ConnectionNotice';
import { OfflineBanner } from '@/components/OfflineBanner';

type Row = { id: string; action: string; timestamp: number; retries: number };
type Status = { isProcessing: boolean; currentAction: string | null; currentIndex: number; total: number };

const IDLE: Status = { isProcessing: false, currentAction: null, currentIndex: 0, total: 0 };
const queue = vi.hoisted(() => ({
  online: true,
  rows: [] as unknown[],
  status: null as unknown,
}));

vi.mock('@tricigo/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/api')>()),
  getOnlineStatus: () => queue.online,
  onQueueChange: (listener: (rows: unknown[], status: unknown) => void) => {
    listener(queue.rows, queue.status);
    return () => {};
  },
}));

function setQueue(online: boolean, rows: Row[], status: Status = IDLE) {
  queue.online = online;
  queue.rows = rows;
  queue.status = status;
}

const review = (over: Partial<Row> = {}): Row => ({
  id: 'r1', action: 'review.submit', timestamp: Date.now() - 5 * 60_000, retries: 0, ...over,
});

const banner = () => document.querySelector('[aria-live="polite"]')!.firstElementChild!;
const px = (value: string) => Number.parseFloat(value) || 0;

beforeEach(() => setQueue(true, []));
afterEach(() => { vi.useRealTimers(); });

/** What makes two notices the same one: surface, edge, icon and the text of the message. */
function look(surface: Element, message: Element) {
  const box = getComputedStyle(surface);
  const text = getComputedStyle(message);
  const icon = surface.querySelector('[data-icon]')!;
  return {
    background: box.backgroundColor,
    edge: `${box.borderLeftWidth} ${box.borderLeftColor}`,
    icon: icon.getAttribute('data-icon'),
    color: text.color,
  };
}

describe('TG-438: the same notice everywhere', () => {
  it('looks the same at the top of the app and inside a screen', async () => {
    setQueue(false, []);
    await renderScreen(OfflineBanner);
    const top = look(banner(), getByText(/Sin conexión/));
    document.body.replaceChildren();
    await renderScreen(() => <ConnectionNotice text="No pudimos buscar" />);
    const inside = look(document.querySelector('[data-testid="connection-notice"]')!, getByText('No pudimos buscar'));
    expect(inside).toEqual(top);
  });

  it('with large text its button goes under the words on a phone too', async () => {
    await renderScreen(() => <ConnectionNotice text="No pudimos buscar" action={{ label: 'Reintentar', onPress: () => {} }} />);
    // jsdom has no layout. React Native takes the basis of the only flexible child of a row as 0 when it
    // breaks the row, so only the least width of the words sends the button below them.
    const words = getByText('No pudimos buscar').parentElement!;
    expect(getComputedStyle(words).minWidth).toBe('180px');
    expect(getComputedStyle(words.parentElement!).flexWrap).toBe('wrap');
  });

  it.each([
    ['no connection', false, IDLE],
    ['sending', true, { isProcessing: true, currentAction: 'support.createTicket', currentIndex: 1, total: 2 }],
    ['waiting', true, IDLE],
  ] as const)('never cuts the text while %s', async (_name, online, status) => {
    setQueue(online, [review(), review({ id: 'r2' })], { ...status });
    await renderScreen(OfflineBanner);
    const text = getComputedStyle(getButton(/pendientes|Sincronizando/).querySelector('div[dir]')!);
    expect(text.whiteSpace).not.toBe('nowrap');
    expect(text.textOverflow).not.toBe('ellipsis');
    expect(text.getPropertyValue('-webkit-line-clamp')).toBe('');
  });

  it('lines up with the 20 dp margin of the screens, and what can be tapped is 44 dp high', async () => {
    setQueue(false, [review()]);
    await renderScreen(OfflineBanner);
    const header = getComputedStyle(getButton(/1 pendiente/));
    expect(px(getComputedStyle(banner()).borderLeftWidth) + px(header.paddingLeft)).toBe(20);
    expect(px(header.paddingRight)).toBe(20);
    expect(px(header.minHeight)).toBeGreaterThanOrEqual(44);
  });
});

describe('TG-438: what the notice says', () => {
  it.each([
    { lng: 'es', waiting: '1 pendiente · volveremos a intentarlo', detail: 'hace 5 min · 2 de 3 intentos' },
    { lng: 'en', waiting: "1 pending · we'll try again soon", detail: '5 min ago · 2 of 3 attempts' },
    { lng: 'pt', waiting: '1 pendente · tentaremos de novo', detail: 'há 5 min · 2 de 3 tentativas' },
  ])('does not say it is syncing while it waits to try again ($lng)', async ({ lng, waiting, detail }) => {
    await i18n.changeLanguage(lng);
    setQueue(true, [review({ retries: 2 })]);
    await renderScreen(OfflineBanner);
    expect(screenText()).toContain(waiting);
    expect(screenText()).not.toMatch(/Sincronizando|Syncing/);
    expect(document.querySelector('[role="progressbar"]')).toBeNull();
    await press(getButton(waiting));
    // Words, not "2/3".
    expect(screenText()).toContain(detail);
  });

  it('keeps the age of an open list current', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 15, 0, 0) });
    setQueue(false, [review({ timestamp: Date.now() })]);
    await renderScreen(OfflineBanner);
    await press(getButton(/1 pendiente/));
    expect(screenText()).toContain('ahora');
    await act(async () => { vi.advanceTimersByTime(12 * 60_000); });
    expect(screenText()).toContain('hace 12 min');
  });

  it('scrolls a long list inside the notice, and the header still closes it', async () => {
    setQueue(false, Array.from({ length: 30 }, (_, i) => review({ id: `r${i}` })));
    await renderScreen(OfflineBanner);
    const header = getButton(/30 pendientes/);
    await press(header);
    const list = document.querySelector('[data-testid="offline-queue"]')!;
    const style = getComputedStyle(list);
    expect(style.maxHeight).toMatch(/px$/);
    expect(style.overflowY).toBe('auto');
    await press(header);
    expect(document.querySelector('[data-testid="offline-queue"]')).toBeNull();
    expect(queryAllButtons(/30 pendientes/)).toHaveLength(1);
  });
});
