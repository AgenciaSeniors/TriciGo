---
{
  "title": "Ver o que pode ser consultado ou alterado nas configurações",
  "date": "2026-12-23",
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

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

Em **Ajustes**, administradores e superadministradores podem abrir estas seções. Só os superadministradores podem salvar mudanças nelas.

- **Automatización** mostra as regras que o sistema aplica sozinho, como a aprovação de motoristas e a resolução de fraudes. Confira se cada regra diz **Activado** ou **Desactivado**. O interruptor salva a mudança assim que você clica, sem pedir confirmação. Se a regra tiver um prazo, escreva em **Horas** um número maior que zero e clique em **Guardar**.
- **Feature flags** mostra a chave e a descrição de cada função. Se você é superadministrador, ao clicar no interruptor abre-se um aviso. Confira a chave e quem será afetado antes de escolher **Encender** ou **Apagar**. Se tiver dúvida, clique em **Cancelar** para manter o estado atual.
- **Configuración de plataforma** mostra os valores por chave. Cada linha editável tem seu próprio botão **Guardar**. Se você só precisa consultar um valor, evite mudá-lo. O convite aos motoristas é uma ação à parte que envia avisos.

Se um salvamento falhar, abra a seção de novo e confira o valor antes de repetir a mudança.
