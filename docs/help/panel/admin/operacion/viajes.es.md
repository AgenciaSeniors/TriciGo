---
{
  "title": "Comprobar qué se cobró en un viaje o una cancelación",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-rides"
  ],
  "screens": [
    "apps/admin/src/app/rides/page.tsx",
    "apps/admin/src/app/rides/[id]/page.tsx"
  ]
}
---

1. En **Operación**, abre **Viajes**. Escribe el código de ocho caracteres con el signo # delante. Para buscar por fecha, pulsa **Filtros** y usa **Desde** y **Hasta** con el día en que se pidió el viaje en Cuba, aunque haya terminado al día siguiente.
2. Abre la fila y compara **Origen**, **Destino** y **Método de pago**. Revisa el encabezado de la ficha. **Estimado** es una previsión. En un viaje terminado, busca **Total cobrado**. Una cancelación dice **No se cobró nada**. **Tarifa de cancelación** solo sale en viajes antiguos, de cuando se cobraba por cancelar.
3. Si hay un **Desglose de tarifa**, comprueba si aparecen **Descuento**, **Espera** o **Propina** antes de atribuir la diferencia a un error.

Para investigar un importe, quédate en la ficha. Si tienes el viaje asignado, entrar en **Asistir** registra que lo abriste y detiene el relevo automático. Una diferencia entre el estimado y el cobro necesita revisión antes de considerar un ajuste.
