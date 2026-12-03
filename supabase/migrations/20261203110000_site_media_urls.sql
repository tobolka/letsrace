-- Source website media URLs (Open Graph image and site icon/favicon) for races and series.
-- Only https:// URLs without spaces are accepted; series.media_checked_at tracks when the series site was checked.
alter table public.events add column if not exists og_image_url text;
alter table public.events add column if not exists icon_url text;
alter table public.series add column if not exists og_image_url text;
alter table public.series add column if not exists icon_url text;
alter table public.series add column if not exists media_checked_at timestamptz;

alter table public.events drop constraint if exists events_og_image_url_check;
alter table public.events add constraint events_og_image_url_check
  check (og_image_url is null or og_image_url ~* '^https://[^ ]+$');
alter table public.events drop constraint if exists events_icon_url_check;
alter table public.events add constraint events_icon_url_check
  check (icon_url is null or icon_url ~* '^https://[^ ]+$');

alter table public.series drop constraint if exists series_og_image_url_check;
alter table public.series add constraint series_og_image_url_check
  check (og_image_url is null or og_image_url ~* '^https://[^ ]+$');
alter table public.series drop constraint if exists series_icon_url_check;
alter table public.series add constraint series_icon_url_check
  check (icon_url is null or icon_url ~* '^https://[^ ]+$');
