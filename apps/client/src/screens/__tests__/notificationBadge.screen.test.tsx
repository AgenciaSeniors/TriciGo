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
