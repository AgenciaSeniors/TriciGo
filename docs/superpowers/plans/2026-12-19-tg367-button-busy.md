# TG-367 | Reset the busy state on a retained button

A retry can leave the same Android accessibility node on screen after
a request fails. Omitting the busy key on that render can leave the
previous busy announcement in place.

1. Exercise the shared Button in loading and idle states with the same
   label. Check both an enabled retry and a form that stays disabled.
   Require an explicit boolean at the native Pressable boundary.
2. Set busy from loading on every render. Preserve the disabled state,
   label, hints, spinner, palette and existing caller overrides.
3. Run the client Button tests, driver notification and review tests,
   type checks, lint and locale parity. Check both orders with the
   orange palette branch and its synchronization branch. Exercise
   the combined palette and accessibility tests in a disposable copy.

Only the presentation component imports React, React Native, NativeWind
and theme values. The reported driver screens call protected services.
The retry, upload, validation and service paths stay untouched.

## Device verification

On Android with TalkBack and on iOS with VoiceOver, retry a failed
driver review read and cause another failure. Check the focused button
during the request and after the failure. Retry again. On the vehicle
form repeat with a failed photo upload. Check a rider action that keeps
the button mounted too. Verify that the title is unchanged, busy ends,
and an independent disabled reason is still announced if applicable.

## Evidence

In React Native's Android BaseViewManager, the accessibility state
setter looks for the busy key to refresh the description. The builder
only adds the busy text for a true value. Explicit false matters.
Both new checks failed on 82b4c71f because the key was absent. The
client button suites now pass 27 cases. All 155 related driver cases
passed with the inbox test additions of #1616. The two shared files
combined cleanly in both orders with f8ca48c0 and 23e2953b separately.
All 24 button cases passed in each temporary combination. These tests
check props and screen behavior. Native announcements remain unverified.
