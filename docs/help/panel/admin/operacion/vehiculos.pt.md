---
{
  "title": "Analisar um veículo e conferir uma placa repetida",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-vehicles"
  ],
  "screens": [
    "apps/admin/src/app/vehicle-review/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

1. Abra **Vehículos en revisión**. Se o motorista ainda espera a primeira aprovação, revise o veículo pela ficha do motorista.
2. Em **Documentos**, compare **Foto del vehículo** com **Circulación**. Se o veículo não tem placa, você também pode conferir a nota fiscal de compra. Abra a imagem ou use **Ver documento** para ler um PDF.
3. Se tudo coincidir, escolha **Aprobar**. Para pedir uma correção, escolha **Rechazar**, explique ao motorista o que ele precisa corrigir e confirme com **Rechazar vehículo**.
4. Se o veículo já está aprovado e falta confirmar a placa, confira **Otras cuentas con esta chapa** quando aparecer. Use **Confirmar chapa** só depois de verificar no documento do veículo que a placa é dele.

Só uma conta por vez pode ficar online com a mesma placa confirmada. Se o cartão mudou, confira os dados novos antes de decidir.

## Se **Aprobar** estiver desligado

O cartão diz em vermelho o que falta. O mais comum é a carteira de motorista: quando um motorista muda o tipo ou a placa, o app pede outra foto, e essa foto chega sem verificação. Clique no nome do motorista e, em **Documentos** da ficha dele, clique em **Verificar** em **Licencia de conducción**. Depois aprove o veículo nessa mesma ficha, em **Vehículos**.
