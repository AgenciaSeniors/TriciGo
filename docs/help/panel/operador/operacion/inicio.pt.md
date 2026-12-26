---
{
  "title": "Conferir as pendências e localizar uma viagem no mapa",
  "date": "2026-12-23",
  "audience": "panel/operador",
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

1. Em **Pulso general**, procure **Lo que espera**. Selecione **Incidentes abiertos** ou **Vehículos por revisar** para abrir a lista correspondente. Se aparecer um traço (—), confira a lista antes de concluir que está vazia.
2. Para acompanhar uma viagem, volte a **Pulso general** e abra **Viajes activos**. Em **Mapa en vivo**, as camadas **Viajes** (viagens) e **Conductores en línea** (motoristas online) já vêm ligadas: se você clicar em uma, ela é ocultada. O círculo vazio marca o ponto de embarque. O ícone de veículo ou ponto preenchido indica a última posição conhecida do motorista.
3. Selecione um estado da viagem, como **Buscando**. A tabela abaixo do mapa mostra as viagens nesse estado, inclusive as que estão sem um ponto de embarque válido. Selecione o estado de novo para limpar o filtro. Use **Encuadrar puntos** para voltar a ver os marcadores.
4. Selecione o marcador do motorista e confira **Última señal**. Se aparecer **Sin señal**, a posição pode estar desatualizada. Use **Ver viaje** (ver viagem) quando o link estiver disponível para conferir a viagem associada.

Se aparecer **Capa de conductores no disponible** (camada de motoristas indisponível), você ainda pode consultar a camada de viagens. Aguarde a próxima atualização, em cerca de 30 segundos, antes de conferir os motoristas de novo.

O mapa carrega até 100 viagens por estado. Se faltar uma viagem, abra **Viajes** no menu para procurá-la.
