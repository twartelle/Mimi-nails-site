-- Options de prestation : patch acrygel (+10 min, 1 €) et french chrome (+10 min, 5 €).
-- Remplace free_starts et book_slot par des versions qui acceptent ces options
-- (paramètres facultatifs : les anciens appels restent valides).

drop function if exists public.free_starts(text, boolean);
drop function if exists public.book_slot(date, time, text, boolean, text, text, text, text);

create or replace function public.extra_minutes(p_nail_art boolean, p_patch boolean, p_french boolean)
returns integer language sql immutable set search_path = public as $$
  select (case when coalesce(p_nail_art,false) then 15 else 0 end)
       + (case when coalesce(p_patch,false)    then 10 else 0 end)
       + (case when coalesce(p_french,false)   then 10 else 0 end)
$$;

create or replace function public.free_starts(p_service text, p_nail_art boolean default false,
                                              p_patch boolean default false, p_french boolean default false)
returns table(day date, hour time without time zone)
language plpgsql stable security definer set search_path = public as $function$
declare
  dur int := public.service_minutes(p_service);
  now_paris timestamp := now() at time zone 'Europe/Paris';
begin
  if dur is null then return; end if;
  dur := dur + public.extra_minutes(p_nail_art, p_patch, p_french);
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
end $function$;

create or replace function public.book_slot(p_day date, p_hour time without time zone, p_service text,
                                            p_nail_art boolean, p_name text, p_contact text, p_email text,
                                            p_message text, p_patch boolean default false, p_french boolean default false)
returns boolean
language plpgsql security definer set search_path = public as $function$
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
  perform pg_advisory_xact_lock(hashtext('book-' || p_day::text));
  if not exists (select 1 from public.free_starts(p_service, coalesce(p_nail_art,false),
                                                  coalesce(p_patch,false), coalesce(p_french,false)) f
                  where f.day = p_day and f.hour = p_hour) then
    return false;
  end if;
  dur := dur + public.extra_minutes(p_nail_art, p_patch, p_french);
  insert into public.slots (day, hour, status, service, nail_art, duration, client_name,
                            client_contact, client_email, message, booked_at)
  values (p_day, p_hour, 'free',
          p_service
            || case when p_patch then ' + patch acrygel (1€)' else '' end
            || case when p_french then ' + french chrome (5€)' else '' end
            || case when p_nail_art then ' + nail art (prix sur devis)' else '' end,
          coalesce(p_nail_art,false), dur, p_name, p_contact, p_email, nullif(p_message,''), now())
  returning id into new_id;
  update public.slots set status = 'pending' where id = new_id;
  return true;
end $function$;

revoke all on function public.free_starts(text, boolean, boolean, boolean) from public;
revoke all on function public.book_slot(date, time, text, boolean, text, text, text, text, boolean, boolean) from public;
grant execute on function public.free_starts(text, boolean, boolean, boolean) to anon, authenticated;
grant execute on function public.book_slot(date, time, text, boolean, text, text, text, text, boolean, boolean) to anon, authenticated;
