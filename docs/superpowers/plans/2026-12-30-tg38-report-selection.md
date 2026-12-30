# TG-38 · Keep incident suggestions tied to the requested ride

## Plan review

The composer belongs to one Edge Function. Independent code review is
pending. No verdict for #2185 applies here. Use only synthetic inputs.

## Scope

Only decide which confirmation the driver sees. An explicit unknown or
malformed ride must lead to human support, even if a different ride appears
in the facts. Infer only from this turn's readings when a target is absent.
Preserve the latest-ride default for an explicit incident without hints.
Respect refusals in Spanish, English and Portuguese. A complaint combined
with the account boundary phrase should offer a person. A question about
the boundary alone stays informational. Keep emergency help and confirmation.

No new reads, API calls, actions, permissions, spend or activation. Test on
master and separately with #2185 (0637768ab). Resolve overlapping composer
changes only in an isolated copy. Review both versions before integration.

## Verification commands for the reviewer

```sh
(cd packages/api && ../../node_modules/.bin/vitest run --no-cache ../../supabase/functions/driver-assistant)
node --test scripts/qa/driver-assistant*.test.mjs
node scripts/check-ef-pinned-imports.mjs
node_modules/.bin/tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution bundler --allowImportingTsExtensions --skipLibCheck supabase/functions/driver-assistant/{engine,prompt,phrases,provider,facts}.ts
```

Test unresolved targets, conflicting hints, explicit refusals, affirmative
controls and emergency help. Keep the separate Qwen evaluation unchanged.

## Rehearsal and integration

The first 16 regression cases failed on 21da320ab and 13 failed on
0637768ab. A follow-up check also caught the implicit latest-ride fallback
when the only displayed ride reference was unknown. An emergency control
remained green. All 568 tests on the branch and 33 QA checks now pass.

The other PR edits the same composer. Do not apply both changes blindly.
On top of #2185 retain its answer selection, including the lost-item and
off-topic ticket handling. Replace the earlier trip lookup with the
explicit-first selection here and apply the refusal check alongside the
lost-item and other-account checks. Preserve the three languages and the
existing driver confirmation. The isolated combined version passed 587
tests and all 19 additional preflight cases from Jira 15485. The branch
alone passes 18 of those 19. Only #2185 supplies the lost-item phrase.

Review the combined diff and run the tests on its actual head before any
deployment of driver-assistant. No formal round or live model call ran here.
