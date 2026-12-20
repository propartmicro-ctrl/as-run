-- AS Run : rappels dans la base commune aslift (sans clé à copier)
create table if not exists public.push_subs (endpoint text primary key, user_id uuid not null references auth.users(id) on delete cascade, p256dh text not null, auth text not null, tz text not null default 'Europe/Paris', ua text, created_at timestamptz not null default now());
alter table public.push_subs enable row level security;
drop policy if exists "mes appareils" on public.push_subs;
create policy "mes appareils" on public.push_subs for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.push_subs to authenticated;
create table if not exists public.push_log (user_id uuid not null references auth.users(id) on delete cascade, day date not null, kind text not null, primary key (user_id, day, kind));
alter table public.push_log enable row level security;
revoke all on public.push_log from anon, authenticated;
-- clés du serveur : aucun accès depuis l'appli
create table if not exists public.as_secrets (k text primary key, v text not null);
alter table public.as_secrets enable row level security;
revoke all on public.as_secrets from anon, authenticated;
grant all on public.push_log, public.as_secrets, public.push_subs to service_role;
insert into public.as_secrets (k, v) values ('notify_key', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (k) do nothing;
-- réveil toutes les heures
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.unschedule('as-run-rappels') where exists (select 1 from cron.job where jobname = 'as-run-rappels');
select cron.schedule('as-run-rappels', '0 * * * *', $$
  select net.http_post(
    url     := 'https://tmjjmqetrmbevdljfhfh.supabase.co/functions/v1/notify?key=' || (select v from public.as_secrets where k = 'notify_key'),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body    := '{"action":"cron"}'::jsonb
  );
$$);
