---
{
  "title": "Measure first rides among people who signed up with each source code",
  "date": "2026-12-23",
  "audience": "panel/marketing",
  "features": [
    "panel-marketing"
  ],
  "screens": [
    "apps/admin/src/app/funnel/page.tsx",
    "apps/admin/src/app/code-performance/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. In **Crecimiento**, open **Rendimiento de códigos** and choose **Códigos de origen**. Find the code you used to attract signups. The other tabs show discounts by promotion or invitations by referrer.
2. In the same row, compare **Registros** with **Con primer viaje**. If you see 20 and 5, about one in four people has taken a ride. A driver who also rode as a passenger counts twice in the second figure. Below it you see how many are passengers and how many are drivers. **Exportar CSV** gives both numbers in separate columns. Store the file where only authorized team members can access it.
3. To study requests over a period, open **Embudo de conversión** and choose the period. Under **Resumen numérico**, the percentages for **Con estimado de tarifa** and **Enviadas a conductor** both use **Solicitudes creadas** as their base.

The funnel covers requests from different sources. Avoid using its total to calculate the share of people who took a ride after signing up with a particular code. Code figures are cumulative.

Historical activity for a code does not guarantee that its discount is still available. For now, leave codes out of campaigns.

## Missing figures under Rendimiento de códigos

If **Códigos promo** or **Códigos de referido** shows **No pudimos cargar los datos**, select **Reintentar** on that tab. Leave the figures blank until the request succeeds. You can still use the other tab if it loaded successfully.

**Sin códigos promo** and **Sin referidos todavía** mean the request succeeded and returned no results. Under **Códigos de origen**, use **Reintentar** too if **No pudimos cargar los códigos de origen** appears. **Sin códigos de origen** means none has been created yet.
