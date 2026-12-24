---
{
  "title": "Check whether riders can request Moto Deportiva",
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

The panel is only in Spanish. Buttons and sections appear here as you will see them.

Only a **Superadministrador** can open **Moto Deportiva**. Check two things before changing any settings.

1. Look for **Tarjeta quitada de la app**. When this badge appears, the card is hidden in both the app and the website. Riders cannot request the service and notices stop. Subscribers stay on the list.
2. Check **Estado**. With the card visible, riders can request the service when it shows **Disponible**. If it shows **Ocupada** or **Activada · piloto desconectado**, activating the service again will not free up a pilot.

## Change what riders see

- **Desactivar** stops requests. If the card is visible, it remains visible with the service unavailable. **Quitar tarjeta de la app** hides it on the website too.
- **Activar** and **Poner tarjeta en la app** are separate controls. Either action may send a notice to subscribers. Read the message and check the subscriber count before confirming. If you were only checking the status, select **Cancelar**.

## Review pilots and activity

Under **Pilotos**, check the list before adding anyone. Use the confirmed phone number of an approved driver with an active motorcycle. Selecting **Agregar** applies the change immediately. While listed, that driver receives only Moto Deportiva offers.

Under **Métricas**, choose 7, 30 or 90 days. **Horas con el piloto en línea** uses only the last 30 days of data.
