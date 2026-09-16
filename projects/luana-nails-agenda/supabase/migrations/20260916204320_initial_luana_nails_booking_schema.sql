create extension if not exists pgcrypto;
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

create table if not exists public.business_settings (
  id boolean primary key default true check (id),
  business_name text not null default 'Luana Nails',
  timezone text not null default 'America/Fortaleza',
  slot_interval_minutes integer not null default 30 check (slot_interval_minutes between 5 and 120),
  booking_horizon_days integer not null default 60 check (booking_horizon_days between 1 and 365),
  buffer_minutes integer not null default 0 check (buffer_minutes between 0 and 180),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  category text not null default 'Serviço',
  description text not null default '',
  price_cents integer not null check (price_cents >= 0),
  duration_minutes integer not null check (duration_minutes between 15 and 720),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.working_hours (
  weekday smallint primary key check (weekday between 0 and 6),
  start_local time not null,
  end_local time not null,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  check (end_local > start_local)
);

create table if not exists public.blocked_periods (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null default '',
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id),
  client_name text not null check (char_length(trim(client_name)) between 2 and 120),
  client_phone text not null check (char_length(trim(client_phone)) between 8 and 40),
  client_email text,
  note text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  timezone text not null default 'America/Fortaleza',
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled', 'failed')),
  google_event_id text,
  idempotency_key text not null unique,
  source text not null default 'instagram_bio',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'owner' check (role in ('owner', 'staff')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.calendar_connections (
  id uuid primary key default gen_random_uuid(),
  provider text not null unique default 'google' check (provider = 'google'),
  calendar_id text not null default 'primary',
  account_email text not null,
  refresh_token_encrypted text not null,
  scopes text not null default '',
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_error text
);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists business_settings_updated_at on public.business_settings;
create trigger business_settings_updated_at before update on public.business_settings for each row execute function public.set_updated_at();
drop trigger if exists services_updated_at on public.services;
create trigger services_updated_at before update on public.services for each row execute function public.set_updated_at();
drop trigger if exists working_hours_updated_at on public.working_hours;
create trigger working_hours_updated_at before update on public.working_hours for each row execute function public.set_updated_at();
drop trigger if exists bookings_updated_at on public.bookings;
create trigger bookings_updated_at before update on public.bookings for each row execute function public.set_updated_at();
drop trigger if exists calendar_connections_updated_at on public.calendar_connections;
create trigger calendar_connections_updated_at before update on public.calendar_connections for each row execute function public.set_updated_at();

create index if not exists bookings_service_id_idx on public.bookings(service_id);
create index if not exists bookings_starts_at_idx on public.bookings(starts_at);
create index if not exists blocked_periods_starts_at_idx on public.blocked_periods(starts_at);

alter table public.business_settings enable row level security;
alter table public.services enable row level security;
alter table public.working_hours enable row level security;
alter table public.blocked_periods enable row level security;
alter table public.bookings enable row level security;
alter table public.admin_users enable row level security;
alter table public.calendar_connections enable row level security;

drop policy if exists services_public_read on public.services;
create policy services_public_read on public.services for select to anon, authenticated using (active = true);
drop policy if exists working_hours_public_read on public.working_hours;
create policy working_hours_public_read on public.working_hours for select to anon, authenticated using (active = true);
drop policy if exists admin_users_self_read on public.admin_users;
create policy admin_users_self_read on public.admin_users for select to authenticated using (user_id = auth.uid() and active = true);

drop policy if exists blocked_periods_no_public_access on public.blocked_periods;
create policy blocked_periods_no_public_access on public.blocked_periods for all to anon, authenticated using (false) with check (false);
drop policy if exists bookings_no_public_access on public.bookings;
create policy bookings_no_public_access on public.bookings for all to anon, authenticated using (false) with check (false);
drop policy if exists business_settings_no_public_access on public.business_settings;
create policy business_settings_no_public_access on public.business_settings for all to anon, authenticated using (false) with check (false);
drop policy if exists calendar_connections_no_public_access on public.calendar_connections;
create policy calendar_connections_no_public_access on public.calendar_connections for all to anon, authenticated using (false) with check (false);

alter table public.bookings drop constraint if exists bookings_no_overlap;
alter table public.bookings add constraint bookings_no_overlap
  exclude using gist (
    tstzrange(starts_at, ends_at, '[)') with =
  ) where (status in ('pending', 'confirmed'));

insert into public.business_settings (id, business_name, timezone, slot_interval_minutes, booking_horizon_days, buffer_minutes)
values (true, 'Luana Nails', 'America/Fortaleza', 30, 60, 0)
on conflict (id) do nothing;

insert into public.working_hours (weekday, start_local, end_local, active)
values
  (0, '09:00', '18:00', false),
  (1, '09:00', '18:00', true),
  (2, '09:00', '18:00', true),
  (3, '09:00', '18:00', true),
  (4, '09:00', '18:00', true),
  (5, '09:00', '18:00', true),
  (6, '09:00', '13:00', true)
on conflict (weekday) do nothing;

insert into public.services (name, slug, category, description, price_cents, duration_minutes, sort_order)
values
  ('Molde F1', 'molde-f1', 'Aplicação', 'Alongamento com molde F1, estrutura fina e acabamento cuidadoso.', 10000, 150, 10),
  ('Banho de gel', 'banho-de-gel', 'Aplicação', 'Reforço e proteção para unhas naturais.', 7000, 120, 20),
  ('Esmaltação em gel', 'esmaltacao-em-gel', 'Aplicação', 'Cor em gel com brilho e durabilidade.', 4000, 75, 30),
  ('Blindagem + esmaltação em gel', 'blindagem-esmaltacao-gel', 'Aplicação', 'Blindagem com esmaltação em gel para um acabamento resistente.', 7000, 120, 40),
  ('Banho de gel natural', 'manutencao-banho-gel-natural', 'Manutenção', 'Manutenção natural do banho de gel.', 8000, 120, 50),
  ('Alongamento com esmaltação em gel', 'manutencao-alongamento-gel', 'Manutenção', 'Manutenção do alongamento com esmaltação em gel.', 9000, 150, 60),
  ('Manutenção natural de outra profissional', 'manutencao-outra-profissional', 'Manutenção', 'Avaliação e manutenção de trabalho feito por outra profissional.', 8500, 150, 70),
  ('Remoção', 'remocao', 'Adicionais', 'Remoção completa do produto.', 3000, 45, 80),
  ('Remoção para reaplicação', 'remocao-reaplicacao', 'Adicionais', 'Remoção preparada para um novo procedimento.', 2000, 30, 90)
on conflict (slug) do nothing;
