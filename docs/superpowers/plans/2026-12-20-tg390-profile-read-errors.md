# TG-390 · Localized first-read failures in the two mobile profiles

## Goal and limits

A person opening a profile screen should get a short localized loading error,
a way to retry and a way back, even if the backend supplies a technical
message. Preserve the recent TG-329 navigation fix. This is a diagnosis and a
proposed plan for independent review. No production implementation, service
change, shared error mapping, translations or permissions are included.

## Pre-implementation experiment

1. Run the TG-329 navigation suites unchanged on the post-merge baseline.
2. In disposable copies, feed a synthetic first-read failure through the
   real Supabase client and real services. Use Recurring rides in the rider app
   and Trusted contacts in the driver app. Use Blocked users in both apps as
   positive controls. Check Spanish, English and Portuguese.
3. Require the response text to remain out of the visible error. Separately
   check title, Back, Retry and successful recovery after a healthy response.
   Keep device, production and authorization checks out of this experiment.

## Evidence and cause

At `221ec3a7` (including #1791 via `474dddc6`), the existing navigation
suites passed 12/12 in each app. They inject a rejected service call and
test Back and Retry, without asserting the failure description. A separate
HTTP probe at that baseline produced the following results.

| App and route under `app/profile/` | Synthetic failed read | ES / EN / PT |
| --- | --- | --- |
| Rider, `recurring-rides.tsx` | `recurring_rides` | raw text in all three |
| Driver, `trusted-contacts.tsx` | `trusted_contacts` | raw text in all three |
| Both apps, `blocked-users.tsx` | `rpc/get_blocked_users` | localized text in all six |

All 12 cases reached the failed screen with its title, Back and Retry,
then issued a new read and recovered. These are synthetic screen tests.
TG-329 comment 13242 records a separate Android emulator run. No iOS or
physical device was tested here.

- The top-level response has HTTP status 503. Both list methods
  (`packages/api/src/services/recurring-ride.service.ts` and
  `trusted-contact.service.ts`) throw the nested error. At the caller the
  observed code was `PGRST002` and the status was undefined.
- The read catches at `apps/client/app/profile/recurring-rides.tsx:60` and
  `apps/driver/app/profile/trusted-contacts.tsx:45` store the result of
  `getErrorMessage(err)`. Without a numeric status the branch at
  `packages/utils/src/errors.ts:77` does not apply. Line 111 returns the
  unrecognized message clipped to 200 characters. Passing a translator
  alone would still reach that fallback.
- Both Blocked users pages choose `common:errors.generic` on a read failure.
  The other pages pass a raw description that overrides the localized
  default of `packages/ui/src/ErrorState.tsx:34-37`.
  The existing `common:ui.error_state.description` says that information
  could not be loaded and suggests trying again in all three locales.

## Proposed correction, pending independent plan review

1. Begin with a fresh reservation check and the two reproduced paths.
   Promote the assertions below into permanent screen cases. Make the
   request-specific read catch select safe display state instead of storing
   arbitrary backend text. Render a known localized session, network or
   rate-limit message when reliably classified, otherwise let ErrorState
   use its existing default description. Resolve translations on render
   so changing the app language while failed updates the message. Keep an
   explicit failure flag even when no description override is supplied.
2. Keep the cause in diagnostics only. Log the operation and a safe error
   code through the app logger. Do not log response bodies, query details,
   account data or tokens. Avoid parsing the English message. Do not change
   the global formatter or the semantics of form validation, failed writes,
   navigation, logging infrastructure or API responses.
3. Inspect equivalent first-read catches with the same HTTP test before
   extending the change. The ticket also mentions rider Help, Referrals
   and Saved locations and driver Documents, Penalties and Reviews.
   TG-329 additionally lists rider Trusted contacts and driver Vehicles.
   A matching call site alone does not establish the same runtime failure.
   Distinguish initial loading from pagination and mutation errors.
4. Coordinate with owners before touching any shared route, especially
   TG-171 (rider contacts), TG-173 (documents), TG-191/193 (referrals),
   TG-255–257 (penalties), TG-327/336/358 (layout) and TG-328/331
   (support and lost items). Do not roll wallet or currency work from
   TG-102 into this change. Repeat the path and import check after refreshing
   the source snapshot from master and before implementation.

The imported paths include access, dispatch and money checks. This plan
touches documentation only. The opposite-model runner was unavailable.
The protected implementation needs a plan verdict first, followed by
area and code reviews on the actual diff. Do not ship based on these checks.

## Acceptance and risks

- All six raw-message cases must turn green. Keep both positive controls
  green, preserve title and Back, and replace the error on successful
  retry. Retry failure must remain retryable. A slow older failure may
  not overwrite a newer success. No empty-list success on a failed read.
- Repeat with a different code and arbitrary response, a real empty
  result, offline transport, recognized session expiry and throttling.
  Confirm the localized copy changes on a language switch. Neither the
  technical string nor its code may appear in accessible text.
- Verify Android and iOS using an isolated test build and test accounts.
  Confirm screen reader order and back navigation on a small display.
  Any regression should revert only the scoped display change.

## Verification commands for the reviewer

Use a fresh disposable copy of this baseline with dependencies installed.
Run from the repository root. This writes two untracked probe files only
in that copy. The generator reuses TG-329's fixtures, **without** invoking
its read replacements. Services are observed with call-through spies.
The six failures are expected on the baseline. Compare the assertion on
the visible message separately from the diagnostic status observation.

```sh
for app in client driver; do
  (cd apps/"$app" && ../../node_modules/.bin/vitest run --maxWorkers=1 profileErrorNavigation.screen)
done
python3 - <<'PY'
from pathlib import Path
for app, target in [
    ('client',  "[RecurringRidesScreen, 'rider:recurring.title', 'recurring_rides', () => vi.spyOn(recurringRideService, 'getRecurringRides')]"),
    ('driver',  "[TrustedContactsScreen, 'common:trusted_contacts.title', 'trusted_contacts', () => vi.spyOn(trustedContactService, 'getContacts')]"),
]:
    folder = Path('apps') / app / 'src/screens/__tests__'
    source = (folder / 'profileErrorNavigation.screen.test.tsx').read_text()
    prefix = source[:source.index('interface Route')]
    setup = source[source.index('let backend: FakeSupabase'):source.index('const back =')]
    probe = """
import { i18n } from '@tricigo/i18n';
const raw = 'Could not query the database for the schema cache';
for (const [Screen, title, endpoint, observe] of [
  TARGET,
  [BlockedUsersScreen, 'common:block.blocked_users', 'rpc/get_blocked_users',
   () => vi.spyOn(blockService, 'getBlockedUsers')],
] as const) {
  it.each(['es','en','pt'])(endpoint + ' %s', async lng => {
    await i18n.changeLanguage(lng);
    let failing = true, attempts = 0;
    backend.onPath('/rest/v1/' + endpoint, () => {
      attempts++;
      return failing
        ? json({code:'PGRST002', message:raw, hint:null, details:null}, {status:503})
        : json([]);
    });
    const observed = observe();
    const retry = () => queryAllButtons(String(i18n.t('common:retry')));
    const back = () => queryAllButtons(String(i18n.t('common:back')));
    await renderScreen(Screen);
    await waitFor(() => expect(retry()).toHaveLength(1), 18000);
    const message = screenText();
    expect(message).toContain(String(i18n.t(title)));
    expect(back()).toHaveLength(1);
    expect(attempts).toBeGreaterThan(0);
    const err = await observed.mock.results[0]!.value.catch((e: unknown) => e);
    console.log(endpoint, lng, err.code, typeof err.status);
    const old = attempts;
    failing = false;
    await press(retry()[0]!);
    await waitFor(() => {
      expect(attempts).toBeGreaterThan(old);
      expect(retry()).toHaveLength(0);
    });
    expect(screenText()).not.toContain(raw);
    expect(back()).toHaveLength(1);
    const key = endpoint.startsWith('rpc/')
      ? 'common:errors.generic' : 'common:ui.error_state.description';
    expect(message).not.toContain(raw);
    expect(message).not.toContain('PGRST002');
    expect(message).toContain(String(i18n.t(key)));
  }, 25000);
}
"""
    with (folder / 'tg390Probe.screen.test.tsx').open('x') as f:
        f.write(prefix + setup + probe.replace('TARGET', target))
PY
for app in client driver; do
  (cd apps/"$app" && ../../node_modules/.bin/vitest run --maxWorkers=1 tg390Probe.screen)
done
```
