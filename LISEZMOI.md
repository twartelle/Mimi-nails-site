# Site Chez Mimi nails : mise en ligne

## Fichiers
- `site/` : **le seul dossier publié** (avec `sitemap.xml` et `robots.txt` pour Google) (Cloudflare Pages). `index.html` (site des clientes), `espace-2ny389nhapcgkal4t79r.html` (Espace personnel de la gérante), `mentions-legales.html`, `annuler.html`, `desinscription.html`, `sms.html`, `404.html`, `_headers` (en-têtes de sécurité), images et polices. Modifiez toujours les pages **dans `site/`**.
- `migration-decaler-rdv.sql`, `migration-story-hebdo.sql`, `migration-cle-cliente-salon.sql` : ajouts du 9 décembre 2026 (déjà appliqués). Copie de travail sur le Bureau : `Site Chez Mimi Nails/`, gardée identique à ce dépôt.
- `schema-reference.sql` : la base de données complète telle qu'elle est en ligne (tables, fonctions, règles d'accès, déclencheurs, tâches planifiées). `migration-audit-corrections.sql` : corrections de l'audit de décembre 2026 (déjà appliquées). Les anciens fichiers `migration-*.sql` sont dans `archives-migrations/`, pour mémoire seulement : ne les rejouez pas.
- Fonctions Supabase (Edge Functions) : voir le tableau au point 6.
- `AUDIT.md` : rapport d'audit et état des corrections.

Coût : gratuit pour un petit salon (Supabase + Cloudflare Pages). Les projets Supabase gratuits peuvent être mis en pause après une longue inactivité.

## 1. Base de données
Pour reconstruire la base sur un nouveau projet Supabase : menu **SQL Editor**, collez `schema-reference.sql`, **Run**. Créez ensuite les secrets du coffre-fort (Vault) listés à la fin du fichier.

## 2. Accès à l'Espace personnel (et blocage des autres)
1. **Authentication > Users > Add user** : e-mail et mot de passe de la gérante, puis ajoutez son identifiant dans la table `admin_users`. Seuls les comptes de cette table voient les données.
2. **Authentication > Sign In / Providers** : désactivez **Allow new users to sign up**.
3. Recommandé : **Authentication > Settings** : activez la protection contre les mots de passe divulgués, et la double authentification (MFA).

## 3. Relier les pages
Dans `site/index.html` ET `site/espace-2ny389nhapcgkal4t79r.html` : `SUPABASE_URL` et `SUPABASE_ANON_KEY` (clé « publishable », faite pour être publique : la sécurité vient des règles d'accès de la base).

## 4. Mettre en ligne
Cloudflare Pages (projet « chezmiminails », https://chezmiminails.com). Mise à jour à la main : tableau de bord Cloudflare › Workers & Pages › chezmiminails › Créer un déploiement, puis glissez le dossier `site/`.

## 5. Tester
1. Connectez-vous sur `/espace-2ny389nhapcgkal4t79r.html`, ajoutez une plage libre (ou photographiez le planning, point 7).
2. Sur le site, demandez un rendez-vous : il apparaît dans « Demandes » de l'Espace personnel, avec une notification.
3. Validez-le : la cliente reçoit la confirmation, le rendez-vous s'ajoute à Google Agenda.

## 6. Fonctions Supabase (Edge Functions)
Toutes ont **Verify JWT** désactivé : chacune vérifie elle-même qui l'appelle.

| Nom en ligne | Fichier | Rôle |
|---|---|---|
| `book` | `book.ts` | Demande de rendez-vous du site : anti-robot Turnstile, photo d'inspiration, puis `book_slot` |
| `notify-booking` | `notify-booking.ts` | E-mails (demande, confirmation, refus, annulation, remerciement), tâches du matin |
| `push-notify` | `push-notify.ts` | Notifications sur le téléphone de la gérante |
| `cancel-booking` | `cancel-booking.ts` | Annulation par la cliente (lien signé, jusqu'à 24 h avant) |
| `unsubscribe` | `unsubscribe.ts` | Désinscription des e-mails de remerciement |
| `monthly-export` | `monthly-export/` | Relevé mensuel PDF |
| `read-invoice` | `read-invoice.ts` | Lecture des factures par l'API Claude |
| `swift-task` | `read-planning.ts` | Lecture de la photo du planning (nom technique donné par Supabase) |
| `rapid-responder` | `calendar-feed.ts` | Agenda .ics à s'abonner (nom technique donné par Supabase) |
| `decaler-rdv` | `decaler-rdv/` | Rendez-vous décalé par la gérante : met à jour Google Agenda et envoie l'e-mail « Votre rendez-vous a été décalé » |
| `story-hebdo` | `story-hebdo/` | Story Instagram « Créneaux libres » de la semaine suivante, envoyée à la gérante par e-mail et notification |

Secrets des fonctions (Edge Functions > Secrets) : `WEBHOOK_SECRET`, `BREVO_SMTP_KEY` (ou `GMAIL_USER` + `GMAIL_APP_PASSWORD`), `OWNER_EMAIL`, `ANTHROPIC_API_KEY`, `FEED_TOKEN`.
Coffre-fort (Vault) : `webhook_secret` (**même valeur** que `WEBHOOK_SECRET`), `turnstile_secret`, `vapid_private`, `gcal_url`, `gcal_secret`. Si vous changez `WEBHOOK_SECRET`, changez aussi `webhook_secret` dans le Vault (les liens d'annulation et de désinscription déjà envoyés ne marcheront plus).

Les déclencheurs de la base (nouvelle demande, changement de statut, encaissement) appellent les fonctions par `edge_hook()`, qui lit le secret dans le Vault : aucun secret n'est écrit en clair dans la base.

## 7. Lecture du planning par photo
Clé API sur console.anthropic.com, enregistrée dans le secret `ANTHROPIC_API_KEY`. Dans l'Espace personnel : choisissez la semaine, photographiez le planning ; le site propose les **plages libres** (journée de 8h30 à 19h par défaut, marge autour du travail : modifiable dans les réglages). Les clientes choisissent ensuite une heure dans ces plages, toutes les 30 minutes, selon la durée de la prestation.

## 8. Google Agenda
Script `google-agenda.gs` (script.google.com, compte du salon), déployé en « Application Web ». Son adresse et son secret sont dans le Vault (`gcal_url`, `gcal_secret`). Chaque rendez-vous validé crée l'événement ; une annulation le supprime.

## 9. Automatismes
- **Tâches du matin** (pg_cron, 7 h UTC) via `notify-booking` : rappel la veille du rendez-vous, rappel URSSAF dans les 7 jours avant l'échéance (rattrapé si une journée est manquée), sauvegarde de la compta en CSV le 1er du mois, **nettoyage** (voir ci-dessous).
- **Rappel 15 min avant** chaque rendez-vous (notification avec le montant à encaisser).
- **Story du dimanche** (pg_cron `story-hebdo`, dimanche 18 h à Paris) : image « Créneaux libres » 1080 × 1920 envoyée à la gérante. Images dans le stockage public `stories`, effacées après 8 semaines. Envoi immédiat : appeler la fonction avec `{"force":true}`.
- **Décaler un rendez-vous** (bouton « Décaler » de l'Agenda) : le déclencheur `decaler_rdv` appelle `decaler-rdv` quand le jour ou l'heure d'un rendez-vous validé change ; l'ancien créneau redevient libre.
- **Fiche cliente** (`client_key`) : les adresses du salon ne servent jamais à reconnaître une cliente ; un rendez-vous saisi avec l'e-mail du salon est reconnu par le téléphone, puis le prénom.
- **Conservation 12 mois** : chaque matin, les coordonnées, messages et photos des clientes sans rendez-vous depuis 12 mois sont effacés (fonction `purge_old_data`). La comptabilité est gardée 10 ans. Les photos d'inspiration sans demande associée sont effacées au bout de 2 jours.
- **Reçus** : PDF numérotés (R2026-0001…). Une recette qui a un reçu ne peut plus être supprimée (pas de trou dans la numérotation) : modifiez-la, ou enregistrez un remboursement.
- **Prix** : la base n'accepte que les libellés officiels des prestations. Si un prix change, modifiez `SERVICES` dans `site/index.html`, `SERVICES` dans l'Espace personnel **et** la liste dans la fonction `book_slot`.

## À savoir
- Les mentions légales doivent encore indiquer un **médiateur de la consommation** (obligatoire pour un professionnel qui vend à des particuliers) : adhérez à un service de médiation et ajoutez ses coordonnées dans `site/mentions-legales.html`. Je ne suis pas juriste : faites relire la page si besoin.
