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

1. En **Promociones**, comprueba el **Código**, el descuento, el **Estado** y los **Usos**. **Programada** todavía no empieza, **Vencida** ya terminó y **Sin usos** agotó sus canjes. Si ves **Pendiente de aprobación**, revisa las condiciones antes de usar **Aprobar y activar**. Si la versión cambió, lee la nueva antes de volver a decidir.
2. En **Referidos**, selecciona **Pendientes**. Comprueba quién invitó, a quién y el bono de esa fila. Los indicadores de arriba se calculan por separado y conservan su alcance al filtrar.
3. Para una invitación válida que corresponda pagar, selecciona **Premiar**. El panel pide el importe al servidor en ese momento y dice cuánto recibe cada persona. Si cambia antes de que confirmes, te lo pregunta otra vez. **Invalidar** descarta el referido de forma irreversible. Verifica el estado tras actualizar la lista.

**Cruzado** marca las dos invitaciones cuando dos personas se invitaron entre sí. El panel no invalida ninguna solo. **¿Viajó?** cuenta los viajes completados de la persona invitada, sin los que hizo con quien la invitó. Los días pendientes son períodos completos de 24 horas. Revisa las dos antes de premiar.

**Montos de referidos (CUP)** define los próximos pagos. Cambiar los montos y resolver un referido son operaciones distintas. Si una confirmación falla, vuelve a consultar el estado antes de repetirla.
