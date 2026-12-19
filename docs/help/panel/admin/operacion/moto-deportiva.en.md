---
{
  "title": "Check whether riders can request Moto Deportiva",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-sport"
  ],
  "screens": [
    "apps/admin/src/app/moto-deportiva/page.tsx"
  ]
}
---

Only a **Super admin** can open **Moto Deportiva**. Check two things before changing any settings.

1. Look for **Card removed from the app**. When this badge appears, the card is hidden in both the app and the website. Riders cannot request the service and notices stop. Subscribers stay on the list.
2. Check **Status**. With the card visible, riders can request the service when it shows **Available**. If it shows **Busy** or **Active · pilot offline**, activating the service again will not free up a pilot.

## Change what riders see

- **Deactivate** stops requests. If the card is visible, it remains visible with the service unavailable. **Remove card from the app** hides it on the website too.
- **Activate** and **Put card in the app** are separate controls. Either action may send a notice to subscribers. Read the message and check the subscriber count before confirming. If you were only checking the status, select **Cancel**.

## Review pilots and activity

Under **Pilots**, check the list before adding anyone. Use the confirmed phone number of an approved driver with an active motorcycle. Selecting **Add** applies the change immediately. While listed, that driver receives only Moto Deportiva offers.

Under **Metrics**, choose 7, 30 or 90 days. **Hours with the pilot online** uses only the last 30 days of data.
