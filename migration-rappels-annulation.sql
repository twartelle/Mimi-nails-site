-- Appliqué le 5 décembre 2026.
-- 1. Adresse et secret du script Google Agenda rangés dans le coffre-fort (plus rien en clair dans le code).
select vault.create_secret('https://script.google.com/macros/s/VOTRE_SCRIPT/exec', 'gcal_url', 'Adresse du script Google Agenda');
select vault.create_secret('VOTRE_SECRET_GCAL', 'gcal_secret', 'Secret partagé avec le script Google Agenda');
create or replace function public.gcal_config() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'url', (select decrypted_secret from vault.decrypted_secrets where name = 'gcal_url' limit 1),
    'secret', (select decrypted_secret from vault.decrypted_secrets where name = 'gcal_secret' limit 1))
$$;
revoke execute on function public.gcal_config() from public, anon, authenticated;
grant execute on function public.gcal_config() to service_role;

-- 2. Rappel la veille, relance « remplissage », annulation par la cliente.
alter table public.slots add column if not exists reminded_for timestamptz;
alter table public.slots add column if not exists client_cancel boolean not null default false;
alter table public.ledger add column if not exists followup_at timestamptz;
create table if not exists public.job_log (key text primary key, done_at timestamptz not null default now());
alter table public.job_log enable row level security;
create policy "gerante lit le journal" on public.job_log for select to authenticated using ((select public.is_admin()));
grant select, insert on public.job_log to service_role;
grant select on public.declarations, public.envelopes to service_role;

-- 3. Tâches du matin (rappels, relances, rappel URSSAF, sauvegarde) : chaque jour à 7 h UTC (8 h ou 9 h à Paris).
create extension if not exists pg_cron;
select cron.schedule('taches-du-matin', '0 7 * * *', $$
  select net.http_post(
    url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/notify-booking',
    headers := '{"Content-Type":"application/json","x-webhook-secret":"VOTRE_SECRET_WEBHOOK","apikey":"VOTRE_CLE_PUBLIQUE"}'::jsonb,
    body := '{"job":"daily"}'::jsonb,
    timeout_milliseconds := 60000)
$$);
