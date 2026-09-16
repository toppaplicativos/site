# Arquitetura

```mermaid
flowchart TD
  Cliente[Cliente no Instagram] --> Web[Frontend mobile-first]
  Web --> API[Node API na VPS]
  API --> DB[(Supabase Postgres + Auth)]
  API --> Calendar[Google Calendar FreeBusy + Events]
  Admin[Luana / admin] --> Web
```

## Fluxo público

1. A cliente escolhe o serviço.
2. A API lê horário de funcionamento, bloqueios, reservas ativas e FreeBusy do Google Calendar.
3. A interface mostra somente slots que cabem inteiros na janela disponível.
4. O backend grava primeiro uma reserva `pending`; a constraint `bookings_no_overlap` trata concorrência.
5. O backend cria o evento no Google Calendar e confirma a reserva.
6. Se o Calendar falhar, a reserva é marcada como `failed` e o horário volta a ficar livre.

## Fluxo administrativo

O login usa o Supabase Auth com email e senha. A sessão é guardada em cookie `HttpOnly`, `Secure` em produção e assinada com `SESSION_SECRET`. O acesso é liberado somente para uma linha ativa em `public.admin_users` ou para um email explicitamente configurado durante o bootstrap.

## Independência

O frontend, a API, as migrações e o container são arquivos editáveis no GitHub. A aplicação não depende de copiar código de uma ferramenta de terceiros. Ainda existem dependências operacionais legítimas: a VPS, o projeto Supabase e o Google Cloud são os serviços que armazenam dados e fornecem o calendário.
