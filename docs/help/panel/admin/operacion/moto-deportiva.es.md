---
{
  "title": "Comprobar si los pasajeros pueden pedir Moto Deportiva",
  "date": "2026-12-25",
  "audience": "panel/admin",
  "features": [
    "panel-sport"
  ],
  "screens": [
    "apps/admin/src/app/moto-deportiva/page.tsx"
  ]
}
---

Solo el rol **Superadministrador** puede abrir **Moto Deportiva**. Para comprobar la disponibilidad, revisa estos dos datos antes de cambiar nada.

1. Busca el aviso **Tarjeta quitada de la app**. Si aparece, la tarjeta está oculta en la app y en la web. Nadie puede pedir el servicio y no salen avisos. Las personas suscritas siguen en la lista.
2. Consulta **Estado**. Con la tarjeta visible, el servicio se puede pedir cuando figura **Disponible**. **Activada · ninguna moto deportiva libre en línea** quiere decir que ahora no hay ninguna moto deportiva conectada y libre: activar el servicio otra vez no cambia eso. Sin motos deportivas aprobadas, la tarjeta no aparece en la app.

## Cambiar lo que ve el pasajero

- **Desactivar** deja el servicio fuera de uso. Si la tarjeta sigue visible, se muestra sin disponibilidad. **Quitar tarjeta de la app** la oculta también en la web.
- **Activar** y **Poner tarjeta en la app** son acciones distintas. Ambas pueden enviar avisos a las personas suscritas. Lee el mensaje y comprueba cuántas personas están suscritas antes de confirmar. Si solo querías consultar el estado, pulsa **Cancelar**.

## Revisar motos deportivas y actividad

Ya no se agregan pilotos por teléfono. Los choferes marcan su moto como deportiva al agregarla o editarla, y la marca se revisa en la cola de vehículos por revisar, en la tarjeta del vehículo. En **Motos deportivas** ves cada una con su chofer: **Aprobada** recibe pedidos de Moto Deportiva además de los de moto, y **Por revisar** lleva a esa cola.

En **Métricas** puedes elegir 7, 30 o 90 días. **Horas con el piloto en línea** cuenta a los choferes con una moto deportiva aprobada y solo dispone de datos de los últimos 30 días.
