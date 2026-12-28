# TG-454, TG-122 and TG-464 — The web wallet and the company balance

Left to right in each picture: before in light, after in light, before in dark, after in dark. "Before" is master at `7eba06108`. Both sides draw the real page with the same data: one invented account, a fake server and the site's own styles and font, in Chromium. The header of the site is not drawn. No real account was opened.

| What | 360 px | 1366 px |
| --- | --- | --- |
| The first read fails: the balance and the history both say it | ![360](first-read-fails-360.png) | ![1366](first-read-fails-1366.png) |
| A later read fails: the last balance known | ![360](last-known-360.png) | ![1366](last-known-1366.png) |
| The history and "Este mes" (12 rides in the month, 11 of them in cash) | ![360](history-360.png) | ![1366](history-1366.png) |
| A gift opened from its notification, with exchange rate rows on top of it | ![360](gift-360.png) | ![1366](gift-1366.png) |
| The settings of the payment provider fail, with 50 typed (TG-464) | ![360](purchase-360.png) | ![1366](purchase-1366.png) |
| Text at 200 % | ![360](large-text-360.png) | ![1366](large-text-1366.png) |
| The company balance fails | ![360](company-360.png) | ![1366](company-1366.png) |
| The company balance was read and a later read fails: the last balance known | ![360](company-last-known-360.png) | ![1366](company-last-known-1366.png) |

## A payment in the address, until it is known whose it is

Taken later, over the page of #2063, in the light and the dark theme: what `/wallet?intent=<id>` said when it could not be read, what it says while it asks and when it cannot, and the person's own payment, that looks the same. Also measured at 1366 px, and at 320 px with text at 200 % in es, en and pt.

![360](wallet-payment-owner-360.png)

## What was measured

Measured at `37c903750`, before the state of TG-464 and the message under "Historial de transacciones" were added; those two were only looked at in the pictures above.

Ten states of `/wallet` (loading, error, last known, history, gift, migration notice with held balance, an amount that cannot be paid, and a payment credited, declined and not confirmed yet), at 360, 390 and 1366 px, in both themes and with text at 100 % and 200 %: 120 combinations.

| | Before | After |
| --- | --- | --- |
| The page moves sideways, 360 px, text at 200 % | 67 px (161 px with amounts of four digits in "Este mes") | 0 |
| Green of what came in, light | 3.30:1 | 7.13:1 |
| Red of what went out, dark | 3.53:1 | 6.17:1 |
| Migration notice, dark | 2.45:1 | 10.8:1 |
| Touch height of "← Inicio" and "Ver recibos →" | 18 px and 15 px | 26 px each |

After the change no combination moves sideways and no text of the page is under 4.5:1 (3:1 for large text), except the disabled button.
