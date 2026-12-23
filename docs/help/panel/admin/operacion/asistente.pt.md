---
{
  "title": "Revisar e ajustar a assistente dos motoristas",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "driver-assistant"
  ],
  "screens": [
    "apps/admin/src/app/assistant/page.tsx"
  ]
}
---

1. Em **Assistente**, escolha o período. No topo você vê quantas perguntas houve, quantas ações os motoristas confirmaram, quantas respostas não ajudaram e quantas vezes ela não respondeu. A barra mostra o gasto do mês e o limite.
2. Filtre por **Não ajudou**, **Não soube responder** ou **Não respondeu**, ou busque por motorista ou por uma palavra. Abra uma conversa: ela aparece como o motorista viu, com os dados da conta naquele momento.
3. Se uma resposta sai errada porque a regra falta ou está mal escrita, abra **Perguntas da Ajuda**, corrija nos três idiomas e clique em **Salvar**. Vale a partir da próxima pergunta.

Para ligar, desligar ou mudar os limites, abra **Configurações** e depois **Configuração da plataforma**. As chaves começam por `driver_assistant`. Só um super administrador pode salvá-las. Com `driver_assistant_mode` em `test`, só as contas de teste a veem. Depois de ligar, o app começa a oferecê-la quando o provedor responde, no máximo 10 minutos depois. Se o aviso continua nesta página, a chave do provedor falta ou não funciona.

**Não soube responder** quer dizer que nenhuma frase publicada respondia à pergunta: a assistente disse isso e ofereceu uma pessoa. Ela não inventa texto: responde com frases das perguntas da Ajuda, dos guias e da conta do motorista. Se isso se repete com a mesma pergunta, falta esse tema na Ajuda.

As conversas são apagadas após 90 dias e têm dados da conta de cada motorista. Não as copie para fora do painel.
