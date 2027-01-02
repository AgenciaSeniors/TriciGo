# TG-447: the screens of a parcel that could not be delivered

Server: 00873 (#2214). Rules: `docs/superpowers/specs/2026-12-25-tg5-undelivered-parcel-contract.md`, with Eduardo's
answers of 28 December (TG-5, comment 15444).

## The shop, in `/negocios`

- The list, the detail and the shipment on the page share one badge (`shipmentBadge`). «Entregado» only when it is known.
- The detail says what happened, how long the shop has, and what the way back costs. An admin asks for it, at the price of
  the question; the server works it out again. An employee reads what happened, without amounts.
- On its way back it shows the code to receive it and goes to the other ride.
- What the business owes is paid whole, with one key until there is an answer. At the limit the form is hidden, with what
  was written in it.

## The team, in the panel

- `/undelivered-parcels`: what each state lets the team do, in one window per decision, bound to the state on the page.
  Read again every 30 seconds: a driver is waiting.
- Its count is in the home and the bell: the ones in `support` and `held` without a return on its way.
- `/businesses/[id]`: what the business owes, and its limit for a super admin.

## Left out

- **The team collecting what a business owes.** Decided by Eduardo on 1 January 2027: in the pilot only the business pays,
  all of it, from `/negocios` and its balance. The team sees what it owes and whether it is blocked.
- `/track` and `/rides/[id]` still say «Entregado» of a completed shipment: the texts of the rider are another slice.

## Checks

`businessShipments.screen.test.tsx` and `undeliveredParcels.screen.test.tsx`, each safeguard removed once, the panel page in
Chromium with large text (`pages.browser.test.ts`), and both pages looked at in light, in dark and at 200 %.
