# Driver quests in the panel

Admins and super admins can open `/quests` from Growth. Marketing
and operators have no route. No feature flag gates the page.

## Which rows appear

`questService.getAllQuests` reads `driver_quests` in descending creation
order, 20 at a time. The page filters and sorts that batch locally.
It initially sorts by descending start date. An empty filtered batch can
have a later page of matches. The row uses the Spanish title and description
in all locales. The reward is in whole CUP. The target column is hidden
below the medium breakpoint and the period below the large breakpoint.

## What active means

`questState` first compares the end date with today's date in Cuba: a
quest is expired from the day after it ends, not during its last day.
An expired quest takes precedence over the enabled flag. Otherwise the
flag alone determines the badge. The panel does not check the start date.
The driver earnings hook uses `getDriverQuestProgress`, which requires an
enabled quest and compares both dates inclusively against today's UTC date.

With a synthetic clock at noon UTC, an enabled quest starting tomorrow
reads as active in the panel, and the driver's date filter excludes it.
On the last day the two disagree from 20:00 in Cuba, when the UTC date
changes: the driver app stops listing the quest and the panel still
shows it as active until midnight.

The period column uses `formatPeriod` (`apps/admin/src/lib/formatDate.ts`),
the same format as promotions, code performance and announcements.
This list does not establish a particular driver's progress or payout.

## Frozen until something pays the reward

Nothing in the server pays `reward_cup`, and the driver app shows it as
"+N CUP". Eduardo decided on 2026-12-20 (TG-142, D09) that the panel
neither creates a quest nor turns one on. The page has no form and no
"Activate" action. The only write is `questService.deactivateQuest`,
after a confirmation: it sets `is_active` to false, leaves
`driver_quest_progress` alone and returns false when the row is gone, so
the page reads the list again instead of announcing a success.

Production had no quest and no progress row on 2026-12-23. To bring the
form back, first build a payout in the server that writes the ledger once
per driver and quest. Do not use the displayed amount as a payment receipt.
