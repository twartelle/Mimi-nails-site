-- Accès réservé au compte de la gérante (appliqué le 5 décembre 2026).
-- Même si quelqu'un réussit à se créer un compte, il ne voit ni ne modifie rien.

-- Seuls les comptes listés ici accèdent à l'espace perso.
create table public.admin_users (user_id uuid primary key references auth.users(id) on delete cascade, created_at timestamptz not null default now());
alter table public.admin_users enable row level security;
insert into public.admin_users (user_id) values ('4fcdc3e0-1c52-4552-9657-05ccc3f29f83');

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admin_users where user_id = (select auth.uid()))
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;
grant select on public.admin_users to service_role;

-- Toutes les règles « utilisatrice connectée » deviennent « gérante uniquement ».
do $$
declare p record;
begin
  for p in select schemaname, tablename, policyname, cmd from pg_policies
           where schemaname = 'public' and roles = '{authenticated}'
  loop
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if p.cmd in ('SELECT', 'DELETE') then
      execute format('create policy %I on %I.%I for %s to authenticated using ((select public.is_admin()))', p.policyname, p.schemaname, p.tablename, p.cmd);
    else
      execute format('create policy %I on %I.%I for %s to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', p.policyname, p.schemaname, p.tablename, p.cmd);
    end if;
  end loop;
end $$;
create policy "admin lit la liste" on public.admin_users for select to authenticated using ((select public.is_admin()));

drop policy "gerante voit les inspirations" on storage.objects;
create policy "gerante voit les inspirations" on storage.objects for select to authenticated
  using (bucket_id = 'inspirations' and (select public.is_admin()));
drop policy "gerante gere les factures" on storage.objects;
create policy "gerante gere les factures" on storage.objects for all to authenticated
  using (bucket_id = 'factures' and (select public.is_admin()))
  with check (bucket_id = 'factures' and (select public.is_admin()));

-- Fonction technique qui n'a pas à être appelable depuis le site.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

-- Index signalés par l'audit.
create index if not exists referral_rewards_code_idx on public.referral_rewards (code);
create index if not exists referral_rewards_used_slot_idx on public.referral_rewards (used_slot);
