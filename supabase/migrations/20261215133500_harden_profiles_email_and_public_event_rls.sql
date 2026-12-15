-- Harden RLS for M4 (prevent authenticated users from modifying profiles.email)
-- and M5 (exclude admin-only TBC and merged events from public read policies).

-- 1. Prevent authenticated clients from setting or changing profiles.email
--    to an address other than their own authenticated JWT email.
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert to authenticated
  with check (
    (select auth.uid()) = id
    and (email is null or lower(email) = lower(coalesce((select auth.jwt()) ->> 'email', '')))
  );

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check (
    (select auth.uid()) = id
    and (email is null or lower(email) = lower(coalesce((select auth.jwt()) ->> 'email', '')))
  );

create or replace function public.guard_profile_email_update()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
begin
  if current_user = 'authenticated' and new.email is distinct from old.email then
    raise exception 'profiles.email cannot be changed directly'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_email_update on public.profiles;
create trigger guard_profile_email_update
  before update on public.profiles
  for each row
  execute function public.guard_profile_email_update();

-- 2. Exclude admin-only TBC and merged rows from public catalog SELECT policies.
drop policy if exists events_public_read on public.events;
create policy events_public_read on public.events
  for select to anon, authenticated
  using (
    visibility = 'public'
    and merged_into_id is null
    and status in ('scheduled', 'postponed', 'registration_open', 'completed', 'cancelled')
  );

drop policy if exists event_series_public_read on public.event_series;
create policy event_series_public_read on public.event_series
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.events e
      where e.id = event_id
        and e.visibility = 'public'
        and e.merged_into_id is null
        and e.status in ('scheduled', 'postponed', 'registration_open', 'completed', 'cancelled')
    )
  );
