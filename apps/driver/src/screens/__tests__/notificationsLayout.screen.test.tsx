// ============================================================
// TG-104, point 1 of the Android run of 18/12 (360 x 800 dp): the inbox drew the
// shared header straight in an unpadded Screen, so the back circle touched the
// left edge and the title sat 14 pt higher than on every other screen. Now the
// header, the filters, the day labels and the cards start on the 20 pt gutter
// and the header line sits SCREEN_HEADER_TOP below the safe area. The page is
// fixed light, so its title keeps the light ink with the dark theme saved.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { contrastRatio, headerTop, readSharedHeader, sideMargin } from '@tricigo/screen-test/brand-layout';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import { painted, textElement } from './renderedContrast';
import { isUnreadCount, unreadCountResponse } from './unreadCountFake';
import NotificationsScreen from '../../../app/notifications';

const scheme = vi.hoisted(() => ({ current: 'light' as 'light' | 'dark' }));
// Records className, which react-native-web drops, so the margins can be read.
vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));
// The shared header takes its ink from NativeWind's scheme.
vi.mock('nativewind', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useColorScheme: () => ({ colorScheme: scheme.current, setColorScheme: () => undefined }),
}));

const USER = '11111111-1111-4111-8111-111111111111';
const ROW = {
  id: 'n1', user_id: USER, title: 'Aviso nuevo', body: 'Detalle', type: 'system', read: false,
  created_at: new Date().toISOString(),
};

let backend: FakeSupabase;
let rows: () => Response | Promise<Response>;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  rows = () => json([ROW]);
  // Three unread in the account, one on the page: the "more unread" line shows.
  backend.onPath('/rest/v1/notifications', (req) => (isUnreadCount(req) ? unreadCountResponse(3) : rows()));
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER } as never });
  useNotificationStore.getState().reset();
  useNotificationStore.getState().setUnreadCount(3);
});
afterEach(() => { scheme.current = 'light'; });

it('at 320 points and large text puts the time below the title so whole words fit', async () => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  rows = () => json([{ ...ROW, title: 'Viaje completado' }]);
  try {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Viaje completado: Detalle'));
    expect(row.style.flexWrap).toBe('wrap');
    expect((row.lastElementChild as HTMLElement).style.flexBasis).toBe('100%');
    expect(getComputedStyle(getByText('Viaje completado')).whiteSpace).not.toBe('nowrap');
  } finally { dimensions.mockRestore(); }
});

it('the chosen filter, its count and "Marcar todo leído" can be read on their colours', async () => {
  // White on the orange gave 3.3:1, and the orange as text on the page 3.2:1. Small text asks for 4.5:1.
  const PAGE = '#F8FAFC';
  const ratio = (text: string) => painted(textElement(text), PAGE).ratio;
  await renderScreen(NotificationsScreen);
  await waitFor(() => getByText('Aviso nuevo'));
  for (const text of ['Todas', '3', 'Marcar todo leído']) expect(ratio(text), text).toBeGreaterThanOrEqual(4.5);
  await press(getByText('No leídas'));
  for (const text of ['Todas', 'No leídas', '3']) expect(ratio(text), text).toBeGreaterThanOrEqual(4.5);
});

describe.each([0, 47, 59])('driver inbox layout with a %i pt top inset (TG-104)', (top) => {
  it('puts the header, the filters, the labels and the cards on the 20 pt gutter, at the common height', async () => {
    setSafeAreaInsets({ top, bottom: 34 });
    await renderScreen(NotificationsScreen);
    await waitFor(() => getByText('Aviso nuevo'), 3000);
    expect(readSharedHeader()).toMatchObject({ circle: [44, 44], lineMinHeight: 44, title: 'Notificaciones' });
    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
    expect(sideMargin(getButton('Volver'))).toBe(SCREEN_GUTTER);
    expect(sideMargin(getByText('Todas').parentElement!)).toBe(SCREEN_GUTTER);
    expect(sideMargin(getByText('Hoy'))).toBe(SCREEN_GUTTER);
    expect(sideMargin(getButton('Aviso nuevo: Detalle'))).toBe(SCREEN_GUTTER);
    // «Marcar todo leído» is not on the title's line: at 320 dp the title (163.5 pt in
    // Bricolage 24) and the action (89) no longer fit in the 228 pt the gutter leaves,
    // and the title broke in the middle of its only word. It ends on the right gutter.
    const action = getButton('Marcar todo leído');
    const line = getButton('Volver').parentElement!;
    expect(line.contains(action)).toBe(false);
    // Beside the filters, and below them when it does not fit (at 200 % text on a 320 dp phone they
    // take the whole line): nothing is squeezed letter by letter. Its target is 44 pt high.
    const filters = getByText('Todas').parentElement!.parentElement!;
    const row = filters.parentElement!;
    expect(filters.contains(getByText('No leídas')) && !filters.contains(action)).toBe(true);
    expect(action.parentElement).toBe(row);
    expect([row.style.flexWrap, row.style.justifyContent, row.style.paddingRight]).toEqual(['wrap', 'space-between', `${SCREEN_GUTTER}px`]);
    expect([action.style.minHeight, action.style.flexShrink]).toEqual(['44px', '']);
    const more = Array.from(document.querySelectorAll<HTMLElement>('[dir="auto"]'))
      .find((el) => el.textContent?.startsWith('Hay 2 notificaciones más sin leer'));
    expect(more, screenText()).toBeTruthy();
    // The line is a padded text of its own: its side space is margin plus its own padding.
    expect(sideMargin(more!) + parseFloat(getComputedStyle(more!).paddingLeft || '0')).toBe(SCREEN_GUTTER);
  });

  it('keeps the same header and gutter while the first read is on its way', async () => {
    setSafeAreaInsets({ top, bottom: 34 });
    rows = () => new Promise<Response>(() => undefined);
    await renderScreen(NotificationsScreen);
    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
    expect(sideMargin(getButton('Volver'))).toBe(SCREEN_GUTTER);
    // The loading rows are inside the list since TG-223: their box carries the gutter once.
    const rowsBox = Array.from(document.querySelectorAll<HTMLElement>('div')).find((el) =>
      el.children.length === 6 && el.style.paddingLeft === `${SCREEN_GUTTER}px`);
    expect(rowsBox, 'the box of the six loading rows').toBeTruthy();
    expect(sideMargin(rowsBox!.firstElementChild!.firstElementChild!)).toBe(SCREEN_GUTTER);
  });
});

// At 320 dp with large text the action goes below the filters. Android asks the last child first and counts its hitSlop,
// which the DOM does not draw: with 8 pt of it, a tap on the lower edge of «Todas» marked everything as read.
it('takes no tap outside the action, which is 44 pt high by itself', () => {
  const source = readFileSync(join(process.cwd(), 'app/notifications/index.tsx'), 'utf8');
  const action = source.match(/<Pressable onPress=\{handleMarkAllRead\}[^>]*>/)?.[0];
  expect(action).toContain('style={MARK_ALL}');
  expect(action).not.toContain('hitSlop');
});

it('puts the notice of a refresh that failed on the same gutter (TG-223)', async () => {
  await renderScreen(NotificationsScreen);
  await waitFor(() => getByText('Aviso nuevo'), 3000);
  rows = () => json({ message: 'Unavailable' }, { status: 503 });
  await act(async () => refocusScreens());
  const retry = await waitFor(() => getButton('Reintentar'), 3000);
  const notice = retry.parentElement!;
  expect(notice.textContent).toContain('No se pudieron actualizar las notificaciones.');
  expect(sideMargin(notice)).toBe(SCREEN_GUTTER);
});

it('keeps the title readable on the fixed light page with the dark theme saved', async () => {
  scheme.current = 'dark';
  await renderScreen(NotificationsScreen);
  await waitFor(() => getByText('Aviso nuevo'), 3000);
  // 24 pt bold is large text: 3:1 on the page's #F8FAFC.
  expect(contrastRatio(readSharedHeader().titleColor, '#F8FAFC')).toBeGreaterThanOrEqual(3);
});
