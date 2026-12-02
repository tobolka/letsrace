-- Send grouped series counts and narrow site-index rows instead of paging full event lists.
create or replace function public.public_series_race_counts(
  p_statuses text[],
  p_date_from date default null,
  p_date_to date default null,
  p_levels text[] default null
) returns table(series_id uuid, race_count integer)
language sql stable security invoker set search_path = ''
as $$
  select e.series_id, count(*)::integer as race_count
  from public.events e
  where e.series_id is not null
    and e.visibility = 'public'
    and e.status = any(p_statuses)
    and (p_date_from is null or e.start_date >= p_date_from)
    and (p_date_to is null or e.start_date <= p_date_to)
    and (p_levels is null or e.level = any(p_levels))
  group by e.series_id
  having count(*) >= 2
  order by e.series_id;
$$;

create or replace function public.public_site_index_soon(
  p_countries text[],
  p_from date,
  p_until date,
  p_limit integer default 40
) returns table(
  id uuid,
  slug text,
  name text,
  start_date date,
  municipality text
)
language sql stable security invoker set search_path = ''
as $$
  select e.id, e.slug, e.name, e.start_date, l.municipality
  from public.events e
  join public.locations l on l.id = e.location_id
  where e.visibility = 'public'
    and e.merged_into_id is null
    and e.event_type <> 'ride'
    and e.status in ('scheduled', 'postponed', 'registration_open', 'completed')
    and e.start_date >= p_from
    and e.start_date <= p_until
    and l.country_code = any(p_countries)
  order by e.start_date asc, e.id asc
  limit greatest(coalesce(p_limit, 40), 1);
$$;

create or replace function public.public_site_index_series(
  p_countries text[],
  p_from date,
  p_until date,
  p_limit integer default 24
) returns table(
  slug text,
  name text,
  rounds integer,
  next date
)
language sql stable security invoker set search_path = ''
as $$
  select
    s.slug,
    s.name,
    count(*)::integer as rounds,
    min(e.start_date) filter (where e.start_date >= p_from) as next
  from public.events e
  join public.locations l on l.id = e.location_id
  join public.series s on s.id = e.series_id
  where e.visibility = 'public'
    and e.merged_into_id is null
    and e.event_type <> 'ride'
    and e.status in ('scheduled', 'postponed', 'registration_open', 'completed')
    and e.start_date >= p_from
    and e.start_date <= p_until
    and l.country_code = any(p_countries)
    and coalesce(s.visibility, 'public') <> 'hidden'
  group by s.id, s.slug, s.name
  order by count(*) desc, s.name asc
  limit greatest(coalesce(p_limit, 24), 1);
$$;

revoke all on function public.public_series_race_counts(text[], date, date, text[]) from public, anon, authenticated;
revoke all on function public.public_site_index_soon(text[], date, date, integer) from public, anon, authenticated;
revoke all on function public.public_site_index_series(text[], date, date, integer) from public, anon, authenticated;

grant execute on function public.public_series_race_counts(text[], date, date, text[]) to service_role;
grant execute on function public.public_site_index_soon(text[], date, date, integer) to service_role;
grant execute on function public.public_site_index_series(text[], date, date, integer) to service_role;
