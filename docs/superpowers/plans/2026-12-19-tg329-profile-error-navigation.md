# TG-329 | Keep navigation on initial profile load errors

Plan pending independent review. Baseline `d18ddd4e`. Scope limited to the eleven
profile routes in [TG-329](https://edua56621636.atlassian.net/browse/TG-329).

1. Mount each route with a signed-in synthetic user and reject its initial read.
   Check that the normal title and back affordance remain next to the retry action.
   Restore the read on retry as a positive control.
2. Record the actual failure boundaries, header variants and overlapping work.
   Request independent review before implementing any behavior change.
3. After approval, add regression coverage and keep each route's normal screen and
   header around the error body. Preserve data, retry and navigation handlers.
4. Check both themes on Android and iOS, including safe areas and back navigation.

## Reproduction on master

All eleven routes return a bare `ErrorState` before rendering `Screen`. This
removes the header, themed surface, safe area and status bar configuration
together. The shared error component styles text according to the theme but
does not paint the parent screen.

The table records the first render after a synthetic read failure. Paths are
relative to `apps/{app}/app/profile/` and end in `.tsx`. The Calls column counts the
targeted method before pressing Retry. The header column identifies the
component and localized key observed on the recovery path. The last column
lists the review areas detected for the route.

| App | Route and guard line | Reject this method | Calls | Header and key | Areas |
| --- | --- | --- | ---: | --- | --- |
| client | blocked-users:100 | blockService.getBlockedUsers | 1 | ScreenHeader · common:block.blocked_users | access |
| client | help:233 | supportService.getUserTickets | 1 | ScreenHeader · common:profile.help_title | access, dispatch |
| client | recurring-rides:138 | recurringRideService.getRecurringRides | 1 | ScreenHeader · rider:recurring.title | dispatch |
| client | referral:169 | referralService.getOrCreateReferralCode | 2 | ScreenHeader · common:profile.referral_title | money |
| client | saved-locations:213 | customerService.ensureProfile | 1 | ScreenHeader · common:profile.saved_locations_title | access |
| client | trusted-contacts:100 | trustedContactService.getContacts | 2 | ScreenHeader · common:trusted_contacts.title | access |
| driver | blocked-users:79 | blockService.getBlockedUsers | 1 | ScreenHeader · common:block.blocked_users | access |
| driver | documents:271 | driverService.getDocumentVerificationStatus | 2 | ProfileScreenHeader · driver:profile.documents | access, dispatch, money |
| driver | penalties:87 | driverService.getCancellationPenalties | 2 | ScreenHeader · driver:penalties.title | access, dispatch, money |
| driver | trusted-contacts:94 | trustedContactService.getContacts | 1 | ProfileScreenHeader · common:trusted_contacts.title | access |
| driver | vehicles:116 | driverService.getVehicles | 1 | ProfileScreenHeader · driver:vehicles.title | access, dispatch, money |

### Repeat the screen experiment

Use each app's Vitest screens project and the real route in jsdom with Spanish
translations. Sign in through `installFakeSupabase`, set the synthetic user in
`useAuthStore`, and supply an approved offline driver profile in `useDriverStore`
for driver tests. Keep the network offline. Stub document pickers, compression
and recurring ride sheets. Return an empty list for selfie checks and referral
history, false for prior referral and null for bonus configuration.

1. Spy on the method in the table before `renderScreen`. Reject every call
   until Retry. In a separate run reject only the first call and allow
   subsequent calls to resolve. Let the initial effects settle.
2. Count title presence using `screenText().includes(tr(key, { ns }))` and
   count buttons using `queryAllButtons` for the translated Back and Retry
   labels. Record the three values in that order.
3. Allow success and press `Reintentar`. Return an empty list, a profile with
   empty saved locations or a synthetic referral code as appropriate. Wait
   for another read, then measure again.

On `d18ddd4e`, both runs produced **[0, 0, 1] instead of [1, 1, 1] on all 11 routes**.
All 22 retries restored **[1, 1, 0]** with one additional read each. Four
routes call the method both on mount and on focus in this harness. Even a
single rejection left the error visible despite a successful second read.
Treat concurrent read ordering as a separate concern. Keep the persistent
failure case for regression coverage so that a later change in request
timing cannot hide the navigation regression. The persistent failure and
recovery repeated on all eleven routes on `a42a5461`.

## Proposed correction after independent review

- Keep a single screen and header per visible state. Render the existing
  retryable error as the body. Reuse the current title, back callback, theme,
  safe area edges, scroll behavior and padding. Avoid a global change to
  `ErrorState`, which also serves embedded errors.
- Keep the rider's `cuban` surface where used, including the default edges
  on saved locations. Respect recurring rides' feature flag, preserve both
  header variants and hide the create action during errors.
- Preserve the driver's explicit background, status bar style and inner
  paper surface. Leave the bottom insets on documents and vehicles intact.
- Keep the rider blocked-list guard `error && !confirmed` and the driver
  vehicle guard `error && !vehicles`. Check a failed refresh after a
  successful fetch still shows confirmed data. Preserve retry handlers and
  all service calls. Do not expose mutations while the initial read fails.
- Recheck reservations and rebase the plan on the headers that land from
  #1609, #1615, #1652 and #1712 before editing any overlapping routes.
  Coordinate separately with TG-336. Review access, dispatch and money
  checklists for routes and imports, including ride and wallet services.
  The cross-review runner was unavailable. Approval remains pending.

## Acceptance checks

For each app, exercise a persistent initial failure and a successful retry
in separate fixtures from the Back test. Assert the translated title appears
once and pressing Back pops one route without triggering another read.
Require the same result in both themes. Repeat with English and Portuguese
labels. Check disabled recurring rides and retained lists separately.

On Android and iPhone, enter from Profile with synthetic data. Verify title,
Back, description, Retry and system clock remain legible in light and dark
mode, including after a live theme change. Check large text, scroll reach,
safe areas and physical taps on Back and Retry. Record OS and build with
each result. Native contrast and device navigation remain unverified.
