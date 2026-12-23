---
{
  "title": "Check documents and request a correction",
  "date": "2026-12-18",
  "audience": "panel/operador",
  "features": [
    "panel-vehicles"
  ],
  "screens": [
    "apps/admin/src/app/vehicle-review/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Vehículos en revisión**. Choose **Reintentar** if the list fails to load. If cards remain visible after a refresh warning, choose **Recargar** before deciding.
2. On each card, check **Foto del vehículo** and **Circulación**. For **Sin chapa**, check **Circulación o factura de compra**. If you see **No se pudo cargar**, reload the page before assuming a document is missing.
3. If the documents are correct, select **Aprobar**. If something is missing, use **Rechazar**. Write a clear reason of at least three characters, such as “The plate is unreadable in the photo.” The driver will see this text. Confirm with **Rechazar vehículo**.
4. If **Confirmar chapa** is the only decision offered, the vehicle is already approved. Compare the plate with the registration before confirming it. Leave the card pending if in doubt.
