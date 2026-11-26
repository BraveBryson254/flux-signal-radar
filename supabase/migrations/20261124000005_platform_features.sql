-- 05 · Platform features that used to be cosmetic
--   support tickets, billing events, AI coach usage, competitions with real
--   dates, public track record, admin statistics.

-- ------------------------------------------------------------ support
create table if not exists public.support_tickets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  email       text,
  category    text not null default 'general' check (category in ('general', 'billing', 'signals', 'account', 'bug')),
  subject     text not null check (char_length(subject) between 3 and 140),
  message     text not null check (char_length(message) between 5 and 4000),
  status      text not null default 'open' check (status in ('open', 'answered', 'closed')),
  admin_reply text,
  replied_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists support_tickets_user_idx on public.support_tickets (user_id, created_at desc);
create index if not exists support_tickets_status_idx on public.support_tickets (status, created_at desc);

create or replace function public.support_ticket_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare n integer;
begin
  new.email := (select p.email from public.profiles p where p.id = new.user_id);
  new.status := 'open';
  new.admin_reply := null;
  new.replied_at := null;
  select count(*) into n from public.support_tickets
   where user_id = new.user_id and created_at > now() - interval '1 day';
  if n >= 5 then
    raise exception 'ticket limit reached for today' using errcode = '53400';
  end if;
  return new;
end;
$$;
drop trigger if exists support_tickets_guard on public.support_tickets;
create trigger support_tickets_guard before insert on public.support_tickets
  for each row execute function public.support_ticket_guard();

alter table public.support_tickets enable row level security;
drop policy if exists support_tickets_read on public.support_tickets;
create policy support_tickets_read on public.support_tickets for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists support_tickets_insert on public.support_tickets;
create policy support_tickets_insert on public.support_tickets for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists support_tickets_admin_update on public.support_tickets;
create policy support_tickets_admin_update on public.support_tickets for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select, insert on public.support_tickets to authenticated;
revoke update on public.support_tickets from authenticated;
grant update (status, admin_reply, replied_at) on public.support_tickets to authenticated;

-- ------------------------------------------------------------ billing
-- Stripe webhook deliveries, so a retried event is never applied twice.
-- Written by the server (service role) only.
create table if not exists public.stripe_events (
  id          text primary key,
  type        text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;   -- no policies: clients cannot touch it

-- ---------------------------------------------------------- AI coach
create table if not exists public.coach_usage (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day     date not null default (now() at time zone 'utc')::date,
  count   integer not null default 0,
  primary key (user_id, day)
);
alter table public.coach_usage enable row level security;
drop policy if exists coach_usage_read_own on public.coach_usage;
create policy coach_usage_read_own on public.coach_usage for select to authenticated using (user_id = auth.uid());

-- Atomically counts a coach message against a daily limit.
-- Returns the new count, or -1 when the limit is already reached. Server only.
create or replace function public.coach_take(p_user uuid, p_limit integer)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare n integer;
begin
  insert into public.coach_usage (user_id, day, count) values (p_user, (now() at time zone 'utc')::date, 0)
  on conflict (user_id, day) do nothing;
  update public.coach_usage set count = count + 1
   where user_id = p_user and day = (now() at time zone 'utc')::date and count < p_limit
   returning count into n;
  return coalesce(n, -1);
end;
$$;
revoke all on function public.coach_take(uuid, integer) from public, anon, authenticated;
grant execute on function public.coach_take(uuid, integer) to service_role;

-- ------------------------------------------------------- competitions
create table if not exists public.competitions (
  id        text primary key,
  name      text not null,
  type      text not null check (type in ('Weekly', 'Monthly', 'Seasonal')),
  prize     text not null default '',
  starts_at timestamptz not null,
  ends_at   timestamptz not null check (ends_at > starts_at)
);
alter table public.competitions enable row level security;
drop policy if exists competitions_read on public.competitions;
create policy competitions_read on public.competitions for select to anon, authenticated using (true);
drop policy if exists competitions_admin_write on public.competitions;
create policy competitions_admin_write on public.competitions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select on public.competitions to anon, authenticated;
grant insert, update, delete on public.competitions to authenticated;

-- Keeps the recurring competitions rolling: this week's two weeklies and this
-- month's championship, created on first call (idempotent, safe for any user).
create or replace function public.ensure_competitions()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  w0 timestamptz := date_trunc('week',  now() at time zone 'utc') at time zone 'utc';
  m0 timestamptz := date_trunc('month', now() at time zone 'utc') at time zone 'utc';
  wk text := to_char(now() at time zone 'utc', 'IYYY"-W"IW');
  mo text := to_char(now() at time zone 'utc', 'YYYY-MM');
begin
  insert into public.competitions (id, name, type, prize, starts_at, ends_at) values
    ('wk-demo-' || wk, 'Weekly Demo Cup',        'Weekly',  '1 month Elite x 3', w0, w0 + interval '7 days'),
    ('wk-gold-' || wk, 'Gold Sniper Challenge',  'Weekly',  '500 coins + badge', w0, w0 + interval '7 days'),
    ('mo-'      || mo, to_char(now() at time zone 'utc', 'FMMonth') || ' Monthly Championship', 'Monthly', 'Elite annual + trophy',
                       m0, m0 + interval '1 month')
  on conflict (id) do nothing;
end;
$$;
revoke all on function public.ensure_competitions() from public, anon;
grant execute on function public.ensure_competitions() to authenticated;

select public.ensure_competitions();

-- ------------------------------------------------------ track record
-- Public, aggregate-only, computed from closed signals. No prices, no PII.
create or replace view public.signal_stats as
  select count(*) filter (where status = 'closed')::integer                           as closed_count,
         count(*) filter (where result = 'win')::integer                              as wins,
         count(*) filter (where result = 'loss')::integer                             as losses,
         count(*) filter (where result = 'breakeven')::integer                        as breakevens,
         coalesce(round(avg(realized_r) filter (where status = 'closed')::numeric, 2), 0) as avg_r,
         coalesce(round(sum(realized_r) filter (where status = 'closed')::numeric, 2), 0) as total_r,
         case when count(*) filter (where result in ('win', 'loss')) = 0 then 0
              else round(100.0 * count(*) filter (where result = 'win')
                         / count(*) filter (where result in ('win', 'loss')), 1) end   as win_rate
    from public.signals;
grant select on public.signal_stats to anon, authenticated;

-- ------------------------------------------------------------- admin
create or replace function public.admin_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare r jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'users',          (select count(*) from public.profiles),
    'signups_7d',     (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'active_trials',  (select count(*) from public.profiles where tier = 'free' and trial_ends_at > now()),
    'tiers',          jsonb_build_object(
                        'free',  (select count(*) from public.profiles where tier = 'free'),
                        'basic', (select count(*) from public.profiles where tier = 'basic'),
                        'pro',   (select count(*) from public.profiles where tier = 'pro'),
                        'elite', (select count(*) from public.profiles where tier = 'elite')),
    'mrr',            (select coalesce(sum(case tier when 'basic' then 10 when 'pro' then 20 when 'elite' then 30 else 0 end), 0)
                         from public.profiles where subscription_status in ('active', 'trialing', 'past_due')),
    'open_tickets',   (select count(*) from public.support_tickets where status = 'open'),
    'signals_total',  (select count(*) from public.signals),
    'signals_active', (select count(*) from public.signals where status in ('pending', 'active', 'tp1', 'breakeven', 'tp2'))
  ) into r;
  return r;
end;
$$;
revoke all on function public.admin_stats() from public, anon;
grant execute on function public.admin_stats() to authenticated;
