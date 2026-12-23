---
{
  "title": "Distinguish passenger signups from completed rides",
  "date": "2026-12-23",
  "audience": "panel/marketing",
  "features": [
    "panel-customers"
  ],
  "screens": [
    "apps/admin/src/app/users/page.tsx",
    "apps/admin/src/app/users/[id]/page.tsx"
  ]
}
---

The panel is only in Spanish. Buttons and sections appear here as you will see them.

1. Open **Usuarios** and choose **Pasajeros**. Select **Filtros** and use **Desde** and **Hasta** to narrow down the registration date in Cuba. This filter does not limit the dates of the rides in the record.
2. Open a row and check **Alta** and **Cuenta activa** under **Datos**. Under **Viajes como pasajero**, compare **Pedidos**, **Completados** and **Cancelados**. A pending request may count only in the first total.
3. If **Ver ficha de conductor** appears, the person also has a profile to drive. They may stay in the passenger tab and still be left out of the campaigns for passengers.

This record is read-only. **Movimientos de billetera** and **Gastado en viajes** always say **No disponible** for marketing: it is not an error. You will not see transfers or blocking actions either.

**Exportar CSV** contains only the loaded page. Being in the directory does not mean the person agreed to receive news.
