-- Parrainage : code personnel (e-mail de remerciement), remise pour la filleule à sa 1re visite,
-- récompense pour la marraine à l'encaissement de la filleule. Appliqué sur le projet le 5 décembre 2026.
-- Voir l'historique des migrations Supabase « parrainage » et « parrainage_code_prenom » pour le SQL complet :
--   colonnes compta_settings.referral_on / referral_new / referral_sponsor
--   tables referral_codes, referral_rewards ; colonne slots.referral_code
--   fonctions paid_visits_of, check_referral (publique), ensure_referral_code (service_role),
--             referral_on_ledger (déclencheur ledger_referral), cash_info, book_slot(..., p_referral)

-- Droits nécessaires à la fonction notify-booking (e-mail de remerciement) :
grant select on public.compta_settings, public.referral_codes, public.referral_rewards to service_role;
grant delete on public.referral_rewards to authenticated;

-- 5 déc. 2026 : migration « parrainage_telephone » (historique Supabase) :
--   norm_phone, paid_visits_phone, referral_codes.client_phone ; le code est refusé si le numéro
--   est celui de la marraine ou a déjà un passage encaissé (check_referral, cash_info, referral_on_ledger).
