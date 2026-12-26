---
{
  "title": "Compare completed rides by request date and acceptance date",
  "date": "2026-12-23",
  "audience": "panel/admin",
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

1. In **Crecimiento**, open **Embudo de conversión**. Choose 7, 30 or 90 days to include today. For the previous Monday through Sunday, choose **Última semana completa**. Dates follow Cuban time.
2. Under **Resumen numérico**, compare **Solicitudes creadas** with **Aceptaciones registradas**. A ride requested on Sunday and accepted on Monday counts as a request in one week and an acceptance in the next.
3. Under **Resultados de cada cohorte**, use **Completadas de los pedidos creados** to see how many requests made in that period ended in a completed ride. Go back to the table above for rides drivers accepted during those dates. Check **Completadas de las aceptadas**.

**No disponible** always shows in the **Conversión** column of **Solicitudes creadas** and **Aceptaciones registradas**, and in **Comparación con Pulse sin cuentas de prueba**: there is nothing to wait for there. In the other rows it means there were no requests or acceptances to work out the percentage. If the page fails to load, select **Reintentar**. The funnel period does not carry over to **Rendimiento de códigos**. Each row under **Códigos de origen** includes all signups attributed to that code over time.

Historical activity for a code does not guarantee that its discount is still available. For now, leave codes out of campaigns.

## Missing figures under Rendimiento de códigos

If **Códigos promo** or **Códigos de referido** shows **No pudimos cargar los datos**, select **Reintentar** on that tab. Leave the figures blank until the request succeeds. You can still use the other tab if it loaded successfully.

**Sin códigos promo** and **Sin referidos todavía** mean the request succeeded and returned no results. Under **Códigos de origen**, use **Reintentar** too if **No pudimos cargar los códigos de origen** appears. **Sin códigos de origen** means none has been created yet.
