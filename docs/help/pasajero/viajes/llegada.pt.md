---
{
  "title": "Confirmar o embarque ou a chegada ao destino",
  "date": "2026-12-23",
  "audience": "pasajero",
  "features": [
    "arrival-confirmation"
  ],
  "screens": [
    "apps/client/app/(tabs)/index.tsx",
    "apps/web/src/app/track/[id]/page.tsx"
  ]
}
---

Se o GPS coloca o motorista longe do ponto, o TriciGo pergunta a você antes de deixar que ele marque a chegada. A pergunta aparece na viagem ativa no app ou no acompanhamento no site. Leia com atenção antes de responder.

- **Seu motorista está aqui?** Toque em **Sim, estou vendo** só se estiver vendo o motorista. Se não, toque em **Não estou vendo**. Se essa pergunta aparecer no fim da viagem, responda que sim só se já chegou ao destino.
- **Você já chegou ao seu destino?** Toque em **Sim, já cheguei** só quando chegar. Se ainda estiver a caminho, toque em **Ainda não**.
- **Você chegou ao destino?** Essa pergunta mostra o preço aproximado: a espera no embarque pode aumentá-lo. Se você tocar em **Sim, cheguei**, a viagem é encerrada e cobrada. Se ainda não chegou, toque em **Não, ainda não**.

Se você enviou um pacote, pergunte primeiro a quem vai recebê-lo.

## Se você respondeu que não

Ligue para o motorista ou escreva para ele no [chat](chat.pt.md). Se a tela mostrar **Avisamos ao seu motorista que você ainda não o vê**, não precisa responder de novo. Se ela disser que não conseguimos avisá-lo, a sua resposta não chegou. Você pode confirmar depois se a pergunta continuar na tela.

## Se o motorista ficou sem GPS

No app aparece **Motorista sem GPS**. Toque em **Continuar mesmo assim** para seguir e combinar por chat ou por ligação, ou em **Cancelar viagem** para cancelar sem custo. No site, esse botão é **Cancelar sem custo**.
