# TG-13 item 12 — Rider Profile appearance persistence

## Plan

The profile selector, home toggle and system appearance synchronization already have coverage in `settings.screen.test.tsx`, `homeThemeToggle.screen.test.tsx` and `themeSync.screen.test.tsx`. This pass connects the Profile controls to the preference read by a fresh theme store. Work starts from `e98aee66`, after PR #1562.

1. Exercise the Profile radio group across light, dark and automatic choices. Check that the selected control, in-memory mode and saved preference agree. Recreate the store and check the chosen mode on a simulated reopen, including when it matches the phone's current appearance.
2. Cover selecting an already active option and recovering after an unreadable preference. Hold a startup read open separately to check whether an older value can undo a newer Profile choice. Distinguish simulated ordering from the timing of a native launch.
3. Demonstrate that the tests catch deliberate regressions in a disposable client copy. Validate the original with focused and full client tests, type checks, lint, translations and the PR gate.

Only tests and documentation are in scope. Profile imports account and notification code that leads to access, dispatch and money review areas. The proposed test and plan classify outside those areas. No account, network, production data, style, translation or app logic changes are required. No device round is claimed.
