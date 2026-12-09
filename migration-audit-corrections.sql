-- Corrections de l'audit du 9 décembre 2026 (voir AUDIT.md).
-- Appliquée en ligne le 9 décembre 2026. Compatible avec l'ancienne et la nouvelle version des pages.

-- ============================================================================================
-- n°12 — Parrainage : la vérification publique ne révèle plus si une personne est déjà cliente.
-- La vérification complète (première visite, propre code) est faite au moment de la réservation.
-- ============================================================================================
create or replace function public.check_referral_full(p_code text, p_email text, p_contact text, p_name text default null)
returns json language plpgsql stable security definer set search_path = '' as $function$
declare
  st record; rc record;
  k text := public.client_key(p_email, p_contact, p_name);
  ph text := public.norm_phone(p_contact);
begin
  select * into st from public.compta_settings where id = 1;
  if st is null or not st.referral_on then return json_build_object('ok', false, 'reason', 'off'); end if;
  select * into rc from public.referral_codes where code = upper(trim(coalesce(p_code, '')));
  if rc is null then return json_build_object('ok', false, 'reason', 'unknown'); end if;
  if (k is not null and k = rc.client_key) or (ph is not null and ph = rc.client_phone) then
    return json_build_object('ok', false, 'reason', 'self'); end if;
  if (k is not null and public.paid_visits_of(k) > 0) or public.paid_visits_phone(ph) > 0 then
    return json_build_object('ok', false, 'reason', 'not_new'); end if;
  return json_build_object('ok', true, 'sponsor', rc.client_name, 'amount', st.referral_new, 'code', rc.code);
end $function$;
revoke all on function public.check_referral_full(text, text, text, text) from public, anon, authenticated;
grant execute on function public.check_referral_full(text, text, text, text) to service_role;

create or replace function public.check_referral(p_code text, p_email text, p_contact text, p_name text default null)
returns json language plpgsql stable security definer set search_path = '' as $function$
declare st record; rc record;
begin
  select * into st from public.compta_settings where id = 1;
  if st is null or not st.referral_on then return json_build_object('ok', false, 'reason', 'off'); end if;
  select * into rc from public.referral_codes where code = upper(trim(coalesce(p_code, '')));
  if rc is null then return json_build_object('ok', false, 'reason', 'unknown'); end if;
  -- Seulement le prénom de la marraine (déjà connu de celle qui a reçu le code) et le montant.
  return json_build_object('ok', true, 'sponsor', split_part(trim(rc.client_name), ' ', 1), 'amount', st.referral_new, 'code', rc.code);
end $function$;

-- ============================================================================================
-- n°1 — Prix fixé par le serveur : seuls les 7 libellés officiels sont acceptés, au texte exact.
-- Si un prix change, mettre à jour index.html (SERVICES), l'espace perso (SERVICES) ET cette liste.
-- ============================================================================================
create or replace function public.book_slot(p_day date, p_hour time without time zone, p_service text,
                                            p_nail_art boolean, p_name text, p_contact text, p_email text,
                                            p_message text, p_patch boolean default false, p_french boolean default false,
                                            p_photo text default null, p_referral text default null)
returns boolean
language plpgsql security definer set search_path = public as $function$
declare
  dur int := public.service_minutes(p_service);
  new_id uuid;
  pic text := null;
  ref text := null;
  chk json;
begin
  if p_service is null or p_service not in (
       'Vernis semi-permanent (28€)',
       'Dépose + repose vernis semi-permanent (30€)',
       'Vernis semi-permanent renforcé (33€)',
       'Dépose + repose vernis renforcé (35€)',
       'Gel / remplissage gel (40€)',
       'Rallongement demi-capsule, Popit (45€)',
       'Dépose complète + soin des ongles (15€)') then
    return false;
  end if;
  if dur is null
     or length(coalesce(p_name,'')) not between 1 and 80
     or length(coalesce(p_contact,'')) not between 3 and 120
     or length(coalesce(p_email,'')) not between 5 and 120
     or position('@' in coalesce(p_email,'')) < 2
     or length(coalesce(p_message,'')) > 500 then
    return false;
  end if;
  if p_photo ~ '^inspi/[0-9a-f-]{36}\.jpg$'
     and exists (select 1 from storage.objects o where o.bucket_id = 'inspirations' and o.name = p_photo) then
    pic := p_photo;
  end if;
  if coalesce(p_referral, '') <> '' then
    chk := public.check_referral_full(p_referral, p_email, p_contact, p_name);
    if (chk->>'ok')::boolean then ref := chk->>'code'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtext('book-' || p_day::text));
  if not exists (select 1 from public.free_starts(p_service, coalesce(p_nail_art,false),
                                                  coalesce(p_patch,false), coalesce(p_french,false)) f
                  where f.day = p_day and f.hour = p_hour) then
    return false;
  end if;
  dur := dur + public.extra_minutes(p_nail_art, p_patch, p_french);
  insert into public.slots (day, hour, status, service, nail_art, duration, client_name,
                            client_contact, client_email, message, booked_at, photo, referral_code)
  values (p_day, p_hour, 'free',
          p_service
            || case when p_patch then ' + patch acrygel (1€)' else '' end
            || case when p_french then ' + french / chrome (5€)' else '' end
            || case when p_nail_art then ' + nail art (prix sur devis)' else '' end,
          coalesce(p_nail_art,false), dur, p_name, p_contact, p_email, nullif(p_message,''), now(), pic, ref)
  returning id into new_id;
  update public.slots set status = 'pending' where id = new_id;
  return true;
end $function$;

-- ============================================================================================
-- n°2 — Conservation 12 mois : anonymisation automatique des clientes sans rendez-vous depuis 12 mois.
-- La comptabilité (table ledger : nom, prestation, montant, date) est gardée 10 ans, comme la loi l'impose.
-- Appelée chaque matin par notify-booking ({"job":"daily"}), qui supprime ensuite les photos renvoyées.
-- ============================================================================================
create or replace function public.purge_old_data()
returns table(bucket text, path text)
language plpgsql security definer set search_path = '' as $function$
declare lim date := ((now() at time zone 'Europe/Paris') - interval '12 months')::date;
begin
  create temp table if not exists pg_temp.purge_active(k text primary key) on commit drop;
  truncate pg_temp.purge_active;
  insert into pg_temp.purge_active
    select distinct public.client_key(s.client_email, s.client_contact, s.client_name)
      from public.slots s
     where s.day >= lim and public.client_key(s.client_email, s.client_contact, s.client_name) is not null;

  -- Rendez-vous : coordonnées, message et photo effacés.
  return query
  with aged as (
    select s.id, s.photo from public.slots s
     where s.day < lim
       and (s.client_name is not null or s.client_contact is not null or s.client_email is not null
            or s.message is not null or s.photo is not null)
       and not exists (select 1 from pg_temp.purge_active a
                        where a.k = public.client_key(s.client_email, s.client_contact, s.client_name))
  ), upd as (
    update public.slots s set client_name = null, client_contact = null, client_email = null, message = null, photo = null
      from aged where s.id = aged.id
    returning aged.photo
  )
  select 'inspirations'::text, upd.photo from upd where upd.photo is not null;

  -- Fiches de suivi (notes et photos) des clientes parties depuis plus de 12 mois.
  return query
  with del as (
    delete from public.client_notes n
     where n.note_date < lim and not exists (select 1 from pg_temp.purge_active a where a.k = n.client_key)
    returning n.photos
  )
  select 'suivi'::text, unnest(del.photos) from del;

  delete from public.loyalty_extra e
   where e.updated_at < lim and not exists (select 1 from pg_temp.purge_active a where a.k = e.client_key);
  delete from public.referral_codes r
   where r.created_at < lim and not exists (select 1 from pg_temp.purge_active a where a.k = r.client_key)
     and not exists (select 1 from public.referral_rewards w where w.code = r.code);
end $function$;
revoke all on function public.purge_old_data() from public, anon, authenticated;
grant execute on function public.purge_old_data() to service_role;

-- ============================================================================================
-- n°16 — Une recette qui a un reçu numéroté ne peut plus être supprimée (pas de trou dans la numérotation).
-- ============================================================================================
create or replace function public.protect_receipt()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if old.receipt_no is not null then
    raise exception 'Un reçu (%) a été remis pour cette recette : elle ne peut pas être supprimée. Modifiez-la, ou enregistrez un remboursement en dépense.', old.receipt_no;
  end if;
  return old;
end $function$;
drop trigger if exists ledger_protect_receipt on public.ledger;
create trigger ledger_protect_receipt before delete on public.ledger
  for each row execute function public.protect_receipt();

-- ============================================================================================
-- n°11 — La gérante peut supprimer les photos d'inspiration (la suppression depuis l'espace échouait sans le dire).
-- ============================================================================================
drop policy if exists "gerante supprime les inspirations" on storage.objects;
create policy "gerante supprime les inspirations" on storage.objects for delete to authenticated
  using (bucket_id = 'inspirations' and (select public.is_admin()));

-- ============================================================================================
-- n°14 — Le secret des appels internes n'est plus écrit en clair dans les tâches planifiées
-- ni dans les déclencheurs : il est lu dans le coffre-fort (Vault), sous le nom « webhook_secret ».
-- (Le secret a été copié dans le Vault depuis l'ancienne tâche, sans être recopié dans ce fichier.)
-- Pour le créer sur une nouvelle base : select vault.create_secret('VALEUR_DE_WEBHOOK_SECRET', 'webhook_secret');
-- ============================================================================================
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'webhook_secret') then
    perform vault.create_secret(substring(command from '"x-webhook-secret":"([^"]+)"'), 'webhook_secret',
                                'Secret des appels internes (déclencheurs et tâches planifiées)')
       from cron.job where jobname = 'taches-du-matin';
  end if;
end $$;

create or replace function public.edge_headers()
returns jsonb language sql stable security definer set search_path = '' as $function$
  select jsonb_build_object(
    'Content-Type', 'application/json',
    'apikey', 'sb_publishable_hIj5kxGy5wI_Nv1jGxRYMw_RTqo9IBV',
    'x-webhook-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'webhook_secret'))
$function$;
revoke all on function public.edge_headers() from public, anon, authenticated;

-- Déclencheur générique : même contenu que les « Database Webhooks » de Supabase (type, table, record, old_record).
create or replace function public.edge_hook()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  perform net.http_post(
    url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/' || tg_argv[0],
    body := jsonb_build_object('type', tg_op, 'table', tg_table_name, 'schema', tg_table_schema,
                               'record', case when tg_op = 'DELETE' then null else to_jsonb(new) end,
                               'old_record', case when tg_op = 'INSERT' then null else to_jsonb(old) end),
    headers := public.edge_headers(),
    timeout_milliseconds := 10000);
  return coalesce(new, old);
end $function$;
revoke all on function public.edge_hook() from public, anon, authenticated;

drop trigger if exists notify_booking on public.slots;
create trigger notify_booking after update on public.slots
  for each row execute function public.edge_hook('notify-booking');
drop trigger if exists push_demande on public.slots;
create trigger push_demande after update on public.slots
  for each row when (old.status = 'free' and new.status = 'pending') execute function public.edge_hook('push-notify');
drop trigger if exists notify_payment on public.ledger;
create trigger notify_payment after insert on public.ledger
  for each row when (new.slot_id is not null and new.kind = 'recette') execute function public.edge_hook('notify-booking');

select cron.alter_job((select jobid from cron.job where jobname = 'taches-du-matin'), command := $c$
  select net.http_post(url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/notify-booking',
    headers := public.edge_headers(), body := '{"job":"daily"}'::jsonb, timeout_milliseconds := 60000)
$c$);
select cron.alter_job((select jobid from cron.job where jobname = 'releve-mensuel'), command := $c$
  select net.http_post(url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/monthly-export',
    headers := public.edge_headers(), body := '{}'::jsonb, timeout_milliseconds := 120000)
$c$);
select cron.alter_job((select jobid from cron.job where jobname = 'rappel-15-min'), command := $c$
  select net.http_post(url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/push-notify',
    headers := public.edge_headers(),
    body := jsonb_build_object('push', jsonb_build_object('title', r.title, 'body', r.body, 'tag', r.tag)),
    timeout_milliseconds := 30000)
  from public.rappel_15min() r
$c$);

-- ============================================================================================
-- n°11 — Appliquée le 9 décembre 2026, après la publication des nouvelles pages (dossier site/) :
-- la photo passe désormais par la fonction « book » ; le public n'a plus besoin de déposer de fichiers.
-- ============================================================================================
drop policy if exists "cliente depose une inspiration" on storage.objects;
