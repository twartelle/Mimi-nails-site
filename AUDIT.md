# Audit du site « Chez Mimi nails »

Date : 9 décembre 2026 · Branche : `claude/chez-mimi-nails-audit-37a38b` · Audit en lecture seule (seul ce fichier a été créé).

## Méthode

- Lecture de tous les fichiers du dépôt, un par un (liste complète en fin de rapport).
- Vérifications en lecture seule sur la base Supabase en ligne : règles d'accès (RLS), définition réelle des fonctions de réservation, tâches planifiées, conseiller de sécurité Supabase. Aucune donnée de cliente n'a été lue.
- Vérification du site en ligne : quels fichiers sont publiés et quels en-têtes de sécurité sont envoyés.

## Ce qui va bien

- **Règles d'accès en ligne correctes** : toutes les tables et tous les dossiers privés sont réservés au compte de la gérante (`is_admin()`). Le public ne lit aucune donnée de cliente.
- **Pas de double réservation côté site** : `book_slot` verrouille la journée pendant la réservation, revérifie la disponibilité, et un index unique empêche deux rendez-vous à la même heure.
- **Fuseau horaire** : les calculs côté serveur (disponibilités, rappels, annulation 24 h) utilisent bien Europe/Paris.
- **Aucun mot de passe ni clé secrète** dans le code : les secrets sont dans les variables Supabase ou le coffre-fort (Vault). La clé `sb_publishable_…` visible dans les pages est faite pour être publique.
- **Seul le dossier `site/` est publié** : `LISEZMOI.md`, les `.sql` et les `.ts` renvoient bien une erreur 404 en ligne.
- Les textes des clientes sont échappés dans les e-mails et affichés sans risque dans les pages.

---

## Corrections faites le 9 décembre 2026

« En ligne » = déjà actif sur la base ou les fonctions Supabase. « Pages » = corrigé dans `site/`, actif une fois le dossier publié sur Cloudflare Pages.

| N° | État | Ce qui a été fait |
|---|---|---|
| 1 | ✅ En ligne | `book_slot` n'accepte que les 7 libellés officiels, au texte exact. Testé : « Gel (1€) » est refusé. Les 3 rendez-vous existants avaient le bon prix. |
| 2 | ✅ En ligne | Fonction `purge_old_data` : chaque matin, efface coordonnées, messages, fiches de suivi et photos des clientes sans rendez-vous depuis 12 mois (la compta est gardée). Mentions précisées. Rien à effacer aujourd'hui (plus ancien rendez-vous : 7 décembre 2026). |
| 3 | ✅ | Schéma en ligne exporté dans `schema-reference.sql` ; anciennes migrations rangées dans `archives-migrations/`. |
| 4 | ✅ Pages | supabase-js figée en 2.120.0 avec contrôle d'intégrité (empreinte vérifiée). |
| 5 | ✅ En ligne | Chaque échec d'envoi d'e-mail déclenche une notification à la gérante ; l'e-mail de la cliente part même si celui de la gérante échoue. |
| 6 | ✅ En ligne + Pages | Champ limité à 500 caractères ; la fonction `book` répond « données invalides » au lieu de « heure prise ». |
| 7 | ⚠️ Partiel | Prestataires (jsDelivr, cdnjs, Behold) et lien « Données personnelles » sous le bouton d'envoi ajoutés. **Reste à faire par la gérante** : adhérer à un médiateur de la consommation et ajouter ses coordonnées. |
| 8 | ❌ À faire | Réglage du tableau de bord Supabase (Authentication), non modifiable par Claude : activer la protection des mots de passe divulgués et la double authentification. |
| 9 | ✅ Pages | Fichier `site/_headers` : HSTS, interdiction d'affichage dans un autre site, nosniff, etc. CSP limitée (`frame-ancestors`, `object-src`, `base-uri`, `form-action`) pour ne rien casser. |
| 10 | ✅ En ligne | `swift-task` vérifie le compte gérante et n'accepte que chezmiminails.com. |
| 11 | ✅ En ligne + Pages | La photo est envoyée avec la demande et enregistrée par `book` après l'anti-robot ; photos sans demande effacées sous 2 jours ; la gérante peut désormais supprimer les photos (règle manquante). **Après publication des pages** : supprimer la règle « cliente depose une inspiration » (voir fin de `migration-audit-corrections.sql`). |
| 12 | ✅ En ligne | La vérification publique d'un code ne dit plus si une personne est déjà cliente (vérification complète au moment de la réservation). Seul le prénom de la marraine est affiché. |
| 13 | ✅ Pages | Avertissement si une modification de prestation fait chevaucher le rendez-vous suivant (l'ajout manuel avertissait déjà). |
| 14 | ⚠️ Partiel | Le secret n'est plus écrit en clair dans les tâches planifiées ni dans les déclencheurs : il est lu dans le Vault (`webhook_secret`). Testé. Non changé : la séparation du secret des liens, qui rendrait inutilisables les liens d'annulation déjà envoyés. |
| 15 | ✅ En ligne | Cellules CSV commençant par `=`, `+`, `-`, `@` préfixées d'une apostrophe. |
| 16 | ✅ En ligne | Une recette avec un reçu numéroté ne peut plus être supprimée (message clair dans l'espace). |
| 17 | ⚠️ Partiel | Rappel URSSAF rattrapé si une journée est manquée. Le rappel « 15 min » reste marqué avant l'envoi (limite de pg_cron, risque faible). |
| 18 | ✅ Pages | Confirmation avant de supprimer une plage, et message si la suppression échoue. |
| 19 | ✅ En ligne | `rapid-responder` : durée réelle, comparaison sûre du jeton, version figée. |
| 20 | ✅ | Les 19 copies à la racine sont supprimées : seul `site/` reste. |
| 21 | ✅ | LISEZMOI réécrit (noms réels des fonctions, plages libres, Vault, purge). |
| 22 | ✅ | Clé remplacée par `VOTRE_CLE_PUBLIQUE`. |
| 23 | ✅ Pages | `.btn.soft` défini, « À encaisser » en rose du site, `sms.html` et `404.html` suivent le choix clair/sombre. |
| 24 | ✅ Pages | Bouton Facebook masqué, lien Instagram nettoyé. |
| 25 | ❌ Non fait | Les polices de `site/fonts/` n'ont pas les mêmes graisses (Fraunces 400/800, Figtree 400/600) : les utiliser changerait l'apparence. Il faut d'abord télécharger les bonnes polices depuis Google Fonts. |
| 26 | ✅ Pages | jsPDF 4.2.1 et SheetJS 0.18.5 (dernière version publiée sur cdnjs) avec contrôle d'intégrité. |
| 27 | ✅ En ligne | `push-notify` renvoie « erreur interne ». |

---

## Problèmes trouvés (du plus grave au moins grave)

### Critique

Aucun problème critique trouvé.

### Important

**1. La cliente peut choisir le prix de sa prestation**
- Fichiers : `book.ts` ligne 38, fonction `service_minutes` (`migration-plages.sql` lignes 35-46), `espace-2ny389nhapcgkal4t79r.html` ligne 1132 (`priceOf`) et ligne 1414.
- Problème : le prix vient du texte de la prestation envoyé par le navigateur, par exemple « Gel / remplissage gel (40€) ». Le serveur vérifie seulement le début du texte (« Gel… »). Quelqu'un qui modifie la demande peut envoyer « Gel (1€) » : l'encaissement propose alors 1 €, et le rappel « dans 15 min » affiche aussi 1 €.
- Correction : n'envoyer qu'un code de prestation (ex. `gel`), et faire écrire le libellé et le prix par le serveur dans `book_slot`, à partir d'une liste fixe.

**2. La durée de conservation de 12 mois n'est pas appliquée**
- Fichiers : `mentions-legales.html` ligne 102, `LISEZMOI.md` ligne 62 ; aucune tâche planifiée de suppression dans la base.
- Problème : les mentions promettent 12 mois de conservation, mais rien n'efface les noms, téléphones, e-mails, messages et photos d'inspiration. Le nettoyage dépend d'une action manuelle. Les photos d'inspiration ne sont jamais supprimées.
- Correction : ajouter une tâche `pg_cron` mensuelle qui anonymise les rendez-vous de plus de 12 mois (en gardant ce que la compta exige) et supprime les photos d'inspiration associées.

**3. Les fichiers SQL du dépôt ne correspondent plus à la base en ligne**
- Fichiers : `setup.sql` lignes 27-28, `migration-comptabilite.sql` ligne 8, `migration-plages.sql` lignes 15-16, `migration-sous-comptes.sql` lignes 13, 26 et 54, `migration-notifications.sql` ligne 11, `migration-desinscription.sql` lignes 8-9, `migration-parrainage.sql` lignes 3-7.
- Problème : ces fichiers créent encore des règles « toute personne connectée peut tout faire » (`using (true)`), corrigées plus tard en ligne. Plusieurs fonctions utilisées par le site (`check_referral`, `cash_info`, `ensure_referral_code`, `book_slot` avec parrainage, `free_starts` par pas de 30 min) n'existent pas dans le dépôt. Rejouer ces fichiers pour reconstruire la base donnerait un site incomplet et moins protégé.
- Correction : exporter le schéma actuel (`supabase db dump --schema public`) dans un seul fichier de référence, et supprimer ou archiver les anciennes migrations.

**4. Bibliothèque Supabase chargée sans version fixe dans l'espace admin**
- Fichiers : `espace-2ny389nhapcgkal4t79r.html` ligne 651, `index.html` ligne 309.
- Problème : `@supabase/supabase-js@2` prend automatiquement la dernière version 2.x depuis jsDelivr, sans contrôle d'intégrité. Une version piratée ou défectueuse aurait accès à la session de la gérante.
- Correction : fixer une version précise (ex. `@supabase/supabase-js@2.45.4`) avec un attribut `integrity`, ou héberger le fichier dans `site/`.

**5. Les e-mails peuvent se perdre sans que personne ne le sache**
- Fichier : `notify-booking.ts` lignes 344-387 et 920-957.
- Problème : si l'envoi échoue (Brevo ou Gmail indisponible), la fonction plante. Le déclencheur de la base ne réessaie pas, et aucune alerte n'est envoyée. Dans `sendRequest`, si l'e-mail à la gérante échoue, l'e-mail « demande envoyée » de la cliente n'est pas envoyé non plus.
- Correction : envoyer chaque e-mail dans son propre `try/catch`, et en cas d'échec, envoyer une notification push à la gérante (« e-mail non envoyé à … »).

**6. Un message trop long affiche « Cette heure vient d'être prise »**
- Fichiers : `index.html` ligne 282 (champ sans limite) et ligne 567 ; limite de 500 caractères dans `book_slot`.
- Problème : au-delà de 500 caractères, le serveur refuse la demande et la cliente lit que l'heure est prise. Elle peut réessayer plusieurs fois sans comprendre.
- Correction : ajouter `maxlength="500"` au champ « Précisions », et distinguer « données invalides » de « créneau pris » dans la réponse.

**7. Mentions légales incomplètes (à faire vérifier)**
- Fichier : `mentions-legales.html` lignes 103 et 106-109.
- Problème : ne sont pas cités le flux Instagram via Behold (`index.html` ligne 574), ni les CDN jsDelivr et cdnjs, qui reçoivent l'adresse IP des visiteuses. Les coordonnées d'un **médiateur de la consommation** n'apparaissent pas : c'est en principe obligatoire pour un professionnel qui vend des services aux particuliers (à confirmer avec un juriste). Il n'y a pas non plus de lien vers la politique de confidentialité près du formulaire de réservation.
- Correction : compléter la liste des prestataires, ajouter un médiateur (ex. adhésion à un service de médiation), et ajouter une phrase avec un lien sous le bouton « Envoyer ma demande ».

### Mineur

**8. Protection des mots de passe divulgués désactivée, pas de double authentification**
- Où : réglages Supabase Auth (signalé par le conseiller de sécurité Supabase).
- Correction : activer « Leaked password protection » et la double authentification (MFA) pour le compte de la gérante.

**9. Aucun en-tête de sécurité sur le site**
- Où : configuration Cloudflare Pages (pas de fichier `site/_headers`).
- Problème : pas de `Content-Security-Policy`, `Strict-Transport-Security` ni `X-Frame-Options`. L'espace admin peut être affiché dans une page d'un autre site.
- Correction : ajouter un fichier `site/_headers` avec au moins `X-Frame-Options: DENY` et HSTS, puis une CSP.

**10. Lecture du planning : pas de vérification du compte gérante**
- Fichier : `read-planning.ts` lignes 12 et 59-60.
- Problème : tout compte connecté peut utiliser la fonction (et donc les crédits Anthropic), et l'accès est ouvert à tous les sites (`*`). `read-invoice.ts` vérifie, lui, `is_admin`. Le risque est faible tant que les inscriptions sont fermées.
- Correction : ajouter le même contrôle `is_admin` que dans `read-invoice.ts`, et limiter l'origine à `https://chezmiminails.com`.

**11. Photos d'inspiration envoyées avant l'anti-robot**
- Fichiers : `index.html` ligne 533, `migration-photos-factures.sql` lignes 15-16.
- Problème : la photo est envoyée avant la vérification Turnstile, et n'importe qui peut déposer des fichiers de 5 Mo dans ce dossier. Les photos de demandes échouées restent stockées pour toujours.
- Correction : faire passer l'envoi de la photo par la fonction `book`, après Turnstile, et supprimer les photos qui ne sont liées à aucun rendez-vous.

**12. Le code de parrainage révèle des informations**
- Où : fonction `check_referral` (en ligne), appelable sans connexion.
- Problème : avec un code valide, on obtient le prénom de la marraine, et on peut savoir si un numéro ou un e-mail est déjà client (« réservé à une première visite »).
- Correction : ne renvoyer que « code accepté / refusé », et limiter le nombre d'essais.

**13. Ajout manuel ou modification d'un rendez-vous sans contrôle de chevauchement**
- Fichier : `espace-2ny389nhapcgkal4t79r.html` lignes 1636 et 1682.
- Problème : l'ajout « Créneau disponible » ne verrouille pas la journée (une cliente peut réserver au même moment un créneau qui chevauche). « Modifier la prestation » peut allonger un rendez-vous jusque sur le suivant, sans avertissement.
- Correction : passer l'ajout manuel par une fonction serveur avec le même verrou que `book_slot`, et avertir en cas de chevauchement après modification.

**14. Le même secret sert à tout, et il est écrit en clair dans les tâches planifiées**
- Où : `WEBHOOK_SECRET` (`cancel-booking.ts` ligne 9, `unsubscribe.ts` ligne 6, `notify-booking.ts` ligne 617) ; tâches `cron.job` en ligne. La valeur n'est pas reproduite ici.
- Problème : le secret qui protège les appels internes signe aussi les liens d'annulation et de désinscription. Il est lisible en clair dans la table des tâches planifiées.
- Correction : utiliser un secret distinct pour signer les liens, et lire le secret du webhook depuis le Vault dans les tâches `cron`.

**15. Sauvegarde CSV : risque de formule Excel**
- Fichier : `notify-booking.ts` ligne 840.
- Problème : un prénom commençant par `=`, `+`, `-` ou `@` est interprété comme une formule à l'ouverture dans Excel.
- Correction : préfixer ces cellules d'une apostrophe.

**16. Suppression définitive d'écritures comptables**
- Fichier : `espace-2ny389nhapcgkal4t79r.html` lignes 1711-1730.
- Problème : on peut supprimer une recette qui a déjà un numéro de reçu, ce qui crée des trous dans le livre des recettes (à vérifier avec un comptable).
- Correction : remplacer la suppression par une écriture d'annulation, ou interdire la suppression si un reçu a été émis.

**17. Rappels fragiles**
- Fichiers : `migration-rappel-15min.sql` ligne 21, `notify-booking.ts` ligne 780.
- Problème : le rappel « dans 15 min » est marqué comme envoyé avant l'envoi réel. Le rappel URSSAF part seulement à J-7 et J-1 : si la tâche du matin échoue ces jours-là, aucun rappel ne part.
- Correction : marquer le rappel après un envoi réussi, et envoyer le rappel URSSAF « à 7 jours ou moins, si pas encore envoyé ».

**18. Plage libre supprimée d'un simple toucher**
- Fichier : `espace-2ny389nhapcgkal4t79r.html` ligne 890.
- Problème : aucune confirmation et aucun message d'erreur. Un toucher par erreur sur téléphone efface la plage.
- Correction : demander une confirmation, et afficher l'erreur si la suppression échoue.

**19. Fichier d'agenda obsolète**
- Fichier : `calendar-feed.ts` lignes 52, 62 et 3.
- Problème : durée fixe de 90 min (au lieu de la durée réelle), comparaison du jeton non sécurisée, bibliothèque sans version fixe. Ce fichier semble remplacé par Google Agenda.
- Correction : le supprimer s'il ne sert plus, sinon utiliser `r.duration`.

**20. Fichiers en double**
- Fichiers : les 19 fichiers à la racine (`index.html`, `espace-….html`, images, `sw.js`…) sont des copies exactes de ceux de `site/`.
- Problème : risque de modifier la mauvaise copie.
- Correction : garder uniquement `site/`.

**21. Documentation périmée**
- Fichiers : `LISEZMOI.md` lignes 3, 22-24, 28-30 et 37 ; `espace-2ny389nhapcgkal4t79r.html` ligne 657.
- Problème : il décrit encore les « créneaux de 1h30 » et l'ajout de créneaux (remplacés par les plages libres). La fonction de lecture du planning s'appelle `swift-task` en ligne, pas `read-planning`. Il manque le webhook sur la table `ledger`.
- Correction : mettre à jour le LISEZMOI.

**22. Clé publique écrite en clair dans une migration**
- Fichier : `migration-photos-factures.sql` ligne 77.
- Problème : ce n'est pas un secret, mais c'est incohérent avec les autres fichiers qui utilisent `VOTRE_CLE_PUBLIQUE`.
- Correction : remplacer par le même texte à compléter.

**23. Affichage : petites incohérences**
- `espace-2ny389nhapcgkal4t79r.html` ligne 456 : classe `soft` non définie, donc le bouton « Créer le relevé » ressemble à un bouton principal.
- `espace-2ny389nhapcgkal4t79r.html` ligne 81 : « À encaisser » en orange `#E0A458`, peu lisible sur fond beige en mode clair et hors de la palette du site.
- `sms.html` ligne 10 et `404.html` ligne 15 : ces pages ignorent le choix manuel clair/sombre fait sur le site.
- Correction : définir `.btn.soft`, utiliser une couleur de la palette (rose ou chocolat), et reprendre le même bloc de thème que les autres pages.

**24. Liens à revoir sur l'accueil**
- `index.html` ligne 193 : le bouton Facebook mène à une page « Bientôt disponible ».
- `index.html` ligne 192 : le lien Instagram contient un paramètre de suivi (`?gwpx=…`).
- Correction : masquer le bouton Facebook tant que la page n'existe pas, et nettoyer le lien.

**25. Polices chargées chez Google alors qu'elles sont déjà dans le site**
- Fichiers : `index.html` ligne 10 (et les autres pages).
- Problème : l'adresse IP des visiteuses part chez Google, alors que `site/fonts/` contient déjà Figtree et Fraunces.
- Correction : utiliser les polices de `site/fonts/` avec `@font-face`, puis retirer la phrase correspondante des mentions légales.

**26. Bibliothèques anciennes**
- Fichier : `espace-2ny389nhapcgkal4t79r.html` lignes 2332 (jsPDF 2.5.1) et 2378 (SheetJS 0.18.5).
- Problème : ces versions ont des failles connues. Le risque est faible ici, car elles servent seulement à créer des fichiers, pas à en lire.
- Correction : passer à des versions récentes avec un attribut `integrity`.

**27. Détails d'erreur renvoyés au navigateur**
- Fichier : `push-notify.ts` ligne 81.
- Correction : renvoyer un message générique (« erreur interne »), comme les autres fonctions.

---

## Résumé

- **0 critique, 7 importants, 20 mineurs.** La base en ligne est bien protégée, et les doubles réservations sont empêchées côté site.
- À corriger en premier : **n°1** (prix choisi par la cliente), puis **n°2** (effacement automatique après 12 mois, obligation RGPD).
- Ensuite : **n°4** (version fixe de supabase-js dans l'espace admin) et **n°5** (alerte si un e-mail ne part pas).
- Puis : **n°3** (remettre les fichiers SQL du dépôt à jour) et **n°6** (message trop long).

---

## Liste des fichiers lus

Fichiers texte lus en entier :
`404.html`, `LISEZMOI.md`, `annuler.html`, `book.ts`, `calendar-feed.ts`, `cancel-booking.ts`, `desinscription.html`, `espace-2ny389nhapcgkal4t79r.html`, `espace.webmanifest`, `google-agenda.gs`, `index.html`, `mentions-legales.html`, `migration-acces-admin.sql`, `migration-centre-notifications.sql`, `migration-clientele.sql`, `migration-comptabilite.sql`, `migration-desinscription.sql`, `migration-fiches-clientes.sql`, `migration-fidelite.sql`, `migration-notifications.sql`, `migration-options.sql`, `migration-parrainage.sql`, `migration-photos-factures.sql`, `migration-plages.sql`, `migration-rappel-15min.sql`, `migration-rappels-annulation.sql`, `migration-releves-creneaux.sql`, `migration-sous-comptes.sql`, `migration-turnstile-fidelite-recus.sql`, `monthly-export/build.js`, `monthly-export/index.ts`, `notify-booking.ts`, `push-notify.ts`, `read-invoice.ts`, `read-planning.ts`, `setup.sql`, `site.webmanifest`, `sms.html`, `sw.js`, `unsubscribe.ts`.

Copies dans `site/`, comparées octet par octet avec la racine (identiques) :
`site/404.html`, `site/annuler.html`, `site/desinscription.html`, `site/espace-2ny389nhapcgkal4t79r.html`, `site/espace.webmanifest`, `site/index.html`, `site/mentions-legales.html`, `site/site.webmanifest`, `site/sms.html`, `site/sw.js`.

Fichiers binaires (images et polices), dont la présence et l'identité avec la racine ont été vérifiées, sans analyse du contenu :
`apple-touch-icon.png`, `favicon-32.png`, `favicon.ico`, `icon-192.png`, `icon-512.png`, `logo-rond.png`, `logo.png`, `mimi-icone-180.png`, `mimi-icone-32.png` (et leurs copies dans `site/`), `site/fonts/Figtree-Bold.ttf`, `site/fonts/Figtree-Regular.ttf`, `site/fonts/Fraunces-SemiBold.ttf`.
