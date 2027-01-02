# TG-122 — The TriciCoin tab of the rider app

Left to right in each picture: before in light, after in light, before in dark, after in dark. "Before" is the branch of #2026 at `f500e5eb8`. Both sides draw the real screen with the same data: one invented account and a fake server. No real account was opened.

**These are not photos of a phone.** The screen is drawn by react-native-web, with the classes of nativewind compiled from the app's own configuration and the app's fonts, icons and coins, and photographed in Chromium at 360 px. The tab bar is not drawn. A phone uses its own system font, so a line can break at another word. The files are lossless, so the colours are the ones of the screen.

| What | 360 px |
| --- | --- |
| The history and "Este mes" (12 rides in the month, 11 of them in cash) | ![360](history-360.webp) |
| The "Recargas" chip, with 20 exchange rate rows on top of the recharge | ![360](chip-360.webp) |
| A gift opened from its notification, behind the same 20 rows | ![360](gift-360.webp) |
| Text at 200 % | ![360](large-text-360.webp) |

## What was measured

| 360 px | Before | After |
| --- | --- | --- |
| Texts cut in the history, text at 100 % | 2 of 6 rows | 0 |
| Texts cut in the history, text at 200 % | 5 of 6 rows, and dates one letter wide | 0 |
| "Este mes" at 200 % | the amounts are cut ("2,4…") | whole |
| Green of what came in, light | 3.30:1 | 5.02:1 |

Text at 200 % is the text size and the line height of every text doubled, which is what the app does with the largest size of the phone.
