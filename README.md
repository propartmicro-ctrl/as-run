# AS Run (AS Coaching), ex-Run Quest

Appli web installable (PWA) de course à pied gamifiée, avec des comptes utilisateurs, des données dans le cloud, un suivi GPS intégré, un export vers la montre et une connexion à Strava.

## Contenu du dossier

| Fichier | Rôle |
|---|---|
| `index.html` | L’appli complète (interface, plan, jeu, GPS, export .FIT) |
| `config.js` | Tes clés publiques : Supabase et Client ID Strava |
| `manifest.webmanifest`, `sw.js`, `icon-*.png` | Installation sur l’écran d’accueil et ouverture hors ligne |
| `supabase/schema.sql` | Tables et règles de sécurité de la base |
| `supabase/functions/strava/index.ts` | Fonction serveur pour Strava (garde le secret Strava côté serveur) |
| `supabase/functions/garmin/index.ts` | Fonction serveur Garmin Connect (OAuth 2.0 PKCE, envoi des séances) |
| `supabase/functions/garmin-webhook/index.ts` | Réception des courses poussées par Garmin |
| `supabase/functions/notify/index.ts` | Rappels et bilan du dimanche (Web Push) |
| `supabase/rappels.sql` | Tables des rappels et réveil horaire (pg_cron) |
| `deploy/cles-rappels.mjs` | Génère les clés des rappels |
| `supabase/ligues.sql` | Ligues entre amis (tables, règles de sécurité, fonctions) |

## Architecture

- **Comptes et données** : Supabase (gratuit pour démarrer). Connexion par e-mail et mot de passe, lien magique par e-mail, Google en option.
- **Sécurité** : chaque table est protégée par des règles RLS. Un utilisateur ne peut lire et modifier que ses propres lignes. Les jetons Strava ne sont jamais lisibles depuis le navigateur.
- **Strava** : ton application dans l’API Strava, avec une fonction serveur Supabase qui fait l’échange OAuth, rafraîchit les jetons, liste les activités et envoie les traces GPX.
- **Hébergement** : fichiers statiques, sur n’importe quel hébergeur https (Netlify, Vercel, GitHub Pages, OVH…).

## Mise en route (environ 30 minutes)

### 1. Créer le projet Supabase
1. Crée un compte sur supabase.com, puis un projet (région Europe, par exemple Paris ou Francfort).
2. **SQL Editor** : colle le contenu de `supabase/schema.sql` et exécute-le.
3. **Project Settings › API** : copie la *Project URL* et la clé *anon public* dans `config.js`.

### 2. Régler l’authentification
Dans **Authentication › URL Configuration** :
- *Site URL* : l’adresse de ton appli, par exemple `https://runquest.netlify.app/`.
- *Redirect URLs* : ajoute cette même adresse (et `http://localhost:8080/` pour tester en local).

Ensuite :
- **Authentication › Emails** : traduis les modèles d’e-mail en français (confirmation, lien magique, réinitialisation).
- Pour un usage public, configure ton propre serveur d’envoi (**SMTP Settings**, par exemple Brevo ou Resend). Le service d’e-mail fourni par défaut est très limité en volume.
- **Google (facultatif)** : *Authentication › Providers › Google*. Suis la procédure Supabase (identifiants OAuth dans Google Cloud), puis mets `GOOGLE_LOGIN: true` dans `config.js`.

### 3. Créer l’application Strava
1. Va sur strava.com/settings/api et crée une application.
2. *Authorization Callback Domain* : le domaine de ton appli seul, par exemple `runquest.netlify.app`, sans https ni chemin.
3. Copie le *Client ID* dans `config.js`. Le *Client Secret* ne doit **jamais** aller dans `config.js` : il va à l’étape suivante.

### 4. Déployer la fonction serveur Strava
Avec le CLI Supabase (`npm i -g supabase`) :
```bash
supabase login
supabase link --project-ref TON_REF_PROJET
supabase secrets set STRAVA_CLIENT_ID=123456 STRAVA_CLIENT_SECRET=ton_secret
supabase functions deploy strava
```
`SUPABASE_URL` et la clé de service sont fournies automatiquement à la fonction.

### 5. Mettre l’appli en ligne
Dépose le dossier (sans le sous-dossier `supabase`) sur ton hébergeur. Netlify Drop suffit : on glisse le dossier, et l’appli est en ligne en https.
Le GPS, l’installation sur l’écran d’accueil et la connexion Strava ont besoin du **https**.

**Héberger sur ta Freebox Delta** : suis `deploy/HEBERGEMENT-FREEBOX.md`. Les scripts d’installation et de publication sont fournis.

Pour tester en local : `npx serve -l 8080` dans le dossier, puis ouvre http://localhost:8080. Le GPS fonctionne sur localhost.

### 6. Connecter Garmin Connect (facultatif)
La connexion passe par le **Garmin Connect Developer Program**, la seule voie autorisée pour une appli publique. Elle utilise deux API :
- **Activity API** : Garmin envoie automatiquement à AS Run chaque course terminée.
- **Training API** : AS Run dépose les séances dans le calendrier Garmin Connect, d’où elles se synchronisent sur la montre avec l’allure cible de chaque bloc.

**Obtenir l’accès**
1. Fais la demande sur developer.garmin.com › Garmin Connect Developer Program › « Request access ». L’accès est gratuit mais réservé aux **entreprises approuvées**. Le niveau Starter comprend les API Activity et Training, en livraison « push » uniquement, sans historique et avec un nombre d’utilisateurs limité.
   *Fonction publique* : si tu crées une structure (micro-entreprise par exemple) pour faire cette demande, vérifie d’abord les règles de cumul d’activités auprès de ton employeur.
2. Une fois approuvé, crée ton application dans le portail. Récupère la *Consumer Key* (à mettre dans `config.js` › `GARMIN_CLIENT_ID`) et le *Consumer Secret* (côté serveur uniquement).
3. Déclare l’adresse de ton appli comme URL de redirection OAuth.

**Déployer les deux fonctions**
```bash
supabase secrets set GARMIN_CLIENT_ID=ta_consumer_key GARMIN_CLIENT_SECRET=ton_secret GARMIN_WEBHOOK_KEY=une_longue_chaine_aleatoire
supabase functions deploy garmin
supabase functions deploy garmin-webhook --no-verify-jwt
```

**Configurer les notifications** (portail Garmin › Endpoint Configuration) : pour *Activities*, *Deregistrations* et *User Permissions Change*, indique cette URL :
`https://TON_REF_PROJET.supabase.co/functions/v1/garmin-webhook?key=une_longue_chaine_aleatoire`

**À valider dans l’environnement de test Garmin**
- Le format JSON des séances envoyées (fonction `gaWorkout` dans `index.html`) suit la structure classique de la Training API : étapes, blocs répétés, cibles d’allure en m/s. Compare-le à la « Training API Specification » de ton portail avant la mise en production. Les URL de création et de planification sont réglables sans toucher au code, avec les secrets `GARMIN_WORKOUT_URL` et `GARMIN_SCHEDULE_URL`.
- Respecte les règles de marque Garmin fournies dans le portail (logo, mention « Garmin Connect »).
- La déconnexion et la suppression de compte appellent la suppression d’enregistrement chez Garmin, comme le programme l’exige.

### 7. Rappels (notifications)
AS Run envoie au plus un rappel par jour (séance du jour, ou relance le lendemain d’une séance non enregistrée) et un bilan le dimanche à 19 h. Chaque utilisateur règle l’heure et les types de messages dans la carte **Rappels**. Sur iPhone, il faut d’abord installer l’appli sur l’écran d’accueil (iOS 16.4 ou plus récent).

1. **Clés** : sur ton PC, dans le dossier de l’appli, lance `node deploy/cles-rappels.mjs`. Garde la fenêtre ouverte.
2. **config.js** : ajoute la ligne `VAPID_PUBLIC_KEY: '...'` affichée par le script.
3. **Fonction serveur** : Supabase › Edge Functions › *Deploy a new function* › *Via Editor*. Nom : `notify`. Colle le contenu de `supabase/functions/notify/index.ts`, puis *Deploy*. Dans les réglages de la fonction, désactive **Enforce JWT verification** (la fonction vérifie elle-même la clé du planificateur et la session de l’utilisateur).
4. **Secrets** : Edge Functions › Secrets : `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` suivi de ton adresse) et `NOTIFY_KEY`, avec les valeurs du script.
5. **Planification** : dans SQL Editor, colle `supabase/rappels.sql`, remplace `CLE_NOTIFY` par ta valeur de `NOTIFY_KEY`, puis *Run*. La fonction se réveille toutes les heures.
6. **Mise en ligne** : publie `index.html`, `sw.js` et ton `config.js`, recharge l’appli, active les rappels et touche **Tester**.

La clé privée et `NOTIFY_KEY` ne doivent jamais apparaître dans `config.js` ni dans le dépôt.

### 8. Ligues entre amis
Chaque utilisateur peut créer jusqu’à 5 ligues (20 membres chacune) et inviter ses amis par un lien ou un code de 6 caractères. Le classement hebdomadaire se fait au **pourcentage de séances de son propre plan** : les niveaux sont comparables. S’y ajoutent un objectif d’équipe sur 4 semaines (80 % des séances prévues de tous les membres) et un fil des séances terminées avec des 👏.

Mise en place : dans SQL Editor, colle `supabase/ligues.sql` puis *Run*. Aucune fonction serveur à déployer.

Ce que voient les membres : prénom, niveau, série, séances faites / prévues par semaine et, si l’utilisateur le permet, le type et la durée des séances terminées des 7 derniers jours. Jamais les allures, distances ni tracés. Les règles RLS limitent cette lecture aux membres d’une même ligue.

## Ce qu’il faut savoir avant d’ouvrir au public

- **Limite Strava** : toute nouvelle application Strava démarre en « Single Player Mode », limitée à 1 athlète (toi). Depuis le tableau de bord API, tu peux passer toi-même à 10 athlètes au maximum. Au-delà, il faut une revue de Strava via le formulaire du Developer Program. Elle impose notamment le bouton officiel « Connect with Strava » et le respect des règles de marque, et les délais peuvent être longs. En attendant, l’import des sorties fonctionne pour toi et tes premiers testeurs. Les autres utilisateurs peuvent toujours saisir leurs séances ou utiliser le GPS intégré.
- **GPS dans le navigateur** : l’écran doit rester allumé pendant la course. Un navigateur suspend le GPS quand le téléphone se verrouille, c’est vrai pour toutes les applis web. Pour un suivi écran éteint, il faudra plus tard une appli native (par exemple Capacitor autour de ce même code).
- **RGPD** : l’appli contient un texte de confidentialité, une case de consentement à l’inscription et la suppression complète du compte depuis le profil. Pour un lancement public, ajoute des mentions légales avec l’identité de l’éditeur et l’hébergeur. Indique aussi Supabase comme sous-traitant, en choisissant une région européenne.
- **Sauvegarde** : chaque séance est une ligne de la table `runs`. Le profil (VMA, objectif, jours) est dans `profiles`.

## Fonctionnement des données

- Toute modification part vers Supabase environ une seconde après, et une copie locale permet d’ouvrir l’appli hors ligne. Sans réseau, la mention « hors ligne, synchro en attente » s’affiche, et l’envoi reprend au retour du réseau.
- La trace GPS est simplifiée (un point toutes les 10 s) avant d’être enregistrée. Le fichier GPX complet est généré en fin de course pour Strava.

## Pistes pour la suite

- Webhooks Strava (import automatique sans ouvrir l’appli, et c’est recommandé par Strava pour la revue).
- Fonctions sociales : ligues entre amis, saison d’équipe. La table `runs` est déjà prête pour des classements.
- Carte des parcours à partir des traces enregistrées.
