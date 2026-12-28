---
{
  "title": "Revisar una propuesta de reembolso en una disputa",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-disputes"
  ],
  "screens": [
    "apps/admin/src/app/disputes/page.tsx"
  ]
}
---

1. En el menú, abre **Disputas** y elige **Escaladas**. Abre el caso y compara **Versión del pasajero** con **Versión del conductor**. **Viaje** solo muestra un código: busca sus 8 primeros caracteres en **Viajes** para ver el viaje y lo que se cobró.
2. En **Reembolso propuesto**, revisa el tipo, el monto y la justificación. **Reembolsar lo sugerido** paga ese monto al momento en la billetera del pasajero, sin pedir confirmación. Úsalo solo si apruebas la propuesta.
3. Para resolver el caso desde el formulario, revisa **Tipo de resolución**. Al abrirlo aparece **Reembolso total** con el monto vacío. Escríbelo en **Monto de reembolso (TriciCoin)**: si lo dejas vacío, el caso se cierra a favor del pasajero sin devolverle nada.
4. Explica la decisión en **Notas de resolución**. El pasajero lee ese texto en la app y en la web: no pongas datos internos. Después pulsa **Resolver**. Para denegar sin reembolso, elige **Sin acción / denegar** y pulsa **Denegar**.

La propuesta y el formulario son dos vías para resolver el mismo caso. Si pagas la propuesta, el pasajero lee la justificación que escribió el operador. Si el monto cambió o la respuesta se interrumpe, comprueba el estado y el pago antes de repetir la acción.
