-- Notification à la gérante 15 min avant chaque rendez-vous confirmé :
-- prestation, carte de fidélité, parrainage et prix à payer (même calcul qu'à l'encaissement).
-- Remplacer VOTRE_SECRET_WEBHOOK et VOTRE_CLE_PUBLIQUE avant d'exécuter (mêmes valeurs que les autres tâches planifiées).
alter table public.slots add column if not exists owner_reminded_at timestamptz;

-- Renvoie les rappels à envoyer maintenant (et les marque comme envoyés).
create or replace function public.rappel_15min()
returns table(title text, body text, tag text)
language plpgsql security definer set search_path = '' as $$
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
    body := rtrim(b, '.'); tag := 'rappel-' || s.id;
    return next;
  end loop;
end $$;
revoke all on function public.rappel_15min() from public, anon, authenticated;

-- Toutes les minutes : envoie les rappels via la fonction push-notify.
select cron.schedule('rappel-15-min', '* * * * *', $$
  select net.http_post(
    url := 'https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/push-notify',
    headers := '{"Content-Type":"application/json","x-webhook-secret":"VOTRE_SECRET_WEBHOOK","apikey":"VOTRE_CLE_PUBLIQUE"}'::jsonb,
    body := jsonb_build_object('push', jsonb_build_object('title', r.title, 'body', r.body, 'tag', r.tag)),
    timeout_milliseconds := 30000)
  from public.rappel_15min() r
$$);
