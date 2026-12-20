---
{
  "title": "Comprobar si los pasajeros pueden pedir Moto Deportiva",
  "date": "2026-12-18",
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
2. Consulta **Estado**. Con la tarjeta visible, el servicio se puede pedir cuando figura **Disponible**. Si aparece **Ocupada** o **Activada · piloto desconectado**, activar el servicio otra vez no libera a un piloto.

## Cambiar lo que ve el pasajero

- **Desactivar** deja el servicio fuera de uso. Si la tarjeta sigue visible, se muestra sin disponibilidad. **Quitar tarjeta de la app** la oculta también en la web.
- **Activar** y **Poner tarjeta en la app** son acciones distintas. Ambas pueden enviar avisos a las personas suscritas. Lee el mensaje y comprueba cuántas personas están suscritas antes de confirmar. Si solo querías consultar el estado, pulsa **Cancelar**.

## Revisar pilotos y actividad

En **Pilotos**, comprueba la lista antes de agregar a alguien. Usa el teléfono confirmado de un conductor aprobado con moto activa. Al pulsar **Agregar**, el cambio se aplica directamente. Mientras esté en la lista, solo recibirá ofertas de Moto Deportiva.

En **Métricas** puedes elegir 7, 30 o 90 días. **Horas con el piloto en línea** solo dispone de datos de los últimos 30 días.
