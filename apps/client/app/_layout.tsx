import React, { useEffect } from 'react';
import { Stack, useSegments, useRouter, useNavigationContainerRef } from 'expo-router';
import { ThemeProvider } from '@react-navigation/native';
import { View, ActivityIndicator, Platform, Alert, LogBox, AppState } from 'react-native';
import { useFonts } from 'expo-font';
import {
  Montserrat_400Regular,
  Montserrat_500Medium,
  Montserrat_600SemiBold,
  Montserrat_700Bold,
  Montserrat_800ExtraBold,
} from '@expo-google-fonts/montserrat';
import {
  BricolageGrotesque_500Medium,
  BricolageGrotesque_600SemiBold,
  BricolageGrotesque_700Bold,
} from '@expo-google-fonts/bricolage-grotesque';
import { InstrumentSerif_400Regular_Italic, InstrumentSerif_400Regular } from '@expo-google-fonts/instrument-serif';
import {
  JetBrainsMono_400Regular,
  JetBrainsMono_500Medium,
  JetBrainsMono_600SemiBold,
} from '@expo-google-fonts/jetbrains-mono';
import * as SplashScreen from 'expo-splash-screen';
import { AppProviders } from '@/providers/app-providers';
import { useAuthStore } from '@/stores/auth.store';
import { navigationTheme } from '@/lib/navigationTheme';
import { useThemeStore } from '@/stores/theme.store';
import { useThemeSync } from '@/stores/themeSync';
import { AccountUnread } from '@tricigo/ui/AccountUnread';
import { ErrorBoundary } from '@tricigo/ui/ErrorBoundary';
import { DemoBanner } from '@/components/DemoBanner';
import { OpeningSplash, useOpeningDrawn, useOpeningVisible } from '@tricigo/ui/motion';
import { reportOpening } from '@/lib/motion';
import { colors, cubanDark } from '@tricigo/theme';
import { getSupabaseClient } from '@tricigo/api';
import { retryAccount } from '@/hooks/useAuth';
import { useLogout } from '@/hooks/useLogout';
import { initSentry, Sentry } from '@/lib/sentry';
import { ensureMapboxToken } from '@/lib/mapbox';
import Toast from 'react-native-toast-message';
import { brandToastConfig } from '@tricigo/ui/BrandToast';
import { registerSoundAssets, setupRuntimeLogging } from '@tricigo/utils';
import { useDynamicOfflineMap } from '@/hooks/useDynamicOfflineMap';
import { registerForPushNotifications } from '@/services/push.service';
import { useRideInit } from '@/hooks/useRide';
import { useReportAppOpen } from '@/hooks/useReportAppOpen';
import '../global.css';

// Silence known-benign runtime warnings (ExpoKeepAwake / expo-av / SafeAreaView
// / push token network failure). MUST run before initSentry so the rejection
// tracker is installed first. See setupRuntimeLogging.native.ts for details.
try { setupRuntimeLogging(); } catch { /* setup failed — non-fatal */ }

// Initialize Sentry as early as possible (safe for web)
try { initSentry(); } catch { /* Sentry init failed — non-fatal */ }

// DEBUG-only global error handler — shows an Alert with crash details to aid
// local debugging. Gated to __DEV__ so production users never see a raw
// "FATAL ERROR" alert with a stack trace; in prod Sentry's own native handler
// (installed by initSentry) captures uncaught errors untouched.
if (__DEV__ && Platform.OS !== 'web') {
  const originalHandler = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error: Error, isFatal?: boolean) => {
    try {
      Alert.alert(
        isFatal ? 'FATAL ERROR' : 'ERROR',
        `${error?.name}: ${error?.message}\n\nStack: ${error?.stack?.substring(0, 300)}`,
        [{ text: 'OK' }],
      );
    } catch { /* Alert itself might fail */ }
    originalHandler(error, isFatal);
  });
}

// Register sound assets for ride events (native only — .wav files don't resolve on web)
if (Platform.OS !== 'web') {
  try {
    registerSoundAssets({
      ride_accepted: require('../assets/sounds/ride_accepted.wav'),
      driver_arrived: require('../assets/sounds/driver_arrived.wav'),
      trip_completed: require('../assets/sounds/trip_completed.wav'),
      destination_arrived: require('../assets/sounds/trip_completed.wav'),
    });
  } catch { /* Sound registration failed — non-fatal */ }
}

// Initialize Mapbox (native only — @rnmapbox/maps has no web support)
// Runs at module load AND again in useEffect inside RootNavigator —
// release builds sometimes lose the race between the module side-effect
// and native MapView mounting, so the useEffect guarantees the token is
// set before any map tries to render.
ensureMapboxToken(true);

function RootNavigator() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isLoading = useAuthStore((s) => s.isLoading);
  const accountUnread = useAuthStore((s) => s.accountUnread);
  const logout = useLogout();
  const segments = useSegments();

  // Dark mode: sync NativeWind and the phone's appearance with the theme store
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  useThemeSync();

  // Re-initialize Mapbox after React mounts — belt + suspenders with
  // the module-level call above.
  useEffect(() => {
    ensureMapboxToken(true);
  }, []);

  // Supabase RN token lifecycle (realtime CHANNEL_ERROR hardening). On React
  // Native, `autoRefreshToken: true` alone does NOT reliably refresh the
  // session while backgrounded (JS timers are throttled/suspended). The
  // documented Supabase pattern drives the auto-refresh loop with AppState:
  // start it while foregrounded, stop it when backgrounded. Without this the
  // access token can expire in the background; on foreground the realtime
  // socket reconnects and rejoins channels with a stale token -> CHANNEL_ERROR.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const supabase = getSupabaseClient();
    supabase.auth.startAutoRefresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        supabase.auth.startAutoRefresh();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    });
    return () => {
      sub.remove();
      supabase.auth.stopAutoRefresh();
    };
  }, []);

  // Dynamic offline maps: download the current grid cell on demand,
  // nationwide, under Mapbox's per-device tile budget.
  useDynamicOfflineMap();

  // Register for push notifications on mount. Deliberately WITHOUT
  // promptIfNeeded: this runs before there is a session of any kind, so
  // asking here meant the OS dialog fired the very first time the app was
  // opened — no signup, no context — and Android 13+ only ever asks once.
  // It now mints the token when permission is already granted and stays
  // silent otherwise; the soft-ask sheet on the home tab does the asking.
  useEffect(() => {
    registerForPushNotifications();
  }, []);

  // BUG-253 (Capa 3.1): mount the ride watcher at the root layout so
  // the 3-second polling + AppState foreground listener stay alive even
  // when the user navigates away from the home tab. Previously the
  // watcher was inside NativeHomeScreen and died on tab change, leaving
  // stale local state that the watcher would have cleared.
  useRideInit();

  // Report this open with the app version (who still runs which build).
  useReportAppOpen();

  const router = useRouter();
  const navRef = useNavigationContainerRef();

  const user = useAuthStore((s) => s.user);
  const authProvider = useAuthStore((s) => s.authProvider);

  useEffect(() => {
    if (isLoading || !navRef.isReady()) return;

    const inAuthGroup = segments[0] === '(auth)';
    // Allow public deep link routes (referrals, promos) without auth
    const inPublicDeepLink = segments[0] === 'refer' || segments[0] === 'promo';
    const currentRoute = segments.join('/');

    if (!isAuthenticated && !inAuthGroup && !inPublicDeepLink) {
      router.replace('/(auth)/login');
      return;
    }

    // BUG-207 (7): the previous version guarded `!user?.full_name` and
    // `!user?.phone` ONLY inside the `inAuthGroup` branch. If a user
    // signed in with Google but exited the app before completing the
    // verify-phone step, the next launch restored the session straight
    // into `/(tabs)` (segments[0] === '(tabs)'), so `inAuthGroup` was
    // false and the onboarding guards were skipped — they entered the
    // app with a partial profile.
    //
    // Now we run the completeness checks for ANY authenticated user
    // regardless of route. Public deep links still pass through (they
    // exit the function early above when unauthenticated; if the user is
    // authenticated and on /refer or /promo we let them stay there
    // since those screens handle missing-profile state themselves).
    if (isAuthenticated && !inPublicDeepLink) {
      // Phone first, and it is the only hard requirement left for everyone:
      // dispatch, the in-ride call button and SOS all need it.
      if (!user?.phone) {
        if (!currentRoute.includes('verify-phone')) {
          router.replace('/(auth)/verify-phone');
        }
        return;
      }
      // The name is DEMANDED only of phone/OTP sign-ups (provider 'email',
      // the synthetic phone_*@tricigo.app account), where no provider hands
      // us one. After Sign in with Apple the name arrives with the credential
      // and is stored at sign-in, so asking again is precisely what App Review
      // rejected under Guideline 4 — and on a REPEAT Apple sign-in the
      // framework returns nothing at all, so there would be nothing to
      // pre-fill and the user would be trapped behind a mandatory field.
      // Social users get the name as an optional, pre-filled field on the
      // phone screen instead.
      //
      // Fails open on an unknown provider (null while the session is still
      // resolving, or an offline cache hydrate): letting someone in without a
      // name is recoverable, trapping an Apple user is not.
      const nameRequired = authProvider === 'email' || authProvider === 'phone';
      if (!user?.full_name && nameRequired) {
        if (!currentRoute.includes('complete-profile') && !currentRoute.includes('verify-phone')) {
          router.replace('/(auth)/complete-profile');
        }
        return;
      }
      // Profile complete — if user is stuck inside the auth group (e.g.
      // they finished verify-phone and the navigator hasn't moved them
      // out yet), kick them to the main app.
      if (inAuthGroup) {
        router.replace('/(tabs)');
      }
    }
  }, [isAuthenticated, isLoading, segments, user?.full_name, user?.phone, authProvider]);

  if (isLoading) {
    const bgColor = resolvedScheme === 'dark' ? cubanDark.bg.paper : colors.background.primary;
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: bgColor }}>
        {accountUnread
          ? <AccountUnread onRetry={retryAccount} onSignOut={logout} />
          : <ActivityIndicator size="large" color={colors.brand.orange} />}
      </View>
    );
  }

  return (
    <ThemeProvider value={navigationTheme(resolvedScheme)}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="ride" />
        <Stack.Screen name="refer" />
        <Stack.Screen name="promo" />
        <Stack.Screen name="chat" />
        <Stack.Screen name="driver-profile" />
        <Stack.Screen name="support" />
        {/* BUG-294: route name must match the actual registered route
            (notifications/index.tsx → 'notifications/index'). Was emitting
            a `[Layout children]: No route named "notifications"` warning
            on every Stack reconcile. */}
        <Stack.Screen name="notifications/index" />
        <Stack.Screen name="+not-found" />
      </Stack>
    </ThemeProvider>
  );
}

// Keep splash screen visible while loading fonts
SplashScreen.preventAutoHideAsync().catch(() => {});
// Gone at once when it hides. By default it fades for 400 ms, over the opening
// that is already moving under it (TG-457).
SplashScreen.setOptions({ duration: 0, fade: false });
const hideNativeSplash = () => { SplashScreen.hideAsync().catch(() => {}); };

function RootLayoutInner() {
  const [fontsLoaded] = useFonts({
    Montserrat_400Regular,
    Montserrat_500Medium,
    Montserrat_600SemiBold,
    Montserrat_700Bold,
    Montserrat_800ExtraBold,
    BricolageGrotesque_500Medium,
    BricolageGrotesque_600SemiBold,
    BricolageGrotesque_700Bold,
    InstrumentSerif_400Regular,
    InstrumentSerif_400Regular_Italic,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
    JetBrainsMono_600SemiBold,
  });

  // The native splash hides when the pin of the opening is drawn under it, so
  // the pin never blinks out. After 400 ms it hides anyway.
  const [openingDrawn, onPinLoad] = useOpeningDrawn(fontsLoaded, hideNativeSplash);

  // The opening gives way when its movement is over and the app knows which
  // screen comes first, and never later than 3 s (TG-457).
  const sessionResolved = useAuthStore((s) => !s.isLoading);
  const [openingVisible, onOpeningMoved] = useOpeningVisible(openingDrawn, sessionResolved);

  if (!fontsLoaded) {
    return null;
  }

  return (
    <ErrorBoundary onError={(error) => {
        Sentry.captureException(error);
        // Developers only, like the global handler above: the boundary already
        // shows people its own screen, in their language.
        if (__DEV__ && Platform.OS !== 'web') {
          Alert.alert('App Error', `${error?.name}: ${error?.message}\n\n${error?.stack?.substring(0, 300)}`);
        }
      }}>
      <AppProviders>
        {/* StripeBootstrap wrapper removed 2026-05-21 (post NETOPIA cutover).
            Mobile recharge runs through WebBrowser.openAuthSessionAsync against
            NETOPIA's hosted page — no native SDK provider needed. */}
        <RootNavigator />
        {/* DemoBanner only renders when EXPO_PUBLIC_DEMO_MODE=true.
            Otherwise it returns null — zero overhead in prod builds. */}
        <DemoBanner />
        <Toast config={brandToastConfig} />
      </AppProviders>
      {/* Above everything: continues the native splash and opens onto the app. */}
      <OpeningSplash
        visible={openingVisible}
        playing={openingDrawn}
        onPinLoad={onPinLoad}
        onMoved={onOpeningMoved}
        tagline="Cuba"
        pinSource={require('../assets/opening/pin.png')}
        wordmarkSource={require('../assets/logo-wordmark-white.png')}
        vehicles={{
          moto: require('../assets/opening/moto.png'),
          auto: require('../assets/opening/auto.png'),
          triciclo: require('../assets/opening/triciclo.png'),
        }}
        onMeasured={reportOpening}
        onError={(error) => Sentry.captureException(error)}
      />
    </ErrorBoundary>
  );
}

export default Sentry.wrap(RootLayoutInner);
