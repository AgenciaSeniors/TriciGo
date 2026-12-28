---
{
  "title": "Analisar uma proposta de reembolso em uma disputa",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-disputes"
  ],
  "screens": [
    "apps/admin/src/app/disputes/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. No menu, abra **Disputas** e escolha **Escaladas**. Abra o caso e compare **Versión del pasajero** com **Versión del conductor**. **Viaje** só mostra um código: procure os 8 primeiros caracteres em **Viajes** para ver a corrida e o que foi cobrado.
2. Em **Reembolso propuesto**, confira o tipo, o valor e a justificativa. **Reembolsar lo sugerido** paga esse valor na hora na carteira do passageiro, sem pedir confirmação. Use só se você aprovar a proposta.
3. Para resolver o caso pelo formulário, confira **Tipo de resolución**. Ele abre com **Reembolso total** e o valor vazio. Escreva-o em **Monto de reembolso (TriciCoin)**: se deixar vazio, o caso é fechado a favor do passageiro sem devolver nada.
4. Explique a decisão em **Notas de resolución**. O passageiro lê esse texto no app e no site: não coloque dados internos. Depois clique em **Resolver**. Para negar sem reembolso, escolha **Sin acción / denegar** e clique em **Denegar**.

A proposta e o formulário são duas maneiras de resolver o mesmo caso. Se você pagar a proposta, o passageiro lê a justificativa que o operador escreveu. Se o valor mudou ou a resposta for interrompida, confira a situação e o pagamento antes de repetir a ação.
