-- Chez Mimi nails : à coller dans Supabase > SQL Editor, puis « Run ».
create table public.slots (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  hour time not null,
  status text not null default 'free' check (status in ('free','pending','booked')),
  service text,
  client_name text,
  client_contact text,
  client_email text,
  message text,
  booked_at timestamptz,
  unique (day, hour)
);

alter table public.slots enable row level security;

-- Accès de l'API (les règles ci-dessous limitent ce que chacun voit réellement).
grant select on public.slots to anon;
grant select, insert, update, delete on public.slots to authenticated;

-- Le public ne voit que les créneaux libres à venir (jamais les données des clientes).
create policy "public voit les creneaux libres" on public.slots
  for select to anon using (status = 'free' and day >= current_date);

-- Seule la personne connectée (Mimi) peut tout voir et tout modifier.
create policy "admin gere tout" on public.slots
  for all to authenticated using (true) with check (true);

-- Demande de rendez-vous atomique : le créneau passe « en attente » (bloqué) jusqu'à la validation de Mimi.
create or replace function public.book_slot(
  p_slot uuid, p_service text, p_name text, p_contact text, p_email text, p_message text
) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if length(coalesce(p_service,'')) not between 1 and 120
     or length(coalesce(p_name,'')) not between 1 and 80
     or length(coalesce(p_contact,'')) not between 3 and 120
     or length(coalesce(p_email,'')) not between 5 and 120
     or position('@' in coalesce(p_email,'')) < 2
     or length(coalesce(p_message,'')) > 500 then
    return false;
  end if;
  update public.slots
     set status = 'pending', service = p_service, client_name = p_name,
         client_contact = p_contact, client_email = p_email, message = nullif(p_message,''), booked_at = now()
   where id = p_slot and status = 'free' and day >= current_date;
  return found;
end $$;

revoke all on function public.book_slot(uuid,text,text,text,text,text) from public;
grant execute on function public.book_slot(uuid,text,text,text,text,text) to anon, authenticated;
