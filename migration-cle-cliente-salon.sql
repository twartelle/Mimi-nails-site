-- Les adresses du salon ne servent jamais à reconnaître une cliente :
-- un rendez-vous saisi par la gérante avec son propre e-mail est reconnu par le téléphone, puis le prénom.
-- (Avant, Virginie et Françoise, saisies avec l'e-mail de Zoé, étaient fusionnées en une seule fiche.)
create or replace function public.client_key(p_email text, p_contact text, p_name text)
 returns text language sql immutable set search_path to ''
as $f$
  select coalesce(
    case when lower(trim(p_email)) in ('zoe.mouchon@icloud.com','chezmiminails@gmail.com','contact@chezmiminails.com') then null
         else nullif(lower(trim(p_email)), '') end,
    case when p_contact like '%@%' then nullif(lower(trim(p_contact)), '')
         else nullif(regexp_replace(coalesce(p_contact, ''), '\D', '', 'g'), '') end,
    nullif(lower(trim(p_name)), ''))
$f$;
