// ============================================================
// TG-104, point 1 of the Android run of 18/12 (360 x 800 dp): the inbox drew the
// shared header straight in an unpadded Screen, so the back circle touched the
// left edge and the title sat 14 pt higher than on every other screen. The
// header, the filters, the rows and the notices now start on the 20 pt gutter,
// and the header line sits SCREEN_HEADER_TOP below the safe area. The unread
// tint and the row dividers still run to the edges.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { headerTop, readSharedHeader, sideMargin } from '@tricigo/screen-test/brand-layout';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications/index';

// Records className, which react-native-web drops, so the margins can be read.
vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', is_active: true } as const;
const ROW = {
  id: 'n1', user_id: RIDER.id, type: 'announcement', title: 'Aviso nuevo', body: 'Detalle',
  data: { type: 'announcement' }, read: false, created_at: new Date().toISOString(),
};

let backend: FakeSupabase;
let answer: (req: Parameters<typeof restRowsResponse>[0]) => Response | Promise<Response>;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  answer = (req) => restRowsResponse(req, [ROW]);
  backend.onPath('/rest/v1/notifications', (req) => answer(req));
  await backend.signIn(RIDER);
  useAuthStore.getState().setUser(RIDER as never);
  useNotificationStore.getState().reset();
});

describe.each([0, 47, 59])('rider inbox layout with a %i pt top inset (TG-104)', (top) => {
  it('puts the header, the filters and the rows on the 20 pt gutter, at the common height', async () => {
    setSafeAreaInsets({ top, bottom: 34 });
    await renderScreen(NotificationsScreen);
    await waitFor(() => getByText('Aviso nuevo'), 3000);
    expect(readSharedHeader()).toMatchObject({ circle: [44, 44], lineMinHeight: 44, title: 'Notificaciones' });
    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
    expect(sideMargin(getButton('Volver'))).toBe(SCREEN_GUTTER);
    expect(sideMargin(getButton('Todas'))).toBe(SCREEN_GUTTER);
    // «Marcar todo leído» is not on the title's line: at 320 dp the title (163.5 pt in
    // Bricolage 24) and the action (89) no longer fit in the 228 pt the gutter leaves,
    // and the title broke in the middle of its only word. It ends the row of the filters
    // on the right gutter (#2058), and wraps below them with large text.
    const action = getButton('Marcar todo leído');
    const line = getButton('Volver').parentElement!;
    expect(line.contains(action)).toBe(false);
    const row = action.parentElement!;
    expect(row.contains(getButton('Todas'))).toBe(true);
    expect([row.style.justifyContent, row.style.flexWrap]).toEqual(['space-between', 'wrap']);
    expect(row.style.paddingRight).toBe(`${SCREEN_GUTTER}px`);
    // The row's own box (its unread tint) runs to the edge; its icon starts on the gutter.
    const notice = getButton('Aviso nuevo: Detalle');
    expect(sideMargin(notice)).toBe(0);
    expect(sideMargin(notice.firstElementChild!)).toBe(SCREEN_GUTTER);
  });
});

describe('rider inbox without rows (TG-104)', () => {
  it('draws the loading rows on the gutter', async () => {
    answer = () => new Promise<Response>(() => undefined);
    await renderScreen(NotificationsScreen);
    const filters = getButton('Todas').parentElement!.parentElement!;
    const skeletons = filters.nextElementSibling!;
    expect(skeletons.children).toHaveLength(6);
    expect(sideMargin(skeletons.firstElementChild!)).toBe(SCREEN_GUTTER);
  });
});
