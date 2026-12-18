# TG-12 · Driver trip history after a slow or failed read

## Scope

Sections 10 and 14. Exercise the driver tab and the real history service
using a fake HTTP backend. The route, driver store and services map to
access, dispatch and money. Apply those checklists and the general one.
Do not change production code, trigger an export, write a ride or change
earnings. A device round remains pending.

## Plan

1. Verify that the completed filter includes disputed rides. Check the
   driver filter, newest-first order, range of each page, changing the
   filter, clearing it and an empty history. Check row identity across
   pages and that a late next page cannot replace a newer filter.
2. Verify recovery after failure on the first page. Probe page boundaries
   and delayed focus reads separately. Use explicit gates and inspect both
   the on-screen result and the request order. Avoid locking in defects.
3. Break the read and list contracts in a disposable copy to prove the
   tests detect regressions. Rerun on original code, run the driver suite,
   types, lint, translations and PR gate. Record separate defects in Jira
   with synthetic evidence and specify the missing device coverage.
