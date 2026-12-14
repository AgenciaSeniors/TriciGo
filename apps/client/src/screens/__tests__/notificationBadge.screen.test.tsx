// ============================================================
// TG-84: the unread notifications count belongs on the bell, not on the
// "Inicio" tab.
//
// The tab bar drew the count as tabBarBadge on "Inicio", while the bell that
// opens the notifications is in the home header and only showed a dot. The
// tab layout no longer gets a badge, and the bell shows the number.
//
// The tab bar itself is react-navigation's, so expo-router's Tabs is replaced
// by a stand-in that records the options each tab gets. The home screen is the
// real one, against the fake backend, with the Mapbox map left out as in
// bookRide.screen.test.tsx.
// ============================================================

import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { AppNotification } from '@tricigo/types';
import { countsTowardHomeBadge, getHomeBadgeCount } from '@/lib/notificationBadge';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import TabLayout from '../../../app/(tabs)/_layout';
import HomeScreen from '../../../app/(tabs)/index';

const tabs = vi.hoisted(() => ({ screens: [] as { name: string; options?: Record<string, unknown> }[] }));

vi.mock('expo-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const Tabs = Object.assign(({ children }: { children?: ReactNode }) => children ?? null, {
    Screen: (props: { name: string; options?: Record<string, unknown> }) => {
      tabs.screens.push(props);
      return null;
    },
  });
  return { ...actual, Tabs };
});
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const UNREAD = 15;

let backend: FakeSupabase;

beforeEach(async () => {
  tabs.screens.length = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // The bell only shows with the notification center on.
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('notification_center_enabled') ? [{ value: true }] : []),
  );
  // notificationService.getUnreadCount: a HEAD with count=exact, answered in Content-Range.
  backend.onPath('/rest/v1/notifications', (req) =>
    req.method === 'HEAD'
      ? new Response(null, { status: 200, headers: { 'Content-Range': `*/${UNREAD}` } })
      : emptyRestResponse(req),
  );

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('unread notifications count (TG-84)', () => {
  it('is not drawn on the "Inicio" tab', async () => {
    useNotificationStore.getState().setUnreadCount(UNREAD);
    await renderScreen(TabLayout);

    const home = tabs.screens.filter((s) => s.name === 'index').at(-1);
    expect(home?.options?.title).toBe('Inicio');
    expect(home?.options?.tabBarBadge).toBeUndefined();
  });

  it('is shown on the bell that opens the notifications', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));

    const bell = await waitFor(() => getButton('Notificaciones'));
    await waitFor(() => expect(bell.textContent).toContain(String(UNREAD)));
  }, 30000);

  it('shows 99+ when there are more than 99', async () => {
    backend.onPath('/rest/v1/notifications', (req) =>
      req.method === 'HEAD'
        ? new Response(null, { status: 200, headers: { 'Content-Range': '*/130' } })
        : emptyRestResponse(req),
    );
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));

    const bell = await waitFor(() => getButton('Notificaciones'));
    await waitFor(() => expect(bell.textContent).toContain('99+'));
  }, 30000);
});

// WCAG 2.x relative luminance and contrast ratio, from the colours jsdom
// computes for the rendered elements.
function rgbOf(css: string): [number, number, number] {
  const m = css.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (!m) throw new Error(`not an rgb colour: "${css}"`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(rgbOf(a)), luminance(rgbOf(b))].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('unread count contrast (TG-84)', () => {
  it.each(['light', 'dark'] as const)('the 10 px count reaches 4.5:1 on its badge in the %s theme', async (mode) => {
    themeStore.getState().setMode(mode);
    onTestFinished(() => themeStore.getState().setMode('light'));
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));

    const bell = await waitFor(() => getButton('Notificaciones'));
    const count = await waitFor(() => {
      const el = Array.from(bell.querySelectorAll('*')).find(
        (n) => n.children.length === 0 && n.textContent === String(UNREAD),
      );
      if (!el) throw new Error('count not drawn yet');
      return el as HTMLElement;
    });
    const badge = count.parentElement as HTMLElement;

    const text = getComputedStyle(count).color;
    const fill = getComputedStyle(badge).backgroundColor;
    expect(contrast(text, fill)).toBeGreaterThanOrEqual(4.5);
  }, 30000);
});

const USER_ID = '11111111-1111-4111-8111-111111111111';
function notification(id: string, type: string, data: Record<string, unknown> | null = null): AppNotification {
  // Production categories include ride/chat/proximity; the legacy union predates them.
  return { id, user_id: USER_ID, type, data, read: false, title: 'Notice', body: '', created_at: '2026-12-12T12:00:00Z' } as AppNotification;
}
const TRIP_NOTICES = [
  notification('1', 'ride', { status: 'accepted' }),
  notification('2', 'ride', { status: 'driver_en_route' }),
  notification('3', 'proximity', { ride_id: 'trip', event: 'driver_nearby' }),
  notification('4', 'ride_updates', { ride_id: 'trip', event: 'approaching_pickup' }),
  notification('5', 'ride', { status: 'arrived_at_pickup' }),
  notification('6', 'ride', { status: 'in_progress' }),
  notification('7', 'proximity', { ride_id: 'trip', event: 'approaching_destination' }),
  notification('8', 'ride', { status: 'arrived_at_destination' }),
  notification('9', 'ride', { status: 'canceled' }),
  notification('10', 'ride', { status: 'completed', final_fare_cup: 1250 }),
];

describe('Home notification badge (TG-88)', () => {
  it('ten unread ride notices leave exactly four on Home and all ten in the list', () => {
    useNotificationStore.getState().setNotifications(TRIP_NOTICES);
    for (const notice of TRIP_NOTICES) useNotificationStore.getState().incrementUnread(notice);
    expect(useNotificationStore.getState().unreadCount).toBe(4);
    expect(useNotificationStore.getState().notifications).toHaveLength(10);
    expect(TRIP_NOTICES.filter(countsTowardHomeBadge).map((n) => n.id)).toEqual(['1', '5', '9', '10']);
  });

  it('a promotion and a message each still add one', () => {
    useNotificationStore.getState().incrementUnread(notification('promo', 'promo'));
    expect(useNotificationStore.getState().unreadCount).toBe(1);
    useNotificationStore.getState().incrementUnread(notification('chat', 'chat'));
    expect(useNotificationStore.getState().unreadCount).toBe(2);
  });

  it('reading intermediate steps changes the inbox, without subtracting milestones', () => {
    useNotificationStore.getState().setNotifications(TRIP_NOTICES);
    useNotificationStore.getState().setUnreadCount(4);
    useNotificationStore.getState().markRead('2');
    expect(useNotificationStore.getState().unreadCount).toBe(4);
    expect(useNotificationStore.getState().notifications.find((n) => n.id === '2')?.read).toBe(true);
    useNotificationStore.getState().markRead('1');
    expect(useNotificationStore.getState().unreadCount).toBe(3);
    useNotificationStore.getState().markRead('1');
    expect(useNotificationStore.getState().unreadCount).toBe(3);
    useNotificationStore.getState().markAllRead();
    expect(useNotificationStore.getState().unreadCount).toBe(0);
    expect(useNotificationStore.getState().notifications.every((n) => n.read)).toBe(true);
  });

  it('does not add an already read milestone received in realtime', () => {
    useNotificationStore.getState().incrementUnread({ ...TRIP_NOTICES[0]!, read: true });
    expect(useNotificationStore.getState().unreadCount).toBe(0);
  });

  it('loads a filtered exact count independently of inbox pagination', async () => {
    backend.onPath('/rest/v1/notifications', (req) => {
      const params = new URL(req.path, 'https://example.invalid').searchParams;
      expect(req.method).toBe('HEAD');
      expect(params.get('user_id')).toBe('eq.' + USER_ID);
      expect(params.get('read')).toBe('eq.false');
      expect(params.get('or')).toBe('(type.not.in.(ride,ride_update,ride_updates,proximity,ride_matching),and(type.in.(ride,ride_update),data->>status.in.(accepted,arrived_at_pickup,canceled,completed)))');
      expect(params.has('limit')).toBe(false);
      return new Response(null, { status: 200, headers: { 'content-range': '0-3/4' } });
    });
    expect(await getHomeBadgeCount(USER_ID)).toBe(4);
  });
});
