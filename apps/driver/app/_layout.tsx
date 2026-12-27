import React, { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Stack, useSegments, useRouter, useNavigationContainerRef } from 'expo-router';
import { ThemeProvider } from '@react-navigation/native';
import { View, ActivityIndicator, AppState } from 'react-native';
import { useColorScheme } from 'nativewind';
import { useAppFonts } from '@/lib/appFonts';
import * as SplashScreen from 'expo-splash-screen';
import { AppProviders } from '@/providers/app-providers';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useLocationStore } from '@/stores/location.store';
import { navigationTheme } from '@/lib/navigationTheme';
import { useThemeStore, useSystemThemeSync } from '@/stores/theme.store';
import { colors, cubanDark } from '@tricigo/theme';
import { getSupabaseClient, driverService } from '@tricigo/api';
import { retryAccount } from '@/hooks/useAuth';
import { useLogout } from '@/hooks/useLogout';
import { AccountUnread } from '@tricigo/ui/AccountUnread';
import { ErrorBoundary } from '@tricigo/ui/ErrorBoundary';
import { initSentry, Sentry } from '@/lib/sentry';
import Toast from 'react-native-toast-message';
import { brandToastConfig } from '@tricigo/ui/BrandToast';
import { registerSoundAssets, setupRuntimeLogging } from '@tricigo/utils';
import { useDynamicOfflineMap } from '@/hooks/useDynamicOfflineMap';
import { useAuthDeepLink } from '@/hooks/useAuthDeepLink';
// The background tasks (location, offer launch, keepalive) are defined by the JS entry point,
// index.ts, not here: with no screen, expo-router never loads this file.
import { openingCovers, openingGone, OpeningSplash, useOpeningDrawn, useOpeningVisible } from '@tricigo/ui/motion';
import { reportOpening } from '@/lib/motion';
import { useReportAppOpen } from '@/hooks/useReportAppOpen';
import { takeSettingsDialogTurn } from '@/services/locationSettingsDialog';
import { ensureForegroundLocationPermission } from '@/lib/locationPermission';
import { Platform } from 'react-native';
import '../global.css';

// Silence known-benign runtime warnings (ExpoKeepAwake / expo-av / SafeAreaView
// / push token network failure). MUST run before initSentry so the rejection
// tracker is installed first. See setupRuntimeLogging.native.ts for details.
try { setupRuntimeLogging(); } catch { /* setup failed — non-fatal */ }

// Initialize Sentry as early as possible (safe for web)
try { initSentry(); } catch { /* Sentry init failed — non-fatal */ }

// Register sound assets for ride events (native only — .wav files don't resolve on web)
if (Platform.OS !== 'web') {
  try {
    registerSoundAssets({
      ride_accepted: require('../assets/sounds/ride_accepted.wav'),
      trip_completed: require('../assets/sounds/trip_completed.wav'),
      new_request: require('../assets/sounds/new_request.wav'),
    });
  } catch { /* Sound registration failed — non-fatal */ }
}

// Initialize Mapbox (native only — @rnmapbox/maps has no web support)
// The setAccessToken call runs both at module load AND in a useEffect
// inside RootNavigator — in release builds the module-level side effect
// can sometimes lose the race with native MapView instantiation, so the
// useEffect guarantees the token is set before any map tries to render.
function initMapbox() {
  if (Platform.OS === 'web') return;
  try {
    const MapboxGL = require('@rnmapbox/maps').default;
    const token = process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? '';
    MapboxGL.setAccessToken(token);
    // BUG-216: setWellKnownTileServer removed (deprecated in newer
    // @rnmapbox/maps; tile server auto-detected from access token).
    if (typeof MapboxGL.setTelemetryEnabled === 'function') {
      MapboxGL.setTelemetryEnabled(false);
    }
  } catch {
    // Mapbox will fail on map screens but app won't crash on startup
  }
}
initMapbox();

/**
 * BUG-006 (cold-start gray map): pre-warm Android's DNS resolver so
 * Mapbox can fetch its config_service on first launch.
 *
 * Forensic evidence (logcat after `pm clear` cold start):
 *   10:09:13.751  MapboxInitializer create()
 *   10:09:15.944  tile_store: Creating new database (cache empty)
 *   10:09:16.072  W Mapbox config_service: Unable to fetch configuration
 *                  HTTP error: net::ERR_NAME_NOT_RESOLVED, attempt 0 of 2
 *
 * Mapbox retries only 2 times then gives up — the map renders gray
 * because no style/glyphs/tiles can be downloaded.
 *
 * BUG-006 v2 (definitive fix): the **canonical** pre-warm now lives in
 * `useMapboxReady()` (apps/driver/src/hooks/useMapboxReady.ts) which is
 * called by `RideMapView`. That hook AWAITS the DNS lookup before
 * unblocking the MapView render — eliminates the race entirely.
 *
 * This `setTimeout(0) + fetch()` is kept as DEFENSE-IN-DEPTH for any
 * non-RideMapView callers and to start populating the OS DNS cache as
 * early as possible (before the React tree even mounts). It's
 * fire-and-forget and harmless if the hook also runs.
 */
if (Platform.OS !== 'web') {
  setTimeout(() => {
    fetch('https://api.mapbox.com/').catch(() => { /* DNS warm only */ });
    fetch('https://events.mapbox.com/').catch(() => { /* DNS warm only */ });
  }, 0);
}

function RootNavigator() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isLoading = useAuthStore((s) => s.isLoading);
  const accountUnread = useAuthStore((s) => s.accountUnread);
  const logout = useLogout();
  const driverProfile = useDriverStore((s) => s.profile);
  const isProfileLoaded = useDriverStore((s) => s.isProfileLoaded);
  const profileLoadError = useDriverStore((s) => s.profileLoadError);
  const setProfile = useDriverStore((s) => s.setProfile);
  const authUserId = useAuthStore((s) => s.user?.id);
  const activeTrip = useDriverRideStore((s) => s.activeTrip);
  const segments = useSegments();

  // Handle OAuth deep link callbacks (tricigo-driver://auth/callback)
  useAuthDeepLink();

  // Report this open with the app version (who still runs which build).
  useReportAppOpen();

  // Dark mode: sync NativeWind color scheme with theme store
  // Driver app uses forced dark backgrounds (Screen bg="dark") with light NativeWind
  // so that color="inverse" gives white text on dark bg.
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const { setColorScheme } = useColorScheme();
  useSystemThemeSync();

  useEffect(() => {
    setColorScheme(resolvedScheme);
    // Remove dark class if it was previously set, to avoid conflicts
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.classList.remove('dark');
    }
  }, [resolvedScheme, setColorScheme]);

  // Re-initialize Mapbox after React mounts — ensures the token is set
  // before any MapView renders, belt + suspenders with the module-level
  // initMapbox() call above.
  useEffect(() => {
    initMapbox();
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

  // Request foreground GPS permission early and seed useLocationStore with
  // an initial fix so the map centers on the real user location instead of
  // staying on the demo/Havana fallback. Tries getLastKnownPositionAsync first
  // (instant if cached), then getCurrentPositionAsync at Low accuracy (wifi/cell,
  // not waiting for satellite lock). Non-blocking: on failure, map uses fallback.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let cancelled = false;
    (async () => {
      try {
        const Location = await import('expo-location');
        const status = await ensureForegroundLocationPermission();
        if (__DEV__) console.log('[DriverLocation] permission status:', status);
        if (status !== 'granted' || cancelled) return;

        // Fast path: last known position (cached by OS from recent GPS use)
        try {
          const last = await Location.getLastKnownPositionAsync({
            maxAge: 60 * 60 * 1000,   // up to 1h old
            requiredAccuracy: 500,    // ≤500m horizontal accuracy
          });
          if (last && !cancelled) {
            if (__DEV__) console.log('[DriverLocation] last known fix:', last.coords.latitude, last.coords.longitude);
            useLocationStore.getState().setLocation(
              last.coords.latitude,
              last.coords.longitude,
              last.coords.heading ?? null,
            );
          }
        } catch (e) {
          if (__DEV__) console.log('[DriverLocation] getLastKnownPositionAsync error:', String(e));
        }

        // Fresh fix: low accuracy is fast (wifi/cell, no satellite wait)
        if (cancelled) return;
        const freshFix = (mayShowUserSettingsDialog: boolean) =>
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low, mayShowUserSettingsDialog });
        // The dialog that turns the location on is a window of the system too:
        // under the opening, a phone with it off is asked once the opening left.
        const pos = openingCovers()
          ? await freshFix(false).catch(async () => {
              await openingGone();
              return freshFix(takeSettingsDialogTurn());
            })
          : await freshFix(takeSettingsDialogTurn());
        if (cancelled) return;
        if (__DEV__) console.log('[DriverLocation] current fix:', pos.coords.latitude, pos.coords.longitude);
        useLocationStore.getState().setLocation(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.heading ?? null,
        );
      } catch (err) {
        if (__DEV__) console.log('[DriverLocation] startup fix failed:', String(err));
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Dynamic offline maps: download the current grid cell on demand,
  // nationwide, under Mapbox's per-device tile budget.
  useDynamicOfflineMap();
  const router = useRouter();
  const navRef = useNavigationContainerRef();

  useEffect(() => {
    if (isLoading || !navRef.isReady()) return;

    const inAuthGroup = segments[0] === '(auth)';
    const inOnboarding = segments[0] === 'onboarding';

    // Not authenticated → login
    if (!isAuthenticated && !inAuthGroup) {
      router.replace('/(auth)/login');
      return;
    }

    // Wait until the driver profile fetch has completed before making
    // routing decisions. Without this guard, the router sees
    // driverProfile=null (not yet loaded) and wrongly redirects to onboarding
    // even for approved drivers who just logged in.
    if (isAuthenticated && !isProfileLoaded) return;

    // Authenticated but in auth group → redirect based on profile state
    if (isAuthenticated && inAuthGroup) {
      if (!driverProfile || driverProfile.status === 'pending_verification') {
        router.replace('/onboarding/personal-info');
      } else if (driverProfile.status === 'approved') {
        router.replace('/(tabs)');
      } else {
        router.replace('/onboarding/pending');
      }
      return;
    }

    // Authenticated, no profile or pending_verification → onboarding
    if (
      isAuthenticated &&
      (!driverProfile || driverProfile.status === 'pending_verification') &&
      !inOnboarding
    ) {
      router.replace('/onboarding/personal-info');
      return;
    }

    // Authenticated, profile not approved → pending
    // But allow completing an active trip first (e.g., if admin suspends mid-ride)
    if (
      isAuthenticated &&
      driverProfile &&
      driverProfile.status !== 'approved' &&
      driverProfile.status !== 'pending_verification' &&
      !inOnboarding &&
      !activeTrip
    ) {
      router.replace('/onboarding/pending');
    }
  }, [isAuthenticated, isLoading, isProfileLoaded, driverProfile, segments]);

  // If the initial profile fetch FAILED (network/timeout — common on flaky
  // Cuban connectivity) we must not fall back to the registration form. Instead
  // we stay on the loading spinner and retry in the background until it resolves.
  // On success the store sets isProfileLoaded → this effect tears down its timer.
  useEffect(() => {
    if (!profileLoadError || driverProfile || !authUserId) return;
    const id = setInterval(async () => {
      const result = await driverService.getProfileResilient(authUserId);
      // «No profile» says nothing of whose it was: an answer for the previous account is dropped here.
      if (result.ok && useDriverStore.getState().ownerId === authUserId) setProfile(result.profile);
    }, 4000);
    return () => clearInterval(id);
  }, [profileLoadError, driverProfile, authUserId, setProfile]);

  // Keep the spinner up while an authenticated driver's profile is still
  // resolving (or retrying after a failed fetch) — never render past it into a
  // blank screen or the onboarding form.
  if (isLoading || (isAuthenticated && !isProfileLoaded)) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: cubanDark.bg.paper }}>
        {accountUnread
          ? <AccountUnread onRetry={retryAccount} onSignOut={logout} forceDark />
          : <ActivityIndicator size="large" color={colors.brand.orange} />}
      </View>
    );
  }

  return (
    <ThemeProvider value={navigationTheme(resolvedScheme)}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="onboarding" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="trip" />
        <Stack.Screen name="chat" />
        {/* BUG-294: route name must match the actual registered route. The
            file is `notifications/index.tsx`, so the route registers as
            `notifications/index`. Declaring just `notifications` here was
            producing a console warning on every Stack reconcile:
            `[Layout children]: No route named "notifications" exists in
            nested children`. */}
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
  // True once the fonts loaded, or one failed, or they took too long: a font
  // never keeps the driver on the splash screen.
  const fontsLoaded = useAppFonts();

  // The native splash hides when the pin of the opening is drawn under it, so
  // the pin never blinks out. After 400 ms it hides anyway.
  const [openingDrawn, onPinLoad] = useOpeningDrawn(fontsLoaded, hideNativeSplash);

  // The opening gives way when its movement is over and the app knows which
  // screen comes first (the same check RootNavigator makes before its spinner),
  // and never later than 3 s (TG-457).
  const sessionResolved = useAuthStore((s) => !s.isLoading);
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const profileLoaded = useDriverStore((s) => s.isProfileLoaded);
  const [openingVisible, onOpeningMoved] = useOpeningVisible(openingDrawn, sessionResolved && (!signedIn || profileLoaded));

  if (!fontsLoaded) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ErrorBoundary onError={(error) => Sentry.captureException(error)}>
        <AppProviders>
          <RootNavigator />
          <Toast config={brandToastConfig} />
        </AppProviders>
      </ErrorBoundary>
      {/* Above everything: continues the native splash and opens onto the app. */}
      <OpeningSplash
        visible={openingVisible}
        playing={openingDrawn}
        onPinLoad={onPinLoad}
        onMoved={onOpeningMoved}
        tagline="Modo conductor · Cuba"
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
    </GestureHandlerRootView>
  );
}

export default Sentry.wrap(RootLayoutInner);
