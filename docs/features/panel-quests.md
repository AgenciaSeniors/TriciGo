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

`questState` first compares the parsed end date with the current instant.
An expired quest takes precedence over the enabled flag. Otherwise the
flag alone determines the badge. The panel does not check the start date.
The driver earnings hook uses `getDriverQuestProgress`, which requires an
enabled quest and compares both dates inclusively against today's UTC date.

With a synthetic clock at noon UTC, check an enabled quest starting
tomorrow and another ending today. The panel can show the first as active
and the second as expired because a date-only end parses at midnight UTC.
The driver's date filter excludes the first and includes the second.
The row action calls `toggleQuest` immediately and only changes the flag.
Inspect the dates and badge without triggering an action. This list does
not establish a particular driver's progress or payout.

TG-142 part B still needs a product decision on the payout path.
Follow the interim advice in the passenger campaign audiences plan.
Keep quests off and do not use the displayed amount as a payment receipt.
