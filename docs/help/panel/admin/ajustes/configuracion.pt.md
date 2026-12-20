---
{
  "title": "Ver o que pode ser consultado ou alterado nas configurações",
  "date": "2026-12-20",
  "audience": "panel/admin",
  "features": [
    "panel-settings"
  ],
  "screens": [
    "apps/admin/src/app/settings/page.tsx",
    "apps/admin/src/app/settings/automation/page.tsx",
    "apps/admin/src/app/settings/experiments/page.tsx",
    "apps/admin/src/app/settings/feature-flags/page.tsx",
    "apps/admin/src/app/settings/platform-config/page.tsx"
  ]
}
---

Administradores e superadministradores podem abrir estas quatro seções em **Configurações**. Somente superadministradores podem salvar alterações nas regras de automação, nos controles de funções e na configuração da plataforma.

- **Automação** mostra as regras de aprovação de motoristas, resolução de fraudes e encerramento de incidentes. Confira o estado e a unidade de cada regra. O interruptor salva a alteração assim que você o aciona. Para alterar um limite, digite um número maior que zero e selecione **Salvar** ao lado do campo.
- **Feature Flags** mostra a chave e a descrição de cada função. Se você for superadministrador, ao tocar no interruptor verá um aviso. Confira a chave e quem será afetado antes de escolher **Ligar** ou **Desligar**. Se tiver dúvidas, selecione **Cancelar** para manter a configuração atual.
- **Configuração da plataforma** mostra os valores por chave. Cada linha editável tem seu próprio botão **Salvar**. Se estiver apenas consultando, mantenha os valores. O convite aos motoristas é uma ação separada que envia notificações.
- **Experimentos** mostra testes de preços apenas para consulta. Compare o status, as viagens e a conversão de cada variante. Um traço no campo de conversão indica que a variante não tem viagens. Se faltar um teste esperado, reabra a página antes de tirar conclusões.

Se houver uma falha ao salvar, reabra a seção e confira o valor antes de tentar novamente.
