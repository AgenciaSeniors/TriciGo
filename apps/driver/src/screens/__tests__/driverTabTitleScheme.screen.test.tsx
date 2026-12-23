// ============================================================
// TG-104: on the Perfil and Mis viajes tabs the title follows NativeWind's scheme (ScreenTitle), and
// the page followed react-native's. The two can disagree on a phone with a dark theme saved (TG-358):
// the title then had the page's own color.
// ============================================================

import { act, createElement, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { useColorScheme } from 'nativewind';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setThemeMode, useSystemThemeSync, useThemeStore } from '@/stores/theme.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import ProfileScreen from '../../../app/(tabs)/profile';
import TripsScreen from '../../../app/(tabs)/trips';
import { contrast, hex, parseColor } from './support/nativewindColors';
import { appearanceForgetsAppScheme, schemes, startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);
// The page's background is a class, which the browser of the tests does not draw: keep its name.
vi.mock('@tricigo/ui/Screen', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Screen: ({ bg, children }: { bg: string; children: ReactNode }) => createElement('main', { 'data-bg': bg }, children),
}));

const USER = { id: '11111111-1111-4111-8111-111111111104', full_name: 'Yoel Prueba', phone: '+5350000001', role: 'driver' };

// The theme sync of app/_layout.tsx. The tab opens later, without rendering the layout again.
let openTab: () => void = () => undefined;
function withThemeSync(Tab: ComponentType) {
  function Tabs() {
    const [open, setOpen] = useState(false);
    openTab = () => setOpen(true);
    return open ? createElement(Tab) : null;
  }
  return function App() {
    const scheme = useThemeStore((s) => s.resolvedScheme);
    const { setColorScheme } = useColorScheme();
    useSystemThemeSync();
    useEffect(() => { setColorScheme(scheme); }, [scheme, setColorScheme]);
    return createElement(Tabs);
  };
}

afterEach(() => {
  startPhone('light');
  setThemeMode('light');
});

describe.each([
  { name: 'Perfil', Tab: ProfileScreen, title: () => tr('profile.title') },
  { name: 'Mis viajes', Tab: TripsScreen, title: () => tr('trips_history.title', { ns: 'driver' }) },
])('the title of $name', ({ Tab, title }) => {
  it.each([
    ['light', 'light', false],
    ['dark', 'dark', false],
    ['dark', 'light', false],
    ['light', 'dark', false],
    ['light', 'dark', true],
  ] as const)('is readable on a %s phone with the %s theme saved (the phone forgets it: %s)', async (phone, theme, forgets) => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    useAuthStore.setState({ user: USER } as never);
    useDriverStore.setState({ profile: { id: 'driver-1', user_id: USER.id, status: 'approved' }, isProfileLoaded: true } as never);
    startPhone(phone);
    setThemeMode(theme);
    await renderScreen(withThemeSync(Tab));
    await flush();
    if (forgets) appearanceForgetsAppScheme();
    await act(async () => { openTab(); });
    await flush();
    expect(schemes()).toEqual({ reactNative: forgets ? phone : theme, nativewind: theme });

    const heading = getByText(title());
    const page = parseColor(heading.closest('main')!.dataset.bg === 'dark' ? '#0d0d1a' : '#ffffff')!;
    const ink = parseColor(getComputedStyle(heading).color)!;
    expect(contrast(ink, page), `${hex(ink)} on ${hex(page)}`).toBeGreaterThanOrEqual(4.5);
  });
});
