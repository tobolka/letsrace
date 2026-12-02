-- Send counts to catalogue pages instead of transferring every upcoming race.
create or replace function public.public_country_discipline_tallies(
  p_today date, p_countries text[], p_families jsonb
) returns table(country_code text, family text, races integer)
language sql stable security invoker set search_path = ''
as $$
  with families as materialized (
    select value->>'family' as name,
      array(select jsonb_array_elements_text(value->'disciplines')) as disciplines,
      preference
    from jsonb_array_elements(p_families) with ordinality as f(value, preference)
  )
  select l.country_code, matched.name, count(*)::integer
  from public.events e
  join public.locations l on l.id = e.location_id
  left join lateral (
    select f.name from families f
    where e.disciplines && f.disciplines
    order by f.preference limit 1
  ) matched on true
  where e.visibility = 'public' and e.merged_into_id is null
    and e.event_type <> 'ride' and e.start_date >= p_today
    and l.country_code = any(p_countries)
  group by l.country_code, matched.name
  order by min(e.id::text);
$$;

revoke execute on function public.public_country_discipline_tallies(date,text[],jsonb) from public, anon, authenticated;
grant execute on function public.public_country_discipline_tallies(date,text[],jsonb) to service_role;
