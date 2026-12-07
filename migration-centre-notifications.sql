-- Centre de notifications de l'espace perso : copie de chaque notification envoyée au téléphone,
-- supprimable à la main, effacée automatiquement après 7 jours.
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  body text not null default '',
  tag text not null default 'info',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_created_idx on public.notifications (created_at desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon;
create policy "gerante lit ses notifications" on public.notifications for select to authenticated using ((select public.is_admin()));
create policy "gerante marque ses notifications" on public.notifications for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "gerante supprime ses notifications" on public.notifications for delete to authenticated using ((select public.is_admin()));
select cron.schedule('notifications-7-jours', '17 3 * * *', $$delete from public.notifications where created_at < now() - interval '7 days'$$);

-- Droits d'accès (les nouvelles tables ne sont pas ouvertes automatiquement).
grant select, update, delete on public.notifications to authenticated;
grant select, insert, update, delete on public.notifications to service_role;
