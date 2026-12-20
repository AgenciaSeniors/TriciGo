---
{
  "title": "Consultar quanto você ganhou em uma viagem",
  "date": "2026-12-19",
  "audience": "conductor",
  "features": [
    "ride-history"
  ],
  "screens": [
    "apps/driver/app/(tabs)/trips.tsx",
    "apps/driver/app/trip/[id].tsx"
  ]
}
---

1. Abra **Minhas viagens**. O filtro inicial **Concluída** também inclui viagens **Em disputa**. Para encontrar uma viagem cancelada, escolha **Todos** ou **Cancelada** em **Filtros**.
2. Para ver as entregas que você fez de bicicleta, escolha **Bicicleta** em **Tipo de serviço**.
3. Toque na viagem para ver os detalhes. Em uma viagem paga, **Você ganhou** mostra a tarifa menos a comissão, mais a gorjeta, se houver. **Cobrado do cliente** mostra quanto o cliente pagou.
4. Depois de mudar o filtro, o ícone de download aparece quando a lista carrega as viagens que correspondem à seleção. Em uma busca sem resultados, o ícone não aparece. Em caso de erro, tente de novo. Toque em **Carregar mais** até ver as viagens necessárias. Toque no ícone de download (**Exportar CSV**) e escolha onde salvar o arquivo.

O arquivo inclui apenas as viagens carregadas. Os cabeçalhos estão em espanhol. **Tarifa CUP** e **Tarifa TriciCoin** se referem à mesma viagem. Não some as colunas. Nenhuma inclui gorjetas ou desconta a comissão. Consulte **Você ganhou** para conferir seus ganhos. O arquivo contém endereços. Tenha cuidado ao compartilhá-lo.
