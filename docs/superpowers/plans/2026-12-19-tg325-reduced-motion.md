# TG-325 · Isolate reduced motion on Android

Investigation against d18ddd4e. Pending independent plan review. No runtime changes.
The rider and driver symptoms may have different causes.

1. Verify the rider's successful navigation with the synthetic stack while a profile request is pending. Identify exactly which part of the production stack this omits.
2. Inspect the lockfile versions and run isolated controls for the active trip sheet's initial position with and without reduced motion. Avoid modifying either home screen.
3. Design the device experiment to distinguish navigation cancellation from a stale frame, and a missing sheet from one positioned outside its viewport. Preserve all auth and trip checks. Keep accessibility settings under user control.

## Rider · a reproducible JS race

The rider's code screen can stay visible after a successful synthetic sign-in.
We can trigger this by reversing the order of two profile reads without any
native transition. Whether Android's animation settings favor this order is open.

| First profile to finish | Result after both finish and 61 s on the fake clock |
| --- | --- |
| `useAuthInit` SIGNED_IN listener, `getUserById` | Stuck on Verify in 2/2 fresh processes |
| `verify-otp` handler, `getCurrentUser` | Tabs visible in 2/2 fresh processes |

Both variants submitted one code, reached authenticated state and issued one
`/(tabs)` intent. The listener can set the user while Verify still guards removal.
The initial root REPLACE yields tabs as the proposed state. Verify's
`usePreventRemove(loading)` intercepts it and dispatches the same action from
the child screen. Core 7.16.1 (`useNavigationCache`) adds the child's source
key. Routers 7.5.3 (`StackRouter`, REPLACE) looks for that key among the
targeted root's routes and returns null. Core's `useOnAction` treats this
targeted result as handled with unchanged state. The second profile supplies
the same guard dependencies, so the guard does not retry in this harness.

### Reproduce before changing the guard

- From `apps/client/src/screens/__tests__/verifyCode.screen.test.tsx`, reuse the
  local fake backend and valid-code fixture. Stub secure storage, device and
  balance side effects. Use the original Verify screen and `useAuthInit`.
- Adapt `otpNavigation.tsx` to two core StackRouters. The root contains
  `(auth)` and `(tabs)`. Start inside `(auth)` with login then verify-otp.
  Copy the redirect effect and store selectors from `app/_layout.tsx`,
  with stable auth segments and a ready ref. Map replace to
  `{ ...StackActions.replace('(tabs)'), target: rootState.key }` at the root.
  Record the requested path and whether the source belongs to that stack.
  Expo Router 55.0.12 builds a targeted action in `global-state/routing` and
  its `layouts/StackClient` delegates REPLACE to the base router.
- Hold each profile method with its own promise. Submit once, flush the
  deferred listener and wait for both reads. Resolve one with a complete
  synthetic profile. Flush and advance 16 ms, then resolve the other with
  the same profile. Flush and advance 61 s. Assert tabs, no OTP input and
  a single submission. Repeat in reverse order.
- In a separate pending-profile test, a root-targeted replacement failed at
  0, 16, 250 and 1000 ms. Controls passed after loading ended or with an
  untargeted action. The existing 14 Verify tests pass. Their flat stack
  cannot exercise this parent/child mismatch.

After access review, add the nested regression first. Evaluate forwarding an
authorized root replacement through the owning navigator while keeping back,
pop and pop-to-top blocked during verification. Keep phone/profile completion,
linking and public links intact. Check failed profile retry without a second
code. Never infer eligibility from a timer. The probe substitutes the Expo
adapter and native stack, so confirm actual action and focus on device.

## Driver · measure before changing motion policy

Active trip only. Leave driver home to TG-110. `DriverTripView` passes index 1
to `DraggableSheet`. Gorhom 5.2.8 defaults to dynamic sizing. In an isolated
probe of `tripSheetSnapPoints` and `useAnimatedDetents` with a 360 × 800
window, insets 24/16, container 620 and handle 24, an unmeasured content height
(-999) produced no detents in either mode. Measured heights 0, 160 and 480
produced index-1 positions 496, 436 and 384.4 respectively. Index 1 is
therefore not always the 38% snap.

Using the lockfile packages' Android `animate`, Reanimated 4.3.0 `withTiming`
and `valueSetter`, each measured target was reached once with a successful
completion. Reduced motion completed synchronously. Standard motion took
256 ms on 16 ms ticks. This numeric control stubs native bindings, shared
values and the frame scheduler. It omits mounting, actual measurement and
painting. All seven existing trip sheet utility tests passed.

## Device decision points

Reanimated 4.3.0 Android `NativeProxy.java#getIsReducedMotion` reads
`TRANSITION_ANIMATION_SCALE`. Its `useReducedMotion` snapshots the flag at
module load. Flipping the flag after import kept the initial result in both
directions. A live preference change and a cold start need separate runs.

1. On an isolated QA build, record binary and bundle revisions. Use approved
   synthetic fixtures. Start each row cold on Android 14 at 360 × 800, then a
   physical Android. Record actual window / transition / animator scales for
   1/1/1, 1/0/1, 1/1/0, 0/1/1, 0/0/0 and the accessibility switch itself.
   Repeat with a live toggle, then restart. Restore original settings. Compare
   iPhone Reduce Motion off/on separately.
2. For the rider, correlate read order, guard intent, action type and source membership,
   focused route and visible screen. A rejected child source points to the JS
   path above. Tabs focused with Verify still drawn calls for a native stack
   trace. No intent calls for checking profile readiness first. Record no
   tokens, numbers, codes or account details.
3. For the driver, check trip view mounted, measured heights, normalized targets,
   initial and final position, completion and visible footer at first layout
   and after 3 s. Separate missing measurements from a target reached but
   never drawn or lost on rerender. A delayed regression warrants comparing
   the known Reanimated registry issue in CLAUDE.md. Verify the primary
   action is reachable and the map remains usable without mutating a trip.

Require a red device reproduction and passing controls for each symptom.
Do not force animation, alter dispatch or change dependencies as a workaround.
Review access, dispatch, money and native scopes before implementation. A
native dependency change would need versioning and a new store build.
