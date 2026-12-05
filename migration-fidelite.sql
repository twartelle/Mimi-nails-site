-- Fidélité : −15 % tous les 6 passages (compte des passages encaissés par cliente)
create or replace function public.client_key(p_email text, p_contact text, p_name text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(
    nullif(lower(trim(p_email)), ''),
    case when p_contact like '%@%' then nullif(lower(trim(p_contact)), '')
         else nullif(regexp_replace(coalesce(p_contact, ''), '\D', '', 'g'), '') end,
    nullif(lower(trim(p_name)), ''))
$$;

create or replace function public.loyalty_before(p_ids uuid[]) returns table(slot_id uuid, visits int)
language sql stable set search_path = '' as $$
  select t.id, (
    select count(*)::int from public.slots s
    where public.client_key(s.client_email, s.client_contact, s.client_name)
          = public.client_key(t.client_email, t.client_contact, t.client_name)
      and (s.day, s.hour) < (t.day, t.hour)
      and exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette'))
  from public.slots t where t.id = any(p_ids)
$$;
revoke execute on function public.loyalty_before(uuid[]) from public, anon;
grant execute on function public.loyalty_before(uuid[]) to authenticated, service_role;
