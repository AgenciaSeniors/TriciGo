---
{
  "title": "Comparar viagens concluídas pela data do pedido e do aceite",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-marketing"
  ],
  "screens": [
    "apps/admin/src/app/funnel/page.tsx",
    "apps/admin/src/app/code-performance/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Em **Crecimiento**, abra **Embudo de conversión**. Escolha 7, 30 ou 90 dias para incluir hoje. Para conferir a semana anterior de segunda a domingo, escolha **Última semana completa**. As datas seguem o horário de Cuba.
2. Em **Resumen numérico**, compare **Solicitudes creadas** com **Aceptaciones registradas**. Uma viagem solicitada no domingo e aceita na segunda entra como pedido em uma semana e como aceite na seguinte.
3. Em **Resultados de cada cohorte**, consulte **Completadas de los pedidos creados** para saber quantos pedidos feitos no período resultaram em viagens concluídas. Volte à tabela acima para conferir as viagens que os motoristas aceitaram nessas datas. Consulte **Completadas de las aceptadas**.

**No disponible** sempre aparece na coluna **Conversión** de **Solicitudes creadas** e **Aceptaciones registradas**, e em **Comparación con Pulse sin cuentas de prueba**: ali não há nada a esperar. Nas outras linhas, significa que não houve pedidos ou aceites para calcular a porcentagem. Se a página não carregar, selecione **Reintentar**. O período do funil não se aplica a **Rendimiento de códigos**. Em **Códigos de origen**, cada linha reúne os cadastros acumulados com aquele código.

O histórico de um código não garante que o desconto ainda esteja disponível. Por enquanto, evite incluir códigos em campanhas.

## Quando faltam números em Rendimiento de códigos

Se aparecer **No pudimos cargar los datos** em **Códigos promo** ou **Códigos de referido**, selecione **Reintentar** nessa aba. Deixe os valores em branco até a consulta terminar com sucesso. Enquanto isso, você pode consultar a outra aba se ela carregou normalmente.

**Sin códigos promo** e **Sin referidos todavía** indicam que a consulta terminou sem resultados. Em **Códigos de origen**, use também **Reintentar** se aparecer **No pudimos cargar los códigos de origen**. **Sin códigos de origen** significa que ainda não foi criado nenhum.
