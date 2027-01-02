// Screen tests — runs before every screen test of the Next.js apps (apps/web,
// apps/admin): see webScreenConfig in ./web.mjs.
import { afterEach, beforeEach, vi } from 'vitest';
import { i18n, initI18n } from '@tricigo/i18n';
import { cleanupScreens } from './dom';
import { clearNetworkAttempts, FAKE_SUPABASE_KEY, FAKE_SUPABASE_URL, installNoNetwork } from './noNetwork';
import { installWebLocks } from './webLocks';

// The web's demo build is off in production, as in the apps (src/config/demo.ts).
process.env.NEXT_PUBLIC_DEMO_MODE = 'false';

if (!i18n.isInitialized) initI18n('es');

// Code that reads the project URL from the env instead of using the client
// (reverse geocoding) talks to the fake backend too; see noNetwork.ts. Both
// prefixes: @tricigo/utils/geo reads NEXT_PUBLIC_ first in some places and
// EXPO_PUBLIC_ first in others. isolate-env.ts already cleared the shell's values.
process.env.NEXT_PUBLIC_SUPABASE_URL = FAKE_SUPABASE_URL;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = FAKE_SUPABASE_KEY;
process.env.EXPO_PUBLIC_SUPABASE_URL = FAKE_SUPABASE_URL;
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = FAKE_SUPABASE_KEY;
installNoNetwork();

beforeEach(async () => {
  clearNetworkAttempts();
  installWebLocks();
  await i18n.changeLanguage('es');
});

afterEach(async () => {
  await cleanupScreens();
  vi.clearAllMocks();
  vi.useRealTimers();
});
