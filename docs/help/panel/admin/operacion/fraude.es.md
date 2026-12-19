---
{
  "title": "Validar una alerta de fraude y comprobar su cierre",
  "date": "2026-12-18",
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

Si la tabla muestra un error, pulsa **Reintentar** antes de dar la revisión por terminada, aunque el contador indique cero. Si la alerta corresponde a tu propia cuenta, pide a otra persona del equipo que la revise.
