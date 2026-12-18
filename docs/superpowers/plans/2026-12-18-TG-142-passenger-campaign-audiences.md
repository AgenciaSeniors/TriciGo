# TG-142 | Keep driver applicants out of passenger campaigns

**Plan only · 2026-12-18 · [TG-142](https://edua56621636.atlassian.net/browse/TG-142) · High priority bug · N13**

**Goal.** Give marketing one reliable answer to “Who will this passenger campaign reach?” across the segment list, CSV, confirmation and recipient lookup. The first change should prevent a passenger message from going to someone who signed up to drive. An incorrect send cannot be recalled.

**Evidence boundary.** I read the whole issue and its comments page (0 comments before this report), `AGENTS.md`, `CLAUDE.md` and the source at `d543f827d92219e37ce5c85e93312f172d25b5fd` on `origin/master`. Repository source line numbers below refer to that revision. For the review corrections, I also read the TG-143 plan through the local Git ref `origin/claude/tg143-test-accounts-plan-j4kh4m` at `7dea616c0b711691591e1d46acefe1c00aa0304a`; its citations refer to that ref. 00777 is planned there, not an implemented migration in this checkout. The separate N13 report was unavailable in the checkout. The audience sizes, empty Havana result, seven private codes and dates of RUSITA10 are audit observations. I did not query live data, send messages, apply migrations or run a deployment. All examples below use synthetic data.

## Findings and proposed order

This plan covers **A** in detail. B through F need separate product decisions. They can be grouped for delivery when their approvals and rollback paths coincide. Until B is resolved, advise admins to leave quests off. Until C and D are resolved, avoid attaching codes or relying on province targeting. This document changes none of those controls.

| Part | Outcome | Why this order |
| --- | --- | --- |
| A. Passenger eligibility | Exclude driver profiles from all eight passenger predicates in the shared database function. | One change covers immediate sends, queued sends that have yet to resolve recipients and exports. |
| B. Quest promises | Block creation and reactivation until payment exists. Preserve history and the ability to deactivate. | A promise of 100 CUP can reach drivers without a corresponding payment path in the repository. |
| C. Promotions and codes | Make the picker, actual delivery and both status columns agree on public availability, value and time. | An old tab or scheduled email can outlive the selection. |
| D. Province | Give both screens the same 16 provinces and a defined source for membership. | The current UUID describes a city. The choice of a province signal changes who gets contacted. |
| E. Referrals | Show elapsed days, qualifying travel, reciprocal links and the actual proposed award before confirmation. | Amounts and eligibility come from the payment rules. |
| F. Announcements and content | Constrain button destinations, clarify the FAQ source and warn before a terms edit. | These decisions concern navigation and editorial ownership. |

## A. Root cause and consumers

Paths starting with a migration filename are under `supabase/migrations/`. The panel pages below are under `apps/admin/src/app/`.

1. **A customer can already be a driver applicant.** `00001_initial_schema.sql:15-16,36-44,62-65` defaults the user to `customer` and keys the separate profile by unique `user_id`. `packages/api/src/services/driver.service.ts:373-388,584-595` inserts `pending_verification` and later submits `under_review`. The trigger in `00227_orphan_drivers_full_fix.sql:143-148` promotes the role on approval (`00229_protect_admin_roles_from_driver_promotion.sql:26-41`). Subsequent changes protect staff roles (`00642_marketing_role_permissions.sql:390-395`, `00668_operator_role_base.sql:335-337`). Launch Pulse already identifies driver signups by profile existence in `00621_launch_pulse_and_driver_outreach.sql:124-130,169-172`.
2. **The selector mistakes that account for a passenger.** In `00707_campaign_segments_never_rode_missed_lapsed.sql:59-136`, an active, non-test customer with a pending profile and zero requests passes lines 109-112. A second such account with no profile passes too. The current `never_rode` set is both IDs. No customer branch excludes a matching profile. At lines 80-84 even the role check is missing for `power_users`. The five older branches also lack the newer test-account exclusion. The driver branch at 86-89 has its own ride counter.
3. **The mistake reaches every consumer.** The following paths all terminate at `public._campaign_segment_user_ids(text,text,uuid)`. Changing a page alone would leave previously scheduled deliveries exposed.

| Consumer | Evidence and contract to preserve |
| --- | --- |
| Segment cards, rows, export | `segments/page.tsx:30-44,120-154,183-207,219-249` → `packages/api/src/services/campaign.service.ts:156-161,184-211` → 00707:167-194,200-265. Six JSON counts, city total from rows, 20 per page, 1000 per export request, deduplication by ID, proven email only. The campaign form also offers `all`. |
| Confirmation | `campaigns/page.tsx:61-65,285-310,699-739` → `campaign.service.ts:168-182` → `00735_campaign_audience_count.sql:15-45`. The count is a preview. Missing RPC (`PGRST202`) falls back to one passenger row and its total. An authorization failure must propagate. |
| Immediate and scheduled sends | `campaign.service.ts:103-129` saves the audience, segment and optional city. `00649_scheduled_campaigns.sql:185-213` claims due rows once. `supabase/functions/send-campaign/index.ts:170-217` calls `campaign_recipient_ids` (00707:139-163) and supplies the resulting IDs to both channels. `supabase/functions/send-bulk-email/index.ts:94-109` further requires consent and a proven address. Actual delivery can therefore reach fewer people than the preview. |
| Existing safeguards | `packages/utils/src/adminPanelAccess.ts:15-32,56-82,134-149` controls routes. `apps/admin/src/components/ui/AudienceConfirmModal.tsx:75-90,115` distinguishes zero, unknown and loading. `apps/admin/src/screens/__tests__/massSends.screen.test.tsx:396-411,450-475` and `packages/api/src/services/__tests__/campaign.test.ts:96-159` cover confirmation, fallback and paging with mocked responses. They cannot catch the SQL predicate error. |

**Scope boundary: other group sends.** A does not cover the «Pasajeros» group in `/notifications`: `notifications/page.tsx:164-166,448-450` calls `sendAdminPush` and `countAdminPush`, whose shared `adminPushUserIds` selects `user_devices` by `users.role = 'customer'`, without excluding driver profiles (`packages/api/src/services/notification.service.ts:36-60,985-986,1050-1052`). A also does not cover `NotifyAllModal` for blog, promotions and announcements (`apps/admin/src/components/ui/NotifyAllModal.tsx:16-27`): its count and delivery resolve `get_active_push_user_ids`, not the campaign helper (`notification.service.ts:29-33,951-981`). Recommendation: treat any alignment of these populations as separate work, with Eduardo deciding whether to adopt A1 there. Until then, these paths can still reach applicants; A fixes campaign audiences only.

## Interaction with TG-143

TG-143 (PR #1549), plan `docs/superpowers/plans/2026-12-18-tg143-test-accounts.md` on `claude/tg143-test-accounts-plan-j4kh4m`, also changes `_campaign_segment_user_ids` in migration **00777**: R12 at line 66, the guarantees at 97-107 (decision E8), M2 at 123-130 and the assertion at 159-160 exclude test accounts from both campaign audiences while preserving ride computations. TG-142 A2 overlaps that change. Implement **A on top of 00777**, using the next free migration number (**00779 today, per the orchestration allocation; recheck collisions at implementation**). Read and preserve the live body left by 00777, not the 00707 body or its old hash. Rehearse with 00777 already applied; compare TG-142 against that baseline so TG-143's test-account exclusions in both audiences survive. Replacing the function from 00707 would overwrite TG-143.

Reduce A2 to what 00777 does not cover: exclude the reserved system accounts listed in `supabase/migrations/00674_missed_ride_apology_coupon.sql:175-176` if 00777 does not already exclude them. The current TG-143 R12 specifies `is_test` filters, not those reserved IDs; verify the final 00777 body before deciding that any A2 work remains. A1's customer-role and driver-profile eligibility filter remains TG-142's change. If 00777 is not ready, wait and reconcile the two plans before writing A's migration.

## A. Acceptance contract

The following expected results assume Eduardo accepts recommendations A1 and A2 below. Run each case in its own transaction with UTC time zone and a stable database clock T. Reset the fixture between cases. Give each label a unique synthetic UUID. Compare ID sets and cardinalities on the same snapshot. Use an isolated fixture with no other eligible users.

| Label | Customer with no driver profile, active and non-test | City |
| --- | --- | --- |
| P | Created exactly 7 days ago, 0 requests | La Habana |
| Q | Created 100 days ago, 10 requests exactly 30 days ago, each canceled after 10 seconds | La Habana |
| M | Created 100 days ago, 1 passenger request 3 days ago, canceled after exactly 60 seconds with no driver, no later ride | Santiago de Cuba |
| L | Created 100 days ago, 11 requests, latest at T minus 30 days and 1 second, all completed except the latest, which is disputed | NULL |

Set `support_alert_after_s` to 60. Duplicate each of P, Q, M and L once per profile status (`pending_verification`, `under_review`, `rejected`, `suspended`, `approved`), keeping role `customer` to exercise stale roles. Add independent copies of P that are blocked, test, or reserved system accounts, and a staff account with L's rides. Every one of those extra accounts contributes **0** to every passenger result. For the two-account reproduction above the corrected count is **1**.

| Segment | Exact IDs | Count | Boundary to assert independently |
| --- | --- | ---: | --- |
| `all` | P, Q, M, L | 4 | Removing every eligible customer yields an empty UUID array and count 0. |
| `new_users` | P | 1 | At 7 days and 1 second P drops out. |
| `power_users` | L | 1 | 10 requests fail, 11 pass. Preserve all request statuses. |
| `inactive` | P, L | 2 | Q's request exactly 30 days ago counts as recent. |
| `never_rode` | P | 1 | One canceled request removes P. |
| `missed_ride` | M | 1 | At 59 seconds M drops out. Keep the existing eligibility rules in `00674_missed_ride_apology_coupon.sql:147-180`. |
| `lapsed` | L | 1 | A disputed ride alone also qualifies if older than 30 days. Any request exactly 30 days ago disqualifies. |
| `by_city` | P, Q for La Habana | 2 | Santiago de Cuba gives M only, a NULL parameter gives 0. This protects legacy city behavior until D. |

- For each row, assert the service recipient IDs equal the union of panel pages, every nonempty row has the expected `total_count`, and the confirmation count matches. Assert the six applicable card counts separately. With 1001 eligible P-like accounts plus 1 applicant, require export pages of 1000 and 1, 1001 unique IDs and zero applicant rows. An unproven email stays NULL.
- Schedule `never_rode` with P eligible, then give P a pending profile before resolving IDs. Preview goes from 1 to 0, recipient lookup returns an empty array and a mocked send makes 0 channel calls. A missing campaign also returns an empty array. No reprocessing of sent rows.
- Compare all eight driver results before and after TG-142 on the same post-00777 fixture. With one active non-test driver, `total_rides_completed = 11`, account age 100 days and no other drivers or qualifying driver counters, driver `all` and `power_users` each return that one ID. Driver `never_rode`, `missed_ride` and `lapsed` each return 0. The customer-role profile copies with no qualifying driver counters must appear in neither audience. Also preserve the existing driver `power_users` counter exception described under A1 below.
- For each of the three panel RPCs, allow `admin`, `super_admin` and `marketing`. Expect SQLSTATE `42501` with detail `segments_forbidden` for `operator`, `customer` and `driver`. Deny `anon` execution. Invalid segment or audience on the count RPC yields `22023` and `segment_unknown`. Keep the helper owner-only and the recipient RPC callable only by the service role among API roles.

## A. Files and implementation sequence for a later change

1. **Verify the baseline before writing SQL.** Under separate authorization, obtain the live function definitions with `pg_get_functiondef` before any `CREATE OR REPLACE`, following `CLAUDE.md:1757-1760` (live-body transcription), `1931-1948` (complete definition and unchanged signature) and `4308` (prove fidelity with `md5(prosrc)` and `length(prosrc)`). Read the grants too. Use the body left by 00777 and preserve its exclusions; compare wrapper contracts against 00707:302-323 and 00735:15-45. The historical 00707 helper hash, `40a0f3820dcfe1d42edcf151cdc1bf44` without CR characters, is not the accepted pre-TG-142 baseline. Stop on drift and reconcile the actual definition. A local hash alone cannot authorize a replacement.
2. **Prove the bug first.** Add `supabase/tests/00XXX/run.sh`, `scaffold.sql` and `tests.sql` from `supabase/tests/_template/` per `supabase/tests/README.md:1-52`. Model the relevant objects and role helpers from the verified post-00777 baseline. Use `supabase/tests/00735/run.sh:33-73` for dependency order and parity ideas. The old `supabase/tests/00649/scaffold.sql:81-86` lacks profile status. Include it in the new fixture. Record the matrix failures in `rehearsal._t_fail`. Require a failing applicant assertion before TG-142, including a case where the wrong ID could hide behind a correct count; keep assertions that test accounts remain excluded after both migrations.
3. **Change one database function.** Add `supabase/migrations/00XXX_passenger_campaign_audiences.sql` after 00777. Keep all existing segment computations and TG-143's test-account exclusions in both audiences. Immediately before returning, intersect the candidate UUID array **only for the customer audience** with active customer accounts that have no matching `driver_profiles.user_id`. Under the reduced A2, add only the reserved-ID exclusions from 00674:175-176 that the final 00777 does not cover. Filter before pagination and counting. Keep candidate order via ordinality, preserve uniqueness and return an empty `uuid[]` for no matches. Compare query plans for `all` and `power_users` with 1001 and 10000 synthetic candidates. Use the existing user key and unique profile user key. Avoid one query per recipient.
4. **Preserve the database contract.** Accept only the verified post-00777 or new TG-142 normalized body hash for repeat application; reject a 00707 baseline. Assert the resulting hash, signature, owner, `STABLE`, `SECURITY DEFINER`, empty `search_path`, qualified references and effective privileges. Revoke helper execution from PUBLIC, `anon`, `authenticated` and `service_role`. The existing checked wrappers remain the entry points. No new tables, columns, views, roles, RLS exceptions, data rewrite, campaign status change or edits to previous migrations. Resolve `00XXX` to the next free number at implementation preflight (currently 00779), after checking 00777 and other allocated migrations.
5. **Verify consumers and record the rule.** Reuse the API and panel tests above and `supabase/functions/send-campaign/index.test.ts:276-282,411-426,497-502` for mocked delivery, including zero outgoing calls for an empty segment. Record the approved population and rollout state in `CLAUDE.md` beside lines 3524-3544 during implementation. The existing panel, campaign service and sender need no runtime edits for A. The first delivery has no dependency on a new client release.

## A. Risks and release checks

| Risk | Control and observable result |
| --- | --- |
| Money | This read changes eligibility only. A campaign must create 0 wallet credits and 0 ledger entries. Keep coupon grants, redemption, referral payments, quest progress and pricing out of this change. |
| Access and privacy | Never fetch driver records into the browser to subtract applicants. Keep the role tests above, the CSV's proven-address rule and the separate consent filter. No new personal fields. Old exported CSVs cannot be recalled. Regenerate them before use. |
| Dispatch and delivery | Ride assignment, offer timing, driver availability and the operational missed-ride list stay unchanged. Preserve the atomic campaign claim and existing channel preferences. A sender that already loaded IDs retains that list. Check pending sends before cutover, avoid in-flight sends and never retry a partially sent campaign automatically. |
| Copy | No new user copy in A. Preserve the current confirmation, unknown-count warning and scheduling behavior. A known 0 disables immediate send and allows scheduling. Never present an error as 0. If a later explanation is needed, use «Si eliges Pasajeros, se excluye a quienes tienen un perfil de conductor.» Use neutral Cuban Spanish with tú and no dashes, through i18n with matching en and pt keys. |
| Compatibility and recovery | Until the migration is present, the old audience remains in effect. Hold affected sends and exports until verified. After a separately approved rollout, compare counts and sampled synthetic IDs before resuming. If a mismatch appears, hold sends, investigate and use a reviewed forward migration. Restoring the old predicate would reintroduce the exposure. |

## B through F. Evidence for follow-up decisions

These are scope boundaries and suggested acceptance examples. Only A has an implementation sequence.

**B. Quests.** `quests/page.tsx:120-154,418-426` creates an active quest and permits reactivation. `packages/api/src/services/quest.service.ts:32-57,60-129` reads active quests, writes progress and completion, and inserts or toggles directly. No caller of `updateQuestProgress` or payout of `reward_cup` was found in the tracked application, migrations or functions. `apps/driver/src/hooks/useEarningsData.ts:234` feeds `apps/driver/app/(tabs)/earnings.tsx:397` and `apps/driver/src/components/earnings/QuestsSection.tsx:39-42,84-91` renders the positive amount. `CLAUDE.md:440` says the quest tables were created outside migration history. Confirm actual triggers, policies and outstanding commitments separately before changing them. A five-ride, 100 CUP quest should allow 0 creates and 0 reactivations, even from an old tab, with deactivation still available. The current opposite expectation is in `apps/admin/src/screens/__tests__/riskyActions.screen.test.tsx:223-233`.

**C. Codes and dates.** `campaigns/page.tsx:53-57,183-196,616-628` requests only ID, code and type for active rows. The type already has a translated label (`apps/admin/src/screens/__tests__/panelLabels.screen.test.tsx:272-277`). The percentage is absent. `send-campaign/index.ts:196-215` under `supabase/functions/` passes the linked ID to email. `supabase/functions/send-bulk-email/index.ts:111-116` looks up the code by ID alone. A picker filter alone cannot protect delayed sends. `promotions/page.tsx:88-98,136-142,502-530` has broadcast checks and discount formatting but the badge uses the switch. `code-performance/page.tsx:398-425,790-797,1000-1007` uses date-aware status for links while the promotion tally and badge use the switch. `packages/utils/src/signupPromo.ts:84-96` already distinguishes scheduled, expired and exhausted. The editor already converts Havana dates (`promotions/page.tsx:62-70,258-259,335-336`, `apps/admin/src/lib/formatDate.ts:3-10`). A historical odd end time needs evidence before correction.

For an enabled public 10% example with 9 of 10 uses, start `2026-12-18T15:00:00Z` and end `2026-12-18T16:00:00Z`, expect «Programada» at 14:59:59Z, «Activa» at 15:00:00Z and «Vencida» at 16:00:00Z. Only the middle instant offers «EJEMPLO10 · 10%» among these samples. At 10 uses offer nothing. Exclude all seven private fixtures and the grant-only apology coupon (00674:67-82). Review RUSITA10 against its actual dates separately.

**D. Geography.** `segments/page.tsx:81-93,120,353-365` says province and renders cities. `campaigns/page.tsx:74,184,303-304,546-560` uses the same city IDs. `packages/api/src/services/city.service.ts:80-91` returns active cities, including possible seed entries from `00068_seed_cuban_cities.sql:15-16`. 00707:104-106 compares only `users.city_id`, so NULL cannot match La Habana. `packages/utils/src/cuba-geo.ts:10-27` lists the 16 province options. The eventual selector should contain La Habana once and neither Trinidad nor Varadero. A passenger with no city and one qualifying Havana pickup should count once under the proposed rule. Unknown locations contribute 0.

**E. Referrals.** `packages/utils/src/adminPanelAccess.ts:191-200,225-229` limits reward actions to admins. `referrals/page.tsx:26-28,65-66,96-104,145-173,244-253` displays and confirms stored `bonus_amount`. `packages/api/src/services/referral.service.ts:335-359,400-407` pages rows with identities and submits only the referral ID. A reverse link can be on another page. `00477_referral_welcome_bonus.sql:363-380` and `00483_referral_bonus_by_role.sql:119-125` show a locked, role-sensitive server calculation with conversion. `00615_referral_driver_bonus_on_first_ride.sql:11-31,83-115` distinguishes automatic driver eligibility from manual awards. `00658_rewards_once_per_phone.sql:300-318` protects against repeated payment. For illustrative settings of 500 CUP base and 2000 CUP driver, an eligible approved driver's manual preview must quote 2000 CUP to the referrer, even if the stored application value suggests 500. Keep the invitee's welcome amount separate. A paid phone must never be offered a second payment.

**F. Button and CMS.** `announcements/page.tsx:127-141,414-432` validates a text input with a datalist. `packages/utils/src/announcementCta.ts:38-47,125-132` has eight named targets and permits an empty destination. `content/page.tsx:14-23,37-41,63-77` labels FAQ and saves generic CMS rows. The rider help screen uses ten translated pairs (`apps/client/app/profile/help.tsx:35-36,261-268`), and web support has its own list (`apps/web/src/app/support/SupportHelp.tsx:87-99`). The contract reads Spanish terms dynamically and embeds a static Romanian translation (`supabase/functions/generate-driver-contract/index.ts:275-279,318`, `supabase/functions/_shared/driver-contract.ts:6-27`). Changing Spanish terms alone leaves the translation untouched.

## Decisions for Eduardo

| Decision | Recommendation |
| --- | --- |
| A1. Which dual-use accounts count as passengers? | Exclude any existing driver profile, including rejected, suspended and incomplete profiles, even if the user has passenger rides. **Audience gap:** applicants and rejected or suspended profiles still holding role `customer` are excluded from passengers and do not enter role-based driver segments (`00707:72-78,97-106`); with no qualifying driver counters they remain outside both audiences. Existing exception: driver `power_users` checks profile counters, not role (`00707:86-89`), so do not promise exclusion there for a customer with more than 10 counted driver rides. Preserve that branch. Driver signup classification already uses profile existence in Launch Pulse (`00621:124-130`). Contact recovery lives in `/incomplete-drivers`, via `admin_incomplete_driver_signups` and the outreach log (`00621:338-354,371-390`; `packages/api/src/services/launch-pulse.service.ts:130-149`). That list includes only `pending_verification`, not `under_review`, `rejected` or `suspended` (`00621:376-377`); it is not a replacement campaign audience for all excluded profiles. Eduardo must accept that gap or approve separate outreach. Do not infer driver intent from a device alone. |
| A2. Should older segments also drop test and system accounts? | Yes, with TG-143's 00777 as the prerequisite: keep its `is_test` exclusions in both audiences. TG-142 adds only what 00777 does not cover, namely the two reserved IDs in 00674:175-176 if still needed. Require active customers under A1. Keep all driver branches unchanged relative to the post-00777 baseline. |
| A3. What happens to queued messages? | Use the corrected set at recipient lookup for already scheduled campaigns. Ask marketing to review the revised counts before release. Never replay completed sends. |
| B. What if quests already exist? | Freeze creation and reactivation at both panel and server. Preserve progress and review existing promises individually before withdrawal or settlement. Any future payout needs a separate ledger-backed, idempotent server design. Use the notice «Todavía no puedes crear misiones porque el pago de premios no está disponible.» |
| C. What may be advertised and when? | Require explicitly public, enabled, non-grant, approved, unexhausted offers in the server's start-inclusive, end-exclusive window. Show percentages for percentage and bonus types and CUP for fixed discounts. Recheck before sending. Stop a stale linked campaign before either channel and ask for review. Report unusual Havana end times individually and retain stored instants pending approval. |
| D. What does province mean? | Use the pickup province of the latest passenger request, resolved server-side, with no GPS exposed. Call it «Provincia del último pedido». Leave unknowns unassigned and keep old scheduled city selections intact. Confirm whether people with no requests need a declared province instead. |
| E. What counts as crossed and pending? | Flag both sides of A inviting B and B inviting A across the full dataset for review, without automatic invalidation. Count completed 24-hour periods pending, so 47 hours gives 1 day and 48 gives 2. Show qualifying travel by role (exclude rides requested by the referrer or the driver for driver rewards) and refresh the server quote on confirmation. Preserve admin-only rewards and never let the browser choose the amount. |
| F. Allow external links and editable FAQ? | Default to the eight named destinations plus «Sin botón». Preserve old values on unrelated edits. Require an explicit decision before allowing new external links. Explain which FAQ is live, avoid promising publication to the apps, and show «Si cambias los términos, coordina la actualización del contrato en rumano.» before saving terms. |

## Verification commands for the reviewer

Run from the repository root. This first block uses local files only. At the audited revision it finds one definition of the shared helper, three calls in 00707 and one in 00735. After TG-143, also inspect 00777's replacement/patch and verify the post-00777 hash; the 00707 extraction below is historical evidence only. The hash covers only the function body, with LF line endings. The Node checks cover translation parity, grant declarations and review tooling.

```sh
git diff --check origin/master...HEAD
git diff --name-only origin/master...HEAD
node scripts/review-areas.mjs --base origin/master
git grep -n -F 'public._campaign_segment_user_ids(' -- supabase/migrations | grep -E 'CREATE OR REPLACE|RETURN |cardinality|v_ids :='
nl -ba supabase/migrations/00707_campaign_segments_never_rode_missed_lapsed.sql | sed -n '59,136p'
{ printf '\n'; sed -n '66,133p' supabase/migrations/00707_campaign_segments_never_rode_missed_lapsed.sql; } | tr -d '\r' | md5sum
git grep -n -E 'updateQuestProgress|reward_cup' -- packages/api/src/services/quest.service.ts apps/driver supabase/functions supabase/migrations
node scripts/check-i18n-parity.mjs
node scripts/check-migration-grants.mjs
node --test scripts/check-pr.test.mjs scripts/review-areas.test.mjs
```

With the workspace dependencies installed, run the existing mocked suites. The API suite covers recipient handling, including no calls on an empty array. The admin suite covers the confirmation dialog and the missing-count fallback. Neither suite executes the database predicate.

```sh
pnpm --filter @tricigo/api test campaign.test.ts campaign-send.test.ts send-campaign/index.test.ts
pnpm --filter @tricigo/admin test massSends.screen.test.tsx panelLabels.screen.test.tsx
```

**Future implementation only.** Replace `00XXX` with the next free number (currently 00779) after checking for collisions. Use a fresh disposable local PostgreSQL 17 cluster for each rehearsal as described in `supabase/tests/README.md`, with the verified 00777 baseline in the scaffold. Set the environment variable `PGBIN` to that installation's binary directory; do not assume an operating-system-specific path. The runner recreates a test database. The first invocation must print a named applicant `FAIL` and exit 1. Exit 2 is an infrastructure failure. The second must apply the change twice and exit 0. Verify the old-body guard also rejects a deliberately different baseline, including 00707. Never send real notifications during validation.

```sh
: "${PGBIN:?Set PGBIN to the local PostgreSQL 17 binary directory}"
PGHOST=127.0.0.1 PGPORT=5433 PGBIN="$PGBIN" supabase/tests/00XXX/run.sh none
# Start with a fresh disposable cluster for the second run.
PGHOST=127.0.0.1 PGPORT=5433 PGBIN="$PGBIN" supabase/tests/00XXX/run.sh supabase/migrations/00XXX_passenger_campaign_audiences.sql
pnpm check:migration-grants
pnpm review:areas
```

## Plan review

**Pending before implementation.** Work ID `tg142-passenger-audiences-plan`. Review A against the general, access and schema checklists. The personal runner required by `cross-plan-tricigo` is absent (`node scripts/cross-review-tricigo.mjs runner --caller codex`). No review round ran and no verdict was issued. The documentation diff itself falls outside the sensitive areas. Revisit money and Edge Function review when planning the subsequent changes.
