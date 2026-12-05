-- Appliqué le 5 décembre 2026.

-- 1. Anti-robots (Cloudflare Turnstile) : la clé secrète est dans le coffre-fort,
--    et book_slot n'est plus appelable directement : le site passe par la fonction « book ».
select vault.create_secret('VOTRE_CLE_SECRETE_TURNSTILE', 'turnstile_secret', 'Clé secrète Cloudflare Turnstile');
create or replace function public.turnstile_secret() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'turnstile_secret' limit 1
$$;
revoke execute on function public.turnstile_secret() from public, anon, authenticated;
grant execute on function public.turnstile_secret() to service_role;
grant execute on function public.book_slot(date,time without time zone,text,boolean,text,text,text,text,boolean,boolean,text,text) to service_role;
revoke execute on function public.book_slot(date,time without time zone,text,boolean,text,text,text,text,boolean,boolean,text,text) from public, anon, authenticated;

-- 2. Fidélité : passages faits avant le site (carte papier…), ajoutés au compteur.
create table public.loyalty_extra (
  client_key text primary key,
  extra int not null default 0 check (extra between 0 and 500),
  updated_at timestamptz not null default now()
);
alter table public.loyalty_extra enable row level security;
create policy "gerante gere les passages" on public.loyalty_extra for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
grant select, insert, update, delete on public.loyalty_extra to authenticated;
grant select on public.loyalty_extra to service_role;
create or replace function public.set_loyalty_extra(p_slot uuid, p_extra int) returns void
language sql set search_path = '' as $$
  insert into public.loyalty_extra (client_key, extra, updated_at)
  select public.client_key(s.client_email, s.client_contact, s.client_name), greatest(0, least(500, p_extra)), now()
  from public.slots s where s.id = p_slot and public.client_key(s.client_email, s.client_contact, s.client_name) is not null
  on conflict (client_key) do update set extra = excluded.extra, updated_at = now()
$$;
revoke execute on function public.set_loyalty_extra(uuid, int) from public, anon;
grant execute on function public.set_loyalty_extra(uuid, int) to authenticated;
-- loyalty_before() et cash_info() ajoutent maintenant :
--   + coalesce((select e.extra from public.loyalty_extra e where e.client_key = <clé de la cliente>), 0)

-- 3. Reçus clients numérotés (R2026-0001, R2026-0002…), numéro attribué à la première édition.
create sequence if not exists public.receipt_seq;
alter table public.ledger add column if not exists receipt_no text unique;
create or replace function public.receipt_number(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare n text;
begin
  if not (select public.is_admin()) then raise exception 'accès réservé'; end if;
  select receipt_no into n from public.ledger where id = p_id and kind = 'recette' for update;
  if not found then raise exception 'opération introuvable'; end if;
  if n is null then
    select 'R' || to_char(op_date, 'YYYY') || '-' || lpad(nextval('public.receipt_seq')::text, 4, '0') into n from public.ledger where id = p_id;
    update public.ledger set receipt_no = n where id = p_id;
  end if;
  return n;
end $$;
revoke execute on function public.receipt_number(uuid) from public, anon;
grant execute on function public.receipt_number(uuid) to authenticated;
