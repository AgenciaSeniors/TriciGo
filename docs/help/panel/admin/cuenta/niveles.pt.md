---
{
  "title": "Consultar o nível de uma conta e os requisitos para subir",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "levels"
  ],
  "screens": [
    "apps/admin/src/app/users/page.tsx",
    "apps/admin/src/app/users/[id]/page.tsx",
    "apps/admin/src/app/settings/platform-config/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Abra **Usuarios** e selecione a conta.
2. Em **Estadísticas**, compare **Nivel actual** com **Viajes completados**. A conta soma as viagens concluídas como passageiro e como motorista.
3. Para consultar o mínimo de viagens de cada nível, abra **Ajustes** e depois **Configuración de plataforma**. Se o nível estiver acima do esperado, lembre que o cálculo automático mantém um nível superior já alcançado.

Só um superadministrador pode salvar alterações. Para corrigir uma conta, volte à ficha, escolha o nível em **Cambiar nivel**, clique em **Guardar** e confira a alteração antes de confirmar. Aguarde a mensagem **Nivel actualizado**. Se houver erro, abra a ficha de novo. Se você puser um nível mais baixo do que o que as viagens dão, ele volta a subir na próxima viagem concluída.

Alterar um mínimo nas configurações afeta o cálculo de níveis em toda a plataforma. Para corrigir uma única conta, use a ficha dela.
