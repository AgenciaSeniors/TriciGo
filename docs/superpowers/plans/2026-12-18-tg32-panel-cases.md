# TG-32 — Lost items and disputes in the panel

1. Check the queue pages, role capabilities, read-only views and server
   transition rules. Distinguish an operator proposal from a refund and
   closing a report from recording a return.
2. Keep the registered routes and audiences. Retire both pending entries
   and check that coverage fails before supplying the missing notes and
   Spanish articles.
3. Write role-specific instructions in Spanish, English and Portuguese.
   Use the Spanish labels visible in the panel. Compare them with both
   the working branch and master.
4. Check the inventory, local fixtures and related panel tests. Use only
   synthetic rows and keep all writes, notifications and payments offline.

## Local evidence on December 18

The initial coverage run against 58f06658 failed on two missing notes
and six missing Spanish guides. The final inventory passed against
that commit and origin/master at 52 pending topics. The 18 language
files use 195 highlighted labels. All matched the Spanish keys in the
working branch and in master 7a138576.

The branch passed 83 panel tests, 84 service tests, 37 access checks
and 15 checker fixtures. On an isolated copy of 7a138576 the existing
supportRoles suite and 28 temporary role checks passed together (49/49).
The latter opened reported, arranged, returned and closed item details
and open, escalated and resolved disputes for each of the four roles.
They checked note and closure visibility, operator proposal controls,
admin payment controls and removal of the amount field for nonpayment
decisions. No real case, refund, notification or user data was involved.

## Null photo array reproduction

[TG-201](https://edua56621636.atlassian.net/browse/TG-201) remains open.
In a disposable copy of 7a138576, copy
`apps/admin/src/screens/__tests__/supportRoles.screen.test.tsx` to
`lostPhotosQ.screen.test.tsx` in the same directory. In the synthetic
row inside `openItem`, change only `photo_urls: []` to `photo_urls: null`.

```sh
pnpm --filter @tricigo/admin exec vitest run lostPhotosQ.screen -t '/lost-found'
```

All four selected cases fail opening the report. ItemDetail at
`apps/admin/src/app/lost-found/page.tsx:368` reads the length of null.
A separate four-role by four-status check reproduced the same failure
16 times. The same rows with an empty array open successfully.

Migration 00041 sets an empty array default while allowing null. The
current reporting service supplies an array. The synthetic case does
not establish that any live record contains null. The expected behavior
is to show the report with no photo links. The runtime is unchanged.
