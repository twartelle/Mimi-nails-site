-- Sous-comptes (pourcentages retenus sur chaque encaissement) et suivi des déclarations URSSAF
create table public.envelopes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 40),
  pct numeric(5,2) not null check (pct >= 0 and pct <= 100),
  color text not null default '#B9807A' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  kind text not null default 'custom' check (kind in ('urssaf','custom')),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create unique index envelopes_one_urssaf on public.envelopes (kind) where kind = 'urssaf';
alter table public.envelopes enable row level security;
create policy "admin gere les sous-comptes" on public.envelopes for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.envelopes to authenticated;
insert into public.envelopes (name, pct, color, kind, position) values ('URSSAF', 21.2, '#6B432F', 'urssaf', 0);

alter table public.ledger add column envelope_id uuid references public.envelopes(id) on delete set null;
create index ledger_envelope_idx on public.ledger (envelope_id);

create table public.declarations (
  period text primary key check (period ~ '^[0-9]{4}-T[1-4]$'),
  amount numeric(10,2),
  declared_at timestamptz not null default now()
);
alter table public.declarations enable row level security;
create policy "admin gere les declarations" on public.declarations for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.declarations to authenticated;
