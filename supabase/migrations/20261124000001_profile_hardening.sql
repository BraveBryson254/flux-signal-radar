-- 01 · Profile hardening
--
-- Problem: the browser could write profiles.tier / xp / coins / level
-- directly (supabase.from("profiles").update(...)). Whether that worked
-- depended on RLS policies that were never versioned. This migration makes
-- the guarantee independent of those policies:
--   * a BEFORE UPDATE trigger rejects client writes to server-managed columns
--   * rewards and login streaks move into SECURITY DEFINER functions
--   * adds profiles.role so admin access can be enforced server-side
--
-- Assumes: profiles.claimed_mission_ids is text[] and last_login_date is
-- date or text ('YYYY-MM-DD'). Adjust if your live schema differs.

-- ---------------------------------------------------------------- roles
alter table public.profiles
  add column if not exists role text not null default 'user';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_role_check') then
    alter table public.profiles
      add constraint profiles_role_check check (role in ('user', 'admin'));
  end if;
end $$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false);
$$;

-- ------------------------------------------------------- column guard
-- current_user is the executing role: 'authenticated'/'anon' for direct
-- PostgREST writes, the function owner inside SECURITY DEFINER functions,
-- and service_role / postgres for server code. Only the first group is blocked.
create or replace function public.profiles_protect_columns()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if new.id                  is distinct from old.id
    or new.tier::text          is distinct from old.tier::text
    or new.trial_ends_at       is distinct from old.trial_ends_at
    or new.referral_code       is distinct from old.referral_code
    or new.referred_by_code    is distinct from old.referred_by_code
    or new.email               is distinct from old.email
    or new.stripe_customer_id     is distinct from old.stripe_customer_id
    or new.stripe_subscription_id is distinct from old.stripe_subscription_id
    or new.subscription_status    is distinct from old.subscription_status
    or new.current_period_end     is distinct from old.current_period_end
    or new.cancel_at_period_end   is distinct from old.cancel_at_period_end
    or new.role                is distinct from old.role
    or new.xp                  is distinct from old.xp
    or new.level               is distinct from old.level
    or new.coins               is distinct from old.coins
    or new.claimed_mission_ids is distinct from old.claimed_mission_ids
    or new.login_streak        is distinct from old.login_streak
    or new.last_login_date::text is distinct from old.last_login_date::text
    then
      raise exception 'profiles: tier, role, rewards and streak columns are server-managed'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_columns on public.profiles;
create trigger profiles_protect_columns
  before update on public.profiles
  for each row execute function public.profiles_protect_columns();

-- ------------------------------------------------------ login streak
create or replace function public.touch_login()
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid   uuid := auth.uid();
  today date := (now() at time zone 'utc')::date;
  prof  public.profiles;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  update public.profiles p
     set login_streak = case
           when p.last_login_date::text = today::text                then p.login_streak
           when p.last_login_date::text = (today - 1)::text          then p.login_streak + 1
           else 1
         end,
         last_login_date = today
   where p.id = uid
   returning * into prof;

  return prof;
end;
$$;

-- ----------------------------------------------------------- rewards
create table if not exists public.mission_rewards (
  id         text primary key,
  xp         integer not null check (xp >= 0),
  coins      integer not null default 0 check (coins >= 0),
  min_streak integer
);

insert into public.mission_rewards (id, xp, coins, min_streak) values
  ('m1',  20, 5, null),
  ('m2',  30, 5, null),
  ('m3',  40, 5, null),
  ('m4',  25, 5, null),
  ('w1', 100, 5, 5),
  ('w2', 150, 5, null),
  ('w3', 120, 5, null)
on conflict (id) do nothing;

create table if not exists public.reward_claims (
  id         bigserial primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  ref        text not null,
  kind       text not null,
  xp         integer not null,
  coins      integer not null,
  created_at timestamptz not null default now(),
  unique (user_id, ref)
);

create index if not exists reward_claims_user_day_idx
  on public.reward_claims (user_id, created_at desc);

alter table public.mission_rewards enable row level security;
alter table public.reward_claims   enable row level security;

drop policy if exists mission_rewards_read on public.mission_rewards;
create policy mission_rewards_read on public.mission_rewards
  for select to authenticated using (true);

drop policy if exists reward_claims_read_own on public.reward_claims;
create policy reward_claims_read_own on public.reward_claims
  for select to authenticated using (user_id = auth.uid());

revoke insert, update, delete on public.mission_rewards, public.reward_claims
  from anon, authenticated;

-- Missions reset: m* daily, w* weekly. A claim row is keyed "<id>@<period>".
create or replace function public.current_claimed_missions(p_uid uuid)
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(split_part(ref, '@', 1)), '{}')
    from public.reward_claims
   where user_id = p_uid and kind = 'mission'
     and (   ref like 'm%@' || to_char((now() at time zone 'utc')::date, 'YYYY-MM-DD')
          or ref like 'w%@' || to_char((now() at time zone 'utc')::date, 'IYYY-"W"IW'));
$$;

-- What the user has actually done, computed from real rows. This is what a
-- mission claim is checked against; the browser's idea of "done" is ignored.
--   m1 logged in today          m2 finished a lesson today
--   m3 logged a trade today     m4 played a game today
--   w1 5-day streak             w2 finished 3 lessons this week
--   w3 entered a competition this week
create or replace function public.mission_status(p_uid uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  d0 timestamptz := date_trunc('day',  now() at time zone 'utc') at time zone 'utc';
  w0 timestamptz := date_trunc('week', now() at time zone 'utc') at time zone 'utc';
  prof public.profiles;
begin
  select * into prof from public.profiles where id = p_uid;
  if not found then return '{}'::jsonb; end if;
  return jsonb_build_object(
    'm1', prof.last_login_date::text = ((now() at time zone 'utc')::date)::text,
    'm2', exists (select 1 from public.academy_progress a where a.user_id = p_uid and a.item_type = 'lesson' and a.created_at >= d0),
    'm3', exists (select 1 from public.journal_entries j where j.user_id = p_uid and j.created_at >= d0),
    'm4', exists (select 1 from public.reward_claims c where c.user_id = p_uid and c.kind = 'game' and c.created_at >= d0)
          or exists (select 1 from public.arena_scores s where s.user_id = p_uid and s.updated_at >= d0),
    'w1', prof.login_streak >= 5,
    'w2', (select count(*) from public.academy_progress a where a.user_id = p_uid and a.item_type = 'lesson' and a.created_at >= w0) >= 3,
    'w3', exists (select 1 from public.competition_entries e where e.user_id = p_uid and e.created_at >= w0)
  );
end;
$$;

create or replace function public.my_mission_status()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'done',    public.mission_status(auth.uid()),
    'claimed', to_jsonb(public.current_claimed_missions(auth.uid())));
$$;

-- touch_login also refreshes the profile's list of missions claimed in the
-- current day / week, so the list resets by itself.
create or replace function public.touch_login()
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid   uuid := auth.uid();
  today date := (now() at time zone 'utc')::date;
  prof  public.profiles;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  update public.profiles p
     set login_streak = case
           when p.last_login_date::text = today::text                then p.login_streak
           when p.last_login_date::text = (today - 1)::text          then p.login_streak + 1
           else 1
         end,
         last_login_date = today,
         claimed_mission_ids = public.current_claimed_missions(uid)
   where p.id = uid
   returning * into prof;

  return prof;
end;
$$;

-- claim_reward: the only way a client gains XP/coins.
--   missions  -> must really be done (mission_status), amounts from mission_rewards
--   game-*    -> capped per claim
--   lesson-*  -> capped per claim
--   game/lesson rewards share a daily XP ceiling
-- Caps bound abuse; they do not prove a game was actually played.
create or replace function public.claim_reward(
  p_ref   text,
  p_xp    integer default 0,
  p_coins integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid        uuid := auth.uid();
  today      date := (now() at time zone 'utc')::date;
  prof       public.profiles;
  v_kind     text;
  v_key      text := p_ref;
  v_xp       integer;
  v_coins    integer;
  v_min      integer;
  v_day_xp   integer;
  v_inserted integer;
  v_new_xp   integer;
  v_new_lvl  integer;
  v_claimed  text[];
  c_daily_cap constant integer := 2000;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_ref is null or length(p_ref) = 0 or length(p_ref) > 120 then
    raise exception 'invalid reward reference' using errcode = '22023';
  end if;

  select * into prof from public.profiles where id = uid for update;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  if p_ref like 'game-%' then
    v_kind := 'game';
    v_xp := least(greatest(coalesce(p_xp, 0), 0), 100);
    v_coins := least(greatest(coalesce(p_coins, 0), 0), 10);
  elsif p_ref like 'lesson-%' then
    v_kind := 'lesson';
    v_xp := least(greatest(coalesce(p_xp, 0), 0), 120);
    v_coins := least(greatest(coalesce(p_coins, 0), 0), 5);
  else
    v_kind := 'mission';
    select r.xp, r.coins, r.min_streak into v_xp, v_coins, v_min
      from public.mission_rewards r where r.id = p_ref;
    if not found then
      raise exception 'unknown mission %', p_ref using errcode = '22023';
    end if;
    if v_min is not null and prof.login_streak < v_min then
      raise exception 'mission requires a % day streak', v_min using errcode = '22023';
    end if;
    if not coalesce((public.mission_status(uid) ->> p_ref)::boolean, false) then
      raise exception 'mission % is not complete yet', p_ref using errcode = '22023';
    end if;
    v_key := p_ref || '@' || case when p_ref like 'w%'
                                  then to_char(today, 'IYYY-"W"IW')
                                  else to_char(today, 'YYYY-MM-DD') end;
  end if;

  if v_kind in ('game', 'lesson') then
    select coalesce(sum(xp), 0) into v_day_xp
      from public.reward_claims
     where user_id = uid
       and kind in ('game', 'lesson')
       and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';
    if v_day_xp + v_xp > c_daily_cap then
      raise exception 'daily reward cap reached' using errcode = '53400';
    end if;
  end if;

  insert into public.reward_claims (user_id, ref, kind, xp, coins)
  values (uid, v_key, v_kind, v_xp, v_coins)
  on conflict (user_id, ref) do nothing;
  get diagnostics v_inserted = row_count;

  v_claimed := public.current_claimed_missions(uid);

  if v_inserted = 0 then
    -- already claimed: idempotent, nothing awarded
    return jsonb_build_object(
      'awarded_xp', 0, 'awarded_coins', 0, 'leveled_up', false,
      'xp', prof.xp, 'level', prof.level, 'coins', prof.coins,
      'new_level', prof.level,
      'claimed_mission_ids', to_jsonb(v_claimed)
    );
  end if;

  v_new_xp  := prof.xp + v_xp;
  v_new_lvl := (v_new_xp / 250) + 1;

  update public.profiles
     set xp = v_new_xp,
         level = v_new_lvl,
         coins = prof.coins + v_coins,
         claimed_mission_ids = v_claimed
   where id = uid;

  return jsonb_build_object(
    'awarded_xp', v_xp, 'awarded_coins', v_coins,
    'leveled_up', v_new_lvl > prof.level,
    'xp', v_new_xp, 'level', v_new_lvl, 'coins', prof.coins + v_coins,
    'new_level', v_new_lvl,
    'claimed_mission_ids', to_jsonb(v_claimed)
  );
end;
$$;

revoke all on function public.claim_reward(text, integer, integer) from public, anon;
revoke all on function public.touch_login() from public, anon;
revoke all on function public.my_mission_status() from public, anon;
revoke all on function public.mission_status(uuid) from public, anon, authenticated;
revoke all on function public.current_claimed_missions(uuid) from public, anon, authenticated;
grant execute on function public.claim_reward(text, integer, integer) to authenticated;
grant execute on function public.touch_login() to authenticated;
grant execute on function public.my_mission_status() to authenticated;
