# Screen tests for the apps and the panel

**Why.** #1287, #1288 and #1291 (the login-code SMS brake, 00705) were merged with a
`No tests because:` line: the repo had no way to render a React Native screen or a
panel page. The pure logic had tests (`asSmsPausedError`, `otpWait`,
`createOtpSendGate`); what the person sees did not. The Codex bot asked for screen
tests on all three PRs, and the threads were closed with Eduardo's OK as separate work.

**Goal.** A way to render whole screens in vitest, starting with the SMS brake:

1. Rider and driver login: the pause text, the wait after a 429, the button off until
   the wait ends, a new number turning it back on, a late 429 for the old number not
   blocking the new one.
2. The screens that verify a code or link a phone show their pause text: rider
   verify-otp and verify-phone, driver verify-otp, onboarding/personal-info and
   profile/edit, web login and verify-phone.
3. Panel: `sms_otp_paused` in platform-config is a true/false select over a jsonb
   boolean, and changing it saves a value the server reads as paused.

## Design

- **New workspace package `@tricigo/screen-test`** (`packages/screen-test`), test-only,
  in the apps' devDependencies. A folder outside the workspace could not resolve
  `@tricigo/*` (pnpm links them only inside each app).
- **React Native apps**: a second vitest project, `screens`
  (`src/**/*.test.tsx`, jsdom; screen tests are named `*.screen.test.tsx`), next to the existing
  `unit` project (`*.test.ts`).
  `react-native` resolves to react-native-web with `Platform.OS = 'android'` and
  `Alert.alert` as a spy; the native-only Expo modules resolve to small stand-ins in
  `src/stubs`. The screen, its hooks and stores, `@tricigo/ui`, `@tricigo/api`,
  `@tricigo/utils` and i18n (Spanish) run for real. `require('…png')` becomes
  `{ uri }` through a small Vite plugin.
- **Backend**: a real supabase-js client whose `fetch` answers like our Edge
  Functions (`fakeSupabase.ts`), injected with `setSupabaseClient`. The error a screen
  reacts to is built by the real `authService` from a 503 `reason: 'sms_paused'` or a
  429 with `Retry-After`, so a test breaks if the service stops recognizing the
  server's answer. Response bodies mirror `send-sms-otp/index.ts` and
  `_shared/rate-limiter.ts`.
- **Texts**: `tr(key)` returns the Spanish text and throws if the key is missing, so a
  test never passes against a raw key.
- **Web and panel**: a vitest config each (jsdom, React DOM, no RN shim), with
  `next/navigation`, `next/link` and the app's own providers mocked per test, and a
  `test` script so `pnpm test` (CI) runs them.
- **Panel save**: the test checks the upsert body sent to PostgREST and passes the
  value through the server's own flag parser (`configFlag`,
  `supabase/functions/_shared/fx-sync-outcome.ts`), so "saved" and "the Edge Function
  reads it as paused" are checked together.
- Tests live in `src/screens/__tests__/`, never in `app/`: expo-router turns every file
  there into a route.

## Done when

- Each test fails without the code it covers (checked by reverting or mutating it).
- `pnpm --filter @tricigo/client test`, `@tricigo/driver`, `@tricigo/web` and
  `@tricigo/admin` run them, and `pnpm test` in CI picks them up.
- `pnpm check-types` passes.
- PR with the template, review agents for the areas it touches, cross-review, and
  Eduardo's OK before merging.

## Not in scope

- Rendering native-only components (maps, camera). They get stubs when a tested
  screen imports them.
- Visual checks (layout, colors): react-native-web ignores nativewind classes here.
