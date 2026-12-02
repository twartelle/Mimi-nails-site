-- Chez Mimi nails : passage des « créneaux » aux « plages libres » (durée selon la prestation).
-- À exécuter une fois, après setup.sql (déjà appliqué sur le projet en ligne).

-- 1. Plages libres saisies par Mimi (ou lues sur la photo du planning).
create table if not exists public.openings (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  start_time time not null,
  end_time time not null,
  check (end_time > start_time)
);
alter table public.openings enable row level security;
grant select, insert, update, delete on public.openings to authenticated;
drop policy if exists "admin gere les plages" on public.openings;
create policy "admin gere les plages" on public.openings
  for all to authenticated using (true) with check (true);

-- 2. Les rendez-vous gardent leur durée réelle et l'option nail art.
alter table public.slots add column if not exists duration int;
alter table public.slots add column if not exists nail_art boolean not null default false;
alter table public.slots drop constraint if exists slots_day_hour_key;
create unique index if not exists slots_active_start on public.slots (day, hour) where status in ('pending','booked');

-- Les anciens créneaux libres deviennent des plages (1h30 chacun, fusionnés ensuite au calcul).
insert into public.openings (day, start_time, end_time)
select day, hour, least(hour + interval '90 minutes', time '23:59') from public.slots
 where status = 'free' and client_name is null and day >= current_date;
delete from public.slots where status = 'free' and client_name is null;

-- Le public ne lit plus la table directement : il passe par free_starts().
drop policy if exists "public voit les creneaux libres" on public.slots;
revoke select on public.slots from anon;

-- 3. Durée de chaque prestation (en minutes), d'après le libellé du site.
create or replace function public.service_minutes(p_service text) returns int
language sql immutable set search_path = public as $$
  select case
    when p_service like 'Vernis semi-permanent renforcé%'          then 75
    when p_service like 'Vernis semi-permanent%'                   then 45
    when p_service like 'Dépose + repose vernis semi-permanent%'   then 60
    when p_service like 'Dépose + repose vernis renforcé%'         then 90
    when p_service like 'Gel%'                                     then 120
    when p_service like 'Rallongement%'                            then 135
    when p_service like 'Dépose complète%'                         then 30
  end
$$;

-- 4. Heures de début possibles (toutes les 15 min) pour une prestation :
--    la prestation doit tenir entière dans une plage libre, et 15 min de nettoyage
--    séparent deux rendez-vous (pas après le dernier de la plage).
create or replace function public.free_starts(p_service text, p_nail_art boolean default false)
returns table (day date, hour time)
language plpgsql stable security definer set search_path = public as $$
declare
  dur int := public.service_minutes(p_service);
  now_paris timestamp := now() at time zone 'Europe/Paris';
begin
  if dur is null then return; end if;
  if p_nail_art then dur := dur + 15; end if;
  return query
  with o as (
    select x.day, x.start_time s, x.end_time e,
           max(x.end_time) over (partition by x.day order by x.start_time, x.end_time
                                 rows between unbounded preceding and 1 preceding) prev_end
      from public.openings x
     where x.day >= current_date and x.day <= current_date + 120
  ), g as (
    select o.*, sum(case when o.prev_end is null or o.s > o.prev_end then 1 else 0 end)
                  over (partition by o.day order by o.s, o.e) grp
      from o
  ), m as (
    select g.day, min(g.s) s, max(g.e) e from g group by g.day, g.grp
  ), c as (
    select m.day, (m.day + m.s) + make_interval(mins => 15 * n) st, (m.day + m.e) oe
      from m, generate_series(0, (extract(epoch from (m.e - m.s)) / 900)::int) n
  )
  select c.day, c.st::time
    from c
   where c.st + make_interval(mins => dur) <= c.oe
     and c.st >= now_paris + interval '1 hour'
     and not exists (
       select 1 from public.slots b
        where b.status in ('pending','booked') and b.day = c.day
          and c.st < (b.day + b.hour) + make_interval(mins => coalesce(b.duration, 90) + 15)
          and (b.day + b.hour) < c.st + make_interval(mins => dur + 15))
   order by 1, 2;
end $$;

-- 5. Demande de rendez-vous : vérifiée côté serveur, puis bloquée « en attente ».
drop function if exists public.book_slot(uuid,text,text,text,text,text);
create or replace function public.book_slot(
  p_day date, p_hour time, p_service text, p_nail_art boolean,
  p_name text, p_contact text, p_email text, p_message text
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  dur int := public.service_minutes(p_service);
  new_id uuid;
begin
  if dur is null
     or length(coalesce(p_name,'')) not between 1 and 80
     or length(coalesce(p_contact,'')) not between 3 and 120
     or length(coalesce(p_email,'')) not between 5 and 120
     or position('@' in coalesce(p_email,'')) < 2
     or length(coalesce(p_message,'')) > 500 then
    return false;
  end if;
  -- Une seule demande à la fois par jour : deux clientes ne peuvent pas prendre la même plage.
  perform pg_advisory_xact_lock(hashtext('book-' || p_day::text));
  if not exists (select 1 from public.free_starts(p_service, coalesce(p_nail_art,false)) f
                  where f.day = p_day and f.hour = p_hour) then
    return false;
  end if;
  if p_nail_art then dur := dur + 15; end if;
  insert into public.slots (day, hour, status, service, nail_art, duration, client_name,
                            client_contact, client_email, message, booked_at)
  values (p_day, p_hour, 'free',
          p_service || case when p_nail_art then ' + nail art (prix sur devis)' else '' end,
          coalesce(p_nail_art,false), dur, p_name, p_contact, p_email, nullif(p_message,''), now())
  returning id into new_id;
  -- Passage « libre -> en attente » : déclenche les e-mails de demande (webhook sur UPDATE).
  update public.slots set status = 'pending' where id = new_id;
  return true;
end $$;

revoke all on function public.free_starts(text,boolean) from public;
grant execute on function public.free_starts(text,boolean) to anon, authenticated;
revoke all on function public.book_slot(date,time,text,boolean,text,text,text,text) from public;
grant execute on function public.book_slot(date,time,text,boolean,text,text,text,text) to anon, authenticated;
