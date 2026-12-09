-- =====================================================================
-- Schéma de référence de la base Supabase en ligne, exporté le 9 décembre 2026.
-- Remplace les anciens fichiers migration-*.sql (archivés dans le dossier archives-migrations/).
-- Les secrets (Vault) ne sont pas inclus : voir LISEZMOI.md.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Extensions
-- ---------------------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_stat_statements with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists supabase_vault with schema vault;
create extension if not exists "uuid-ossp" with schema extensions;


-- ---------------------------------------------------------------------
-- 2. Séquences
-- ---------------------------------------------------------------------
-- Numérotation des reçus (utilisée par public.receipt_number).
create sequence if not exists public.receipt_seq as bigint increment by 1 minvalue 1 maxvalue 9223372036854775807 start with 1;


-- ---------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------
create table if not exists public.admin_users (
  user_id uuid not null,
  created_at timestamp with time zone default now() not null,
  constraint admin_users_pkey PRIMARY KEY (user_id)
);

create table if not exists public.client_notes (
  id uuid default gen_random_uuid() not null,
  client_key text not null,
  note_date date default CURRENT_DATE not null,
  service text,
  body text default ''::text not null,
  photos text[] default '{}'::text[] not null,
  created_at timestamp with time zone default now() not null,
  constraint client_notes_pkey PRIMARY KEY (id)
);

create table if not exists public.compta_settings (
  id integer default 1 not null,
  activity_start date,
  referral_on boolean default true not null,
  referral_new numeric(6,2) default 5 not null,
  referral_sponsor numeric(6,2) default 5 not null,
  constraint compta_settings_pkey PRIMARY KEY (id),
  constraint compta_settings_id_check CHECK ((id = 1)),
  constraint compta_settings_referral_new_check CHECK ((referral_new >= (0)::numeric)),
  constraint compta_settings_referral_sponsor_check CHECK ((referral_sponsor >= (0)::numeric))
);

create table if not exists public.declarations (
  period text not null,
  amount numeric(10,2),
  declared_at timestamp with time zone default now() not null,
  constraint declarations_pkey PRIMARY KEY (period),
  constraint declarations_period_check CHECK ((period ~ '^[0-9]{4}-(T[1-4]|(0[1-9]|1[0-2]))$'::text))
);

create table if not exists public.email_optout (
  email text not null,
  created_at timestamp with time zone default now() not null,
  constraint email_optout_pkey PRIMARY KEY (email),
  constraint email_optout_email_check CHECK (((email = lower(email)) AND (POSITION(('@'::text) IN (email)) > 1)))
);

create table if not exists public.envelopes (
  id uuid default gen_random_uuid() not null,
  name text not null,
  pct numeric(5,2) not null,
  color text default '#B9807A'::text not null,
  kind text default 'custom'::text not null,
  "position" integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  constraint envelopes_pkey PRIMARY KEY (id),
  constraint envelopes_color_check CHECK ((color ~ '^#[0-9A-Fa-f]{6}$'::text)),
  constraint envelopes_kind_check CHECK ((kind = ANY (ARRAY['urssaf'::text, 'custom'::text]))),
  constraint envelopes_name_check CHECK (((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 40))),
  constraint envelopes_pct_check CHECK (((pct >= (0)::numeric) AND (pct <= (100)::numeric)))
);

create table if not exists public.job_log (
  key text not null,
  done_at timestamp with time zone default now() not null,
  constraint job_log_pkey PRIMARY KEY (key)
);

create table if not exists public.ledger (
  id uuid default gen_random_uuid() not null,
  op_date date default CURRENT_DATE not null,
  kind text not null,
  label text not null,
  client text,
  amount numeric(10,2) not null,
  method text default 'carte'::text not null,
  slot_id uuid,
  created_at timestamp with time zone default now() not null,
  invoice_path text,
  envelope_id uuid,
  followup_at timestamp with time zone,
  receipt_no text,
  constraint ledger_receipt_no_key UNIQUE (receipt_no),
  constraint ledger_pkey PRIMARY KEY (id),
  constraint ledger_amount_check CHECK (((amount >= (0)::numeric) AND (amount < (100000)::numeric))),
  constraint ledger_client_check CHECK (((client IS NULL) OR (length(client) <= 120))),
  constraint ledger_kind_check CHECK ((kind = ANY (ARRAY['recette'::text, 'depense'::text]))),
  constraint ledger_label_check CHECK (((length(label) >= 1) AND (length(label) <= 200))),
  constraint ledger_method_check CHECK ((method = ANY (ARRAY['especes'::text, 'carte'::text, 'virement'::text, 'cheque'::text, 'autre'::text])))
);

create table if not exists public.loyalty_extra (
  client_key text not null,
  extra integer default 0 not null,
  updated_at timestamp with time zone default now() not null,
  constraint loyalty_extra_pkey PRIMARY KEY (client_key),
  constraint loyalty_extra_extra_check CHECK (((extra >= '-500'::integer) AND (extra <= 500)))
);

create table if not exists public.notifications (
  id uuid default gen_random_uuid() not null,
  title text default ''::text not null,
  body text default ''::text not null,
  tag text default 'info'::text not null,
  created_at timestamp with time zone default now() not null,
  read_at timestamp with time zone,
  constraint notifications_pkey PRIMARY KEY (id)
);

create table if not exists public.openings (
  id uuid default gen_random_uuid() not null,
  day date not null,
  start_time time without time zone not null,
  end_time time without time zone not null,
  constraint openings_pkey PRIMARY KEY (id),
  constraint openings_check CHECK ((end_time > start_time))
);

create table if not exists public.push_subscriptions (
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  label text,
  created_at timestamp with time zone default now() not null,
  constraint push_subscriptions_pkey PRIMARY KEY (endpoint),
  constraint push_subscriptions_endpoint_check CHECK ((endpoint ~ '^https://'::text))
);

create table if not exists public.referral_codes (
  code text not null,
  client_key text not null,
  client_name text,
  client_email text,
  created_at timestamp with time zone default now() not null,
  client_phone text,
  constraint referral_codes_client_key_key UNIQUE (client_key),
  constraint referral_codes_pkey PRIMARY KEY (code),
  constraint referral_codes_code_check CHECK ((code ~ '^[A-Z]{1,8}-[A-Z0-9]{3}$'::text))
);

create table if not exists public.referral_rewards (
  id uuid default gen_random_uuid() not null,
  code text not null,
  sponsor_key text not null,
  sponsor_name text,
  referee_slot uuid not null,
  referee_name text,
  amount numeric(6,2) not null,
  used_slot uuid,
  used_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  constraint referral_rewards_referee_slot_key UNIQUE (referee_slot),
  constraint referral_rewards_pkey PRIMARY KEY (id)
);

create table if not exists public.slots (
  id uuid default gen_random_uuid() not null,
  day date not null,
  hour time without time zone not null,
  status text default 'free'::text not null,
  service text,
  client_name text,
  client_contact text,
  client_email text,
  message text,
  booked_at timestamp with time zone,
  duration integer,
  nail_art boolean default false not null,
  photo text,
  thanked_at timestamp with time zone,
  referral_code text,
  reminded_for timestamp with time zone,
  client_cancel boolean default false not null,
  owner_reminded_at timestamp with time zone,
  constraint slots_pkey PRIMARY KEY (id),
  constraint slots_status_check CHECK ((status = ANY (ARRAY['free'::text, 'pending'::text, 'booked'::text])))
);

-- Clés étrangères (après toutes les tables)
alter table public.admin_users add constraint admin_users_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.ledger add constraint ledger_envelope_id_fkey FOREIGN KEY (envelope_id) REFERENCES public.envelopes(id) ON DELETE SET NULL;
alter table public.ledger add constraint ledger_slot_id_fkey FOREIGN KEY (slot_id) REFERENCES public.slots(id) ON DELETE SET NULL;
alter table public.referral_rewards add constraint referral_rewards_code_fkey FOREIGN KEY (code) REFERENCES public.referral_codes(code) ON DELETE CASCADE;
alter table public.referral_rewards add constraint referral_rewards_referee_slot_fkey FOREIGN KEY (referee_slot) REFERENCES public.slots(id) ON DELETE CASCADE;
alter table public.referral_rewards add constraint referral_rewards_used_slot_fkey FOREIGN KEY (used_slot) REFERENCES public.slots(id) ON DELETE SET NULL;

-- Sécurité au niveau des lignes (RLS)
alter table public.admin_users enable row level security;
alter table public.client_notes enable row level security;
alter table public.compta_settings enable row level security;
alter table public.declarations enable row level security;
alter table public.email_optout enable row level security;
alter table public.envelopes enable row level security;
alter table public.job_log enable row level security;
alter table public.ledger enable row level security;
alter table public.loyalty_extra enable row level security;
alter table public.notifications enable row level security;
alter table public.openings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.referral_codes enable row level security;
alter table public.referral_rewards enable row level security;
alter table public.slots enable row level security;


-- ---------------------------------------------------------------------
-- 4. Index (hors contraintes)
-- ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS client_notes_key_idx ON public.client_notes USING btree (client_key, note_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS envelopes_one_urssaf ON public.envelopes USING btree (kind) WHERE (kind = 'urssaf'::text);
CREATE INDEX IF NOT EXISTS ledger_date ON public.ledger USING btree (op_date);
CREATE INDEX IF NOT EXISTS ledger_envelope_idx ON public.ledger USING btree (envelope_id);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_one_payment_per_slot ON public.ledger USING btree (slot_id) WHERE (slot_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS notifications_created_idx ON public.notifications USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS referral_rewards_code_idx ON public.referral_rewards USING btree (code);
CREATE INDEX IF NOT EXISTS referral_rewards_sponsor ON public.referral_rewards USING btree (sponsor_key) WHERE (used_slot IS NULL);
CREATE INDEX IF NOT EXISTS referral_rewards_used_slot_idx ON public.referral_rewards USING btree (used_slot);
CREATE UNIQUE INDEX IF NOT EXISTS slots_active_start ON public.slots USING btree (day, hour) WHERE (status = ANY (ARRAY['pending'::text, 'booked'::text]));


-- ---------------------------------------------------------------------
-- 5. Fonctions
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adjust_loyalty(p_key text, p_delta integer)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.book_slot(p_day date, p_hour time without time zone, p_service text, p_nail_art boolean, p_name text, p_contact text, p_email text, p_message text, p_patch boolean DEFAULT false, p_french boolean DEFAULT false, p_photo text DEFAULT NULL::text, p_referral text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  dur int := public.service_minutes(p_service);
  new_id uuid;
  pic text := null;
  ref text := null;
  chk json;
begin
  if p_service is null or p_service not in (
       'Vernis semi-permanent (28€)',
       'Dépose + repose vernis semi-permanent (30€)',
       'Vernis semi-permanent renforcé (33€)',
       'Dépose + repose vernis renforcé (35€)',
       'Gel / remplissage gel (40€)',
       'Rallongement demi-capsule, Popit (45€)',
       'Dépose complète + soin des ongles (15€)') then
    return false;
  end if;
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
  if coalesce(p_referral, '') <> '' then
    chk := public.check_referral_full(p_referral, p_email, p_contact, p_name);
    if (chk->>'ok')::boolean then ref := chk->>'code'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtext('book-' || p_day::text));
  if not exists (select 1 from public.free_starts(p_service, coalesce(p_nail_art,false),
                                                  coalesce(p_patch,false), coalesce(p_french,false)) f
                  where f.day = p_day and f.hour = p_hour) then
    return false;
  end if;
  dur := dur + public.extra_minutes(p_nail_art, p_patch, p_french);
  insert into public.slots (day, hour, status, service, nail_art, duration, client_name,
                            client_contact, client_email, message, booked_at, photo, referral_code)
  values (p_day, p_hour, 'free',
          p_service
            || case when p_patch then ' + patch acrygel (1€)' else '' end
            || case when p_french then ' + french / chrome (5€)' else '' end
            || case when p_nail_art then ' + nail art (prix sur devis)' else '' end,
          coalesce(p_nail_art,false), dur, p_name, p_contact, p_email, nullif(p_message,''), now(), pic, ref)
  returning id into new_id;
  update public.slots set status = 'pending' where id = new_id;
  return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.cash_info(p_ids uuid[])
 RETURNS TABLE(slot_id uuid, visits integer, referral_ok boolean, referral_amount numeric, sponsor_name text, reward_total numeric, reward_ids uuid[])
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with t as (
    select s.*, public.client_key(s.client_email, s.client_contact, s.client_name) k, public.norm_phone(s.client_contact) ph
    from public.slots s where s.id = any(p_ids)
  ), v as (
    select t.*, rc.code rcode, rc.client_name rname,
      (rc.code is not null and rc.client_key <> t.k and (t.ph is null or rc.client_phone is null or t.ph <> rc.client_phone)
        and (select count(*) from public.slots s3 where public.norm_phone(s3.client_contact) = t.ph and (s3.day, s3.hour) < (t.day, t.hour)
               and exists (select 1 from public.ledger l where l.slot_id = s3.id and l.kind = 'recette')) = 0) rok
    from t left join public.referral_codes rc on rc.code = t.referral_code
  )
  select v.id,
    (select count(*)::int from public.slots s2
      where public.client_key(s2.client_email, s2.client_contact, s2.client_name) = v.k
        and (s2.day, s2.hour) < (v.day, v.hour)
        and exists (select 1 from public.ledger l where l.slot_id = s2.id and l.kind = 'recette'))
      + coalesce((select e.extra from public.loyalty_extra e where e.client_key = v.k), 0),
    (v.rok and st.referral_on),
    case when v.rok and st.referral_on then st.referral_new end,
    v.rname,
    coalesce((select sum(r.amount) from public.referral_rewards r where r.sponsor_key = v.k and r.used_slot is null), 0),
    coalesce((select array_agg(r.id) from public.referral_rewards r where r.sponsor_key = v.k and r.used_slot is null), '{}')
  from v cross join (select * from public.compta_settings where id = 1) st
$function$
;

CREATE OR REPLACE FUNCTION public.check_referral(p_code text, p_email text, p_contact text, p_name text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare st record; rc record;
begin
  select * into st from public.compta_settings where id = 1;
  if st is null or not st.referral_on then return json_build_object('ok', false, 'reason', 'off'); end if;
  select * into rc from public.referral_codes where code = upper(trim(coalesce(p_code, '')));
  if rc is null then return json_build_object('ok', false, 'reason', 'unknown'); end if;
  return json_build_object('ok', true, 'sponsor', split_part(trim(rc.client_name), ' ', 1), 'amount', st.referral_new, 'code', rc.code);
end $function$
;

CREATE OR REPLACE FUNCTION public.check_referral_full(p_code text, p_email text, p_contact text, p_name text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  st record; rc record;
  k text := public.client_key(p_email, p_contact, p_name);
  ph text := public.norm_phone(p_contact);
begin
  select * into st from public.compta_settings where id = 1;
  if st is null or not st.referral_on then return json_build_object('ok', false, 'reason', 'off'); end if;
  select * into rc from public.referral_codes where code = upper(trim(coalesce(p_code, '')));
  if rc is null then return json_build_object('ok', false, 'reason', 'unknown'); end if;
  if (k is not null and k = rc.client_key) or (ph is not null and ph = rc.client_phone) then
    return json_build_object('ok', false, 'reason', 'self'); end if;
  if (k is not null and public.paid_visits_of(k) > 0) or public.paid_visits_phone(ph) > 0 then
    return json_build_object('ok', false, 'reason', 'not_new'); end if;
  return json_build_object('ok', true, 'sponsor', rc.client_name, 'amount', st.referral_new, 'code', rc.code);
end $function$
;

CREATE OR REPLACE FUNCTION public.client_key(p_email text, p_contact text, p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    nullif(lower(trim(p_email)), ''),
    case when p_contact like '%@%' then nullif(lower(trim(p_contact)), '')
         else nullif(regexp_replace(coalesce(p_contact, ''), '\D', '', 'g'), '') end,
    nullif(lower(trim(p_name)), ''))
$function$
;

CREATE OR REPLACE FUNCTION public.clients_overview()
 RETURNS TABLE(client_key text, name text, email text, phone text, real_visits integer, extra integer, visits integer, first_visit date, last_visit date, last_service text, next_rdv date)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with v as (
    select public.client_key(s.client_email, s.client_contact, s.client_name) k, s.*,
           exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette') paid
    from public.slots s
    where s.status = 'booked'
       or exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette')
  ), g as (
    select k, (count(*) filter (where paid))::int n,
           min(day) filter (where paid) f, max(day) filter (where paid) l,
           min(day) filter (where not paid and day >= (now() at time zone 'Europe/Paris')::date) nx,
           max(day) a
    from v where k is not null group by k
  )
  select g.k,
    (select v.client_name from v where v.k = g.k order by v.day desc, v.hour desc limit 1),
    (select v.client_email from v where v.k = g.k and coalesce(v.client_email,'') <> '' order by v.day desc limit 1),
    (select public.norm_phone(v.client_contact) from v where v.k = g.k and public.norm_phone(v.client_contact) is not null order by v.day desc limit 1),
    g.n, coalesce(e.extra, 0), greatest(0, g.n + coalesce(e.extra, 0)), g.f, g.l,
    (select v.service from v where v.k = g.k order by v.day desc, v.hour desc limit 1),
    g.nx
  from g left join public.loyalty_extra e on e.client_key = g.k
  order by coalesce(g.l, g.a) desc, g.a desc
$function$
;

-- En-têtes des appels vers les fonctions Edge. La clé « apikey » est la clé
-- publiable (publique par nature) ; le secret webhook est lu dans le Vault.
CREATE OR REPLACE FUNCTION public.edge_headers()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'Content-Type', 'application/json',
    'apikey', 'sb_publishable_hIj5kxGy5wI_Nv1jGxRYMw_RTqo9IBV',
    'x-webhook-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'webhook_secret'))
$function$
;

CREATE OR REPLACE FUNCTION public.edge_hook()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform net.http_post(
    url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/' || tg_argv[0],
    body := jsonb_build_object('type', tg_op, 'table', tg_table_name, 'schema', tg_table_schema,
                               'record', case when tg_op = 'DELETE' then null else to_jsonb(new) end,
                               'old_record', case when tg_op = 'INSERT' then null else to_jsonb(old) end),
    headers := public.edge_headers(),
    timeout_milliseconds := 10000);
  return coalesce(new, old);
end $function$
;

CREATE OR REPLACE FUNCTION public.ensure_referral_code(p_slot uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s record; k text; c text; base text; i int := 0;
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  select * into s from public.slots where id = p_slot;
  if s is null then return null; end if;
  k := public.client_key(s.client_email, s.client_contact, s.client_name);
  if k is null then return null; end if;
  select code into c from public.referral_codes where client_key = k;
  if c is not null then
    update public.referral_codes set client_phone = coalesce(public.norm_phone(s.client_contact), client_phone) where code = c;
    return c;
  end if;
  base := upper(left(regexp_replace(translate(split_part(trim(coalesce(s.client_name, '')), ' ', 1),
    'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝ', 'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY'), '[^A-Za-z]', '', 'g'), 8));
  if base = '' then base := 'AMIE'; end if;
  loop
    c := base || '-' || (select string_agg(substr(alphabet, 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 3));
    begin
      insert into public.referral_codes (code, client_key, client_name, client_email, client_phone)
      values (c, k, split_part(trim(s.client_name), ' ', 1), s.client_email, public.norm_phone(s.client_contact));
      return c;
    exception when unique_violation then
      select code into c from public.referral_codes where client_key = k;
      if c is not null then return c; end if;
      i := i + 1; if i > 20 then return null; end if;
    end;
  end loop;
end $function$
;

CREATE OR REPLACE FUNCTION public.extra_minutes(p_nail_art boolean, p_patch boolean, p_french boolean)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select (case when coalesce(p_nail_art,false) then 15 else 0 end)
       + (case when coalesce(p_patch,false)    then 10 else 0 end)
       + (case when coalesce(p_french,false)   then 10 else 0 end)
$function$
;

CREATE OR REPLACE FUNCTION public.free_starts(p_service text, p_nail_art boolean DEFAULT false, p_patch boolean DEFAULT false, p_french boolean DEFAULT false)
 RETURNS TABLE(day date, hour time without time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  dur int := public.service_minutes(p_service);
  now_paris timestamp := now() at time zone 'Europe/Paris';
begin
  if dur is null then return; end if;
  dur := dur + public.extra_minutes(p_nail_art, p_patch, p_french);
  return query
  with o as (
    select x.day, x.start_time s, x.end_time e,
           max(x.end_time) over (partition by x.day order by x.start_time, x.end_time
                                 rows between unbounded preceding and 1 preceding) prev_end
      from public.openings x
     where x.day >= current_date and x.day <= current_date + 120
  ), g as (
    select o.*, sum(case when o.prev_end is null or o.s > o.prev_end then 1 else 0 end)
                  over (partition by o.day order by o.s, o.e) grp
      from o
  ), m as (
    select g.day, min(g.s) s, max(g.e) e from g group by g.day, g.grp
  ), c as (
    -- Heures proposées toutes les 30 minutes, calées sur les heures et demi-heures.
    select m.day, (m.day + time '00:00') + make_interval(mins => 30 * n) st, (m.day + m.s) os, (m.day + m.e) oe
      from m, generate_series((extract(epoch from m.s) / 1800)::int, (extract(epoch from m.e) / 1800)::int) n
  )
  select c.day, c.st::time
    from c
   where c.st >= c.os
     and c.st + make_interval(mins => dur) <= c.oe
     and c.st >= now_paris + interval '1 hour'
     and not exists (
       select 1 from public.slots b
        where b.status in ('pending','booked') and b.day = c.day
          and c.st < (b.day + b.hour) + make_interval(mins => coalesce(b.duration, 90) + 15)
          and (b.day + b.hour) < c.st + make_interval(mins => dur + 15))
   order by 1, 2;
end $function$
;

CREATE OR REPLACE FUNCTION public.gcal_config()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select json_build_object(
    'url', (select decrypted_secret from vault.decrypted_secrets where name = 'gcal_url' limit 1),
    'secret', (select decrypted_secret from vault.decrypted_secrets where name = 'gcal_secret' limit 1))
$function$
;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.admin_users where user_id = (select auth.uid()))
$function$
;

CREATE OR REPLACE FUNCTION public.loyalty_before(p_ids uuid[])
 RETURNS TABLE(slot_id uuid, visits integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select t.id, (
    select count(*)::int from public.slots s
    where public.client_key(s.client_email, s.client_contact, s.client_name)
          = public.client_key(t.client_email, t.client_contact, t.client_name)
      and (s.day, s.hour) < (t.day, t.hour)
      and exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette'))
    + coalesce((select e.extra from public.loyalty_extra e
                where e.client_key = public.client_key(t.client_email, t.client_contact, t.client_name)), 0)
  from public.slots t where t.id = any(p_ids)
$function$
;

CREATE OR REPLACE FUNCTION public.norm_phone(p text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if d like '0033%' then d := '0' || substr(d, 5);
  elsif d like '33%' and length(d) = 11 then d := '0' || substr(d, 3); end if;
  if length(d) < 9 then return null; end if;
  return d;
end $function$
;

CREATE OR REPLACE FUNCTION public.paid_visits_of(p_key text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select count(*)::int from public.slots s
  where public.client_key(s.client_email, s.client_contact, s.client_name) = p_key
    and exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette')
$function$
;

CREATE OR REPLACE FUNCTION public.paid_visits_phone(p_phone text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case when p_phone is null then 0 else (
    select count(*)::int from public.slots s
    where public.norm_phone(s.client_contact) = p_phone
      and exists (select 1 from public.ledger l where l.slot_id = s.id and l.kind = 'recette')) end
$function$
;

CREATE OR REPLACE FUNCTION public.protect_receipt()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if old.receipt_no is not null then
    raise exception 'Un reçu (%) a été remis pour cette recette : elle ne peut pas être supprimée. Modifiez-la, ou enregistrez un remboursement en dépense.', old.receipt_no;
  end if;
  return old;
end $function$
;

CREATE OR REPLACE FUNCTION public.protect_urssaf_envelope()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.purge_old_data()
 RETURNS TABLE(bucket text, path text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare lim date := ((now() at time zone 'Europe/Paris') - interval '12 months')::date;
begin
  create temp table if not exists pg_temp.purge_active(k text primary key) on commit drop;
  truncate pg_temp.purge_active;
  insert into pg_temp.purge_active
    select distinct public.client_key(s.client_email, s.client_contact, s.client_name)
      from public.slots s
     where s.day >= lim and public.client_key(s.client_email, s.client_contact, s.client_name) is not null;

  return query
  with aged as (
    select s.id, s.photo from public.slots s
     where s.day < lim
       and (s.client_name is not null or s.client_contact is not null or s.client_email is not null
            or s.message is not null or s.photo is not null)
       and not exists (select 1 from pg_temp.purge_active a
                        where a.k = public.client_key(s.client_email, s.client_contact, s.client_name))
  ), upd as (
    update public.slots s set client_name = null, client_contact = null, client_email = null, message = null, photo = null
      from aged where s.id = aged.id
    returning aged.photo
  )
  select 'inspirations'::text, upd.photo from upd where upd.photo is not null;

  return query
  with del as (
    delete from public.client_notes n
     where n.note_date < lim and not exists (select 1 from pg_temp.purge_active a where a.k = n.client_key)
    returning n.photos
  )
  select 'suivi'::text, unnest(del.photos) from del;

  delete from public.loyalty_extra e
   where e.updated_at < lim and not exists (select 1 from pg_temp.purge_active a where a.k = e.client_key);
  delete from public.referral_codes r
   where r.created_at < lim and not exists (select 1 from pg_temp.purge_active a where a.k = r.client_key)
     and not exists (select 1 from public.referral_rewards w where w.code = r.code);
end $function$
;

CREATE OR REPLACE FUNCTION public.rappel_15min()
 RETURNS TABLE(title text, body text, tag text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s record; ci record;
  base numeric; v numeric; visit int; promo boolean; ref_on boolean; rew_on boolean;
  svc text; b text; ph text;
begin
  for s in
    select * from public.slots
    where status = 'booked' and owner_reminded_at is null
      and ((day + hour) at time zone 'Europe/Paris') > now()
      and ((day + hour) at time zone 'Europe/Paris') <= now() + interval '16 minutes'
  loop
    update public.slots set owner_reminded_at = now() where id = s.id;
    select * into ci from public.cash_info(array[s.id]) limit 1;
    base := coalesce((select sum(replace(m[1], ',', '.')::numeric)
                      from regexp_matches(coalesce(s.service, ''), '\((\d+(?:[.,]\d+)?)\s*€\)', 'g') m), 0);
    visit := coalesce(ci.visits, 0) + 1;
    promo := visit % 6 = 0 and base > 0;
    ref_on := coalesce(ci.referral_ok, false) and visit = 1 and base > 0;
    rew_on := coalesce(ci.reward_total, 0) > 0 and base > 0;
    v := case when promo then round(base * 85) / 100 else base end
         - case when ref_on then coalesce(ci.referral_amount, 0) else 0 end
         - case when rew_on then ci.reward_total else 0 end;
    v := greatest(0, round(v, 2));
    svc := trim(regexp_replace(coalesce(s.service, 'Rendez-vous'), '\s*\(\d+(?:[.,]\d+)?\s*€\)', '', 'g'));
    b := '💅 ' || svc;
    b := b || E'\n⭐ Fidélité : ' || case when promo then visit || 'e passage → −15 % aujourd''hui'
           else (case when visit % 6 = 1 then '1er' else (visit % 6)::text || 'e' end) || ' passage sur 6' end;
    if ref_on then b := b || E'\n🤝 Parrainée par ' || coalesce(ci.sponsor_name, 'une cliente') || ' : −' || to_char(ci.referral_amount, 'FM999990.##') || ' €'; end if;
    if rew_on then b := b || E'\n🎁 Récompense de marraine : −' || to_char(ci.reward_total, 'FM999990.##') || ' €'; end if;
    if base > 0 then
      b := b || E'\n💶 À payer : ' || replace(to_char(v, 'FM999990.00'), '.', ',') || ' €'
           || case when v <> base then ' (au lieu de ' || replace(to_char(base, 'FM999990.00'), '.', ',') || ' €)' else '' end;
    end if;
    ph := public.norm_phone(s.client_contact);
    if ph is not null then b := b || E'\n📞 ' || regexp_replace(ph, '(\d{2})(?=\d)', '\1 ', 'g'); end if;
    title := coalesce(s.client_name, 'Cliente') || ' dans 15 min (' || to_char(s.hour, 'HH24"h"MI') || ')';
    body := b; tag := 'rappel-' || s.id;
    return next;
  end loop;
end $function$
;

CREATE OR REPLACE FUNCTION public.receipt_number(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.referral_on_ledger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s record; rc record; k text; ph text; amt numeric;
begin
  if tg_op = 'DELETE' then
    if old.slot_id is not null and old.kind = 'recette' then
      delete from public.referral_rewards where referee_slot = old.slot_id and used_slot is null;
      update public.referral_rewards set used_slot = null, used_at = null where used_slot = old.slot_id;
    end if;
    return old;
  end if;
  if new.slot_id is null or new.kind <> 'recette' then return new; end if;
  select * into s from public.slots where id = new.slot_id;
  if s is null or s.referral_code is null then return new; end if;
  select * into rc from public.referral_codes where code = s.referral_code;
  if rc is null then return new; end if;
  k := public.client_key(s.client_email, s.client_contact, s.client_name);
  ph := public.norm_phone(s.client_contact);
  if k = rc.client_key or (ph is not null and ph = rc.client_phone)
     or public.paid_visits_of(k) > 1 or public.paid_visits_phone(ph) > 1 then return new; end if;
  select referral_sponsor into amt from public.compta_settings where id = 1;
  insert into public.referral_rewards (code, sponsor_key, sponsor_name, referee_slot, referee_name, amount)
  values (rc.code, rc.client_key, rc.client_name, s.id, s.client_name, coalesce(amt, 5))
  on conflict (referee_slot) do nothing;
  return new;
end $function$
;

-- Fonction de l'event trigger « ensure_rls » (active la RLS sur toute nouvelle table de public).
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.service_minutes(p_service text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when p_service like 'Vernis semi-permanent renforcé%'          then 75
    when p_service like 'Vernis semi-permanent%'                   then 45
    when p_service like 'Dépose + repose vernis semi-permanent%'   then 60
    when p_service like 'Dépose + repose vernis renforcé%'         then 90
    when p_service like 'Gel%'                                     then 120
    when p_service like 'Rallongement%'                            then 135
    when p_service like 'Dépose complète%'                         then 30
  end
$function$
;

CREATE OR REPLACE FUNCTION public.set_loyalty_extra(p_slot uuid, p_extra integer)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into public.loyalty_extra (client_key, extra, updated_at)
  select public.client_key(s.client_email, s.client_contact, s.client_name), greatest(0, least(500, p_extra)), now()
  from public.slots s where s.id = p_slot and public.client_key(s.client_email, s.client_contact, s.client_name) is not null
  on conflict (client_key) do update set extra = excluded.extra, updated_at = now()
$function$
;

CREATE OR REPLACE FUNCTION public.turnstile_secret()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select decrypted_secret from vault.decrypted_secrets where name = 'turnstile_secret' limit 1
$function$
;

CREATE OR REPLACE FUNCTION public.update_client(p_key text, p_name text, p_phone text, p_email text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n text := nullif(trim(p_name), '');
  ph text := nullif(trim(p_phone), '');
  em text := nullif(lower(trim(p_email)), '');
  nk text; ids uuid[];
begin
  if not public.is_admin() then raise exception 'reserve a la gerante'; end if;
  if n is null or length(n) > 80 then raise exception 'nom invalide'; end if;
  if ph is not null and length(ph) > 120 then raise exception 'telephone invalide'; end if;
  if em is not null and (length(em) > 120 or em !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then raise exception 'e-mail invalide'; end if;
  nk := public.client_key(em, ph, n);
  select array_agg(s.id) into ids from public.slots s
   where public.client_key(s.client_email, s.client_contact, s.client_name) = p_key;
  if ids is null then raise exception 'cliente introuvable'; end if;
  update public.slots set client_name = n, client_contact = ph, client_email = em where id = any(ids);
  update public.ledger set client = n where slot_id = any(ids);
  if nk is distinct from p_key then
    update public.client_notes set client_key = nk where client_key = p_key;
    insert into public.loyalty_extra (client_key, extra, updated_at)
      select nk, e.extra, now() from public.loyalty_extra e where e.client_key = p_key
    on conflict (client_key) do update
      set extra = least(500, greatest(-500, public.loyalty_extra.extra + excluded.extra)), updated_at = now();
    delete from public.loyalty_extra where client_key = p_key;
  end if;
  return nk;
end $function$
;

CREATE OR REPLACE FUNCTION public.vapid_private()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select decrypted_secret from vault.decrypted_secrets where name = 'vapid_private' limit 1
$function$
;

-- Event trigger : RLS automatique sur les nouvelles tables
-- (déjà présent dans le projet en ligne ; à recréer si besoin)
-- create event trigger ensure_rls on ddl_command_end
--   when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
--   execute function public.rls_auto_enable();


-- ---------------------------------------------------------------------
-- 6. Droits d'exécution des fonctions (identiques à la base en ligne)
-- ---------------------------------------------------------------------
-- Remarque : quelques fonctions utilitaires gardent le droit par défaut
-- « execute to public » (comme en ligne) ; elles ne lisent aucune donnée.
revoke all on function public.adjust_loyalty(p_key text, p_delta integer) from public, anon, authenticated;
grant execute on function public.adjust_loyalty(p_key text, p_delta integer) to authenticated;

revoke all on function public.book_slot(p_day date, p_hour time without time zone, p_service text, p_nail_art boolean, p_name text, p_contact text, p_email text, p_message text, p_patch boolean, p_french boolean, p_photo text, p_referral text) from public, anon, authenticated;
grant execute on function public.book_slot(p_day date, p_hour time without time zone, p_service text, p_nail_art boolean, p_name text, p_contact text, p_email text, p_message text, p_patch boolean, p_french boolean, p_photo text, p_referral text) to service_role;

revoke all on function public.cash_info(p_ids uuid[]) from public, anon, authenticated;
grant execute on function public.cash_info(p_ids uuid[]) to authenticated, service_role;

revoke all on function public.check_referral(p_code text, p_email text, p_contact text, p_name text) from public, anon, authenticated;
grant execute on function public.check_referral(p_code text, p_email text, p_contact text, p_name text) to anon, authenticated, service_role;

revoke all on function public.check_referral_full(p_code text, p_email text, p_contact text, p_name text) from public, anon, authenticated;
grant execute on function public.check_referral_full(p_code text, p_email text, p_contact text, p_name text) to service_role;

revoke all on function public.client_key(p_email text, p_contact text, p_name text) from public, anon, authenticated;
grant execute on function public.client_key(p_email text, p_contact text, p_name text) to public;

revoke all on function public.clients_overview() from public, anon, authenticated;
grant execute on function public.clients_overview() to authenticated;

revoke all on function public.edge_headers() from public, anon, authenticated;
-- (aucun rôle client : réservé au propriétaire)

revoke all on function public.edge_hook() from public, anon, authenticated;
-- (aucun rôle client : fonction de trigger)

revoke all on function public.ensure_referral_code(p_slot uuid) from public, anon, authenticated;
grant execute on function public.ensure_referral_code(p_slot uuid) to service_role;

revoke all on function public.extra_minutes(p_nail_art boolean, p_patch boolean, p_french boolean) from public, anon, authenticated;
grant execute on function public.extra_minutes(p_nail_art boolean, p_patch boolean, p_french boolean) to public;

revoke all on function public.free_starts(p_service text, p_nail_art boolean, p_patch boolean, p_french boolean) from public, anon, authenticated;
grant execute on function public.free_starts(p_service text, p_nail_art boolean, p_patch boolean, p_french boolean) to anon, authenticated;

revoke all on function public.gcal_config() from public, anon, authenticated;
grant execute on function public.gcal_config() to service_role;

revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated, service_role;

revoke all on function public.loyalty_before(p_ids uuid[]) from public, anon, authenticated;
grant execute on function public.loyalty_before(p_ids uuid[]) to authenticated, service_role;

revoke all on function public.norm_phone(p text) from public, anon, authenticated;
grant execute on function public.norm_phone(p text) to public;

revoke all on function public.paid_visits_of(p_key text) from public, anon, authenticated;
grant execute on function public.paid_visits_of(p_key text) to authenticated, service_role;

revoke all on function public.paid_visits_phone(p_phone text) from public, anon, authenticated;
grant execute on function public.paid_visits_phone(p_phone text) to authenticated, service_role;

revoke all on function public.protect_receipt() from public, anon, authenticated;
grant execute on function public.protect_receipt() to public;

revoke all on function public.protect_urssaf_envelope() from public, anon, authenticated;
grant execute on function public.protect_urssaf_envelope() to public;

revoke all on function public.purge_old_data() from public, anon, authenticated;
grant execute on function public.purge_old_data() to service_role;

revoke all on function public.rappel_15min() from public, anon, authenticated;
-- (aucun rôle client : appelée par la tâche cron « rappel-15-min »)

revoke all on function public.receipt_number(p_id uuid) from public, anon, authenticated;
grant execute on function public.receipt_number(p_id uuid) to authenticated;

revoke all on function public.referral_on_ledger() from public, anon, authenticated;
-- (aucun rôle client : fonction de trigger)

revoke all on function public.rls_auto_enable() from public, anon, authenticated;
-- (aucun rôle client : fonction d'event trigger)

revoke all on function public.service_minutes(p_service text) from public, anon, authenticated;
grant execute on function public.service_minutes(p_service text) to public;

revoke all on function public.set_loyalty_extra(p_slot uuid, p_extra integer) from public, anon, authenticated;
grant execute on function public.set_loyalty_extra(p_slot uuid, p_extra integer) to authenticated;

revoke all on function public.turnstile_secret() from public, anon, authenticated;
grant execute on function public.turnstile_secret() to service_role;

revoke all on function public.update_client(p_key text, p_name text, p_phone text, p_email text) from public, anon, authenticated;
grant execute on function public.update_client(p_key text, p_name text, p_phone text, p_email text) to authenticated;

revoke all on function public.vapid_private() from public, anon, authenticated;
grant execute on function public.vapid_private() to service_role;


-- ---------------------------------------------------------------------
-- 7. Triggers
-- ---------------------------------------------------------------------
CREATE TRIGGER envelopes_protect BEFORE INSERT OR DELETE OR UPDATE ON public.envelopes FOR EACH ROW EXECUTE FUNCTION public.protect_urssaf_envelope();
CREATE TRIGGER ledger_protect_receipt BEFORE DELETE ON public.ledger FOR EACH ROW EXECUTE FUNCTION public.protect_receipt();
CREATE TRIGGER ledger_referral AFTER INSERT OR DELETE ON public.ledger FOR EACH ROW EXECUTE FUNCTION public.referral_on_ledger();
CREATE TRIGGER notify_payment AFTER INSERT ON public.ledger FOR EACH ROW WHEN (((new.slot_id IS NOT NULL) AND (new.kind = 'recette'::text))) EXECUTE FUNCTION public.edge_hook('notify-booking');
CREATE TRIGGER notify_booking AFTER UPDATE ON public.slots FOR EACH ROW EXECUTE FUNCTION public.edge_hook('notify-booking');
CREATE TRIGGER push_demande AFTER UPDATE ON public.slots FOR EACH ROW WHEN (((old.status = 'free'::text) AND (new.status = 'pending'::text))) EXECUTE FUNCTION public.edge_hook('push-notify');


-- ---------------------------------------------------------------------
-- 8. Politiques RLS (schéma public et storage.objects)
-- ---------------------------------------------------------------------
create policy "admin lit la liste" on public.admin_users as permissive for select to authenticated
  using (( SELECT public.is_admin() AS is_admin));
create policy "gerante gere le suivi" on public.client_notes as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "admin gere les reglages" on public.compta_settings as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "admin gere les declarations" on public.declarations as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "admin gere les desinscriptions" on public.email_optout as permissive for delete to authenticated
  using (( SELECT public.is_admin() AS is_admin));
create policy "admin voit les desinscriptions" on public.email_optout as permissive for select to authenticated
  using (( SELECT public.is_admin() AS is_admin));
create policy "admin gere les sous-comptes" on public.envelopes as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "gerante lit le journal" on public.job_log as permissive for select to authenticated
  using (( SELECT public.is_admin() AS is_admin));
create policy "admin gere la compta" on public.ledger as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "gerante gere les passages" on public.loyalty_extra as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "gerante lit ses notifications" on public.notifications as permissive for select to authenticated
  using (( SELECT public.is_admin() AS is_admin));
create policy "gerante marque ses notifications" on public.notifications as permissive for update to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "gerante supprime ses notifications" on public.notifications as permissive for delete to authenticated
  using (( SELECT public.is_admin() AS is_admin));
create policy "admin gere les plages" on public.openings as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "admin gere ses appareils" on public.push_subscriptions as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "admin lit les codes" on public.referral_codes as permissive for select to authenticated
  using (( SELECT public.is_admin() AS is_admin));
create policy "admin gere les recompenses" on public.referral_rewards as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));
create policy "admin gere tout" on public.slots as permissive for all to authenticated
  using (( SELECT public.is_admin() AS is_admin))
  with check (( SELECT public.is_admin() AS is_admin));

-- Stockage (storage.objects)
create policy "cliente depose une inspiration" on storage.objects as permissive for insert to anon, authenticated
  with check (((bucket_id = 'inspirations'::text) AND (name ~ '^inspi/[0-9a-f-]{36}\.jpg$'::text)));
create policy "gerante ajoute au suivi" on storage.objects as permissive for insert to authenticated
  with check (((bucket_id = 'suivi'::text) AND ( SELECT public.is_admin() AS is_admin)));
create policy "gerante gere les factures" on storage.objects as permissive for all to authenticated
  using (((bucket_id = 'factures'::text) AND ( SELECT public.is_admin() AS is_admin)))
  with check (((bucket_id = 'factures'::text) AND ( SELECT public.is_admin() AS is_admin)));
create policy "gerante lit le suivi" on storage.objects as permissive for select to authenticated
  using (((bucket_id = 'suivi'::text) AND ( SELECT public.is_admin() AS is_admin)));
create policy "gerante lit les releves" on storage.objects as permissive for select to authenticated
  using (((bucket_id = 'releves'::text) AND ( SELECT public.is_admin() AS is_admin)));
create policy "gerante supprime du suivi" on storage.objects as permissive for delete to authenticated
  using (((bucket_id = 'suivi'::text) AND ( SELECT public.is_admin() AS is_admin)));
create policy "gerante supprime les inspirations" on storage.objects as permissive for delete to authenticated
  using (((bucket_id = 'inspirations'::text) AND ( SELECT public.is_admin() AS is_admin)));
create policy "gerante voit les inspirations" on storage.objects as permissive for select to authenticated
  using (((bucket_id = 'inspirations'::text) AND ( SELECT public.is_admin() AS is_admin)));


-- ---------------------------------------------------------------------
-- 9. Buckets de stockage (tous privés)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('factures', 'factures', false, 15728640, '{image/jpeg,image/png,image/webp,application/pdf}'::text[]) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('inspirations', 'inspirations', false, 5242880, '{image/jpeg}'::text[]) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('releves', 'releves', false, 10485760, '{application/pdf}'::text[]) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('suivi', 'suivi', false, 10485760, '{image/jpeg,image/png,image/webp}'::text[]) on conflict (id) do nothing;


-- ---------------------------------------------------------------------
-- 10. Tâches planifiées (pg_cron, heures UTC)
-- ---------------------------------------------------------------------
select cron.schedule('taches-du-matin', '0 7 * * *', $$
  select net.http_post(url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/notify-booking',
    headers := public.edge_headers(), body := '{"job":"daily"}'::jsonb, timeout_milliseconds := 60000)
$$);

select cron.schedule('releve-mensuel', '10 7 1 * *', $$
  select net.http_post(url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/monthly-export',
    headers := public.edge_headers(), body := '{}'::jsonb, timeout_milliseconds := 120000)
$$);

select cron.schedule('rappel-15-min', '* * * * *', $$
  select net.http_post(url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/push-notify',
    headers := public.edge_headers(),
    body := jsonb_build_object('push', jsonb_build_object('title', r.title, 'body', r.body, 'tag', r.tag)),
    timeout_milliseconds := 30000)
  from public.rappel_15min() r
$$);

select cron.schedule('notifications-7-jours', '17 3 * * *', $$delete from public.notifications where created_at < now() - interval '7 days'$$);


-- ---------------------------------------------------------------------
-- 11. Vault (secrets) — valeurs NON incluses, voir LISEZMOI.md
-- ---------------------------------------------------------------------
-- Secrets qui doivent exister dans le Vault :
--   gcal_secret, gcal_url, turnstile_secret, vapid_private, webhook_secret
-- Exemple de création :
--   select vault.create_secret('VALEUR', 'nom');
