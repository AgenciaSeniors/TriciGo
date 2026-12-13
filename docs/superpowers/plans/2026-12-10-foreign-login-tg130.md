# Sign in with a number from another country, and a cap on SMS to contacts abroad (TG-130)

Decisions of Eduardo, 2026-12-10: the login accepts numbers from other countries, with the cap that
already exists (20 codes a day abroad, all callers together); ride notices by SMS to trusted contacts
outside Cuba get a cap of 20 a day in total; SOS never counts and is never held back.

## The path of a number today (read in the code and in production)

1. **Screen.** Web `/login` and `/verify-phone`, rider `login` and `verify-phone`, driver `login` only
   take `isValidCubanPhone`. The country picker exists only in demo mode.
2. **`send-sms-otp`** takes any E.164. Its `normalizePhone` drops the "+" before deciding what is
   Cuban, so `+500 51234` (8 digits) was texted as the Cuban mobile `+53 5005 1234`.
3. **`verify-otp` and `link-phone`** look up the code by the exact E.164 and the account by its digits.
   Nothing to change.
4. **GoTrue** stores E.164 without "+". `handle_new_user` copies that to `users.phone`;
   `tg_users_normalize_phone` puts the "+" back only on Cuban numbers. The 7 accounts from abroad in
   production (all test accounts) have `users.phone` without "+": the driver's call button would dial
   `tel:1202…` from Cuba, and the panel search does not find `+1202…`.
5. **Guards and lookups** (`tg_users_protect_admin_fields`, `_user_id_by_verified_phone`, fleet links,
   `find_user_by_phone`, `find_recipient_for_recharge`) compare digits or both spellings. A number from
   abroad works in all of them, except one of exactly 8 digits starting with 5 or 6 (Falklands, Cook
   Islands, Tuvalu): the database reads it as a Cuban mobile. Those must never be confirmed.
6. **Driver registration.** `personal-info` already shows whatever number the account confirmed as fixed
   data (TG-72), and only takes a Cuban mobile when the driver types another one. It stays as it is.

## Changes

- **One rule for typed numbers:** `isValidContactPhone` / `normalizeContactPhone` (#1422), now also for
  the login. A Cuban mobile with or without +53 is Cuban; anything else needs "+" and its country code;
  the 8-digit numbers of point 5 are refused.
- **Screens:** where "+53" is fixed next to the field, it goes away when the text starts with "+", and a
  link under the field switches between the two. A pasted +53 goes back to the Cuban form.
- **`send-sms-otp`:** a number with "+" is never read as a local one, the 8-digit numbers of point 5 get
  400, and the 429 of the cap abroad carries `reason: 'foreign_daily_cap'`.
- **The cap used up:** every screen says that the day's codes for other countries are gone, when to try
  again, and that a Cuban mobile works. It does not mention accounts. Google and Apple are not offered as
  a way out: both end in `/verify-phone`, which needs the same SMS.
- **Migration 00743:** `handle_new_user` stores the "+", the rows without it get it, and
  `_sms_abroad_allowed` caps the ride SMS to numbers abroad: the two notices to contacts and, since
  Eduardo's decision of 2026-12-10 21:50, the status SMS too. Patched from the live bodies.

## What the caps cover

| Sender | Capped |
|---|---|
| `notify_trusted_contacts_on_accept`, `notify_trusted_contacts_on_complete` (SMS to a contact abroad) | yes, 20 a UTC day, all riders together (`trusted-contact-sms:abroad`) |
| `notify_ride_status_sms` (status SMS to the rider, and to the driver when the rider cancels), to a number abroad | yes, 20 a UTC day, all accounts together, a counter of its own (`ride-status-sms:abroad`) |
| `notify_trusted_contacts_on_sos`, `broadcast-emergency` | no, and they do not count |
| `notify_delivery_recipient_on_accept` (the code to receive a package) | no |

A message held back leaves `trusted_contact_sms` or `ride_status_sms` / `held_back` in `rpc_attempt_log`,
without the number. Each counter is one row for everybody: the check waits at most 500 ms for it and never raises, so it
cannot stop a ride.

## Order

1. Migration 00743 and `send-sms-otp`, in any order.
2. Merge (deploys the web), then the OTA of the two apps.

Out of order nothing breaks: without the migration a new account from abroad has its number without "+"
until the migration adds it; without the new `send-sms-otp` a used-up cap shows the generic wait.

## Checks

Unit tests of the rule, of `send-sms-otp` and of the API error; screen tests of the five screens; the
rehearsal in `supabase/tests/00743/`, red without the migration.
