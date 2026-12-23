---
{
  "title": "Distinguir cadastros de passageiros e viagens concluídas",
  "date": "2026-12-23",
  "audience": "panel/marketing",
  "features": [
    "panel-customers"
  ],
  "screens": [
    "apps/admin/src/app/users/page.tsx",
    "apps/admin/src/app/users/[id]/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Abra **Usuarios** e escolha **Pasajeros**. Clique em **Filtros** e use **Desde** e **Hasta** para limitar a data de cadastro em Cuba. Esse filtro não limita as datas das viagens da ficha.
2. Abra uma linha e confira **Alta** e **Cuenta activa** em **Datos**. Em **Viajes como pasajero**, compare **Pedidos**, **Completados** e **Cancelados**. Um pedido pendente pode contar só no primeiro total.
3. Se aparecer **Ver ficha de conductor**, a pessoa também tem um perfil para dirigir. Ela pode continuar na aba de passageiros e ficar fora das campanhas para passageiros.

Esta ficha é só para consulta. **Movimientos de billetera** e **Gastado en viajes** sempre dizem **No disponible** para o marketing: não é um erro. Você também não verá transferências nem ações de bloqueio.

**Exportar CSV** reúne só a página carregada. Estar no diretório não significa que a pessoa aceitou receber novidades.
