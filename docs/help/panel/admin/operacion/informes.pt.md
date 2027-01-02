---
{
  "title": "Comparar pedidos e receitas das corridas e conferir o CSV",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-metrics"
  ],
  "screens": [
    "apps/admin/src/app/launch-pulse/page.tsx",
    "apps/admin/src/app/reports/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Em **Sistema**, abra **Reportes**. Em **Elige el período**, selecione 7, 30 ou 90 dias. O intervalo inclui hoje e agrupa os pedidos pela data em que foram feitos, no horário de Cuba.
2. **Tendencia de ingresos** soma as tarifas finais em CUP das corridas concluídas. Veja a divisão dessas corridas em **Viajes por tipo de servicio** e **Viajes por método de pago**. A TriciGo calcula a comissão separadamente.
3. Selecione **Exportar CSV** para conferir os pedidos em todos os estados. Se o painel indicar mais de 5.000 corridas, reduza o período. Confira a coluna **Prueba** antes de comparar o arquivo com os gráficos. Um “Sí” pode se referir ao passageiro ou ao motorista. Quando o painel indica **Sin cuentas de prueba**, os gráficos excluem os pedidos de passageiros de teste.
4. Para comparar semanas completas, abra **Pulso del lanzamiento** em **Panorama**. Escolha 4, 8 ou 12 semanas. Os cartões comparam a última semana completa, de segunda a domingo, com a anterior. Em **Semana a semana**, a linha **en curso** ainda pode mudar.

Se uma seção não carregar, selecione **Reintentar** nessa seção. Os dados de **Estado actual** são consultados separadamente e permanecem iguais ao mudar o período.
