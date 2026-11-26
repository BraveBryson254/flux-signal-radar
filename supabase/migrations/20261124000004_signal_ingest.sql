-- 04 · Atomic ingest functions (service role only)
--
-- The /api/signals/ingest route validates and authenticates the request, then
-- calls these. Doing the writes in SQL keeps them atomic and idempotent:
-- retries from the EA never create duplicate signals, events or notifications.

create or replace function public.ingest_signal(p jsonb)
returns jsonb
language plpgsql
as $$
declare
  v_id        uuid;
  v_published timestamptz := coalesce((p ->> 'published_at')::timestamptz, now());
begin
  insert into public.signals (
    engine_id, engine_version, instrument, asset_class, direction, order_type,
    confluence, session, timeframe, strategies, risk_reward,
    entry, stop, target, target2, trend, min_tier, meta, published_at, expires_at
  ) values (
    p ->> 'engine_id',
    p ->> 'engine_version',
    p ->> 'instrument',
    p ->> 'asset_class',
    p ->> 'direction',
    coalesce(p ->> 'order_type', 'market'),
    (p ->> 'confluence')::smallint,
    p ->> 'session',
    p ->> 'timeframe',
    coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'strategies', '[]'::jsonb))), '{}'),
    (p ->> 'risk_reward')::numeric,
    (p ->> 'entry')::numeric,
    (p ->> 'stop')::numeric,
    (p ->> 'target')::numeric,
    (p ->> 'target2')::numeric,
    coalesce(array(select x::real from jsonb_array_elements_text(coalesce(p -> 'trend', '[]'::jsonb)) x), '{}'),
    coalesce(p ->> 'min_tier', 'basic'),
    coalesce(p -> 'meta', '{}'::jsonb),
    v_published,
    (p ->> 'expires_at')::timestamptz
  )
  on conflict (engine_id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.signals where engine_id = p ->> 'engine_id';
    return jsonb_build_object('created', false, 'id', v_id);
  end if;

  insert into public.signal_events (signal_id, type, engine_event_id, occurred_at)
  values (v_id, 'published', 'published', v_published);

  return jsonb_build_object('created', true, 'id', v_id);
end;
$$;

-- Status only moves forward; terminal states are final. Late or replayed
-- events are recorded but cannot rewind a signal.
create or replace function public.apply_signal_event(
  p_engine_id   text,
  p_event       text,
  p_event_id    text,
  p_price       numeric default null,
  p_r           numeric default null,
  p_note        text default null,
  p_occurred_at timestamptz default null
)
returns jsonb
language plpgsql
as $$
declare
  sig        public.signals;
  v_inserted integer;
  v_new      text;
  v_rank_cur integer;
  v_rank_new integer;
  v_result   text;
  rank_of    constant jsonb := '{"pending":0,"active":1,"tp1":2,"breakeven":3,"tp2":4,"closed":5,"cancelled":5,"expired":5}';
begin
  select * into sig from public.signals where engine_id = p_engine_id for update;
  if not found then
    return jsonb_build_object('applied', false, 'reason', 'unknown_signal');
  end if;

  insert into public.signal_events (signal_id, type, price, r, note, engine_event_id, occurred_at)
  values (sig.id, p_event, p_price, p_r, left(p_note, 280), p_event_id, coalesce(p_occurred_at, now()))
  on conflict (signal_id, engine_event_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 0 then
    return jsonb_build_object('applied', false, 'reason', 'duplicate', 'status', sig.status);
  end if;

  v_new := case p_event
    when 'published' then 'pending'
    when 'entry'     then 'active'
    when 'activated' then 'active'
    else p_event      -- tp1, breakeven, tp2, closed, cancelled
  end;

  v_rank_cur := (rank_of ->> sig.status)::integer;
  v_rank_new := (rank_of ->> v_new)::integer;

  if v_rank_cur < 5 and v_rank_new > v_rank_cur then
    update public.signals set status = v_new where id = sig.id;
    sig.status := v_new;
  end if;

  if p_event = 'closed' and sig.closed_at is null then
    v_result := case
      when p_r is null then null
      when p_r >  0.05 then 'win'
      when p_r < -0.05 then 'loss'
      else 'breakeven'
    end;
    update public.signals
       set closed_at = coalesce(p_occurred_at, now()),
           realized_r = p_r,
           result = v_result
     where id = sig.id;
  elsif p_event = 'cancelled' and sig.closed_at is null then
    update public.signals set closed_at = coalesce(p_occurred_at, now()) where id = sig.id;
  end if;

  return jsonb_build_object('applied', true, 'status', sig.status);
end;
$$;

-- Run from pg_cron (or any scheduler) every few minutes.
create or replace function public.expire_stale_signals()
returns integer
language plpgsql
as $$
declare
  n integer;
begin
  update public.signals
     set status = 'expired', closed_at = coalesce(closed_at, now())
   where status = 'pending' and expires_at is not null and expires_at < now();
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.ingest_signal(jsonb) from public, anon, authenticated;
revoke all on function public.apply_signal_event(text, text, text, numeric, numeric, text, timestamptz) from public, anon, authenticated;
revoke all on function public.expire_stale_signals() from public, anon, authenticated;
grant execute on function public.ingest_signal(jsonb) to service_role;
grant execute on function public.apply_signal_event(text, text, text, numeric, numeric, text, timestamptz) to service_role;
grant execute on function public.expire_stale_signals() to service_role;
