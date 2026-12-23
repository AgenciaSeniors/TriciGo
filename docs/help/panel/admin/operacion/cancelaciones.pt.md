---
{
  "title": "Revisar cancelamentos repetidos do mesmo motorista e passageiro",
  "date": "2026-12-18",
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

1. Em **Operação**, abra **Anticonluio**. Em **Pendentes**, selecione a linha do motorista e do passageiro que deseja analisar. Os casos de maior risco aparecem primeiro.
2. Em **Sinais**, compare os cancelamentos sem justificativa com os que têm motivo válido. Em **Cancelamentos do par**, confira as datas, os motivos e os alertas do GPS. O nível de risco por si só não comprova um acordo entre as duas pessoas.
3. Quando tiver elementos para decidir, escolha **Descartar**, **Aviso** ou **Baixar avaliação**. As duas últimas medidas afetam o motorista. Você pode incluir uma nota antes de confirmar. A decisão fica registrada e não movimenta dinheiro.
4. Para corrigir uma sanção, abra **Sancionados**, selecione o caso, escolha **Reverter** e confirme. Encontre o caso revisado em **Todos**. Não é possível retirar um aviso já recebido pelo motorista.

Para conferir a decisão em **Auditoria**, busque pelo identificador do caso. O identificador de uma viagem individual pertence a outro registro.
