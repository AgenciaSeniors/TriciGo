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

1. Em **Configurações**, abra **Tipos de serviço**. Procure o serviço e confira **Status** e **Passageiros**. **Editar** abre uma janela com os preços: um campo vazio ou com decimais não é salvo. **Desativar** pergunta antes: ninguém poderá pedir esse veículo, e as corridas já pedidas não poderão ser aceitas nem cobradas até você ativar de novo. Se aparecer **Segue o preço da moto** nas entregas de bicicleta, confira também as tarifas de moto.
2. Volte a **Configurações** e abra **Regras de tarifa**. Selecione o serviço. Na tabela, confira **Zona**, **Horário**, os dias indicados e **Ativo**. Compare a tarifa base, o preço por quilômetro, o preço por minuto e a tarifa mínima na mesma linha.
3. A **Matriz de preços** resume os valores de triciclo, moto e carro. Ela usa uma página de regras sem o filtro de serviço. Se aparecer um traço (—) ou um preço diferente, procure a regra na tabela e confira as outras páginas. A matriz pode mostrar uma regra de outra zona.
4. Em **Configurações**, abra **Taxa de câmbio**. **Taxa atual** indica quantos CUP equivalem a um dólar americano. Confira **Fonte** e **Atualizado**. Se aparecer **Desatualizado**, o dado tem mais de 24 horas. Consulte **Histórico de taxas** e recarregue a página antes de usar o valor.

Os preços têm um valor de referência em dólares, por isso o equivalente em CUP pode mudar. Só um superadministrador pode salvar alterações nos tipos de serviço e nas regras. Ao consultar a taxa, evite **Definir taxa**. Confirmar uma alteração afeta as novas viagens e as recargas.
