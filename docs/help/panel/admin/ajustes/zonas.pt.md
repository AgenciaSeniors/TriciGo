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

Administradores e superadministradores podem consultar e alterar essas tabelas em **Configurações**.

1. Abra **Cidades ativas**. Em **Cidades**, confira o nome e o **Status** da linha. A lista também pode incluir cidades inativas.
2. Confira a coluna **Limites**. **Configurado** indica que as quatro coordenadas do retângulo que delimita a cidade estão preenchidas. Para corrigir o nome ou o **Fuso horário**, selecione **Editar** e depois **Salvar**. Os limites aparecem apenas para consulta.
3. Volte a **Configurações** e abra **Zonas operacionais**. Confira o **Tipo** antes de editar. Aqui você só pode mudar o nome e o status da zona. A tabela não permite desenhar limites nem definir tarifas.

Nas duas tabelas, selecionar **Ativo** ou **Inativo** muda o status imediatamente. A opção **Cancelar** descarta o que você digitou na linha, mas mantém a mudança de status. Se aparecer um erro, reabra a página e confira o status antes de tentar de novo.

Use **Viagens** como referência. A contagem pode estar incompleta e uma falha na consulta de viagens também pode resultar em zero.
