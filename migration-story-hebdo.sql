-- Story Instagram « Créneaux libres » envoyée chaque dimanche à 18h (heure de Paris)
-- par la fonction story-hebdo : image par e-mail + notification.
-- Stockage public des images (effacées au bout de 8 semaines par la fonction).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('stories', 'stories', true, 5242880, array['image/png'])
on conflict (id) do nothing;

-- La fonction lit les plages d'ouverture avec la clé serveur.
grant select on public.openings to service_role;

-- Dimanche 16h et 17h UTC : la fonction ne garde que l'appel qui tombe à 18h à Paris
-- (heure d'hiver comme d'été).
select cron.schedule('story-hebdo', '0 16,17 * * 0', $$
  select net.http_post(url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/story-hebdo',
    headers := public.edge_headers(), body := '{}'::jsonb, timeout_milliseconds := 120000)
$$);
