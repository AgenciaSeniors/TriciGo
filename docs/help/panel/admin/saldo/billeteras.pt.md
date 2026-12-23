---
{
  "title": "Consultar o livro-razão e localizar o comprovante do cartão",
  "date": "2026-12-23",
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
3. Para uma recarga com cartão, abra **Comprobantes**. Digite parte do número TG- ou do identificador do pagamento e clique em **Buscar**. O comprovante aparece quando o PDF fica pronto, em geral alguns segundos depois de a recarga ser creditada. Se **PDF** estiver desabilitado, é uma recarga antiga que não tem arquivo. As recargas de empresas não geram comprovante.

As recargas com cartão são creditadas automaticamente quando o pagamento é confirmado, então não há solicitações para aprovar. Em **Comprobantes**, os valores do topo deixam de fora as contas de teste, embora suas linhas apareçam identificadas. Se aparecer **Total no disponible** ali, refine a busca antes de interpretar os valores. Em **Billeteras**, **TriciCoin en circulación** soma todas as carteiras ativas, também as de teste e as da plataforma.
