# Marketing segments for campaigns, and a full export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Marketing can send a campaign (push and/or e-mail) to three new passenger groups, and the Segments page shows and exports every person of a segment, not just the visible page.

**Architecture:** One SQL function decides who is in a segment (`_campaign_segment_user_ids`), used both by `campaign_recipient_ids` (what `send-campaign` sends to) and by two new panel RPCs (`admin_segment_counts`, `admin_segment_users`). The Segments page stops computing lists in the browser (PostgREST cuts every read at 1000 rows, and there are ~1,980 passengers) and reads those RPCs. The export pages through `admin_segment_users` 1000 rows at a time.

**Tech Stack:** Postgres (plpgsql, SECURITY DEFINER), Next.js admin panel, `@tricigo/api` service, vitest.

---

## Why (measured in prod on 2026-11-27)

Marketing asked (4 voice notes) for: a full CSV export of a segment; one place to write a message, pick a list and send it; three groups. Campaigns (00649) already does the sending part. What is missing is the groups, and the export:

| Group (real passengers, `is_test` excluded) | People | With a push token | Proven e-mail + consent |
|---|---|---|---|
| Never asked for a ride | 1,836 | 667 | 51 |
| No driver: the passengers of the `/missed-rides` list (`_missed_rider_summary`, eligible; the list also shows 6 drivers) | 85 | ~40 | ~5 |
| Rode at least once, nothing asked in 30 days | 8 | 3 | 0 |

- The existing "Inactivos" segment (1,902) is mostly people who never asked for a ride, so a "come back" message there reaches people who never rode.
- The Segments page export writes only the 20 rows on screen, and the lists it builds read `users` / `panel_rides` without paging, so they stop at 1000 rows.

## Segment definitions (new, passengers only)

All three: `users.role = 'customer'`, `is_active`, `NOT is_test`. For a driver campaign they return nobody, and the panel only offers them for Pasajeros.

- `never_rode`: no row in `rides` with `customer_id = user` (any status).
- `missed_ride`: `eligible` rows of `_missed_rider_summary(NULL)` whose account is a passenger (the `/missed-rides` list and the automatic apology: a passenger request canceled with no driver after waiting `support_alert_after_s`, and no ride taken after it). Drivers who asked for a ride as passengers stay out, as in every passenger campaign.
- `lapsed`: at least one ride taken as customer (`completed` or `disputed`, as `_missed_rider_summary` counts it), and no ride of any status created in the last 30 days.

The five existing segments keep their exact bodies (no `is_test` filter, as today). The rehearsal proves it by comparing every seeded campaign's recipients before and after the migration.

## Files

- Create `supabase/migrations/00707_campaign_segments_never_rode_missed_lapsed.sql`
  - `_campaign_segment_user_ids(p_segment text, p_audience text, p_city uuid) RETURNS uuid[]`: the five existing branches copied verbatim from the live `campaign_recipient_ids` (md5 `0f037a10…/2094`), plus the three new ones. SECURITY DEFINER, owner-only EXECUTE.
  - `campaign_recipient_ids(uuid)` reads the campaign and calls the helper. Refuses to replace a body that is neither the 00649 one nor its own.
  - `campaigns_segment_type_chk` gets the three new values.
  - `admin_segment_counts() RETURNS jsonb`: counts of the passenger segments (all but `by_city`). `admin_segment_users(p_segment, p_city_id, p_limit, p_offset)`: one page of people with name, phone, the e-mail only when it is proven (`mailable_user_emails`, 00635: the CSV goes to outside mailers, and 75 of 756 passenger e-mails were not proven on 2026-11-27), requests and last request of any status, province, marketing consent and the segment total. Both: SECURITY DEFINER, `is_admin() OR is_marketing()` or `42501`, `p_limit` capped at 1000, `GRANT EXECUTE … TO authenticated`.
  - Closing asserts: CHECK values, privileges, the helper owner-only.
- Create `supabase/tests/00707/{run.sh,extra.sql,seed.sql}`: 00649 scaffold + the real 00649 migration + `extra.sql` (columns and functions 00707 reads, `_missed_rider_summary` copied from prod) + seed; RED with `none`, GREEN with the migration applied twice.
- Modify `packages/api/src/services/campaign.service.ts`: `CampaignSegment` union; `segmentCounts()`, `segmentUsers()`, `exportSegment()` (pages of 1000 until a short page).
- Create `packages/utils/src/csvCell.ts` (+ test): one CSV cell with quote escaping and a guard against spreadsheet formulas (`=`, `@`, tab, CR, and `+`/`-` unless the cell is a number, so phone numbers and signed amounts stay as they are). `apps/admin/src/lib/exportCsv.ts` (the panel's shared exporter, which already writes the UTF-8 BOM) uses it, so every export of the panel gets the guard.
- Modify `apps/admin/src/app/segments/page.tsx`: seven cards from `segmentCounts()`, the list from `segmentUsers()`, the export from `exportSegment()` + `exportToCsv`.
- Modify `apps/admin/src/app/campaigns/page.tsx`: the three new segments (only for Pasajeros; switching to Conductores resets a passenger-only segment to `all`), and a one-line description of the chosen segment.
- Modify `packages/i18n/src/locales/{es,en,pt}/admin.json`: segment names and descriptions.

## Tasks

- [ ] **1. Rehearsal RED.** Write `supabase/tests/00707/*`, run `run.sh none`: the new-segment and RPC checks fail.
- [ ] **2. Migration.** Write 00707, run `run.sh supabase/migrations/00707_*.sql`: GREEN, applied twice, plus a CRLF copy and negative tests of the md5 guard and the asserts.
- [ ] **3. CSV helper (TDD).** `packages/utils/src/__tests__/csv.test.ts` first (escaping, formula guard, phones untouched, BOM), then `csv.ts`; `pnpm --filter @tricigo/utils test`.
- [ ] **4. Service (TDD).** Tests for `exportSegment` paging (stops on a short page, passes offset) and error mapping, then the methods; `pnpm --filter @tricigo/api test`.
- [ ] **5. Panel.** Segments and Campaigns pages, i18n; `pnpm check-types`, `pnpm lint`.
- [ ] **6. Check in the browser** against a local admin build (Segments counts, paging, export file; Campaigns options per audience).
- [ ] **7. Reviews.** `pnpm review:areas`, the schema (and access) checklists, `cross-review-tricigo`.
- [ ] **8. PR** with the template; apply 00707 in prod only after the OK, before the merge (the merged panel calls the new RPCs).

## Order of deploy

1. Apply 00707 in prod (with the OK). Until then the merged panel would fail: the new RPCs would not exist and the CHECK would refuse the new segments.
2. Merge: deploys the panel. No app build, no OTA, no Edge Function change (`send-campaign` already calls `campaign_recipient_ids`).
