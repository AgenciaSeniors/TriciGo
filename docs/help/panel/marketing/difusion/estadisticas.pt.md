---
{
  "title": "Medir primeiras viagens entre pessoas cadastradas com cada código de origem",
  "date": "2026-12-23",
  "audience": "panel/marketing",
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

1. Em **Crecimiento**, abra **Rendimiento de códigos** e escolha **Códigos de origen**. Procure o código usado para atrair cadastros. As outras abas mostram descontos por promoção ou convites por pessoa que indicou o serviço.
2. Na mesma linha, compare **Registros** com **Con primer viaje**. Se aparecerem 20 e 5, cerca de uma em cada quatro pessoas já viajou. Um motorista que também viajou como passageiro conta duas vezes no segundo número. Abaixo dele você vê quantos são passageiros e quantos são motoristas. **Exportar CSV** traz os dois números em colunas separadas. Guarde o arquivo em um local acessível apenas à equipe autorizada.
3. Para estudar os pedidos de um período, abra **Embudo de conversión** e escolha o período. Em **Resumen numérico**, as porcentagens de **Con estimado de tarifa** e **Enviadas a conductor** usam **Solicitudes creadas** como base.

O funil inclui pedidos de várias origens. Evite usar esse total para calcular a porcentagem de pessoas que viajaram após se cadastrar com um código específico. Os dados de cada código são acumulados.

O histórico de um código não garante que o desconto ainda esteja disponível. Por enquanto, evite incluir códigos em campanhas.

## Quando faltam números em Rendimiento de códigos

Se aparecer **No pudimos cargar los datos** em **Códigos promo** ou **Códigos de referido**, selecione **Reintentar** nessa aba. Deixe os valores em branco até a consulta terminar com sucesso. Enquanto isso, você pode consultar a outra aba se ela carregou normalmente.

**Sin códigos promo** e **Sin referidos todavía** indicam que a consulta terminou sem resultados. Em **Códigos de origen**, use também **Reintentar** se aparecer **No pudimos cargar los códigos de origen**. **Sin códigos de origen** significa que ainda não foi criado nenhum.
