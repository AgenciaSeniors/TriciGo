---
{
  "title": "Conferir o público de uma campanha e quando é possível cancelá-la",
  "date": "2026-12-23",
  "audience": "panel/admin",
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

1. Em **Crecimiento**, abra **Segmentos** para conferir o grupo de passageiros. Escolha o grupo e selecione **Ver usuarios**. A tabela mostra **Correo confirmado**. Para saber quem aceita novidades, clique em **Exportar CSV**: o arquivo traz a coluna **Acepta novedades**. Ter um e-mail confirmado não significa ter aceitado receber novidades.
2. Em **Campañas**, procure o nome e confira **Segmento**, **Canal**, **Estado** e **Programada para**. A lista consultada serve de referência. O sistema recalcula o grupo na hora do envio. Para uma campanha de motoristas, a lista de passageiros não informa quantos motoristas serão alcançados.
3. Para interromper uma campanha marcada como **Programada**, confira o nome e o título da mensagem na mesma linha antes de escolher **Cancelar**. Como administrador, você também pode cancelar campanhas de outras pessoas. Se for o caso, confirme em **Sí, cancelar campaña** e confira se aparece **Cancelada**.

Assim que o envio começa, você não pode mais interrompê-lo por aqui. Confira o estado e **Enviados**. Esse número não indica quantas pessoas leram a mensagem.

**Código promocional (opcional)** só oferece códigos públicos, aprovados e ativos que podem ser usados na hora do envio. O sistema confere o código outra vez ao salvar e logo antes de enviar. Se o código não servir mais, a campanha não sai por nenhum canal e a lista mostra **Falló** com o motivo. Enquanto a campanha está agendada, esse código não pode ser excluído. O código só aparece no e-mail: em uma campanha push, escreva-o na mensagem.

**Por provincia de recogida** agrupa os passageiros pela província onde pediram a viagem mais recente. Pode não ser onde moram. **Desconocida (sin pedidos)** reúne quem nunca pediu e os poucos que pediram fora das 16 províncias.
