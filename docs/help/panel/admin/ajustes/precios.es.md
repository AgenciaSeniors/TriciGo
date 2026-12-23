---
{
  "title": "Consultar la tarifa de un servicio y la tasa de cambio",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-pricing"
  ],
  "screens": [
    "apps/admin/src/app/settings/exchange-rate/page.tsx",
    "apps/admin/src/app/settings/pricing/page.tsx",
    "apps/admin/src/app/settings/service-types/page.tsx"
  ]
}
---

1. En **Ajustes**, abre **Tipos de servicio**. Busca el servicio y comprueba **Estado** y **Pasajeros**. **Editar** abre una ventana con sus precios: un campo vacío o con decimales no se guarda. **Desactivar** pregunta antes: nadie podrá pedir ese vehículo, y los viajes ya pedidos no se podrán aceptar ni cobrar hasta que lo vuelvas a activar. Si ves **Sigue el precio de la moto** en los envíos en bicicleta, consulta también las tarifas de moto.
2. Vuelve a **Ajustes** y abre **Reglas de tarifa**. Selecciona el servicio. En la tabla, revisa **Zona**, **Horario**, los días que aparecen y **Activo**. Compara la tarifa base, el precio por kilómetro, el precio por minuto y el mínimo en la misma fila.
3. La **Matriz de precios** resume triciclo, moto y auto. La matriz toma sus filas de una página sin filtrar por servicio. Si ves una raya (—) o el precio difiere, busca la regla en la tabla y revisa las demás páginas. La matriz puede mostrar una regla de otra zona.
4. En **Ajustes**, abre **Tasa de cambio**. **Tasa actual** indica cuántos CUP equivalen a un dólar. Comprueba **Fuente** y **Actualizado**. Si ves **Desactualizado**, el dato tiene más de 24 horas. Consulta **Historial de tasas** y vuelve a cargar la página antes de usar la cifra.

Los precios guardan una referencia en dólares, por eso su equivalente en CUP puede cambiar. Solo un superadministrador puede guardar cambios en los tipos de servicio y las reglas. Para consultar la tasa evita **Establecer tasa**. Confirmar un cambio afecta los viajes nuevos y las recargas.
