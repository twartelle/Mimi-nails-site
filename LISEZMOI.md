# Site Chez Mimi nails : mise en ligne

Fichiers : `index.html` (site des clientes), `admin.html` (espace de Mimi), `mentions-legales.html`, `setup.sql` (base de données), `notify-booking.ts` (e-mails), `read-planning.ts` (photo du planning), `calendar-feed.ts` (agenda iPhone).
Coût : gratuit pour un petit salon (Supabase + Netlify). Les projets Supabase gratuits peuvent être mis en pause après une longue inactivité.

## 1. Créer la base de données
1. Créez un compte sur supabase.com, puis « New project » (notez le mot de passe de la base).
2. Menu **SQL Editor** : collez tout le contenu de `setup.sql`, cliquez **Run**.

## 2. Créer l'accès de Mimi (et bloquer les autres)
1. Menu **Authentication > Users > Add user** : son e-mail et un mot de passe.
2. **Authentication > Sign In / Providers** : désactivez **Allow new users to sign up**. Cette étape est importante : sinon n'importe qui pourrait se créer un compte.

## 3. Relier les pages
1. **Project Settings > API** : copiez la **Project URL** et la clé **anon public**.
2. Dans `index.html` ET `admin.html`, collez-les dans `SUPABASE_URL` et `SUPABASE_ANON_KEY` (en haut du script). Cette clé est faite pour être publique : la sécurité vient des règles de `setup.sql`.

## 4. Mettre en ligne
Sur app.netlify.com/drop, glissez le dossier contenant `index.html` et `admin.html`. Netlify donne une adresse. L'espace de Mimi est à `adresse/admin.html` (protégé par mot de passe).

## 5. Tester
1. Connectez-vous sur `/admin.html`, ajoutez 2 créneaux.
2. Sur le site, réservez-en un : il disparaît de la liste et apparaît dans « Rendez-vous réservés ».
3. Dans l'espace de Mimi, « Annuler et libérer le créneau » le remet en ligne.

## 6. E-mails automatiques (Mimi et la cliente)
1. Sur le compte Google chezmiminails@gmail.com : activez la validation en 2 étapes, puis créez un **mot de passe d'application** (myaccount.google.com/apppasswords).
2. Supabase > **Edge Functions** > créer une fonction nommée `notify-booking`, collez `notify-booking.ts`, déployez. Dans ses réglages, désactivez **Verify JWT**.
3. Edge Functions > **Secrets** : `GMAIL_USER` = chezmiminails@gmail.com, `GMAIL_APP_PASSWORD` = le mot de passe d'application, `WEBHOOK_SECRET` = une longue phrase au hasard.
4. **Database > Webhooks > Create** : table `slots`, événement **Update**, type Supabase Edge Function, fonction `notify-booking`, ajoutez l'en-tête `x-webhook-secret` avec la même valeur que ci-dessus.
5. Faites une réservation de test avec votre e-mail : vous et la cliente recevez un message (vérifiez les spams).

## 7. Lecture du planning par photo
1. Créez un compte sur console.anthropic.com, ajoutez un peu de crédit et créez une **clé API** (facturation à l'usage : le coût d'une photo par semaine est très faible).
2. Supabase > Edge Functions : créez `read-planning`, collez `read-planning.ts`, déployez (laissez **Verify JWT** activé).
3. Edge Functions > Secrets : ajoutez `ANTHROPIC_API_KEY` = votre clé.
4. Dans l'espace de Mimi : choisissez la semaine, touchez l'icône appareil photo, photographiez le planning. Le site propose les créneaux libres (journée de 9h à 20h, marge d'1h autour du travail, créneaux de 1h30, du lundi au samedi : modifiable dans « Réglages des créneaux »). Retirez ceux qui ne conviennent pas, puis « Enregistrer ». On peut toujours ajouter ou supprimer un créneau à la main.

## 8. Rendez-vous dans l'agenda iPhone (iCloud)
1. Edge Functions > Deploy a new function > Via Editor : collez `calendar-feed.ts` (fichier `index.ts`), déployez. Notez l'adresse de la fonction (le mot après `/functions/` dans la barre d'adresse, par ex. `swift-task`).
2. Settings de la fonction : désactivez **Verify JWT**, Save changes.
3. Roue dentée > API Keys : copiez la **Secret key** (`sb_secret_…`). Ne la mettez jamais dans le site.
4. Edge Functions > Secrets : `SB_SECRET_KEY` = la Secret key ; `FEED_TOKEN` = un mot de passe inventé (lettres et chiffres, sans espace). Facultatif : `SLOT_MINUTES` = durée d'un rendez-vous (90 par défaut).
5. Testez dans le navigateur : `https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/ADRESSE-DE-LA-FONCTION?token=VOTRE_FEED_TOKEN` doit télécharger ou afficher un texte qui commence par `BEGIN:VCALENDAR`.
6. iPhone de Zoé : Réglages > Calendrier (ou Apps > Calendrier) > Comptes > Ajouter un compte > Autre > **Ajouter un calendrier avec abonnement**, collez la même adresse.
Les rendez-vous apparaissent après l'actualisation de l'iPhone (pas instantané). Calendrier en lecture seule ; les annulations disparaissent à la mise à jour suivante.

## 9. Mentions légales
Ouvrez `mentions-legales.html` et remplacez les zones surlignées : nom, statut, SIRET, adresse de l'hébergeur, région Supabase. Je ne suis pas juriste : faites relire la page si besoin.

## À savoir
- Gmail limite l'envoi à environ 500 e-mails par jour : largement suffisant ici.
- Les mentions indiquent 12 mois de conservation : pensez à libérer les anciens rendez-vous dans l'espace de Mimi, cela efface les données de la cliente.
- Les données personnelles des clientes (prénom, téléphone) sont stockées chez Supabase : mentionnez-le dans une page de mentions légales / confidentialité.
