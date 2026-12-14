-- A race's official regulations outrank every other source of its age classes.
-- Many writers set ages (registration portals, federations, series, listings, last year's
-- edition), so the rule sits where all of them record what they did: once the classes were
-- read from this edition's regulations, a later change from another source is undone in the
-- same transaction and its fact kept as rejected. Another reading of regulations and a
-- person's own correction still pass.
create or replace function public.keep_regulation_ages() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.field not in ('age_categories', 'age_confidence', 'audience') or new.status <> 'active'
    or coalesce(new.method, '') ~ '^(regulation_|manual)'
    or new.method in ('session_review', 'pipeline_live_review', 'organizer')
    or new.previous is null or new.previous = 'null'::jsonb then
    return new;
  end if;
  if not exists (
    select 1 from public.event_facts f
    where f.event_id = new.event_id and f.field = 'age_categories' and f.status = 'active'
      and f.method in ('regulation_categories', 'regulation_review') and f.created_at < new.created_at
  ) then
    return new;
  end if;
  -- Only a change that is in force now is undone; a copied-over old fact changes nothing.
  if new.field = 'age_categories' then
    update public.events e set age_categories = array(select jsonb_array_elements_text(new.previous))
      where e.id = new.event_id and to_jsonb(e.age_categories) = new.value;
  elsif new.field = 'age_confidence' then
    update public.events e set age_confidence = new.previous #>> '{}'
      where e.id = new.event_id and to_jsonb(e.age_confidence) = new.value;
  else
    update public.events e set audience = new.previous #>> '{}'
      where e.id = new.event_id and to_jsonb(e.audience) = new.value;
  end if;
  if found then new.status := 'rejected'; end if;
  return new;
end $$;
revoke all on function public.keep_regulation_ages() from public, anon, authenticated;
drop trigger if exists keep_regulation_ages on public.event_facts;
create trigger keep_regulation_ages before insert on public.event_facts
  for each row execute function public.keep_regulation_ages();
