import { act, useEffect, useState, type ComponentType } from 'react';
import { useColorScheme } from 'nativewind';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, renderScreen } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setThemeMode, useSystemThemeSync, useThemeStore } from '@/stores/theme.store';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import DocumentsScreen from '../../../app/profile/documents';
import ReferralScreen from '../../../app/profile/referral';
import TicketDetailScreen from '../../../app/profile/ticket-detail';
import PerformanceScreen from '../../../app/profile/performance';
import TermsScreen from '../../../app/profile/terms';
import PrivacyScreen from '../../../app/profile/privacy';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
} from './support/nativewindColors';
import { appearanceForgetsAppScheme, schemes, startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);
// The legal documents mount a WebView only when the CMS has no body.
vi.mock('react-native-webview', () => ({ WebView: () => null }));

vi.mock('@tricigo/api', async (importOriginal) => {
  const api = await importOriginal<Record<string, Record<string, unknown>>>();
  return {
    ...api,
    referralService: {
      ...api.referralService,
      getOrCreateReferralCode: async () => 'TRICI123',
      getReferralHistory: async () => [],
      hasBeenReferred: async () => true,
    },
    driverService: {
      ...api.driverService,
      getDocumentVerificationStatus: async () => [],
      getSelfieChecks: async () => [],
      getDriverStats: async () => ({
        acceptance_rate: 0.9, cancellation_rate: 0.05, completion_rate: 0.95, total_rides: 40,
        total_offered: 44, total_accepted: 40, total_completed: 38, total_canceled: 2,
        avg_rating: 4.8, avg_response_time_s: 20,
      }),
    },
    walletService: { ...api.walletService, getConfigValue: async () => null },
  };
});
vi.mock('@/hooks/useDriverPerformanceTrend', () => ({
  useDriverPerformanceTrend: () => ({ trend: [], loading: false }),
}));

// Mirror the theme sync in app/_layout.tsx, including a previously saved preference
// and its effect dependencies: NativeWind 4.2.2 hands out a new setColorScheme on
// every call of its hook, so the effect runs again whenever the layout renders.
// The screen opens later, like a driver going to it from Profile, inside a child
// so that opening it does not render the layout again.
let openScreen: () => void = () => undefined;
function Navigator({ Screen, openNow }: { Screen: ComponentType; openNow: boolean }) {
  const [open, setOpen] = useState(openNow);
  openScreen = () => setOpen(true);
  return open ? <Screen /> : null;
}
function withThemeSync(Screen: ComponentType, openNow: boolean) {
  return function App() {
    const scheme = useThemeStore((s) => s.resolvedScheme);
    const { setColorScheme } = useColorScheme();
    useSystemThemeSync();
    useEffect(() => { setColorScheme(scheme); }, [scheme, setColorScheme]);
    return <Navigator Screen={Screen} openNow={openNow} />;
  };
}

const TICKET_ID = 'c7320000-0000-4000-8000-000000000358';
const LEGAL_ROW = { title_es: 'Documento de prueba', title_en: 'Sample document', body_es: 'Primer párrafo', body_en: 'First paragraph' };

/** The backend the ticket detail and the legal documents read from. */
async function installBackend() {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/support_tickets', (req) => restRowsResponse(req, [{
    id: TICKET_ID, user_id: 'user-1', ride_id: null, category: 'other', subject: 'Ticket de prueba',
    description: null, status: 'open', priority: 'normal', created_at: '2026-12-06T22:00:00Z',
    updated_at: null, resolved_at: null,
  }]));
  backend.onPath('/rest/v1/ticket_messages', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/cms_content', (req) => restRowsResponse(req, [LEGAL_ROW]));
  setSearchParams({ ticketId: TICKET_ID });
}

async function measureTitle(title: string, scheme: 'light' | 'dark', container: HTMLElement) {
  const heading = getByText(title);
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
  { name: 'Documents', Screen: DocumentsScreen, title: () => tr('profile.documents') },
  { name: 'Referrals', Screen: ReferralScreen, title: () => tr('profile.referral_title') },
  { name: 'Ticket detail', Screen: TicketDetailScreen, title: () => 'Ticket de prueba' },
  { name: 'Performance', Screen: PerformanceScreen, title: () => tr('performance.title', { ns: 'driver' }) },
  { name: 'Terms', Screen: TermsScreen, title: () => LEGAL_ROW.title_es },
  { name: 'Privacy', Screen: PrivacyScreen, title: () => LEGAL_ROW.title_es },
])('$name title', ({ Screen, title }) => {
  describe.each(['light', 'dark'] as const)('on a %s phone', (phone) => {
    it.each(['light', 'dark'] as const)('is readable with the %s theme saved', async (scheme) => {
      useDriverStore.setState({ profile: { id: 'driver-1' } } as never);
      useAuthStore.setState({ user: { id: 'user-1' } } as never);
      await installBackend();
      startPhone(phone);
      setThemeMode(scheme);
      const { container } = await renderScreen(withThemeSync(Screen, true));
      await flush();
      expect(schemes()).toEqual({ reactNative: scheme, nativewind: scheme });
      const { ratio, label } = await measureTitle(title(), scheme, container);
      expect(ratio, label).toBeGreaterThanOrEqual(4.5);
    });
  });

  // TG-358: on the emulator, react-native answered light while NativeWind kept
  // the saved dark scheme, and the title was white on light paper (1.05:1).
  it('is readable when react-native and NativeWind disagree on a saved dark theme', async () => {
    useDriverStore.setState({ profile: { id: 'driver-1' } } as never);
    useAuthStore.setState({ user: { id: 'user-1' } } as never);
    await installBackend();
    startPhone('light');
    setThemeMode('dark');
    const { container } = await renderScreen(withThemeSync(Screen, false));
    await flush();
    appearanceForgetsAppScheme();
    expect(schemes()).toEqual({ reactNative: 'light', nativewind: 'dark' });
    await act(async () => { openScreen(); });
    await flush();
    expect(schemes()).toEqual({ reactNative: 'light', nativewind: 'dark' });
    const { ratio, label } = await measureTitle(title(), 'dark', container);
    expect(ratio, label).toBeGreaterThanOrEqual(4.5);
  });
});
