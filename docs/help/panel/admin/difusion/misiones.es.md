---
{
  "title": "Comprobar cuándo empieza una misión y qué recompensa ofrece",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-quests"
  ],
  "screens": [
    "apps/admin/src/app/quests/page.tsx"
  ]
}
---

Las misiones están congeladas: puedes consultarlas y desactivar las que sigan activas, pero no crear una nueva ni volver a activar otra. Todavía nada paga la recompensa, así que el importe que muestra la pantalla no garantiza el pago al conductor.

1. En **Crecimiento**, abre **Misiones** y selecciona **Todas**. Busca el título en español. Si la lista no carga, usa **Reintentar**.
2. Compara **Tipo** con **Objetivo**. Por ejemplo, si el tipo es **Número de viajes** y el objetivo es 10, la meta es completar 10 viajes. **Recompensa** muestra el importe en CUP.
3. Comprueba las dos fechas de **Periodo**. Si faltan columnas, amplía la ventana. Una misión que empieza mañana puede aparecer hoy como **Activa**.
4. Usa **Activas**, **Inactivas** o **Expiradas** para filtrar la página actual. Si aparece **Sin misiones**, vuelve a **Todas** y revisa las demás páginas. El panel carga hasta 20 misiones por página.

El último día cuenta entero, con la hora de Cuba: el panel muestra **Expirada** desde el día siguiente. La app del conductor puede dejar de mostrar la misión ese último día desde las 20:00. Comprueba la fecha de cierre antes de responder al conductor.

**Desactivar** pide confirmación, porque por ahora no podrás activarla otra vez. La misión deja de verse en la app del conductor y el avance de cada conductor se conserva. Si lees **Esa misión ya no existe**, alguien la borró mientras tanto y la lista se actualiza sola. Para consultar el estado, basta con leer la fila.
