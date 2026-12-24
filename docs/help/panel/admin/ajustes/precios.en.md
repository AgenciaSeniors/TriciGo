---
{
  "title": "Check a service fare and the exchange rate",
  "date": "2026-12-23",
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

1. In **Ajustes**, open **Tipos de servicio**. Find the service and check **Estado** and **Pasajeros**. **Editar** opens a window with its prices: an empty field or one with decimals is not saved. **Desactivar** asks first: nobody can request that vehicle, and rides already requested cannot be accepted or charged until you turn it back on. If bicycle delivery shows **Sigue el precio de la moto**, check the motorcycle fares too.
2. Return to **Ajustes** and open **Reglas de tarifa**. Select the service. In the table, check **Horario**, any listed days and **Activo**. Compare the base fare, per-kilometre rate, per-minute rate and minimum in the same row.
3. The **Matriz de precios** sums up the base fare and per-kilometer rate for tricycles, motorcycles and cars. It uses a single page of rules, without the service filter. It also does not tell apart an inactive rule or one that applies only on certain days. If you see a dash (—) or a different price, go by the table and check the other pages.
4. In **Ajustes**, open **Tasa de cambio**. **Tasa actual** shows how many CUP equal one US dollar. Check **Fuente** and **Actualizado**. **Desactualizado** means the reading is more than 24 hours old. Check **Historial de tasas** and reload the page before relying on that figure.

Prices keep a reference value in US dollars, so their CUP equivalent can change. Only a super admin can save changes to service types and pricing rules. Any admin can change the exchange rate, so avoid **Establecer tasa** when you are only checking it. A change affects new rides and top-ups, and that night the wallet balances too.
