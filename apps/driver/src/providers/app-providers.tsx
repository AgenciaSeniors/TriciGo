import { createDriverQueueStorage } from '@/services/driverQueueStorage';
import { loadPendingRideCloses } from '@/services/pendingRideClose';
import { useDriverStore } from '@/stores/driver.store';
import React, { useEffect } from 'react';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PostHogProvider, usePostHog } from 'posthog-react-native';
import { initAnalytics } from '@tricigo/utils';
import '@/lib/connectivity';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  initOfflineQueue,
  registerAllOfflineMutations,
  setOfflineQueueAccount,
} from '@tricigo/api';
import { useAuthInit } from '@/hooks/useAuth';
import { useChatOutbox } from '@/hooks/useChatOutbox';
import { useNotificationSetup } from '@/hooks/useNotifications';
import { useAuthStore } from '@/stores/auth.store';
import { OfflineBanner } from '@/components/OfflineBanner';
import { applyStartupLanguage, bootI18n } from '@/lib/i18nStartup';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      gcTime: 1000 * 60 * 30,
      retry: 2,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 1,
    },
  },
});

// Initialize offline queue with AsyncStorage adapter
initOfflineQueue(createDriverQueueStorage());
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
  const driverId = useDriverStore((s) => s.profile?.id);
  useEffect(() => { if (driverId) void loadPendingRideCloses(driverId); }, [driverId]);
  const user = useAuthStore((s) => s.user);
  useNotificationSetup(user?.id);
  // Ratings and tickets kept without a connection go out only for the account that wrote them (TG-334).
  useEffect(() => { setOfflineQueueAccount(user?.id ?? null); }, [user?.id]);

  useEffect(() => {
    (async () => {
      // Prioritize saved preference, default to Spanish
      const savedLang = await AsyncStorage.getItem('tricigo_language');
      await applyStartupLanguage(savedLang);
    })();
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

  if (!POSTHOG_API_KEY) return inner;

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
