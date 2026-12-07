-- Fiches clientes : une fiche dès qu'un rendez-vous est validé (même avant l'encaissement) + modification des infos personnelles.
-- (Déjà appliqué sur le projet Supabase « Chez Mimi ».)

drop function if exists public.clients_overview();
create function public.clients_overview()
returns table(client_key text, name text, email text, phone text, real_visits int, extra int, visits int,
              first_visit date, last_visit date, last_service text, next_rdv date)
language sql stable set search_path = '' as $$
  with v as (
    select public.client_key(s.client_email, s.client_contact, s.client_name) k, s.*,
           exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette') paid
    from public.slots s
    where s.status = 'booked'
       or exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette')
  ), g as (
    select k, (count(*) filter (where paid))::int n,
           min(day) filter (where paid) f, max(day) filter (where paid) l,
           min(day) filter (where not paid and day >= (now() at time zone 'Europe/Paris')::date) nx,
           max(day) a
    from v where k is not null group by k
  )
  select g.k,
    (select v.client_name from v where v.k = g.k order by v.day desc, v.hour desc limit 1),
    (select v.client_email from v where v.k = g.k and coalesce(v.client_email,'') <> '' order by v.day desc limit 1),
    (select public.norm_phone(v.client_contact) from v where v.k = g.k and public.norm_phone(v.client_contact) is not null order by v.day desc limit 1),
    g.n, coalesce(e.extra, 0), greatest(0, g.n + coalesce(e.extra, 0)), g.f, g.l,
    (select v.service from v where v.k = g.k order by v.day desc, v.hour desc limit 1),
    g.nx
  from g left join public.loyalty_extra e on e.client_key = g.k
  order by coalesce(g.l, g.a) desc, g.a desc
$$;
revoke all on function public.clients_overview() from public, anon;
grant execute on function public.clients_overview() to authenticated;

create or replace function public.update_client(p_key text, p_name text, p_phone text, p_email text)
returns text language plpgsql set search_path = '' as $$
declare
  n text := nullif(trim(p_name), '');
  ph text := nullif(trim(p_phone), '');
  em text := nullif(lower(trim(p_email)), '');
  nk text; ids uuid[];
begin
  if not public.is_admin() then raise exception 'reserve a la gerante'; end if;
  if n is null or length(n) > 80 then raise exception 'nom invalide'; end if;
  if ph is not null and length(ph) > 120 then raise exception 'telephone invalide'; end if;
  if em is not null and (length(em) > 120 or em !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then raise exception 'e-mail invalide'; end if;
  nk := public.client_key(em, ph, n);
  select array_agg(s.id) into ids from public.slots s
   where public.client_key(s.client_email, s.client_contact, s.client_name) = p_key;
  if ids is null then raise exception 'cliente introuvable'; end if;
  update public.slots set client_name = n, client_contact = ph, client_email = em where id = any(ids);
  update public.ledger set client = n where slot_id = any(ids);
  if nk is distinct from p_key then
    update public.client_notes set client_key = nk where client_key = p_key;
    insert into public.loyalty_extra (client_key, extra, updated_at)
      select nk, e.extra, now() from public.loyalty_extra e where e.client_key = p_key
    on conflict (client_key) do update
      set extra = least(500, greatest(-500, public.loyalty_extra.extra + excluded.extra)), updated_at = now();
    delete from public.loyalty_extra where client_key = p_key;
  end if;
  return nk;
end $$;
revoke all on function public.update_client(text, text, text, text) from public, anon;
grant execute on function public.update_client(text, text, text, text) to authenticated;
