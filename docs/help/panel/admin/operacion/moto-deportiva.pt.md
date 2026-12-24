---
{
  "title": "Verificar se os passageiros podem pedir Moto Deportiva",
  "date": "2026-12-18",
  "audience": "panel/admin",
  "features": [
    "panel-sport"
  ],
  "screens": [
    "apps/admin/src/app/moto-deportiva/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

Somente a função **Superadministrador** permite abrir **Moto Deportiva**. Confira dois pontos antes de alterar qualquer configuração.

1. Procure o aviso **Tarjeta quitada de la app**. Quando ele aparece, o cartão está oculto no app e no site. Ninguém pode pedir o serviço e os avisos ficam suspensos. As pessoas inscritas continuam na lista.
2. Veja o **Estado**. Com o cartão visível, os passageiros podem pedir o serviço quando aparece **Disponible**. Se aparecer **Ocupada** ou **Activada · piloto desconectado**, ativar o serviço de novo não libera um piloto.

## Alterar o que o passageiro vê

- **Desactivar** interrompe os pedidos. Se o cartão estiver visível, ele continua aparecendo com o serviço indisponível. **Quitar tarjeta de la app** também o oculta no site.
- **Activar** e **Poner tarjeta en la app** são ações distintas. Ambas podem enviar avisos às pessoas inscritas. Leia a mensagem e confira o número de inscritos antes de confirmar. Se queria apenas consultar o estado, escolha **Cancelar**.

## Conferir pilotos e atividade

Em **Pilotos**, consulte a lista antes de incluir alguém. Use o telefone confirmado de um motorista aprovado com moto ativa. Ao selecionar **Agregar**, a alteração é aplicada imediatamente. Enquanto estiver na lista, o motorista só receberá ofertas de Moto Deportiva.

Em **Métricas**, escolha 7, 30 ou 90 dias. **Horas con el piloto en línea** usa apenas os dados dos últimos 30 dias.
