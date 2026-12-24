---
{
  "title": "Comprobar por qué una persona no puede usar su cuenta",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-customers"
  ],
  "screens": [
    "apps/admin/src/app/users/page.tsx",
    "apps/admin/src/app/users/[id]/page.tsx"
  ]
}
---

1. Abre **Usuarios** y busca por teléfono, nombre o correo en **Todos**. Si hay varias coincidencias, revisa **Rol** y **Registrado** antes de abrir la fila. Amplía la ventana si falta la fecha.
2. En **Estado**, distingue **Bloqueado** de **Activo**. Si está bloqueada, abre la ficha: el aviso rojo y la sección **Bloqueos y decisiones** dicen quién bloqueó la cuenta, cuándo y por qué. Para devolver el acceso, pulsa **Desbloquear usuario** y escribe el motivo.
3. Si la cuenta está activa, comprueba si el problema es para conducir. Cuando aparezca **Ver ficha de conductor**, revisa también ese perfil.
4. Contrasta **Información personal** con el caso. Para comprobar actividad reciente, revisa los viajes de la ficha. En **Estadísticas**, **Total gastado** siempre dice **No disponible** porque el panel no calcula ese dato.

Bloquear también pide un motivo. Si la persona tiene un viaje pedido, ese viaje sigue abierto. Para cancelarlo, marca **Cancelar también el viaje que pidió. Se cancela sin cobro.** No bloquees una cuenta para probar el acceso.

Un superadministrador se ocupa de los bloqueos del equipo y los cambios de nivel. Pide a un administrador que revise cualquier ajuste de saldo.
