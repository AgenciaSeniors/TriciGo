import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PostHogProvider, usePostHog } from 'posthog-react-native';
import { initAnalytics } from '@tricigo/utils';
import * as Localization from 'expo-localization';
import NetInfo from '@react-native-community/netinfo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  initOfflineQueue,
  setOnlineStatus,
  setNetworkFailureListener,
  registerAllOfflineMutations,
  setOfflineQueueAccount,
} from '@tricigo/api';
import { useAuthInit } from '@/hooks/useAuth';
import { useChatOutbox } from '@/hooks/useChatOutbox';
import { useNotificationSetup } from '@/hooks/useNotifications';
import { useDeepLinkHandler } from '@/hooks/useDeepLinkHandler';
import { useAuthStore } from '@/stores/auth.store';
import { OfflineBanner } from '@/components/OfflineBanner';
import { resumeProfileLanguage } from '@/lib/profilePreferences';
import '@/lib/riderCharacter';
import { applyStartupLanguage, bootI18n } from '@/lib/i18nStartup';
import { isOnlineFromNetInfo, netInfoReachabilityConfig } from '@/lib/connectivity';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      gcTime: 1000 * 60 * 30, // 30 minutes
      retry: 2,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 1,
    },
  },
});

// "Online" means TriciGo answers, not just that there is a network (QA R2-08).
const reachability = netInfoReachabilityConfig(
  process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
);
if (reachability) NetInfo.configure(reachability);

// TG-91: a request that got no answer re-checks the connection now. NetInfo
// alone checks every 60 s while online, so on a Wi-Fi without internet the
// "Sin conexión" banner took about half a minute to show. At most every 5 s.
let lastConnectivityRecheck = 0;
setNetworkFailureListener(() => {
  const now = Date.now();
  // Math.abs: a phone clock set back an hour must not stop the re-checks.
  if (Math.abs(now - lastConnectivityRecheck) < 5_000) return;
  lastConnectivityRecheck = now;
  NetInfo.refresh().catch(() => { /* the next failure or NetInfo's own check tries again */ });
});

// Initialize offline queue with AsyncStorage adapter
initOfflineQueue({
  getAllKeys: () => AsyncStorage.getAllKeys(),
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
});
registerAllOfflineMutations();

// Before the first render: a useTranslation that renders before i18n exists
// crashes the app on the next render (lib/i18nStartup.ts).
bootI18n();

const POSTHOG_API_KEY = process.env.EXPO_PUBLIC_POSTHOG_API_KEY ?? '';

/** Bridges PostHog SDK ↔ shared analytics abstraction */
function AnalyticsInit() {
  const posthog = usePostHog();
  useEffect(() => {
    if (!posthog) return;
    initAnalytics({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      capture: (event, props) => posthog.capture(event, props as any),
      identify: (userId, traits) => posthog.identify(userId, traits as any),
      reset: () => posthog.reset(),
    });
  }, [posthog]);
  return null;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  useAuthInit();
  useChatOutbox();
  const user = useAuthStore((s) => s.user);
  useNotificationSetup(user?.id);
  // Ratings and tickets kept without a connection go out only for the account that wrote them (TG-334).
  useEffect(() => { setOfflineQueueAccount(user?.id ?? null); }, [user?.id]);
  useDeepLinkHandler();

  useEffect(() => {
    (async () => {
      // Respect an explicit saved language choice across restarts (settings'
      // toggleLanguage writes `tricigo_language`); fall back to the device locale
      // on first run — a better default than 'es' for our tourist passengers.
      const savedLang = await AsyncStorage.getItem('tricigo_language');
      const deviceLang = Localization.getLocales()[0]?.languageCode;
      await applyStartupLanguage(savedLang, deviceLang);
    })();
  }, []);

  useEffect(() => {
    if (user?.id) void resumeProfileLanguage(user.id);
  }, [user?.id]);

  // Subscribe to network state changes
  useEffect(() => {
    let online = true;
    const unsubscribe = NetInfo.addEventListener((state) => {
      online = isOnlineFromNetInfo(state, online);
      setOnlineStatus(online);
    });
    return () => unsubscribe();
  }, []);

  const inner = (
    // initialMetrics avoids a first-frame zero top inset (header flashing
    // under the status bar) before the native safe-area measurement lands.
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <QueryClientProvider client={queryClient}>
        <OfflineBanner />
        {/* Its own measure: with a notice above, the pages do not start under the clock,
            and counting that space again left an empty strip below the notice (TG-334). */}
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          {children}
        </SafeAreaProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );

  // Skip PostHog on web in development (causes network error toasts)
  const isWebDev = Platform.OS === 'web' && process.env.NODE_ENV === 'development';
  if (!POSTHOG_API_KEY || isWebDev) return inner;

  return (
    <PostHogProvider
      apiKey={POSTHOG_API_KEY}
      options={{
        host: 'https://us.i.posthog.com',
        flushAt: 10,
        flushInterval: 30000,
      }}
      autocapture={false}
    >
      <AnalyticsInit />
      {inner}
    </PostHogProvider>
  );
}
