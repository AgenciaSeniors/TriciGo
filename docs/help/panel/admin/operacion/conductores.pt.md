---
{
  "title": "Aprovar um motorista e revisar seus cancelamentos",
  "date": "2026-12-23",
  "audience": "panel/admin",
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

1. Em **Gente**, abra **Conductores**. Busque por nome, telefone ou placa. **Registro sin terminar** quer dizer que a pessoa ainda não enviou a solicitação: abra a linha dela para ver o que falta, ou entre em **Registros incompletos** para escrever por WhatsApp. **En revisión** quer dizer que ela já enviou e espera sua decisão.
2. Na ficha, abra cada arquivo de **Documentos**. Os obrigatórios dependem do tipo de veículo. Se um arquivo estiver certo, clique em **Verificar**. Se não, clique em **Rechazar**, escolha os motivos e clique em **Confirmar rechazo**: o motorista recebe um aviso com o que precisa corrigir.
3. **Aprobar** se ativa quando todos os obrigatórios estão verificados. Até lá, o texto abaixo do botão diz quantos já foram. Para rejeitar a solicitação inteira, abra **Más acciones**, escolha **Rechazar** e escreva o motivo.

A primeira aprovação também credita o bônus do motorista. A mensagem que aparece ao aprovar diz se deu certo: lance-o à mão só se essa mensagem pedir.

Se a ficha disser que não foi possível ler o contrato, clique em **Reintentar**. Você pode continuar consultando o restante do perfil. Espere a consulta terminar antes de concluir que falta o contrato.

## Revisar cancelamentos

1. Em **Cancelaciones de conductores**, escolha 7, 30 ou 90 dias. Selecione um motivo em **Motivos** ou um nome em **Conductores que más cancelan**.
2. Tudo sobre o caso está na linha: o motivo, o que o motorista escreveu, o momento e o resultado. Se você clicar no nome, abre a ficha do motorista, que não mostra os cancelamentos dele.
3. **Marcar revisada** só registra que alguém viu o caso. **Quitar pausa** encerra a pausa na hora, sem pedir confirmação, e o motorista volta a receber ofertas.

Os indicadores do topo resumem o período inteiro. Os filtros de motivo e motorista mudam a lista, que mostra até 200 registros.
