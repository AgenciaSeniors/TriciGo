---
{
  "title": "Localizar um lançamento ou comprovante de recarga",
  "date": "2026-12-23",
  "audience": "panel/operador",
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

1. Abra **Billeteras**. A página abre na lista de movimentações. Escolha o tipo, o estado e as datas. **Desde** e **Hasta** incluem os dois dias selecionados no horário de Havana.
2. Se tiver a **Referencia**, digite o identificador completo com os hífens. A linha mostra um valor abreviado. Se aparecer um erro, corrija o valor ou use **Limpiar filtros**. **Exportar CSV** inclui apenas a página atual.
3. Para uma recarga com cartão, abra **Comprobantes**. Digite parte do número TG- ou do identificador do pagamento e clique em **Buscar**. Confira a data, a cobrança e o crédito. **PDF** abre o documento em outra aba quando disponível.

O comprovante aparece quando o PDF fica pronto, em geral alguns segundos depois de a recarga ser creditada. Se ainda não aparecer, atualize a lista mais tarde: isso, por si só, não indica falha no pagamento. Se **PDF** estiver desabilitado, é uma recarga antiga que não tem arquivo. As recargas de empresas não geram comprovante. As recargas com cartão são creditadas automaticamente quando o pagamento é confirmado: não há solicitações para aprovar nem rejeitar.
