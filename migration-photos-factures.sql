-- Photo d'inspiration envoyée par la cliente, remerciement après encaissement, factures lues dans la compta.

alter table public.slots add column if not exists photo text;
alter table public.slots add column if not exists thanked_at timestamptz;
alter table public.ledger add column if not exists invoice_path text;

-- Stockage privé : photos d'inspiration (déposées par les clientes, lues par la gérante)
-- et factures (gérante uniquement).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('inspirations', 'inspirations', false, 5242880, array['image/jpeg']),
  ('factures', 'factures', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

drop policy if exists "cliente depose une inspiration" on storage.objects;
create policy "cliente depose une inspiration" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'inspirations' and name ~ '^inspi/[0-9a-f-]{36}\.jpg$');
drop policy if exists "gerante voit les inspirations" on storage.objects;
create policy "gerante voit les inspirations" on storage.objects for select to authenticated
  using (bucket_id = 'inspirations');
drop policy if exists "gerante gere les factures" on storage.objects;
create policy "gerante gere les factures" on storage.objects for all to authenticated
  using (bucket_id = 'factures') with check (bucket_id = 'factures');

-- Réservation : photo d'inspiration facultative (déjà déposée dans le stockage).
drop function if exists public.book_slot(date, time, text, boolean, text, text, text, text, boolean, boolean);
create or replace function public.book_slot(p_day date, p_hour time without time zone, p_service text,
                                            p_nail_art boolean, p_name text, p_contact text, p_email text,
                                            p_message text, p_patch boolean default false, p_french boolean default false,
                                            p_photo text default null)
returns boolean
language plpgsql security definer set search_path = public as $function$
declare
  dur int := public.service_minutes(p_service);
  new_id uuid;
  pic text := null;
begin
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
  perform pg_advisory_xact_lock(hashtext('book-' || p_day::text));
  if not exists (select 1 from public.free_starts(p_service, coalesce(p_nail_art,false),
                                                  coalesce(p_patch,false), coalesce(p_french,false)) f
                  where f.day = p_day and f.hour = p_hour) then
    return false;
  end if;
  dur := dur + public.extra_minutes(p_nail_art, p_patch, p_french);
  insert into public.slots (day, hour, status, service, nail_art, duration, client_name,
                            client_contact, client_email, message, booked_at, photo)
  values (p_day, p_hour, 'free',
          p_service
            || case when p_patch then ' + patch acrygel (1€)' else '' end
            || case when p_french then ' + french / chrome (5€)' else '' end
            || case when p_nail_art then ' + nail art (prix sur devis)' else '' end,
          coalesce(p_nail_art,false), dur, p_name, p_contact, p_email, nullif(p_message,''), now(), pic)
  returning id into new_id;
  update public.slots set status = 'pending' where id = new_id;
  return true;
end $function$;
revoke all on function public.book_slot(date, time, text, boolean, text, text, text, text, boolean, boolean, text) from public;
grant execute on function public.book_slot(date, time, text, boolean, text, text, text, text, boolean, boolean, text) to anon, authenticated;

-- Encaissement d'un rendez-vous : e-mail de remerciement (avec lien d'avis Google) envoyé par notify-booking.
drop trigger if exists notify_payment on public.ledger;
create trigger notify_payment after insert on public.ledger
  for each row when (new.slot_id is not null and new.kind = 'recette')
  execute function supabase_functions.http_request(
    'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/notify-booking', 'POST',
    '{"x-webhook-secret":"VOTRE_SECRET_WEBHOOK","Authorization":"Bearer sb_publishable_hIj5kxGy5wI_Nv1jGxRYMw_RTqo9IBV","apikey":"sb_publishable_hIj5kxGy5wI_Nv1jGxRYMw_RTqo9IBV"}',
    '{}', '10000');
