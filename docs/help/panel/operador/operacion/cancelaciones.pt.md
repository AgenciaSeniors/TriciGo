---
{
  "title": "Revisar cancelamentos repetidos do mesmo motorista e passageiro",
  "date": "2026-12-18",
  "audience": "panel/operador",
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

1. Em **Operación**, abra **Anticolusión**. Em **Pendientes**, selecione a linha do motorista e do passageiro que deseja analisar. Os casos de maior risco aparecem primeiro.
2. Em **Señales**, compare os cancelamentos sem justificativa com os que têm motivo válido. Em **Cancelaciones del par**, confira as datas, os motivos e os alertas do GPS. O nível de risco por si só não comprova um acordo entre as duas pessoas.
3. Quando tiver elementos para decidir, escolha **Descartar**, **Aviso** ou **Bajar reputación**. As duas últimas medidas afetam o motorista. Você pode incluir uma nota antes de confirmar. A decisão fica registrada e não movimenta dinheiro.
4. Para corrigir uma sanção, abra **Sancionados**, selecione o caso, escolha **Revertir** e confirme. Encontre o caso revisado em **Todos**. Não é possível retirar um aviso já recebido pelo motorista.

Se precisar do histórico de auditoria, peça a um administrador que verifique o caso. Operadores podem decidir sobre os casos, mas não têm acesso à auditoria.
