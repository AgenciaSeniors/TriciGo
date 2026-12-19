---
{
  "title": "Check what you earned on a trip",
  "date": "2026-12-18",
  "audience": "conductor",
  "features": [
    "ride-history"
  ],
  "screens": [
    "apps/driver/app/(tabs)/trips.tsx",
    "apps/driver/app/trip/[id].tsx"
  ]
}
---

1. Open **My trips**. The initial **Completed** filter also includes trips marked **Disputed**. To find a canceled trip, choose **All** or **Canceled** under **Filters**.
2. To see deliveries you made by bicycle, choose **Bicycle** under **Service type**.
3. Tap the trip for details. On a paid trip, **You earned** shows the fare minus commission plus any tip. **Charged to customer** shows what the customer paid.
4. After changing filters, wait for the list to update. If loading fails, try again before exporting. Tap **Load more** until you see the trips you need. Tap the download icon (**Export CSV**) and choose where to save the file.

The file includes only trips you have loaded. The headings are in Spanish. **Tarifa CUP** and **Tarifa TriciCoin** refer to the same trip. Do not add the columns together. Both exclude tips and show the fare before commission. Use **You earned** to check your earnings. The file contains addresses, so share it with care.
