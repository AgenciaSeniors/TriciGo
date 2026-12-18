# TG-13 item 10 — Rider referral screen

## Scope and plan

Start at `apps/client/app/profile/referral.tsx` on the QA branch at `a4797791`, based on master `97b084b7`. Existing screen coverage checks the Cuba calendar day, a missing code and the deep-link notice. This pass concerns the in-app profile screen only.

1. Exercise the real screen and services against synthetic Supabase HTTP responses. Check the personal code, configurable bonus text, empty history and the status and amount for each invitation. Keep the rider's own history separate from the code they entered.
2. Exercise refusal codes P0001–P0004, correcting an invalid code and applying a code successfully. Confirm that the request sends just the normalized code and that the accepted state survives a refresh. Include the own-code refusal and a second tap while the first call is pending. A simulated refusal tests the UI response only. The server remains responsible for preventing self-referrals and repeat rewards.
3. Fail the initial load, restore connectivity and exercise manual retry. Probe automatic recovery, changing configuration and partial read failures separately. Keep reproducible defects outside the passing suite for review.
4. Introduce regressions only in a disposable copy. Verify the original with focused and full client tests, type checks, lint and translation checks.

The route and its referral and wallet services classify as money. The auth store classifies as access. The new test and plan do not trigger sensitive areas. Only these new files are in scope. No real code, clipboard, share action, payment, configuration change or live account is involved. Tests do not establish database effects or reward eligibility.
