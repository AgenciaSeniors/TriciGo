---
{
  "title": "Conferir o público de um aviso e consultar o histórico de envios",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-notifications"
  ],
  "screens": [
    "apps/admin/src/app/notifications/page.tsx"
  ]
}
---

Este guia usa os nomes que aparecem no painel em espanhol.

1. Em **Contenido**, abra **Notificaciones push**. Confira **Envíos del panel** para evitar duplicações. A lista mostra até 50 registros recentes de avisos enviados manualmente.
2. Selecione **Nuevo aviso**. Em **Audiencia**, escolha **Todos**, **Pasajeros**, **Conductores** ou **Usuario específico**. Preencha **Título** e **Cuerpo** sem incluir dados privados.
3. Para uma pessoa, pesquise pelo nome ou telefone em **Elegir usuario**. Confira os dois dados e selecione a linha correta. Se alterar a busca, selecione a linha de novo. O destinatário anterior pode continuar selecionado mesmo depois de mudar o texto. **Enviar push** inicia o envio individual sem outra confirmação. Em caso de dúvida sobre o destinatário, escolha **Cancelar** e recomece.
4. Para um grupo, **Enviar push** abre uma prévia. Confira o texto, o grupo e a estimativa de alcance. Se a contagem for zero, o envio fica bloqueado. Se o cálculo falhar, o painel ainda permite prosseguir. Em caso de dúvida, escolha **No enviar**. Depois da confirmação, o envio é irreversível.

**Enviados** conta as notificações para dispositivos aceitas pelo serviço de notificações. Uma pessoa pode ter vários dispositivos. **Historial de notificaciones** mostra os avisos salvos no aplicativo e o estado de leitura. Nenhum desses dados confirma o recebimento no celular.

Se o envio for interrompido, evite repeti-lo. Algumas pessoas poderiam receber a mesma mensagem duas vezes. No histórico, **Reintentar** recarrega os registros.
