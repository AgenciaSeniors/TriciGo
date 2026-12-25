---
{
  "title": "Verificar por que os pedidos ficaram sem motorista",
  "date": "2026-12-23",
  "audience": "panel/operador",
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

1. Em **Panorama**, abra **Pulso del lanzamiento** e escolha 4, 8 ou 12 semanas. Confira as datas da última semana completa, de segunda a domingo no horário de Cuba. Em **Semana a semana**, deixe a linha **en curso** fora da comparação entre semanas completas.
2. Localize **% sin conductor**. O painel já faz essa conta: são os pedidos cancelados de **Sin oferta** e **Sin aceptar** em relação a todos os pedidos da semana. No primeiro grupo, nenhum motorista recebeu a oferta. No segundo, as ofertas foram enviadas e ninguém aceitou.
3. No cartão **Horas sin nadie**, veja também quantas horas foram medidas. O percentual indica em que parte dessas horas não havia motoristas online. Se aparecer **No disponible**, essa semana não tem medições. Na tabela, isso aparece como um traço (—) em **% horas sin nadie**.
4. Em **Sistema**, abra **Reportes** e escolha 7, 30 ou 90 dias. **Horas pico** mostra a média de pedidos por hora de criação no horário de Havana, incluindo as horas sem pedidos. Os últimos 7 dias incluem hoje e podem abranger partes de duas semanas.

Para consultar a disponibilidade agora, procure **Utilización de conductores** em **Estado actual**. Se a seção falhar, selecione **Reintentar** antes de informar que não há motoristas disponíveis.
