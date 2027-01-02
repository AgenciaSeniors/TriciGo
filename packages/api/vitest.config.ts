import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  test: {
    globals: true,
    // Every test file starts from the empty environment CI has (tools/vitest/isolate-env.ts).
    setupFiles: [fileURLToPath(new URL('../../tools/vitest/isolate-env.setup.ts', import.meta.url))],
    include: [
      'src/**/*.test.ts',
      // Edge Function shared helpers. They had NO runner: every vitest project here
      // scopes include to its own src/, so supabase/functions/_shared/demo-otp.test.ts
      // sat unexecuted from the day it was written. These are plain TypeScript modules
      // with no Deno or remote imports, so they run here unmodified — and the backend
      // service layer is the closest thing they have to a home.
      // NOTE: an EF index.ts usually imports from https:// URLs and touches Deno.*,
      // which vitest cannot resolve. The handlers below are the exceptions.
      '../../supabase/functions/_shared/**/*.test.ts',
      // send-email's handler: its only remote import (supabase-js, inside
      // _shared/rate-limiter.ts) is replaced with vi.mock, and the test stubs Deno.
      '../../supabase/functions/send-email/*.test.ts',
      // add-email-with-verification's handler: same, plus its own esm.sh import of
      // supabase-js, which the test also replaces with vi.mock.
      '../../supabase/functions/add-email-with-verification/*.test.ts',
      // send-ride-receipt: the receipt button's relay (TG-3).
      '../../supabase/functions/send-ride-receipt/*.test.ts',
      // behavioral-emails, send-bulk-email and notify-document-rejection: same,
      // supabase-js replaced with vi.mock.
      '../../supabase/functions/behavioral-emails/*.test.ts',
      '../../supabase/functions/send-bulk-email/*.test.ts',
      // send-push's handler: role and category gate (00642). supabase-js and the rate limiter
      // replaced with vi.mock, Deno stubbed.
      '../../supabase/functions/send-push/*.test.ts',
      // send-campaign's handler (00649): supabase-js and fetch are mocked, Deno is stubbed.
      '../../supabase/functions/send-campaign/*.test.ts',
      // search-places-google's Google client (R3-04, R3-05): plain TypeScript, fetch is stubbed.
      '../../supabase/functions/search-places-google/_shared/*.test.ts',
      // send-team-digest and team-digest-unsubscribe (00656): supabase-js, fetch and the rate
      // limiter are mocked, Deno is stubbed.
      '../../supabase/functions/send-team-digest/*.test.ts',
      '../../supabase/functions/team-digest-unsubscribe/*.test.ts',
      '../../supabase/functions/marketing-unsubscribe/*.test.ts',
      '../../supabase/functions/notify-document-rejection/*.test.ts',
      // notify-business-movement: supabase-js replaced with vi.mock, Resend (fetch) stubbed.
      '../../supabase/functions/notify-business-movement/*.test.ts',
      // register-login-device: supabase-js replaced with vi.mock, the rate limiter too.
      '../../supabase/functions/register-login-device/*.test.ts',
      // process-netopia-webhook: supabase-js and jose (both esm.sh) replaced with vi.mock.
      '../../supabase/functions/process-netopia-webhook/*.test.ts',
      // check-netopia-payment (TG-133): real handler; supabase-js, the rate limiter and NETOPIA mocked.
      '../../supabase/functions/check-netopia-payment/*.test.ts',
      // quote-business-delivery (TG-445): real handler; supabase-js, the rate limiter and the routers mocked.
      '../../supabase/functions/quote-business-delivery/*.test.ts',
      // create-stripe-payment-intent: real handler, external clients mocked and Deno stubbed.
      '../../supabase/functions/create-stripe-payment-intent/*.test.ts',
      // create-stripe-recharge-intent: real handler, external clients mocked and Deno stubbed.
      '../../supabase/functions/create-stripe-recharge-intent/*.test.ts',
      // process-stripe-webhook: real handler, external clients mocked and Deno stubbed.
      '../../supabase/functions/process-stripe-webhook/*.test.ts',
      // create-netopia-payment-intent (TG-47): authenticated recharge limits, ownership and NETOPIA request.
      '../../supabase/functions/create-netopia-payment-intent/*.test.ts',
      // create-netopia-recharge-intent (TG-47): public diaspora recharge resolves recipients server-side.
      '../../supabase/functions/create-netopia-recharge-intent/*.test.ts',
      // resolve-recharge-recipient (TG-47): public phone lookup returns only a masked name.
      '../../supabase/functions/resolve-recharge-recipient/*.test.ts',
      // generate-recharge-receipt (TG-47): service-only receipt, proven email and idempotency; remote PDF mocked.
      '../../supabase/functions/generate-recharge-receipt/*.test.ts',
      // auto-admin (TG-4): driver approval by vehicle type; supabase-js mocked and Deno stubbed.
      '../../supabase/functions/auto-admin/*.test.ts',
      // mint-netopia-proxy-credential (TG-47): session, per-account limit and short-lived HMAC credential.
      '../../supabase/functions/mint-netopia-proxy-credential/*.test.ts',
      // proxy-health (TG-491): the payment tunnel tried from outside; the handler runs next to the one that
      // gives the apps their credential, so that both keep saying the same address and the same token.
      '../../supabase/functions/proxy-health/*.test.ts',
      // send-sms-otp, verify-otp and link-phone: daily OTP budgets per number.
      // supabase-js, the rate limiter and the D7 sender replaced with vi.mock.
      '../../supabase/functions/send-sms-otp/*.test.ts',
      '../../supabase/functions/verify-otp/*.test.ts',
      '../../supabase/functions/link-phone/*.test.ts',
      // sync-weather (TG-168): the points of Havana and the multipliers; supabase-js replaced with
      // vi.mock, OpenWeather and wttr.in (fetch) stubbed, Deno stubbed.
      '../../supabase/functions/sync-weather/*.test.ts',
      '../../supabase/functions/sync-weather-forecast/*.test.ts',
      '../../supabase/functions/track-competitor-prices/*.test.ts',
      // send-sms (00676): supabase-js and the D7 sender replaced with vi.mock, Deno stubbed.
      '../../supabase/functions/send-sms/*.test.ts',
      // send-bulk-sms (TG-37): supabase-js and the D7 sender replaced with vi.mock, Deno stubbed.
      '../../supabase/functions/send-bulk-sms/*.test.ts',
      // delete-account (00657) and admin-delete-pending-account: supabase-js replaced
      // with vi.mock (Storage kept in memory), Deno stubbed.
      '../../supabase/functions/delete-account/*.test.ts',
      '../../supabase/functions/admin-delete-pending-account/*.test.ts',
      // team-invitation-code (00664): supabase-js and the rate limiter replaced with vi.mock, Deno stubbed.
      '../../supabase/functions/team-invitation-code/*.test.ts',
      // storage-upload (TG-25): supabase-js replaced with vi.mock (tables and Storage), Deno stubbed.
      '../../supabase/functions/storage-upload/*.test.ts',
      // process-sms-dlr and check-sms-balance (TG-29, 00710): supabase-js and fetch replaced, Deno stubbed.
      '../../supabase/functions/process-sms-dlr/*.test.ts',
      '../../supabase/functions/check-sms-balance/*.test.ts',
      // check-digits-balance (TG-37, 00730): supabase-js and fetch replaced, Deno stubbed.
      '../../supabase/functions/check-digits-balance/*.test.ts',
      // process-digits-dlr (TG-152, 00869): supabase-js replaced, Deno stubbed.
      '../../supabase/functions/process-digits-dlr/*.test.ts',
      // confirm-email handler (TG-47): token redemption and exact-email verification stamp.
      '../../supabase/functions/confirm-email/*.test.ts',
      // request-password-reset handler (TG-47): proven email recovery and audit records.
      '../../supabase/functions/request-password-reset/*.test.ts',
      // send-login-email-link handler (TG-47, TG-3): proven address of the same sign-in account, server-owned redirects.
      '../../supabase/functions/send-login-email-link/*.test.ts',
      // set-password-after-otp handler (TG-47): confirmed-phone session and caller-only password writes.
      '../../supabase/functions/set-password-after-otp/*.test.ts',
      // upload-delivery-photo handler (TG-47): ride driver ownership and phase-specific Storage writes.
      '../../supabase/functions/upload-delivery-photo/*.test.ts',
      // broadcast-emergency handler: index.test.ts (TG-47) checks caller contacts and database-only
      // SOS context with supabase-js mocked; index.vehicle.test.ts (00713) runs the real supabase-js
      // over a stubbed fetch and checks that the plate is the vehicle the ride records.
      '../../supabase/functions/broadcast-emergency/*.test.ts',
      // generate-driver-contract handler (TG-47): ops authorization, idempotency and proven recipients.
      '../../supabase/functions/generate-driver-contract/*.test.ts',
      // driver-assistant (TG-38, 00801): facts, answer check, engine and provider are plain TypeScript;
      // the handler has supabase-js and the model's API (fetch) replaced, and Deno stubbed.
      '../../supabase/functions/driver-assistant/*.test.ts',
    ],
  },
});
