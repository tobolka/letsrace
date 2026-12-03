-- Allow pipeline_apply_proposal to upgrade a generic series-wide regulations_url
-- (e.g. /pravidla, /rules, generalausschreibung.pdf) to a round-specific regulations URL,
-- while preserving all existing guards (public visibility, manual_lock, past_race, merged)
-- and recording the previous URL in event_facts.

create or replace function public.is_generic_series_regulations_url(p_url text)
returns boolean language plpgsql immutable set search_path = public, pg_temp as $$
declare
  rest text;
  query_part text;
  pathname text;
  filename text;
  param text;
  key_name text;
begin
  if p_url is null or p_url !~* '^https?://[^/?#]+' then
    return false;
  end if;

  -- Strip fragment and scheme+authority.
  rest := regexp_replace(p_url, '#.*$', '');
  rest := regexp_replace(rest, '^https?://[^/?]+', '', 'i');

  if position('?' in rest) > 0 then
    pathname := substr(rest, 1, position('?' in rest) - 1);
    query_part := substr(rest, position('?' in rest) + 1);
    foreach param in array string_to_array(query_part, '&') loop
      if param = '' then continue; end if;
      key_name := lower(split_part(param, '=', 1));
      if key_name not in ('lang', 'locale', 'hl', 'fbclid', 'gclid')
        and key_name !~ '^utm_' then
        return false;
      end if;
    end loop;
  else
    pathname := rest;
  end if;

  pathname := regexp_replace(pathname, '/+$', '');
  if pathname = '' then
    return true;
  end if;

  if pathname ~* '\.(pdf|docx?)$' then
    filename := regexp_replace(pathname, '^.*/', '');
    return filename ~* '^(generalausschreibung|series[-_]rules|series[-_]regulations|pravidla[-_]serialu|reglement[-_]general)\.(pdf|docx?)$';
  end if;

  return pathname ~* '^/(?:.*/)?(o-serialu/pravidla|pravidla(-serialu)?|rules|regulations(-[a-z]{2})?|generalausschreibung|reglement|series-rules|series-regulations|calendar|kalendar|terminy|termine|calendario|calendrier)(/20\d{2}([-/]20\d{2}|[-/]\d{2})?)?$';
end;
$$;

create or replace function public.pipeline_apply_proposal(p_key text)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare p public.pipeline_proposals; e public.events; locked text[]; link text; fact uuid;
  decide text; why text; newd date; oldd date; today date := (now() at time zone 'UTC')::date;
  previous jsonb; curts timestamptz;
begin
  select * into p from public.pipeline_proposals where key = p_key for update;
  if not found then return jsonb_build_object('status', 'missing'); end if;
  if p.status not in ('proposed', 'held') then
    return jsonb_build_object('status', p.status, 'reason', p.reason, 'repeated', true);
  end if;

  -- Everything is checked against the race as it is now, under a lock, not as the reader saw it.
  select * into e from public.events where id = p.event_id for update;
  select locked_fields into locked from public.event_overrides where event_id = p.event_id for share;
  link := p.value #>> '{}';

  if p.field not in ('regulations_url', 'start_date', 'end_date', 'status', 'registration_opens_at', 'registration_closes_at') then decide := 'held'; why := 'unsupported_field';
  elsif jsonb_typeof(p.value) <> 'string'
    or (p.field = 'regulations_url' and link !~ '^https?://')
    or (p.field in ('start_date', 'end_date', 'registration_opens_at', 'registration_closes_at') and link !~ '^\d{4}-\d{2}-\d{2}$')
    or (p.field = 'status' and link <> 'cancelled') then decide := 'rejected'; why := 'invalid_value';
  elsif e.merged_into_id is not null then decide := 'rejected'; why := 'merged';
  elsif e.start_date < today then decide := 'rejected'; why := 'past_race';
  elsif p.field = 'regulations_url' then
    if e.regulations_url = link then decide := 'superseded'; why := 'already_set';
    elsif e.regulations_url is not null
      and not (
        public.is_generic_series_regulations_url(e.regulations_url)
        and not public.is_generic_series_regulations_url(link)
      ) then decide := 'superseded'; why := 'field_filled';
    elsif e.visibility is distinct from 'public' then decide := 'held'; why := 'hidden';
    elsif 'regulations_url' = any(coalesce(locked, '{}')) then decide := 'held'; why := 'manual_lock';
    else
      previous := case when e.regulations_url is not null then to_jsonb(e.regulations_url) else null end;
      update public.events set regulations_url = link, updated_at = now() where id = e.id;
      insert into public.event_facts(event_id, field, value, previous, source_url, quote, method, version)
        values (e.id, 'regulations_url', p.value, previous, p.source_url, p.quote, p.reader, p.version)
        returning id into fact;
      decide := 'applied';
    end if;
  elsif p.field = 'status' then
    if e.status = 'cancelled' then decide := 'superseded'; why := 'already_set';
    elsif p.quote !~* '(cancel|zru[sš]en|odvol[aá]n|abgesagt|entf[aä]llt|annull|odwo[lł]an|storn)' then decide := 'rejected'; why := 'quote_does_not_say_cancelled';
    elsif e.visibility is distinct from 'public' then decide := 'held'; why := 'hidden';
    elsif 'status' = any(coalesce(locked, '{}')) then decide := 'held'; why := 'manual_lock';
    else
      previous := to_jsonb(e.status);
      update public.events set status = 'cancelled', updated_at = now() where id = e.id;
      insert into public.event_facts(event_id, field, value, previous, source_url, quote, method, version)
        values (e.id, 'status', p.value, previous, p.source_url, p.quote, p.reader, p.version)
        returning id into fact;
      decide := 'applied';
    end if;
  elsif p.field in ('registration_opens_at', 'registration_closes_at') then
    begin newd := link::date; exception when others then newd := null; end;
    curts := case p.field when 'registration_opens_at' then e.registration_opens_at else e.registration_closes_at end;
    if newd is null then decide := 'rejected'; why := 'invalid_value';
    elsif curts is not null and (curts at time zone 'UTC')::date = newd then decide := 'superseded'; why := 'already_set';
    elsif curts is not null then decide := 'superseded'; why := 'field_filled';
    elsif p.quote !~ to_char(newd, 'YYYY') then decide := 'rejected'; why := 'quote_without_the_year';
    elsif p.field = 'registration_closes_at' and newd >= e.start_date then decide := 'rejected'; why := 'deadline_not_before_race';
    elsif p.field = 'registration_opens_at' and newd > coalesce((e.registration_closes_at at time zone 'UTC')::date, e.start_date) then decide := 'rejected'; why := 'opens_after_close';
    elsif e.visibility is distinct from 'public' then decide := 'held'; why := 'hidden';
    elsif p.field = any(coalesce(locked, '{}')) then decide := 'held'; why := 'manual_lock';
    else
      if p.field = 'registration_opens_at' then update public.events set registration_opens_at = (link || 'T00:00:00Z')::timestamptz, updated_at = now() where id = e.id;
      else update public.events set registration_closes_at = (link || 'T00:00:00Z')::timestamptz, updated_at = now() where id = e.id;
      end if;
      insert into public.event_facts(event_id, field, value, previous, source_url, quote, method, version)
        values (e.id, p.field, p.value, null, p.source_url, p.quote, p.reader, p.version)
        returning id into fact;
      decide := 'applied';
    end if;
  else
    -- start_date or end_date
    begin newd := link::date; exception when others then newd := null; end;
    oldd := case p.field when 'start_date' then e.start_date else e.end_date end;
    if newd is null then decide := 'rejected'; why := 'invalid_value';
    elsif oldd = newd then decide := 'superseded'; why := 'already_set';
    elsif newd < today then decide := 'rejected'; why := 'date_in_the_past';
    elsif p.quote !~ to_char(newd, 'YYYY') then decide := 'rejected'; why := 'quote_without_the_year';
    elsif p.field = 'start_date' and e.end_date is not null and e.end_date < newd then decide := 'rejected'; why := 'end_before_start';
    elsif p.field = 'end_date' and newd < e.start_date then decide := 'rejected'; why := 'end_before_start';
    elsif oldd is not null and abs(newd - oldd) > 365 then decide := 'held'; why := 'moved_more_than_a_year';
    elsif e.visibility is distinct from 'public' then decide := 'held'; why := 'hidden';
    elsif p.field = any(coalesce(locked, '{}')) then decide := 'held'; why := 'manual_lock';
    else
      previous := to_jsonb(oldd);
      if p.field = 'start_date' then update public.events set start_date = newd, updated_at = now() where id = e.id;
      else update public.events set end_date = newd, updated_at = now() where id = e.id;
      end if;
      insert into public.event_facts(event_id, field, value, previous, source_url, quote, method, version)
        values (e.id, p.field, p.value, previous, p.source_url, p.quote, p.reader, p.version)
        returning id into fact;
      decide := 'applied';
    end if;
  end if;

  update public.pipeline_proposals set status = decide, reason = why, fact_id = fact, decided_at = now() where key = p_key;
  return jsonb_build_object('status', decide, 'reason', why, 'fact', fact);
end;
$$;

revoke execute on function public.is_generic_series_regulations_url(text) from public, anon, authenticated;
grant execute on function public.is_generic_series_regulations_url(text) to service_role;
revoke execute on function public.pipeline_apply_proposal(text) from public, anon, authenticated;
grant execute on function public.pipeline_apply_proposal(text) to service_role;
