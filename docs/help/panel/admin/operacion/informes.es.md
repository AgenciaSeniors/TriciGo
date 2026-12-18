---
{
  "title": "Comparar pedidos e ingresos y revisar el CSV",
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

1. En **Sistema**, abre **Reportes**. En **Elige el período**, selecciona 7, 30 o 90 días. El intervalo incluye hoy y agrupa los pedidos por la fecha en que se hicieron, en hora de Cuba.
2. En **Tendencia de ingresos**, consulta la suma de las tarifas finales en CUP de los viajes completados. **Viajes por tipo de servicio** y **Viajes por método de pago** muestran el desglose de esos viajes. La comisión de TriciGo se calcula aparte.
3. Usa **Exportar CSV** para revisar los pedidos de todos los estados. Si el panel indica que hay más de 5000 viajes, reduce el período. Revisa la columna **Prueba** antes de comparar el archivo con los gráficos. Un «Sí» puede corresponder al pasajero o al conductor. Cuando el panel indica **Sin cuentas de prueba**, los gráficos excluyen los pedidos de pasajeros de prueba.
4. Para comparar semanas completas, abre **Pulso del lanzamiento** en **Panorama**. Elige 4, 8 o 12 semanas. Las tarjetas comparan la última semana de lunes a domingo con la anterior. En **Semana a semana**, la fila **en curso** sigue cambiando.

Si falla una consulta, pulsa **Reintentar** en la sección afectada. Las cifras de **Estado actual** se consultan por separado y se mantienen al cambiar el período.
