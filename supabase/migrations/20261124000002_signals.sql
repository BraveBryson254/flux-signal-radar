-- 02 · Signals
--
-- signals          one row per engine signal (idempotent on engine_id)
-- signal_events    lifecycle: published -> entry -> activated -> tp1 -> breakeven -> tp2 -> closed
--
-- Writes happen only with the service role (the /api/signals/ingest route).
-- Reads are tier-gated by RLS, so paid signals cannot be pulled through the
-- public API by a free user, whatever the UI does.

-- ------------------------------------------------------------- tiers
create or replace function public.tier_rank(t text)
returns integer
language sql
immutable
as $$
  select case t when 'free' then 0 when 'basic' then 1 when 'pro' then 2 when 'elite' then 3 else -1 end;
$$;

-- Mirrors effectiveTier() in src/lib/tiers.ts: an active trial grants Pro.
create or replace function public.effective_tier(p_tier text, p_trial_ends_at timestamptz)
returns text
language sql
stable
as $$
  select case
    when p_trial_ends_at is not null
     and p_trial_ends_at > now()
     and public.tier_rank(p_tier) < public.tier_rank('pro') then 'pro'
    else p_tier
  end;
$$;

create or replace function public.my_tier()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select public.effective_tier(p.tier::text, p.trial_ends_at)
       from public.profiles p where p.id = auth.uid()),
    'free');
$$;

-- Gold = XAU* / GOLD* instruments (XAUUSD, XAUEUR, GOLD, ...). The free tier's
-- daily signal must be Gold.
create or replace function public.is_gold(p_instrument text, p_asset_class text)
returns boolean
language sql
immutable
as $$
  select p_asset_class = 'metals' and p_instrument ~ '^(XAU|GOLD)';
$$;

-- ----------------------------------------------------------- signals
create table if not exists public.signals (
  id             uuid primary key default gen_random_uuid(),
  engine_id      text not null unique,
  engine_version text,
  instrument     text not null,
  asset_class    text not null check (asset_class in ('forex', 'metals', 'indices', 'crypto')),
  direction      text not null check (direction in ('long', 'short')),
  order_type     text not null default 'market' check (order_type in ('market', 'limit', 'stop')),
  confluence     smallint not null check (confluence between 0 and 100),
  session        text not null check (session in ('asian', 'london', 'new-york')),
  timeframe      text not null,
  strategies     text[] not null default '{}',
  risk_reward    numeric(6, 2) not null check (risk_reward > 0),
  entry          numeric(18, 5) not null,
  stop           numeric(18, 5) not null,
  target         numeric(18, 5) not null,
  target2        numeric(18, 5),
  trend          real[] not null default '{}',
  status         text not null default 'pending'
                 check (status in ('pending', 'active', 'tp1', 'breakeven', 'tp2', 'closed', 'cancelled', 'expired')),
  result         text check (result in ('win', 'loss', 'breakeven')),
  realized_r     numeric(7, 2),
  min_tier       text not null default 'basic' check (min_tier in ('free', 'basic', 'pro', 'elite')),
  is_free_daily  boolean not null default false,
  meta           jsonb not null default '{}'::jsonb,
  published_at   timestamptz not null default now(),
  expires_at     timestamptz,
  closed_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  -- price levels must be coherent for the stated direction
  -- the free-tier signal is always Gold
  constraint signals_free_is_gold check (not is_free_daily or public.is_gold(instrument, asset_class)),

  constraint signals_levels_long  check (direction <> 'long'  or (stop < entry and entry < target  and (target2 is null or target2 > target))),
  constraint signals_levels_short check (direction <> 'short' or (stop > entry and entry > target  and (target2 is null or target2 < target)))
);

create index if not exists signals_published_idx on public.signals (published_at desc);
create index if not exists signals_status_idx    on public.signals (status);
create index if not exists signals_free_daily_idx on public.signals (published_at desc) where is_free_daily;

create or replace function public.signals_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists signals_touch on public.signals;
create trigger signals_touch before update on public.signals
  for each row execute function public.signals_touch();

-- The first GOLD signal of each UTC day that clears 75% confluence becomes the
-- free-tier signal. Other markets are never auto-picked. Admins can override
-- with set_free_daily(), which also accepts Gold only.
create or replace function public.signals_pick_free_daily()
returns trigger
language plpgsql
as $$
declare
  day_start timestamptz := date_trunc('day', new.published_at at time zone 'utc') at time zone 'utc';
begin
  if new.is_free_daily or new.confluence < 75 or not public.is_gold(new.instrument, new.asset_class) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('signals_free_daily:' || day_start::text));
  if not exists (
    select 1 from public.signals s
     where s.is_free_daily
       and s.published_at >= day_start
       and s.published_at <  day_start + interval '1 day'
  ) then
    new.is_free_daily := true;
  end if;
  return new;
end;
$$;

drop trigger if exists signals_pick_free_daily on public.signals;
create trigger signals_pick_free_daily before insert on public.signals
  for each row execute function public.signals_pick_free_daily();

create or replace function public.set_free_daily(p_signal uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  day_start timestamptz;
  v_instrument text;
  v_class      text;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select date_trunc('day', published_at at time zone 'utc') at time zone 'utc', instrument, asset_class
    into day_start, v_instrument, v_class from public.signals where id = p_signal;
  if not found then
    raise exception 'signal not found' using errcode = 'P0002';
  end if;
  if not public.is_gold(v_instrument, v_class) then
    raise exception 'the free signal must be a Gold signal' using errcode = '22023';
  end if;
  update public.signals set is_free_daily = false
   where is_free_daily and published_at >= day_start and published_at < day_start + interval '1 day';
  update public.signals set is_free_daily = true where id = p_signal;
end;
$$;

-- ----------------------------------------------------------- events
create table if not exists public.signal_events (
  id              bigserial primary key,
  signal_id       uuid not null references public.signals (id) on delete cascade,
  type            text not null check (type in ('published', 'entry', 'activated', 'tp1', 'breakeven', 'tp2', 'closed', 'cancelled')),
  price           numeric(18, 5),
  r               numeric(7, 2),
  note            text,
  engine_event_id text not null,
  occurred_at     timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  unique (signal_id, engine_event_id)
);

create index if not exists signal_events_signal_idx on public.signal_events (signal_id, occurred_at);

-- Journal entries can point at the signal they were taken from.
alter table public.journal_entries
  add column if not exists signal_id uuid references public.signals (id) on delete set null;
create index if not exists journal_entries_signal_idx on public.journal_entries (signal_id);

-- -------------------------------------------------------------- RLS
alter table public.signals       enable row level security;
alter table public.signal_events enable row level security;

drop policy if exists signals_read on public.signals;
create policy signals_read on public.signals
  for select to authenticated
  using (
    is_free_daily
    or public.tier_rank(public.my_tier()) >= public.tier_rank(min_tier)
    or public.is_admin()
  );

drop policy if exists signals_admin_update on public.signals;
create policy signals_admin_update on public.signals
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Visibility of an event follows its signal (the sub-select is itself RLS-filtered).
drop policy if exists signal_events_read on public.signal_events;
create policy signal_events_read on public.signal_events
  for select to authenticated
  using (exists (select 1 from public.signals s where s.id = signal_events.signal_id));

revoke all on public.signals, public.signal_events from anon;
revoke insert, delete on public.signals, public.signal_events from authenticated;
revoke update on public.signal_events from authenticated;

-- Admins may only change routing fields from the client; levels and results
-- come from the engine through the service role.
revoke update on public.signals from authenticated;
grant  select on public.signals, public.signal_events to authenticated;   -- rows are filtered by RLS
grant  update (is_free_daily, min_tier) on public.signals to authenticated;

-- ---------------------------------------------- delayed public teaser
-- Logged-out landing page: what the engine did an hour or more ago, with
-- no price levels. Adjust the interval to taste.
create or replace view public.signals_teaser as
  select id, instrument, asset_class, direction, confluence, session, timeframe,
         strategies, risk_reward, status, result, realized_r, published_at
    from public.signals
   where published_at <= now() - interval '1 hour';

grant select on public.signals_teaser to anon, authenticated;

-- ---------------------------------------------------------- realtime
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'signals') then
      alter publication supabase_realtime add table public.signals;
    end if;
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'signal_events') then
      alter publication supabase_realtime add table public.signal_events;
    end if;
  end if;
end $$;
