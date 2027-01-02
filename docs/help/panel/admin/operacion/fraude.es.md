---
{
  "title": "Validar una alerta de fraude y comprobar su cierre",
  "date": "2026-12-19",
  "audience": "panel/admin",
  "features": [
    "panel-fraud"
  ],
  "screens": [
    "apps/admin/src/app/fraud/page.tsx"
  ]
}
---

1. Abre **Antifraude** y selecciona **Sin resolver**. Espera a que aparezca la tabla. Cada filtro muestra hasta 100 alertas, de la más reciente a la más antigua. El contador solo incluye las pendientes de esa lista.
2. Comprueba la persona, el **Tipo**, la **Severidad** y la **Fecha**. Amplía la ventana si falta la fecha. Lee **Detalles** y, si aparece, despliega **Datos de la alerta**. Un aviso de datos recortados indica que solo ves parte del registro.
3. Si terminaste la revisión, pulsa **Resolver** en la fila pendiente. En **Nota de resolución** puedes resumir lo que comprobaste. Revisa la nota antes de pulsar **Marcar como resuelto**.
4. Espera el aviso de confirmación y comprueba que la fila sale de **Sin resolver**. En **Todas**, una alerta cerrada figura como **Resuelto** si sigue entre las últimas 100. El cierre solo afecta a la alerta. El saldo y el acceso a la cuenta se mantienen.

El contador se oculta mientras carga la tabla o si falla la consulta. Si aparece un error, pulsa **Reintentar**. Si en **Todas** ves 100 alertas y ninguna pendiente, el contador también se oculta. Abre **Sin resolver** para comprobar si quedan alertas anteriores. Si la alerta corresponde a tu propia cuenta, pide a otra persona del equipo que la revise.
