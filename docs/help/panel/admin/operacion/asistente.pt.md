---
{
  "title": "Revisar e ajustar a assistente dos motoristas",
  "date": "2026-12-24",
  "audience": "panel/admin",
  "features": [
    "driver-assistant",
    "rider-assistant"
  ],
  "screens": [
    "apps/admin/src/app/assistant/page.tsx"
  ]
}
---

O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.

No topo você escolhe o app: **Conductores** (motoristas) ou **Pasajeros** (passageiros). Cada um tem a sua própria assistente, com as suas conversas, os seus números e o seu limite de gasto; o que segue vale para os dois.

1. Em **Asistente**, escolha o período. No topo você vê quantas perguntas houve, quantas ações os motoristas confirmaram, quantas respostas não ajudaram e quantas vezes ela não respondeu. A barra mostra o gasto do mês e o limite.
2. Filtre por **No sirvió**, **No supo contestar** ou **No contestó**, ou busque por motorista ou por uma palavra. Abra uma conversa: ela aparece como o motorista viu, com os dados da conta naquele momento.
3. Se uma resposta sai errada porque a regra falta ou está mal escrita, abra **Preguntas de Ayuda**, corrija nos três idiomas e clique em **Guardar**. Vale a partir da próxima pergunta.

Para ligar, desligar ou mudar os limites, abra **Ajustes** e depois **Configuración de plataforma**. As chaves começam por `driver_assistant`, e as da assistente dos passageiros, por `rider_assistant`. Só um super administrador pode salvá-las. Com `driver_assistant_mode` em `test`, só as contas de teste a veem. Depois de ligar, o app começa a oferecê-la quando o provedor responde, no máximo 10 minutos depois. Se o aviso continua nesta página, a chave do provedor falta ou não funciona.

**No supo contestar** quer dizer que nenhuma frase publicada respondia à pergunta: a assistente disse isso e ofereceu uma pessoa. Ela não inventa texto: responde com frases das perguntas da Ajuda, dos guias e da conta do motorista. Se isso se repete com a mesma pergunta, falta esse tema na Ajuda.

As conversas são apagadas após 90 dias e têm dados da conta de cada motorista. Não as copie para fora do painel.
