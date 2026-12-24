---
{
  "title": "Check a promotion and review a pending referral",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-offers"
  ],
  "screens": [
    "apps/admin/src/app/referrals/page.tsx",
    "apps/admin/src/app/promotions/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. In **Promociones**, check the **Código**, the discount, the **Estado** and the **Usos**. **Programada** has not started, **Vencida** has ended and **Sin usos** has no uses left. Marketing can create and activate promotions without your approval, so check the ones that are already active too. **Pendiente de aprobación** can only appear on an old promotion: read the terms before you use **Aprobar y activar**. If the version changed, read the new one before you decide again.
2. In **Referidos**, select **Pendientes**. A referral stays there until the invited person completes their first ride. Then the bonus is paid by itself. The figures at the top are calculated separately and keep their scope when you filter.
3. Use **Premiar** only if a referral has to be paid by hand. While it is pending, the row shows what would be paid today. When you select **Premiar**, the panel asks the server for the amount again and says how much each person gets. If something changes before you confirm, it asks you again. The panel does not let you pay twice for the same phone.
4. **Invalidar** discards the referral for good. Check the status after you refresh the list.

**Cruzado** marks both invitations when two people invited each other. The panel does not invalidate either one by itself. **¿Viajó?** counts the completed trips of the invited person, without the ones they took with the person who invited them. Pending days are full 24-hour periods. Check both things before you pay a reward.

Changing the amounts only affects the next payments. If a confirmation fails, check the status again before you repeat it.
