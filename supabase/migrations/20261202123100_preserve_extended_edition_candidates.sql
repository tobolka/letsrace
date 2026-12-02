-- Canonical matching permits wider annual windows and distant exact-name races.
create or replace function public.public_nearby_edition_candidates(
  p_country text, p_from date, p_until date, p_windows jsonb,
  p_focus uuid default null, p_after uuid default null
) returns table(id uuid, name text, slug text, start_date date, series_id uuid, disciplines text[], status text, visibility text, location jsonb)
language sql stable security invoker set search_path = ''
as $$
  with requested_windows as (
    select * from jsonb_to_recordset(p_windows) as w(
      starts date, ends date, distant_starts date, distant_ends date,
      latitude double precision, has_municipality boolean, allow_distant boolean,
      forward_anchor_name text, use_saved_location boolean
    )
  ), saved_focus as (
    select e.id, e.name, case when l.lng is not null then l.lat end as latitude,
      coalesce(l.municipality, '') <> '' as has_municipality
    from public.events e join public.locations l on l.id = e.location_id
    where e.id = p_focus and l.country_code = p_country
      and e.visibility = 'public' and e.merged_into_id is null
      and e.start_date >= p_from and e.start_date < p_until
  ), windows as (
    select w.starts, w.ends, w.distant_starts, w.distant_ends, w.latitude, w.has_municipality, w.allow_distant
    from requested_windows w
    union
    select w.starts, w.ends, w.distant_starts, w.distant_ends, f.latitude, f.has_municipality,
      w.allow_distant or f.name <> w.forward_anchor_name
    from requested_windows w cross join saved_focus f
    where w.forward_anchor_name is not null or w.use_saved_location
  ), candidates as (
    select e.id
    from windows w
    join public.events e on e.start_date between w.starts and w.ends
    join public.locations l on l.id = e.location_id
    where l.country_code = p_country and e.visibility = 'public' and e.merged_into_id is null
      and e.start_date >= p_from and e.start_date < p_until
      and (p_after is null or e.id > p_after)
      and (
        (w.allow_distant and e.start_date between w.distant_starts and w.distant_ends)
        or case
          when w.latitude is not null and l.lat is not null and l.lng is not null then
            -- At valid latitudes, 20 km spans at most 0.180 degrees of latitude.
            -- The application still checks exact distance and edition identity.
            w.latitude not between -90 and 90 or l.lat not between -90 and 90
            or l.lat between w.latitude - 0.181 and w.latitude + 0.181
          else w.has_municipality and coalesce(l.municipality, '') <> ''
        end
      )
    union
    select f.id from saved_focus f where p_after is null or f.id > p_after
  ), page as (
    select c.id from candidates c order by c.id limit 1000
  )
  select e.id, e.name, e.slug, e.start_date, e.series_id, e.disciplines, e.status, e.visibility,
    jsonb_build_object('lat', l.lat, 'lng', l.lng, 'country_code', l.country_code, 'municipality', l.municipality)
  from page p join public.events e on e.id = p.id join public.locations l on l.id = e.location_id
  order by e.id;
$$;

revoke execute on function public.public_nearby_edition_candidates(text,date,date,jsonb,uuid,uuid) from public, anon, authenticated;
grant execute on function public.public_nearby_edition_candidates(text,date,date,jsonb,uuid,uuid) to service_role;
