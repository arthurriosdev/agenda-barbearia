# Agenda Barbearia

Site de apresentação e agendamento online para uma barbearia. Clientes escolhem um serviço, consultam horários livres e solicitam um horário; a equipe entra em uma área restrita para acompanhar, confirmar ou cancelar os agendamentos.

> **Nome provisório:** “Corte Certo”. Textos, serviços e preços iniciais são exemplos e podem ser alterados em `public/index.html` e na função de carga inicial em `server.js`.

## Recursos

- Página pública responsiva com serviços e formulário de agendamento.
- Disponibilidade calculada para terça a sábado, das 9h às 19h, considerando duração do serviço e horários já reservados.
- Banco SQLite local persistente, criado automaticamente em `data/agenda.sqlite`.
- Painel da equipe com login, filtro por data e ações para confirmar ou cancelar.
- Sessão administrativa com cookie `HttpOnly`, proteção contra tentativas repetidas de login e consultas privadas protegidas.
- Sem dependências externas: usa Node.js e módulos incluídos no runtime.

## Executar localmente

Requer Node.js 22.13 ou superior.

```bash
ADMIN_PASSWORD='escolha-uma-senha-forte' \
SESSION_SECRET='gere-um-segredo-aleatorio-longo' \
npm start
```

Abra `http://localhost:3000` para o site e `http://localhost:3000/admin` para a área da equipe. A primeira execução cria o banco e três serviços de exemplo. Os agendamentos ficam armazenados localmente; faça backup do arquivo do banco se precisar preservar os dados.

Para desenvolver com reinicialização automática:

```bash
ADMIN_PASSWORD='escolha-uma-senha-forte' npm run dev
```

Executar os testes:

```bash
npm test
```

## Configuração

| Variável | Uso |
| --- | --- |
| `PORT` | Porta HTTP; padrão `3000`. |
| `HOST` | Interface de rede; padrão `0.0.0.0`. |
| `ADMIN_PASSWORD` | Obrigatória; senha usada pela equipe. |
| `SESSION_SECRET` | Segredo para assinar sessões. Se omitida, um segredo aleatório é gerado a cada início. |
| `DB_PATH` | Caminho opcional do arquivo SQLite. |
| `NODE_ENV` | Defina como `production` para cookies de sessão com flag `Secure` (HTTPS). |
| `TZ` | Fuso horário da barbearia; padrão `America/Sao_Paulo`. |

Em produção, defina `ADMIN_PASSWORD` e `SESSION_SECRET` como variáveis secretas no serviço de hospedagem, use HTTPS e escolha armazenamento persistente para o arquivo SQLite. O site requer um servidor Node.js; hospedagem de arquivos estáticos, como GitHub Pages, não executa a API nem o banco.

## Personalização

- Altere o nome provisório, textos, horários exibidos e links em `public/index.html`.
- Ajuste horários comerciais e intervalo entre horários no início de `server.js`.
- Edite os serviços e preços de exemplo na carga inicial de `server.js`. Para aplicar uma nova lista em um banco já existente, atualize os dados da tabela `services` no SQLite.
- A interface está em `public/styles.css`; a página de agendamento e o painel usam JavaScript sem framework.
