# Site Chez Mimi nails : mise en ligne

Fichiers : `index.html` (site des clientes), `espace-2ny389nhapcgkal4t79r.html` (Espace personnel), `mentions-legales.html`, `setup.sql` (base de données), `notify-booking.ts` (e-mails), `read-planning.ts` (photo du planning), `calendar-feed.ts` (agenda iPhone).
Coût : gratuit pour un petit salon (Supabase + Cloudflare Pages). Les projets Supabase gratuits peuvent être mis en pause après une longue inactivité.

## 1. Créer la base de données
1. Créez un compte sur supabase.com, puis « New project » (notez le mot de passe de la base).
2. Menu **SQL Editor** : collez tout le contenu de `setup.sql`, cliquez **Run**.

## 2. Créer l'accès à l'Espace personnel (et bloquer les autres)
1. Menu **Authentication > Users > Add user** : son e-mail et un mot de passe.
2. **Authentication > Sign In / Providers** : désactivez **Allow new users to sign up**. Cette étape est importante : sinon n'importe qui pourrait se créer un compte.

## 3. Relier les pages
1. **Project Settings > API** : copiez la **Project URL** et la clé **anon public**.
2. Dans `index.html` ET `espace-2ny389nhapcgkal4t79r.html`, collez-les dans `SUPABASE_URL` et `SUPABASE_ANON_KEY` (en haut du script). Cette clé est faite pour être publique : la sécurité vient des règles de `setup.sql`.

## 4. Mettre en ligne
Le site est hébergé sur Cloudflare Pages (projet « chezmiminails », adresse https://chezmiminails.com, et aussi https://chezmiminails.pages.dev). Pour une mise à jour à la main : tableau de bord Cloudflare › Workers & Pages › chezmiminails › Créer un déploiement, puis glissez le dossier `site/`. L'Espace personnel est à `adresse/espace-2ny389nhapcgkal4t79r.html`.

## 5. Tester
1. Connectez-vous sur `/espace-2ny389nhapcgkal4t79r.html`, ajoutez 2 créneaux.
2. Sur le site, réservez-en un : il disparaît de la liste et apparaît dans « Rendez-vous réservés ».
3. Dans l'Espace personnel, « Annuler et libérer le créneau » le remet en ligne.

## 6. E-mails automatiques (gérante et cliente)
1. Sur le compte Google chezmiminails@gmail.com : activez la validation en 2 étapes, puis créez un **mot de passe d'application** (myaccount.google.com/apppasswords).
2. Supabase > **Edge Functions** > créer une fonction nommée `notify-booking`, collez `notify-booking.ts`, déployez. Dans ses réglages, désactivez **Verify JWT**.
3. Edge Functions > **Secrets** : `GMAIL_USER` = chezmiminails@gmail.com, `GMAIL_APP_PASSWORD` = le mot de passe d'application, `WEBHOOK_SECRET` = une longue phrase au hasard.
4. **Database > Webhooks > Create** : table `slots`, événement **Update**, type Supabase Edge Function, fonction `notify-booking`, ajoutez l'en-tête `x-webhook-secret` avec la même valeur que ci-dessus.
5. Faites une réservation de test avec votre e-mail : vous et la cliente recevez un message (vérifiez les spams).

## 7. Lecture du planning par photo
1. Créez un compte sur console.anthropic.com, ajoutez un peu de crédit et créez une **clé API** (facturation à l'usage : le coût d'une photo par semaine est très faible).
2. Supabase > Edge Functions : créez `read-planning`, collez `read-planning.ts`, déployez (laissez **Verify JWT** activé).
3. Edge Functions > Secrets : ajoutez `ANTHROPIC_API_KEY` = votre clé.
4. Dans l'Espace personnel : choisissez la semaine, touchez l'icône appareil photo, photographiez le planning. Le site propose les créneaux libres (journée de 9h à 20h, marge d'1h autour du travail, créneaux de 1h30, du lundi au samedi : modifiable dans « Réglages des créneaux »). Retirez ceux qui ne conviennent pas, puis « Enregistrer ». On peut toujours ajouter ou supprimer un créneau à la main.

## 8. Rendez-vous dans Google Agenda (et sur l'iPhone)
1. Sur un ordinateur, connecté au compte chezmiminails@gmail.com : ouvrez script.google.com > **Nouveau projet**.
2. Effacez le code, collez `google-agenda.gs` (la version envoyée par Claude contient déjà le secret ; sur GitHub il est masqué). Enregistrez.
3. Choisissez la fonction `test` en haut puis **Exécuter** : acceptez les autorisations (« Paramètres avancés » > « Accéder à … (non sécurisé) » : c'est votre propre script).
4. **Déployer > Nouveau déploiement** > type **Application Web** ; Exécuter en tant que : **Moi** ; Qui a accès : **Tout le monde**. Déployez et copiez l'**URL de l'application Web** (se termine par `/exec`).
5. Supabase > Edge Functions > Secrets : `GCAL_SCRIPT_URL` = cette URL ; `GCAL_SECRET` = le secret écrit en haut du script.
6. iPhone : Réglages > Apps > Calendrier > Comptes > Ajouter un compte > Google (chezmiminails@gmail.com), activez Calendriers.
Chaque réservation crée l'événement (prénom, prestation, téléphone) avec un rappel 1 h avant ; une annulation dans l'Espace personnel le supprime.

## 9. Mentions légales
Ouvrez `mentions-legales.html` et remplacez les zones surlignées : nom, statut, SIRET, adresse de l'hébergeur, région Supabase. Je ne suis pas juriste : faites relire la page si besoin.

## 10. Automatismes et sécurité (décembre 2026)
- **Accès réservé** : seuls les comptes de la table `admin_users` voient les données (`migration-acces-admin.sql`). Même un compte créé par erreur ne voit rien.
- **Anti-robots** : le formulaire de réservation utilise Cloudflare Turnstile (invisible la plupart du temps). La demande passe par la fonction `book` (`book.ts`), qui vérifie le jeton puis appelle `book_slot` ; `book_slot` n'est plus appelable directement (`migration-turnstile-fidelite-recus.sql`).
- **Annulation par la cliente** : lien signé dans l'e-mail de confirmation, page `annuler.html`, fonction `cancel-booking` (`cancel-booking.ts`). Possible jusqu'à 24 h avant ; la gérante reçoit l'e-mail « Annulé par la cliente » et une notification.
- **Tâches du matin** (pg_cron, 7 h UTC, `migration-rappels-annulation.sql`) via `notify-booking` : rappel la veille du rendez-vous, relance « remplissage » 25 jours après une visite encaissée (sauf dépose seule, désinscrites, ou prochain rendez-vous déjà pris), rappel URSSAF 7 jours et 1 jour avant l'échéance (push + e-mail), sauvegarde de la compta en CSV par e-mail le 1er du mois.
- **Secrets** : adresse et secret Google Agenda, clé Turnstile et clé VAPID sont dans le coffre-fort Supabase (Vault), lisibles seulement côté serveur.
- **Fidélité** : bouton « Ajuster » dans l'encaissement pour compter les passages faits avant le site.
- **Reçus** : icône reçu sur chaque recette du Journal, PDF numéroté (R2026-0001…), avec SIRET et mention « TVA non applicable, art. 293 B du CGI ».

## À savoir
- Gmail limite l'envoi à environ 500 e-mails par jour : largement suffisant ici.
- Les mentions indiquent 12 mois de conservation : pensez à libérer les anciens rendez-vous dans l'Espace personnel, cela efface les données de la cliente.
- Les données personnelles des clientes (prénom, téléphone) sont stockées chez Supabase : mentionnez-le dans une page de mentions légales / confidentialité.
