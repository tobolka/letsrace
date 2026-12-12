-- Requeue only stale checks whose full content still agrees with the current
-- event. The normal pipeline_queue_expiration trigger requests a fresh receipt,
-- under the existing limits. Never mark a race verified or edit an event here.
-- Run with psql -v ON_ERROR_STOP=1. Without -v apply=1 this is a read-only preview.
\if :{?apply}
\else
\set apply 0
\endif
WITH drift AS MATERIALIZED (
  SELECT t.key, t.payload, e.id, e.public_revision, e.slug
  FROM public.pipeline_tasks t JOIN public.events e ON e.id = t.entity_id
  WHERE t.kind = 'public_refresh' AND t.status = 'pending'
    AND t.token IS NULL AND t.lease_until IS NULL
    AND t.last_error = 'Race changed while checking publication'
    AND t.payload->>'revision' <> e.public_revision::text
    AND t.payload->>'slug' = e.slug
    AND t.payload->'expected' = public.pipeline_event_content(to_jsonb(e))
  ORDER BY t.key
  LIMIT 50
\if :apply
  FOR UPDATE OF e, t SKIP LOCKED
)
UPDATE public.pipeline_tasks t
SET payload = jsonb_set(t.payload, '{revision}', to_jsonb(d.public_revision)),
    available_at = now() + interval '1 minute', updated_at = now(), last_error = NULL
FROM drift d
WHERE t.key = d.key AND t.payload = d.payload AND t.status = 'pending'
RETURNING t.key, d.slug, t.payload->>'revision' AS requeued_revision;
\else
)
SELECT key, slug, payload->>'revision' AS obsolete_revision, public_revision FROM drift;
\endif
