---
{
  "title": "Verificar por que um motorista não recebe ofertas",
  "date": "2026-12-19",
  "audience": "panel/operador",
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

1. Abra **Conductores** e pesquise por telefone ou placa. Se aparecer **Registro sin terminar**, procure o mesmo nome em **Registros incompletos** e selecione **Ver ficha del conductor**. Confira **Documentos** para diferenciar um arquivo pendente de um rejeitado.
2. Se o estado for **Aprobado**, remova os demais filtros e experimente **En línea ahora**. Esse filtro exige um sinal recente do aplicativo. **Conectado en los últimos 7 días** inclui também quem já se desconectou.
3. Em **Cancelaciones de conductores**, confira o período e a linha da pessoa. Verifique se ainda há uma pausa nas ofertas. Um cancelamento por si só não comprova que existe uma pausa ativa.

Se o painel não conseguir ler o contrato, escolha **Reintentar**. Você ainda pode consultar o restante do perfil. Aguarde o resultado antes de concluir que falta o contrato.

**Marcar revisada** registra a análise. **Quitar pausa** também pode restabelecer as ofertas. Evite usar qualquer uma das opções como teste. Encaminhe ajustes de saldo a um administrador.
