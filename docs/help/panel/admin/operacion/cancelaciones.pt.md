---
{
  "title": "Revisar cancelamentos repetidos do mesmo motorista e passageiro",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-cancellations"
  ],
  "screens": [
    "apps/admin/src/app/cancellations/page.tsx",
    "apps/admin/src/app/cancellations/[id]/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Em **Operación**, abra **Anticolusión**. Em **Pendientes**, encontre a linha do motorista e do passageiro que deseja analisar e clique em **Revisar**. Os casos de maior risco aparecem primeiro.
2. Em **Señales**, compare os cancelamentos sem justificativa com os que têm motivo válido. Em **Cancelaciones del par**, confira as datas, os motivos e os alertas do GPS. O nível de risco por si só não comprova um acordo entre as duas pessoas.
3. Quando tiver elementos para decidir, escolha **Descartar**, **Aviso** ou **Bajar reputación**. As duas últimas medidas afetam o motorista. Você pode incluir uma nota antes de confirmar. A decisão fica registrada e não movimenta dinheiro.
4. Para corrigir uma sanção, abra **Sancionados**, clique em **Revisar** no caso, depois em **Revertir**, e confirme. Encontre o caso revisado em **Todos**. Não é possível retirar um aviso já recebido pelo motorista.

Para conferir a decisão em **Auditoría**, clique em **Filtros**, escolha **Caso de cancelaciones** em **Tipo de objeto** e clique em **Aplicar filtros**. O código de cada linha abre o caso.
