---
{
  "title": "Revisar los pedidos que quedaron sin conductor",
  "date": "2026-12-23",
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

1. En **Panorama**, abre **Pulso del lanzamiento** y elige 4, 8 o 12 semanas. Comprueba las fechas de la última semana completa, de lunes a domingo en Cuba. En **Semana a semana**, deja fuera de la comparación la fila **en curso**.
2. Busca **% sin conductor**. El panel ya lo calcula: son los pedidos cancelados de **Sin oferta** y **Sin aceptar** entre todos los pedidos de la semana. En el primer caso, ningún conductor recibió la oferta. En el segundo, se enviaron ofertas y nadie aceptó.
3. En la tarjeta **Horas sin nadie**, mira también cuántas horas se midieron. El porcentaje indica en qué parte de esas horas no había conductores en línea. Si dice **No disponible**, esa semana no tiene mediciones. En la tabla, eso se ve como una raya (—) en **% horas sin nadie**.
4. En **Sistema**, abre **Reportes** y elige 7, 30 o 90 días. **Horas pico** muestra el promedio de pedidos por hora de creación en La Habana, incluidas las horas sin pedidos. Los últimos 7 días incluyen hoy y pueden abarcar partes de dos semanas.

Para consultar la disponibilidad de ahora, busca **Utilización de conductores** en **Estado actual**. Si esa sección falla, pulsa **Reintentar** antes de informar que no hay conductores disponibles.
