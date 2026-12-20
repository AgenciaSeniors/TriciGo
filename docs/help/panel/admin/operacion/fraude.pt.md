---
{
  "title": "Verificar um alerta de fraude e confirmar a resolução",
  "date": "2026-12-19",
  "audience": "panel/admin",
  "features": [
    "panel-fraud"
  ],
  "screens": [
    "apps/admin/src/app/fraud/page.tsx"
  ]
}
---

1. Abra **Antifraude** e selecione **Não resolvidos**. Aguarde a tabela carregar. Cada filtro mostra até 100 alertas, do mais recente ao mais antigo. O contador inclui apenas os pendentes dessa lista.
2. Confira a pessoa, o **Tipo**, a **Severidade** e a **Data**. Amplie a janela se a data estiver oculta. Leia **Detalhes** e abra **Dados do alerta** se essa opção aparecer. Um aviso de dados abreviados indica que apenas parte do registro está visível.
3. Ao terminar a análise, clique em **Resolver** na linha do alerta pendente. Você pode resumir o que verificou em **Nota de resolução**. Confira a nota antes de clicar em **Marcar como resolvido**.
4. Aguarde a confirmação e confira se a linha saiu de **Não resolvidos**. Em **Todas**, o alerta aparece como **Resolvido** se ainda estiver entre os últimos 100. A resolução mantém o saldo e o acesso à conta inalterados.

O contador fica oculto durante o carregamento ou se a consulta falhar. Em caso de erro, clique em **Tentar novamente**. Se **Todas** mostrar 100 alertas e nenhum estiver pendente, o contador também fica oculto. Abra **Não resolvidos** para conferir se há alertas anteriores. Peça a outra pessoa da equipe que analise os alertas sobre a sua própria conta.
