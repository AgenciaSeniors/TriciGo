---
{
  "title": "Consultar a tarifa de um serviço e a taxa de câmbio",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-pricing"
  ],
  "screens": [
    "apps/admin/src/app/settings/exchange-rate/page.tsx",
    "apps/admin/src/app/settings/pricing/page.tsx",
    "apps/admin/src/app/settings/service-types/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Em **Ajustes**, abra **Tipos de servicio**. Procure o serviço e confira **Activo** e **Pasajeros**. Se aparecer **Sigue el precio de la moto** nas entregas de bicicleta, confira também as tarifas de moto.
2. Volte a **Ajustes** e abra **Reglas de tarifa**. Selecione o serviço. Na tabela, confira **Zona**, **Horario**, os dias indicados e **Activo**. Compare a tarifa base, o preço por quilômetro, o preço por minuto e a tarifa mínima na mesma linha.
3. A **Matriz de precios** resume os valores de triciclo, moto e carro. Ela usa uma página de regras sem o filtro de serviço. Se aparecer um traço (—) ou um preço diferente, procure a regra na tabela e confira as outras páginas. A matriz pode mostrar uma regra de outra zona.
4. Em **Ajustes**, abra **Tasa de cambio**. **Tasa actual** indica quantos CUP equivalem a um dólar americano. Confira **Fuente** e **Actualizado**. Se aparecer **Desactualizado**, o dado tem mais de 24 horas. Consulte **Historial de tasas** e recarregue a página antes de usar o valor.

Os preços têm um valor de referência em dólares, por isso o equivalente em CUP pode mudar. Só um superadministrador pode salvar alterações nos tipos de serviço e nas regras. Ao consultar a taxa, evite **Establecer tasa**. Confirmar uma alteração afeta as novas viagens e as recargas.
