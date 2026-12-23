---
{
  "title": "Conferir cidades e zonas operacionais",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-zones"
  ],
  "screens": [
    "apps/admin/src/app/settings/cities/page.tsx",
    "apps/admin/src/app/settings/zones/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

Administradores e superadministradores podem consultar e alterar essas tabelas em **Ajustes**.

1. Abra **Ciudades activas**. Em **Ciudades**, confira o nome e o **Estado** da linha. A lista também pode incluir cidades inativas.
2. Confira a coluna **Límites**. **Configurado** indica que as quatro coordenadas do retângulo que delimita a cidade estão preenchidas. Para corrigir o nome ou o **Zona horaria**, selecione **Editar** e depois **Guardar**. Os limites aparecem apenas para consulta.
3. Volte a **Ajustes** e abra **Zonas operativas**. Confira o **Tipo** antes de editar. Aqui você só pode mudar o nome e o status da zona. A tabela não permite desenhar limites nem definir tarifas.

Nas duas tabelas, selecionar **Activo** ou **Inactivo** muda o status imediatamente. A opção **Cancelar** descarta o que você digitou na linha, mas mantém a mudança de status. Se aparecer um erro, reabra a página e confira o status antes de tentar de novo.

Use **Viajes** como referência. A contagem pode estar incompleta e uma falha na consulta de viagens também pode resultar em zero.
