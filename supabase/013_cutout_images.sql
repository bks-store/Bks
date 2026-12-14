-- Détourage automatique des photos produits (Edge Function cutout-images)
-- Remplace le détourage à la volée de l'ancien /api/img?bg=cut (Vercel).

create table if not exists public.cutout_failures (
  path text primary key,
  error text,
  failed_at timestamptz not null default now()
);
alter table public.cutout_failures enable row level security;

-- Photos de produits sans leur version détourée 600 et 1000 px.
-- Une photo en échec est ignorée 24 h pour ne pas la retraiter en boucle.
create or replace function public.pending_cutouts(max_rows int default 2)
returns setof text
language sql
security definer
set search_path = ''
as $$
  with imgs as (
    select distinct split_part(split_part(u, '/storage/v1/object/public/product-images/', 2), '?', 1) as path
    from public.products p, unnest(p.images) u
    where u like '%/storage/v1/object/public/product-images/%'
  )
  select i.path
  from imgs i
  where i.path <> ''
    and i.path not like 'cut/%'
    and not exists (
      select 1 from public.cutout_failures f
      where f.path = i.path and f.failed_at > now() - interval '24 hours'
    )
    and (
      not exists (select 1 from storage.objects o where o.bucket_id = 'product-images' and o.name = 'cut/600/' || i.path || '.webp')
      or not exists (select 1 from storage.objects o where o.bucket_id = 'product-images' and o.name = 'cut/1000/' || i.path || '.webp')
    )
  limit max_rows
$$;

revoke all on function public.pending_cutouts(int) from public, anon, authenticated;
grant execute on function public.pending_cutouts(int) to service_role;

select cron.unschedule('cutout-images') where exists (select 1 from cron.job where jobname = 'cutout-images');
select cron.schedule(
  'cutout-images',
  '20 seconds',
  $$
  select net.http_post(
    url := 'https://kfkaejnkwcmyqeynlvme.supabase.co/functions/v1/cutout-images',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  $$
);
