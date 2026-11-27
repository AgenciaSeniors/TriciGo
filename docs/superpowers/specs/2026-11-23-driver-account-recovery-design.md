# Driver account recovery and duplicate-signup guard — design

Date: 2026-11-23. Status: approved in conversation, not implemented.

## Problem

A driver account is its phone number. `verify-otp` finds the account by phone
only (`supabase/functions/verify-otp/index.ts:189`) and silently creates a new
one for an unknown number (`:257`). The driver app then sees no driver profile
and opens the registration form (`apps/driver/app/_layout.tsx:254`). Measured
in prod on 2026-11-22/23:

- **New number or Google → empty second account.** 15 real emails are on two
  accounts at once: in every pair one is the phone driver account and the
  other a Google-only account created later. 3 carnets (`identity_number`) are
  on two driver profiles, and all six profiles are approved.
- **"Entrar con mi correo" sends nothing.** `send-login-email-link` only sends
  to a confirmed email (`users.email_verified_at`, `:123`) and answers
  "check your inbox" either way. 221 drivers have a real email, 30 confirmed.
  The three requests on 2026-11-21 were not followed by any `send-email` call.
- **Google does not recover phone accounts.** It links only when the account's
  login email (`auth.users.email`) is that Gmail. For phone accounts it is
  `phone_<n>@tricigo.app`; 134 drivers have a Gmail only in `users.email`.
- **SMS spent on a number that is already taken.** In onboarding a Google
  account must verify a phone through `send-sms-otp` + `link-phone`, which
  checks for a clash only after the code (`link-phone/index.ts:218`). Since
  2026-08-28: 28 `phone_taken`, 27 of them from 14 people whose number belonged
  to their own older account.
- **Confirming an email needs no session.** `confirm-email` confirms on a click
  from anywhere (`:20`). If the address was mistyped, its owner confirms it and
  can then enter the account by email link or Google.
- **Bad connectivity is not the cause today.** 1.8.0 keeps a failed profile
  load on a spinner (#801/#804/#1009). In 24 h of `edge_logs`, every
  authenticated `driver_profiles` read that came back empty belonged to an
  account with no profile. 125 of 133 drivers active in 14 days run 1.8.0; the
  other 8 do not report a version and must update.

## Decisions (owner, 2026-11-23)

1. Carnet already on another driver profile → block and guide.
2. Phone already on another account → block before any SMS and send the person
   to log in with that number.
3. Recovery with a new number: self-service with a code to the old account's
   confirmed email; otherwise WhatsApp support.
4. Support gets a panel button "Pasar a otro número" (admin and operator).
5. Drivers confirm their email with a code typed in the app, with their session.
6. Existing duplicates are left as they are.
7. Nothing goes to production until the owner tests it.

Added after the zone reviews (2026-11-26 and 2026-11-27):

8. Admins and operators can move any driver to another number, with or
   without a balance.
9. A draft (`pending_verification`) or a rejected profile holds no carnet:
   the check runs when a profile is submitted or a submitted profile's carnet
   changes. Otherwise anyone could park a stranger's carnet on a draft. This
   refines decision 1; §2 below describes the first version.
10. A move made by support freezes the account's gifts for 72 hours, and every
    move sends an SMS to the old number: support needs no money role, so a
    move must not hand an insider a wallet to drain.

The implementation as it stands is described in CLAUDE.md § "Conductores que
vuelven a registrarse" and in the plan's "Zone reviews and fixes".

## Design

### 1. Signup conflict check (database)

`public.check_driver_signup_conflicts(p_phone text, p_identity text) RETURNS jsonb`,
SECURITY DEFINER, `authenticated` only, 10 calls per hour per account
(`check_rate_limit('signup-conflicts:' || uid, 10, 3600)`).

- `phone_taken`: `_user_id_by_verified_phone(p_phone)` returns an active
  account other than the caller. The caller typed the number, so nothing else
  about that account is returned.
- `identity_taken`: another driver profile has the same carnet, compared as
  digits only and only when it has 11 digits. If several match, the approved
  one wins, then the most recent. For it the function returns
  `phone_suffix` (last 2 digits of its confirmed phone, or null),
  `email_masked` (`ab…@domain`, only when its email is mailable under the
  00635 rule) and `recoverable` (true when `email_masked` is set).
- Never reveals anything without a session; `rate_limited` when over the cap.

Same exposure as `find_user_by_phone` (gifts, 30/h), which already tells a
logged-in user whether a number has an account.

### 2. One carnet per driver profile (database)

`trg_driver_profiles_unique_identity`, BEFORE INSERT OR UPDATE OF
`identity_number` on `driver_profiles`. It acts only when the normalized carnet
has 11 digits and is new or changed (`IS DISTINCT FROM` the normalized old
value), so the existing duplicate pairs can keep saving their own value. It
takes `pg_advisory_xact_lock(hashtext('driver-identity:' || carnet))` and
raises `P0001`, DETAIL `identity_number_taken`, Spanish MESSAGE, when another
profile holds it. No admin bypass: no staff flow writes `identity_number`.
Name sorts after `trg_driver_profiles_protect_admin_fields`, so it sees the
final row. Applies to old app versions too: they fail at submit with the
generic error, which is accepted.

### 3. Email codes (database + Edge Functions)

Table `public.account_email_codes` (lock table: RLS without policies, GRANT
to `service_role` only), one row per requester and purpose: `purpose`
(`confirm_email` | `recover_account`), `target_user_id` (account the email
belongs to), `requester_id` (session user),
`email`, `code_hash` (HMAC-SHA256 with a server secret), `attempts`,
`expires_at` (10 min), `used_at`, `created_at`. A new code for the same
purpose and requester replaces the previous one. 5 wrong attempts burn it.
Sending is capped at 3 per hour and 10 per day per requester.

Edge Function `email-code` (session required):

- `send_confirm {email}`: same storage as `add-email-with-verification`
  (writes `users.email`, clears `email_verified_at`) and mails a 6-digit code
  instead of a link.
- `verify_confirm {code}`: the code must belong to the caller. Stamps
  `email_verified_at` and writes `auth.users.email` with `email_confirm`,
  the same steps `confirm-email` does after a link.
- `send_recovery {identity_number}`: resolves the profile as in §1 and mails a
  code to its mailable email. Responds with the masked email only.

The link flow stays for the passenger app and the web. Pending: move them to
codes, since the mistyped-email risk remains there.

### 4. Moving an account to a new number (Edge Function)

Edge Function `move-driver-phone`, two modes over one routine:

- `recover {identity_number, code}`: the caller is the new, empty account and
  the code proves the old account. If the caller holds a confirmed phone (it
  logged in with the new number), that number moves to the old account. If it
  has none (it came in with Google), no number moves: the person just gets
  into the old account and the empty one is deleted. Returns a one-time
  `token_hash` from `auth.admin.generateLink({ type: 'magiclink' })` for the
  old account; the app calls `auth.verifyOtp({ token_hash, type: 'email' })`
  and lands in the old account without another SMS.
- `staff {driver_user_id, new_phone, reason}`: caller is ops staff
  (admin, super_admin, operator). Support checked the carnet over WhatsApp.
  Never on a staff account or on the caller's own account. Logs to
  `admin_actions`.

The routine:

1. The old account must be active, have a driver profile and not be staff.
2. If another account holds the new number it must be **empty**: no ride rows
   as customer or driver, every wallet balance and held balance at 0, no
   ledger entries, no driver profile beyond `pending_verification`, not staff.
   Otherwise refuse with the reason (`target_not_empty`).
3. Delete the empty account through the existing deletion helpers
   (`prepare_account_deletion`, storage cleanup, `auth.admin.deleteUser`,
   which frees its number), then set the number on the old account with
   `phone_confirm: true` and mirror `users.phone`. If setting the phone fails,
   the number is simply free: logging in with it creates a new empty account
   and the move can be repeated.
4. The old account keeps everything: TriciCoin, rides, rating, documents and
   approval all hang off the account, not the number.

### 5. Driver app

- **Personal info** (`onboarding/personal-info.tsx`): on "Siguiente", after the
  local validation and before `linkPhone`, call §1. Phone taken → screen
  "Ese número ya tiene una cuenta" with a button that signs out and opens the
  login with the number filled in. Carnet taken → screen "Ya tienes una cuenta
  de conductor (número terminado en ••NN)" with "Recuperar mi cuenta" (only if
  `recoverable`) and "Escribir a soporte" (`SUPPORT_WHATSAPP_PHONE`). When the
  old account has no phone (`phone_suffix` null) the text says it was created
  with Google or email. `rate_limited` stops the form with "espera una hora".
  If the RPC is missing or fails, the form continues as today (the trigger and
  `link-phone` remain as backstops).
- **Recovery screen**: shows the masked email, sends the code (§3), takes it
  and calls §4 `recover`.
- **Email confirmation**: the home banner, Profile and Profile → Edit use
  `send_confirm` + a code input (EmailCodeSheet) instead of the link. The
  onboarding review no longer mails anything: a code expires in 10 minutes and
  the pending screen has nowhere to type it; the banner asks later.
- **Copy**: login subtitle says the same screen logs in or creates the
  account; "Entrar con mi correo" says it only works with an email confirmed
  in the profile and points to support otherwise.
- Ships by OTA to runtime 1.8.0 (JS only).

### 6. Admin panel (`apps/admin/src/app/drivers/[id]/page.tsx`)

- The typed carnet next to the carnet photo, and a required checkbox
  "El número coincide con la foto" before Approve (UI gate).
- A warning when another driver profile has the same carnet. Admins and
  operators already read every driver profile, and all 256 stored carnets
  are clean 11-digit strings (2026-11-23), so the panel queries
  `driver_profiles` by `identity_number` directly; no RPC (which would also
  have to join the operator self-check lists of 00668-00674).
- "Pasar a otro número": dialog with the new number and a reason, calls §4
  `staff`, shows `target_not_empty` and the other refusals in Spanish.

## Out of scope

- Merging the 15 existing duplicate pairs and the 3 carnet pairs.
- Reading the carnet number from the photo (OCR).
- Moving passengers and the web to email codes.

## Testing

- Migration: `supabase/tests/00706/run.sh` against local Postgres with the
  live bodies it depends on; RED without the migration, GREEN with it applied
  twice and from a CRLF copy, plus negative tests of its self-checks.
- Edge Functions: vitest handler tests in `packages/api` (pattern of
  `send-email/index.test.ts`), including the empty-account refusals and the
  rollback when setting the phone fails.
- Apps: unit tests for the pure helpers (masking, conflict handling),
  `pnpm check-types`, the package test suites.
- On-device test with the demo accounts once the owner allows the new,
  unused pieces (RPCs, table, Edge Functions) into prod. The carnet trigger
  goes last.
