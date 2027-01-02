---
{
  "title": "Take a dispute and propose a refund",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-disputes"
  ],
  "screens": [
    "apps/admin/src/app/disputes/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. In the menu, open **Disputas** and choose **En revisión**. When the driver answers, the dispute moves there by itself. If you see **Asignármela**, nobody has taken it: select it to handle it yourself.
2. **Abiertas** holds the ones the driver has not answered yet. If you take or escalate one, the driver can no longer answer from the app. Give them time before you select **Asignármela**.
3. To leave a note for the team, use **Notas internas** and select **Guardar notas**. To decide the case, choose the **Tipo de resolución** and explain the reason in **Notas de resolución**. The rider can read that text.
4. To deny it without paying, choose **Sin acción / denegar** and select **Denegar**. **Advertencia emitida** also closes the case without a payment and only records the outcome: the driver does not get a separate warning.

## Propose a refund

Choose a refund or a credit and write a whole amount above zero that is not higher than the final fare. This screen does not show the fare: search for the first 8 characters of **Viaje** in **Viajes** and see how much was charged.

Use 5 to 1,000 characters to explain the reason, without internal details: if the proposal is paid, the rider reads it. Select **Escalar con monto sugerido**.

Look for the dispute under **Escaladas** and check **Reembolso propuesto**. Only an administrator can authorize the payment. While a proposal is pending, do not send another one.
