---
{
  "title": "Check why requests went without a driver",
  "date": "2026-12-18",
  "audience": "panel/operador",
  "features": [
    "panel-metrics"
  ],
  "screens": [
    "apps/admin/src/app/launch-pulse/page.tsx",
    "apps/admin/src/app/reports/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Under **Panorama**, open **Pulso del lanzamiento** and choose 4, 8 or 12 weeks. Check the dates of the last full week, Monday through Sunday in Cuba. In **Semana a semana**, leave the **en curso** row out of comparisons of full weeks.
2. Find **% sin conductor**. Add the canceled requests in **Sin oferta** and **Sin aceptar**, then divide by all requests that week. In the first group, no driver received an offer. In the second, offers went out and nobody accepted.
3. Check the number of hours measured beside **Horas sin nadie**. The percentage is the share of measured hours with no drivers online. A dash can mean measurements are missing.
4. Under **Sistema**, open **Reportes** and choose 7, 30 or 90 days. **Horas pico** averages requests by the hour they were placed in Havana time, including hours with no requests. The last 7 days include today and may span parts of two weeks.

For current availability, look for **Utilización de conductores** under **Estado actual**. If that section fails, choose **Reintentar** before reporting that no drivers are available.
