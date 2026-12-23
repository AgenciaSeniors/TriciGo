---
{
  "title": "Ver o que pode ser consultado ou alterado nas configurações",
  "date": "2026-12-21",
  "audience": "panel/admin",
  "features": [
    "panel-settings"
  ],
  "screens": [
    "apps/admin/src/app/settings/page.tsx",
    "apps/admin/src/app/settings/automation/page.tsx",
    "apps/admin/src/app/settings/feature-flags/page.tsx",
    "apps/admin/src/app/settings/platform-config/page.tsx"
  ]
}
---

Administradores e superadministradores podem abrir estas três seções em **Configurações**. Somente superadministradores podem salvar alterações nas regras de automação, nos controles de funções e na configuração da plataforma.

- **Automação** mostra as regras de aprovação de motoristas e resolução de fraudes. Confira o estado e a unidade de cada regra. O interruptor salva a alteração assim que você o aciona. Para alterar um limite, digite um número maior que zero e selecione **Salvar** ao lado do campo.
- **Feature flags** mostra as chaves e descrições das funções. Quando aparece **Sem efeito nas apps**, mudar o interruptor não altera o funcionamento dos aplicativos. Confira a chave e o alcance da mudança antes de confirmar.
- **Configuração da plataforma** mostra os valores por chave. Cada linha editável tem seu próprio botão **Salvar**. Se estiver apenas consultando, mantenha os valores. O convite aos motoristas é uma ação separada que envia notificações.

Se houver uma falha ao salvar, reabra a seção e confira o valor antes de tentar novamente.
