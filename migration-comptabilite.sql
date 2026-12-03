-- Livre des recettes / dépenses de l'Espace personnel (onglet Comptabilité). Appliqué le 2026-12-03 (migration comptabilite_ledger).
create table if not exists public.ledger (id uuid primary key default gen_random_uuid(), op_date date not null default current_date, kind text not null check (kind in ('recette','depense')), label text not null check (length(label) between 1 and 200), client text check (client is null or length(client) <= 120), amount numeric(10,2) not null check (amount >= 0 and amount < 100000), method text not null default 'carte' check (method in ('especes','carte','virement','cheque','autre')), slot_id uuid references public.slots(id) on delete set null, created_at timestamptz not null default now());
create unique index if not exists ledger_one_payment_per_slot on public.ledger(slot_id) where slot_id is not null;
create index if not exists ledger_date on public.ledger(op_date);
alter table public.ledger enable row level security;
grant select, insert, update, delete on public.ledger to authenticated;
revoke all on public.ledger from anon;
create policy "admin gere la compta" on public.ledger for all to authenticated using (true) with check (true);
