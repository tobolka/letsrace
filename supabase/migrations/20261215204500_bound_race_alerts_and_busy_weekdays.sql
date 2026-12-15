-- Bound per-user race alerts (max 20) and deduplicate/cap profiles.busy_weekdays (max 7)
-- to prevent cron Worker CPU/memory exhaustion and email flooding.

-- 1. Enforce a per-user cap on public.race_alerts (max 20 rows per user).
create or replace function public.enforce_max_race_alerts_per_user()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
declare
  existing_count integer;
begin
  perform pg_advisory_xact_lock(hashtext('race_alerts:' || new.user_id::text));
  select count(*) into existing_count
  from public.race_alerts
  where user_id = new.user_id;

  if existing_count >= 20 then
    raise exception 'maximum 20 race alerts per user'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_max_race_alerts_per_user on public.race_alerts;
create trigger enforce_max_race_alerts_per_user
  before insert on public.race_alerts
  for each row
  execute function public.enforce_max_race_alerts_per_user();

-- 2. Normalize any duplicate busy_weekdays and enforce a 7-element cap.
update public.profiles
set busy_weekdays = coalesce(
  (select array_agg(distinct d order by d) from unnest(busy_weekdays) as d where d between 1 and 7),
  '{}'::smallint[]
)
where coalesce(array_length(busy_weekdays, 1), 0) > 7;

alter table public.profiles
  drop constraint if exists profiles_busy_weekdays_max_len;
alter table public.profiles
  add constraint profiles_busy_weekdays_max_len
  check (coalesce(array_length(busy_weekdays, 1), 0) <= 7);
