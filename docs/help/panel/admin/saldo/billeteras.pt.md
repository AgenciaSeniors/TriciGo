---
{
  "title": "Consultar o livro-razão e localizar o comprovante do cartão",
  "date": "2026-12-19",
  "audience": "panel/admin",
  "features": [
    "panel-wallet"
  ],
  "screens": [
    "apps/admin/src/app/wallet/page.tsx",
    "apps/admin/src/app/wallet/receipts/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Abra **Billeteras**. A página abre na lista de movimentações. Filtre por tipo, estado e datas. **Desde** e **Hasta** incluem os dois dias selecionados no horário de Havana.
2. Em **Referencia**, digite o identificador completo da operação vinculada. A tabela mostra o valor abreviado. **Exportar CSV** inclui apenas a página atual. Use **Limpiar filtros** para remover os critérios.
3. Para uma recarga com cartão, abra **Comprobantes**. Digite parte do número TG- ou do identificador do pagamento e clique em **Buscar**. Se **PDF** estiver desabilitado, atualize a lista mais tarde. O arquivo pode estar em preparação mesmo após a conclusão da recarga.

As recargas com cartão são creditadas automaticamente quando o pagamento é confirmado, então não há solicitações para aprovar. Os valores acumulados excluem contas de teste, embora essas linhas possam aparecer identificadas. Se aparecer **Total no disponible**, refine a busca antes de interpretar os valores.
