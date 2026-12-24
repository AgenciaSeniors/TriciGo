# TG-438 · TG-103 · Rider connectivity notice

The rider's persistent status notice still uses yellow and green after the toast
update (#1493). On master 757db753 the Tailwind preset resolves the time to
#525252 at 70% over #EAB308 (2.57:1). The progress fill #16A34A on the
#CA8A04 track reaches 1.12:1. No queue producer is assumed. TG-334 covers
the replay policy separately.

1. Render the real banner offline without rows, then exercise a synthetic
   in-progress queue with an elapsed time and a retry in both themes. Measure
   rendered colors. NativeWind classes are unavailable in the screen harness,
   so assert opaque backgrounds and matching theme tokens as well as ratios.
2. Match the redesigned ArrivalBanner and BrandToast (#1493). Use a black
   surface, 4 px orange leading edge, white title and orange progress. Use
   the rider paper token behind the clock in each theme. Preserve all
   copy, icons, counts, safe-area space, disclosure and live-region semantics.
   A retry is a pending status, not an emergency.
3. From apps/client run `pnpm exec vitest run offlineBanner riderOfflineWallet`.
   Require 4.5:1 for captions and 3:1 for progress vs track. Check that a queue
   cleared during expansion closes the list, that reconnection hides the notice
   with no pending rows and that three locales still name the action and age.

Only rider presentation changes. AppProviders, useOnlineStatus, the API queue
and the driver app stay untouched. The screen tests cannot validate native
rendering. On a phone in each theme, disconnect with the app open at 360 dp,
check the status bar and notice, then reconnect and confirm dismissal. Use
a QA fixture for pending and in-progress rows.

The red screen test also exposed a missing accessible percentage on React
Native Web. Use the supported aria value props for the same min, max and now.
Native View maps those props to its accessibilityValue. Verify a half-full
bar with both width and accessible value at 50%.
