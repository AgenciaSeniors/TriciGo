---
{
  "title": "Verificar se os passageiros podem pedir Moto Deportiva",
  "date": "2026-12-25",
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
2. Veja o **Estado**. Com o cartão visível, os passageiros podem pedir o serviço quando aparece **Disponible**. **Activada · ninguna moto deportiva libre en línea** significa que agora nenhuma moto esportiva está conectada e livre: ativar o serviço de novo não muda isso. Sem motos esportivas aprovadas, o cartão não aparece no app.

## Alterar o que o passageiro vê

- **Desactivar** interrompe os pedidos. Se o cartão estiver visível, ele continua aparecendo com o serviço indisponível. **Quitar tarjeta de la app** também o oculta no site.
- **Activar** e **Poner tarjeta en la app** são ações distintas. Ambas podem enviar avisos às pessoas inscritas. Leia a mensagem e confira o número de inscritos antes de confirmar. Se queria apenas consultar o estado, escolha **Cancelar**.

## Conferir motos esportivas e atividade

Os pilotos não são mais incluídos por telefone. Os motoristas marcam a moto como esportiva ao adicioná-la ou editá-la, e a marca é revisada na fila de veículos a revisar, no cartão do veículo. Em **Motos deportivas** você vê cada uma com o motorista: **Aprobada** recebe pedidos de Moto Deportiva além dos de moto, e **Por revisar** leva a essa fila.

Em **Métricas**, escolha 7, 30 ou 90 dias. **Horas con el piloto en línea** conta os motoristas com uma moto esportiva aprovada e usa apenas os dados dos últimos 30 dias.
