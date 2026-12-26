---
{
  "title": "Verificar por que um motorista não recebe ofertas ou aprovar o cadastro",
  "date": "2026-12-23",
  "audience": "panel/operador",
  "features": [
    "panel-drivers"
  ],
  "screens": [
    "apps/admin/src/app/drivers/page.tsx",
    "apps/admin/src/app/drivers/[id]/page.tsx",
    "apps/admin/src/app/incomplete-drivers/page.tsx",
    "apps/admin/src/app/driver-cancellations/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Abra **Conductores** e busque por telefone ou placa. Se aparecer **Registro sin terminar**, a pessoa ainda não enviou a solicitação e por isso não recebe ofertas. Abra a linha dela e veja **Documentos**: **Sin foto** é que falta, **Pendiente de revisión** é que ninguém revisou e **Rechazado** é que ela precisa enviar de novo.
2. Se constar como **Aprobado**, retire os outros filtros e tente **En línea ahora**. Esse filtro exige um sinal recente do aplicativo. **Conectado en los últimos 7 días** também inclui quem já se desconectou.
3. Na mesma linha, **En descanso** quer dizer que o motorista pausou o turno. **Solo mensajería** quer dizer que ele não recebe viagens de passageiros. Na ficha dele, em **Vehículos**, precisa haver um **Aprobado** com a marca **Con este trabaja**.
4. Em **Cancelaciones de conductores**, os mais recentes aparecem primeiro. Se a pessoa estiver em **Conductores que más cancelan**, clique no nome para ver só os dela. "Sin ofertas hasta" com uma data e uma hora quer dizer que a pausa continua. "Pausa de" e alguns minutos quer dizer que já terminou.

Um cancelamento, sozinho, não prova que haja uma pausa. **Marcar revisada** só registra a revisão. **Quitar pausa** encerra a pausa na hora, sem pedir confirmação, e o motorista volta a receber ofertas. Não use nenhuma das duas para testar.

## Aprovar um motorista

1. Na ficha dele, abra cada arquivo de **Documentos**. Os obrigatórios dependem do tipo de veículo. Se um arquivo estiver certo, clique em **Verificar**. Se não, clique em **Rechazar**, escolha os motivos e clique em **Confirmar rechazo**: o motorista recebe um aviso com o que precisa corrigir.
2. **Aprobar** se ativa quando todos os obrigatórios estão verificados. Até lá, o texto abaixo do botão diz quantos já foram. Para rejeitar a solicitação inteira, abra **Más acciones**, escolha **Rechazar** e escreva o motivo.

A primeira aprovação também credita o bônus do motorista. A mensagem que aparece ao aprovar diz se deu certo. Se ela pedir para lançar o bônus à mão, ou se for preciso ajustar um saldo, passe o caso a um administrador.
