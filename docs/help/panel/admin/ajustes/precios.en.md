---
{
  "title": "Check a service fare and the exchange rate",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-pricing"
  ],
  "screens": [
    "apps/admin/src/app/settings/exchange-rate/page.tsx",
    "apps/admin/src/app/settings/pricing/page.tsx",
    "apps/admin/src/app/settings/service-types/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. In **Ajustes**, open **Tipos de servicio**. Find the service and check **Activo** and **Pasajeros**. If bicycle delivery shows **Sigue el precio de la moto**, check the motorcycle fares too.
2. Return to **Ajustes** and open **Reglas de tarifa**. Select the service. In the table, check **Zona**, **Horario**, any listed days and **Activo**. Compare the base fare, per-kilometre rate, per-minute rate and minimum in the same row.
3. The **Matriz de precios** summarizes tricycles, motorcycles and cars. It uses a page of rules without the service filter. If you see a dash (—) or a different price, look up the rule in the table and check the other pages. The matrix may show a rule from another zone.
4. In **Ajustes**, open **Tasa de cambio**. **Tasa actual** shows how many CUP equal one US dollar. Check **Fuente** and **Actualizado**. **Desactualizado** means the reading is more than 24 hours old. Check **Historial de tasas** and reload the page before relying on that figure.

Prices keep a reference value in US dollars, so their CUP equivalent can change. Only a super admin can save changes to service types and pricing rules. When checking the rate, avoid **Establecer tasa**. Confirming a change affects new rides and top-ups.
