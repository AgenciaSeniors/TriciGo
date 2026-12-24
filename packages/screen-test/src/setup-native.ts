// Screen tests — runs before every screen test of the React Native apps
// (see nativeScreenProject in ./config.mjs).
import { afterEach, beforeEach, vi } from 'vitest';
import { i18n, initI18n } from '@tricigo/i18n';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanupScreens } from './dom';
import { setSearchParams } from './stubs/expo-router';
import { clearSecureStore } from './stubs/expo-secure-store';
import { resetFakeLocation } from './stubs/expo-location';
import { resetAudioPlayers } from './stubs/expo-audio';
import { resetSafeAreaInsets } from './safeAreaInsets';
import { clearNetworkAttempts, FAKE_SUPABASE_KEY, FAKE_SUPABASE_URL, installNoNetwork } from './noNetwork';

// The store builds: the Cuban +53 number field, not the demo dial-code picker.
// Set before the test file imports a screen, because src/config/demo.ts reads it
// once when it loads. A developer's apps/driver/.env has it on.
process.env.EXPO_PUBLIC_DEMO_MODE = 'false';

// The apps start in Spanish (bootI18n), and a test reads what a Cuban user reads.
if (!i18n.isInitialized) initI18n('es');

// Code that reads the project URL from the env instead of using the client
// (reverse geocoding) talks to the fake backend too; see noNetwork.ts. Both
// prefixes: @tricigo/utils/geo reads NEXT_PUBLIC_ first in some places and
// EXPO_PUBLIC_ first in others. isolate-env.ts already cleared the shell's values.
process.env.EXPO_PUBLIC_SUPABASE_URL = FAKE_SUPABASE_URL;
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = FAKE_SUPABASE_KEY;
process.env.NEXT_PUBLIC_SUPABASE_URL = FAKE_SUPABASE_URL;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = FAKE_SUPABASE_KEY;
installNoNetwork();

beforeEach(async () => {
  clearNetworkAttempts();
  await i18n.changeLanguage('es');
  setSearchParams({});
  await AsyncStorage.clear();
  clearSecureStore();
  resetFakeLocation();
  resetAudioPlayers();
  resetSafeAreaInsets();
});

afterEach(async () => {
  await cleanupScreens();
  vi.clearAllMocks();
  vi.useRealTimers();
});
