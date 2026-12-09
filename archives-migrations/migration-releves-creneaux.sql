-- Appliqué le 7 décembre 2026.
-- 1. Dossier privé des relevés mensuels (PDF), lisible uniquement par la gérante.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('releves', 'releves', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;
create policy "gerante lit les releves" on storage.objects for select to authenticated
  using (bucket_id = 'releves' and (select public.is_admin()));

-- 2. Relevé du mois précédent, le 1er de chaque mois à 7 h 10 UTC (fonction monthly-export).
select cron.schedule('releve-mensuel', '10 7 1 * *', $$
  select net.http_post(
    url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/monthly-export',
    headers := '{"Content-Type":"application/json","x-webhook-secret":"VOTRE_SECRET_WEBHOOK","apikey":"VOTRE_CLE_PUBLIQUE"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 120000)
$$);

-- 3. Réservation : heures proposées toutes les 30 minutes (au lieu de 15), calées sur les heures et demi-heures.
--    Voir free_starts() : generate_series par pas de 1800 s et filtre c.st >= début de la plage.
