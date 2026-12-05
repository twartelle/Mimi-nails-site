-- Notifications sur le téléphone (web push) à chaque nouvelle demande de rendez-vous.
-- La clé privée VAPID est rangée dans le coffre Supabase (vault, nom « vapid_private »), jamais dans ce fichier.
create table public.push_subscriptions (
  endpoint text primary key check (endpoint ~ '^https://'),
  p256dh text not null,
  auth text not null,
  label text,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create policy "admin gere ses appareils" on public.push_subscriptions for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, delete on public.push_subscriptions to service_role;

create or replace function public.vapid_private() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'vapid_private' limit 1
$$;
revoke execute on function public.vapid_private() from public, anon, authenticated;
grant execute on function public.vapid_private() to service_role;

-- Déclencheur : libre -> en attente = nouvelle demande -> fonction push-notify
create trigger push_demande after update on public.slots
  for each row when (old.status = 'free' and new.status = 'pending')
  execute function supabase_functions.http_request('https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/push-notify', 'POST',
    '{"x-webhook-secret":"VOTRE_SECRET_WEBHOOK","Authorization":"Bearer VOTRE_CLE_PUBLIQUE","apikey":"VOTRE_CLE_PUBLIQUE"}', '{}', '10000');
