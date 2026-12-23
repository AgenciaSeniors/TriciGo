---
{
  "title": "Consultar el perfil del conductor de un viaje",
  "date": "2026-12-18",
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
2. Revisa la valoración y los datos disponibles del vehículo. En un viaje anterior puede aparecer el vehículo actual del conductor, aunque haya usado otro en ese viaje. Si falla la carga, toca **Reintentar**.
3. Durante el viaje puedes usar **Chat** si aparece. Para **Llamar** hace falta un número disponible. Cuando se termina el viaje, el perfil deja de ofrecer esas dos opciones.

Para informar de un problema, abre el perfil desde el viaje correspondiente y toca **Reportar un problema**. Según las opciones disponibles, se abre el formulario de disputa o la ayuda para ese viaje.

En la web, inicia sesión y abre el seguimiento del viaje. Si la tarjeta de **Tu conductor** tiene enlace, ábrela para leer las **Reseñas recientes**.
