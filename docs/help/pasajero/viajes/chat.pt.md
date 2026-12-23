---
{
  "title": "Enviar uma mensagem ao motorista",
  "date": "2026-12-18",
  "audience": "pasajero",
  "features": [
    "messages"
  ],
  "screens": [
    "apps/client/app/chat/[rideId].tsx",
    "apps/web/src/app/chat/[rideId]/page.tsx"
  ]
}
---

1. Assim que um motorista aceitar a viagem, toque em **Mensagem** abaixo do mapa no aplicativo. No site, selecione **Mensagens** na tela de acompanhamento.
2. Escreva até 500 caracteres e toque no botão de enviar. Se preferir uma resposta rápida, toque nela uma vez. O envio é imediato, sem pedir confirmação.
3. Antes do embarque, o aplicativo oferece respostas como **Já estou saindo**. O aplicativo envia a frase que você vê. No site, as respostas rápidas são enviadas em espanhol mesmo quando aparecem em outro idioma.

Um relógio no aplicativo ou um aviso de mensagem pendente no site indica que o envio ainda não foi confirmado. Se você perder a conexão, o chat tenta de novo quando o sinal voltar. Uma marca indica que a mensagem foi enviada. Duas indicam que o motorista abriu o chat.

Quando a viagem termina ou é cancelada, não é mais possível enviar mensagens, nem mesmo as pendentes. Para consultar a conversa no site, abra os detalhes da viagem e selecione **Ver as mensagens da viagem** se essa opção aparecer abaixo dos dados do motorista.
