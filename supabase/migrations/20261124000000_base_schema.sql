-- 00 · Base schema
--
-- Everything the app needs that is NOT the signals engine: profiles, the
-- signup trigger, journal, notifications, community, arena, competitions,
-- academy progress, referral views and the screenshot bucket. Before this
-- file existed these lived only inside one hand-built Supabase project, so a
-- fresh project could not sign anyone up.
--
-- Safe on both a brand-new project and the existing one: everything is
-- "if not exists" / "create or replace" and never drops data.

-- ------------------------------------------------------------ profiles
create table if not exists public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  email               text,
  name                text not null default 'Trader',
  tier                text not null default 'free' check (tier in ('free', 'basic', 'pro', 'elite')),
  xp                  integer not null default 0,
  level               integer not null default 1,
  coins               integer not null default 0,
  login_streak        integer not null default 1,
  last_login_date     date not null default current_date,
  claimed_mission_ids text[] not null default '{}',
  trial_ends_at       timestamptz,
  referral_code       text unique,
  referred_by_code    text,
  stripe_customer_id      text,
  stripe_subscription_id  text,
  subscription_status     text,
  current_period_end      timestamptz,
  cancel_at_period_end    boolean not null default false,
  role                text not null default 'user' constraint profiles_role_check check (role in ('user', 'admin')),
  created_at          timestamptz not null default now()
);

-- Columns that may be missing on an older project.
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists referred_by_code text;
alter table public.profiles add column if not exists stripe_customer_id text;
alter table public.profiles add column if not exists stripe_subscription_id text;
alter table public.profiles add column if not exists subscription_status text;
alter table public.profiles add column if not exists current_period_end timestamptz;
alter table public.profiles add column if not exists cancel_at_period_end boolean not null default false;
create unique index if not exists profiles_stripe_customer_idx on public.profiles (stripe_customer_id) where stripe_customer_id is not null;
alter table public.profiles add column if not exists created_at timestamptz not null default now();
create index if not exists profiles_referred_by_idx on public.profiles (referred_by_code);

alter table public.profiles add column if not exists role text not null default 'user';

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false);
$$;

alter table public.profiles enable row level security;
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select to authenticated using (id = auth.uid());
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
-- (tier / role / xp / coins ... are protected from client writes by the trigger in 01.)

-- ------------------------------------------------------ notifications
create table if not exists public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  type       text not null default 'system',
  title      text not null,
  body       text not null default '',
  icon       text not null default 'Bell',
  priority   text,
  pinned     boolean not null default false,
  archived   boolean not null default false,
  read       boolean not null default false,
  trade_id   text,
  stage      text,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists notifications_delete_own on public.notifications;
create policy notifications_delete_own on public.notifications for delete to authenticated using (user_id = auth.uid());

create table if not exists public.notification_preferences (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  preferences jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;
drop policy if exists notification_prefs_own on public.notification_preferences;
create policy notification_prefs_own on public.notification_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ------------------------------------------------------------- journal
create table if not exists public.journal_entries (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  date           date not null default current_date,
  instrument     text not null default '',
  direction      text not null default 'long',
  outcome        text not null default 'breakeven',
  r_multiple     numeric not null default 0,
  emotion        text not null default 'neutral',
  strategy       text not null default '',
  mistake        text,
  lesson         text,
  notes          text,
  tags           text[] not null default '{}',
  grade          text,
  screenshot_url text,
  created_at     timestamptz not null default now()
);
create index if not exists journal_entries_user_idx on public.journal_entries (user_id, date desc);
alter table public.journal_entries enable row level security;
drop policy if exists journal_entries_own on public.journal_entries;
create policy journal_entries_own on public.journal_entries for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ----------------------------------------------------- academy progress
create table if not exists public.academy_progress (
  id         bigserial primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  item_type  text not null check (item_type in ('lesson', 'book', 'article')),
  item_id    text not null,
  course_id  text,
  created_at timestamptz not null default now(),
  unique (user_id, item_type, item_id)
);
alter table public.academy_progress add column if not exists created_at timestamptz not null default now();
alter table public.academy_progress enable row level security;
drop policy if exists academy_progress_own on public.academy_progress;
create policy academy_progress_own on public.academy_progress for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- --------------------------------------------------------------- arena
create table if not exists public.arena_scores (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  user_name  text not null default 'Trader',
  game_id    text not null,
  best_score integer not null default 0 check (best_score between 0 and 1000000),
  updated_at timestamptz not null default now(),
  primary key (user_id, game_id)
);
alter table public.arena_scores enable row level security;
drop policy if exists arena_scores_read on public.arena_scores;
create policy arena_scores_read on public.arena_scores for select to anon, authenticated using (true);
drop policy if exists arena_scores_insert_own on public.arena_scores;
create policy arena_scores_insert_own on public.arena_scores for insert to authenticated with check (user_id = auth.uid());
drop policy if exists arena_scores_update_own on public.arena_scores;
create policy arena_scores_update_own on public.arena_scores for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ------------------------------------------------------- competitions
create table if not exists public.competition_entries (
  id             uuid primary key default gen_random_uuid(),
  competition_id text not null,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  created_at     timestamptz not null default now(),
  unique (competition_id, user_id)
);
alter table public.competition_entries enable row level security;
drop policy if exists competition_entries_read on public.competition_entries;
create policy competition_entries_read on public.competition_entries for select to authenticated using (true);
drop policy if exists competition_entries_insert_own on public.competition_entries;
create policy competition_entries_insert_own on public.competition_entries for insert to authenticated with check (user_id = auth.uid());
drop policy if exists competition_entries_delete_own on public.competition_entries;
create policy competition_entries_delete_own on public.competition_entries for delete to authenticated using (user_id = auth.uid());

-- ----------------------------------------------------------- community
create table if not exists public.community_posts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  user_name  text not null default 'Trader',
  room_id    text not null,
  title      text not null,
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists community_posts_room_idx on public.community_posts (room_id, created_at desc);

create table if not exists public.community_post_votes (
  post_id uuid not null references public.community_posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  value   smallint not null check (value in (1, -1)),
  primary key (post_id, user_id)
);

create table if not exists public.community_comments (
  id                uuid primary key default gen_random_uuid(),
  post_id           uuid not null references public.community_posts (id) on delete cascade,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  user_name         text not null default 'Trader',
  parent_comment_id uuid references public.community_comments (id) on delete cascade,
  body              text not null check (char_length(body) between 1 and 1000),
  created_at        timestamptz not null default now()
);
create index if not exists community_comments_post_idx on public.community_comments (post_id, created_at);

alter table public.community_posts      enable row level security;
alter table public.community_post_votes enable row level security;
alter table public.community_comments   enable row level security;

drop policy if exists community_posts_read on public.community_posts;
create policy community_posts_read on public.community_posts for select to anon, authenticated using (true);
drop policy if exists community_posts_insert_own on public.community_posts;
create policy community_posts_insert_own on public.community_posts for insert to authenticated with check (user_id = auth.uid());
drop policy if exists community_posts_delete_own on public.community_posts;
create policy community_posts_delete_own on public.community_posts for delete to authenticated using (user_id = auth.uid() or public.is_admin());

drop policy if exists community_votes_read on public.community_post_votes;
create policy community_votes_read on public.community_post_votes for select to anon, authenticated using (true);
drop policy if exists community_votes_write_own on public.community_post_votes;
create policy community_votes_write_own on public.community_post_votes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists community_comments_read on public.community_comments;
create policy community_comments_read on public.community_comments for select to anon, authenticated using (true);
drop policy if exists community_comments_insert_own on public.community_comments;
create policy community_comments_insert_own on public.community_comments for insert to authenticated with check (user_id = auth.uid());
drop policy if exists community_comments_delete_own on public.community_comments;
create policy community_comments_delete_own on public.community_comments for delete to authenticated using (user_id = auth.uid() or public.is_admin());

-- ------------------------------------------------------ server-side guards
-- Names shown next to posts / comments / scores are taken from the profile,
-- never from what the browser sends, so nobody can post as someone else.
create or replace function public.stamp_user_name()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  new.user_name := coalesce((select p.name from public.profiles p where p.id = new.user_id), 'Trader');
  return new;
end;
$$;

drop trigger if exists community_posts_stamp on public.community_posts;
create trigger community_posts_stamp before insert on public.community_posts
  for each row execute function public.stamp_user_name();
drop trigger if exists community_comments_stamp on public.community_comments;
create trigger community_comments_stamp before insert on public.community_comments
  for each row execute function public.stamp_user_name();
drop trigger if exists arena_scores_stamp on public.arena_scores;
create trigger arena_scores_stamp before insert or update on public.arena_scores
  for each row execute function public.stamp_user_name();

-- A score can only go up.
create or replace function public.arena_keep_best()
returns trigger
language plpgsql
as $$
begin
  new.best_score := greatest(old.best_score, new.best_score);
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists arena_scores_keep_best on public.arena_scores;
create trigger arena_scores_keep_best before update on public.arena_scores
  for each row execute function public.arena_keep_best();

-- Simple anti-spam: 20 posts and 60 comments per user per hour.
create or replace function public.community_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare n integer;
begin
  if tg_table_name = 'community_posts' then
    select count(*) into n from public.community_posts
     where user_id = new.user_id and created_at > now() - interval '1 hour';
    if n >= 20 then raise exception 'posting too fast, try again later' using errcode = '53400'; end if;
  else
    select count(*) into n from public.community_comments
     where user_id = new.user_id and created_at > now() - interval '1 hour';
    if n >= 60 then raise exception 'commenting too fast, try again later' using errcode = '53400'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists community_posts_rate on public.community_posts;
create trigger community_posts_rate before insert on public.community_posts
  for each row execute function public.community_rate_limit();
drop trigger if exists community_comments_rate on public.community_comments;
create trigger community_comments_rate before insert on public.community_comments
  for each row execute function public.community_rate_limit();

-- ------------------------------------------------------------- views
-- Narrow, read-only windows over data the profiles RLS would otherwise hide.
create or replace view public.community_stats as
  select (select count(*) from public.profiles)::integer as member_count,
         ((select count(*) from public.community_posts    where created_at > now() - interval '7 days')
        + (select count(*) from public.community_comments where created_at > now() - interval '7 days'))::integer as messages_this_week;

create or replace view public.top_learners as
  select p.id as user_id, p.name, count(*)::integer as items_completed
    from public.academy_progress a
    join public.profiles p on p.id = a.user_id
   group by p.id, p.name
   order by items_completed desc, p.name;

create or replace view public.competition_leaderboard as
  select e.competition_id, e.user_id, p.name,
         coalesce(sum(s.best_score), 0)::integer as total_score
    from public.competition_entries e
    join public.profiles p on p.id = e.user_id
    left join public.arena_scores s on s.user_id = e.user_id
   group by e.competition_id, e.user_id, p.name;

create or replace view public.my_referrals as
  select r.id, r.name, r.tier, r.created_at
    from public.profiles r
   where r.referred_by_code is not null
     and r.referred_by_code = (select me.referral_code from public.profiles me where me.id = auth.uid());

create or replace view public.referral_leaderboard as
  select p.id as user_id, p.name, count(r.id)::integer as referral_count
    from public.profiles p
    join public.profiles r on r.referred_by_code = p.referral_code
   group by p.id, p.name
   order by referral_count desc, p.name;

-- ------------------------------------------------------------ signup
create or replace function public.gen_referral_code()
returns text
language plpgsql
volatile
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  code text;
  i    integer;
begin
  loop
    code := '';
    for i in 1..8 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::integer, 1);
    end loop;
    exit when not exists (select 1 from public.profiles where referral_code = code);
  end loop;
  return code;
end;
$$;

-- Runs inside the signup transaction: creates the profile (7-day trial,
-- referral attribution) and a welcome notification. The profile insert is
-- allowed to fail loudly (no profile = unusable account); the welcome
-- notification is best-effort.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'Trader'), 60);
  v_ref  text := upper(nullif(trim(new.raw_user_meta_data ->> 'referred_by_code'), ''));
begin
  if v_ref is not null and not exists (select 1 from public.profiles where referral_code = v_ref) then
    v_ref := null;
  end if;

  insert into public.profiles (id, email, name, tier, trial_ends_at, referral_code, referred_by_code, login_streak, last_login_date)
  values (new.id, new.email, v_name, 'free', now() + interval '7 days', public.gen_referral_code(), v_ref, 1, current_date)
  on conflict (id) do nothing;

  begin
    insert into public.notifications (user_id, type, title, body, icon, priority)
    values (new.id, 'system', 'Welcome to Flux Signal Radar',
            'Your 7-day trial is active. Open the live feed to see today''s signals.', 'Radar', 'normal');
  exception when others then
    raise warning 'welcome notification failed: %', sqlerrm;
  end;
  return new;
end;
$$;

do $$
declare t record;
begin
  if to_regclass('auth.users') is null then
    raise notice 'auth.users not found; skipping signup trigger (not a Supabase database?)';
    return;
  end if;
  -- remove any older hand-made trigger that calls handle_new_user under another name
  for t in
    select tgname from pg_trigger
     where tgrelid = 'auth.users'::regclass and not tgisinternal
       and tgfoid = 'public.handle_new_user'::regproc
  loop
    execute format('drop trigger %I on auth.users', t.tgname);
  end loop;
  create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();
end $$;

-- Back-fill: accounts created while the trigger was missing get a profile now.
insert into public.profiles (id, email, name, tier, trial_ends_at, referral_code)
select u.id, u.email,
       left(coalesce(nullif(trim(u.raw_user_meta_data ->> 'name'), ''), nullif(split_part(coalesce(u.email, ''), '@', 1), ''), 'Trader'), 60),
       'free', now() + interval '7 days', public.gen_referral_code()
  from auth.users u
 where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- ------------------------------------------------------------- storage
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'storage schema not found; skipping screenshot bucket';
    return;
  end if;
  insert into storage.buckets (id, name, public)
  values ('journal-screenshots', 'journal-screenshots', true)
  on conflict (id) do nothing;

  execute 'drop policy if exists journal_screens_insert on storage.objects';
  execute $p$create policy journal_screens_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'journal-screenshots' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
  execute 'drop policy if exists journal_screens_delete on storage.objects';
  execute $p$create policy journal_screens_delete on storage.objects for delete to authenticated
    using (bucket_id = 'journal-screenshots' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
  execute 'drop policy if exists journal_screens_read on storage.objects';
  execute $p$create policy journal_screens_read on storage.objects for select to anon, authenticated
    using (bucket_id = 'journal-screenshots')$p$;
end $$;

-- ------------------------------------------------------------- grants
-- Explicit, because new Supabase projects no longer hand these out by default.
grant usage on schema public to anon, authenticated, service_role;
grant select, update on public.profiles                to authenticated;
grant select, update, delete on public.notifications   to authenticated;
grant select, insert, update on public.notification_preferences to authenticated;
grant select, insert, update, delete on public.journal_entries   to authenticated;
grant select, insert, update, delete on public.academy_progress  to authenticated;
grant usage, select on sequence public.academy_progress_id_seq   to authenticated;
grant select on public.arena_scores to anon, authenticated;
grant insert, update on public.arena_scores to authenticated;
grant select, insert, delete on public.competition_entries to authenticated;
grant select on public.community_posts, public.community_post_votes, public.community_comments to anon, authenticated;
grant insert, delete on public.community_posts, public.community_comments to authenticated;
grant insert, update, delete on public.community_post_votes to authenticated;
grant select on public.community_stats, public.top_learners, public.competition_leaderboard to anon, authenticated;
grant select on public.my_referrals, public.referral_leaderboard to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
