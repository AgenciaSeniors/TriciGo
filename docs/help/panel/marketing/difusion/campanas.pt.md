---
{
  "title": "Escolher o segmento e revisar uma campanha antes de agendar",
  "date": "2026-12-23",
  "audience": "panel/marketing",
  "features": [
    "panel-campaigns"
  ],
  "screens": [
    "apps/admin/src/app/campaigns/page.tsx",
    "apps/admin/src/app/segments/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Em **Segmentos**, diferencie **Inactivos**, que inclui quem nunca pediu uma viagem, de **Viajaron, +30 días sin pedir**, que exige uma viagem anterior. A lista mostra passageiros. Você pode preparar uma campanha sem exportá-la.
2. Em **Campañas**, abra **Nueva campaña**. Preencha o nome interno em **Nombre**. Escolha primeiro **Audiencia** e depois **Segmento**. Se você mudar de **Pasajeros** para **Conductores** com um segmento exclusivo de passageiros selecionado, o grupo muda para **Todos**. Confira a seleção antes de continuar.
3. Escolha **Canal**. O e-mail só chega a endereços confirmados de pessoas que aceitaram receber novidades. Preencha **Título del mensaje** e **Cuerpo**.
4. **Enviar ahora** começa marcado. Para agendar, desmarque essa opção e escolha uma data e hora futuras em **Programar para (hora de Cuba)**. Selecione **Programar** para revisar a mensagem, o horário, o grupo e a estimativa de público. Se faltar alguma informação ou houver algum erro, escolha **Volver**. Se tudo estiver certo, clique outra vez em **Programar** nesse quadro. A campanha aparece na lista como **Programada**.

Para terminar a revisão sem agendar nada, volte ao formulário sem confirmar. O sistema recalcula o grupo na hora do envio. Com uma conta de marketing, você só pode cancelar as próprias campanhas agendadas antes do início do envio.

**Código promocional (opcional)** só oferece códigos públicos, aprovados e ativos que podem ser usados na hora do envio. O sistema confere o código outra vez ao salvar e logo antes de enviar. Se o código não servir mais, a campanha não sai por nenhum canal e a lista mostra **Falló** com o motivo. Enquanto a campanha está agendada, esse código não pode ser excluído. O código só aparece no e-mail: em uma campanha push, escreva-o na mensagem.

**Por provincia de recogida** agrupa os passageiros pela província onde pediram a viagem mais recente. Pode não ser onde moram. **Desconocida (sin pedidos)** reúne quem nunca pediu e os poucos que pediram fora das 16 províncias.
