create table public.social_drafts (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  format text not null check (format in ('feed','story')),
  fingerprint text not null,
  title text not null,
  caption text not null,
  items jsonb not null,
  expires_on date not null,
  status text not null default 'pending' check (status in ('pending','skipped','approved','sending','published','check')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  remote_id text,
  unique (topic,format,fingerprint)
);
alter table public.social_drafts enable row level security;
revoke all on public.social_drafts from anon, authenticated, public;
grant select,insert,update on public.social_drafts to service_role;
create index social_drafts_recent on public.social_drafts(created_at desc);
