---
{
  "title": "Verificar una promoción y resolver un referido pendiente",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-offers"
  ],
  "screens": [
    "apps/admin/src/app/referrals/page.tsx",
    "apps/admin/src/app/promotions/page.tsx"
  ]
}
---

1. En **Promociones**, comprueba el **Código**, el descuento, el **Estado** y los **Usos**. **Programada** todavía no empieza, **Vencida** ya terminó y **Sin usos** agotó sus canjes. Marketing puede crear y activar promociones sin tu aprobación, así que revisa también las que ya están activas. **Pendiente de aprobación** solo puede salir en una promoción antigua: lee las condiciones antes de usar **Aprobar y activar**. Si la versión cambió, lee la nueva antes de volver a decidir.
2. En **Referidos**, selecciona **Pendientes**. Un referido queda ahí hasta que la persona invitada completa su primer viaje. Entonces el bono se paga solo. Los indicadores de arriba se calculan por separado y conservan su alcance al filtrar.
3. Usa **Premiar** solo si hay que pagar un referido a mano. Mientras está pendiente, la fila muestra lo que se pagaría hoy. Al pulsar **Premiar**, el panel vuelve a pedir el importe al servidor y dice cuánto recibe cada persona. Si algo cambia antes de que confirmes, te lo pregunta otra vez. El panel no deja pagar dos veces por el mismo teléfono.
4. **Invalidar** descarta el referido de forma irreversible. Verifica el estado tras actualizar la lista.

**Cruzado** marca las dos invitaciones cuando dos personas se invitaron entre sí. El panel no invalida ninguna por su cuenta. **¿Viajó?** cuenta los viajes completados de la persona invitada, sin los que hizo con quien la invitó. Los días pendientes son períodos completos de 24 horas. Revisa las dos cosas antes de premiar.

Cambiar los montos solo afecta los próximos pagos. Si una confirmación falla, vuelve a consultar el estado antes de repetirla.
