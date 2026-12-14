import { act, createElement } from 'react';
import type { FlatListProps } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications';
import { isUnreadCount, unreadCountResponse } from './unreadCountFake';

type ListProps = FlatListProps<unknown>;
const nativeList = vi.hoisted(() => ({ props: null as ListProps | null }));
// Observe the native refresh boundary while rendering the installed FlatList itself.
vi.mock('react-native', async (original) => {
  const actual = await original<typeof import('react-native')>();
  return {
    ...actual,
    FlatList: (props: ListProps) => {
      nativeList.props = props;
      return createElement('div', { 'data-testid': 'inbox-native-list' },
        createElement(actual.FlatList<unknown>, props));
    },
  };
});

const USER = '11111111-1111-4111-8111-111111111111';
const NOTICE = {
  id: 'n1', user_id: USER, title: 'Support answer', body: 'Test answer',
  type: 'system', read: false, created_at: '2026-12-12T12:00:00Z',
};
let backend: ReturnType<typeof installFakeSupabase>;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  await backend.signIn({ id: USER });
  useAuthStore.setState({ user: { id: USER } as never });
  useNotificationStore.getState().reset();
  nativeList.props = null;
});

describe('inbox list and count fail independently (TG-116 R1)', () => {
  it.each([503, 200])('keeps the received notification visible with count status %s', async (status) => {
    backend.onPath('/rest/v1/notifications', (req) => isUnreadCount(req)
      ? status === 503
        ? json({ message: 'Count unavailable' }, { status: 503 })
        : unreadCountResponse(1, ['n1'])
      : json([NOTICE]));

    await renderScreen(NotificationsScreen);
    await waitFor(() => expect(screenText()).toContain('Support answer'), 2000);
    expect(screenText()).not.toContain('Sin notificaciones');
    expect(useNotificationStore.getState().notifications).toEqual([NOTICE]);
    await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(status === 200 ? 1 : 0), 2000);
  });

  it('can pull to refresh an empty inbox and then display the received page', async () => {
    let rows: typeof NOTICE[] = [];
    backend.onPath('/rest/v1/notifications', (req) => isUnreadCount(req)
      ? unreadCountResponse(rows.length, rows.map((row) => row.id))
      : json(rows));
    await renderScreen(NotificationsScreen);
    await waitFor(() => expect(screenText()).toContain('Sin notificaciones'), 2000);
    expect(document.querySelector('[data-testid="inbox-native-list"]')).not.toBeNull();
    expect(nativeList.props?.alwaysBounceVertical).toBe(true);
    const refresh = nativeList.props?.refreshControl?.props.onRefresh;
    expect(refresh).toBeTypeOf('function');
    rows = [NOTICE];
    await act(async () => { await refresh!(); });
    await waitFor(() => expect(screenText()).toContain('Support answer'), 2000);
  });

  it('offers "Marcar todo leído" for an unread page when the count failed, and it works (review v5, R2)', async () => {
    let marked = false;
    backend.onPath('/rest/v1/notifications', (req) => {
      if (isUnreadCount(req)) return json({ message: 'Count unavailable' }, { status: 503 });
      if (req.method === 'PATCH') { marked = true; return json(null); }
      return json([NOTICE]);
    });
    await renderScreen(NotificationsScreen);
    await waitFor(() => expect(screenText()).toContain('Support answer'), 2000);
    expect(useNotificationStore.getState().unreadCount).toBe(0);

    await press(getByText('Marcar todo leído'));
    await waitFor(() => expect(marked).toBe(true), 2000);
    await waitFor(() => expect(useNotificationStore.getState().notifications[0]?.read).toBe(true), 2000);
    expect(screenText()).not.toContain('Marcar todo leído');
  });
});
