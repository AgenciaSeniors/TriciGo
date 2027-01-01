# TG-446 · `/negocios`, where a business asks for a shipment (S10)

Slice S10 of [the plan review](../specs/2026-12-23-tg5-plan-review.md#slices). It stands on #2190 and
#2201 (Codex), which had the form and the destination as loose components. No migration: the price (00846)
and the booking (00848) are in production.

## What there is

- `app/negocios/page.tsx`: the session. `ShipmentDesk` has a `key` of the person; `NewShipment`, one of the
  business. Everything written and every answer on its way lives under those keys.
- `NewShipment`: three steps (`ShipmentForm`, `ShipmentDestination`, `ShipmentConfirm`) over one draft, and the
  booking. `ShipmentStatus`: how it goes, until it ends.
- `AddressPoint`: the address with its point, out of `PlaceForm`, which uses it too.
- Nothing of the site links here but `/profile/corporate`, for somebody of the pilot who may ask.

## What it has to hold

| Risk | How |
| --- | --- |
| Data of one shop or person in another one | The two keys. A late price has a turn and is dropped. What another account left in the tab is erased when the next one opens the page |
| A lost answer becomes a second shipment | The key and all that was asked stay in `sessionStorage` until the server answers, and are sent again as they were. A page loaded again looks first for the shipment in progress |
| An old price is confirmed | Its ten minutes are counted from when it was asked for, and looked at again in the press itself. When the server says it is over, the new one waits for another press |
| The address of a customer stays in the computer of the shop | `AddressAutocomplete recents={false}`, and `sessionStorage`, not `localStorage` |

`expires_at` is not compared with a clock: a browser does not read the `Date` header of another site, so
`serverNowMs()` is the hour of the computer there, which in Cuba can be an hour ahead.

## Not here

- History, filters, CSV and handoff (S9, S12).
- **The search still ends ten minutes after the page is closed** (P2-7). Any open page of the site keeps it
  alive. S9 takes that away, and the first business is not switched on before it.
- A test account sees the bicycle while `bicicleta_public` is off, and the server refuses its price.
