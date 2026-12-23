---
{
  "title": "Localizar um lançamento ou comprovante de recarga",
  "date": "2026-12-19",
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

1. Abra **Carteiras**. A página mostra o **Livro-razão**. Escolha o tipo, o estado e as datas. **Desde** e **Até** incluem os dois dias selecionados no horário de Havana.
2. Se tiver a **Referência**, digite o identificador completo com os hífens. A linha mostra um valor abreviado. Se aparecer um erro, corrija o valor ou use **Limpar filtros**. **Exportar CSV** inclui apenas a página atual.
3. Para uma recarga com cartão, abra **Comprovantes**. Digite parte do número TG- ou do identificador do pagamento e clique em **Buscar**. Confira a data, a cobrança e o crédito. **PDF** abre o documento em outra aba quando disponível.

Se o PDF continuar pendente, atualize a lista mais tarde. A pendência do arquivo, por si só, não indica falha no pagamento. As recargas com cartão são creditadas automaticamente quando o pagamento é confirmado: não há solicitações para aprovar nem rejeitar.
