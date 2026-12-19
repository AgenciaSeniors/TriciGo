---
{
  "title": "Encontrar uma viagem e salvar o histórico",
  "date": "2026-12-19",
  "audience": "pasajero",
  "features": [
    "ride-history"
  ],
  "screens": [
    "apps/client/app/(tabs)/rides.tsx",
    "apps/client/app/ride/[id].tsx",
    "apps/web/src/app/rides/page.tsx",
    "apps/web/src/app/rides/[id]/page.tsx"
  ]
}
---

1. Abra **Minhas viagens** no app. Toque em **Filtros** e escolha **Tipo de serviço** ou **Método de pagamento**. Você pode combinar os dois.
2. Para encontrar uma entrega, escolha **Entregas**. Para ver apenas as entregas de bicicleta, escolha **Bicicleta**.
3. Toque em uma viagem para ver os detalhes. Se não encontrar a viagem, use **Limpar filtros** e depois **Carregar mais** no fim da lista.
4. Quando as viagens que você procura aparecerem na lista, toque no ícone de download ao lado do título (**Exportar CSV**) e escolha onde salvar ou compartilhar o arquivo.

Na web, abra **Histórico de viagens**. Em **+ Mais filtros**, abra **Serviço**. Você também pode definir as datas. Se precisar de viagens anteriores, escolha **Carregar mais viagens** antes de exportar.

Além dos filtros do app, você verá **Triciclo Premium** e **Triciclo Cargo**. Ambos buscam viagens de passageiros. Para encontrar uma entrega, escolha **Entregas**. Esses filtros não garantem que você possa pedir esses veículos hoje.

O arquivo inclui apenas as viagens já carregadas. Os cabeçalhos estão em espanhol. **Tarifa CUP** e **Tarifa TriciCoin** se referem à mesma viagem. Não some as duas colunas. Para ver a opção de pagamento escolhida, consulte **Método de pago**. Confira o destinatário antes de compartilhar, pois o arquivo contém endereços.
