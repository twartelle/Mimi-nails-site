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

-- Verrou du sous-compte URSSAF, déclaration mensuelle et date de début d'activité
create or replace function public.protect_urssaf_envelope() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.kind = 'urssaf' then raise exception 'Le sous-compte URSSAF ne peut pas être supprimé'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' and new.kind = 'urssaf' then raise exception 'Un seul sous-compte URSSAF'; end if;
  if tg_op = 'UPDATE' and (new.kind <> old.kind or (old.kind = 'urssaf' and new.name <> old.name)) then
    raise exception 'Le sous-compte URSSAF est verrouillé';
  end if;
  return new;
end $$;
create trigger envelopes_protect before insert or update or delete on public.envelopes
  for each row execute function public.protect_urssaf_envelope();

alter table public.declarations drop constraint declarations_period_check;
alter table public.declarations add constraint declarations_period_check check (period ~ '^[0-9]{4}-(T[1-4]|(0[1-9]|1[0-2]))$');

create table public.compta_settings (
  id int primary key default 1 check (id = 1),
  activity_start date
);
alter table public.compta_settings enable row level security;
create policy "admin gere les reglages" on public.compta_settings for all to authenticated using (true) with check (true);
grant select, insert, update on public.compta_settings to authenticated;
insert into public.compta_settings (id) values (1);
