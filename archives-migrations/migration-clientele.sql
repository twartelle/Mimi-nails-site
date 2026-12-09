-- Onglet Clientèle : fiches clientes, cartes de fidélité ajustables, notes de suivi avec photos.

-- 1) Le +1 / −1 passage peut retirer un passage compté par le site (sans descendre sous zéro au total).
alter table public.loyalty_extra drop constraint if exists loyalty_extra_extra_check;
alter table public.loyalty_extra add constraint loyalty_extra_extra_check check (extra between -500 and 500);

-- 2) Liste des clientes déjà venues (au moins un passage encaissé), une ligne par cliente.
create or replace function public.clients_overview()
returns table(client_key text, name text, email text, phone text, real_visits int, extra int, visits int,
              first_visit date, last_visit date, last_service text)
language sql stable set search_path = '' as $$
  with v as (
    select public.client_key(s.client_email, s.client_contact, s.client_name) k, s.*
    from public.slots s
    where exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette')
  ), g as (
    select k, count(*)::int n, min(day) f, max(day) l from v where k is not null group by k
  )
  select g.k,
    (select v.client_name from v where v.k = g.k order by v.day desc, v.hour desc limit 1),
    (select v.client_email from v where v.k = g.k and coalesce(v.client_email,'') <> '' order by v.day desc limit 1),
    (select public.norm_phone(v.client_contact) from v where v.k = g.k and public.norm_phone(v.client_contact) is not null order by v.day desc limit 1),
    g.n, coalesce(e.extra, 0), greatest(0, g.n + coalesce(e.extra, 0)), g.f, g.l,
    (select v.service from v where v.k = g.k order by v.day desc, v.hour desc limit 1)
  from g left join public.loyalty_extra e on e.client_key = g.k
  order by g.l desc
$$;

-- 3) +1 / −1 passage sur la carte de fidélité. Renvoie le nouveau total.
create or replace function public.adjust_loyalty(p_key text, p_delta int)
returns int language plpgsql set search_path = '' as $$
declare r int; x int;
begin
  if not public.is_admin() then raise exception 'reserve a la gerante'; end if;
  select count(*)::int into r from public.slots s
   where public.client_key(s.client_email, s.client_contact, s.client_name) = p_key
     and exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette');
  select coalesce((select extra from public.loyalty_extra where client_key = p_key), 0) + p_delta into x;
  x := greatest(-r, least(500, x));
  insert into public.loyalty_extra (client_key, extra, updated_at) values (p_key, x, now())
  on conflict (client_key) do update set extra = excluded.extra, updated_at = now();
  return r + x;
end $$;

revoke all on function public.clients_overview() from public, anon;
revoke all on function public.adjust_loyalty(text, int) from public, anon;
grant execute on function public.clients_overview() to authenticated;
grant execute on function public.adjust_loyalty(text, int) to authenticated;

-- 4) Notes de suivi (texte + photos) par cliente.
create table if not exists public.client_notes (
  id uuid primary key default gen_random_uuid(),
  client_key text not null,
  note_date date not null default current_date,
  service text,
  body text not null default '',
  photos text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists client_notes_key_idx on public.client_notes (client_key, note_date desc);
alter table public.client_notes enable row level security;
revoke all on public.client_notes from anon;
create policy "gerante gere le suivi" on public.client_notes for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- 5) Photos de suivi : dossier privé, visible par la gérante seulement.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('suivi', 'suivi', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy "gerante lit le suivi" on storage.objects for select to authenticated
  using (bucket_id = 'suivi' and (select public.is_admin()));
create policy "gerante ajoute au suivi" on storage.objects for insert to authenticated
  with check (bucket_id = 'suivi' and (select public.is_admin()));
create policy "gerante supprime du suivi" on storage.objects for delete to authenticated
  using (bucket_id = 'suivi' and (select public.is_admin()));

-- Droits d'accès (les nouvelles tables ne sont pas ouvertes automatiquement).
grant select, insert, update, delete on public.client_notes to authenticated;
grant select, insert, update, delete on public.client_notes to service_role;
