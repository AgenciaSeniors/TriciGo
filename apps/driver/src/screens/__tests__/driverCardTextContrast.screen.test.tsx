import { useEffect, type ComponentType } from 'react';
import { useColorScheme } from 'nativewind';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { restoreSavedTheme, setThemeMode, useSystemThemeSync, useThemeStore } from '@/stores/theme.store';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import DocumentsScreen from '../../../app/profile/documents';
import ReferralScreen from '../../../app/profile/referral';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
} from './support/nativewindColors';
import { schemes, startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);

vi.mock('@tricigo/api', async (importOriginal) => {
  const api = await importOriginal<Record<string, Record<string, unknown>>>();
  return {
    ...api,
    referralService: {
      ...api.referralService,
      getOrCreateReferralCode: async () => 'TRICI123',
      getReferralHistory: async () => [
        { id: 'a1b2c3d4-0000-4000-8000-000000000358', status: 'rewarded', bonus_amount: 500, created_at: '2026-12-01T00:00:00Z' },
      ],
      hasBeenReferred: async () => true,
    },
    driverService: {
      ...api.driverService,
      getDocumentVerificationStatus: async () => [
        { id: 'doc-1', document_type: 'national_id', is_verified: true, uploaded_at: '2026-12-01T00:00:00Z' },
        { id: 'doc-2', document_type: 'drivers_license', is_verified: false, uploaded_at: '2026-12-01T00:00:00Z' },
      ],
      getSelfieChecks: async () => [],
    },
    walletService: { ...api.walletService, getConfigValue: async () => null },
  };
});

// The theme sync of app/_layout.tsx.
function withThemeSync(Screen: ComponentType) {
  return function App() {
    const scheme = useThemeStore((s) => s.resolvedScheme);
    const { setColorScheme } = useColorScheme();
    useSystemThemeSync();
    useEffect(() => { setColorScheme(scheme); }, [scheme, setColorScheme]);
    return <Screen />;
  };
}

const WHITE = parseColor('#ffffff')!;

async function measure(text: string, container: HTMLElement) {
  const scheme = schemes().nativewind;
  const el = getByText(text);
  const nw = await compileNativewind(allClasses(container));
  const ink = textColor(el, nw, scheme);
  if (!ink) throw new Error(`"${text}" has no text color`);
  // The cards are white whatever the scheme (theme="light").
  const bg = backgroundBehind(el, nw, scheme, WHITE);
  const fg = over(ink.color, bg);
  return { ratio: contrast(fg, bg), label: `${text}: ${hex(fg)} on ${hex(bg)} (${scheme})` };
}

afterEach(async () => {
  await AsyncStorage.clear();
  startPhone('light');
  setThemeMode('light');
});

// TG-358: a dark theme saved by an older build made the page dark, and the
// text inside the white cards followed it: near white on white, 1.03:1.
describe.each([
  {
    name: 'Documents', Screen: DocumentsScreen,
    texts: () => [tr('onboarding.national_id', { ns: 'driver' }), tr('onboarding.drivers_license', { ns: 'driver' })],
  },
  {
    name: 'Referrals', Screen: ReferralScreen,
    texts: () => [tr('profile.referral_your_code')],
  },
])('$name card text', ({ Screen, texts }) => {
  it.each(['light', 'dark'] as const)('is readable on a %s phone with a dark theme saved', async (phone) => {
    useDriverStore.setState({ profile: { id: 'driver-1' } } as never);
    useAuthStore.setState({ user: { id: 'user-1' } } as never);
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    startPhone(phone);
    // What an older build left: the dark theme saved and applied.
    setThemeMode('dark');
    await AsyncStorage.setItem('@tricigo/theme_mode', 'dark');
    await restoreSavedTheme();
    const { container } = await renderScreen(withThemeSync(Screen));
    await flush();
    for (const text of texts()) {
      const { ratio, label } = await measure(text, container);
      expect(ratio, label).toBeGreaterThanOrEqual(4.5);
    }
    expect(await AsyncStorage.getItem('@tricigo/theme_mode')).toBeNull();
  });
});
