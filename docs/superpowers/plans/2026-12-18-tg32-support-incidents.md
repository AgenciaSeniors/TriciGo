# TG-32 — Support tickets and incidents in the panel

1. Compare the two panel routes, permissions, status transitions and
   message handling on the branch and master. Check how staff reach
   an incident detail and what marketing can see.
2. Retire the two pending entries and verify the missing coverage.
   Keep the inventory's existing audience and route mappings.
3. Add technical notes and Spanish, English and Portuguese guides.
   Check highlighted Spanish controls against each base and run
   local panel, access and service fixtures without live requests.

## Results

- Removing only the two entries on 6222e582 produced eight missing
  documents. With both notes and all six guides in three languages,
  `node scripts/check-docs.mjs --base 6222e582` and the default check
  passed with 228 screens, 87 features, 50 pending and 9 exceptions.
  All 15 checker fixtures passed.
- Checked 27 route references and all 165 highlighted strings across
  the 18 new files against the Spanish panel catalog and source keys.
  The pages and labels matched 90262412. The refresh to 071d86a1 left
  the relevant pages, permissions and catalog unchanged.
- Local Vitest filters passed on the branch. Admin ran 116 checks
  (panelLabels, panelPeople, panelHeader, panelHome, supportActions),
  API ran 96 (case-ops, incident, support, panel-read) and utils ran
  37 (adminPanelAccess). A separate archive of 90262412 passed 79
  admin tests (supportRoles, panelPeople, panelLabels). Counts overlap.
  These are local fixtures with no live messages or case changes.

## Separate finding (TG-204)

A temporary screen test on that archive failed a draft isolation
assertion. As operator, select ticket A, type a synthetic draft, select B
and wait for B in the header. The reply input still contains A's draft
instead of an empty string. The mock recorded no writes. The guides
warn about switching tickets. Fixing the page requires separate work.
