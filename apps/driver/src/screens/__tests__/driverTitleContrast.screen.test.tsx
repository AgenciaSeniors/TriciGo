import { act, useEffect, useState, type ComponentType } from 'react';
import { useColorScheme } from 'nativewind';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { setThemeMode, useSystemThemeSync, useThemeStore } from '@/stores/theme.store';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import DocumentsScreen from '../../../app/profile/documents';
import ReferralScreen from '../../../app/profile/referral';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
} from './support/nativewindColors';
import { appearanceForgetsAppScheme, schemes, startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);

vi.mock('@tricigo/api', async (importOriginal) => {
  const api = await importOriginal<Record<string, Record<string, unknown>>>();
  return {
    ...api,
    driverService: {
      ...api.driverService,
      getDocumentVerificationStatus: async () => [],
      getSelfieChecks: async () => [],
    },
    referralService: {
      ...api.referralService,
      getOrCreateReferralCode: async () => 'TRICI123',
      getReferralHistory: async () => [],
      hasBeenReferred: async () => true,
    },
    walletService: { ...api.walletService, getConfigValue: async () => null },
  };
});

// Mirror the theme sync in app/_layout.tsx, including a previously saved preference.
// The screen opens later, like a driver going to it from Profile.
let openScreen: () => void = () => undefined;
function withThemeSync(Screen: ComponentType, openNow: boolean) {
  return function App() {
    const scheme = useThemeStore((s) => s.resolvedScheme);
    const { setColorScheme } = useColorScheme();
    const [open, setOpen] = useState(openNow);
    openScreen = () => setOpen(true);
    useSystemThemeSync();
    // NativeWind's setColorScheme is one function for the app's life; the mock
    // makes a new one per render, so the effect keys on the scheme only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { setColorScheme(scheme); }, [scheme]);
    return open ? <Screen /> : null;
  };
}

async function measureTitle(title: string, scheme: 'light' | 'dark', container: HTMLElement) {
  const heading = getByText(tr(title));
  const nw = await compileNativewind(allClasses(container));
  const ink = textColor(heading, nw, scheme);
  if (!ink) throw new Error('The title has no text color');
  // The screen-test safe area drops the page background classes.
  const page = parseColor(scheme === 'dark' ? '#0d0d1a' : '#ffffff')!;
  const bg = backgroundBehind(heading, nw, scheme, page);
  const fg = over(ink.color, bg);
  return { ratio: contrast(fg, bg), label: `${hex(fg)} on ${hex(bg)}` };
}

afterEach(() => {
  startPhone('light');
  setThemeMode('light');
});

describe.each([
  { name: 'Documents', Screen: DocumentsScreen, title: 'profile.documents' },
  { name: 'Referrals', Screen: ReferralScreen, title: 'profile.referral_title' },
])('$name title', ({ Screen, title }) => {
  describe.each(['light', 'dark'] as const)('on a %s phone', (phone) => {
    it.each(['light', 'dark'] as const)('is readable with the %s theme saved', async (scheme) => {
      useDriverStore.setState({ profile: { id: 'driver-1' } } as never);
      useAuthStore.setState({ user: { id: 'user-1' } } as never);
      startPhone(phone);
      setThemeMode(scheme);
      const { container } = await renderScreen(withThemeSync(Screen, true));
      await flush();
      expect(schemes()).toEqual({ reactNative: scheme, nativewind: scheme });
      const { ratio, label } = await measureTitle(title, scheme, container);
      expect(ratio, label).toBeGreaterThanOrEqual(4.5);
    });
  });

  // TG-358: on the emulator, react-native answered light while NativeWind kept
  // the saved dark scheme, and the title was white on light paper (1.05:1).
  it('is readable when react-native and NativeWind disagree on a saved dark theme', async () => {
    useDriverStore.setState({ profile: { id: 'driver-1' } } as never);
    useAuthStore.setState({ user: { id: 'user-1' } } as never);
    startPhone('light');
    setThemeMode('dark');
    const { container } = await renderScreen(withThemeSync(Screen, false));
    await flush();
    appearanceForgetsAppScheme();
    expect(schemes()).toEqual({ reactNative: 'light', nativewind: 'dark' });
    await act(async () => { openScreen(); });
    await flush();
    const { ratio, label } = await measureTitle(title, 'dark', container);
    expect(ratio, label).toBeGreaterThanOrEqual(4.5);
  });
});
