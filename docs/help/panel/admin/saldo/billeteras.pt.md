---
{
  "title": "Analisar uma recarga e localizar o comprovante do cartão",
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

1. Abra **Carteiras** e selecione **Recargas pendentes**. Confira a pessoa, a data e o valor. Confirmar em **Aprovar** credita o saldo. Se escolher **Rejeitar**, explique o motivo antes de confirmar. O motivo fica salvo no pedido; a pessoa não recebe aviso da rejeição. Se você cancelar ou abrir outro pedido, o campo começa em branco. Aguarde o resultado antes de analisar outra recarga.
2. Confira se a lista foi atualizada. Se a confirmação falhar, consulte a solicitação e o **Livro-razão** antes de repetir a ação. Filtre por tipo, estado e datas no horário de Havana.
3. Em **Referência**, digite o identificador completo da operação vinculada. A tabela mostra o valor abreviado. **Exportar CSV** inclui apenas a página atual. Use **Limpar filtros** para remover os critérios.
4. Para uma recarga com cartão, abra **Comprovantes**. Digite parte do número TG- ou do identificador do pagamento e clique em **Buscar**. Se **PDF** estiver desabilitado, atualize a lista mais tarde. O arquivo pode estar em preparação mesmo após a conclusão da recarga.

Os valores acumulados excluem contas de teste, embora essas linhas possam aparecer identificadas. Se aparecer **Total indisponível**, refine a busca antes de interpretar os valores.
