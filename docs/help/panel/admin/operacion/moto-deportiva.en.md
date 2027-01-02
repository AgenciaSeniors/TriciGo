---
{
  "title": "Check whether riders can request Moto Deportiva",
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

The panel is only in Spanish. Buttons and sections appear here as you will see them.

Only a **Superadministrador** can open **Moto Deportiva**. Check two things before changing any settings.

1. Look for **Tarjeta quitada de la app**. When this badge appears, the card is hidden in both the app and the website. Riders cannot request the service and notices stop. Subscribers stay on the list.
2. Check **Estado**. With the card visible, riders can request the service when it shows **Disponible**. **Activada · ninguna moto deportiva libre en línea** means no sport motorbike is online and free right now: activating the service again does not change that. Without approved sport motorbikes the card does not show in the app.

## Change what riders see

- **Desactivar** stops requests. If the card is visible, it remains visible with the service unavailable. **Quitar tarjeta de la app** hides it on the website too.
- **Activar** and **Poner tarjeta en la app** are separate controls. Either action may send a notice to subscribers. Read the message and check the subscriber count before confirming. If you were only checking the status, select **Cancelar**.

## Review sport motorbikes and activity

Pilots are no longer added by phone. Drivers mark their motorbike as sport when they add or edit it, and the mark is reviewed in the queue of vehicles to review, on the vehicle's card. Under **Motos deportivas** you see each one with its driver: **Aprobada** gets Moto Deportiva requests besides motorbike ones, and **Por revisar** leads to that queue.

Under **Métricas**, choose 7, 30 or 90 days. **Horas con el piloto en línea** counts drivers with an approved sport motorbike and uses only the last 30 days of data.
