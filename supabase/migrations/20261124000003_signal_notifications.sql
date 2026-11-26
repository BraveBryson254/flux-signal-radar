-- 03 · Signal lifecycle -> in-app notifications
--
-- When the engine records a signal event, every user who is entitled to that
-- signal AND whose notification preferences allow it gets a row in
-- public.notifications (the table NotificationCenter already subscribes to).
--
-- Preference mapping (keys from notificationData.ts defaultPreferences):
--   published, entry, activated, breakeven -> types."New signals"
--   tp1, tp2                               -> types."Take profit hit"
--   closed, cancelled                      -> types."Trade closed"
--   markets: metals->Gold, forex->Forex, NAS100->NAS100, US30->US30, crypto->Crypto
--
-- This is a synchronous fan-out, fine for hundreds to low thousands of users.
-- Beyond that, move it to a queue/worker.

create or replace function public.fan_out_signal_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  sig        public.signals;
  pref_type  text;
  market     text;
  v_title    text;
  v_body     text;
  v_icon     text;
  v_priority text := 'normal';
  dir_label  text;
  ranks      constant jsonb := '{"pending":0,"published":0,"active":1,"entry":1,"activated":1,"tp1":2,"breakeven":3,"tp2":4,"closed":5,"cancelled":5,"expired":5}';
begin
  select * into sig from public.signals where id = new.signal_id;
  if not found then
    return new;
  end if;

  -- Only notify for events that move the trade forward. Late, replayed or
  -- out-of-order events are stored but must not ping users (e.g. a "TP2 hit"
  -- arriving after the trade already closed). The trigger runs before
  -- apply_signal_event advances signals.status, so sig.status is still the
  -- state the event is being compared against.
  if new.type <> 'published' then
    if (ranks ->> sig.status)::integer >= 5
       or (ranks ->> new.type)::integer <= (ranks ->> sig.status)::integer then
      return new;
    end if;
  end if;

  pref_type := case new.type
    when 'tp1' then 'Take profit hit'
    when 'tp2' then 'Take profit hit'
    when 'closed' then 'Trade closed'
    when 'cancelled' then 'Trade closed'
    else 'New signals'
  end;

  market := case
    when sig.instrument in ('NAS100', 'USTEC', 'US100') then 'NAS100'
    when sig.instrument in ('US30', 'DJ30', 'DJI') then 'US30'
    when sig.asset_class = 'metals' then 'Gold'
    when sig.asset_class = 'forex' then 'Forex'
    when sig.asset_class = 'crypto' then 'Crypto'
    else 'Forex'
  end;

  dir_label := case sig.direction when 'long' then 'LONG' else 'SHORT' end;

  v_icon := case new.type
    when 'published' then 'Radar'
    when 'entry' then 'Crosshair'
    when 'activated' then 'Play'
    when 'tp1' then 'Target'
    when 'tp2' then 'Target'
    when 'breakeven' then 'Shield'
    when 'closed' then 'CheckCircle2'
    else 'XCircle'
  end;

  v_title := case new.type
    when 'published' then 'New signal: ' || sig.instrument || ' ' || dir_label
    when 'entry' then sig.instrument || ' entry triggered'
    when 'activated' then sig.instrument || ' trade activated'
    when 'tp1' then sig.instrument || ' TP1 hit'
    when 'tp2' then sig.instrument || ' TP2 hit'
    when 'breakeven' then sig.instrument || ' moved to break-even'
    when 'closed' then sig.instrument || ' closed'
    else sig.instrument || ' signal cancelled'
  end;

  v_body := case new.type
    when 'published' then sig.timeframe || ' · confluence ' || sig.confluence || '% · R:R ' || sig.risk_reward
    when 'closed' then coalesce('Result ' || to_char(new.r, 'FM990.00') || 'R', 'Trade closed')
    else coalesce(new.note, sig.timeframe || ' · ' || sig.instrument)
  end;

  if new.type in ('tp1', 'tp2', 'closed') then
    v_priority := 'high';
  end if;

  -- Notifications are best-effort: a failure here (for example a CHECK
  -- constraint on notifications in your live schema) must never stop the
  -- signal or event from being saved.
  begin
    insert into public.notifications
      (user_id, type, title, body, icon, priority, pinned, archived, read, trade_id, stage)
    select p.id, 'signal', v_title, v_body, v_icon, v_priority, false, false, false,
           sig.id::text,
           -- the app's stage vocabulary has no 'cancelled'; show it as closed
           case when new.type = 'cancelled' then 'closed' else new.type end
      from public.profiles p
      left join public.notification_preferences np on np.user_id = p.id
     where (
             sig.is_free_daily
          or public.tier_rank(public.effective_tier(p.tier::text, p.trial_ends_at)) >= public.tier_rank(sig.min_tier)
           )
       -- missing preference rows fall back to the app defaults
       and coalesce(
             (np.preferences -> 'types' ->> pref_type)::boolean,
             pref_type <> 'Community'
           )
       and coalesce(
             (np.preferences -> 'markets' ->> market)::boolean,
             market in ('Gold', 'Forex')
           );
  exception when others then
    raise warning 'signal notification fan-out failed: %', sqlerrm;
  end;

  return new;
end;
$$;

drop trigger if exists signal_events_notify on public.signal_events;
create trigger signal_events_notify
  after insert on public.signal_events
  for each row execute function public.fan_out_signal_notification();
