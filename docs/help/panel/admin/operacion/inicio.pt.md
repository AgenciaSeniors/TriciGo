---
{
  "title": "Comparar os números do dia e localizar as viagens ativas",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-dashboard"
  ],
  "screens": [
    "apps/admin/src/app/page.tsx",
    "apps/admin/src/app/live-map/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Abra **Pulso general**. Selecione **Pedidos hoy** para ver as viagens solicitadas desde a meia-noite em Cuba. **Completados hoy** e **Cancelados hoy** mostram quantos desses pedidos chegaram a cada estado.
2. Abra **Comisión hoy** para conferir quanto a TriciGo ganhou com as viagens concluídas hoje. Por exemplo, uma viagem pedida ontem à noite e concluída de madrugada entra na comissão de hoje, mas pertence aos pedidos de ontem.
3. Volte a **Pulso general** e selecione **Viajes activos** para abrir **Mapa en vivo**. Use **Conductores en línea** e **Viajes** (viagens) para mostrar ou ocultar cada camada. Os círculos vazios indicam os pontos de embarque. Os ícones de veículos e os pontos preenchidos representam os motoristas.
4. Selecione **Buscando** para localizar os pedidos que aguardam um motorista. Selecione o mesmo estado de novo para limpar o filtro. Se você moveu o mapa, use **Encuadrar puntos** para ver os locais que correspondem aos filtros.

Os números do dia excluem as contas de teste. As viagens ativas e as filas em **Lo que espera** podem incluí-las. Um traço (—) indica que a contagem está indisponível. Abra a lista correspondente antes de concluir que a fila está vazia.

O mapa carrega até 100 viagens por estado. Se faltar uma viagem, abra **Viajes** no menu para procurá-la.
