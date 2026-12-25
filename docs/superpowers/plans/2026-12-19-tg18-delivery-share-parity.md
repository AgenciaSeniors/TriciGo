# TG-18 · Delivery sharing on the web, point 3

The existing track screen tests compare the Spanish output with the web
message. A change to only the English or Portuguese web message could drop
the delivery code or diverge from what the rider app sends.

- Render the real DeliveryShareButton with synthetic props and browser APIs.
  Compare its outgoing text with the rider translation used by
  RideActiveView.handleShareDeliveryOtp in Spanish, English and Portuguese.
  Check the link and code on the share sheet and clipboard paths separately.
- Hold the share sheet open. Try a second tap, cancel and retry. Check that a
  canceled attempt neither copies the message nor marks the ride as shared.
- In a disposable copy, drop one locale's code and remove the pending state
  independently to confirm that each regression is detected. Restore the
  unchanged application and run the tracking, sharing and language controls.
- No product, route, service or translation changes. Keep real browser and
  device checks in the wider TG-18 acceptance round.

## Results on 6f4e9bf2

Removing the code placeholder from the Portuguese web resource in memory
failed both Portuguese cases. A separate copy of the button without its busy
state opened a second sheet. Those three failures were deliberate test
controls. With the real button and resources, all seven new cases passed.

Chromium 156.0.8078.79 on Linux, offline at widths 360 and 1366, passed
cancel, second tap and retry in all three languages. The component rendered
with the web translations. Web Share and the clipboard were simulated.
Chromium's DOMException inherits from Error. The jsdom environment here
returned false for the same instanceof check, so the committed test uses
an Error named AbortError. The browser probe rejected with a DOMException
and confirmed the message was never copied on cancellation.

From apps/web, run this set to include the surrounding ride and language checks.

```sh
pnpm exec vitest run --maxWorkers=1 deliveryShareParity.screen trackShare.screen rideShare.test \
  trackRide.screen safetyShareMark.screen profileParity.screen webI18n.test untranslatedText
```

All 129 tests in eight files passed. No native share sheet or physical device
was exercised.
