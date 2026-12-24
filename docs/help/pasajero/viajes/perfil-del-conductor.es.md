---
{
  "title": "Consultar el perfil del conductor de un viaje",
  "date": "2026-12-23",
  "audience": "pasajero",
  "features": [
    "driver-profile"
  ],
  "screens": [
    "apps/client/app/driver-profile/[userId].tsx",
    "apps/web/src/app/driver-profile/[userId]/page.tsx",
    "apps/client/app/ride/[id].tsx",
    "apps/web/src/app/track/[id]/page.tsx"
  ]
}
---

1. En la app, toca la tarjeta del conductor durante el viaje. También puedes abrir el detalle de un viaje anterior y tocar **Ver perfil del conductor** si aparece.
2. Revisa la valoración, las reseñas recientes y los datos del vehículo. En un viaje anterior puede aparecer el vehículo que el conductor usa ahora, aunque haya usado otro en ese viaje. Si falla la carga, toca **Reintentar**.
3. Durante el viaje puedes usar **Chat** si aparece. Para **Llamar** hace falta un número disponible. Cuando termina el viaje, el perfil deja de ofrecer esas dos opciones.

En la web, inicia sesión y abre el seguimiento del viaje. Si la tarjeta de **Tu conductor** tiene enlace, ábrela para leer las **Reseñas recientes**.

## Informar de un problema

Espera a que termine el viaje, abre el perfil desde ese viaje y toca **Reportar un problema**. Se abre el formulario de disputa. Mientras el viaje sigue en curso, o si se canceló, ese formulario no se puede enviar. En ese caso, [escribe a soporte](../ayuda/contacto.es.md).
