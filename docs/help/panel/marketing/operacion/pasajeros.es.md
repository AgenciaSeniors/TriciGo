---
{
  "title": "Distinguir registros de pasajeros y viajes completados",
  "date": "2026-12-23",
  "audience": "panel/marketing",
  "features": [
    "panel-customers"
  ],
  "screens": [
    "apps/admin/src/app/users/page.tsx",
    "apps/admin/src/app/users/[id]/page.tsx"
  ]
}
---

1. Abre **Usuarios** y elige **Pasajeros**. Pulsa **Filtros** y usa **Desde** y **Hasta** para acotar la fecha de registro en Cuba. Este filtro no limita las fechas de los viajes de la ficha.
2. Abre una fila y comprueba **Alta** y **Cuenta activa** en **Datos**. En **Viajes como pasajero**, compara **Pedidos**, **Completados** y **Cancelados**. Una solicitud pendiente puede contar solo en el primer total.
3. Si aparece **Ver ficha de conductor**, la persona también tiene un perfil para conducir. Puede seguir en la pestaña de pasajeros y quedar fuera de las campañas para pasajeros.

Esta ficha es solo de consulta. **Movimientos de billetera** y **Gastado en viajes** siempre dicen **No disponible** para marketing: no es un error. Tampoco verás transferencias ni acciones de bloqueo.

**Exportar CSV** reúne solo la página cargada. Figurar en el directorio no equivale a aceptar novedades.
