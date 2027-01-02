# TG-14 · Delivery photos in shared links

1. Use a signed-out local browser. Keep the existing five outcomes and
   add a completed delivery with a late photo, a cancellation and a dispute.
   Scope this to the browser spec and its guide.
2. Exercise a second read after completion. The first snapshot has no
   photo. Fail the next delivery read once, then return a synthetic image
   on retry. Require a visible, decoded image with the Spanish accessible
   name. Check the expected URL and dimensions to catch broken images.
3. Supply a photo even on cancellation and dispute. Neither should render
   or load it. Keep the address, parcel and overflow checks for all cases.
4. Prove the checks fail with an unreadable photo and with the photo
   incorrectly displayed on other outcomes. Restore clean fixtures, run
   the matrix and record browser versions and limitations in the PR.
   No live link, photo, storage, SMS, account or location is involved.
