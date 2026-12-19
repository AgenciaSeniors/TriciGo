# TG-335 · Accessible hints for passenger settings switches

[Reservation 12853](https://edua56621636.atlassian.net/browse/TG-335?focusedCommentId=12853) · Baseline `29fcd6c8` · Access review required

## Goal

A passenger focusing a switch hears the explanation that a sighted passenger can read. Preserve the current accessible name, checked and disabled state. Include the notification warning only while permission is blocked. Leave language and payment rows, billing, consent writes, push registration, the shared components and the other TG-335 surfaces unchanged.

## Investigation

Mount the real settings screen with a synthetic user and simulated phone permissions. Capture the props reaching React Native Switch and Pressable, keeping the real children and handlers. Verify visible copy independently against the current locale resources. Compare the same observations with only the ProfileRow component from #1716 in a disposable copy. Check the neighboring language row and the foreground transition from denied to granted. Do not toggle account preferences or send notifications.

## Findings

In `apps/client/app/profile/settings.tsx`, the following ProfileRows render subtitles alongside their Switch controls. Each Switch has a translated name and a checked state, but receives no hint. The conditional notification row adds a fourth failure when a phone blocks notifications.

| Control | Lines | Expected explanation from common.profile |
| --- | --- | --- |
| Phone notifications | 342–348 | notif_phone_off only while blocked |
| Map detail | 396–398 | map_detail_desc |
| SMS alerts | 408–414 | notif_sms_desc |
| Email news | 436–444 | marketing_settings_subtitle only when the row is present |

A passenger focusing the control can miss the purpose of a setting or why notifications are unavailable. The button in `apps/client/src/components/profile/ProfileRow.tsx` is skipped for rows without an onPress callback. The Switch in the right slot is the accessible control. `packages/ui/src/Switch.tsx` already forwards a supplied hint.

## Reproduction and controls

Follow the fake backend and notification permission setup in `settings.screen.test.tsx`. Set marketing_opt_in to true on the synthetic user. Render SettingsScreen separately in Spanish, English and Portuguese. Deny permission before mounting. Read each visible explanation from the screen and compare it against the accessibilityHint on its named native Switch. Check its checked and disabled props against the rendered control. Then simulate granted permission and the app returning to the foreground.

| Fixture | Visible explanations | Matching switch hints | Neighboring language button hint | Correct recovery |
| --- | --- | --- | --- | --- |
| Baseline | 12/12 | 0/12 | 0/3 | 3/3 |
| Same copy with only ProfileRow from [#1716](https://github.com/AgenciaSeniors/TriciGo/pull/1716) at `b980a75eb7b1423612c31e6c2ff4b47ce341fba6` | 12/12 | 0/12 | 3/3 | 3/3 |

Each run reproduced twelve missing hints in three temporary tests. In both runs the warning disappeared and the notification switch turned back on after permission recovery. The comparison isolates the component and does not validate the full PR. The original component was restored and checked against Git. All 30 existing controls passed. Three additional controls on the baseline confirmed no email row when consent is unknown and no warning when permission is granted. The focused control run excluded the three already exercised failure cases. No notification registration or real service was used.

## Changes after approval

1. Extend the passenger settings suite with the four cases above and the missing-consent case. Check a denied → granted → denied transition, native checked and disabled state, and an ordinary notification category with no subtitle. Ensure a warning never carries over after recovery.
2. In the settings screen, resolve each explanation once. Pass it as the row subtitle and the corresponding switch hint. Keep the guarded marketing row and existing translation fallback. Leave handlers, permission reads and stored preferences untouched.
3. Run the updated tests, client types, lint and locale parity. With hints enabled, verify focus order, the announced state and a single explanation per switch on Android TalkBack and iOS VoiceOver. Check both themes. The synthetic observations cannot verify speech or whether nearby text is announced twice.

## Verification commands for the reviewer

From the repository root with dependencies installed:

```sh
sed -n '336,450p' apps/client/app/profile/settings.tsx
sed -n '72,105p' apps/client/src/components/profile/ProfileRow.tsx
rg -n 'accessibilityHint|accessibilityState' packages/ui/src/Switch.tsx
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 settings.screen untranslatedText)
```

## Plan review

Work ID `tg335-settings-switch-hints-plan`. The route imports auth, customer and notification services. The opposite-model runner is unavailable. No review round has run. The implementation and subsequent code review remain pending.
