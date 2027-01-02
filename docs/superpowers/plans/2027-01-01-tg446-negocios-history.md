# The shipments of a business in `/negocios` (TG-446, slice S12)

Over S10 ([the page](2027-01-01-tg446-negocios-page.md)) and S9 ([the reader](2027-01-01-tg446-business-shipments.md)).
It replaces the draft of #2207, which filtered in the browser a list that had to arrive whole.

## Decisions

- **The server filters and pages.** The page sends the filters (days of Cuba, person, state, place) and where the last
  page ended. To refresh, or for one page more, it reads again as many rows as it shows, so none is repeated or skipped
  when a new shipment arrives.
- **Two views of one page**, new and list. The form stays mounted while the list is open: what was written is not lost.
- **Another business or person empties everything.** The list, the filters and a file on its way belong to one business (`key`).
- **The file asks the server again**, for all the pages of the filter on the screen. Whoever lost access gets no file.
  It is separated by semicolons in Spanish and Portuguese, as Excel expects there, and by commas in English. What was
  charged is a column only for an admin.
- **Repeating makes a draft.** It copies the parcel and the recipient. The form opens at its first step, and the old
  destination is on the map for the person to look at. The price is a new quote, and the key is another one. With a shipment in progress it waits.
- **Canceling goes with the state that was on the screen** and says first what it does: the reserve, and the stars of who asked.

## Validation

`apps/web/src/screens/__tests__/businessShipments.screen.test.tsx`, with a fake server that pages and filters as 00872.
Not checked: a real device, a real request (the pilot is off) and Excel itself.

## Deployment

After 00872. Without it the list says that it could not be loaded, and asking for a shipment goes on as before.
