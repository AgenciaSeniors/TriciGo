# Competitor price comparisons

Not in use: no menu or page links to /competitors. On 2026-12-18 its tables were
not in production yet (`docs/superpowers/plans/2026-12-18-tg138-part-b-settings-proposal.md`),
and `competitor_tracking_enabled` was off there on 2026-12-23. The registry state
is `off` for that reason, and the guide opens by saying so.

The panel exposes /competitors to admin and super_admin. The page calls
adminService.getCompetitorSummary. Migration 00589 defines the
get_competitor_summary RPC with an is_admin guard. Each active route can
yield multiple rows. The newest quote is selected per competitor and
category, so a route can be represented more than once.

The table uses the selected competitor. The summary uses all rows from
the last successful load. The percentage and mean exclude missing
competitor prices. The freshness figure uses the newest timestamp,
including rows with no competitor price. It is rounded to hours.
The delta is competitor price minus TriciGo price in CUP. At narrow
widths the table hides delta below md and capture time below lg.

To check, use synthetic rows with prices 600 and 550, then 500 and
550, and one more recent missing competitor price. The first two
deltas are +50 and -50. Half the priced observations favor TriciGo
and the mean difference is zero. Select each company. Only the list
changes. No quote collection or rate change is part of this page.
