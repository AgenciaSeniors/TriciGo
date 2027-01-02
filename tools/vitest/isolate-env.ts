// ============================================================
// Every test file starts from the empty environment CI has. The vitest configs
// run isolate-env.setup.ts, which calls clearAppEnv(); this module only exports.
//
// The code under test reads its configuration from process.env: the Supabase
// URL and key, the Mapbox token, demo mode (EXPO_PUBLIC_*, NEXT_PUBLIC_*, and
// SUPABASE_* on the server). CI sets none of them, and `pnpm test` goes through
// turbo, which drops variables a task does not declare. A developer who runs
// `npx vitest` in a package with an app's .env loaded in the shell got failures
// CI never sees: with a Supabase URL, fetchRoute asks the directions function
// first (geo.test.ts counts one more request), the reverse geocode leaves the
// fake backend (bookRide.screen.test.tsx), demo mode turns off the Cuba check
// (ride.test.ts), and an EXPO_PUBLIC_ key wins over the NEXT_PUBLIC_ one a test
// stubs (shared-client.test.ts).
//
// A test that needs a value sets it itself (vi.stubEnv, or process.env in a
// beforeEach). The screen-test setups clear first and then set their fakes.
// ============================================================

/** Server-side names the shared code also reads (packages/api/src/client.ts). */
const SERVER_KEYS = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];

/** True for a variable the apps read their configuration from. */
export function isAppEnvKey(key: string): boolean {
  return /^(EXPO|NEXT)_PUBLIC_/.test(key) || SERVER_KEYS.includes(key);
}

/** Removes every app configuration variable from `env` (process.env by default). */
export function clearAppEnv(env: Record<string, string | undefined> = process.env): void {
  for (const key of Object.keys(env)) {
    if (isAppEnvKey(key)) delete env[key];
  }
}

