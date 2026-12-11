-- Reçus automatiques : à chaque encaissement d'un rendez-vous, la fonction « remerciement »
-- envoie le mail de remerciement avec le reçu numéroté en PDF joint, et range le double
-- dans le stockage privé « recus » (conservé au moins 2 ans).

-- Numéro de reçu attribué par le serveur : réservé à la clé serveur.
create or replace function public.receipt_number_srv(p_id uuid)
 returns text language plpgsql security definer set search_path to ''
as $f$
declare n text;
begin
  select receipt_no into n from public.ledger where id = p_id and kind = 'recette' for update;
  if not found then raise exception 'opération introuvable'; end if;
  if n is null then
    select 'R' || to_char(op_date, 'YYYY') || '-' || lpad(nextval('public.receipt_seq')::text, 4, '0') into n from public.ledger where id = p_id;
    update public.ledger set receipt_no = n where id = p_id;
  end if;
  return n;
end $f$;
revoke all on function public.receipt_number_srv(uuid) from public, anon, authenticated;
grant execute on function public.receipt_number_srv(uuid) to service_role;

-- Doubles des reçus (privé, lecture par la gérante).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recus', 'recus', false, 5242880, array['application/pdf']) on conflict (id) do nothing;
drop policy if exists "recus lecture gerante" on storage.objects;
create policy "recus lecture gerante" on storage.objects for select to authenticated
  using (bucket_id = 'recus' and (select public.is_admin()));

-- L'encaissement déclenche désormais « remerciement » (au lieu de notify-booking).
drop trigger if exists notify_payment on public.ledger;
create trigger notify_payment after insert on public.ledger for each row
  when (new.slot_id is not null and new.kind = 'recette')
  execute function edge_hook('remerciement');
