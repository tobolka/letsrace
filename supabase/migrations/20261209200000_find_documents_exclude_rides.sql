-- Exclude non-competitive rides (event_type = 'ride') from find_documents tasks:
-- public race views hide rides, so spending document-search work on them wastes queue budget.
create or replace function public.pipeline_find_documents_races()
returns table(id uuid, name text, start_date date, website_url text, municipality text, country_code text)
language sql stable security invoker set search_path = public, pg_temp as $$
  select e.id, e.name, e.start_date, e.website_url, l.municipality, l.country_code
  from public.events e left join public.locations l on l.id = e.location_id
  where e.visibility = 'public' and e.merged_into_id is null
    and coalesce(e.event_type, '') <> 'ride'
    and e.start_date >= (now() at time zone 'UTC')::date
    and e.regulations_url is null and e.website_url is not null
    and not exists (select 1 from public.event_overrides o where o.event_id = e.id and 'regulations_url' = any(o.locked_fields))
  order by e.start_date, e.id;
$$;
