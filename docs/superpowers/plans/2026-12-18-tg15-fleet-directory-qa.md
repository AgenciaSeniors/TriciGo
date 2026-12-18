# TG-15 · Fleet directory reads

Section 12 covers fleets. The dashboard suite already checks the pending
link's status parameter. This pass checks what staff actually see on
`/businesses` after the account, fleet and pending member reads settle.

1. Distinguish companies from fleet applications before approval and from
   existing fleet owners. Check pending review counts and links per account.
2. Check reviewable and closed statuses, an empty filter, and paging across
   the first 20 accounts. Confirm the filter resets the page and scopes the
   fleet reads to the visible accounts.
3. Delay a member lookup across a filter change. Neither old results nor old
   failures should replace the current list. Fail each read independently and
   retry without treating a failed lookup as zero pending members.
4. Exercise the screen against temporary regressions and the original page.
   Run panel tests, types, lint, translation parity and review area checks.

The page imports services classified under access and money. The changes
are tests and documentation only. Use fictional accounts, intercepted reads
and the real service implementations. No map, detail screen, approvals,
messages, money changes, real accounts or live requests. This does not
verify middleware, database authorization or a browser session.
