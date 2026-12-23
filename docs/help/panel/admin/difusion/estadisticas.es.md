---
{
  "title": "Comparar viajes completados por fecha de solicitud y de aceptación",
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

1. En **Crecimiento**, abre **Embudo de conversión**. Elige 7, 30 o 90 días si quieres incluir hoy. Para revisar de lunes a domingo sin incluir la semana en curso, elige **Última semana completa**. Las fechas siguen la hora de Cuba.
2. En **Resumen numérico**, compara **Solicitudes creadas** con **Aceptaciones registradas**. Si alguien pidió un viaje el domingo y un chofer lo aceptó el lunes, la solicitud cuenta en una semana y la aceptación en la siguiente.
3. En **Resultados de cada cohorte**, busca **Completadas de los pedidos creados** para saber cuántos pedidos del período terminaron en viaje. Vuelve a la tabla de arriba para revisar los viajes que los choferes aceptaron en esas fechas. Consulta **Completadas de las aceptadas**.

**No disponible** sale siempre en la columna **Conversión** de **Solicitudes creadas** y **Aceptaciones registradas**, y en **Comparación con Pulse sin cuentas de prueba**: ahí no hay nada que esperar. En las otras filas significa que no hubo pedidos o aceptaciones para calcular el porcentaje. Si falla la carga, pulsa **Reintentar**. Al pasar a **Rendimiento de códigos**, recuerda que el período del embudo no se aplica allí. En **Códigos de origen**, cada fila reúne los registros acumulados con ese código.

El historial de un código no garantiza que el descuento siga disponible. Por ahora, evita adjuntar códigos a campañas.

## Si faltan cifras en Rendimiento de códigos

En **Códigos promo** o **Códigos de referido**, si ves **No pudimos cargar los datos**, pulsa **Reintentar** en esa pestaña. Deja las cifras pendientes hasta que termine la consulta. Mientras tanto, puedes consultar la otra pestaña si cargó bien.

Si aparece **Sin códigos promo** o **Sin referidos todavía**, la consulta terminó sin resultados. En **Códigos de origen**, **No pudimos cargar los códigos de origen** se resuelve también con **Reintentar**, y **Sin códigos de origen** significa que todavía no se creó ninguno.
