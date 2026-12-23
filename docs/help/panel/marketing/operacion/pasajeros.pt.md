---
{
  "title": "Distinguir cadastros de passageiros e viagens concluídas",
  "date": "2026-12-18",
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

1. Abra **Usuarios** e escolha **Pasajeros**. Use **Desde** e **Hasta** para limitar as datas de cadastro no horário de Cuba. Esse filtro não restringe as datas das viagens na ficha.
2. Abra uma linha e confira **Alta** e **Cuenta activa** em **Datos**. Em **Viajes como pasajero**, compare **Pedidos**, **Completados** e **Cancelados**. Um pedido pendente pode entrar apenas no primeiro total.
3. Se aparecer **Ver ficha de conductor**, a pessoa também tem um perfil de motorista. Ela pode continuar na aba de passageiros e ficar fora das campanhas para passageiros.

A ficha é apenas para consulta. Carteira, transferências e opções de bloqueio ficam indisponíveis. **Exportar CSV** inclui somente a página carregada. Estar na lista não significa que a pessoa aceitou receber novidades.
