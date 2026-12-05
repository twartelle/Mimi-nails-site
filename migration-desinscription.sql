-- Désinscription des e-mails de remerciement / fidélité / parrainage.
-- Les e-mails liés aux rendez-vous (demande, confirmation, annulation) restent envoyés.
create table public.email_optout (
  email text primary key check (email = lower(email) and position('@' in email) > 1),
  created_at timestamptz not null default now()
);
alter table public.email_optout enable row level security;
create policy "admin voit les desinscriptions" on public.email_optout for select to authenticated using (true);
create policy "admin gere les desinscriptions" on public.email_optout for delete to authenticated using (true);
grant select, delete on public.email_optout to authenticated;
grant select, insert, update, delete on public.email_optout to service_role;
