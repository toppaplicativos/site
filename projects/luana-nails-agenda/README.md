# Luana Nails Agenda

Aplicação própria de agendamento para a Luana Nails. O código fica versionado, pode ser editado sem depender de uma plataforma de link-in-bio e usa:

- Node.js 20, sem framework obrigatório e sem dependências de runtime;
- Supabase para banco, autenticação administrativa e RLS;
- Google Calendar para disponibilidade real e criação dos eventos;
- frontend mobile-first servido pelo mesmo processo;
- Docker para publicação em uma VPS com Nginx ou Caddy na frente.

## Estado atual

O projeto Supabase já foi criado na região `sa-east-1` com o ref `pbiwsrojyjpiaaohsqlb` e a migração inicial aplicada. O app está pronto para receber as credenciais privadas e ser publicado.

O horário inicial do banco é provisório: segunda a sexta, 09:00–18:00; sábado, 09:00–13:00; domingo fechado. Confirme esses horários com a Luana antes de abrir a agenda ao público.

## Desenvolvimento local

```bash
cp .env.example .env
# preencha as variáveis privadas no .env
npm run check
npm start
```

Abra `http://localhost:8080/` para o agendamento e `http://localhost:8080/admin/` para o painel.

## Configuração do Google Calendar

1. No Google Cloud, crie um projeto ou use um existente.
2. Habilite a Google Calendar API.
3. Configure a tela de consentimento OAuth.
4. Crie um cliente OAuth do tipo Web application.
5. Cadastre exatamente `GOOGLE_REDIRECT_URI` como URI autorizada.
6. Preencha `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e `GOOGLE_REDIRECT_URI` no ambiente do VPS.
7. Crie o primeiro usuário em Supabase Auth e permita o email por `ADMIN_EMAILS`.
8. Entre em `/admin/` e clique em “Conectar Google Calendar”.

O refresh token do Google é cifrado antes de ser salvo em `public.calendar_connections`. A chave `TOKEN_ENCRYPTION_KEY` precisa ser preservada; se for trocada, será necessário conectar o Google novamente.

## Publicação em VPS

```bash
cp .env.example .env
# edite .env com valores reais
docker compose up -d --build
```

Coloque um proxy reverso HTTPS apontando para `127.0.0.1:8080`. O domínio final deve ser o mesmo usado no callback OAuth. Nunca coloque `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_SECRET` ou `TOKEN_ENCRYPTION_KEY` no frontend, no GitHub ou em mensagens.

O arquivo `Caddyfile.example` mostra a configuração mínima para Caddy, que também cuida do certificado HTTPS.

## Rotas principais

| Rota | Uso |
| --- | --- |
| `GET /` | página pública de agendamento |
| `GET /api/services` | serviços ativos e preços |
| `GET /api/availability` | horários livres para uma data/serviço |
| `POST /api/bookings` | cria uma reserva e evento no Google |
| `GET /admin/` | painel administrativo |
| `GET /auth/google/start` | inicia conexão do Calendar para um admin |
| `GET /health` | healthcheck do container |

## Segurança

O navegador fala apenas com a API do app. A service role key fica exclusivamente no servidor. As tabelas expostas estão com RLS; as tabelas internas têm políticas explícitas de negação para `anon` e `authenticated`, enquanto o backend usa a service role. A constraint de exclusão no Postgres impede duas reservas ativas no mesmo intervalo.
