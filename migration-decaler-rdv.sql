-- Décaler un rendez-vous validé (bouton « Décaler » de l'espace perso) :
-- quand le jour ou l'heure d'un rendez-vous validé change, la fonction decaler-rdv
-- met à jour Google Agenda et envoie l'e-mail « Votre rendez-vous a été décalé » à la cliente.
drop trigger if exists decaler_rdv on public.slots;
create trigger decaler_rdv after update on public.slots for each row
  when (old.status = 'booked' and new.status = 'booked'
        and (old.day is distinct from new.day or old.hour is distinct from new.hour))
  execute function edge_hook('decaler-rdv');
