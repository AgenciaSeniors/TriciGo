---
{
  "title": "Analisar a conta de uma empresa e os convites dos motoristas",
  "date": "2026-12-25",
  "audience": "panel/admin",
  "features": [
    "panel-businesses"
  ],
  "screens": [
    "apps/admin/src/app/businesses/page.tsx",
    "apps/admin/src/app/businesses/[id]/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Abra **Empresas**, selecione **Pendientes** e abra a linha da empresa. As solicitações mais recentes aparecem primeiro. A marca **Flota** pode aparecer antes da aprovação da conta. Se uma empresa já aprovada adiciona motoristas, ela não volta para **Pendientes**: procure em **Aprobadas** ou **Todas**, onde ao lado do nome aparece quantos motoristas falta revisar.
2. Confira o contato e as **Políticas**. Em uma solicitação pendente que não é de frota, **Datos de la solicitud** mostra o que a empresa escreveu: setor, tamanho, viagens que calcula por mês, pagamento preferido e comentários. As solicitações antigas não têm esses dados. Se aparecer **Conductores de la flota**, analise também os convites. Os botões na linha de cada motorista afetam apenas aquele convite. Para rejeitar um convite ou uma solicitação de frota, informe um motivo com pelo menos três caracteres.
3. Use os botões no topo da página para decidir sobre a conta. **Aprobar** envia a decisão imediatamente. Para recusar, clique em **Rechazar**, informe na janela um motivo com pelo menos três caracteres e confirme. Confira o novo estado ao lado do nome da empresa. Em uma empresa sem frota, anote antes o que precisar: ao decidir, os **Datos de la solicitud** são apagados. Se você rejeitar, o telefone e o e-mail também são apagados, e não é possível desfazer. A ficha mantém o nome, o NIT, a decisão, a data e quem decidiu.
   Cada solicitação é resolvida uma única vez. Uma empresa rejeitada não pode ser aprovada depois: precisa enviar outra solicitação. Se outra pessoa decidiu enquanto você tinha a ficha aberta, o painel tira o contato e os botões e lê a conta de novo. Faz o mesmo se a conexão cair enquanto você decide, para mostrar se a decisão foi salva. Se não conseguir ler, ele avisa e mostra **Reintentar**.
4. Em uma conta aprovada, **Suspender** abre uma janela que também pede um motivo com pelo menos três caracteres. Antes do motivo, ela diz o que acontece com as viagens: as que não têm motorista, também as agendadas, são canceladas e avisamos quem as pediu; as que já têm motorista continuam e a empresa paga. Em uma conta suspensa, **Reactivar** restaura a aprovação. Se o estado da frota mudou durante a análise, abra a ficha de novo antes de decidir.

Na lista, **Borrado** na coluna **Contacto** indica que a empresa perdeu o telefone e o e-mail ao ser rejeitada. Um traço indica que a conta não os tem. Se ela só tem e-mail, aparece o e-mail.

A ficha mostra até 50 funcionários e 20 viagens. A contagem de funcionários considera os registros carregados.
