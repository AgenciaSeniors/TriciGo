---
{
  "title": "Revisar una alerta pendiente y dejar constancia del resultado",
  "date": "2026-12-19",
  "audience": "panel/operador",
  "features": [
    "panel-fraud"
  ],
  "screens": [
    "apps/admin/src/app/fraud/page.tsx"
  ]
}
---

1. En **Antifraude**, abre **Sin resolver**. El contador se oculta mientras carga la tabla o si falla la consulta. Si aparece un error, pulsa **Reintentar**.
2. Comprueba a quién corresponde la alerta. Revisa el **Tipo**, la **Severidad** y los **Detalles**. Si ves **Datos de la alerta**, ábrelos para consultar la información adicional. Si la alerta es tuya, deja que otra persona del equipo la revise.
3. Pulsa **Resolver** solo cuando tengas un resultado. Puedes escribir lo que comprobaste en **Nota de resolución**. Si todavía faltan datos, pulsa **Cancelar** y la alerta seguirá pendiente.
4. Verifica que la nota corresponda a esa fila y pulsa **Marcar como resuelto**. Espera la confirmación. Si alguien ya la resolvió, revisa la lista actualizada antes de pasar a otra alerta.

Cada filtro trae hasta 100 alertas recientes. El contador de **Todas** solo suma las pendientes de esas filas. Si en **Todas** ves 100 alertas y ninguna pendiente, el contador también se oculta. Abre **Sin resolver** para comprobar si quedan alertas anteriores.
