---
{
  "title": "Averiguar por qué un conductor no recibe ofertas o aprobar su registro",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-drivers"
  ],
  "screens": [
    "apps/admin/src/app/drivers/page.tsx",
    "apps/admin/src/app/drivers/[id]/page.tsx",
    "apps/admin/src/app/incomplete-drivers/page.tsx",
    "apps/admin/src/app/driver-cancellations/page.tsx"
  ]
}
---

1. Abre **Conductores** y busca por teléfono o matrícula. Si ves **Registro sin terminar**, la persona todavía no envió la solicitud y por eso no recibe ofertas. Abre su fila y mira **Documentos**: **Sin foto** es que falta, **Pendiente de revisión** es que nadie lo revisó y **Rechazado** es que tiene que subirlo otra vez.
2. Si figura como **Aprobado**, quita los demás filtros y prueba **En línea ahora**. Este filtro exige una señal reciente de la aplicación. **Conectado en los últimos 7 días** también incluye a quien ya se desconectó.
3. En la misma fila, **En descanso** quiere decir que pausó el turno. **Solo mensajería** quiere decir que no recibe viajes de pasajeros. En su ficha, en **Vehículos**, tiene que haber uno **Aprobado** con la marca **Con este trabaja**.
4. En **Cancelaciones de conductores**, las más recientes salen primero. Si la persona está en **Conductores que más cancelan**, pulsa su nombre para ver solo las suyas. «Sin ofertas hasta» con una fecha y una hora quiere decir que la pausa sigue. «Pausa de» y unos minutos quiere decir que ya terminó.

Una cancelación por sí sola no prueba que haya una pausa. **Marcar revisada** solo registra la revisión. **Quitar pausa** termina la pausa en el momento, sin pedir confirmación, y el conductor vuelve a recibir ofertas. No uses ninguna de las dos para probar.

## Aprobar a un conductor

1. En su ficha, abre cada archivo de **Documentos**. Los obligatorios dependen del tipo de vehículo. Si un archivo está bien, pulsa **Verificar**. Si no, pulsa **Rechazar**, elige los motivos y pulsa **Confirmar rechazo**: al conductor le llega un aviso con lo que debe corregir.
2. **Aprobar** se enciende cuando todos los obligatorios están verificados. Mientras tanto, debajo del botón dice cuántos van. Para rechazar la solicitud completa, abre **Más acciones**, elige **Rechazar** y escribe el motivo.

La primera aprobación también acredita el bono del conductor. El mensaje que sale al aprobar dice si se pudo. Si pide cargarlo a mano, o si hace falta ajustar un saldo, pásalo a un administrador.
