---
{
  "title": "Check the apology coupon before contacting a rider who found no driver",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-missed"
  ],
  "screens": [
    "apps/admin/src/app/missed-rides/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Pasajeros sin conductor**. In **Por contactar**, the period applies to the last request that found no driver. In **Contactados**, it applies to the last recorded contact. Select **Todo** to include older dates.
2. Check **Cupón de disculpa** and the rider’s **Estado**. A rider still awaiting contact may already have an automatic coupon. Each confirmed phone number can receive only one. If the check fails, select **Volver a cargar el cupón**. This also refreshes the rider list. An error leaves the status of the coupon unknown. Wait for the result before suggesting another discount.
3. If there is no active coupon and you need to set one up, select **Crearlo en Promociones** and then **Nueva promoción**. Tick **Cupón de disculpa** and also **Activa**: without it, the messages keep going out with no discount. The coupon is private and is not limited to the first ride. Once it is created, you can no longer change the **Cupón de disculpa** option.

## Before opening WhatsApp

Select **Escribir por WhatsApp** only when you are ready to contact this rider. The panel records the contact and may grant a coupon before you send the message. If the browser blocks the tab, select **Abrir WhatsApp** to continue with the same message.

Review the draft in WhatsApp before sending it. Avoid promising a discount if the message omits it. A valid coupon applies automatically to the next eligible ride the rider pays for without entering another code.
