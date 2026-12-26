---
{
  "title": "Compare requests and fare revenue and check the CSV",
  "date": "2026-12-18",
  "audience": "panel/admin",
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

1. Under **Sistema**, open **Reportes**. Use **Elige el período** to select 7, 30 or 90 days. The range includes today and groups requests by the date they were placed in Cuba.
2. **Tendencia de ingresos** adds up final fares in CUP for completed rides. **Viajes por tipo de servicio** and **Viajes por método de pago** break down those completed rides. TriciGo calculates its commission separately.
3. Choose **Exportar CSV** to review requests in every status. If the panel reports more than 5,000 rides, shorten the period. Check the **Prueba** column before comparing the file with the charts. “Sí” can refer to either the rider or the driver. When the panel says **Sin cuentas de prueba**, the charts exclude requests from test riders.
4. To compare full weeks, open **Pulso del lanzamiento** under **Panorama**. Choose 4, 8 or 12 weeks. The cards compare the most recent full Monday-to-Sunday week with the previous one. In **Semana a semana**, the row marked **en curso** is still changing.

If a section fails to load, select **Reintentar** there. **Estado actual** loads separately and stays the same when you change the period.
