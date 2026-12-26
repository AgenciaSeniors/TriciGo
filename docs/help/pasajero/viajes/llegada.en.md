---
{
  "title": "Confirm pickup or arrival at your destination",
  "date": "2026-12-23",
  "audience": "pasajero",
  "features": [
    "arrival-confirmation"
  ],
  "screens": [
    "apps/client/app/(tabs)/index.tsx",
    "apps/web/src/app/track/[id]/page.tsx"
  ]
}
---

If the GPS places the driver away from the meeting point, TriciGo asks you before letting them mark their arrival. The question appears in the active ride in the app or on the tracking page on the website. Read it carefully before you answer.

- **Is your driver here?** Tap **Yes, I see them** only if you see the driver. If not, tap **I don't see them**. If this question appears at the end of the ride, answer yes only if you have reached your destination.
- **Have you reached your destination?** Tap **Yes, I arrived** only once you are there. If you are still on the way, tap **Not yet**.
- **Did you reach your destination?** This question shows the approximate price: the wait at the pickup can add to it. If you tap **Yes, I'm here**, the ride closes and is charged. If you have not arrived yet, tap **No, not yet**.

If you sent a package, ask the person receiving it first.

## If you answered no

Call the driver or write to them in the [chat](chat.en.md). If the screen says **We told your driver you cannot see them yet**, you do not need to answer again. If it says we could not tell them, your answer did not reach them. You can confirm later if the question is still on the screen.

## If the driver lost GPS

In the app you will see **Driver without GPS**. Tap **Continue anyway** to go on and agree by chat or by phone, or **Cancel ride** to cancel at no charge. On the website, that button says **Cancel at no charge**.
