create or replace function public.pipeline_save_practical_details(p_event uuid, p_expected uuid, p_details jsonb)
 returns jsonb
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare
  held public.events;
  locks text[];
  field text;
  fact jsonb;
  previous jsonb;
  merged jsonb;
  changed text[] := '{}';
  skipped text[] := '{}';
  fresh_at timestamptz := null;
  fact_checked_at timestamptz;
begin
  select * into held from public.events where id = p_event for update;
  if not found or held.public_revision is distinct from p_expected or held.merged_into_id is not null then
    return jsonb_build_object('status', 'changed');
  end if;
  if jsonb_typeof(p_details) <> 'object' or (select count(*) from jsonb_object_keys(p_details)) > 8 then
    raise exception 'Invalid practical details';
  end if;
  select locked_fields into locks from public.event_overrides where event_id = p_event;
  merged := held.practical_details;
  for field, fact in select * from jsonb_each(p_details) loop
    if field not in ('venue','organizer','schedule','fees','routes','parking','categories','documents')
      or jsonb_typeof(fact) <> 'object'
      or not fact ?& array['sourceUrl','quote','editionYear','status','checkedAt','value']
      or coalesce(fact->>'sourceUrl', '') !~ '^https?://'
      or length(coalesce(fact->>'quote', '')) < 8
      or fact->>'editionYear' is distinct from extract(year from held.start_date)::int::text
      or coalesce(fact->>'status', '') not in ('current','year_neutral','inherited')
      or (field in ('schedule','fees','routes','categories') and fact->>'status' <> 'current')
      or jsonb_typeof(fact->'value') is distinct from (case when field in ('venue','organizer','parking') then 'object' else 'array' end)
      or fact->>'checkedAt' is null then
      raise exception 'Invalid practical fact';
    end if;
    fact_checked_at := (fact->>'checkedAt')::timestamptz;
    if fresh_at is null or fact_checked_at > fresh_at then
      fresh_at := fact_checked_at;
    end if;
    previous := merged->field;
    if 'practical_details' = any(coalesce(locks, '{}'))
      or ('practical.' || field) = any(coalesce(locks, '{}'))
      or (field = 'venue' and 'location_id' = any(coalesce(locks, '{}')) and exists(select 1 from public.locations where id = held.location_id and coalesce(venue, name) is distinct from fact->'value'->>'name'))
      or (previous->>'status' = 'current' and fact->>'status' <> 'current') then
      skipped := array_append(skipped, field);
      continue;
    end if;
    if previous->'value' = fact->'value' and previous->>'status' = fact->>'status' then
      continue;
    end if;
    if previous is not null and fact_checked_at < (previous->>'checkedAt')::timestamptz then
      skipped := array_append(skipped, field);
      continue;
    end if;
    merged := jsonb_set(merged, array[field], fact, true);
    changed := array_append(changed, field);
    insert into public.event_facts(event_id, field, value, previous, source_url, quote, method, version)
      values(p_event, 'practical.' || field, fact, previous, fact->>'sourceUrl', fact->>'quote', 'practical_details', '1');
  end loop;
  if cardinality(changed) > 0 then
    update public.events
      set practical_details = merged,
          last_seen_at = greatest(coalesce(held.last_seen_at, fresh_at, now()), coalesce(fresh_at, now()))
      where id = p_event;
  elsif fresh_at is not null and (held.last_seen_at is null or fresh_at > held.last_seen_at + interval '1 hour') then
    update public.events
      set last_seen_at = greatest(coalesce(held.last_seen_at, fresh_at), fresh_at)
      where id = p_event;
  end if;
  return jsonb_build_object('status', 'saved', 'changed', changed, 'skipped', skipped);
end;
$function$;

create or replace function public.app_merge_events(keep_id uuid, drop_id uuid)
 returns uuid
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare
  original jsonb;
begin
  if keep_id = drop_id then raise exception 'Cannot merge a race into itself'; end if;
  if exists(select 1 from public.duplicate_reviews where left_id = least(keep_id, drop_id) and right_id = greatest(keep_id, drop_id)) then
    raise exception 'Pair is reviewed as separate';
  end if;
  perform id from public.events where id in (keep_id, drop_id) or merged_into_id in (keep_id, drop_id) order by id for update;
  if exists(select 1 from public.events where id = drop_id and merged_into_id = keep_id) then return keep_id; end if;
  original := public.app_merge_snapshot(keep_id, drop_id);
  perform pipeline_private.app_merge_events_v1(keep_id, drop_id);
  -- Keep the fresher observation timestamp from either merged race.
  update public.events k
    set last_seen_at = greatest(k.last_seen_at, d.last_seen_at)
    from public.events d
    where k.id = keep_id and d.id = drop_id
      and d.last_seen_at is not null
      and (k.last_seen_at is null or d.last_seen_at > k.last_seen_at);
  -- The previous implementation lost secondary cup memberships and left source
  -- evidence attached to the hidden row. Keep both accessible from the keeper.
  insert into public.event_series(event_id, series_id, is_primary, source, created_at, updated_at)
    select keep_id, series_id, false, source, created_at, now() from public.event_series where event_id = drop_id
    on conflict(event_id, series_id) do nothing;
  delete from public.event_series where event_id = drop_id;
  update public.event_facts set event_id = keep_id where event_id = drop_id;
  insert into public.pipeline_merge_history(keep_id, drop_id, before_state, after_state)
    values(keep_id, drop_id, original, public.app_merge_snapshot(keep_id, drop_id));
  return keep_id;
end;
$function$;
